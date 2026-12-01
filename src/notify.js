import { Router } from "express";
import { nowIso } from "./db.js";
import { translator, formatDt } from "./i18n.js";
import { getUser, getPlan, usersWithRole } from "./models.js";
import { requireLogin } from "./auth.js";
import { html } from "./views/html.js";
import { sendPage, csrfField } from "./views/layout.js";

const ids = list => list.map(u => (typeof u === "object" ? u?.id : u)).filter(Boolean);

/** Who hears about each action (the actor is always removed). */
function recipients(db, plan, action, opts) {
  const admins = usersWithRole(db, "admin"), japan = usersWithRole(db, "japan_checker");
  const p = plan;
  switch (action) {
    case "create": case "resubmit": return ids(admins);
    case "accept": return ids([p.encoder_id, p.checker_id, p.requestor_id]);
    case "return": return ids([p.requestor_id]);
    case "submit": return ids([p.checker_id]);
    case "revise": return ids([p.encoder_id]);
    case "send_japan": return [...ids(japan), p.requestor_id];
    case "japan_revise": return [p.checker_id, ...ids(admins)].filter(Boolean);
    case "complete": return [p.requestor_id, p.encoder_id, p.checker_id, ...ids(admins)].filter(Boolean);
    case "cancel": return ids([p.requestor_id, p.encoder_id, p.checker_id]);
    case "reassign": return opts.recipients || [];
    default: return [];
  }
}

export const notifyText = (t, plan, action) => t("notify." + action, { plan: plan.id, project: plan.project_name });

/** Records in-app notifications and, when mail is on, emails each recipient in their own language. */
export function notifyTransition(ctx, plan, action, actor, opts = {}) {
  const { db, config } = ctx;
  const to = [...new Set(recipients(db, plan, action, opts))].filter(id => id !== actor.id);
  const now = nowIso();
  const ins = db.prepare("INSERT INTO notifications (user_id, plan_id, action, created_at) VALUES (?, ?, ?, ?)");
  const users = to.map(id => getUser(db, id)).filter(u => u?.active);
  for (const u of users) ins.run(u.id, plan.id, action, now);
  if (config.mailEnabled && config.sendMail) {
    for (const u of users.filter(x => x.email)) {
      const t = translator(u.language), text = notifyText(t, plan, action);
      const url = `${(config.baseUrl || "").replace(/\/$/, "")}/plans/${plan.id}`;
      config.sendMail({ to: u.email, subject: t("mail.subject", { text }), text: t("mail.body", { text, url }) })
        .catch(err => console.error("mail failed", u.id, err?.message));
    }
  }
}

export const unreadCount = (db, userId) => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0").get(userId).n;

export function unreadMiddleware({ db }) {
  return (req, res, next) => { if (req.user) req.unread = unreadCount(db, req.user.id); next(); };
}

export function notificationRoutes({ db }) {
  const r = Router();
  r.get("/notifications", requireLogin, (req, res) => {
    const rows = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100").all(req.user.id);
    const t = req.t;
    sendPage(req, res, {
      title: t("ui.notifications"),
      body: html`<div class="row"><h1>${t("ui.notifications")}</h1>
        <form method="post" action="/notifications/read-all" class="inline spacer">${csrfField(req)}<button class="btn" type="submit">${t("ui.mark_all_read")}</button></form></div>
        <div class="panel">${rows.length ? rows.map(n => {
          const p = getPlan(db, n.plan_id);
          return html`<a class="notif ${n.read ? "" : "unread"}" href="/notifications/${n.id}/open">
            <div>${p ? notifyText(t, p, n.action) : "#" + n.plan_id}</div><div class="when mono">${formatDt(n.created_at, req.tz)}</div></a>`;
        }) : html`<p class="muted">${t("ui.no_notifications")}</p>`}</div>`,
    });
  });
  r.get("/notifications/:id/open", requireLogin, (req, res) => {
    const n = db.prepare("SELECT * FROM notifications WHERE id = ? AND user_id = ?").get(Number(req.params.id), req.user.id);
    if (!n) return res.render404();
    db.prepare("UPDATE notifications SET read = 1 WHERE id = ?").run(n.id);
    res.redirect(303, `/plans/${n.plan_id}`);
  });
  r.post("/notifications/read-all", requireLogin, (req, res) => {
    db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").run(req.user.id);
    res.redirect(303, "/notifications");
  });
  return r;
}
