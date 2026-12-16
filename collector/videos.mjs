// Affiliate Center "All videos" (video analysis) → Google Sheet (주간 콘텐츠 모음 시트).
//
//   node collector/videos.mjs --product 1729718097057910811 --sheet <spreadsheetId> --gid <gid>
//   options: --region US (default)   --min-views 2000   --min-sold 5
//            --replace (overwrite rows this script wrote before)   --append   --no-push (files only)
//
// 1. Opens the country's signed-in Chrome profile (로그인_미국.cmd) without a window, on All videos.
//    Post date = the page's own data period ("Last 7 days", e.g. 12/02–12/08, GMT-8 for US),
//    product = the given product ID, sorted by Creator video-attributed GMV (high → low).
// 2. Keeps videos with views ≥ --min-views and items sold ≥ --min-sold. One row per video:
//    제품 PID | 날짜(post date) | VIEW | GMV | iteam sold | URL | 특이사항(blank)
//    Saved to data\videos\<product>-<time>.json / .tsv.
// 3. Pastes at A2 of the sheet tab with the Google sign-in profile (로그인_구글시트.cmd), then reads
//    the tab back and checks every cell. The tab must be empty below the header, unless --append
//    (write below) or --replace (only when every existing row is a TikTok video row).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, REGIONS, PROFILE_ROOT, openProfile, signedIn, profileInUse } from "./regions.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

