import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateUpload, FileRejected, contentDisposition } from "../src/files.js";
import { LocalStorage, S3Storage } from "../src/storage.js";
import { S3Client } from "@aws-sdk/client-s3";

export const HEADS = {
  pdf: Buffer.from("%PDF-1.7\n%âãÏÓ\n"),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]),
  dwg: Buffer.concat([Buffer.from("AC1032"), Buffer.alloc(20)]),
  dxf: Buffer.from("  0\r\nSECTION\r\n  2\r\nHEADER\r\n"),
};
const rejected = fn => { try { fn(); } catch (e) { return e instanceof FileRejected; } return false; };

test("accepts each allowed type", () => {
  for (const [ext, head] of Object.entries(HEADS)) assert.equal(validateUpload(`a.${ext}`, head), ext);
  assert.equal(validateUpload("a.jpeg", HEADS.jpg), "jpeg");
});
test("rejects a renamed exe", () => {
  assert.ok(rejected(() => validateUpload("x.dwg", Buffer.from("MZ\x90\x00\x03\x00\x00\x00"))));
});
test("rejects unknown extension", () => {
  assert.ok(rejected(() => validateUpload("x.zip", Buffer.from("PK\x03\x04"))));
  assert.ok(rejected(() => validateUpload("noext", HEADS.pdf)));
});
test("rejects mismatched type (png named .pdf)", () => {
  assert.ok(rejected(() => validateUpload("x.pdf", HEADS.png)));
});
test("extension is case-insensitive", () => {
  assert.equal(validateUpload("A.PDF", HEADS.pdf), "pdf");
});
test("Japanese filename is fine", () => {
  assert.equal(validateUpload("配置図.dwg", HEADS.dwg), "dwg");
});
test("binary DXF accepted", () => {
  assert.equal(validateUpload("b.dxf", Buffer.from("AutoCAD Binary DXF\r\n\x1a\x00")), "dxf");
});
test("content-disposition keeps Japanese name", () => {
  const cd = contentDisposition("配置図.dwg");
  assert.match(cd, /^attachment; filename="[^"]*"; filename\*=UTF-8''%E9%85%8D%E7%BD%AE%E5%9B%B3\.dwg$/);
  assert.match(contentDisposition("a b'(1).pdf", true), /^inline;.*filename\*=UTF-8''a%20b%27%281%29\.pdf$/);
});

test("local storage round trip", async () => {
  const dir = mkdtempSync(join(tmpdir(), "st-"));
  try {
    const s = new LocalStorage(join(dir, "up"));
    const src = join(dir, "src.bin"); writeFileSync(src, Buffer.from("hello"));
    await s.save(src, "plans/1/request/v1-x.pdf", "application/pdf");
    const chunks = []; for await (const c of await s.open("plans/1/request/v1-x.pdf")) chunks.push(c);
    assert.equal(Buffer.concat(chunks).toString(), "hello");
    assert.equal(await s.downloadUrl("plans/1/request/v1-x.pdf", "x.pdf"), null);
    assert.ok(rejected(() => { throw new FileRejected("type"); }));
    await assert.rejects(s.save(src, "../escape.pdf", "application/pdf"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("S3 storage: put and presigned URL with Japanese name", async () => {
  const dir = mkdtempSync(join(tmpdir(), "s3-"));
  try {
    const client = new S3Client({ region: "ap-northeast-1", credentials: { accessKeyId: "AKIATEST", secretAccessKey: "secret" } });
    const sent = [];
    client.send = async cmd => { sent.push(cmd); return {}; };
    const s = new S3Storage({ bucket: "cad-bucket", region: "ap-northeast-1", client });
    const src = join(dir, "a.dwg"); writeFileSync(src, HEADS.dwg);
    await s.save(src, "plans/1/encoded/v1-x.dwg", "application/acad");
    assert.equal(sent[0].constructor.name, "PutObjectCommand");
    assert.equal(sent[0].input.Bucket, "cad-bucket");
    assert.equal(sent[0].input.Key, "plans/1/encoded/v1-x.dwg");
    assert.equal(sent[0].input.ServerSideEncryption, "AES256");
    const url = await s.downloadUrl("plans/1/encoded/v1-x.dwg", "配置図.dwg");
    assert.match(url, /^https:\/\/cad-bucket\.s3\.ap-northeast-1\.amazonaws\.com\/plans\/1\/encoded\/v1-x\.dwg\?/);
    assert.match(decodeURIComponent(url), /filename\*=UTF-8''%E9%85%8D%E7%BD%AE%E5%9B%B3\.dwg/);
    assert.match(url, /X-Amz-Expires=300/);
    void readFileSync;
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
