import { Router } from "express";
import { getPlan, listPlans, planFiles, getFile, planHistory, hasRole, isAdmin, usersWithRole } from "../models.js";
import { requireLogin, requireRoles } from "../auth.js";
import { perform, reassign, availableActions, RULES, WorkflowError } from "../workflow.js";
import { uploadMiddleware, checkFiles, storeFiles, cleanup, FileRejected } from "../uploads.js";
import { ACCEPT_ATTR, INLINE_TYPES, contentDisposition } from "../files.js";
import { formatDt } from "../i18n.js";
import { html, raw } from "../views/html.js";
import { sendPage, csrfField } from "../views/layout.js";
import { pill, isOverdue, daysAtStep, isClosed, userNames } from "../views/components.js";
import { SITE_ITEMS, FLOOR_ITEMS } from "./requests.js";

/** Who may open a plan: admin, its requestor, its encoder/checker, and Japan Checkers once it was sent to Japan. */
export const canView = (p, u) => !!p && !!u && (isAdmin(u) || p.requestor_id === u.id || p.encoder_id === u.id || p.checker_id === u.id
  || (hasRole(u, "japan_checker") && p.sent_to_japan === 1));

/** The file stage this user may upload to right now, or null. */
export function uploadStage(p, u) {
  if (p.status === "encoding" && (p.encoder_id === u.id || isAdmin(u))) return "encoded";
  if (p.status === "checking" && (p.checker_id === u.id || isAdmin(u))) return "finished";
  return null;
}

const ext = name => (name.split(".").pop() || "").toLowerCase();
const PRIMARY = new Set(["accept", "resubmit", "submit", "send_japan", "complete"]);

