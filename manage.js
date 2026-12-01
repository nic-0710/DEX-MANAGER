#!/usr/bin/env node
// Admin command line:
//   node manage.js create-admin <username>     (password from ADMIN_PASSWORD or typed in)
//   node manage.js backup                       (copies the database to BACKUP_DIR, and to S3 when STORAGE=s3)
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { openDb } from "./src/db.js";
import { createUser, getUserByName } from "./src/models.js";

export const MIN_ADMIN_PASSWORD = 10;

export function createAdmin(db, username, password) {
  if (!username) throw new Error("username is required");
  if (String(password || "").length < MIN_ADMIN_PASSWORD) throw new Error(`password needs at least ${MIN_ADMIN_PASSWORD} characters`);
  if (getUserByName(db, username)) throw new Error(`user ${username} already exists`);
  return createUser(db, { username, password, displayName: username, roles: ["admin"] });
}

async function askPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pw = await rl.question("Password for the new admin (at least 10 characters): ");
  rl.close();
  return pw;
}

async function main([cmd, arg]) {
  const db = openDb(process.env.DATABASE_PATH || "./data/cadwf.sqlite");
  if (cmd === "create-admin") {
    const u = createAdmin(db, arg, await askPassword());
    console.log(`Created admin "${u.username}". Sign in and change details under Users.`);
  } else if (cmd === "backup") {
    const { backup } = await import("./src/backup.js");
    const file = await backup(db, process.env);
    console.log(`Backup written: ${file}`);
  } else {
    console.log("Usage: node manage.js create-admin <username> | backup");
    process.exitCode = 1;
  }
  db.close();
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
}
