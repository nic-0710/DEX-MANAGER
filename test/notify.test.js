import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createUser, createPlan, getPlan } from "../src/models.js";
import { notifyTransition, unreadCount } from "../src/notify.js";
import { startApp } from "./helpers.js";
import { catalogs } from "../src/i18n.js";

function world(config = {}) {
  const db = openDb(":memory:");
  const mk = (n, roles, extra = {}) => createUser(db, { username: n, password: "pw-1234567890", roles, ...extra });
  const w = { db, req: mk("req", ["requestor"]), adm: mk("adm", ["admin"]), adm2: mk("adm2", ["admin", "checker"]),
    enc: mk("enc", ["encoder"]), chk: mk("chk", ["checker"]), jp: mk("jp", ["japan_checker"]), jp2: mk("jp2", ["japan_checker"], { language: "ja" }) };
  const id = createPlan(db, { projectName: "Lot 12", requestorId: w.req.id, specs: {} });
  db.prepare("UPDATE plans SET encoder_id = ?, checker_id = ? WHERE id = ?").run(w.enc.id, w.chk.id, id);
  w.plan = getPlan(db, id);
  w.sent = [];
  w.ctx = { db, config: { mailEnabled: false, baseUrl: "https://cad.example.com", sendMail: async m => w.sent.push(m), ...config } };
  w.to = () => db.prepare("SELECT user_id FROM notifications ORDER BY user_id").all().map(r => r.user_id);
  return w;
}

const CASES = {
  create: w => [w.adm, w.adm2], resubmit: w => [w.adm, w.adm2],
  accept: w => [w.req, w.enc, w.chk], return: w => [w.req], submit: w => [w.chk], revise: w => [w.enc],
  send_japan: w => [w.req, w.jp, w.jp2], japan_revise: w => [w.adm, w.adm2, w.chk],
  complete: w => [w.req, w.adm, w.adm2, w.enc, w.chk], cancel: w => [w.req, w.enc, w.chk],
};
for (const [action, who] of Object.entries(CASES)) {
  test(`recipients for ${action}`, () => {
    const w = world();
    const actor = createUser(w.db, { username: "actor", password: "pw-1234567890", roles: ["admin"] });
    notifyTransition(w.ctx, w.plan, action, actor);
    const expected = who(w).map(u => u.id);
    if (["create", "resubmit", "japan_revise", "complete"].includes(action)) expected.push(actor.id); // actor is an admin too…
    assert.deepEqual(w.to(), [...new Set(expected)].filter(id => id !== actor.id).sort((a, b) => a - b));
  });
}

test("actor is never notified", () => {
  const w = world();
  notifyTransition(w.ctx, w.plan, "complete", w.adm);
  assert.ok(!w.to().includes(w.adm.id));
});

test("reassign notifies only the given recipients", () => {
  const w = world();
  notifyTransition(w.ctx, w.plan, "reassign", w.adm, { recipients: [w.enc.id] });
  assert.deepEqual(w.to(), [w.enc.id]);
});

test("email off by default", async () => {
  const w = world();
  notifyTransition(w.ctx, w.plan, "send_japan", w.chk);
  await new Promise(r => setImmediate(r));
  assert.equal(w.sent.length, 0);
});

test("email on: recipient's language, only users with an address", async () => {
  const w = world({ mailEnabled: true });
  w.db.prepare("UPDATE users SET email = 'jp2@example.com' WHERE id = ?").run(w.jp2.id);
  notifyTransition(w.ctx, w.plan, "send_japan", w.chk);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].to, "jp2@example.com");
  assert.ok(w.sent[0].subject.startsWith("[CAD ワークフロー]"));
  assert.ok(w.sent[0].text.includes("https://cad.example.com/plans/" + w.plan.id));
});

test("bell count and read-all", async () => {
  const A = await startApp();
  try {
    const u = A.makeUser("bell", ["encoder"]);
    const r = A.makeUser("bellreq", ["requestor"]);
    const id = createPlan(A.db, { projectName: "Bell", requestorId: r.id, specs: {} });
    A.db.prepare("INSERT INTO notifications (user_id, plan_id, action, created_at) VALUES (?, ?, 'accept', ?), (?, ?, 'revise', ?)")
      .run(u.id, id, new Date().toISOString(), u.id, id, new Date().toISOString());
    assert.equal(unreadCount(A.db, u.id), 2);
    const c = A.client(); await c.login("bell");
    const page = await c.get("/notifications");
    assert.equal(page.status, 200);
    assert.ok(page.text_.includes(`class="badge">2<`));
    assert.ok(page.text_.includes("#" + id + " Bell"));
    await c.post("/notifications/read-all", {});
    assert.equal(unreadCount(A.db, u.id), 0);
    const n = A.db.prepare("SELECT id FROM notifications WHERE user_id = ? LIMIT 1").get(u.id);
    const open = await c.get(`/notifications/${n.id}/open`);
    assert.equal(open.headers.get("location"), `/plans/${id}`);
    const empty = await (async () => { const d = A.client(); A.makeUser("quiet", ["encoder"]); await d.login("quiet"); return d.get("/notifications"); })();
    assert.ok(empty.text_.includes(catalogs.en["ui.no_notifications"]));
  } finally { await A.close(); }
});
