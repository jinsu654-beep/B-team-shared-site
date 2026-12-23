// Affiliate Center "All videos" → Google Sheet, organised by period (콘텐츠 기간별 정리).
//
//   node collector/content-periods.mjs                      (every job in data/content-jobs.json)
//   node collector/content-periods.mjs --jobs <file>        (another jobs file)
//   node collector/content-periods.mjs --only <job name>    (one job)   --region UK (one country)   --no-push (files only)
//   node collector/content-periods.mjs --dashboard --saved  (no TikTok: sends the newest files already saved in data/content again)
//   node collector/content-periods.mjs --dashboard --saved --pids <PID,PID>  (the same for some products: a new 콘텐츠 기준 on the
//        admin page is applied this way within 2 minutes, see collector/requests.mjs)
//   node collector/content-periods.mjs --dashboard          (every product of the dashboard, written by the
//        dashboard web app — collector/sheet-config.json — so no Google sign-in is needed on this PC; daily 09:00)
//
// Jobs file (data/content-jobs.json, see collector/content-jobs.example.json):
//   [{ "name": "US다크커버", "region": "US", "product": "1729718097057910811",
//      "sheet": "<spreadsheetId>", "tab": "US다크커버",   (or "gid": the tab's gid; a named tab is added when missing)
//      "minViews": 2000, "minSold": 5, "minGmv": 0 }]
//   With --dashboard the three minimums of each product come from the admin page (제품 목록 → 콘텐츠 기준).
//   Older jobs with "rawTab": "US다크커버_90일원본" keep working: they write to the product tab "US다크커버".
//
// One tab per product. For each job:
// 1. Reads every video of the product posted in the last 90 days (today included, in the shop's
//    time zone: GMT-8 for US) from the country's signed-in Chrome profile, with today's metrics.
// 2. Columns A–G: one row per video with GMV ≥ minGmv, VIEW ≥ minViews and items sold ≥ minSold, newest first:
//    제품 PID | 날짜(post date) | VIEW | GMV | iteam sold | URL | 특이사항
//    특이사항 written in the sheet is kept (matched by URL). Rows older than the 90 days stay (history).
//    Only TikTok video rows are rewritten; anything else in A–G stops the run.
// 3. Columns I–Q: one row per period, all videos counted:
//    기간 | 시작일 | 종료일 | 영상 수 | VIEW | GMV | iteam sold | 기준 충족 영상 수 | 갱신(KST)
//    당일 · 7일 · 30일 · 이번 달(YYYY-MM) · 60일 · 90일, then one row per past month (newest first).
//    A past month is recomputed while the whole month is inside the 90 days; older months keep the
//    row already in the sheet, so month rows build up over time.
// 4. Reads the tab back and checks every cell.
// With --dashboard it also sends "recent": every other video posted in the last 8 days that have data, whatever its VIEW or
//    items sold (the site's 당일 · 7일 show all of them), plus the videos the team marked (job.keep). Older web apps ignore it.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, REGIONS, PROFILE_ROOT, openProfile, profileInUse, within } from "./regions.mjs";
import { readPage, PAGE_SIZE, openVideoList, saveCovers, readCovers, readOld, saveMore, packMore, packCovers, moreOk } from "./video-list.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

