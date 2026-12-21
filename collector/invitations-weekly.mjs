// Weekly invitation run (started by the dashboard's 자동화 일정 「초대/수락 수 자동화」 through auto-run.mjs):
//   1. updates every product's invitation tab with collector/invitations.mjs --sync (only what changed:
//      new nicknames and 수락여부 fixed, creators or invitations gone from TikTok marked in 특이사항; rows are never added
//      or deleted because the team types each invitation in themselves; a creator with a new nickname or a deleted account
//      keeps its row; team columns kept), and
//   2. writes each product's totals into the weekly tracking tab (제품주간트래킹):
//      B 총 초대수(누적) and C 수락수(누적) on this week's Monday row of the product's block, counted from the
//      invitation tab up to that row's Saturday (Monday - 2), the same as the dashboard's Monday fill.
//      Formula cells (수락률, 전주대비 …) are never written; a missing Monday row is added below the
//      block's last week with the row above's formulas moved down one row.
//      Jobs with "weeklySales": { "pid", "contentTab" } also get G 콘텐츠 게시 수 and I 주간 매출 on that row
//      (the week Sunday M-8 … Saturday M-2, like the dashboard): GMV from the shop's own daily numbers,
//      posts from the product's tab of the content sheet. Only for blocks the dashboard does not fill.
//
//   node collector/invitations-weekly.mjs [--jobs collector/invitation-jobs.json] [--only "<job name>"]
//                                         [--no-collect] (use each job's last summary) [--no-tracking]
//                                         [--week YYYY-MM-DD] (Monday row to write; default this week's Monday, KST; on a Sunday the next day's Monday)
//                                         [--add-rows-until YYYY-MM-DD] (only add missing Monday rows up to that week; writes no numbers)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { ROOT, PROFILE_ROOT } from "./regions.mjs";
import { shopGmv, contentPosts, inviteTotals, weekRange } from "./weekly-sales.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

