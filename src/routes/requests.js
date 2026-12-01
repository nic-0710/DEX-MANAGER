import { Router } from "express";
import { tx } from "../db.js";
import { createPlan, getPlan, listPlans, addHistory, isAdmin } from "../models.js";
import { requireLogin, requireRoles } from "../auth.js";
import { perform, WorkflowError } from "../workflow.js";
import { notifyTransition } from "../notify.js";
import { uploadMiddleware, checkFiles, storeFiles, cleanup, FileRejected } from "../uploads.js";
import { ACCEPT_ATTR } from "../files.js";
import { html, raw } from "../views/html.js";
import { sendPage, csrfField } from "../views/layout.js";
import { planTable, userNames } from "../views/components.js";

export const SITE_ITEMS = ["triangle", "coordinates", "sketch", "gl_height", "road_height"];
export const FLOOR_ITEMS = [
  ["foundation", ["as_is", "provided_specs"]],
  ["fukakiso_height", ["as_is", "provided_specs"]],
  ["offset_150", ["as_is", "provided_specs"]],
  ["texture", ["follow_request", "classification", "none"]],
  ["porch", ["follow_request"]],
  ["outside_equipment", ["follow_request"]],
  ["roof_solar", ["with", "without"]],
];
const clip = (s, n) => String(s ?? "").trim().slice(0, n);

/** Reads the form body into {projectName, dueDate, notes, specs}; returns {error} on a bad value. */
export function parseRequestForm(body) {
  const projectName = clip(body.project_name, 200);
  if (!projectName) return { error: "error.name_required" };
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(body.due_date || "") ? body.due_date : null;
  const site = {};
  for (const k of SITE_ITEMS) if (body[`site_${k}`] === "on") site[k] = { on: true, note: clip(body[`site_${k}_note`], 200) };
  const floor = {};
  for (const [k, choices] of FLOOR_ITEMS) {
    const v = body[`floor_${k}`] ?? choices[0];
    if (!choices.includes(v)) return { error: "error.invalid_choice" };
    floor[k] = v;
  }
  floor.notes = clip(body.floor_notes, 2000);
  return { projectName, dueDate, notes: clip(body.notes, 2000), specs: { site, floor } };
}

function requestForm(req, { values = {}, error = null, action, submitLabel, title, returnedNotes = null }) {
  const t = req.t, v = values, site = v.specs?.site || {}, floor = v.specs?.floor || {};
  return html`<h1>${title}</h1>
  ${error ? html`<p class="flash err" role="alert">${error}</p>` : ""}
  ${returnedNotes ? html`<div class="stack"><h3>${t("ui.returned_notes")}</h3><div class="notes">${returnedNotes}</div></div>` : ""}
  <form method="post" action="${action}" enctype="multipart/form-data" class="stack">
    ${csrfField(req)}
    <div class="panel"><div class="grid2">
      <label class="f"><span>${t("ui.project_name")} <span class="req" aria-hidden="true">*</span></span>
        <input type="text" name="project_name" id="project_name" required maxlength="200" value="${v.projectName || ""}"></label>
      <label class="f">${t("ui.requested_due")}<input type="date" name="due_date" id="due_date" value="${v.dueDate || ""}"></label>
    </div>
    <label class="f">${t("ui.notes")}<textarea name="notes" id="notes" maxlength="2000">${v.notes || ""}</textarea></label></div>
    <fieldset class="panel"><legend><h2>${t("ui.site_plan")}</h2></legend>
      ${SITE_ITEMS.map(k => html`<div class="site-row">
        <label class="check"><input type="checkbox" name="site_${k}" id="site_${k}" ${site[k]?.on ? raw("checked") : ""}> ${t("spec.site." + k)}</label>
        <input type="text" name="site_${k}_note" id="site_${k}_note" maxlength="200" placeholder="${t("ui.value_note")}" aria-label="${t("spec.site." + k)}: ${t("ui.value_note")}" value="${site[k]?.note || ""}"></div>`)}
    </fieldset>
    <fieldset class="panel"><legend><h2>${t("ui.floor_plan")}</h2></legend>
      <div class="grid2">${FLOOR_ITEMS.map(([k, choices]) => html`<label class="f">${t("spec.floor." + k)}
        <select name="floor_${k}" id="floor_${k}">${choices.map(c => html`<option value="${c}" ${floor[k] === c ? raw("selected") : ""}>${t("spec.choice." + c)}</option>`)}</select></label>`)}</div>
      <label class="f">${t("spec.floor.notes")}<textarea name="floor_notes" id="floor_notes" maxlength="2000">${floor.notes || ""}</textarea></label>
    </fieldset>
    <div class="panel"><h2>${t("ui.attachments")}</h2>
      <div class="drop"><input type="file" name="files" id="files" multiple accept="${ACCEPT_ATTR}"><span class="hint">${t("ui.upload_hint")}</span></div></div>
    <div class="row"><button class="btn primary" type="submit">${submitLabel}</button></div>
  </form>`;
}