// ---- arguments ----
const argv = process.argv.slice(2);
const opt = (name, def = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
const JOBS_FILE = path.resolve(ROOT, opt("jobs", path.join("data", "content-jobs.json")));
const ONLY = opt("only");
const REGION = (opt("region") || "").toUpperCase().split(",").map((x) => x.trim()).filter(Boolean); // only these countries' jobs (US or US,DE)
const PUSH = !flag("no-push");
const DASH = flag("dashboard");
const SAVED = DASH && flag("saved");
const PIDS = opt("pids") ? opt("pids").split(",").map((x) => x.trim()).filter(Boolean) : null; // only these products
const DAYS = 90;
const RAW_HEADER = ["제품 PID", "날짜", "VIEW", "GMV", "iteam sold", "URL", "특이사항"];
const SUM_HEADER = ["기간", "시작일", "종료일", "영상 수", "VIEW", "GMV", "iteam sold", "기준 충족 영상 수", "갱신(KST)"];
const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome"); // same path as collector/login-google.mjs
const OUT_DIR = path.join(ROOT, "data", "content");
fs.mkdirSync(OUT_DIR, { recursive: true });
const kst = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
const stamp = kst().replace(/[: ]/g, "").replace(/-/g, "");
// 요청 오류 문구 끝의 "Call log:" 에는 로그인 쿠키가 들어 있어 로그에 남기지 않음
const log = (line) => console.log(`[${kst()}] ${String(line).replace(/\s*Call log:[\s\S]*$/, "")}`);

// --dashboard: jobs = every product of the dashboard (상태 '사용') with its content tab; the web app writes the tab
const common = DASH ? await import("./common.mjs") : null;
if (!DASH && !fs.existsSync(JOBS_FILE)) {
  console.error(`작업 목록 파일이 없습니다: ${JOBS_FILE}\ncollector/content-jobs.example.json 을 data/content-jobs.json 으로 복사해 시트 ID와 탭 gid를 넣으세요. (또는 --dashboard)`);
  process.exit(2);
}
const JOBS = (DASH ? (await common.callWebApp({ action: "contentJobs" })).jobs || [] : JSON.parse(fs.readFileSync(JOBS_FILE, "utf8")))
  .filter((j) => (!ONLY || j.name === ONLY) && (!PIDS || PIDS.includes(String(j.product))) && (!REGION.length || REGION.includes(String(j.region || "US").toUpperCase())));
for (const j of JOBS) {
  j.region = String(j.region || "US").toUpperCase();
  j.product = String(j.product || "").replace(/\D/g, "");
  j.minViews = Number(j.minViews ?? 2000);
  j.minSold = Number(j.minSold ?? 5);
  j.minGmv = Number(j.minGmv ?? 0);
  // the product tab: by gid, or by name (found, or added when missing). Old jobs: rawTab "X_90일원본" → tab "X"
  if (j.gid == null && j.tab == null) {
    if (j.rawTab) j.tab = String(j.rawTab).replace(/_90일원본$/, "");
    else if (j.rawGid != null) j.gid = j.rawGid;
  }
  if (!REGIONS[j.region] || !/^\d{15,22}$/.test(j.product) || !j.sheet || (j.gid == null && !j.tab)) {
    console.error(`작업 설정이 잘못되었습니다: ${JSON.stringify(j)}`);
    process.exit(2);
  }
}
if (!JOBS.length && SAVED && PIDS) await common.callWebApp({ action: "resendFailed", pids: PIDS }, { tries: 3 }).catch(() => {});
if (!JOBS.length) { console.error(ONLY ? `'${ONLY}' 작업이 없습니다.` : "작업 목록이 비어 있습니다."); process.exit(2); }

// ---- dates (YYYY-MM-DD strings in the shop's time zone) ----
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (s, n) => ymd(Date.parse(s + "T00:00:00Z") + n * 86400000);
const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return ymd(Date.UTC(y, m, 0)); };
const prevMonth = (ym) => { const [y, m] = ym.split("-").map(Number); return ymd(Date.UTC(y, m - 2, 1)).slice(0, 7); };

