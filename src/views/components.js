import { html } from "./html.js";
import { formatDt, todayIn } from "../i18n.js";

export const pill = (t, status) => html`<span class="pill s-${status}">${t("status." + status)}</span>`;
export const isClosed = p => p.status === "completed" || p.status === "cancelled";
export const isOverdue = (p, tz) => !!p.due_date && p.due_date < todayIn(tz) && !isClosed(p);
export const daysAtStep = p => Math.max(0, Math.floor((Date.now() - Date.parse(p.status_changed_at)) / 864e5));

/** Who has the plan now, as a display string. names: Map(id -> display_name). */
export function withWhom(t, p, names) {
  switch (p.status) {
    case "submitted": return t("role.admin");
    case "returned": return names.get(p.requestor_id) || "—";
    case "encoding": return names.get(p.encoder_id) || "—";
    case "checking": return names.get(p.checker_id) || "—";
    case "sent_japan": return t("ui.japan_team");
    default: return "—";
  }
}

export const userNames = db => new Map(db.prepare("SELECT id, display_name FROM users").all().map(u => [u.id, u.display_name]));

/** Plans table. cols from: no, project, status, with, days, due, requestor, updated */
export function planTable(req, plans, cols, names) {
  const t = req.t;
  if (!plans.length) return html`<p class="muted">${t("ui.no_plans")}</p>`;
  const head = { no: "ui.col_no", project: "ui.col_project", status: "ui.col_status", with: "ui.col_with", days: "ui.col_days", due: "ui.col_due", requestor: "ui.col_requestor", updated: "ui.col_updated" };
  const cell = (c, p) => {
    switch (c) {
      case "no": return html`<td class="mono"><a href="/plans/${p.id}">#${p.id}</a></td>`;
      case "project": return html`<td><a href="/plans/${p.id}">${p.project_name}</a></td>`;
      case "status": return html`<td>${pill(t, p.status)}</td>`;
      case "with": return html`<td>${withWhom(t, p, names)}</td>`;
      case "days": return html`<td class="mono">${isClosed(p) ? "—" : daysAtStep(p)}</td>`;
      case "due": return html`<td class="mono">${p.due_date || "—"} ${isOverdue(p, req.tz) ? html`<span class="od">${t("ui.overdue")}</span>` : ""}</td>`;
      case "requestor": return html`<td>${names.get(p.requestor_id) || "—"}</td>`;
      case "updated": return html`<td class="mono">${formatDt(p.status_changed_at, req.tz)}</td>`;
      default: return html`<td></td>`;
    }
  };
  return html`<div class="tbl"><table><thead><tr>${cols.map(c => html`<th scope="col">${t(head[c])}</th>`)}</tr></thead>
    <tbody>${plans.map(p => html`<tr class="${isOverdue(p, req.tz) ? "overdue" : ""}">${cols.map(c => cell(c, p))}</tr>`)}</tbody></table></div>`;
}
