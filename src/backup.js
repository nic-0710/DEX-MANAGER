import { backup as sqliteBackup } from "node:sqlite";
import { mkdirSync, readdirSync, statSync, unlinkSync, createReadStream } from "node:fs";
import { join, basename } from "node:path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export const KEEP_DAYS = 30;

async function s3Upload(env, file, key) {
  const client = new S3Client({ region: env.AWS_REGION || "ap-northeast-1" });
  await client.send(new PutObjectCommand({
    Bucket: env.S3_BUCKET, Key: key, Body: createReadStream(file), ContentLength: statSync(file).size, ServerSideEncryption: "AES256",
  }));
}

/** Copies the live database to BACKUP_DIR/db-YYYYMMDD.sqlite, prunes copies older than 30 days, and uploads to S3 when STORAGE=s3. */
export async function backup(db, env = process.env, { upload = (f, key) => s3Upload(env, f, key) } = {}) {
  const dir = env.BACKUP_DIR || "./data/backups";
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const file = join(dir, `db-${stamp}.sqlite`);
  try { unlinkSync(file); } catch { /* first backup today */ }
  await sqliteBackup(db, file);
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (/^db-\d{8}\.sqlite$/.test(name) && p !== file && statSync(p).mtimeMs < cutoff) unlinkSync(p);
  }
  if (env.STORAGE === "s3" && env.S3_BUCKET) await upload(file, `backups/${basename(file)}`);
  return file;
}