export function planRoutes(ctx) {
  const { db, storage } = ctx;
  const r = Router();
  const upload = uploadMiddleware(ctx);
  const load = req => { const p = getPlan(db, Number(req.params.id)); return canView(p, req.user) ? p : null; };

  r.get("/work", requireLogin, requireRoles("encoder", "checker", "japan_checker"), (req, res) => {
    const u = req.user, t = req.t, all = listPlans(db), names = userNames(db);
    const groups = [];
    if (hasRole(u, "encoder")) groups.push(["ui.q_encoder", all.filter(p => p.status === "encoding" && p.encoder_id === u.id)]);
    if (hasRole(u, "checker")) groups.push(["ui.q_checker", all.filter(p => p.status === "checking" && p.checker_id === u.id)]);
    if (hasRole(u, "japan_checker")) groups.push(["ui.q_japan_checker", all.filter(p => p.status === "sent_japan")]);
    const sortDue = list => list.sort((a, b) => (isOverdue(b, req.tz) - isOverdue(a, req.tz)) || (a.due_date || "9").localeCompare(b.due_date || "9"));
    sendPage(req, res, {
      title: t("ui.my_work"), current: "work",
      body: html`<h1>${t("ui.my_work")}</h1>${groups.map(([k, list]) => html`<section class="stack">
        <div class="row"><h2>${t(k)}</h2><span class="muted">${t("ui.waiting", { n: list.length })}</span></div>
        ${list.length ? html`<div class="queue">${sortDue(list).map(p => html`<a class="card" href="/plans/${p.id}">
          <span><span class="mono muted">#${p.id}</span> <b>${p.project_name}</b></span>${pill(t, p.status)}
          <span class="meta">${t("ui.due_date")}: <span class="mono">${p.due_date || "—"}</span> ${isOverdue(p, req.tz) ? html`<span class="od">${t("ui.overdue")}</span>` : ""}
            · ${t("ui.col_days")}: <span class="mono">${daysAtStep(p)}</span></span>
          <span class="meta">${t("ui.requestor")}: ${names.get(p.requestor_id)}</span></a>`)}</div>` : html`<p class="muted">${t("ui.queue_empty")}</p>`}
      </section>`)}`,
    });
  });

  r.get("/plans/:id", requireLogin, (req, res) => {
    const p = load(req);
    if (!p) return res.render404();
    const t = req.t, u = req.user, names = userNames(db);
    const files = planFiles(db, p.id), hist = planHistory(db, p.id), acts = availableActions(p, u), stage = uploadStage(p, u);
    const needComment = acts.some(a => RULES[a].comment);
    const sel = (name, list, cur) => html`<select name="${name}" id="${name}"><option value="">${t("ui.choose")}</option>
      ${list.map(x => html`<option value="${x.id}" ${cur === x.id ? raw("selected") : ""}>${x.display_name}</option>`)}</select>`;
    const encoders = usersWithRole(db, "encoder"), checkers = usersWithRole(db, "checker");
    const site = p.specs.site || {}, floor = p.specs.floor || {};

    const fileList = st => {
      const fs = files.filter(f => f.stage === st);
      return html`<div class="stack"><h3>${t("ui.stage_" + st)}</h3>${fs.length ? fs.map(f => html`<div class="file">
        <span class="ext">${ext(f.original_name)}</span><span class="fname">${f.original_name}</span>
        <span class="mono muted">${t("ui.version", { n: f.version })}</span>
        <span class="muted">${names.get(f.uploaded_by)} · <span class="mono">${formatDt(f.uploaded_at, req.tz)}</span></span>
        <span class="spacer row">${INLINE_TYPES.has(ext(f.original_name)) ? html`<a class="btn" href="/files/${f.id}?inline=1" target="_blank" rel="noopener">${t("ui.view")}</a>` : ""}
          <a class="btn" href="/files/${f.id}">${t("ui.download")}</a></span></div>`) : html`<p class="hint">${t("ui.no_files")}</p>`}</div>`;
    };

    const body = html`<div class="row"><a class="btn" href="/">← ${t("ui.back")}</a></div>
    <div class="row"><h1><span class="mono muted">#${p.id}</span> ${p.project_name}</h1>${pill(t, p.status)}
      ${isOverdue(p, req.tz) ? html`<span class="od">${t("ui.overdue")}</span>` : ""}
      ${p.status === "returned" && p.requestor_id === u.id ? html`<a class="btn primary spacer" href="/requests/${p.id}/edit">${t("ui.edit_request")}</a>` : ""}</div>
    <div class="detail">
      <div class="stack">
        <div class="panel"><h2>${t("ui.specs")}</h2>
          <h3>${t("ui.site_plan")}</h3>
          <div class="chips">${SITE_ITEMS.map(k => html`<span class="chip ${site[k]?.on ? "" : "off"}">${t("spec.site." + k)}${site[k]?.note ? ": " + site[k].note : ""}</span>`)}</div>
          <h3>${t("ui.floor_plan")}</h3>
          <dl class="kv">${FLOOR_ITEMS.map(([k]) => html`<dt>${t("spec.floor." + k)}</dt><dd>${floor[k] ? t("spec.choice." + floor[k]) : "—"}</dd>`)}
            ${floor.notes ? html`<dt>${t("spec.floor.notes")}</dt><dd>${floor.notes}</dd>` : ""}
            ${p.notes ? html`<dt>${t("ui.notes")}</dt><dd>${p.notes}</dd>` : ""}</dl>
        </div>
        <div class="panel"><h2>${t("ui.files")}</h2>
          ${["request", "encoded", "finished"].map(fileList)}
          ${stage ? html`<form method="post" action="/plans/${p.id}/upload" enctype="multipart/form-data" class="drop">
            ${csrfField(req)}
            <label class="f">${t("ui.upload_to", { stage: t("ui.stage_" + stage) })}<input type="file" name="files" id="files" multiple required accept="${ACCEPT_ATTR}"></label>
            <span class="hint">${t("ui.upload_hint")}</span>
            <div><button class="btn" type="submit">${t("ui.upload")}</button></div></form>` : ""}
        </div>
      </div>
      <div class="stack">
        <form method="post" action="/plans/${p.id}/action" class="panel"><h2>${t("ui.actions")}</h2>
          ${csrfField(req)}<input type="hidden" name="expected_status" value="${p.status}">
          ${acts.length ? html`
            ${acts.includes("accept") ? html`<div class="grid2"><label class="f">${t("ui.encoder")}${sel("encoder_id", encoders, p.encoder_id)}</label>
              <label class="f">${t("ui.checker")}${sel("checker_id", checkers, p.checker_id)}</label></div>` : ""}
            ${needComment ? html`<label class="f">${t("ui.comment")}<textarea name="comment" id="comment" maxlength="4000"></textarea><span class="hint">${t("ui.comment_hint")}</span></label>` : ""}
            <div class="row">${acts.map(a => html`<button class="btn ${PRIMARY.has(a) ? "primary" : a === "cancel" ? "danger" : "warn"}" type="submit" name="action" value="${a}" ${a === "cancel" ? html`data-confirm="${t("ui.confirm_cancel")}"` : ""}>${t("action." + a)}</button>`)}</div>`
          : html`<p class="muted">${t("ui.no_actions")}</p>`}
        </form>
        ${isAdmin(u) && !isClosed(p) && !["submitted", "returned"].includes(p.status) ? html`<form method="post" action="/plans/${p.id}/assign" class="panel">
          <h2>${t("ui.reassign")}</h2>${csrfField(req)}
          <div class="grid2"><label class="f">${t("ui.encoder")}${sel("encoder_id", encoders, p.encoder_id)}</label>
            <label class="f">${t("ui.checker")}${sel("checker_id", checkers, p.checker_id)}</label></div>
          <div><button class="btn" type="submit">${t("ui.reassign")}</button></div></form>` : ""}
        <div class="panel"><h2>${t("ui.details")}</h2><dl class="kv">
          <dt>${t("ui.requestor")}</dt><dd>${names.get(p.requestor_id) || "—"}</dd>
          <dt>${t("ui.encoder")}</dt><dd>${names.get(p.encoder_id) || "—"}</dd>
          <dt>${t("ui.checker")}</dt><dd>${names.get(p.checker_id) || "—"}</dd>
          <dt>${t("ui.due_date")}</dt><dd class="mono">${p.due_date || "—"}</dd>
          <dt>${t("ui.created")}</dt><dd class="mono">${formatDt(p.created_at, req.tz)}</dd></dl></div>
        <div class="panel"><h2>${t("ui.history")}</h2><ol class="timeline">${hist.map(h => html`<li>
          <b>${t("action." + h.action)}</b> <span class="muted">· ${names.get(h.actor_id)}</span>
          <div class="hint mono">${formatDt(h.created_at, req.tz)}</div>${h.comment ? html`<div class="c">${h.comment}</div>` : ""}</li>`)}</ol></div>
      </div>
    </div>
    ${req.lang === "ja" ? html`<p class="hint">${t("ui.ja_note")}</p>` : ""}`;
    sendPage(req, res, { title: `#${p.id} ${p.project_name}`, body });
  });

  r.post("/plans/:id/action", requireLogin, (req, res, next) => {
    const p = load(req);
    if (!p) return res.render404();
    const action = String(req.body.action || "");
    try {
      perform(db, p, req.user, action, {
        comment: req.body.comment, expectedStatus: req.body.expected_status || null,
        encoderId: req.body.encoder_id || null, checkerId: req.body.checker_id || null,
      });
      req.flash(req.t("flash.done", { action: req.t("action." + action) }));
    } catch (e) {
      if (!(e instanceof WorkflowError)) return next(e);
      req.flash(req.t("error." + e.code), "error");
    }
    res.redirect(303, canView(getPlan(db, p.id), req.user) ? `/plans/${p.id}` : "/");
  });

  r.post("/plans/:id/upload", requireLogin, upload, async (req, res, next) => {
    const p = load(req);
    const stage = p && uploadStage(p, req.user);
    if (!stage) { await cleanup(req); return res.render404(); }
    if (!req.files.length) { req.flash(req.t("error.no_file"), "error"); return res.redirect(303, `/plans/${p.id}`); }
    try {
      const checked = await checkFiles(req.files);
      const saved = await storeFiles(ctx, checked, { planId: p.id, stage, userId: req.user.id });
      req.flash(req.t("flash.uploaded", { n: saved.length }));
    } catch (e) {
      await cleanup(req);
      if (!(e instanceof FileRejected)) return next(e);
      req.flash(req.t("error.type", { f: e.filename }), "error");
    }
    res.redirect(303, `/plans/${p.id}`);
  });

  r.get("/files/:id", requireLogin, async (req, res, next) => {
    const f = getFile(db, Number(req.params.id));
    const p = f && getPlan(db, f.plan_id);
    if (!f || !canView(p, req.user)) return res.render404();
    const inline = req.query.inline === "1" && INLINE_TYPES.has(ext(f.original_name));
    try {
      const url = await storage.downloadUrl(f.storage_key, f.original_name, { inline, contentType: f.content_type });
      if (url) return res.redirect(302, url);
      res.setHeader("Content-Type", inline ? f.content_type : "application/octet-stream");
      res.setHeader("Content-Disposition", contentDisposition(f.original_name, inline));
      res.setHeader("Content-Length", String(f.size));
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      const stream = await storage.open(f.storage_key);
      stream.on("error", next);
      stream.pipe(res);
    } catch (e) { next(e); }
  });

  r.post("/plans/:id/assign", requireLogin, requireRoles("admin"), (req, res, next) => {
    const p = getPlan(db, Number(req.params.id));
    if (!p) return res.render404();
    try {
      const changed = reassign(db, p, req.user, { encoderId: req.body.encoder_id || null, checkerId: req.body.checker_id || null });
      if (changed.length) req.flash(req.t("flash.done", { action: req.t("action.reassign") }));
    } catch (e) {
      if (!(e instanceof WorkflowError)) return next(e);
      req.flash(req.t("error." + e.code), "error");
    }
    res.redirect(303, `/plans/${p.id}`);
  });

  return r;
}
