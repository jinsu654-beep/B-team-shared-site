// Shared pieces for the daily collector (daily.mjs) and the new-product checker (requests.mjs).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { ROOT, REGIONS, openProfile, openAnalytics, loginMarker, profileInUse, readAccount, within } from "./regions.mjs";
import { egoRunInShop } from "./ego.mjs";

export const DATA = path.join(ROOT, "data");
export const LATEST = path.join(DATA, "latest");
fs.mkdirSync(LATEST, { recursive: true });
const CFG_FILE = path.join(ROOT, "collector", "sheet-config.json");
if (!fs.existsSync(CFG_FILE)) {
  throw new Error("collector\\sheet-config.json 이 없습니다. sheet-config.example.json 을 복사해 웹 앱 주소와 토큰을 넣어 주세요 (README.md 참고).");
}
export const cfg = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
// 이 PC 이름: 사이트 관리자 「수집 PC 로그인」에 PC별로 나뉘어 보임. sheet-config.json 의 "pcName" 으로 바꿀 수 있음 (없으면 컴퓨터 이름)
/** The commit this PC's program is at (read from .git, no git program needed); "" when it came as a zip. */
export const VERSION = (() => {
  try {
    const git = path.join(ROOT, ".git"), head = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim();
    if (!head.startsWith("ref: ")) return head.slice(0, 7);
    const ref = head.slice(5);
    if (fs.existsSync(path.join(git, ref))) return fs.readFileSync(path.join(git, ref), "utf8").slice(0, 7);
    return (fs.readFileSync(path.join(git, "packed-refs"), "utf8").split("\n").find((l) => l.endsWith(" " + ref)) || "").slice(0, 7);
  } catch { return ""; }
})();
export const PC_NAME = String(cfg.pcName || os.hostname() || "수집 PC").trim().slice(0, 40);
const PAYLOAD = fs.readFileSync(path.join(ROOT, "collector", "sc-product-daily.js"), "utf8").replace(/^\s*\/\/.*$/gm, "").trim().replace(/;\s*$/, "");

