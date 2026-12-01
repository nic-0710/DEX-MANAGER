import { readFileSync } from "node:fs";

const load = lang => JSON.parse(readFileSync(new URL(`./translations/${lang}.json`, import.meta.url), "utf8"));
export const catalogs = { en: load("en"), ja: load("ja") };

/** Returns t(key, params) for a language. Falls back to English, then to the key itself. */
export function translator(lang) {
  const cat = catalogs[lang] || catalogs.en;
  return (key, params = {}) => {
    let s = cat[key] ?? catalogs.en[key] ?? key;
    for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
    return s;
  };
}

const fmtCache = new Map();
/** "YYYY-MM-DD HH:MM" in the given IANA time zone. */
export function formatDt(iso, tz) {
  if (!iso) return "";
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }));
  }
  return fmtCache.get(tz).format(new Date(iso));
}

/** Today's date "YYYY-MM-DD" in a time zone. */
export const todayIn = tz => new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(new Date());