// ---- 1. TikTok: All videos ----
// all jobs of one region share one browser session. A product that cannot be read is tried once more in a newly opened
// browser. The products already read are always returned: one country that hangs must not throw away the others
const REGION_MS = 32 * 60_000;   // stop reading before withLock's 40 minutes end the whole program (normally up to 15 minutes)
const signedOff = new Map();   // countries that could not be read because TikTok is signed out → why
async function collectRegion(key, jobs) {
  const r = REGIONS[key];
  if (profileInUse(r)) throw new Error(`${r.label} Chrome 프로필이 다른 작업에서 열려 있습니다. 잠시 뒤 다시 실행하세요.`);
  if (!fs.existsSync(r.profile)) throw new Error(`${r.label} 로그인 정보가 없습니다. 로그인_${r.label}.cmd 를 먼저 실행하세요.`);
  const until = Date.now() + REGION_MS;
  let context = null, page, api, tz;
  const close = async () => { if (context) await within(context.close(), 20_000, "").catch(() => {}); context = null; };
  const open = async () => {
    await close();
    for (let i = 0; i < 20 && profileInUse(r); i++) await new Promise((ok) => setTimeout(ok, 1000));
    context = await within(openProfile(r), 60_000, "브라우저가 열리지 않음");
    page = context.pages()[0] ?? (await context.newPage());
    ({ api, tz } = await within(openVideoList(page, r), 4 * 60_000, "셀러센터 화면이 열리지 않음"));
  };
  try {
    await open();
    const today = ymd(Date.now() + tz * 1000);
    const first = addDays(today, -(DAYS - 1));
    const start = Date.parse(first + "T00:00:00Z") / 1000 - tz;
    const end = Date.parse(addDays(today, 1) + "T00:00:00Z") / 1000 - tz;
    const out = new Map();
    let bad = 0;
    for (const job of jobs) {
      log(`[${job.name}] 게시일 ${first} ~ ${today} (GMT${tz / 3600 >= 0 ? "+" : ""}${tz / 3600}) · 제품 ${job.product}`);
      for (let attempt = 1; attempt <= 2; attempt++) try {
        if (attempt > 1) {
          if (Date.now() > until) throw Object.assign(new Error(`${r.label} 수집이 ${REGION_MS / 60_000}분을 넘어 멈춤`), { late: true });
          await open();
        }
        // one post date at a time: a day's list is short enough to page through reliably (a 90-day list
        // of ~20k videos, many with equal GMV, shifts between pages); a day is re-read until its count matches
        const byId = new Map();
        let hidden = 0;
        for (let d = first; d <= today; d = addDays(d, 1)) {
          if (Date.now() > until) throw Object.assign(new Error(`${r.label} 수집이 ${REGION_MS / 60_000}분을 넘어 멈춤`), { late: true });
          const pStart = Date.parse(d + "T00:00:00Z") / 1000 - tz;
          // the total counts a few videos the list never returns (deleted/private), so read every page
          // and re-read the day once if anything is missing
          let total = 0, got = new Map(), same = false;
          const missing = (share) => got.size < total * (1 - share) - 2;
          // pass 3 (only when too many are missing): sorted by views instead of GMV. The very same videos again = the rest
          // are not in the list at all (a day of 32 videos with 3 deleted ones), so up to 10% is accepted then
          for (let pass = 1; pass <= 3; pass++) {
            if (pass === 3 && !missing(0.03)) break;
            const before = got.size;
            for (let p = 1; p <= 100; p++) {
              const seg = await readPage(page, { api, pid: job.product, mStart: start, mEnd: end, pStart, pEnd: pStart + 86400, tz, page: p, size: PAGE_SIZE, sort: pass === 3 ? 3 : 1 }, { log: (t) => log(`[${job.name}] ${d} ${t}`) });
              if (seg.error) throw new Error(`[${job.name}] 영상 목록 읽기 실패 (${d}, ${p}쪽): ${seg.error}`);
              total = Math.max(total, seg.total);
              seg.rows.forEach((v) => got.set(v.id, v));
              if (!seg.rows.length || p * PAGE_SIZE >= total) break;
              await page.waitForTimeout(250);
            }
            if (got.size >= total) break;
            same = pass === 3 && got.size === before;
          }
          if (missing(same ? 0.1 : 0.03)) throw new Error(`[${job.name}] ${d} 영상 ${total}개 중 ${got.size}개만 읽었습니다. 다시 실행하세요.`);
          hidden += Math.max(0, total - got.size);
          got.forEach((v, id) => byId.set(id, { ...v, day: d })); // day = the post date asked for (create_time is missing for some videos)
        }
        const uniq = [...byId.values()];
        log(`[${job.name}] 영상 ${uniq.length}개 읽음 (목록에 나오지 않는 영상 ${hidden}개 제외)`);
        for (const v of uniq) v.date = ymd(v.create + tz * 1000);
        out.set(job.name, { today, first, tz, videos: uniq });
        bad = 0;
        break;
      } catch (err) {
        if (attempt === 1 && !err.late) { log(`${err.message.startsWith("[") ? "" : `[${job.name}] `}${err.message} → 브라우저를 새로 열어 다시 읽음`); continue; }
        if (/로그인/.test(err.message)) signedOff.set(key, err.message);
        // the products already read are kept; after two failures in a row the rest of this country is left out
        log(`✘ ${err.message.startsWith("[") ? "" : `[${job.name}] `}${err.message}`);
        if (++bad >= 2 || err.late) {
          const rest = jobs.slice(jobs.indexOf(job) + 1);
          if (rest.length) { log(`✘ ${r.label}: 연속으로 읽지 못해 나머지 ${rest.length}개 제품은 건너뜀 (${rest.map((x) => x.name).join(", ")})`); }
          return out;
        }
      }
    }
    return out;
  } finally {
    await close();
  }
}

// ---- 2. rows ----
// 콘텐츠 기준: all three minimums
const meets = (job, v) => v.views >= job.minViews && v.sold >= job.minSold && Number(v.gmv.toFixed(2)) >= job.minGmv;
const rawRows = (job, videos) => videos
  .filter((v) => meets(job, v))
  .sort((a, b) => b.date.localeCompare(a.date) || b.gmv - a.gmv || b.views - a.views)
  .map((v) => [job.product, v.date, String(v.views), v.gmv.toFixed(2), String(v.sold), `https://www.tiktok.com/@${v.handle}/video/${v.id}`, ""]);

