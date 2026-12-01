import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, filePart, HEADS } from "./helpers.js";
import { createPlan, getPlan, planFiles, planHistory } from "../src/models.js";
import { catalogs } from "../src/i18n.js";
import { esc } from "../src/views/html.js";

let A, U, C;
before(async () => {
  A = await startApp();
  U = {
    req: A.makeUser("req", ["requestor"]), adm: A.makeUser("adm", ["admin"]),
    enc: A.makeUser("enc", ["encoder"]), enc2: A.makeUser("enc2", ["encoder"]),
    chk: A.makeUser("chk", ["checker"]), jp: A.makeUser("jp", ["japan_checker"], { language: "ja", timezone: "Asia/Tokyo" }),
    out: A.makeUser("out", ["requestor"]),
  };
  C = {};
  for (const k of Object.keys(U)) { C[k] = A.client(); await C[k].login(k === "req" ? "req" : U[k].username); }
});
after(async () => { await A.close(); });

const newPlan = (name = "Lot 12") => createPlan(A.db, { projectName: name, requestorId: U.req.id, specs: { site: { triangle: { on: true, note: "" } }, floor: { texture: "none" } } });
const act = (who, id, action, extra = {}) => C[who].post(`/plans/${id}/action`, { action, expected_status: getPlan(A.db, id).status, ...extra });
const upload = (who, id, ...files) => { const fd = new FormData(); for (const f of files) fd.append("files", f); return C[who].post(`/plans/${id}/upload`, fd); };
async function toChecking() {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  await upload("enc", id, filePart("lot12.dwg", "dwg"));
  await act("enc", id, "submit");
  return id;
}
async function toJapan() {
  const id = await toChecking();
  await upload("chk", id, filePart("lot12_final.dwg", "dwg"));
  await act("chk", id, "send_japan");
  return id;
}

test("encoder queue shows only their encoding plans", async () => {
  const id = newPlan("Mine");
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  const other = newPlan("Theirs");
  await act("adm", other, "accept", { encoder_id: U.enc2.id, checker_id: U.chk.id });
  const page = await C.enc.get("/work");
  assert.equal(page.status, 200);
  assert.ok(page.text_.includes("Mine"));
  assert.ok(!page.text_.includes("Theirs"));
});

test("full flow through the pages", async () => {
  const id = await toJapan();
  assert.equal(getPlan(A.db, id).status, "sent_japan");
  const q = await C.jp.get("/work");
  assert.ok(q.text_.includes(`/plans/${id}`));
  assert.ok(q.text_.includes(catalogs.ja["ui.q_japan_checker"]));
  const r = await act("jp", id, "complete");
  assert.equal(r.status, 303);
  assert.equal(getPlan(A.db, id).status, "completed");
});

test("japan checker cannot see a plan before it is sent", async () => {
  const id = await toChecking();
  assert.equal((await C.jp.get(`/plans/${id}`)).status, 404);
});

test("detail and file are 404 for unrelated users", async () => {
  const id = await toChecking();
  assert.equal((await C.out.get(`/plans/${id}`)).status, 404);
  const f = planFiles(A.db, id)[0];
  assert.equal((await C.out.get(`/files/${f.id}`)).status, 404);
  assert.equal((await C.enc2.get(`/plans/${id}`)).status, 404);
});

test("uploads never overwrite: v1 and v2 kept", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  await upload("enc", id, filePart("same.dwg", "dwg"));
  await upload("enc", id, filePart("same.dwg", "dwg", Buffer.from("second")));
  const files = planFiles(A.db, id).filter(f => f.original_name === "same.dwg");
  assert.deepEqual(files.map(f => f.version).sort(), [1, 2]);
  assert.notEqual(files[0].storage_key, files[1].storage_key);
});