// ---- arguments ----
const argv = process.argv.slice(2);
const opt = (name, def = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
const KEY = (opt("region", "US") || "US").toUpperCase();
const PID = String(opt("product") || "").replace(/\D/g, "");
const SHEET = opt("sheet");
const GID = opt("gid");
const MIN_VIEWS = Number(opt("min-views", "2000"));
const MIN_SOLD = Number(opt("min-sold", "5"));
const PUSH = !flag("no-push");
const APPEND = flag("append");
const REPLACE = flag("replace");
const HEADER = ["제품 PID", "날짜", "VIEW", "GMV", "iteam sold", "URL", "특이사항"];
const OLD_A1 = "제품이미지"; // earlier template: A1 is renamed to 제품 PID when the script writes
const W = HEADER.length;
const r = REGIONS[KEY];
if (!r || !/^\d{15,22}$/.test(PID) || (PUSH && (!SHEET || !GID)) || (APPEND && REPLACE)) {
  console.error("사용법: node collector/videos.mjs --product <제품ID> --sheet <시트ID> --gid <탭gid> [--min-views 2000] [--min-sold 5] [--replace | --append] [--no-push] [--region US]");
  process.exit(2);
}
const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome"); // same path as collector/login-google.mjs
const OUT_DIR = path.join(ROOT, "data", "videos");
fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/[: ]/g, "").replace(/-/g, "");
// Playwright request errors end with a "Call log:" that lists the request's headers, sign-in cookies included: never print it
const noCallLog = (s) => String(s).replace(/\s*Call log:[\s\S]*$/, "");
const log = (line) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${noCallLog(line)}`);

// ---- 1. TikTok: All videos ----
const videosUrl = `${r.origin}/insights/video-analysis?shop_region=${r.shopRegion}&shop_id=${r.sellerId}`;
const API_RE = /\/api\/v1\/oec\/affiliate\/compass\/transaction\/detail_list\/get/;

// one page of the video list (same request the page itself sends), run inside the page
const FETCH_PAGE = async ({ api, pid, start, end, tz, page }) => {
  const body = { params: { detail_list_type: 3, video_list_params_v2: [{
    time_descriptor: { granularity_type: 1, timezone_offset: tz, start_time: start, end_time: end, time_option_type: 3 },
    metric_types: [1, 2, 5, 14, 15, 16, 7, 8, 9, 18, 19, 17, 3, 21, 22, 20, 11, 12, 13],
    page_param: { page_no: page, page_size: 50 },
    sorter: { sort_type: 1, order_type: 1 }, // Creator video-attributed GMV, high → low
    filter: { video_post_date: { start_time: start, end_time: end, timezone_offset: tz }, product_id: pid } }] },
    module_type: 501, locale: "en" };
  const res = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "include" });
  const j = await res.json();
  if (j.code !== 0) return { error: j.message || `code ${j.code}` };
  const s = j.data?.video_list_segments_v2?.[0] || {};
  return {
    total: Number(s.total || 0),
    rows: (s.video_performances || []).map((v) => ({
      id: v.video_info.item_id, create: Number(v.video_info.create_time), handle: v.creator_base?.handle_name || "",
      views: Number(v.video_metrics?.video_views_cnt?.value || 0), gmv: Number(v.video_metrics?.video_gmv?.amount || 0),
      sold: Number(v.video_metrics?.video_items_sold_cnt?.value || 0), pids: v.product_ids || [],
    })),
  };
};

async function collectVideos() {
  if (profileInUse(r)) throw new Error(`${r.label} Chrome 프로필이 다른 작업에서 열려 있습니다. 잠시 뒤 다시 실행하세요.`);
  if (!fs.existsSync(r.profile)) throw new Error(`${r.label} 로그인 정보가 없습니다. 로그인_${r.label}.cmd 를 먼저 실행하세요.`);
  const context = await openProfile(r);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    let seen = null; // the page's own first video-list request (later ones, including ours, are ignored)
    page.on("request", (q) => { if (!seen && API_RE.test(q.url())) seen = q.url(); });
    await page.goto(videosUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(5000);
    if (!(await signedIn(page, r))) throw new Error(`${r.label} 로그인이 필요합니다. 로그인_${r.label}.cmd 를 실행해 다시 로그인하세요.`);
    // the page's data period, e.g. "12/02/2026 - 12/08/2026" (Last 7 days) and its time zone (GMT-8:00)
    await page.waitForFunction(() => /\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}/.test(document.body.innerText), null, { timeout: 60_000 });
    for (let i = 0; i < 40 && !seen; i++) await page.waitForTimeout(500);
    if (!seen) throw new Error("All videos 목록 요청을 찾지 못했습니다 (화면이 바뀌었을 수 있음).");
    // The page's signature parameters only fit its own request body: drop them, and the page's fetch signs ours again.
    const u = new URL(seen);
    for (const k of ["msToken", "X-Bogus", "X-Gnarly", "_signature"]) u.searchParams.delete(k);
    const api = u.pathname + u.search;
    const { range, gmt } = await page.evaluate(() => ({
      range: document.body.innerText.match(/(\d\d\/\d\d\/\d{4}) - (\d\d\/\d\d\/\d{4})/).slice(1),
      gmt: (document.body.innerText.match(/GMT([+-]\d+):(\d\d)/) || []).slice(1),
    }));
    const tz = gmt.length ? (Number(gmt[0]) * 3600 + Math.sign(Number(gmt[0]) || 1) * Number(gmt[1]) * 60) : r.tz;
    const dayStart = (mdY) => { const [m, d, y] = mdY.split("/").map(Number); return Date.UTC(y, m - 1, d) / 1000 - tz; };
    const start = dayStart(range[0]);
    const end = dayStart(range[1]) + 86400;
    log(`게시일 ${range[0]} ~ ${range[1]} (GMT${tz / 3600 >= 0 ? "+" : ""}${tz / 3600}) · 제품 ${PID}`);
    const all = [];
    let total = 0;
    for (let p = 1; p <= 100; p++) {
      const seg = await page.evaluate(FETCH_PAGE, { api, pid: PID, start, end, tz, page: p });
      if (seg.error) throw new Error(`영상 목록 읽기 실패 (${p}쪽): ${seg.error}`);
      total = seg.total;
      all.push(...seg.rows);
      if (all.length >= total || !seg.rows.length) break;
      await page.waitForTimeout(500);
    }
    if (all.length !== total) log(`주의: ${total}개 중 ${all.length}개만 읽음`);
    return { range, tz, total, all };
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- 2. rows ----
function buildRows({ all, tz }) {
  const day = (ms) => new Date(ms + tz * 1000).toISOString().slice(0, 10); // post date in the page's time zone
  return all.filter((v) => v.views >= MIN_VIEWS && v.sold >= MIN_SOLD)
    .sort((a, b) => b.gmv - a.gmv || b.views - a.views)
    .map((v) => [PID, day(v.create), String(v.views), v.gmv.toFixed(2), String(v.sold), `https://www.tiktok.com/@${v.handle}/video/${v.id}`, ""]);
}

// ---- 3. Google Sheet ----
const exportUrl = `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=tsv&gid=${GID}`;
// read through the browser profile's cookies outside the page (the export redirects to another
// Google domain, which a fetch inside the page may not follow)
const readTab2D = async (page) => {
  const res = await page.context().request.get(exportUrl, { timeout: 60_000 });
  if (!res.ok()) throw new Error(`시트를 읽지 못했습니다 (HTTP ${res.status()})`);
  // only columns A–G: the period summary on the right (I–Q, content-periods.mjs) is not part of the video list
  return (await res.text()).split(/\r?\n/).map((l) => l.split("\t").slice(0, W));
};
const nonEmpty = (rows) => rows.filter((c) => c.some((v) => v.trim()));
const num = (s) => Number(String(s ?? "").replace(/[$,]/g, ""));
const sameCell = (c, a, b) => ([2, 3, 4].includes(c) ? num(a) === num(b) : (a || "") === (b || ""));

async function goCell(page, ref) {
  await page.locator("#t-name-box").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(ref);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
}

