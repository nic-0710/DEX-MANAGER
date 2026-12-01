import express from "express";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionMiddleware, csrfMiddleware, authRoutes } from "./auth.js";
import { notFoundPage, errorPage } from "./views/layout.js";
import { notifyTransition, unreadMiddleware, notificationRoutes } from "./notify.js";
import { setAfterTransition } from "./workflow.js";
import { requestRoutes } from "./routes/requests.js";
import { planRoutes } from "./routes/plans.js";
import { adminRoutes } from "./routes/admin.js";

const PUBLIC = fileURLToPath(new URL("../public", import.meta.url));

/**
 * createApp({ db, storage, config }) -> express app
 * config: secureCookies, sessionIdleHours (8), maxUploadBytes (100 MB), tmpDir, baseUrl,
 *         mailEnabled, sendMail(async {to, subject, text})
 */
export function createApp({ db, storage, config = {} }) {
  const cfg = { maxUploadBytes: 100 * 1024 * 1024, sessionIdleHours: 8, tmpDir: join(tmpdir(), "cadwf-uploads"), ...config };
  mkdirSync(cfg.tmpDir, { recursive: true });
  const ctx = { db, storage, config: cfg };
  setAfterTransition(db, (_db, plan, action, actor, opts) => notifyTransition(ctx, plan, action, actor, opts));

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'");
    next();
  });
  app.use("/static", express.static(PUBLIC, { maxAge: "1h" }));
  app.use(express.urlencoded({ extended: false, limit: "1mb" }));
  app.use(sessionMiddleware(ctx));
  app.use(csrfMiddleware);
  app.use(unreadMiddleware(ctx));

  app.use(authRoutes(ctx));
  app.use(notificationRoutes(ctx));
  app.use(requestRoutes(ctx));
  app.use(planRoutes(ctx));
  app.use(adminRoutes(ctx));

  app.use((req, res) => notFoundPage(req, res));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (!req.t) return res.status(500).send("Server error");
    if (err?.code === "LIMIT_FILE_SIZE") return errorPage(req, res, 413, "error.too_large");
    console.error(err);
    errorPage(req, res, 500, "ui.error_title");
  });
  return app;
}
