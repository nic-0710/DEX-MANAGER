import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, PW } from "./helpers.js";
import { createPlan, getUserByName, checkPassword } from "../src/models.js";
import { createAdmin } from "../manage.js";
import { openDb } from "../src/db.js";
import { catalogs } from "../src/i18n.js";
import { esc } from "../src/views/html.js";

let A, adm, c;
const setPlan = (name, fields) => {
  const id = createPlan(A.db, { projectName: name, requestorId: A.req.id, specs: {} });
  const sets = Object.keys(fields).map(k => `${k} = ?`).join(", ");
  if (sets) A.db.prepare(`UPDATE plans SET ${sets} WHERE id = ?`).run(...Object.values(fields), id);
  return id;
};
before(async () => {
  A = await startApp();
  adm = A.makeUser("boss", ["admin"]);
  A.req = A.makeUser("ana", ["requestor"]);
  A.enc = A.makeUser("joy", ["encoder"]);
  c = A.client(); await c.login("boss");
  setPlan("Alpha", { status: "encoding", encoder_id: A.enc.id, due_date: "2020-01-01", status_changed_at: new Date(Date.now() - 3 * 864e5).toISOString() });
  setPlan("Bravo", { status: "encoding", encoder_id: A.enc.id, due_date: "2099-01-01" });
  setPlan("Charlie", { status: "completed", due_date: "2020-01-01" });
  setPlan("Delta", { status: "submitted", created_at: "2026-01-15T00:00:00.000Z" });
});
after(async () => { await A.close(); });

test("board counts per status", async () => {
  const r = await c.get("/admin");
  assert.equal(r.status, 200);
  assert.match(r.text_, /href="\/admin\?status=encoding"[^>]*>[\s\S]*?<span class="n">2<\/span>/);
  assert.match(r.text_, /href="\/admin\?status=completed"[^>]*>[\s\S]*?<span class="n">1<\/span>/);
});

test("overdue flag and sort: overdue open plan first, completed never overdue", async () => {
  const r = await c.get("/admin");
  const rows = r.text_.split("<tr").slice(2);
  assert.ok(rows[0].includes("Alpha") && rows[0].includes('class="overdue"'));
  const charlie = rows.find(x => x.includes("Charlie"));
  assert.ok(!charlie.includes('class="overdue"'));
});

test("days at step", async () => {
  const r = await c.get("/admin");
  const alpha = r.text_.split("<tr").find(x => x.includes("Alpha"));
  assert.match(alpha, /<td class="mono">3<\/td>/);
});

test("filter by status, person and date", async () => {
  const s = await c.get("/admin?status=completed");
  assert.ok(s.text_.includes("Charlie") && !s.text_.includes("Bravo"));
  const p = await c.get(`/admin?person=${A.enc.id}`);
  assert.ok(p.text_.includes("Alpha") && p.text_.includes("Bravo") && !p.text_.includes("Delta"));
  const d = await c.get("/admin?from=2026-01-01&to=2026-01-31");
  assert.ok(d.text_.includes("Delta") && !d.text_.includes("Alpha"));
});

test("create user with roles", async () => {
  const r = await c.post("/admin/users/new", { username: "kenji", display_name: "Kenji Sato", email: "", roles: ["japan_checker", "checker"], language: "ja", timezone: "Asia/Tokyo", password: "longpassword1" });
  assert.equal(r.status, 303);
  const u = getUserByName(A.db, "kenji");
  assert.deepEqual(u.roles.sort(), ["checker", "japan_checker"]);
  assert.equal(u.language, "ja");
  const k = A.client(); const li = await k.login("kenji", "longpassword1");
  assert.equal(li.status, 303);
});

test("duplicate username rejected", async () => {
  const r = await c.post("/admin/users/new", { username: "ANA", display_name: "x", roles: "requestor", language: "en", timezone: "Asia/Manila", password: "longpassword1" });
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes(catalogs.en["error.username_taken"]));
});

test("password minimum length and roles required", async () => {
  const r = await c.post("/admin/users/new", { username: "shorty", display_name: "x", roles: "requestor", language: "en", timezone: "Asia/Manila", password: "short" });
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes(catalogs.en["error.password_short"]));
  const r2 = await c.post("/admin/users/new", { username: "noroles", display_name: "x", language: "en", timezone: "Asia/Manila", password: "longpassword1" });
  assert.equal(r2.status, 400);
});

test("reset password and deactivate", async () => {
  const u = A.makeUser("temp", ["encoder"]);
  const t = A.client(); await t.login("temp");
  await c.post(`/admin/users/${u.id}/password`, { password: "brandnewpass1" });
  assert.equal(checkPassword(getUserByName(A.db, "temp"), "brandnewpass1"), true);
  assert.equal((await t.get("/work")).status, 303, "old session signed out");
  await c.post(`/admin/users/${u.id}`, { display_name: "Temp", roles: "encoder", language: "en", timezone: "Asia/Manila" });
  assert.equal(getUserByName(A.db, "temp").active, 0);
  const again = A.client(); await again.get("/login");
  assert.equal((await again.post("/login", { username: "temp", password: "brandnewpass1" })).status, 401);
});

test("admin cannot demote or deactivate self", async () => {
  const r = await c.post(`/admin/users/${adm.id}`, { display_name: "Boss", roles: "checker", language: "en", timezone: "Asia/Manila", active: "on" });
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes(esc(catalogs.en["error.cannot_demote_self"])));
  assert.ok(getUserByName(A.db, "boss").roles.includes("admin"));
});

test("non-admin gets 404", async () => {
  const e = A.client(); await e.login("joy");
  assert.equal((await e.get("/admin")).status, 404);
  assert.equal((await e.get("/admin/users")).status, 404);
  assert.equal((await e.post("/admin/users/new", { username: "x", password: PW })).status, 404);
});

test("create-admin CLI", () => {
  const db = openDb(":memory:");
  const u = createAdmin(db, "first", "averylongpassword");
  assert.deepEqual(u.roles, ["admin"]);
  assert.throws(() => createAdmin(db, "second", "short"));
});
