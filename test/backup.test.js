import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/db.js";
import { createUser } from "../src/models.js";
import { backup } from "../src/backup.js";

test("backup writes a readable copy and keeps 30 days", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bk-"));
  try {
    const db = openDb(join(dir, "live.sqlite"));
    createUser(db, { username: "ana", password: "pw-1234567890", roles: ["requestor"] });
    const old = join(dir, "backups", "db-20200101.sqlite");
    const recent = join(dir, "backups", "db-20991231.sqlite");
    const { mkdirSync } = await import("node:fs"); mkdirSync(join(dir, "backups"), { recursive: true });
    writeFileSync(old, "x"); writeFileSync(recent, "y");
    utimesSync(old, new Date(Date.now() - 31 * 864e5), new Date(Date.now() - 31 * 864e5));
    const uploaded = [];
    const file = await backup(db, { BACKUP_DIR: join(dir, "backups") }, { upload: async (f, key) => uploaded.push(key) });
    assert.match(file, /db-\d{8}\.sqlite$/);
    const copy = new DatabaseSync(file);
    assert.equal(copy.prepare("SELECT username FROM users").get().username, "ana");
    copy.close();
    const left = readdirSync(join(dir, "backups"));
    assert.ok(!left.includes("db-20200101.sqlite"), "older than 30 days removed");
    assert.ok(left.includes("db-20991231.sqlite"));
    assert.equal(uploaded.length, 0, "no S3 upload unless STORAGE=s3");
    await backup(db, { BACKUP_DIR: join(dir, "backups"), STORAGE: "s3", S3_BUCKET: "b" }, { upload: async (f, key) => uploaded.push(key) });
    assert.match(uploaded[0], /^backups\/db-\d{8}\.sqlite$/);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
