// Runs TikTok Seller Center work inside ego lite (ego-browser) instead of a separate automation browser.
// Each country uses its own ego lite profile (collector/ego-profiles.json), because the UK and DE shops
// share affiliate.tiktok.com and the US shop needs its own sign-in.
// Every call opens a short-lived task space (a tab in ego lite), does its work and closes it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const WORK = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "BTeamSalesDashboard", "ego");
const CLI = [
  process.env.EGO_BROWSER,
  path.join(os.homedir(), ".local", "share", "ego", "active_version_dir", "ego-browser.exe"),
].find((p) => p && fs.existsSync(p)) || "ego-browser";
const APP = path.join(process.env.ProgramFiles || "C:\\Program Files", "Citro Labs", "ego lite", "Application", "ego.exe");
const MARK = "@@BTEAM@@";
export const SPACE_PREFIX = "BTeam ";

// Helpers placed at the top of every generated script (they run inside ego-browser's Node runtime).
const HELPERS = String.raw`
const RESULT = (o) => console.log("${MARK}" + JSON.stringify(o));
async function cleanup() {
  // Close spaces an earlier, interrupted run left behind (only our own, only agent-controlled ones).
  for (const s of await listTaskSpaces().catch(() => [])) {
    if (String(s.name || "").startsWith("${SPACE_PREFIX}") && s.ownership === "agent" && !String(s.name).includes(" login ")) {
      try { await (await taskSpace(s.id)).finish({ keep: [] }); } catch {}
    }
  }
}
async function signedIn(page, R) {
  if (!String(await page.url()).startsWith(R.origin)) return false;
  const res = await page.fetch("/api/v1/affiliate/account/info_v2?aid=4331&app_name=i18n_ecom_alliance&account_type=1&shop_region=" + R.shopRegion, { timeout: 20000 }).catch(() => null);
  try {
    const j = JSON.parse(res.body);
    const region = j.data && j.data.shop && j.data.shop.region;
    return j.code === 0 && (!region || region === R.shopRegion);
  } catch { return false; }
}
async function openAnalytics(page, R) {
  await page.goto(R.startUrl, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(6000);
  return signedIn(page, R);
}
// Long in-page work runs in the background and is polled, so no single call hits ego's safety timeout.
async function runJob(page, src, arg, maxMs) {
  await page.evaluate("(() => { window.__bteam = { done: false }; Promise.resolve().then(() => (" + src + ")(" + JSON.stringify(arg) + ")).then((v) => { window.__bteam = { done: true, ok: true, v }; }, (e) => { window.__bteam = { done: true, ok: false, err: String((e && e.message) || e) }; }); return true; })()");
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    await page.waitForTimeout(3000);
    const s = await page.evaluate("window.__bteam && window.__bteam.done ? window.__bteam : null");
    if (s) { if (!s.ok) throw new Error(s.err); return s.v; }
  }
  throw new Error("page work did not finish in " + Math.round(maxMs / 60000) + " min");
}
`;

const egoRunning = () => /ego\.exe/i.test(spawnSync("tasklist", ["/FI", "IMAGENAME eq ego.exe", "/NH"], { encoding: "utf8", windowsHide: true }).stdout || "");

