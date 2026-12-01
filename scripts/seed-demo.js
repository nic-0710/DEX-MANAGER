// Fills a local database with demo accounts and plans for trying the app. Never run against the live server.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openDb } from "../src/db.js";
import { createUser, createPlan, getPlan, getUserByName, addFile, addHistory } from "../src/models.js";
import { perform } from "../src/workflow.js";

const path = process.env.DATABASE_PATH || "./data/cadwf.sqlite";
if (process.env.STORAGE === "s3") { console.error("Refusing to seed demo data into an S3-backed (live) setup."); process.exit(1); }
mkdirSync(dirname(path), { recursive: true });
const db = openDb(path);
const PW = "demo-password-1";
const mk = (username, name, roles, extra = {}) => getUserByName(db, username) || createUser(db, { username, password: PW, displayName: name, roles, ...extra });

const u = {
  req: mk("ana.reyes", "Ana Reyes", ["requestor"]),
  adm: mk("mark.santos", "Mark Santos", ["admin", "checker"]),
  enc: mk("joy.cruz", "Joy Cruz", ["encoder"]),
  enc2: mk("leo.garcia", "Leo Garcia", ["encoder"]),
  chk: mk("rica.lim", "Rica Lim", ["checker"]),
  jp: mk("kenji.sato", "Kenji Sato", ["japan_checker"], { language: "ja", timezone: "Asia/Tokyo" }),
};

if (db.prepare("SELECT COUNT(*) n FROM plans").get().n === 0) {
  const spec = (site, floor = {}) => ({ site, floor: { foundation: "as_is", fukakiso_height: "as_is", offset_150: "provided_specs", texture: "follow_request", porch: "follow_request", outside_equipment: "follow_request", roof_solar: "without", notes: "", ...floor } });
  const plan = (name, due, specs) => {
    const id = createPlan(db, { projectName: name, dueDate: due, requestorId: u.req.id, specs });
    addHistory(db, { planId: id, actorId: u.req.id, action: "create", to: "submitted" });
    return id;
  };
  const fakeFile = (id, stage, name, by) => addFile(db, { planId: id, stage, originalName: name, storageKey: `demo/${id}/${stage}/${name}`, size: 0, contentType: "application/octet-stream", uploadedBy: by.id });
  const go = (id, who, action, opts) => perform(db, getPlan(db, id), who, action, opts);

  plan("Maple Court A (demo)", "2026-12-12", spec({ coordinates: { on: true, note: "" }, sketch: { on: true, note: "" } }));
  const a = plan("Lot 12 Residence (demo)", "2026-12-08", spec({ triangle: { on: true, note: "" }, gl_height: { on: true, note: "GL +250" } }, { texture: "classification", roof_solar: "with" }));
  go(a, u.adm, "accept", { encoderId: u.enc.id, checkerId: u.chk.id });
  const b = plan("Hillside Duplex (demo)", "2026-12-04", spec({ sketch: { on: true, note: "" } }));
  go(b, u.adm, "accept", { encoderId: u.enc2.id, checkerId: u.chk.id });
  fakeFile(b, "encoded", "hillside.dwg", u.enc2); go(b, u.enc2, "submit");
  const c = plan("Riverside House (demo)", "2026-11-28", spec({ triangle: { on: true, note: "" } }));
  go(c, u.adm, "accept", { encoderId: u.enc.id, checkerId: u.adm.id });
  fakeFile(c, "encoded", "riverside.dwg", u.enc); go(c, u.enc, "submit");
  fakeFile(c, "finished", "riverside_final.dwg", u.adm); go(c, u.adm, "send_japan");
  console.log("Demo plans created (demo files are placeholders and won't download).");
}
console.log(`Demo accounts (password ${PW}): ${Object.values(u).map(x => x.username).join(", ")}`);
db.close();