// 당일 · 7일 on the site: every video posted in the newest 8 days with data, minus those already in the tab's rows.
// The post date comes from create_time, else the day the list was asked for, else the time inside the video id.
const RECENT_DAYS = 8;
const postDay = (v, tz) => (v.date >= "2000" ? v.date : v.day || ymd((Number(BigInt(v.id) >> 32n) + tz) * 1000));
function recentRows(job, { tz, videos }) {
  const vs = videos.filter((v) => v.handle).map((v) => ({ ...v, d: postDay(v, tz) }));
  const last = vs.reduce((m, v) => (v.d > m ? v.d : m), "");
  if (!last) return [];
  const from = addDays(last, -(RECENT_DAYS - 1)), keep = new Set((job.keep || []).map(String));
  return vs.filter((v) => (v.d >= from || keep.has(v.id)) && !(meets(job, v) && v.date >= "2000"))
    .sort((a, b) => b.d.localeCompare(a.d) || b.gmv - a.gmv || b.views - a.views)
    .map((v) => [v.d, v.views, Number(v.gmv.toFixed(2)), v.sold, `https://www.tiktok.com/@${v.handle}/video/${v.id}`]);
}
// --saved: the newest data/content/<product>-<stamp>.json of a job
function savedData(job) {
  const f = fs.readdirSync(OUT_DIR).filter((n) => n.startsWith(`${job.product}-`) && n.endsWith(".json")).sort().at(-1);
  if (!f) throw new Error(`[${job.name}] 저장된 수집 파일이 없습니다`);
  log(`[${job.name}] 저장된 파일 사용: ${f}`);
  return { ...JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8")), at: f.match(/-(\d{14})\.json$/)?.[1] || "" };
}
const stampTime = (s) => s.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d).*$/, "$1-$2-$3 $4:$5");

function summaryRows(job, { today, first, videos, at }, oldRows) {
  const now = at ? stampTime(at) : kst().slice(0, 16); // a saved file keeps the time it was collected
  const line = (label, from, to) => {
    const vs = videos.filter((v) => v.date >= from && v.date <= to);
    return [label, from, to, String(vs.length), String(vs.reduce((s, v) => s + v.views, 0)),
      vs.reduce((s, v) => s + v.gmv, 0).toFixed(2), String(vs.reduce((s, v) => s + v.sold, 0)),
      String(vs.filter((v) => meets(job, v)).length), now];
  };
  const ym = today.slice(0, 7);
  const rows = [
    line("당일", today, today),
    line("7일", addDays(today, -6), today),
    line("30일", addDays(today, -29), today),
    line(`이번 달(${ym})`, ym + "-01", today),
    line("60일", addDays(today, -59), today),
    line("90일", first, today),
  ];
  // past months: recompute while the whole month is inside the 90 days, else keep the sheet's row
  const kept = new Map(oldRows.filter((c) => /^\d{4}-\d\d$/.test(c[0] || "")).map((c) => [c[0], c.slice(0, SUM_HEADER.length)]));
  const months = [];
  for (let m = prevMonth(ym); m >= "2000-01"; m = prevMonth(m)) {
    if (m + "-01" >= first) months.push(line(m, m + "-01", monthEnd(m)));
    else if (kept.has(m)) months.push(kept.get(m));
    else if (![...kept.keys()].some((k) => k < m)) break; // nothing older in the sheet
  }
  return [...rows, ...months];
}

// ---- 3. Google Sheet ----
const nonEmpty = (rows) => rows.filter((c) => c.some((v) => (v || "").trim()));
const RAW_W = RAW_HEADER.length, SUM_COL = 8, SUM_W = SUM_HEADER.length; // A–G videos, I–Q periods
const cols = (rows, from, w) => rows.map((r) => Array.from({ length: w }, (_, k) => r[from + k] ?? ""));
const lastUsed = (rows) => { let n = 0; rows.forEach((r, i) => { if (r.some((v) => (v || "").trim())) n = i + 1; }); return n; };
const num = (s) => Number(String(s ?? "").replace(/[$,]/g, ""));
const isNum = (s) => s !== "" && s != null && !Number.isNaN(num(s));
const sameCell = (a, b) => (isNum(a) && isNum(b) ? Math.abs(num(a) - num(b)) < 0.005 : (a || "") === (b || ""));
const colLetter = (n) => String.fromCharCode(64 + n);

