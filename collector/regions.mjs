// Countries, browsers and Seller Center settings for the daily collector.
// All countries use Chrome, each with its own Chrome profile (signed in once per country).
// UK and DE share affiliate.tiktok.com, so they must keep separate profiles.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

/** Europe/Berlin offset in seconds east of UTC (GMT+1, GMT+2 in summer). */
function berlinOffset(at = new Date()) {
  const s = at.toLocaleString("en-US", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" });
  const m = s.match(/GMT([+-]\d+)(?::(\d+))?/);
  if (!m) return 3600;
  const h = Number(m[1]);
  return h * 3600 + Math.sign(h || 1) * Number(m[2] || 0) * 60;
}

/**
 * Browser sign-in profiles live on this PC only (not in OneDrive), so saved sign-ins and
 * passwords are never synced to the cloud: %LOCALAPPDATA%\BTeamSalesDashboard\profiles
 */
export const PROFILE_ROOT = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "BTeamSalesDashboard", "profiles")
  : path.join(ROOT, ".profiles");

export const REGIONS = {
  US: {
    label: "미국", browserName: "Chrome", engine: chromium, channel: "chrome",
    profile: path.join(PROFILE_ROOT, "us-chrome"),
    loginUrl: "https://seller-us.tiktok.com/",
    origin: "https://affiliate-us.tiktok.com",
    shopRegion: "US", sellerId: "7495830785034323995", tz: -28800,
    products: ["1729718097057910811", "1729717561093951515", "1732630893397315611"],
  },
  UK: {
    label: "영국", browserName: "Chrome", engine: chromium, channel: "chrome",
    profile: path.join(PROFILE_ROOT, "uk-chrome"),
    loginUrl: "https://seller-uk.tiktok.com/",
    origin: "https://affiliate.tiktok.com",
    shopRegion: "GB", sellerId: "7494089321652061362", tz: 0,
    products: ["1729773554625976498", "1729882306526746802", "1729882238561458354"],
  },
  DE: {
    label: "독일", browserName: "Chrome", engine: chromium, channel: "chrome",
    profile: path.join(PROFILE_ROOT, "de-chrome"),
    loginUrl: "https://seller.tiktok.com/",
    origin: "https://affiliate.tiktok.com",
    shopRegion: "DE", sellerId: "7494451878056199437", tz: berlinOffset(),
    products: ["1729855314355067149", "1729795676628097293", "1729795616842094861"],
  },
};

// Countries given an ego lite profile in collector/ego-profiles.json run inside ego lite (collector/ego.mjs);
// the others keep using their own automation browser profile below.
try {
  const ego = JSON.parse(fs.readFileSync(path.join(ROOT, "collector", "ego-profiles.json"), "utf8"));
  for (const [key, profileId] of Object.entries(ego)) {
    if (REGIONS[key] && profileId) Object.assign(REGIONS[key], { egoProfile: profileId, browserName: "ego lite" });
  }
} catch {}

/** Waits for p at most ms, then fails with `msg`. (Seller Center sometimes stops answering, and then the page waits for ever) */
export function within(p, ms, msg) {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error(msg), { stuck: true })), ms); })]).finally(() => clearTimeout(t));
}

export const startUrl = (r) => `${r.origin}/insights/transaction-analysis?shop_region=${r.shopRegion}`;

/**
 * Opens the country's own browser profile (headless for the daily run, with a window for sign-in).
 * The sign-in window lets the browser offer to save the password (Playwright turns that off by
 * default): Firefox gets its password manager back, Chrome/Edge run without the "controlled by
 * automated test software" mode. The password is saved only inside this profile, never by this script.
 */
export function openProfile(r, { headed = false } = {}) {
  return r.engine.launchPersistentContext(r.profile, {
    headless: !headed,
    ...(r.channel ? { channel: r.channel } : {}),
    viewport: headed ? null : { width: 1440, height: 900 },
    locale: "en-US",
    ...(headed && r.engine.name() === "firefox"
      ? { firefoxUserPrefs: { "signon.rememberSignons": true, "signon.autofillForms": true, "signon.rememberSignons.visibilityToggle": true } }
      : {}),
    ...(headed && r.engine.name() === "chromium" ? { ignoreDefaultArgs: ["--enable-automation"] } : {}),
  });
}

/**
 * True when a browser (from any program: this collector, the 다마고치 sync, a sign-in window) still
 * has this profile open. A second browser can't open the same profile — Firefox exits at once with
 * "Firefox is already running" — so callers skip the country with a clear message instead.
 */
