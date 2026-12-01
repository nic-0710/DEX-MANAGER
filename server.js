import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { openDb } from "./src/db.js";
import { storageFromEnv } from "./src/storage.js";
import { createApp } from "./src/app.js";

const env = process.env;
const dbPath = env.DATABASE_PATH || "./data/cadwf.sqlite";
mkdirSync(dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const storage = storageFromEnv(env);

const mailEnabled = env.MAIL_ENABLED === "true";
let sendMail = null;
if (mailEnabled) {
  if (!env.MAIL_FROM) throw new Error("MAIL_FROM is required when MAIL_ENABLED=true");
  const ses = new SESv2Client({ region: env.SES_REGION || env.AWS_REGION || "ap-northeast-1" });
  sendMail = ({ to, subject, text }) => ses.send(new SendEmailCommand({
    FromEmailAddress: env.MAIL_FROM,
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: subject, Charset: "UTF-8" }, Body: { Text: { Data: text, Charset: "UTF-8" } } } },
  }));
}

const app = createApp({
  db, storage,
  config: {
    secureCookies: env.SESSION_COOKIE_SECURE === "true",
    baseUrl: env.BASE_URL || "",
    mailEnabled, sendMail,
    tmpDir: env.TMP_DIR || "./data/tmp",
  },
});

const port = Number(env.PORT || 8000);
const server = app.listen(port, env.HOST || "0.0.0.0", () => console.log(`CAD Workflow listening on :${port}`));
const stop = () => server.close(() => { db.close(); process.exit(0); });
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
