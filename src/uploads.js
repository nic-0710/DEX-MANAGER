import multer from "multer";
import { open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { validateUpload, FileRejected, CONTENT_TYPES } from "./files.js";
import { addFile } from "./models.js";
import { checkCsrf } from "./auth.js";
import { errorPage } from "./views/layout.js";

/** Multipart parser for the "files" field, writing to temp disk; enforces the size limit and CSRF. */
export function uploadMiddleware(ctx) {
  const m = multer({
    dest: ctx.config.tmpDir,
    defParamCharset: "utf8",
    limits: { fileSize: ctx.config.maxUploadBytes, files: 20, fields: 60, fieldNameSize: 100, fieldSize: 64 * 1024, parts: 80 },
  }).array("files", 20);
  return (req, res, next) => m(req, res, err => {
    if (err) { cleanup(req); return next(err); }
    if (!checkCsrf(req)) { cleanup(req); return errorPage(req, res, 403, "error.csrf"); }
    req.files = (req.files || []).filter(f => f.originalname && f.size >= 0);
    next();
  });
}

export async function cleanup(req) {
  await Promise.all((req.files || []).map(f => unlink(f.path).catch(() => {})));
}

async function head(path) {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(2048);
    const { bytesRead } = await fh.read(buf, 0, 2048, 0);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
}

/** Checks every uploaded file; throws FileRejected naming the first bad one. Returns [{file, ext}]. */
export async function checkFiles(files) {
  const out = [];
  for (const f of files) out.push({ file: f, ext: validateUpload(f.originalname, await head(f.path)) });
  return out;
}

/** Stores checked files for a plan and records them. Removes the temp files. */
export async function storeFiles(ctx, checked, { planId, stage, userId }) {
  const saved = [];
  try {
    for (const { file, ext } of checked) {
      const key = `plans/${planId}/${stage}/${randomUUID()}.${ext}`;
      await ctx.storage.save(file.path, key, CONTENT_TYPES[ext]);
      saved.push(addFile(ctx.db, { planId, stage, originalName: file.originalname, storageKey: key, size: file.size, contentType: CONTENT_TYPES[ext], uploadedBy: userId }));
    }
  } finally {
    await Promise.all(checked.map(({ file }) => unlink(file.path).catch(() => {})));
  }
  return saved;
}

export { FileRejected };