async function pushToSheet(rows) {
  if (!fs.existsSync(GOOGLE_PROFILE)) throw new Error("구글 시트 로그인 정보가 없습니다. 로그인_구글시트.cmd 를 먼저 실행하세요.");
  const context = await chromium.launchPersistentContext(GOOGLE_PROFILE, {
    headless: false, channel: "chrome", viewport: { width: 1440, height: 900 }, locale: "ko-KR",
    ignoreDefaultArgs: ["--enable-automation"], permissions: ["clipboard-read", "clipboard-write"],
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`https://docs.google.com/spreadsheets/d/${SHEET}/edit?gid=${GID}#gid=${GID}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    if (!page.url().startsWith("https://docs.google.com/spreadsheets")) throw new Error("구글 로그인이 필요합니다. 로그인_구글시트.cmd 를 실행하세요.");
    await page.locator("#t-name-box").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(3000);
    const tabName = await page.evaluate(() => document.querySelector(".docs-sheet-active-tab .docs-sheet-tab-name")?.textContent);
    const before = nonEmpty(await readTab2D(page));
    const head = before[0] || [];
    if (![HEADER[0], OLD_A1].includes(head[0]) || head.slice(1, W).join("|") !== HEADER.slice(1).join("|")) {
      throw new Error(`'${tabName}' 탭 머리글이 양식과 다릅니다: ${head.join(", ")}`);
    }
    if (head[0] === OLD_A1) {
      log(`'${tabName}' 탭 A1 머리글을 '${OLD_A1}' → '${HEADER[0]}'(으)로 바꿈`);
      await goCell(page, "A1");
      await page.keyboard.type(HEADER[0]);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1000);
    }
    const existing = before.length - 1;
    let startRow = 2;
    if (existing && APPEND) startRow = before.length + 1;
    else if (existing && REPLACE) {
      // only rows this script writes (a TikTok video link in the URL column) may be overwritten
      if (before.slice(1).some((c) => !/^https:\/\/www\.tiktok\.com\/@[^/]*\/video\/\d+$/.test(c[5] || ""))) {
        throw new Error(`'${tabName}' 탭에 영상 줄이 아닌 내용이 있어 덮어쓰지 않았습니다. 시트를 확인하세요.`);
      }
      log(`'${tabName}' 탭의 기존 ${existing}행을 지우고 다시 씀`);
      await goCell(page, `A2:${String.fromCharCode(64 + W)}${before.length}`);
      await page.keyboard.press("Delete");
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(1500); if (nonEmpty(await readTab2D(page)).length === 1) break; }
    } else if (existing) {
      throw new Error(`'${tabName}' 탭에 이미 ${existing}행이 있습니다. 다시 쓰려면 --replace, 아래에 이어 쓰려면 --append 를 붙이세요.`);
    }
    const keep = startRow === 2 ? 1 : before.length;
    if (!rows.length) { log(`조건에 맞는 영상이 없어 '${tabName}' 탭에 쓴 줄이 없습니다.`); return { tabName, startRow, rows: 0 }; }
    log(`'${tabName}' 탭 A${startRow}부터 ${rows.length}행 붙여넣기`);
    await goCell(page, `A${startRow}`);
    // PID (19 digits) is pasted as text ('…) so the sheet doesn't round it to 1.72972E+18
    await page.evaluate((t) => navigator.clipboard.writeText(t), rows.map((x) => ["'" + x[0], ...x.slice(1)].join("\t")).join("\n"));
    await page.keyboard.press("Control+V");
    let after = [];
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(3000);
      after = nonEmpty(await readTab2D(page));
      if (after.length >= keep + rows.length) break;
    }
    const got = after.slice(keep);
    let diffs = 0;
    rows.forEach((w, i) => { for (let c = 0; c < W; c++) if (!sameCell(c, w[c], got[i]?.[c])) diffs++; });
    if (got.length !== rows.length || diffs) throw new Error(`시트 확인 실패: ${got.length}/${rows.length}행, 다른 칸 ${diffs}개 — 시트를 확인하세요`);
    log(`시트 확인 완료: ${rows.length}행 모두 일치`);
    return { tabName, startRow, rows: rows.length };
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- run ----
try {
  const data = await collectVideos();
  const rows = buildRows(data);
  const base = path.join(OUT_DIR, `${PID}-${stamp}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(data, null, 1));
  fs.writeFileSync(`${base}.tsv`, [HEADER, ...rows].map((x) => x.join("\t")).join("\n"));
  log(`영상 ${data.total}개 중 VIEW ${MIN_VIEWS}↑ · iteam sold ${MIN_SOLD}↑ → ${rows.length}행 → ${base}.tsv`);
  if (PUSH) {
    const res = await pushToSheet(rows);
    if (res.rows) log(`✔ 완료: '${res.tabName}' 탭 A${res.startRow}:G${res.startRow + res.rows - 1}`);
  }
} catch (err) {
  log(`✘ ${err.message}`);
  process.exit(1);
}
