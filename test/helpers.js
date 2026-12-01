import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { createUser } from "../src/models.js";
import { LocalStorage } from "../src/storage.js";

export const PW = "pw-1234567890";

/** Valid first bytes for each allowed file type. */
export const HEADS = {
  pdf: Buffer.from("%PDF-1.7\n%âãÏÓ\n"),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]),
  dwg: Buffer.concat([Buffer.from("AC1032"), Buffer.alloc(20)]),
  dxf: Buffer.from("  0\r\nSECTION\r\n  2\r\nHEADER\r\n"),
};

/** A FormData file part. */
export const filePart = (name, ext, extra = Buffer.alloc(0)) => new File([Buffer.concat([HEADS[ext], extra])], name);


/** Start the app on a random port with a fresh in-memory DB and temp upload folder. */
export async function startApp(config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cadwf-"));
  const db = openDb(":memory:");
  const storage = new LocalStorage(join(dir, "uploads"));
  const sent = [];
  const app = createApp({ db, storage, config: { tmpDir: join(dir, "tmp"), sendMail: async m => sent.push(m), ...config } });
  const server = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, db, storage, sent, dir,
    makeUser: (username, roles, extra = {}) => createUser(db, { username, password: PW, displayName: username, roles, ...extra }),
    client: () => new Client(url),
    close: async () => { await new Promise(r => server.close(r)); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

/** Minimal browser: cookie jar + CSRF token picked up from any HTML page. Never follows redirects. */
export class Client {
  constructor(base) { this.base = base; this.cookies = new Map(); this.csrf = null; }
  #cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "); }
  async #send(path, init = {}) {
    const res = await fetch(this.base + path, { redirect: "manual", ...init, headers: { cookie: this.#cookieHeader(), ...(init.headers || {}) } });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i), val = pair.slice(i + 1);
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || val === "") this.cookies.delete(name); else this.cookies.set(name, val);
    }
    const type = res.headers.get("content-type") || "";
    res.text_ = type.includes("text/html") ? await res.text() : null;
    if (res.text_) { const m = res.text_.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]; }
    return res;
  }
  get(path) { return this.#send(path); }
  /** GET and follow redirects (max 5); returns the final response. */
  async follow(path) {
    let r = await this.#send(path);
    for (let i = 0; i < 5 && r.status >= 300 && r.status < 400; i++) r = await this.#send(r.headers.get("location"));
    return r;
  }
  async post(path, data = {}, { csrf = true } = {}) {
    if (csrf && !this.csrf) await this.get("/login");
    if (data instanceof FormData) {
      if (csrf) data.set("_csrf", this.csrf);
      return this.#send(path, { method: "POST", body: data });
    }
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(data)) for (const x of [].concat(v)) body.append(k, x ?? "");
    if (csrf) body.set("_csrf", this.csrf);
    return this.#send(path, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
  }
  async login(username, password = PW) {
    await this.get("/login");
    const r = await this.post("/login", { username, password });
    await this.follow("/");       // pick up the new session's CSRF token
    return r;
  }
}