export function requestRoutes(ctx) {
  const { db } = ctx;
  const r = Router();
  const guard = [requireLogin, requireRoles("requestor")];
  const upload = uploadMiddleware(ctx);

  r.get("/requests", guard, (req, res) => {
    const plans = listPlans(db).filter(p => isAdmin(req.user) || p.requestor_id === req.user.id);
    sendPage(req, res, {
      title: req.t("ui.my_requests"), current: "requests",
      body: html`<div class="row"><h1>${req.t("ui.my_requests")}</h1><a class="btn primary spacer" href="/requests/new">${req.t("ui.new_request")}</a></div>
        <div class="panel">${planTable(req, plans, ["no", "project", "status", "due", "updated"], userNames(db))}</div>`,
    });
  });

  const showForm = (req, res, opts, status = 200) => sendPage(req, res, { status, title: opts.title, current: opts.current, body: requestForm(req, opts) });
  const newOpts = req => ({ action: "/requests/new", submitLabel: req.t("ui.submit_request"), title: req.t("ui.new_request"), current: "new" });

  r.get("/requests/new", guard, (req, res) => showForm(req, res, newOpts(req)));

  r.post("/requests/new", guard, upload, async (req, res, next) => {
    const parsed = parseRequestForm(req.body);
    const values = parsed.error ? { projectName: req.body.project_name, dueDate: req.body.due_date, notes: req.body.notes } : parsed;
    if (parsed.error) { await cleanup(req); return showForm(req, res, { ...newOpts(req), values, error: req.t(parsed.error) }, 400); }
    let checked;
    try { checked = await checkFiles(req.files); }
    catch (e) {
      await cleanup(req);
      if (e instanceof FileRejected) return showForm(req, res, { ...newOpts(req), values, error: req.t("error.type", { f: e.filename }) }, 400);
      return next(e);
    }
    try {
      const id = tx(db, () => {
        const pid = createPlan(db, { projectName: parsed.projectName, dueDate: parsed.dueDate, requestorId: req.user.id, specs: parsed.specs, notes: parsed.notes });
        addHistory(db, { planId: pid, actorId: req.user.id, action: "create", to: "submitted" });
        return pid;
      });
      await storeFiles(ctx, checked, { planId: id, stage: "request", userId: req.user.id });
      notifyTransition(ctx, getPlan(db, id), "create", req.user);
      req.flash(req.t("flash.created", { id }));
      res.redirect(303, `/plans/${id}`);
    } catch (e) { await cleanup(req); next(e); }
  });

  const editable = req => {
    const p = getPlan(db, Number(req.params.id));
    return p && p.status === "returned" && p.requestor_id === req.user.id ? p : null;
  };
  const lastReturnNote = id => db.prepare("SELECT comment FROM history WHERE plan_id = ? AND action = 'return' ORDER BY id DESC LIMIT 1").get(id)?.comment;
  const editOpts = (req, p) => ({ action: `/requests/${p.id}/edit`, submitLabel: req.t("ui.save_resubmit"), title: req.t("ui.edit_request") + ` #${p.id}`, returnedNotes: lastReturnNote(p.id) });

  r.get("/requests/:id/edit", guard, (req, res) => {
    const p = editable(req);
    if (!p) return res.render404();
    showForm(req, res, { ...editOpts(req, p), values: { projectName: p.project_name, dueDate: p.due_date, notes: p.notes, specs: p.specs } });
  });

  r.post("/requests/:id/edit", guard, upload, async (req, res, next) => {
    const p = editable(req);
    if (!p) { await cleanup(req); return res.render404(); }
    const parsed = parseRequestForm(req.body);
    if (parsed.error) { await cleanup(req); return showForm(req, res, { ...editOpts(req, p), values: { projectName: req.body.project_name, specs: p.specs }, error: req.t(parsed.error) }, 400); }
    let checked;
    try { checked = await checkFiles(req.files); }
    catch (e) {
      await cleanup(req);
      if (e instanceof FileRejected) return showForm(req, res, { ...editOpts(req, p), values: parsed, error: req.t("error.type", { f: e.filename }) }, 400);
      return next(e);
    }
    try {
      db.prepare("UPDATE plans SET project_name = ?, due_date = ?, notes = ?, specs = ? WHERE id = ? AND status = 'returned'")
        .run(parsed.projectName, parsed.dueDate, parsed.notes, JSON.stringify(parsed.specs), p.id);
      await storeFiles(ctx, checked, { planId: p.id, stage: "request", userId: req.user.id });
      perform(db, getPlan(db, p.id), req.user, "resubmit", { expectedStatus: "returned" });
      req.flash(req.t("flash.done", { action: req.t("action.resubmit") }));
      res.redirect(303, `/plans/${p.id}`);
    } catch (e) {
      await cleanup(req);
      if (e instanceof WorkflowError) { req.flash(req.t("error." + e.code), "error"); return res.redirect(303, `/plans/${p.id}`); }
      next(e);
    }
  });
  return r;
}
