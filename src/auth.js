import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { nowIso } from "./db.js";
import { translator } from "./i18n.js";
import { getUser, getUserByName, checkPassword, hasRole, isAdmin, LANGS } from "./models.js";
import { html } from "./views/html.js";
import { sendPage, csrfField, notFoundPage, errorPage } from "./views/layout.js";

const COOKIE = "sid";
const MAX_FAILS = 5, FAIL_WINDOW_MS = 15 * 60e3;

const parseCookies = h => Object.fromEntries((h || "").split(/;\s*/).filter(Boolean).map(p => {
  const i = p.indexOf("="); return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
}));

function newSession(db, userId = null, lang = null) {
  const id = randomBytes(32).toString("hex"), csrf = randomBytes(24).toString("hex"), now = nowIso();
  db.prepare("INSERT INTO sessions (id, user_id, csrf, lang, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)").run(id, userId, csrf, lang, now, now);
  return db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
}

/** Loads/creates the session, the signed-in user, language, translator and flash helpers. */
export function sessionMiddleware({ db, config }) {
  const idleMs = (config.sessionIdleHours ?? 8) * 3600e3;
  return (req, res, next) => {
    const sid = parseCookies(req.headers.cookie)[COOKIE];
    let s = sid ? db.prepare("SELECT * FROM sessions WHERE id = ?").get(sid) : null;
    if (s && Date.now() - Date.parse(s.last_seen) > idleMs) { db.prepare("DELETE FROM sessions WHERE id = ?").run(s.id); s = null; }
    if (!s) {
      db.prepare("DELETE FROM sessions WHERE user_id IS NULL AND last_seen < ?").run(new Date(Date.now() - 864e5).toISOString());
      s = newSession(db);
    } else if (Date.now() - Date.parse(s.last_seen) > 60e3) {
      db.prepare("UPDATE sessions SET last_seen = ? WHERE id = ?").run(nowIso(), s.id);
    }
    let user = s.user_id ? getUser(db, s.user_id) : null;
    if (user && !user.active) user = null;
    req.setSession = row => {
      req.session = row;
      res.setHeader("Set-Cookie", `${COOKIE}=${row.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(idleMs / 1000)}${config.secureCookies ? "; Secure" : ""}`);
    };
    req.setSession(s);
    req.user = user;
    req.lang = user?.language || s.lang || "en";
    req.t = translator(req.lang);
    req.tz = user?.timezone || "Asia/Manila";
    req.flash = (msg, kind = "ok") => db.prepare("UPDATE sessions SET flash = ? WHERE id = ?").run(JSON.stringify({ msg, kind }), req.session.id);
    req.takeFlash = () => {
      const row = db.prepare("SELECT flash FROM sessions WHERE id = ?").get(req.session.id);
      if (!row?.flash) return null;
      db.prepare("UPDATE sessions SET flash = NULL WHERE id = ?").run(req.session.id);
      return JSON.parse(row.flash);
    };
    res.render404 = () => notFoundPage(req, res);
    res.setHeader("Cache-Control", "no-store");
    next();
  };
}

export function checkCsrf(req) {
  const got = Buffer.from(String(req.body?._csrf || "")), want = Buffer.from(req.session.csrf);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Checks CSRF on url-encoded POSTs. Multipart routes call checkCsrf() themselves after parsing. */
export function csrfMiddleware(req, res, next) {
  if (req.method !== "POST" || req.is("multipart/form-data")) return next();
  if (!checkCsrf(req)) return errorPage(req, res, 403, "error.csrf");
  next();
}

export function requireLogin(req, res, next) {
  if (!req.user) return res.redirect(303, "/login");
  next();
}

/** Admin always passes; anyone else needs one of the roles, or gets a 404. */
export function requireRoles(...roles) {
  return (req, res, next) => {
    if (req.user && (isAdmin(req.user) || roles.some(r => hasRole(req.user, r)))) return next();
    return res.render404();
  };
}

export function homePath(u) {
  if (isAdmin(u)) return "/admin";
  if (["encoder", "checker", "japan_checker"].some(r => hasRole(u, r))) return "/work";
  return "/requests";
}

const safeBack = req => {
  try {
    const ref = new URL(req.get("referer") || "", `http://${req.get("host")}`);
    if (ref.host === req.get("host") && !ref.pathname.startsWith("/lang/")) return ref.pathname + ref.search;
  } catch { /* fall through */ }
  return "/";
};

export function authRoutes({ db }) {
  const r = Router();

  const loginPage = (req, res, { status = 200, error = null, username = "" } = {}) => sendPage(req, res, {
    status, title: req.t("ui.sign_in"),
    body: html`<form method="post" action="/login" class="panel narrow login">
      <h1>${req.t("ui.sign_in")}</h1>
      ${error ? html`<p class="flash err" role="alert">${req.t(error)}</p>` : ""}
      ${csrfField(req)}
      <label class="f">${req.t("ui.username")}<input type="text" name="username" autocomplete="username" required value="${username}"></label>
      <label class="f">${req.t("ui.password")}<input type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn primary" type="submit">${req.t("ui.sign_in")}</button>
    </form>`,
  });

  r.get("/login", (req, res) => req.user ? res.redirect(303, "/") : loginPage(req, res));

  r.post("/login", (req, res) => {
    const username = String(req.body.username || "").trim(), password = String(req.body.password || "");
    const since = new Date(Date.now() - FAIL_WINDOW_MS).toISOString();
    const fails = db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE username = ? AND created_at > ?").get(username, since).n;
    if (fails >= MAX_FAILS) return loginPage(req, res, { status: 429, error: "error.rate_limited", username });
    const user = getUserByName(db, username);
    if (!user || !user.active || !checkPassword(user, password)) {
      db.prepare("INSERT INTO login_attempts (username, created_at) VALUES (?, ?)").run(username, nowIso());
      return loginPage(req, res, { status: 401, error: "error.bad_login", username });
    }
    db.prepare("DELETE FROM login_attempts WHERE username = ? OR created_at < ?").run(username, since);
    db.prepare("DELETE FROM sessions WHERE id = ?").run(req.session.id);
    req.setSession(newSession(db, user.id));
    res.redirect(303, "/");
  });

  r.post("/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(req.session.id);
    req.setSession(newSession(db, null, req.lang));
    res.redirect(303, "/login");
  });

  r.post("/lang/:code", (req, res) => {
    const code = LANGS.includes(req.params.code) ? req.params.code : "en";
    if (req.user) db.prepare("UPDATE users SET language = ? WHERE id = ?").run(code, req.user.id);
    else db.prepare("UPDATE sessions SET lang = ? WHERE id = ?").run(code, req.session.id);
    res.redirect(303, safeBack(req));
  });

  r.get("/", requireLogin, (req, res) => res.redirect(303, homePath(req.user)));
  return r;
}
