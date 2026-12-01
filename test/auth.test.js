import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, PW } from "./helpers.js";
import { requireRoles } from "../src/auth.js";
import { catalogs } from "../src/i18n.js";

let A;
before(async () => { A = await startApp(); });
after(async () => { await A.close(); });

test("login success redirects home, then to the role's page", async () => {
  A.makeUser("enc1", ["encoder"]);
  const c = A.client();
  await c.get("/login");
  const r = await c.post("/login", { username: "enc1", password: PW });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/");
  const home = await c.get("/");
  assert.equal(home.headers.get("location"), "/work");
});

test("home redirect per role", async () => {
  A.makeUser("adm1", ["admin", "checker"]);
  A.makeUser("req1", ["requestor"]);
  const a = A.client(); await a.get("/login"); await a.post("/login", { username: "adm1", password: PW });
  assert.equal((await a.get("/")).headers.get("location"), "/admin");
  const q = A.client(); await q.get("/login"); await q.post("/login", { username: "req1", password: PW });
  assert.equal((await q.get("/")).headers.get("location"), "/requests");
});

test("wrong password shows error", async () => {
  A.makeUser("wp1", ["requestor"]);
  const c = A.client(); await c.get("/login");
  const r = await c.post("/login", { username: "wp1", password: "nope" });
  assert.equal(r.status, 401);
  assert.ok(r.text_.includes(catalogs.en["error.bad_login"]));
});

test("inactive user cannot login", async () => {
  const u = A.makeUser("off1", ["requestor"]);
  A.db.prepare("UPDATE users SET active = 0 WHERE id = ?").run(u.id);
  const c = A.client(); await c.get("/login");
  const r = await c.post("/login", { username: "off1", password: PW });
  assert.equal(r.status, 401);
});

test("rate limit after 5 failures", async () => {
  A.makeUser("rl1", ["requestor"]);
  const c = A.client(); await c.get("/login");
  for (let i = 0; i < 5; i++) await c.post("/login", { username: "rl1", password: "bad" });
  const r = await c.post("/login", { username: "rl1", password: PW });
  assert.equal(r.status, 429);
  assert.ok(r.text_.includes(catalogs.en["error.rate_limited"]));
  A.db.prepare("UPDATE login_attempts SET created_at = ? WHERE username = 'rl1'").run(new Date(Date.now() - 16 * 60e3).toISOString());
  const ok = await c.post("/login", { username: "rl1", password: PW });
  assert.equal(ok.status, 303);
});

test("requireRoles: 404 for wrong role, admin passes", () => {
  const mw = requireRoles("encoder");
  let nextCalled = 0, status = 0;
  const res = { status(s) { status = s; return this; }, send() {}, locals: {} };
  const req = { user: { roles: ["checker"] }, t: k => k, lang: "en" };
  mw(req, Object.assign(res, { render404() { status = 404; } }), () => nextCalled++);
  assert.equal(nextCalled, 0);
  mw({ ...req, user: { roles: ["admin"] } }, res, () => nextCalled++);
  assert.equal(nextCalled, 1);
});

test("language switch persists for the user", async () => {
  const u = A.makeUser("lang1", ["requestor"]);
  const c = A.client(); await c.login("lang1");
  await c.post("/lang/ja", {});
  assert.equal(A.db.prepare("SELECT language FROM users WHERE id = ?").get(u.id).language, "ja");
  const c2 = A.client();
  const page = await c2.get("/login");
  assert.ok(page.text_.includes(catalogs.en["ui.sign_in"]));
  await c2.post("/lang/ja", {});
  assert.ok((await c2.get("/login")).text_.includes(catalogs.ja["ui.sign_in"]));
});

test("no signup route", async () => {
  const r = await A.client().get("/register");
  assert.equal(r.status, 404);
});

test("logout ends the session and pages are not cached", async () => {
  A.makeUser("lo1", ["requestor"]);
  const c = A.client(); await c.login("lo1");
  const page = await c.get("/");
  assert.equal(page.headers.get("location"), "/requests");
  assert.match(page.headers.get("cache-control") || "", /no-store/);
  await c.post("/logout", {});
  const after = await c.get("/");
  assert.equal(after.status, 303);
  assert.equal(after.headers.get("location"), "/login");
});

test("POST without CSRF token is refused", async () => {
  A.makeUser("cs1", ["requestor"]);
  const c = A.client(); await c.get("/login");
  const r = await c.post("/login", { username: "cs1", password: PW }, { csrf: false });
  assert.equal(r.status, 403);
});

test("session ends after 8 idle hours", async () => {
  A.makeUser("idle1", ["requestor"]);
  const c = A.client(); await c.login("idle1");
  A.db.prepare("UPDATE sessions SET last_seen = ? WHERE user_id = (SELECT id FROM users WHERE username = 'idle1')")
    .run(new Date(Date.now() - 8 * 3600e3 - 1000).toISOString());
  const r = await c.get("/");
  assert.equal(r.headers.get("location"), "/login");
});