const argv = process.argv.slice(2);
const opt = (name, def = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
// the team's shared list is collector/invitation-jobs.json; a data\invitation-jobs.json on this PC overrides it
const JOBS_FILE = path.resolve(ROOT, opt("jobs", [path.join("data", "invitation-jobs.json"), path.join("collector", "invitation-jobs.json")].find((f) => fs.existsSync(path.join(ROOT, f))) || path.join("collector", "invitation-jobs.json")));
const ONLY = opt("only");
const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome"); // same path as collector/login-google.mjs
const SUM_DIR = path.join(ROOT, "data", "invitations");
fs.mkdirSync(SUM_DIR, { recursive: true });
// Playwright request errors end with a "Call log:" that lists the request's headers, sign-in cookies included: never print it
const noCallLog = (s) => String(s).replace(/\s*Call log:[\s\S]*$/, "");
const log = (line) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${noCallLog(line)}`);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

if (!fs.existsSync(JOBS_FILE)) {
  console.error(`${JOBS_FILE} 이 없습니다. collector/invitation-jobs.example.json 을 복사해 시트 ID와 탭 gid를 넣으세요.`);
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(JOBS_FILE, "utf8"));
const jobs = (config.jobs || []).filter((j) => !ONLY || j.name === ONLY);
if (!jobs.length) { console.error("실행할 작업이 없습니다 (--only 이름 확인)"); process.exit(2); }

// ---- dates (KST) ----
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
const mondayOf = (ymd) => addDays(ymd, -((new Date(ymd + "T00:00:00Z").getUTCDay() + 6) % 7));
const ADD_UNTIL = opt("add-rows-until") ? mondayOf(opt("add-rows-until")) : null;
// A row covers Sunday M-8 … Saturday M-2, so on a Sunday the week that ended yesterday belongs to tomorrow's row
const isSunday = (ymd) => new Date(ymd + "T00:00:00Z").getUTCDay() === 0;
const defaultWeek = (today) => mondayOf(isSunday(today) ? addDays(today, 1) : today);
const WEEK = ADD_UNTIL || (opt("week") ? mondayOf(opt("week")) : defaultWeek(kstToday()));
const slug = (s) => s.replace(/[^\p{L}\p{N}]+/gu, "_");
const summaryFile = (job) => path.join(SUM_DIR, `summary-${slug(job.name)}.json`);

// ---- 1. refresh each invitation tab ----
function collect(job) {
  const args = ["--no-deprecation", path.join(ROOT, "collector", "invitations.mjs"), "--region", job.region,
    "--product", job.product, "--sheet", job.sheet, "--gid", String(job.gid), "--sync", "--summary-out", summaryFile(job)];
  if (job.productId) args.push("--product-id", job.productId);
  if (job.keyword) args.push("--keyword", job.keyword);
  log(`▶ ${job.name}: 초대장 탭 갱신`);
  if (fs.existsSync(summaryFile(job))) fs.renameSync(summaryFile(job), summaryFile(job) + ".prev");
  const res = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit", timeout: 3 * 3600_000 });
  if (res.status !== 0 || !fs.existsSync(summaryFile(job))) throw new Error(`${job.name} 초대장 수집 실패 (종료 코드 ${res.status})`);
  return JSON.parse(fs.readFileSync(summaryFile(job), "utf8"));
}

// ---- 2. weekly tracking tab ----
const T = config.tracking || {};
/** The tab as rows of { row, cells: {A: text, B: …} }, read from the sheet's HTML view inside the signed-in page. */
async function readLayout(page) {
  const html = await page.evaluate(async ({ sheet, gid }) => {
    const r = await fetch(`/spreadsheets/d/${sheet}/htmlview/sheet?headers=true&gid=${gid}`);
    return r.ok ? r.text() : "";
  }, { sheet: T.sheet, gid: String(T.gid) });
  if (!html) throw new Error("주간 트래킹 탭을 읽지 못했습니다");
  const text = (h) => h.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  const trs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  const cellsOf = (tr) => {
    const out = [];
    for (const m of tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t[dh]>/g)) {
      const span = Number((m[2].match(/colspan="?(\d+)/) || [])[1] || 1);
      out.push(text(m[3]));
      for (let i = 1; i < span; i++) out.push("");
    }
    return out;
  };
  const head = cellsOf(trs[0]); // column letters; an unnamed cell is the freeze bar
  const rows = [];
  for (const tr of trs.slice(1)) {
    const c = cellsOf(tr);
    const row = Number(c[0]);
    if (!row) continue;
    const cells = {};
    head.forEach((letter, i) => { if (/^[A-Z]+$/.test(letter)) cells[letter] = c[i] ?? ""; });
    rows.push({ row, cells });
  }
  return rows;
}
const asDate = (s) => { const m = (s || "").match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/); return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null; };
const num = (s) => Number(String(s || "").replace(/[^\d.-]/g, "")) || 0;

/** The product's block: its title row (A starts with the job's trackingTitle) and the dated week rows under it. */
function findBlock(layout, title) {
  const norm = (s) => s.replace(/\s+/g, "").toUpperCase();
  const i = layout.findIndex((x) => norm(x.cells.A || "").startsWith(norm(title)));
  if (i < 0) throw new Error(`주간 트래킹 탭에서 '${title}' 블록을 찾지 못했습니다`);
  const weeks = [];
  for (let k = i + 1; k < layout.length; k++) {
    const a = layout[k].cells.A || "";
    if (a.startsWith("[")) break; // next product's title
    const d = asDate(a);
    if (d) weeks.push({ row: layout[k].row, date: d, cells: layout[k].cells });
  }
  if (!weeks.length) throw new Error(`'${title}' 블록에 날짜 행이 없습니다`);
  return { titleRow: layout[i].row, weeks };
}

async function goCell(page, ref) {
  await page.locator("#t-name-box").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(ref);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
}
async function pasteHere(page, tsv) {
  // a paste event instead of the Windows clipboard (other apps can lock it)
  await page.evaluate((t) => {
    let el = document.activeElement;
    if (el && el.tagName === "IFRAME") el = el.contentDocument.activeElement || el.contentDocument.body;
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, tsv);
  await page.waitForTimeout(1500);
}
const formulaBar = (page) => page.evaluate(() => document.querySelector("#t-formula-bar-input")?.innerText.replace(/ /g, " ").trim() || "");

/** Moves a formula one row down: references to `row` become row+1 and to row-1 become `row` ($-locked rows stay). */
const shiftFormula = (f, row) => f.replace(/(\$?[A-Z]{1,3})(\d+)(?![\d(])/g, (m, col, n, off, all) => {
  if (all[off - 1] === "$" || col.endsWith("$")) return m;
  const v = Number(n);
  return v === row ? `${col}${row + 1}` : v === row - 1 ? `${col}${row}` : m;
});

/** Adds one week row right below `last` (Insert ▸ Row below), with the date and last's formulas moved down. */
async function addWeekRow(page, last, letters) {
  await goCell(page, `A${last.row}`);
  await page.locator("#docs-insert-menu").click();
  await page.waitForTimeout(600);
  // menu items by their visible text: 행 ► (Rows ►) → 아래에 행 1개 삽입 (Insert 1 row below)
  const pick = async (re, action) => {
    const items = page.locator(".goog-menuitem:visible");
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      if (re.test((await items.nth(i).innerText()).replace(/\s+/g, " ").trim())) { await items.nth(i)[action](); return; }
    }
    throw new Error(`메뉴 항목을 찾지 못했습니다: ${re}`);
  };
  await pick(/^(행|Rows) ?►?$/, "hover");
  await page.waitForTimeout(800);
  await pick(/^(아래에 행 1개 삽입|Insert 1 row below)$/, "click");
  await page.waitForTimeout(1500);
  const newRow = last.row + 1;
  const cells = [];
  for (const L of letters) {
    if (L === "A") { cells.push(addDays(last.date, 7)); continue; }
    await goCell(page, `${L}${last.row}`);
    const f = await formulaBar(page);
    cells.push(f.startsWith("=") ? shiftFormula(f, last.row) : "");
  }
  await goCell(page, `A${newRow}`);
  await pasteHere(page, cells.join("\t"));
  return { row: newRow, date: addDays(last.date, 7) };
}

// The Google Chrome window sometimes closes by itself a few seconds after it opens. Writing a row again is harmless
// (same cells, same numbers; a week row already added is found), so start over.
const closed = (e) => /has been closed|context disposed|Target closed/i.test(e.message);
async function writeTracking(results) {
  for (let i = 1; ; i++) {
    try { return await writeTrackingOnce(results); }
    catch (e) {
      if (!closed(e) || i >= 6) throw e;
      log(`  브라우저가 닫혀 다시 시도합니다 (${i}/5)`);
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
}
async function writeTrackingOnce(results) {
  if (!T.sheet || !T.gid) throw new Error("invitation-jobs.json 의 tracking.sheet / tracking.gid 가 없습니다");
  if (!fs.existsSync(GOOGLE_PROFILE)) throw new Error("구글 시트 로그인 정보가 없습니다. 로그인_구글시트.cmd 를 먼저 실행하세요.");
  const context = await chromium.launchPersistentContext(GOOGLE_PROFILE, {
    headless: false, channel: "chrome", viewport: { width: 1440, height: 900 }, locale: "ko-KR",
    ignoreDefaultArgs: ["--enable-automation"],
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`https://docs.google.com/spreadsheets/d/${T.sheet}/edit?gid=${T.gid}#gid=${T.gid}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    if (!page.url().startsWith("https://docs.google.com/spreadsheets")) throw new Error("구글 로그인이 필요합니다. 로그인_구글시트.cmd 를 실행하세요.");
    await page.locator("#t-name-box").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(3000);
    const tabName = await page.evaluate(() => document.querySelector(".docs-sheet-active-tab .docs-sheet-tab-name")?.textContent);
    log(`주간 트래킹: '${tabName}' 탭, ${WEEK} 주`);
    const done = [];
    for (const { job, sales } of results.filter((x) => x.job.trackingTitle)) { // jobs without a block: invitation tab only
      let layout = await readLayout(page);
      let block = findBlock(layout, job.trackingTitle);
      let target = block.weeks.find((w) => w.date === WEEK);
      if (!target) {
        const last = block.weeks[block.weeks.length - 1];
        if (WEEK < last.date) throw new Error(`'${job.trackingTitle}' 블록에 ${WEEK} 행이 없습니다 (날짜 사이가 비어 있음)`);
        const letters = Object.keys(layout[0].cells).filter((L) => L <= "N" && L.length === 1); // A … N: the week table
        let cur = last;
        while (cur.date < WEEK) {
          cur = await addWeekRow(page, cur, letters);
          log(`  '${job.trackingTitle}' 블록에 ${cur.date} 행 추가 (${cur.row}행)`);
        }
        await page.waitForTimeout(2000);
        layout = await readLayout(page);
        block = findBlock(layout, job.trackingTitle);
        target = block.weeks.find((w) => w.date === WEEK);
        if (!target) throw new Error(`'${job.trackingTitle}' 블록에 ${WEEK} 행을 만들지 못했습니다`);
      }
      if (ADD_UNTIL) { log(`  '${job.trackingTitle}' 블록: ${WEEK} 행 ${target.row}행`); continue; }
      let sum;
      try { sum = await inviteTotals(context, job.sheet, job.gid, weekRange(WEEK).to); }
      catch (e) { if (closed(e)) throw e; log(`✘ ${job.trackingTitle} 초대·수락: ${e.message}`); failed.push(job.name); continue; }
      log(`  ${job.name}: ${weekRange(WEEK).to}까지 ${sum.invited}/${sum.accepted}` + (sum.later ? ` (그 뒤 요청 ${sum.later}행은 다음 주 줄)` : "") + (sum.noDate ? ` · 요청일 없는 ${sum.noDate}행 제외` : ""));
      await goCell(page, `B${target.row}`);
      await pasteHere(page, `${sum.invited}\t${sum.accepted}`);
      let ws = null;
      if (job.weeklySales && sales) {
        try {
          // the block's header row must have 콘텐츠 게시 수 in H and 주간 매출 in J
          const head = layout.find((x) => x.row > block.titleRow && x.row < target.row && /총\s*초대/.test(x.cells.B || ""));
          if (!head || !/게시/.test(head.cells.G || "") || !/매출/.test(head.cells.I || "")) throw new Error("머리글에 G 콘텐츠 게시 수 · I 주간 매출이 없습니다");
          const { from, to } = weekRange(WEEK);
          const posts = job.weeklySales.contentTab ? await contentPosts(context, job.weeklySales.contentTab, from, to) : null;
          if (posts != null) { await goCell(page, `G${target.row}`); await pasteHere(page, String(posts)); }
          await goCell(page, `I${target.row}`);
          await pasteHere(page, String(sales.gmv));
          ws = { posts, gmv: sales.gmv };
        } catch (e) { if (closed(e)) throw e; log(`✘ ${job.trackingTitle} 게시 수·매출: ${e.message}`); salesFailed.push(job.name); }
      }
      done.push({ job, sum, row: target.row, ws });
    }
    // read back
    let bad = [];
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(3000);
      const layout = await readLayout(page);
      bad = done.filter(({ job, sum, ws }) => {
        const w = findBlock(layout, job.trackingTitle).weeks.find((x) => x.date === WEEK);
        return !w || num(w.cells.B) !== sum.invited || num(w.cells.C) !== sum.accepted ||
          (ws && ((ws.posts != null && num(w.cells.G) !== ws.posts) || Math.abs(num(w.cells.I) - ws.gmv) > 1));
      });
      if (!bad.length) break;
    }
    if (bad.length) throw new Error(`주간 트래킹 확인 실패: ${bad.map((x) => x.job.name).join(", ")}`);
    for (const { job, sum, row, ws } of done) log(`✔ ${job.trackingTitle} ${WEEK} (${row}행): 총 초대 ${sum.invited.toLocaleString()} · 수락 ${sum.accepted.toLocaleString()}` +
      (ws ? `${ws.posts != null ? ` · 게시 ${ws.posts}` : ""} · 주간 매출 ${ws.gmv.toLocaleString()}` : ""));
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- run ----
const results = [];
const failed = [];
if (ADD_UNTIL) {
  try { await writeTracking(jobs.map((job) => ({ job, sum: null }))); } catch (e) { log(`✘ 주간 트래킹: ${e.message}`); process.exit(1); }
  process.exit(0);
}
for (const job of jobs) {
  try {
    const sum = flag("no-collect") ? JSON.parse(fs.readFileSync(summaryFile(job), "utf8")) : collect(job);
    log(`${job.name}: 초대장 ${sum.invitations}개 · 총 초대 ${sum.invited} · 수락 ${sum.accepted}${sum.mismatched?.length ? ` · 확인 필요 ${sum.mismatched.length}개` : ""}`);
    results.push({ job, sum });
  } catch (e) {
    log(`✘ ${e.message}`);
    failed.push(job.name);
  }
}
// weekly GMV of the jobs with "weeklySales", one shop visit per country
const salesFailed = [];
if (!flag("no-tracking") && !flag("no-sales")) {
  const { from, to } = weekRange(WEEK);
  const byRegion = {};
  for (const x of results) if (x.job.weeklySales?.pid && x.job.trackingTitle) (byRegion[x.job.region] ??= []).push(x);
  for (const [key, list] of Object.entries(byRegion)) {
    try {
      const { gmv } = await shopGmv(key, [...new Set(list.map((x) => x.job.weeklySales.pid))], from, to);
      for (const x of list) x.sales = { gmv: gmv[x.job.weeklySales.pid] };
      log(`${key} 주간 매출 (${from}~${to}): ${list.map((x) => `${x.job.name} ${x.sales.gmv.toLocaleString()}`).join(" · ")}`);
    } catch (e) { log(`✘ ${key} 주간 매출: ${e.message}`); salesFailed.push(...list.map((x) => x.job.name)); }
  }
}
if (!flag("no-tracking") && results.length) {
  try { await writeTracking(results); } catch (e) { log(`✘ 주간 트래킹: ${e.message}`); failed.push("주간 트래킹"); }
}
if (salesFailed.length) failed.push(`게시 수·매출(${[...new Set(salesFailed)].join(", ")})`);
if (failed.length) { log(`실패: ${failed.join(", ")}`); process.exit(1); }
log("✔ 주간 초대장 작업 완료");
