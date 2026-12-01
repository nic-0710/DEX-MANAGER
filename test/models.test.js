import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createUser, hasRole, checkPassword, createPlan, getPlan } from "../src/models.js";

test("user roles", () => {
  const db = openDb(":memory:");
  const u = createUser(db, { username: "a", password: "pw-1234567890", roles: ["admin", "checker"] });
  assert.equal(hasRole(u, "checker"), true);
  assert.equal(hasRole(u, "encoder"), false);
});

test("password is hashed", () => {
  const db = openDb(":memory:");
  const u = createUser(db, { username: "a", password: "pw-1234567890", roles: ["requestor"] });
  assert.notEqual(u.password_hash, "pw-1234567890");
  assert.ok(!u.password_hash.includes("pw-1234567890"));
  assert.equal(checkPassword(u, "pw-1234567890"), true);
  assert.equal(checkPassword(u, "wrong"), false);
});

test("usernames are unique, case-insensitive", () => {
  const db = openDb(":memory:");
  createUser(db, { username: "Ana", password: "pw-1234567890", roles: ["requestor"] });
  assert.throws(() => createUser(db, { username: "ana", password: "pw-1234567890", roles: ["requestor"] }));
});

test("plan defaults", () => {
  const db = openDb(":memory:");
  const u = createUser(db, { username: "a", password: "pw-1234567890", roles: ["requestor"] });
  const p = getPlan(db, createPlan(db, { projectName: "Lot 12", requestorId: u.id, specs: { site: {}, floor: {} } }));
  assert.equal(p.status, "submitted");
  assert.equal(p.sent_to_japan, 0);
  assert.deepEqual(p.specs, { site: {}, floor: {} });
});
