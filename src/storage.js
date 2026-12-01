import { mkdirSync, createReadStream, statSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { contentDisposition } from "./files.js";

/**
 * Storage interface:
 *   save(srcPath, key, contentType) -> Promise<void>
 *   open(key) -> Promise<Readable>
 *   downloadUrl(key, filename, { inline }) -> Promise<string|null>   (null = stream it through the app)
 */
export class LocalStorage {
  constructor(root) { this.root = resolve(root); mkdirSync(this.root, { recursive: true }); }
  #path(key) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error("bad storage key");
    return p;
  }
  async save(src, key, _contentType) {
    const p = this.#path(key);
    await mkdir(dirname(p), { recursive: true });
    await copyFile(src, p);
  }
  async open(key) { return createReadStream(this.#path(key)); }
  size(key) { return statSync(this.#path(key)).size; }
  async downloadUrl() { return null; }
}

export class S3Storage {
  constructor({ bucket, region, client }) {
    this.bucket = bucket;
    this.client = client || new S3Client({ region });
  }
  async save(src, key, contentType) {
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket, Key: key, Body: createReadStream(src), ContentLength: statSync(src).size,
      ContentType: contentType, ServerSideEncryption: "AES256",
    }));
  }
  async open(key) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return r.Body;
  }
  async downloadUrl(key, filename, { inline = false, contentType } = {}) {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket, Key: key,
      ResponseContentDisposition: contentDisposition(filename, inline),
      ...(contentType ? { ResponseContentType: contentType } : {}),
    });
    return getSignedUrl(this.client, cmd, { expiresIn: 300 });
  }
}

/** Picks the storage from env: STORAGE=local (UPLOAD_DIR) or STORAGE=s3 (S3_BUCKET, AWS_REGION). */
export function storageFromEnv(env = process.env) {
  if (env.STORAGE === "s3") {
    if (!env.S3_BUCKET) throw new Error("S3_BUCKET is required when STORAGE=s3");
    return new S3Storage({ bucket: env.S3_BUCKET, region: env.AWS_REGION || "ap-northeast-1" });
  }
  return new LocalStorage(env.UPLOAD_DIR || "./data/uploads");
}