function runOnce(file, timeoutMs) {
  return new Promise((resolve) => {
    const input = fs.openSync(file, "r");
    const child = spawn(CLI, ["nodejs"], { stdio: [input, "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const done = (spawnError) => {
      clearTimeout(timer);
      try { fs.closeSync(input); } catch {}
      let result;
      const all = out + "\n" + err; // ego-browser prints the script's console output on stderr
      const at = all.lastIndexOf(MARK);
      if (at >= 0) {
        const text = all.slice(at + MARK.length).split(/\r?\n/)[0].trim();
        try { result = JSON.parse(text); } catch {}
      }
      const tail = (spawnError?.message || err || out).trim().split(/\r?\n/).slice(-4).join(" | ").slice(0, 600);
      resolve(result ? { result } : { problem: tail || "no output" });
    };
    child.on("error", done);
    child.on("close", () => done());
  });
}

/** Runs a generated ego-browser script and returns what it passed to RESULT(). Starts ego lite if it is closed. */
async function runEgo(body, { timeoutMs = 30 * 60_000 } = {}) {
  fs.mkdirSync(WORK, { recursive: true });
  const file = path.join(WORK, `run-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(file, HELPERS + body, "utf8");
  try {
    let r = await runOnce(file, timeoutMs);
    if (r.result) return r.result;
    if (!egoRunning() && fs.existsSync(APP)) {
      spawn(APP, [], { detached: true, stdio: "ignore" }).unref();
      await new Promise((res) => setTimeout(res, 20_000));
      r = await runOnce(file, timeoutMs);
      if (r.result) return r.result;
    }
    throw new Error(`ego-browser(ego lite) 실행 실패 — ego lite 가 켜져 있는지 확인하세요 (${r.problem})`);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

const shop = (key, r) => ({
  key, profileId: r.egoProfile, origin: r.origin, shopRegion: r.shopRegion, loginUrl: r.loginUrl,
  startUrl: `${r.origin}/insights/transaction-analysis?shop_region=${r.shopRegion}`,
});

/**
 * Opens the country's Affiliate Center in its ego lite profile and runs `src` (an in-page
 * `async (arg) => …` function) there. Returns { login: false } when that profile isn't signed in.
 */
export async function egoRunInShop(key, r, src, arg, { maxMs = 25 * 60_000 } = {}) {
  const res = await runEgo(`
const R = ${JSON.stringify(shop(key, r))};
let task;
try {
  await cleanup();
  task = await taskSpace("${SPACE_PREFIX}collect " + R.key + " " + Date.now(), { profileId: R.profileId });
  const page = task.page("p1");
  if (!(await openAnalytics(page, R))) RESULT({ login: false });
  else RESULT({ login: true, value: await runJob(page, ${JSON.stringify(src)}, ${JSON.stringify(arg)}, ${maxMs}) });
} catch (e) {
  RESULT({ error: String((e && e.message) || e) });
} finally {
  if (task) await task.finish({ keep: [] }).catch(() => {});
}
`, { timeoutMs: maxMs + 5 * 60_000 });
  if (res.error) throw new Error(res.error);
  return res;
}

/** True when the country's ego lite profile is signed in to its shop. */
export async function egoSignedIn(key, r) {
  const res = await egoRunInShop(key, r, "async () => true", null, { maxMs: 60_000 });
  return res.login === true;
}

/**
 * Sign-in: opens the Seller Center sign-in page in the country's ego lite profile and hands the tab
 * to the user. The user signs in (password and codes are typed by the user only), then hands control
 * back in ego lite; the sign-in is then checked. Returns true when signed in.
 */
export async function egoLogin(key, r, { waitMs = 20 * 60_000, onHandOff } = {}) {
  const R = shop(key, r);
  const first = await runEgo(`
const R = ${JSON.stringify(R)};
const task = await taskSpace("${SPACE_PREFIX}login " + R.key + " " + Date.now(), { profileId: R.profileId });
try {
  const page = task.page("p1");
  if (await openAnalytics(page, R)) { RESULT({ already: true }); await task.finish({ keep: [] }); }
  else {
    await page.goto(R.loginUrl, { timeout: 90000 }).catch(() => {});
    await task.handOff();
    RESULT({ spaceId: task.spaceId });
  }
} catch (e) {
  RESULT({ error: String((e && e.message) || e) });
}
`, { timeoutMs: 5 * 60_000 });
  if (first.error) throw new Error(first.error);
  if (first.already) return true;
  onHandOff?.();

  // Wait until the user hands control back (or closes the tab). Only looks at the space list; never takes control.
  const deadline = Date.now() + waitMs;
  for (;;) {
    const s = await runEgo(`
const entry = (await listTaskSpaces()).find((s) => s.id === ${first.spaceId});
RESULT({ ownership: entry ? entry.ownership : "gone" });
`, { timeoutMs: 60_000 }).catch(() => ({ ownership: "unknown" }));
    if (s.ownership !== "agentDelegatedToUser" && s.ownership !== "unknown") break;
    if (Date.now() >= deadline) break;
    await new Promise((res) => setTimeout(res, 5000));
  }

  // Check with a fresh tab in the same profile, then close the sign-in tab if control came back to us.
  const ok = await egoSignedIn(key, r).catch(() => false);
  await runEgo(`
const entry = (await listTaskSpaces()).find((s) => s.id === ${first.spaceId});
if (entry && entry.ownership === "agent") { try { await (await taskSpace(${first.spaceId})).finish({ keep: [] }); } catch {} }
RESULT({ closed: true });
`, { timeoutMs: 60_000 }).catch(() => {});
  return ok;
}
