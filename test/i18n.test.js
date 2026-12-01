import { test } from "node:test";
import assert from "node:assert/strict";
import { translator, formatDt, catalogs } from "../src/i18n.js";

test("en and ja have the same keys", () => {
  const en = Object.keys(catalogs.en).filter(k => !k.startsWith("_")).sort();
  const ja = Object.keys(catalogs.ja).filter(k => !k.startsWith("_")).sort();
  assert.deepEqual(ja.filter(k => !en.includes(k)), []);
  assert.deepEqual(en.filter(k => !ja.includes(k)), []);
});

test("params are filled in both languages", () => {
  assert.match(translator("en")("notify.revise", { plan: 12, project: "X" }), /12/);
  assert.match(translator("ja")("notify.revise", { plan: 12, project: "X" }), /12/);
});

test("missing key falls back to the key", () => {
  assert.equal(translator("ja")("missing.key"), "missing.key");
});

test("unknown language falls back to English", () => {
  assert.equal(translator("fr")("ui.sign_in"), catalogs.en["ui.sign_in"]);
});

test("format in Tokyo time", () => {
  assert.equal(formatDt("2026-01-01T00:00:00.000Z", "Asia/Tokyo"), "2026-01-01 09:00");
  assert.equal(formatDt("2026-01-01T00:00:00.000Z", "Asia/Manila"), "2026-01-01 08:00");
});

test("every status, action, role and spec item is translated", () => {
  const need = [
    ...["submitted", "returned", "encoding", "checking", "sent_japan", "completed", "cancelled"].map(s => "status." + s),
    ...["create", "accept", "return", "resubmit", "submit", "revise", "send_japan", "complete", "japan_revise", "cancel", "reassign", "upload"].map(a => "action." + a),
    ...["create", "accept", "return", "resubmit", "submit", "revise", "send_japan", "complete", "japan_revise", "cancel", "reassign"].map(a => "notify." + a),
    ...["requestor", "admin", "encoder", "checker", "japan_checker"].map(r => "role." + r),
    ...["triangle", "coordinates", "sketch", "gl_height", "road_height"].map(s => "spec.site." + s),
    ...["foundation", "fukakiso_height", "offset_150", "texture", "porch", "outside_equipment", "roof_solar", "notes"].map(s => "spec.floor." + s),
    ...["as_is", "provided_specs", "follow_request", "classification", "none", "with", "without"].map(s => "spec.choice." + s),
  ];
  for (const k of need) {
    assert.ok(catalogs.en[k], "en missing " + k);
    assert.ok(catalogs.ja[k], "ja missing " + k);
  }
});
