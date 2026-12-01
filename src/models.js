import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { nowIso } from "./db.js";

export const ROLES = ["requestor", "admin", "encoder", "checker", "japan_checker"];
export const STATUSES = ["submitted", "returned", "encoding", "checking", "sent_japan", "completed", "cancelled"];
export const OPEN_STATUSES = STATUSES.filter(s => s !== "completed" && s !== "cancelled");
export const LANGS = ["en", "ja"];
export const TIMEZONES = ["Asia/Manila", "Asia/Tokyo"];

// ---- users ----
export function hashPassword(pw) {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function checkPassword(user, pw) {
  if (!user?.password_hash) return false;
  const [kind, saltHex, hashHex] = user.password_hash.split("$");
  if (kind !== "scrypt") return false;
  const want = Buffer.from(hashHex, "hex");
  const got = scryptSync(String(pw), Buffer.from(saltHex, "hex"), want.length);
  return timingSafeEqual(want, got);
}

const parseUser = row => row ? { ...row, roles: row.roles ? row.roles.split(",") : [] } : null;
export const hasRole = (u, r) => !!u && u.roles.includes(r);
export const isAdmin = u => hasRole(u, "admin");

export function createUser(db, { username, password, displayName, roles, language = "en", timezone = "Asia/Manila" }) {
  const clean = roles.filter(r => ROLES.includes(r));
  if (!clean.length) throw new Error("roles_required");
  const r = db.prepare(`INSERT INTO users (username, password_hash, display_name, roles, language, timezone, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(username.trim(), hashPassword(password), (displayName || username).trim(), clean.join(","),
    LANGS.includes(language) ? language : "en", TIMEZONES.includes(timezone) ? timezone : "Asia/Manila", nowIso());
  return getUser(db, Number(r.lastInsertRowid));
}

export const getUser = (db, id) => parseUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
export const getUserByName = (db, username) => parseUser(db.prepare("SELECT * FROM users WHERE username = ?").get(String(username).trim()));
export const listUsers = db => db.prepare("SELECT * FROM users ORDER BY display_name").all().map(parseUser);
export const usersWithRole = (db, role) => listUsers(db).filter(u => u.active && hasRole(u, role));

export function updateUser(db, id, { displayName, roles, language, timezone, active }) {
  db.prepare(`UPDATE users SET display_name = ?, roles = ?, language = ?, timezone = ?, active = ? WHERE id = ?`)
    .run(displayName, roles.filter(r => ROLES.includes(r)).join(","), language, timezone, active ? 1 : 0, id);
}

export function setPassword(db, id, pw) {
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(pw), id);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
}

// ---- plans ----
const parsePlan = row => row ? { ...row, specs: JSON.parse(row.specs || "{}") } : null;

export function createPlan(db, { projectName, dueDate = null, requestorId, specs, notes = "" }) {
  const now = nowIso();
  const r = db.prepare(`INSERT INTO plans (project_name, due_date, requestor_id, specs, notes, status_changed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(projectName, dueDate || null, requestorId, JSON.stringify(specs), notes, now, now);
  return Number(r.lastInsertRowid);
}

export const getPlan = (db, id) => parsePlan(db.prepare("SELECT * FROM plans WHERE id = ?").get(id));
export const listPlans = db => db.prepare("SELECT * FROM plans ORDER BY id DESC").all().map(parsePlan);

// ---- files ----
export function addFile(db, { planId, stage, originalName, storageKey, size, contentType, uploadedBy }) {
  const { v } = db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS v FROM plan_files WHERE plan_id = ? AND stage = ? AND original_name = ?")
    .get(planId, stage, originalName);
  const r = db.prepare(`INSERT INTO plan_files (plan_id, stage, version, original_name, storage_key, size, content_type, uploaded_by, uploaded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(planId, stage, v, originalName, storageKey, size, contentType, uploadedBy, nowIso());
  return db.prepare("SELECT * FROM plan_files WHERE id = ?").get(Number(r.lastInsertRowid));
}
export const planFiles = (db, planId) => db.prepare("SELECT * FROM plan_files WHERE plan_id = ? ORDER BY stage, original_name, version DESC").all(planId);
export const getFile = (db, id) => db.prepare("SELECT * FROM plan_files WHERE id = ?").get(id);
export const nextVersion = (db, planId, stage, name) =>
  db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS v FROM plan_files WHERE plan_id = ? AND stage = ? AND original_name = ?").get(planId, stage, name).v;

// ---- history ----
export function addHistory(db, { planId, actorId, action, from = null, to = null, comment = "" }) {
  db.prepare(`INSERT INTO history (plan_id, actor_id, action, from_status, to_status, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(planId, actorId, action, from, to, comment, nowIso());
}
export const planHistory = (db, planId) => db.prepare("SELECT * FROM history WHERE plan_id = ? ORDER BY id DESC").all(planId);