async function openTab(page, sheet, gid) {
  await page.goto(`https://docs.google.com/spreadsheets/d/${sheet}/edit?gid=${gid}#gid=${gid}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!page.url().startsWith("https://docs.google.com/spreadsheets")) throw new Error("구글 로그인이 필요합니다. 로그인_구글시트.cmd 를 실행하세요.");
  await page.locator("#t-name-box").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  return page.evaluate(() => document.querySelector(".docs-sheet-active-tab .docs-sheet-tab-name")?.textContent);
}
// every row of the tab (blank rows kept, so row i = sheet row i + 1)
async function readTab(page, sheet, gid) {
  const res = await page.context().request.get(`https://docs.google.com/spreadsheets/d/${sheet}/export?format=tsv&gid=${gid}`, { timeout: 60_000 });
  if (!res.ok()) throw new Error(`시트를 읽지 못했습니다 (HTTP ${res.status()})`);
  return (await res.text()).split(/\r?\n/).map((l) => l.split("\t"));
}
// gid of the tab with this name; the tab is added (at the end) when the sheet has none
async function ensureTab(page, sheet, name) {
  await page.goto(`https://docs.google.com/spreadsheets/d/${sheet}/edit`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!page.url().startsWith("https://docs.google.com/spreadsheets")) throw new Error("구글 로그인이 필요합니다. 로그인_구글시트.cmd 를 실행하세요.");
  await page.locator("#t-name-box").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  const names = () => page.evaluate(() => [...document.querySelectorAll(".docs-sheet-tab .docs-sheet-tab-name")].map((n) => n.textContent.trim()));
  const active = () => page.evaluate(() => document.querySelector(".docs-sheet-active-tab .docs-sheet-tab-name")?.textContent.trim());
  const idx = (await names()).indexOf(name);
  if (idx >= 0) {
    await page.locator(".docs-sheet-tab").nth(idx).click();
  } else {
    log(`'${name}' 탭이 없어 새로 추가`);
    const before = await names();
    await page.locator("#t-name-box").click(); // focus the sheet, then Shift+F11 = insert sheet
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+F11");
    for (let i = 0; i < 20 && (await names()).length <= before.length; i++) await page.waitForTimeout(500);
    if ((await names()).length <= before.length) throw new Error("새 탭을 추가하지 못했습니다");
    await page.waitForTimeout(1500);
    await page.locator(".docs-sheet-active-tab .docs-sheet-tab-name").dblclick();
    await page.waitForTimeout(600);
    await page.keyboard.press("Control+A");
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  }
  for (let i = 0; i < 20 && (await active()) !== name; i++) await page.waitForTimeout(500);
  if ((await active()) !== name) throw new Error(`'${name}' 탭을 찾거나 만들지 못했습니다`);
  await page.waitForTimeout(1500);
  const gid = (page.url().match(/[#&?]gid=(\d+)/) || [])[1];
  if (!gid) throw new Error(`'${name}' 탭의 gid를 읽지 못했습니다`);
  return gid;
}
async function goCell(page, ref) {
  await page.locator("#t-name-box").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(ref);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
}
// hand the rows to the sheet as a paste event (the Windows clipboard can be locked by other apps)
async function paste(page, rows) {
  await page.evaluate((t) => {
    let el = document.activeElement;
    if (el && el.tagName === "IFRAME") el = el.contentDocument.activeElement || el.contentDocument.body;
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, rows.map((x) => x.join("\t")).join("\n"));
}
// clear columns [from, from+w) of rows 1..lastRow, then paste rows at row 1 and check every cell
async function writeBlock(page, job, from, w, rows, lastRow, tabName, pasteRows = rows) {
  const L = colLetter(from + 1), R = colLetter(from + w);
  if (lastRow > 0) {
    await goCell(page, `${L}1:${R}${lastRow}`);
    await page.keyboard.press("Delete");
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) { await page.waitForTimeout(2000); ok = !lastUsed(cols(await readTab(page, job.sheet, job.gid), from, w)); }
    if (!ok) throw new Error(`'${tabName}' ${L}~${R}열이 지워지지 않았습니다 — 시트를 확인하세요`);
  }
  await goCell(page, `${L}1`);
  await paste(page, pasteRows);
  let got = [];
  for (let i = 0; i < 80; i++) {
    await page.waitForTimeout(3000);
    got = nonEmpty(cols(await readTab(page, job.sheet, job.gid), from, w));
    if (got.length >= rows.length) break;
  }
  let diffs = 0;
  rows.forEach((x, i) => x.forEach((v, c) => { if (!sameCell(v, got[i]?.[c])) diffs++; }));
  if (got.length !== rows.length || diffs) throw new Error(`'${tabName}' ${L}~${R}열 확인 실패: ${got.length}/${rows.length}행, 다른 칸 ${diffs}개 — 시트를 확인하세요`);
}

const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
async function pushTab(page, job, data, raw) {
  const tabName = await openTab(page, job.sheet, job.gid);
  const all = await readTab(page, job.sheet, job.gid);
  const vids = cols(all, 0, RAW_W), sums = cols(all, SUM_COL, SUM_W);
  const vLast = lastUsed(vids), sLast = lastUsed(sums);
  const body = nonEmpty(vids.slice(1));
  if (vLast && !/url/i.test(vids[0][5] || "")) throw new Error(`'${tabName}' 탭 A~G열 머리글이 양식과 다릅니다: ${vids[0].join(", ")}`);
  if (body.some((c) => !/^https:\/\/www\.tiktok\.com\/@[^/]*\/video\/\d+$/.test(c[5] || ""))) {
    throw new Error(`'${tabName}' 탭 A~G열에 영상 줄이 아닌 내용이 있어 덮어쓰지 않았습니다. 시트를 확인하세요.`);
  }
  if (sLast && (sums[0][0] || "") !== SUM_HEADER[0]) throw new Error(`'${tabName}' 탭 I열부터 다른 내용이 있습니다 (I1: ${sums[0][0]}). 비워 주세요.`);
  // 특이사항 keep (by URL); videos older than the 90 days stay below as history
  const memo = new Map(body.map((c) => [c[5], c[6] || ""]));
  const fresh = new Set(raw.map((x) => x[5]));
  const rows = raw.map((x) => [...x.slice(0, 6), clean(memo.get(x[5]) || "")]);
  const old = body.filter((c) => !fresh.has(c[5]) && (c[1] || "") < data.first)
    .map((c) => [String(c[0] || "").replace(/^'/, ""), c[1] || "", c[2] || "", c[3] || "", c[4] || "", c[5], clean(c[6])]);
  const vRows = [RAW_HEADER, ...rows, ...old];
  // PID (19 digits) is pasted as text ('…) so the sheet doesn't round it to 1.72972E+18
  await writeBlock(page, job, 0, RAW_W, vRows, vLast, tabName, vRows.map((x, i) => (i ? ["'" + x[0], ...x.slice(1)] : x)));
  const sRows = [SUM_HEADER, ...summaryRows(job, data, nonEmpty(sums.slice(1)))];
  // periods as text, so "2026-11" stays a month and not a date
  await writeBlock(page, job, SUM_COL, SUM_W, sRows, sLast, tabName, sRows.map((x, i) => (i ? x.map((v) => "'" + v) : x)));
  return { tabName, videos: rows.length, kept: old.length, periods: sRows.length - 1 };
}

// ---- run ----
let failed = 0, lostJobs = 0;
const byRegion = new Map();
for (const j of JOBS) byRegion.set(j.region, [...(byRegion.get(j.region) || []), j]);
const collected = new Map();
// countries not read in full are tried once more after the others (Seller Center is often back by then)
const again = [];
let turns = 0;
async function readRegion(key, jobs) {
  // a short pause between countries: a waiting job (the sales update after a sign-in, about a minute) looks at the lock
  // every 10 seconds, and without the pause it would wait until all countries are read
  if (DASH && turns++) await new Promise((ok) => setTimeout(ok, 15_000));
  // --dashboard: the countries' browser profiles are shared with the daily collector, so take its lock
  // one country at a time (waits up to an hour for a run in progress)
  const got = DASH ? await common.withLock(() => collectRegion(key, jobs), { waitMs: 60 * 60_000 }) : await collectRegion(key, jobs);
  if (got?.busy) throw Object.assign(new Error("다른 수집이 1시간 넘게 브라우저를 쓰고 있어 이번에는 건너뜁니다."), { final: true });
  for (const [name, d] of got) collected.set(name, d);
}
for (const [key, jobs] of byRegion) {
  if (SAVED) {
    for (const job of jobs) { try { collected.set(job.name, savedData(job)); } catch (err) { log(`✘ ${err.message}`); failed++; } }
    continue;
  }
  let final = false;
  try { await readRegion(key, jobs); } catch (err) { log(`✘ ${REGIONS[key].label}: ${err.message}`); if (/로그인/.test(err.message)) signedOff.set(key, err.message); final = err.final || signedOff.has(key); }
  if (!final && jobs.some((x) => !collected.has(x.name))) again.push(key);
}
for (const key of again) {
  const jobs = byRegion.get(key).filter((x) => !collected.has(x.name));
  log(`${REGIONS[key].label}: 읽지 못한 ${jobs.length}개 제품을 한 번 더 읽음 (${jobs.map((x) => x.name).join(", ")})`);
  try { await readRegion(key, jobs); } catch (err) { log(`✘ ${REGIONS[key].label}: ${err.message}`); if (/로그인/.test(err.message)) signedOff.set(key, err.message); }
}
if (!SAVED) {
  const miss = JOBS.filter((x) => !collected.has(x.name));
  for (const key of signedOff.keys()) if (miss.some((x) => x.region === key)) lostJobs += miss.filter((x) => x.region === key).length; else signedOff.delete(key);
  failed += miss.length;
  if (miss.length) log(`✘ 이번에 읽지 못한 제품 ${miss.length}개: ${miss.map((x) => x.name).join(", ")} (읽은 제품은 그대로 저장)`);
}
let context = null;
const sent = new Set();
try {
  for (const job of JOBS) {
    const d = collected.get(job.name);
    if (!d) continue;
    const raw = rawRows(job, d.videos);
    const recent = DASH ? recentRows(job, d) : [];
    // videos older than the 90 days, read once a week by content-old.mjs (the tab keeps its own older rows when there is no file)
    const old = DASH ? readOld(job.product) : null, inRaw = new Set(raw.map((x) => x[5].split("/").pop()));
    const oldRaw = old ? rawRows(job, old.videos.filter((v) => v.date < d.first && !inRaw.has(v.id))) : [];
    // marked by the team but below the minimums and older than 90 days: they stay on the site with the newest numbers
    const marks = new Set((job.keep || []).map(String)), oldIn = new Set(oldRaw.map((x) => x[5].split("/").pop()));
    if (old) recent.push(...old.videos.filter((v) => marks.has(v.id) && v.date < d.first && !oldIn.has(v.id) && !inRaw.has(v.id) && !recent.some((x) => x[4].endsWith(`/${v.id}`)))
      .map((v) => [v.date, v.views, v.gmv, v.sold, `https://www.tiktok.com/@${v.handle}/video/${v.id}`]));
    if (!SAVED) {
      // every video with a sale or 1,000 views, with all its numbers (the data/content files keep only the main ones)
      const inRecent = new Set(recent.map((x) => x[4].split("/").pop()));
      try {
        saveMore(job.product, { job: job.name, at: stamp, first: d.first, videos: d.videos.filter((v) => moreOk(v) || (v.handle && inRecent.has(v.id)))
          .map((v) => ({ id: v.id, handle: v.handle, date: postDay(v, d.tz), views: v.views, gmv: v.gmv, sold: v.sold, title: v.title, x: v.x })) });
      } catch (err) { log(`[${job.name}] 자세한 지표 저장 안 됨: ${err.message}`); }
      for (const v of d.videos) { delete v.title; delete v.x; }
      // covers of the videos the site shows (data/covers.json → thumbs.mjs); not kept in the data/content files
      const shown = new Set([...raw.map((x) => x[5]), ...recent.map((x) => x[4])].map((u) => u.split("/").pop()));
      for (const v of d.videos) if (moreOk(v)) shown.add(v.id);
      try { saveCovers(Object.fromEntries(d.videos.filter((v) => v.cover && shown.has(v.id)).map((v) => [v.id, v.cover]))); } catch (err) { log(`[${job.name}] 썸네일 주소 저장 안 됨: ${err.message}`); }
      for (const v of d.videos) delete v.cover;
    }
    const base = path.join(OUT_DIR, `${job.product}-${stamp}`);
    if (!SAVED) {
      fs.writeFileSync(`${base}.json`, JSON.stringify({ job: job.name, ...d }, null, 1));
      fs.writeFileSync(`${base}.tsv`, [RAW_HEADER, ...raw].map((x) => x.join("\t")).join("\n"));
    }
    log(`[${job.name}] 영상 ${d.videos.length}개 · 기준 충족 ${raw.length}개 → ${base}.tsv`);
    if (DASH) log(`[${job.name}] 당일·7일용 최근 영상 ${recent.length}개 (기준과 관계없이)`);
    if (!PUSH) continue;
    if (DASH) {
      try {
        const r = await common.callWebApp({ action: "contentWrite", sheet: job.sheet, gid: job.gid, tab: job.tab, first: d.first,
          product: job.product, recent, dataAt: d.at || stamp, saved: SAVED || undefined, min: job.min,
          rows: raw.concat(oldRaw).map((x) => x.slice(0, 6)), oldFrom: old?.from, oldTo: old ? addDays(old.first, -1) : undefined, summary: summaryRows(job, d, []) });
        log(`✔ [${job.name}] '${r.tab}' 영상 ${r.videos - oldRaw.length}행${oldRaw.length ? ` · 90일 지난 영상 ${oldRaw.length}행` : ""}${r.kept ? ` (+ 90일 전 ${r.kept}행 유지)` : ""} · 기간 ${r.periods}행${r.recent == null ? "" : ` · 최근 영상 ${r.recent}행`}${r.recentError ? ` · 최근 영상 저장 실패: ${r.recentError}` : ""}`);
        if (r.recentError) failed++;
        sent.add(job.product);
        // all numbers of every video with a sale or 1,000 views (the site reads them when someone opens them)
        try {
          // a PC that has not read this product's older videos yet (it took a country over): the site keeps the packs it has, and
          // content-old.mjs sends full ones when it has read them
          const noOld = old ? undefined : true;
          const more = packMore(job.product);
          if (more) { const r = await common.callWebApp({ action: "videoMore", product: job.product, noOld, ...more }, { tries: 3 }); log(r.kept ? `[${job.name}] 자세한 지표: 이 PC에 예전 영상이 아직 없어 사이트에 있는 것을 그대로 둠` : r.stale ? `[${job.name}] 자세한 지표: 사이트에 더 새 것이 있어 바꾸지 않음` : `[${job.name}] 자세한 지표 ${more.n}개 보냄 (${Math.round(more.data.length / 1024)}KB)`); }
          const covers = packCovers(job.product);
          if (covers) { await common.callWebApp({ action: "videoMore", product: job.product, noOld, ...covers }, { tries: 3 }); if (!noOld) log(`[${job.name}] 썸네일 묶음 ${covers.n}개 보냄 (${Math.round(covers.data.length / 1024)}KB)`); }
        } catch (err) { log(`[${job.name}] 자세한 지표를 보내지 못함 (다음에 다시 보냄): ${err.message}`); }
        // today's cover addresses go along, so nobody waits for thumbs.mjs when opening the site (an address works for about a day)
        if (!SAVED) try {
          const have = readCovers(), ids = raw.map((x) => x[5].split("/").pop()).filter((id) => have[id]);
          for (let i = 0; i < ids.length; i += 400) await common.callWebApp({ action: "thumbs", thumbs: Object.fromEntries(ids.slice(i, i + 400).map((id) => [id, have[id]])), failed: [] }, { tries: 2 });
          log(`[${job.name}] 썸네일 주소 ${ids.length}개 보냄`);
        } catch (err) { log(`[${job.name}] 썸네일 주소를 보내지 못함 (사이트가 물으면 다시 보냄): ${err.message}`); }
      } catch (err) { log(`✘ [${job.name}] ${err.message}`); failed++; }
      continue;
    }
    try {
      if (!context) {
        if (!fs.existsSync(GOOGLE_PROFILE)) throw new Error("구글 시트 로그인 정보가 없습니다. 로그인_구글시트.cmd 를 먼저 실행하세요.");
        context = await chromium.launchPersistentContext(GOOGLE_PROFILE, {
          headless: false, channel: "chrome", viewport: { width: 1440, height: 900 }, locale: "ko-KR",
          ignoreDefaultArgs: ["--enable-automation"],
        });
      }
      const page = context.pages()[0] ?? (await context.newPage());
      if (job.gid == null) job.gid = await ensureTab(page, job.sheet, job.tab);
      const r = await pushTab(page, job, d, raw);
      log(`✔ [${job.name}] '${r.tabName}' 영상 ${r.videos}행${r.kept ? ` (+ 90일 전 ${r.kept}행 유지)` : ""} · 기간 ${r.periods}행 (확인 완료)`);
    } catch (err) { log(`✘ [${job.name}] ${err.message}`); failed++; }
  }
} finally {
  if (context) await context.close().catch(() => {});
}
// asked for by the dashboard (--pids): tell it which products this PC could not send, so another PC (or the next daily run) does
if (SAVED && PIDS) {
  const missing = PIDS.filter((x) => !sent.has(x));
  if (missing.length) await common.callWebApp({ action: "resendFailed", pids: missing }, { tries: 3 }).catch((err) => log(`✘ 알리지 못함: ${err.message}`));
}
// other = what went wrong besides the signed-out countries
if (common) common.runResult({ failed: Object.fromEntries(signedOff), other: failed - lostJobs });
process.exit(failed ? 1 : 0);
