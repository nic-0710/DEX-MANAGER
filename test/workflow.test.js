import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createUser, createPlan, getPlan, addFile, planHistory } from "../src/models.js";
import { perform, availableActions, canPerform, WorkflowError } from "../src/workflow.js";

function world() {
  const db = openDb(":memory:");
  const mk = (n, roles) => createUser(db, { username: n, password: "pw-1234567890", roles });
  const w = { db, req: mk("req", ["requestor"]), adm: mk("adm", ["admin"]), enc: mk("enc", ["encoder"]), enc2: mk("enc2", ["encoder"]),
    chk: mk("chk", ["checker"]), chk2: mk("chk2", ["checker"]), jp: mk("jp", ["japan_checker"]) };
  w.plan = () => getPlan(db, createPlan(db, { projectName: "Lot 12", requestorId: w.req.id, specs: {} }));
  w.reload = p => getPlan(db, p.id);
  w.file = (p, stage, by) => addFile(db, { planId: p.id, stage, originalName: `${stage}.dwg`, storageKey: `k-${Math.random()}`, size: 10, contentType: "application/acad", uploadedBy: by.id });
  w.accepted = () => { const p = w.plan(); perform(db, p, w.adm, "accept", { encoderId: w.enc.id, checkerId: w.chk.id }); return w.reload(p); };
  w.checking = () => { const p = w.accepted(); w.file(p, "encoded", w.enc); perform(db, p, w.enc, "submit"); return w.reload(p); };
  w.japan = () => { const p = w.checking(); w.file(p, "finished", w.chk); perform(db, p, w.chk, "send_japan"); return w.reload(p); };
  return w;
}
const code = fn => { try { fn(); } catch (e) { if (e instanceof WorkflowError) return e.code; throw e; } return null; };

test("accept: admin, submitted -> encoding, sets assignees", () => {
  const w = world(); const p = w.accepted();
  assert.equal(p.status, "encoding"); assert.equal(p.encoder_id, w.enc.id); assert.equal(p.checker_id, w.chk.id);
});
test("accept requires encoder and checker", () => {
  const w = world(); const p = w.plan();
  assert.equal(code(() => perform(w.db, p, w.adm, "accept", { encoderId: w.enc.id })), "assign_required");
  assert.equal(code(() => perform(w.db, p, w.adm, "accept", { encoderId: w.chk.id, checkerId: w.chk.id })), "assign_required");
});
test("return: admin with comment -> returned", () => {
  const w = world(); const p = w.plan();
  assert.equal(code(() => perform(w.db, p, w.adm, "return", { comment: "  " })), "comment_required");
  perform(w.db, p, w.adm, "return", { comment: "Add the triangle" });
  assert.equal(w.reload(p).status, "returned");
});
test("resubmit: only the plan's requestor", () => {
  const w = world(); const p = w.plan();
  perform(w.db, p, w.adm, "return", { comment: "x" });
  const other = createUser(w.db, { username: "req2", password: "pw-1234567890", roles: ["requestor"] });
  assert.equal(code(() => perform(w.db, w.reload(p), other, "resubmit")), "not_allowed");
  perform(w.db, w.reload(p), w.req, "resubmit");
  assert.equal(w.reload(p).status, "submitted");
});
test("submit: assigned encoder, needs a new encoded file", () => {
  const w = world(); const p = w.accepted();
  assert.equal(code(() => perform(w.db, p, w.enc2, "submit")), "not_allowed");
  assert.equal(code(() => perform(w.db, p, w.enc, "submit")), "file_required_encoded");
  w.file(p, "encoded", w.enc);
  perform(w.db, p, w.enc, "submit");
  assert.equal(w.reload(p).status, "checking");
});
test("submit after revision needs a file uploaded after the revision", () => {
  const w = world(); const p = w.checking();
  perform(w.db, p, w.chk, "revise", { comment: "fix GL" });
  assert.equal(code(() => perform(w.db, w.reload(p), w.enc, "submit")), "file_required_encoded");
});
test("revise: assigned checker with comment -> encoding", () => {
  const w = world(); const p = w.checking();
  assert.equal(code(() => perform(w.db, p, w.chk2, "revise", { comment: "x" })), "not_allowed");
  assert.equal(code(() => perform(w.db, p, w.chk, "revise", { comment: "" })), "comment_required");
  perform(w.db, p, w.chk, "revise", { comment: "fix GL" });
  assert.equal(w.reload(p).status, "encoding");
});
test("send_japan: needs finished file; sets sent_to_japan", () => {
  const w = world(); const p = w.checking();
  assert.equal(code(() => perform(w.db, p, w.chk, "send_japan")), "file_required_finished");
  w.file(p, "finished", w.chk);
  perform(w.db, p, w.chk, "send_japan");
  const q = w.reload(p);
  assert.equal(q.status, "sent_japan"); assert.equal(q.sent_to_japan, 1);
});
test("complete: any japan checker", () => {
  const w = world(); const p = w.japan();
  assert.equal(code(() => perform(w.db, p, w.chk, "complete")), "not_allowed");
  perform(w.db, p, w.jp, "complete");
  assert.equal(w.reload(p).status, "completed");
});
test("japan_revise returns to the same checker", () => {
  const w = world(); const p = w.japan();
  assert.equal(code(() => perform(w.db, p, w.jp, "japan_revise", { comment: "" })), "comment_required");
  perform(w.db, p, w.jp, "japan_revise", { comment: "ポーチの位置" });
  const q = w.reload(p);
  assert.equal(q.status, "checking"); assert.equal(q.checker_id, w.chk.id);
});
test("cancel: admin only, not from completed", () => {
  const w = world(); const p = w.accepted();
  assert.equal(code(() => perform(w.db, p, w.enc, "cancel")), "not_allowed");
  perform(w.db, p, w.adm, "cancel");
  assert.equal(w.reload(p).status, "cancelled");
  const done = w.japan(); perform(w.db, done, w.jp, "complete");
  assert.equal(code(() => perform(w.db, w.reload(done), w.adm, "cancel")), "not_allowed");
});
test("admin can perform any role's action", () => {
  const w = world(); const p = w.checking();
  w.file(p, "finished", w.adm);
  perform(w.db, p, w.adm, "send_japan");
  assert.equal(w.reload(p).status, "sent_japan");
});
test("stale action: expected status mismatch, no history written", () => {
  const w = world(); const p = w.accepted();
  const before = planHistory(w.db, p.id).length;
  assert.equal(code(() => perform(w.db, p, w.chk, "revise", { comment: "x", expectedStatus: "checking" })), "stale");
  assert.equal(planHistory(w.db, p.id).length, before);
});
test("double submit of the same action is stale the second time", () => {
  const w = world(); const p = w.checking();
  perform(w.db, p, w.chk, "revise", { comment: "x", expectedStatus: "checking" });
  assert.equal(code(() => perform(w.db, p, w.chk, "revise", { comment: "x", expectedStatus: "checking" })), "stale");
});
test("full happy path writes history", () => {
  const w = world(); const p = w.japan();
  perform(w.db, p, w.jp, "complete");
  const h = planHistory(w.db, p.id).map(x => x.action).reverse();
  assert.deepEqual(h, ["accept", "submit", "send_japan", "complete"]);
});
test("availableActions per role", () => {
  const w = world(); const p = w.checking();
  assert.deepEqual(availableActions(p, w.chk).sort(), ["revise", "send_japan"]);
  assert.deepEqual(availableActions(p, w.enc), []);
  assert.ok(availableActions(p, w.adm).includes("cancel"));
  assert.equal(canPerform(p, w.jp, "complete"), false);
});
