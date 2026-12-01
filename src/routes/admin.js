import { Router } from "express";
import { listPlans, listUsers, getUser, getUserByName, createUser, updateUser, setPassword, ROLES, LANGS, TIMEZONES, STATUSES } from "../models.js";
import { requireLogin, requireRoles } from "../auth.js";
import { html, raw } from "../views/html.js";
import { sendPage, csrfField } from "../views/layout.js";
import { pill, planTable, isOverdue, userNames } from "../views/components.js";

export const MIN_PASSWORD = 10;
const list = v => (v === undefined ? [] : [].concat(v)).map(String);

export function adminRoutes({ db }) {
  const r = Router();
  const guard = [requireLogin, requireRoles("admin")];

  r.get("/admin", guard, (req, res) => {
    const t = req.t, q = req.query;
    const f = {
      status: STATUSES.includes(q.status) ? q.status : "",
      person: /^\d+$/.test(q.person || "") ? Number(q.person) : null,
      from: /^\d{4}-\d{2}-\d{2}$/.test(q.from || "") ? q.from : "",
      to: /^\d{4}-\d{2}-\d{2}$/.test(q.to || "") ? q.to : "",
    };
    const all = listPlans(db), names = userNames(db);
    const counts = Object.fromEntries(STATUSES.map(s => [s, all.filter(p => p.status === s).length]));
    const overdueN = all.filter(p => isOverdue(p, req.tz)).length;
    const plans = all.filter(p => (!f.status || p.status === f.status)
      && (!f.person || [p.requestor_id, p.encoder_id, p.checker_id].includes(f.person))
      && (!f.from || p.created_at.slice(0, 10) >= f.from) && (!f.to || p.created_at.slice(0, 10) <= f.to))
      .sort((a, b) => (isOverdue(b, req.tz) - isOverdue(a, req.tz)) || (a.due_date || "9999").localeCompare(b.due_date || "9999") || b.id - a.id);
    const people = listUsers(db);
    sendPage(req, res, {
      title: t("ui.board"), current: "board",
      body: html`<div class="row"><h1>${t("ui.board")}</h1><span class="muted spacer">${t("ui.plans_total", { n: all.length })}</span></div>
      <div class="tiles">${STATUSES.map(s => html`<a class="tile" href="/admin?status=${s}" aria-current="${f.status === s}">${pill(t, s)}<span class="n">${counts[s]}</span></a>`)}
        <div class="tile"><span class="pill s-overdue">${t("ui.overdue")}</span><span class="n">${overdueN}</span></div></div>
      <div class="panel">
        <form method="get" action="/admin" class="row">
          <label class="f">${t("ui.col_status")}<select name="status"><option value="">${t("ui.all")}</option>
            ${STATUSES.map(s => html`<option value="${s}" ${f.status === s ? raw("selected") : ""}>${t("status." + s)}</option>`)}</select></label>
          <label class="f">${t("ui.filter_person")}<select name="person"><option value="">${t("ui.all")}</option>
            ${people.map(u => html`<option value="${u.id}" ${f.person === u.id ? raw("selected") : ""}>${u.display_name}</option>`)}</select></label>
          <label class="f">${t("ui.filter_from")}<input type="date" name="from" value="${f.from}"></label>
          <label class="f">${t("ui.filter_to")}<input type="date" name="to" value="${f.to}"></label>
          <button class="btn" type="submit">${t("ui.apply")}</button><a class="btn" href="/admin">${t("ui.clear")}</a>
        </form>
        ${planTable(req, plans, ["no", "project", "status", "with", "days", "due", "requestor"], names)}
      </div>`,
    });
  });

  r.get("/admin/users", guard, (req, res) => {
    const t = req.t;
    sendPage(req, res, {
      title: t("ui.users"), current: "users",
      body: html`<div class="row"><h1>${t("ui.users")}</h1><a class="btn primary spacer" href="/admin/users/new">${t("ui.add_user")}</a></div>
      <div class="panel"><div class="tbl"><table><thead><tr><th>${t("ui.col_name")}</th><th>${t("ui.username")}</th><th>${t("ui.col_roles")}</th>
        <th>${t("ui.col_language")}</th><th>${t("ui.col_timezone")}</th><th>${t("ui.col_active")}</th><th></th></tr></thead>
      <tbody>${listUsers(db).map(u => html`<tr><td>${u.display_name}</td><td class="mono">${u.username}</td>
        <td><span class="chips">${u.roles.map(x => html`<span class="chip">${t("role." + x)}</span>`)}</span></td>
        <td>${u.language === "ja" ? "日本語" : "English"}</td><td>${t(u.timezone === "Asia/Tokyo" ? "ui.tz_tokyo" : "ui.tz_manila")}</td>
        <td>${u.active ? t("ui.yes") : t("ui.no")}</td><td><a class="btn" href="/admin/users/${u.id}">${t("ui.edit")}</a></td></tr>`)}</tbody></table></div></div>`,
    });
  });

  const userForm = (req, { u = null, values = {}, error = null }) => {
    const t = req.t, v = { ...(u || {}), ...values }, roles = v.roles || [];
    const action = u ? `/admin/users/${u.id}` : "/admin/users/new";
    return html`<h1>${u ? t("ui.edit_user") : t("ui.add_user")}</h1>
      ${error ? html`<p class="flash err" role="alert">${error}</p>` : ""}
      <form method="post" action="${action}" class="panel">${csrfField(req)}
        <div class="grid2">
          ${u ? html`<label class="f">${t("ui.username")}<input type="text" value="${u.username}" disabled></label>`
              : html`<label class="f">${t("ui.username")}<input type="text" name="username" id="username" required maxlength="60" value="${v.username || ""}"></label>`}
          <label class="f">${t("ui.display_name")}<input type="text" name="display_name" id="display_name" required maxlength="100" value="${v.display_name || ""}"></label>
          <label class="f">${t("ui.email")}<input type="text" name="email" id="email" maxlength="200" inputmode="email" value="${v.email || ""}"></label>
          <label class="f">${t("ui.col_language")}<select name="language" id="language">${LANGS.map(l => html`<option value="${l}" ${v.language === l ? raw("selected") : ""}>${l === "ja" ? "日本語" : "English"}</option>`)}</select></label>
          <label class="f">${t("ui.col_timezone")}<select name="timezone" id="timezone">${TIMEZONES.map(z => html`<option value="${z}" ${v.timezone === z ? raw("selected") : ""}>${t(z === "Asia/Tokyo" ? "ui.tz_tokyo" : "ui.tz_manila")}</option>`)}</select></label>
          ${u ? "" : html`<label class="f">${t("ui.new_password")}<input type="password" name="password" id="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password"></label>`}
        </div>
        <fieldset class="row"><legend class="muted">${t("ui.col_roles")}</legend>${ROLES.map(x => html`<label class="check"><input type="checkbox" name="roles" value="${x}" ${roles.includes(x) ? raw("checked") : ""}> ${t("role." + x)}</label>`)}</fieldset>
        ${u ? html`<label class="check"><input type="checkbox" name="active" ${v.active ? raw("checked") : ""}> ${t("ui.col_active")}</label>` : ""}
        <div class="row"><button class="btn primary" type="submit">${t("ui.save")}</button><a class="btn" href="/admin/users">${t("ui.close")}</a></div>
      </form>
      ${u ? html`<form method="post" action="/admin/users/${u.id}/password" class="panel"><h2>${t("ui.reset_password")}</h2>${csrfField(req)}
        <label class="f">${t("ui.new_password")}<input type="password" name="password" id="new_password" required minlength="${MIN_PASSWORD}" autocomplete="new-password"></label>
        <div><button class="btn" type="submit">${t("ui.reset_password")}</button></div></form>` : ""}`;
  };
  const showUserForm = (req, res, opts, status = 200) => sendPage(req, res, { status, title: req.t(opts.u ? "ui.edit_user" : "ui.add_user"), current: "users", body: userForm(req, opts) });

  const readUser = b => ({
    username: String(b.username || "").trim(), display_name: String(b.display_name || "").trim(), email: String(b.email || "").trim() || null,
    roles: list(b.roles).filter(x => ROLES.includes(x)), language: LANGS.includes(b.language) ? b.language : "en",
    timezone: TIMEZONES.includes(b.timezone) ? b.timezone : "Asia/Manila", active: b.active === "on",
  });

  r.get("/admin/users/new", guard, (req, res) => showUserForm(req, res, { values: { language: "en", timezone: "Asia/Manila" } }));

  r.post("/admin/users/new", guard, (req, res) => {
    const v = readUser(req.body), pw = String(req.body.password || "");
    const err = !v.username || !v.display_name ? "error.username_required" : !v.roles.length ? "error.roles_required"
      : pw.length < MIN_PASSWORD ? "error.password_short" : getUserByName(db, v.username) ? "error.username_taken" : null;
    if (err) return showUserForm(req, res, { values: v, error: req.t(err) }, 400);
    const u = createUser(db, { username: v.username, password: pw, displayName: v.display_name, roles: v.roles, language: v.language, timezone: v.timezone });
    if (v.email) db.prepare("UPDATE users SET email = ? WHERE id = ?").run(v.email, u.id);
    req.flash(req.t("flash.user_saved"));
    res.redirect(303, "/admin/users");
  });

  r.get("/admin/users/:id", guard, (req, res) => {
    const u = getUser(db, Number(req.params.id));
    if (!u) return res.render404();
    showUserForm(req, res, { u });
  });

  r.post("/admin/users/:id", guard, (req, res) => {
    const u = getUser(db, Number(req.params.id));
    if (!u) return res.render404();
    const v = readUser(req.body);
    const err = !v.display_name ? "error.username_required" : !v.roles.length ? "error.roles_required"
      : u.id === req.user.id && (!v.roles.includes("admin") || !v.active) ? "error.cannot_demote_self" : null;
    if (err) return showUserForm(req, res, { u, values: v, error: req.t(err) }, 400);
    updateUser(db, u.id, { displayName: v.display_name, roles: v.roles, language: v.language, timezone: v.timezone, active: v.active });
    db.prepare("UPDATE users SET email = ? WHERE id = ?").run(v.email, u.id);
    if (!v.active) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(u.id);
    req.flash(req.t("flash.user_saved"));
    res.redirect(303, "/admin/users");
  });

  r.post("/admin/users/:id/password", guard, (req, res) => {
    const u = getUser(db, Number(req.params.id));
    if (!u) return res.render404();
    const pw = String(req.body.password || "");
    if (pw.length < MIN_PASSWORD) return showUserForm(req, res, { u, error: req.t("error.password_short") }, 400);
    setPassword(db, u.id, pw);
    if (u.id === req.user.id) return res.redirect(303, "/login");
    req.flash(req.t("flash.password_reset"));
    res.redirect(303, "/admin/users");
  });

  return r;
}
