import { html, raw } from "./html.js";
import { hasRole, isAdmin } from "../models.js";

// Changes on every restart so browsers fetch new CSS/JS after an update.
const ASSET_V = Date.now().toString(36);

export const csrfField = req => html`<input type="hidden" name="_csrf" value="${req.session.csrf}">`;

function nav(req, current) {
  const u = req.user, t = req.t, items = [];
  if (isAdmin(u)) items.push(["/admin", t("ui.board"), "board"], ["/admin/users", t("ui.users"), "users"]);
  if (["encoder", "checker", "japan_checker"].some(r => hasRole(u, r))) items.push(["/work", t("ui.my_work"), "work"]);
  if (hasRole(u, "requestor") || isAdmin(u)) items.push(["/requests", t("ui.my_requests"), "requests"], ["/requests/new", t("ui.new_request"), "new"]);
  return html`<div class="navbar pad"><nav class="nav" aria-label="Main">${items.map(([href, label, key]) =>
    html`<a href="${href}" ${current === key ? raw('aria-current="page"') : ""}>${label}</a>`)}</nav></div>`;
}

export function layout(req, { title, body, current = null, status = null }) {
  const t = req.t, u = req.user;
  const flash = req.takeFlash ? req.takeFlash() : null;
  const langForm = code => html`<form method="post" action="/lang/${code}" class="inline">${csrfField(req)}
    <button type="submit" aria-pressed="${req.lang === code}">${code === "en" ? "EN" : "日本語"}</button></form>`;
  return `<!doctype html><html lang="${req.lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html`${title ? title + " · " : ""}${t("ui.app_name")}`}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+JP:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/static/style.css?v=${ASSET_V}">
<script src="/static/app.js?v=${ASSET_V}" defer></script>
</head><body>
${html`<header class="topbar pad"><div class="topbar-in">
  <a class="brand" href="/"><span class="brand-mark" aria-hidden="true"></span>${t("ui.app_name")}</a>
  <div class="seg" role="group" aria-label="Language">${langForm("en")}${langForm("ja")}</div>
  ${u ? html`<a class="icon-btn" href="/notifications" aria-label="${t("ui.notifications")}">🔔${req.unread ? html`<span class="badge">${req.unread}</span>` : ""}</a>
  <div class="who"><b>${u.display_name}</b>${u.roles.map(r => t("role." + r)).join(" · ")}</div>
  <form method="post" action="/logout" class="inline">${csrfField(req)}<button class="btn" type="submit">${t("ui.sign_out")}</button></form>` : ""}
</div></header>
${u ? nav(req, current) : ""}
<main class="pad">
${flash ? html`<div class="flash ${flash.kind === "error" ? "err" : ""}" role="status">${flash.msg}</div>` : ""}
${body}
</main>`}
</body></html>`;
}

export function sendPage(req, res, opts) {
  if (opts.status) res.status(opts.status);
  res.type("html").send(layout(req, opts));
}

export function notFoundPage(req, res) {
  sendPage(req, res, {
    status: 404, title: req.t("ui.not_found_title"),
    body: html`<div class="panel narrow"><h1>${req.t("ui.not_found_title")}</h1><p>${req.t("ui.not_found_body")}</p><p><a class="btn" href="/">${req.t("ui.home")}</a></p></div>`,
  });
}

export function errorPage(req, res, status, msgKey) {
  sendPage(req, res, {
    status, title: req.t("ui.error_title"),
    body: html`<div class="panel narrow"><h1>${req.t("ui.error_title")}</h1><p class="flash err">${req.t(msgKey)}</p><p><a class="btn" href="/">${req.t("ui.home")}</a></p></div>`,
  });
}
