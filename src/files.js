export class FileRejected extends Error {
  constructor(code, filename = "") { super(code); this.code = code; this.filename = filename; }
}

export const CONTENT_TYPES = {
  dxf: "image/vnd.dxf", dwg: "image/vnd.dwg", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", pdf: "application/pdf",
};
export const INLINE_TYPES = new Set(["png", "jpg", "jpeg", "pdf"]);
export const ACCEPT_ATTR = ".dxf,.dwg,.png,.jpg,.jpeg,.pdf";

const startsWith = (buf, bytes) => buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

const looksLikeDxf = head => {
  if (head.toString("latin1", 0, 18) === "AutoCAD Binary DXF") return true;
  // ASCII DXF: plain text (no NUL bytes) with a SECTION group near the start.
  const sample = head.subarray(0, 2048);
  if (sample.includes(0)) return false;
  return /(^|\n)\s*0\s*\r?\n\s*SECTION\b/.test(sample.toString("latin1"));
};

const CHECKS = {
  pdf: h => h.toString("latin1", 0, 5) === "%PDF-",
  png: h => startsWith(h, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: h => startsWith(h, [0xff, 0xd8, 0xff]),
  jpeg: h => startsWith(h, [0xff, 0xd8, 0xff]),
  dwg: h => /^AC(10\d\d|1\.\d\d|2\.\d\d)/.test(h.toString("latin1", 0, 6)),
  dxf: looksLikeDxf,
};

/** Returns the lower-case extension when both the name and the first bytes match an allowed type. */
export function validateUpload(filename, head) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(filename || ""));
  const ext = m ? m[1].toLowerCase() : "";
  if (!CHECKS[ext] || !CHECKS[ext](head)) throw new FileRejected("type", filename);
  return ext;
}

const rfc5987 = s => encodeURIComponent(s).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** Content-Disposition that keeps non-ASCII names (RFC 6266 / 5987) with an ASCII fallback. */
export function contentDisposition(filename, inline = false) {
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${rfc5987(filename)}`;
}