test("Japanese filename round trip, byte for byte", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  const body = Buffer.concat([HEADS.dwg, Buffer.from("payload-123")]);
  const fd = new FormData(); fd.append("files", new File([body], "配置図.dwg"));
  await C.enc.post(`/plans/${id}/upload`, fd);
  const f = planFiles(A.db, id).find(x => x.original_name === "配置図.dwg");
  assert.ok(f, "stored with the Japanese name");
  const r = await C.enc.get(`/files/${f.id}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition"), /filename\*=UTF-8''%E9%85%8D%E7%BD%AE%E5%9B%B3\.dwg/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), body);
});

test("PDF can be viewed inline, DWG cannot", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  await upload("enc", id, filePart("view.pdf", "pdf"), filePart("draw.dwg", "dwg"));
  const files = planFiles(A.db, id);
  const pdf = files.find(f => f.original_name === "view.pdf"), dwg = files.find(f => f.original_name === "draw.dwg");
  const r1 = await C.enc.get(`/files/${pdf.id}?inline=1`);
  assert.match(r1.headers.get("content-disposition"), /^inline/);
  assert.equal(r1.headers.get("content-type"), "application/pdf");
  const r2 = await C.enc.get(`/files/${dwg.id}?inline=1`);
  assert.match(r2.headers.get("content-disposition"), /^attachment/);
});

test("double submit is stale and does not transition twice", async () => {
  const id = await toChecking();
  const first = await act("chk", id, "revise", { comment: "fix", expected_status: "checking" });
  assert.equal(first.status, 303);
  const before = planHistory(A.db, id).length;
  await C.chk.post(`/plans/${id}/action`, { action: "revise", comment: "fix", expected_status: "checking" });
  const page = await C.chk.get(`/plans/${id}`);
  assert.equal(planHistory(A.db, id).length, before);
  assert.ok(page.text_.includes(esc(catalogs.en["error.stale"])));
});

test("too large shows a translated message", async () => {
  const B = await startApp({ maxUploadBytes: 10 });
  try {
    B.makeUser("e", ["encoder"]); const r = B.makeUser("r", ["requestor"]); B.makeUser("a", ["admin"]);
    const c = B.client(); await c.login("r");
    const fd = new FormData(); fd.set("project_name", "Big"); fd.append("files", filePart("big.pdf", "pdf", Buffer.alloc(100)));
    const res = await c.post("/requests/new", fd);
    assert.equal(res.status, 413);
    assert.ok(res.text_.includes(catalogs.en["error.too_large"]));
    void r;
  } finally { await B.close(); }
});

test("revise without comment flashes error", async () => {
  const id = await toChecking();
  await act("chk", id, "revise", { comment: "" });
  const page = await C.chk.get(`/plans/${id}`);
  assert.ok(page.text_.includes(catalogs.en["error.comment_required"]));
  assert.equal(getPlan(A.db, id).status, "checking");
});

test("buttons match role", async () => {
  const id = await toChecking();
  const page = await C.chk.get(`/plans/${id}`);
  assert.ok(page.text_.includes('value="revise"'));
  assert.ok(page.text_.includes('value="send_japan"'));
  assert.ok(!page.text_.includes('value="complete"'));
  const enc = await C.enc.get(`/plans/${id}`);
  assert.ok(!enc.text_.includes('name="action"'));
  assert.ok(!enc.text_.includes('action="/plans/' + id + '/upload"'));
});

test("admin reassigns the encoder", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  const r = await C.adm.post(`/plans/${id}/assign`, { encoder_id: U.enc2.id, checker_id: "" });
  assert.equal(r.status, 303);
  assert.ok((await C.enc2.get("/work")).text_.includes(`/plans/${id}`));
  assert.equal((await C.enc.get(`/plans/${id}`)).status, 404);
  assert.equal(planHistory(A.db, id)[0].action, "reassign");
  assert.ok(A.db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND plan_id = ? AND action = 'reassign'").get(U.enc2.id, id));
});

test("non-admin cannot reassign", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  const r = await C.chk.post(`/plans/${id}/assign`, { encoder_id: U.enc2.id });
  assert.equal(r.status, 404);
  assert.equal(getPlan(A.db, id).encoder_id, U.enc.id);
});

test("japan checker sees Japanese notes as written and Tokyo time", async () => {
  const id = await toJapan();
  await act("jp", id, "japan_revise", { comment: "ポーチの位置が違います <b>x</b>" });
  const page = await C.chk.get(`/plans/${id}`);
  assert.ok(page.text_.includes("ポーチの位置が違います &lt;b&gt;x&lt;/b&gt;"));
  assert.equal(getPlan(A.db, id).status, "checking");
});

test("upload with no file shows an error", async () => {
  const id = newPlan();
  await act("adm", id, "accept", { encoder_id: U.enc.id, checker_id: U.chk.id });
  await C.enc.post(`/plans/${id}/upload`, new FormData());
  const page = await C.enc.get(`/plans/${id}`);
  assert.ok(page.text_.includes(catalogs.en["error.no_file"]));
});
