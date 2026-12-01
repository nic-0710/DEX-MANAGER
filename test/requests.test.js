import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, filePart } from "./helpers.js";
import { getPlan, planFiles, listPlans } from "../src/models.js";
import { perform } from "../src/workflow.js";
import { catalogs } from "../src/i18n.js";
import { esc } from "../src/views/html.js";

let A, c, req;
before(async () => {
  A = await startApp();
  req = A.makeUser("ana", ["requestor"]);
  A.makeUser("boss", ["admin"]);
  c = A.client(); await c.login("ana");
});
after(async () => { await A.close(); });

function form(fields = {}, files = []) {
  const fd = new FormData();
  const base = {
    project_name: "Lot 12 Residence", due_date: "2026-12-20", notes: "Porch faces south",
    site_triangle: "on", site_coordinates: "on", site_coordinates_note: "JGD2011 IX",
    floor_foundation: "as_is", floor_fukakiso_height: "provided_specs", floor_offset_150: "as_is",
    floor_texture: "classification", floor_porch: "follow_request", floor_outside_equipment: "follow_request",
    floor_roof_solar: "with", floor_notes: "2F balcony", ...fields,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined) fd.set(k, v);
  for (const f of files) fd.append("files", f);
  return fd;
}

test("form shows every spec item", async () => {
  const r = await c.get("/requests/new");
  assert.equal(r.status, 200);
  for (const k of ["triangle", "coordinates", "sketch", "gl_height", "road_height"]) assert.ok(r.text_.includes(catalogs.en["spec.site." + k]));
  for (const k of ["foundation", "fukakiso_height", "offset_150", "texture", "porch", "outside_equipment", "roof_solar"]) assert.ok(r.text_.includes(`name="floor_${k}"`));
});

test("requires project name", async () => {
  const n = listPlans(A.db).length;
  const r = await c.post("/requests/new", form({ project_name: "  " }));
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes(catalogs.en["error.name_required"]));
  assert.equal(listPlans(A.db).length, n);
});

test("saves specs and attachments as request stage, notifies admin", async () => {
  const r = await c.post("/requests/new", form({}, [filePart("site_sketch.pdf", "pdf"), filePart("coords.dxf", "dxf")]));
  assert.equal(r.status, 303);
  const id = Number(r.headers.get("location").split("/").pop());
  const p = getPlan(A.db, id);
  assert.equal(p.status, "submitted");
  assert.equal(p.specs.floor.texture, "classification");
  assert.deepEqual(p.specs.site.coordinates, { on: true, note: "JGD2011 IX" });
  assert.equal(p.specs.site.sketch, undefined);
  assert.equal(p.specs.floor.notes, "2F balcony");
  const files = planFiles(A.db, id);
  assert.deepEqual(files.map(f => [f.stage, f.original_name]).sort(), [["request", "coords.dxf"], ["request", "site_sketch.pdf"]]);
  assert.equal(A.db.prepare("SELECT COUNT(*) n FROM notifications WHERE plan_id = ? AND action = 'create'").get(id).n, 1);
});

test("invalid choice rejected", async () => {
  const r = await c.post("/requests/new", form({ floor_texture: "blue" }));
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes(esc(catalogs.en["error.invalid_choice"])));
});

test("a bad file rejects the whole submit", async () => {
  const n = listPlans(A.db).length;
  const bad = new File([Buffer.from("MZ\x90\x00 not a dwg")], "virus.dwg");
  const r = await c.post("/requests/new", form({}, [filePart("ok.pdf", "pdf"), bad]));
  assert.equal(r.status, 400);
  assert.ok(r.text_.includes("virus.dwg"));
  assert.equal(listPlans(A.db).length, n);
});

test("only own requests listed", async () => {
  const other = A.makeUser("other", ["requestor"]);
  const o = A.client(); await o.login("other");
  await o.post("/requests/new", form({ project_name: "Other Project" }));
  const mine = await c.get("/requests");
  assert.ok(mine.text_.includes("Lot 12 Residence"));
  assert.ok(!mine.text_.includes("Other Project"));
  void other;
});

test("edit a returned request resubmits it", async () => {
  const r = await c.post("/requests/new", form({ project_name: "Cedar Lane" }));
  const id = Number(r.headers.get("location").split("/").pop());
  const boss = A.db.prepare("SELECT * FROM users WHERE username = 'boss'").get(); boss.roles = ["admin"];
  perform(A.db, getPlan(A.db, id), boss, "return", { comment: "Add the triangle" });
  const page = await c.get(`/requests/${id}/edit`);
  assert.equal(page.status, 200);
  assert.ok(page.text_.includes("Add the triangle"));
  const s = await c.post(`/requests/${id}/edit`, form({ project_name: "Cedar Lane Lot 3", site_sketch: "on" }, [filePart("triangle.pdf", "pdf")]));
  assert.equal(s.status, 303);
  const p = getPlan(A.db, id);
  assert.equal(p.status, "submitted");
  assert.equal(p.project_name, "Cedar Lane Lot 3");
  assert.ok(p.specs.site.sketch.on);
  assert.equal(planFiles(A.db, id).length, 1);
});

test("edit not allowed unless returned and yours", async () => {
  const r = await c.post("/requests/new", form({ project_name: "Not returned" }));
  const id = Number(r.headers.get("location").split("/").pop());
  assert.equal((await c.get(`/requests/${id}/edit`)).status, 404);
});

test("non-requestor gets 404", async () => {
  A.makeUser("enc", ["encoder"]);
  const e = A.client(); await e.login("enc");
  assert.equal((await e.get("/requests/new")).status, 404);
  assert.equal((await e.get("/requests")).status, 404);
});

test("CSRF required on multipart", async () => {
  const fd = form();
  fd.set("_csrf", "wrong");
  const r = await c.post("/requests/new", fd, { csrf: false });
  assert.equal(r.status, 403);
});
