import { nowIso, tx } from "./db.js";
import { getPlan, getUser, hasRole, isAdmin, addHistory } from "./models.js";

export class WorkflowError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/** One table drives canPerform, availableActions and perform. */
export const RULES = {
  accept:       { from: ["submitted"],  to: "encoding",   who: () => false },
  return:       { from: ["submitted"],  to: "returned",   who: () => false, comment: true },
  resubmit:     { from: ["returned"],   to: "submitted",  who: (p, u) => p.requestor_id === u.id },
  submit:       { from: ["encoding"],   to: "checking",   who: (p, u) => p.encoder_id === u.id, file: "encoded" },
  revise:       { from: ["checking"],   to: "encoding",   who: (p, u) => p.checker_id === u.id, comment: true },
  send_japan:   { from: ["checking"],   to: "sent_japan", who: (p, u) => p.checker_id === u.id, file: "finished" },
  complete:     { from: ["sent_japan"], to: "completed",  who: (p, u) => hasRole(u, "japan_checker") },
  japan_revise: { from: ["sent_japan"], to: "checking",   who: (p, u) => hasRole(u, "japan_checker"), comment: true },
  cancel:       { from: ["submitted", "returned", "encoding", "checking", "sent_japan"], to: "cancelled", who: () => false },
};

export const canPerform = (plan, user, action) => {
  const r = RULES[action];
  return !!(r && user && r.from.includes(plan.status) && (isAdmin(user) || r.who(plan, user)));
};

export const availableActions = (plan, user) => Object.keys(RULES).filter(a => canPerform(plan, user, a));

// Set per database by createApp (notifications), so the workflow doesn't depend on notify.js.
const hooks = new WeakMap();
export const setAfterTransition = (db, fn) => { hooks.set(db, fn); };
const after = (db, ...args) => { const fn = hooks.get(db); if (fn) fn(db, ...args); };

/**
 * Moves a plan one step. Throws WorkflowError(code):
 * not_allowed | stale | comment_required | assign_required | file_required_encoded | file_required_finished
 */
export function perform(db, plan, user, action, { comment = "", expectedStatus = null, encoderId = null, checkerId = null } = {}) {
  const rule = RULES[action];
  if (!rule) throw new WorkflowError("not_allowed");
  comment = String(comment || "").trim();

  const updated = tx(db, () => {
    const cur = getPlan(db, plan.id);
    if (!cur) throw new WorkflowError("not_allowed");
    if (expectedStatus && cur.status !== expectedStatus) throw new WorkflowError("stale");
    if (!canPerform(cur, user, action)) {
      throw new WorkflowError(expectedStatus || plan.status === cur.status ? "not_allowed" : "stale");
    }
    if (rule.comment && !comment) throw new WorkflowError("comment_required");

    let enc = cur.encoder_id, chk = cur.checker_id;
    if (action === "accept") {
      const e = encoderId && getUser(db, Number(encoderId)), c = checkerId && getUser(db, Number(checkerId));
      if (!e?.active || !hasRole(e, "encoder") || !c?.active || !hasRole(c, "checker")) throw new WorkflowError("assign_required");
      enc = e.id; chk = c.id;
    }
    if (rule.file) {
      const f = db.prepare("SELECT 1 FROM plan_files WHERE plan_id = ? AND stage = ? AND uploaded_at > ?").get(cur.id, rule.file, cur.status_changed_at);
      if (!f) throw new WorkflowError("file_required_" + rule.file);
    }
    const r = db.prepare(`UPDATE plans SET status = ?, encoder_id = ?, checker_id = ?, status_changed_at = ?,
        sent_to_japan = CASE WHEN ? THEN 1 ELSE sent_to_japan END WHERE id = ? AND status = ?`)
      .run(rule.to, enc, chk, nowIso(), action === "send_japan" ? 1 : 0, cur.id, cur.status);
    if (r.changes !== 1) throw new WorkflowError("stale");
    addHistory(db, { planId: cur.id, actorId: user.id, action, from: cur.status, to: rule.to, comment });
    return getPlan(db, cur.id);
  });

  after(db, updated, action, user);
  return updated;
}

/** Admin changes the encoder and/or checker on an open plan. Returns the ids that changed. */
export function reassign(db, plan, admin, { encoderId, checkerId }) {
  if (!isAdmin(admin) || ["completed", "cancelled"].includes(plan.status)) throw new WorkflowError("not_allowed");
  const e = encoderId ? getUser(db, Number(encoderId)) : null, c = checkerId ? getUser(db, Number(checkerId)) : null;
  if ((e && (!e.active || !hasRole(e, "encoder"))) || (c && (!c.active || !hasRole(c, "checker")))) throw new WorkflowError("assign_required");
  const newEnc = e ? e.id : plan.encoder_id, newChk = c ? c.id : plan.checker_id;
  const changed = [];
  if (newEnc !== plan.encoder_id && newEnc) changed.push(newEnc);
  if (newChk !== plan.checker_id && newChk) changed.push(newChk);
  if (!changed.length) return [];
  tx(db, () => {
    db.prepare("UPDATE plans SET encoder_id = ?, checker_id = ? WHERE id = ?").run(newEnc, newChk, plan.id);
    addHistory(db, { planId: plan.id, actorId: admin.id, action: "reassign" });
  });
  after(db, getPlan(db, plan.id), "reassign", admin, { recipients: changed });
  return changed;
}