export function profileInUse(r) {
  const file = path.join(r.profile, r.engine.name() === "firefox" ? "parent.lock" : "lockfile");
  if (!fs.existsSync(file)) return false;
  try {
    fs.closeSync(fs.openSync(file, "r+"));
    return false; // left over from a closed browser
  } catch (err) {
    return err.code === "EBUSY" || err.code === "EPERM";
  }
}

/** While a sign-in window is open for a country, the collectors leave that browser profile alone. */
export const loginMarker = (key) => path.join(ROOT, "data", `login-open-${key}`);

/** The Google sign-in used for the invitation sheets (login-google.mjs): true / false, or null when it is in use or cannot be seen now */
export const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome");
export async function googleSignedIn() {
  if (!fs.existsSync(GOOGLE_PROFILE)) return false;
  if (profileInUse({ profile: GOOGLE_PROFILE, engine: chromium })) return null;
  let context = null;
  try {
    context = await chromium.launchPersistentContext(GOOGLE_PROFILE, { headless: true, channel: "chrome", locale: "ko-KR" });
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto("https://docs.google.com/spreadsheets/", { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForTimeout(2000);
    const url = page.url();
    return url.startsWith("https://docs.google.com/spreadsheets") ? true : /^https:\/\/(accounts|workspace)\.google\.com|^https:\/\/www\.google\.com\/(sheets|intl)/.test(url) ? false : null;
  } catch { return null; } finally { await context?.close().catch(() => {}); }
}

/** True when the page is signed in to this country's shop (UK and DE share the address, so the shop must match). */
export async function signedIn(page, r) {
  if (!page.url().startsWith(r.origin)) return false;
  return page
    .evaluate(
      (shopRegion) =>
        new Promise((resolve) => {
          const x = new XMLHttpRequest();
          x.open("GET", `/api/v1/affiliate/account/info_v2?aid=4331&app_name=i18n_ecom_alliance&account_type=1&shop_region=${shopRegion}`);
          x.onload = () => {
            try {
              const j = JSON.parse(x.responseText);
              const region = j.data?.shop?.region;
              resolve(j.code === 0 && (!region || region === shopRegion));
            } catch {
              resolve(false);
            }
          };
          x.onerror = () => resolve(false);
          x.send();
        }),
      r.shopRegion,
    )
    .catch(() => false);
}

/**
 * Which TikTok account this profile is signed in with, shown on the dashboard's admin page as
 * { id: the part of the e-mail before @, name }. TikTok returns the e-mail masked (j****@…), so the
 * full part before @ comes from the sign-in form (remembered in data/accounts.json, never the password).
 */
const ACCOUNTS_FILE = path.join(ROOT, "data", "accounts.json");
function savedAccountIds() {
  try { return JSON.parse(fs.readFileSync(ACCOUNTS_FILE, "utf8")); } catch { return {}; }
}
export function rememberAccountId(key, email) {
  const id = String(email || "").trim().split("@")[0];
  if (!id || !String(email).includes("@")) return;
  const all = savedAccountIds();
  all[key] = id;
  fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(all, null, 1));
}
// masked "j****" / "j***4" fits the saved "jinsu654" when the letters before and after the stars match.
// TikTok's star count is not the real length, so a short mask (only the first letter) can still match
// another account starting with the same letter; the saved id is refreshed at every sign-in.
const fitsMasked = (full, masked) => {
  if (!full || !masked) return false;
  const m = masked.match(/^([^*]*)\*+([^*]*)$/);
  if (!m) return full === masked;
  const [, head, tail] = m;
  const f = full.toLowerCase();
  return f.length >= head.length + tail.length && f.startsWith(head.toLowerCase()) && f.endsWith(tail.toLowerCase());
};
export async function readAccount(context, r, key) {
  const page = await context.newPage();
  try {
    await page.goto(r.loginUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForTimeout(3000);
    const j = await page.evaluate(async () => {
      try { return await (await fetch("/passport/web/account/info/?aid=4068", { credentials: "include" })).json(); } catch { return null; }
    });
    const masked = String(j?.data?.email || "").split("@")[0];
    const name = String(j?.data?.screen_name || "");
    const saved = savedAccountIds()[key];
    const id = saved && fitsMasked(saved, masked) ? saved : masked;
    return id || name ? { id, name } : null;
  } catch {
    return null;
  } finally {
    await page.close().catch(() => {});
  }
}

/** Goes to the Affiliate Center analytics page and reports whether this profile is signed in. */
export async function openAnalytics(page, r) {
  await page.goto(startUrl(r), { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(6000);
  return signedIn(page, r);
}