export const log = (line) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${line}`);

/** Windows 알림 창 (사용자가 닫을 때까지 화면에 남음). 실패해도 수집에는 영향 없음. */
export function toast(title, body) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const xml = `<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>${esc(title)}</text><text>${esc(body)}</text></binding></visual>` +
    `<actions><action content="확인" arguments="dismiss" activationType="system"/></actions></toast>`;
  const ps = [
    "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
    "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
    "$x = New-Object Windows.Data.Xml.Dom.XmlDocument",
    `$x.LoadXml('${xml}')`,
    "$id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))",
  ].join("\n");
  try {
    spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")], { timeout: 30_000, windowsHide: true });
  } catch {}
}

/** Calls the sheet's web app (token added). Retries a few times; throws with the reason. */
export async function callWebApp(payload, { tries = 4 } = {}) {
  let last;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ token: cfg.token, pc: PC_NAME, ...payload }),
        redirect: "follow",
        signal: AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`web app: not JSON (HTTP ${res.status})`);
      }
      // Google sometimes answers the POST with the page for visitors (doGet, also ok: true): nothing tells us it was saved, so send it again
      if (json.ok && /^담당품목 매출 대시보드 수집 주소/.test(json.message ?? "")) throw new Error("web app: answered without saving");
      if (json.ok) return json;
      last = json.error;
      if (!json.retry) break;
    } catch (err) {
      last = err.message;
    }
    await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
  }
  throw new Error(`sheet: ${last}`);
}

/** For auto-run.mjs, which started this program: the countries that failed and why ({ failed: { UK: "…" }, other: n }). */
export function runResult(result) {
  if (!process.env.AUTO_RESULT) return;
  try { fs.writeFileSync(process.env.AUTO_RESULT, JSON.stringify(result)); } catch {}
}

/** Sends collected rows to the sheet in parts. Returns { inserted, updated }. */
export async function sendRows(out, onlyPids) {
  const keep = onlyPids ? new Set(onlyPids) : null;
  const rows = out.rows.filter((x) => !keep || keep.has(x.pid)).map((x) => ({ day: x.day, pid: x.pid, units: x.units, videos: x.videos, lives: x.lives, gmv: x.gmv }));
  const products = Object.values(out.products ?? {}).filter((p) => !keep || keep.has(p.id)).map((p) => ({ pid: p.id, title: p.title }));
  let inserted = 0, updated = 0;
  for (let i = 0; i < rows.length; i += 400) {
    const res = await callWebApp({ rows: rows.slice(i, i + 400), products: i === 0 ? products : [] });
    inserted += res.inserted;
    updated += res.updated;
  }
  return { rows: rows.length, inserted, updated };
}

export class LoginNeeded extends Error {}

/**
 * Runs `src` (an in-page `async (arg) => …` function, as text) on the country's signed-in Affiliate
 * Center page and returns { login: false } or { login: true, value }.
 * Countries with an ego lite profile run in ego lite; the others in their own automation browser.
 * Shared with the 다마고치 sync.
 */
export async function runInShop(key, src, arg, { maxMs, account = false } = {}) {
  const r = REGIONS[key];
  if (r.egoProfile) return egoRunInShop(key, r, src, arg, maxMs ? { maxMs } : {});
  if (!fs.existsSync(r.profile)) return { login: false };
  if (profileInUse(r)) {
    throw new Error(`${r.label}(${r.browserName}) 브라우저가 다른 작업(다마고치 동기화 등)에서 아직 열려 있어 건너뜀 — 그 작업이 끝난 뒤 '매출 업데이트'를 다시 눌러 주세요`);
  }
  const context = await openProfile(r);
  // a page that stops answering must not hold up the other countries (until withLock ends the whole program)
  const stuck = `${r.label} 셀러센터 화면이 응답하지 않아 이번엔 건너뜀 — 잠시 뒤 다시 업데이트해 주세요`;
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    if (!(await within(openAnalytics(page, r), 5 * 60_000, stuck))) return { login: false };
    const value = await within(page.evaluate(`(${src})(${JSON.stringify(arg)})`), maxMs ?? 30 * 60_000, stuck);
    // 관리자 페이지에 '누가 로그인돼 있는지' 보여 주려고 계정도 읽음 (실패해도 수집에는 영향 없음)
    if (account && value && typeof value === "object") value.account = await within(readAccount(context, r, key), 60_000, stuck).catch(() => null);
    return { login: true, value };
  } finally {
    await within(context.close(), 20_000, stuck).catch(() => {});
  }
}

/** Reads daily numbers for these products from the country's signed-in shop. */
export async function collectRegion(key, pids, days) {
  const r = REGIONS[key];
  const needLogin = `${r.label}(${r.browserName}) 로그인이 필요합니다 — 사이트의 '로그인 창 열기' 또는 로그인_${r.label}.cmd 로 다시 로그인하세요`;
  // 그 나라 로그인 창이 열려 있으면 같은 브라우저 프로필을 쓸 수 없으니 이번엔 건너뜀 (로그인 후 자동 업데이트됨)
  const m = loginMarker(key);
  if (fs.existsSync(m) && Date.now() - fs.statSync(m).mtimeMs < 5 * 60_000) {
    throw new LoginNeeded(`${r.label}(${r.browserName}) 로그인 창이 수집 PC에 열려 있어 이번엔 건너뜀 — 로그인을 마치면 자동으로 업데이트됩니다`);
  }
  const res = await runInShop(key, PAYLOAD, { shopRegion: r.shopRegion, sellerId: r.sellerId, tz: r.tz, products: pids, days }, { account: true, maxMs: 8 * 60_000 });   // normally under a minute per country
  if (!res.login) throw new LoginNeeded(needLogin);
  return res.value;
}

const LOCK = path.join(DATA, "collector.lock");
const MAX_HOLD = 40 * 60_000; // longest normal run: 다마고치 sync ~20 min, this collector ~3 min

const running = (pid) => {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; }
};

/** The lock is left over when its program has exited, or (as a last resort) when it is far past the time limit. */
function lockIsStale() {
  try {
    const pid = Number(fs.readFileSync(LOCK, "utf8").split(" ")[0]);
    return !running(pid) || Date.now() - fs.statSync(LOCK).mtimeMs > MAX_HOLD + 10 * 60_000;
  } catch {
    return false;
  }
}

/**
 * Only one run (this collector or the 다마고치 sync, which uses this too) may use the browser
 * profiles at a time. `waitMs` 0 = give up at once if busy.
 * A run still going after `maxMs` is stuck (e.g. a page that never answers): it is stopped, which
 * also closes its browsers, so it can't hold a country's browser profile for hours.
 */
export async function withLock(fn, { waitMs = 0, maxMs = MAX_HOLD } = {}) {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = fs.openSync(LOCK, "wx");
      fs.writeSync(fd, `${process.pid} ${new Date().toISOString()}`);
      fs.closeSync(fd);
      break;
    } catch {
      if (lockIsStale()) { fs.rmSync(LOCK, { force: true }); continue; }
      if (Date.now() >= until) return { busy: true };
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  const watchdog = setTimeout(() => {
    console.error(`[${new Date().toISOString()}] stopped: still running after ${Math.round(maxMs / 60_000)} min (stuck) — browsers closed`);
    fs.rmSync(LOCK, { force: true });
    process.exit(3); // Playwright closes the browsers it started when the process exits
  }, maxMs);
  try {
    return await fn();
  } finally {
    clearTimeout(watchdog);
    fs.rmSync(LOCK, { force: true });
  }
}
