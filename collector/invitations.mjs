// Target-collaboration invitations → Google Sheet (초대장 시트).
//
//   node collector/invitations.mjs --keyword 3DCC --product "다크아 3종" --sheet <spreadsheetId> --gid <gid>
//   options: --region US (default)   --no-push (save files only)   --append (write below existing rows)
//            --replace (clear the tab's old rows first — only when every old row is a <keyword> invitation)
//            --status ongoing,expiring,completed (default: all three)
//            --product-id <ID> (only invitations whose one and only product is this ID — invitations that also
//                               include other products are left out; with --keyword, only names containing it)
//            --from data\invitations\<file>.json (write an earlier run's results; TikTok is not read)
//
// 1. Opens the country's signed-in Chrome profile (로그인_미국.cmd) without a window, searches the
//    invitation list for the keyword in each status and reads every matching invitation's
//    Valid until · Invited creators · Creators who added products through TikTok's own API
//    (the detail page shows at most 100 creators, the API returns all of them).
// 2. One row per invited creator, sorted by request date (the 4-digit MMDD in the name), then by
//    invitation name group (owner + words), then by the trailing number. 수락여부 = Y when the creator
//    added the product. Saved to data\invitations\<keyword>-<time>.json / .tsv.
// 3. Pastes the rows at A2 of the sheet tab (gid) using the Google sign-in profile
//    (로그인_구글시트.cmd), then reads the tab back and checks every cell.
//    The tab must be empty below its header unless --append is given.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, REGIONS, PROFILE_ROOT, openProfile, signedIn, profileInUse } from "./regions.mjs";
import { matchCreators, withNote, NO_NAME, GONE, NOT_LISTED } from "./invite-match.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

// ---- arguments ----
const argv = process.argv.slice(2);
const opt = (name, def = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
const KEY = (opt("region", "US") || "US").toUpperCase();
const KEYWORD = opt("keyword");
// --product-id: list the invitations whose only product is this one (TikTok's product search, then
// invitations that also include other products are dropped); with --keyword, only names containing it
const PRODUCT_ID = opt("product-id");
const SUMMARY_OUT = opt("summary-out");
const FROM = opt("from"); // a data\invitations\*.json from an earlier run: write it to the sheet without reading TikTok again // JSON file for the weekly run: invitations, invited, accepted
// 제품 구분 (E열 드롭다운 값). 없으면 검색어로 정함: 1DCC → 다크아 1종, 3DCC → 다크아 3종
const PRODUCT = opt("product") || (/^(\d)DCC$/i.test(KEYWORD || "") ? `다크아 ${KEYWORD[0]}종` : "");
const SHEET = opt("sheet");
const GID = opt("gid");
const PUSH = !flag("no-push");
const APPEND = flag("append");
const REPLACE = flag("replace");
// --sync: keep the tab and change only what differs (rows matched by collector/invite-match.mjs). The team types each new
// invitation's row themselves, so the sync never adds or deletes rows and never touches A~E: it fixes 크리에이터명 (F) for a
// new nickname and 수락여부 (I), marks 특이사항 (J) for a creator or invitation gone from TikTok, and lists TikTok invitations not in the sheet yet.
// A creator who changed the nickname or whose account is gone keeps its row: the name is changed there / 특이사항 gets a note at its end.
// The team's own columns (G GMV, H 등급, K~, and the team's text in J 특이사항) are never touched.
const SYNC = flag("sync");
// invitation_group_status values of the list API
const STATUS_CODES = { ongoing: 1, expiring: 2, completed: 4 };
const STATUSES = (opt("status") || "ongoing,expiring,completed").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
// the shop's own time zone: "Valid until" is the end time's date there
const SHOP_TZ = { US: "America/Los_Angeles", UK: "Europe/London", DE: "Europe/Berlin" };
const HEADER = ["담당자", "요청일", "마감일", "캠페인 명", "제품 구분", "크리에이터명", "GMV", "등급", "수락여부", "특이사항"];
const r = REGIONS[KEY];
if (!r || (!KEYWORD && !PRODUCT_ID) || (PUSH && (!SHEET || !GID)) || STATUSES.some((x) => !STATUS_CODES[x])) {
  console.error('사용법: node collector/invitations.mjs --keyword 3DCC --product "다크아 3종" --sheet <시트ID> --gid <탭gid> [--region US] [--product-id <ID>] [--no-push] [--append | --replace | --sync] [--status ongoing,expiring,completed]');
  process.exit(2);
}
const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome"); // same path as collector/login-google.mjs
const OUT_DIR = path.join(ROOT, "data", "invitations");
fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/[: ]/g, "").replace(/-/g, "");
// Playwright request errors end with a "Call log:" that lists the request's headers, sign-in cookies included: never print it
const noCallLog = (s) => String(s).replace(/\s*Call log:[\s\S]*$/, "");
const log = (line) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${noCallLog(line)}`);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---- 1. TikTok: list + creators ----
const listUrl = `${r.origin}/affiliate/collaboration/target-invitation?shop_region=${r.shopRegion}&shop_id=${r.sellerId}&tab=1`;
// Short API addresses: the page's own requests carry device/fingerprint params that can make calls hang
const API = `${r.origin}/api/v1/oec/affiliate/seller/invitation_group`;
const Q = `?user_language=en-GB&aid=4331&app_name=i18n_ecom_alliance&device_platform=web&shop_region=${r.shopRegion}`;
const LABEL = KEYWORD || PRODUCT_ID;

/** One list page, fetched inside the page (TikTok signs POST requests there). */
const LIST_PAGE = async ({ url, body }) => {
  const j = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "include" })).json();
  const d = j.data || {};
  return { code: j.code, total: d.total || 0, searchId: d.search_id, hasMore: !!d.has_more,
    out: (d.invitation_list || []).map((x) => ({ name: x.name, id: String(x.id), invited: x.creator_cnt, accepted: x.creator_added_cnt,
      end: String(x.end_time || ""), products: (x.product_list || []).map((p) => String(p.product_id)) })) };
};

/** page.evaluate with a deadline: a frozen TikTok page never answers, so reload it and try again. */
async function inPage(page, fn, arg, label) {
  for (let attempt = 1; ; attempt++) {
    let timer;
    try {
      return await Promise.race([page.evaluate(fn, arg), new Promise((_, no) => { timer = setTimeout(() => no(new Error("페이지 응답 없음 (60초)")), 60_000); })]);
    } catch (e) {
      if (attempt >= 4) throw e;
      log(`  ${label} 다시 시도 ${attempt}/3: ${e.message.split("\n")[0]}`);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => {});
      await page.waitForTimeout(8000);
    } finally { clearTimeout(timer); }
  }
}

/**
 * All creators of one invitation (type 1 = invited, 2 = added the product), read directly with the
 * profile's sign-in, outside the page. The detail page's table stops at 100 creators; this does not.
 * TikTok answers 98001xxx when requests come too fast: wait longer each time (10 s … 3 min).
 */
async function readCreators(context, id, type) {
  const names = [], list = []; // list: every creator in TikTok's order, with the number that stays the same when the name changes
  let total = 0, blank = 0;
  for (let p = 1; p <= 200; p++) {
    let j;
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await context.request.get(`${API}/detail/creators${Q}&invitation_group_id=${id}&creator_coop_type=${type}&page_num=${p}&page_size=50`, { timeout: 30_000 });
        j = await res.json();
        if (j.code === 0) break;
        throw new Error(`크리에이터 목록 API 오류 (code ${j.code})`);
      } catch (e) {
        if (attempt >= 6) throw e;
        const wait = [10, 30, 60, 120, 180][attempt - 1];
        log(`  ${id} 다시 읽기 ${attempt}/5: ${e.message.split("\n")[0]} — ${wait}초 뒤`);
        await sleep(wait * 1000);
      }
    }
    total = j.data?.total || 0;
    const cs = j.data?.creators || [];
    for (const c of cs) {
      const n = c.base_info?.user_name;
      if (n) names.push(n); else blank++;
      list.push({ id: String(c.base_info?.creator_oec_id || c.base_info?.creator_id || ""), name: n || "" });
    }
    if (!cs.length || p * 50 >= total) break;
    await sleep(300);
  }
  return { names: [...new Set(names)], blank, expected: total, dup: names.length - new Set(names).size, list };
}

/** "Valid until" = the end time's date in the shop's time zone (TikTok ends invitations at 23:59:59 there). */
function shopDate(ms) {
  const parts = (o) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TZ[KEY], ...o }).formatToParts(new Date(Number(ms))).map((x) => [x.type, x.value]));
  const d = parts({ year: "numeric", month: "2-digit", day: "2-digit" });
  const t = parts({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return { date: `${d.year}-${d.month}-${d.day}`, clock: `${t.hour}:${t.minute}:${t.second}` };
}

async function collectInvitations() {
  if (profileInUse(r)) throw new Error(`${r.label} Chrome 프로필이 다른 작업에서 열려 있습니다. 잠시 뒤 다시 실행하세요.`);
  if (!fs.existsSync(r.profile)) throw new Error(`${r.label} 로그인 정보가 없습니다. 로그인_${r.label}.cmd 를 먼저 실행하세요.`);
  const context = await openProfile(r);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(listUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(5000);
    if (!(await signedIn(page, r))) throw new Error(`${r.label} 로그인이 필요합니다. 로그인_${r.label}.cmd 를 실행해 다시 로그인하세요.`);
    // The list is read 50 at a time (the largest page size it accepts). Page 1's search_id is passed on to
    // keep the order fixed, and each status is read again (up to 4 passes) until its total is reached.
    const query_items = PRODUCT_ID ? [{ type: 1, key: PRODUCT_ID }] : [{ type: 4, key: KEYWORD }];
    const byId = new Map();
    for (const st of STATUSES) {
      const mine = new Map();
      let total = 0;
      for (let pass = 1; pass <= 4; pass++) {
        let searchId = null;
        for (let cur = 1; cur <= 60; cur++) {
          const body = { search_params: { query_items, filter_accept_status: 3, search_group_type: [1, 5, 3, 2, 9, 7, 10] }, invitation_group_status: STATUS_CODES[st], page_size: 50, cur_page: cur };
          if (searchId) body.search_id = searchId;
          const l = await inPage(page, LIST_PAGE, { url: `${API}/search${Q}`, body }, "초대장 목록");
          if (l.code !== 0) throw new Error(`초대장 목록 API 오류 (code ${l.code})`);
          total = l.total || total;
          searchId = searchId || l.searchId;
          l.out.forEach((x) => mine.set(x.id, { ...x, status: st }));
          if (!l.hasMore || !l.out.length) break;
          await page.waitForTimeout(400);
        }
        if (mine.size >= total) break;
      }
      log(`목록 (${st}): ${mine.size}/${total}개`);
      if (mine.size < total) throw new Error(`${st} 초대장 목록을 다 읽지 못했습니다 (${mine.size}/${total}). 다시 실행하세요.`);
      for (const [id, x] of mine) if (!byId.has(id)) byId.set(id, x);
    }
    // --product-id: only invitations whose ONLY product is this one (invitations bundling other products are left out)
    const onlyThis = (x) => x.products.length === 1 && x.products[0] === PRODUCT_ID;
    const found = [...byId.values()].filter((x) => (!KEYWORD || x.name.toUpperCase().includes(KEYWORD.toUpperCase())) && (!PRODUCT_ID || onlyThis(x)));
    if (PRODUCT_ID) {
      const multi = [...byId.values()].filter((x) => !onlyThis(x)).length;
      log(`제품 ${PRODUCT_ID} 초대장 ${byId.size}개 — 다른 제품이 함께 든 초대장 ${multi}개 제외` + (KEYWORD ? `, 이름에 '${KEYWORD}'가 들어간 것 ${found.length}개` : ` → ${found.length}개`));
    }
    else log(`'${LABEL}' 초대장 ${found.length}개`);
    const results = [];
    for (const item of found) {
      const invited = await readCreators(context, item.id, 1);
      const accepted = await readCreators(context, item.id, 2);
      const due = shopDate(item.end);
      if (due.clock !== "23:59:59") log(`  마감 시각이 ${due.clock} (${SHOP_TZ[KEY]}) — ${item.name} 마감일 확인 필요`);
      const ok = invited.names.length + invited.blank === invited.expected && accepted.names.length + accepted.blank === accepted.expected
        && !invited.dup && !accepted.dup && invited.expected === item.invited && accepted.expected === item.accepted;
      const name = item.name.trim(); // some names start with a space
      results.push({ name, id: item.id, status: item.status, validUntil: due.date, invited, accepted, ok });
      log(`${ok ? "OK " : "확인필요"} ${name} | 마감 ${due.date} | 초대 ${invited.names.length + invited.blank}/${invited.expected} | 수락 ${accepted.names.length + accepted.blank}/${accepted.expected}`);
      await sleep(500);
    }
    return results;
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- 2. rows ----
function buildRows(results) {
  const groups = [];
  for (const x of results) {
    const parts = x.name.split(/[_/]/).filter(Boolean); // "PJH_DCC_0919_" ends with "_"; some names use "/" (A/8SCGLB/0604/01)
    const owner = parts[0];
    const dateTok = parts.find((p) => /^\d{4}$/.test(p)) || "";
    // request date has no year: this year, or last year if MMDD is still ahead of today (e.g. 1203 seen in January)
    const now = new Date();
    const year = dateTok && dateTok > `${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}` ? now.getFullYear() - 1 : now.getFullYear();
    const req = dateTok ? `${year}-${dateTok.slice(0, 2)}-${dateTok.slice(2)}` : "";
    const due = x.validUntil || ""; // YYYY-MM-DD in the shop's time zone
    const last = parts[parts.length - 1];
    const suffix = /^\d{1,2}$/.test(last) && last !== dateTok ? Number(last) : 0;
    const words = parts.slice(1).filter((p) => p !== dateTok && !(suffix && p === last)).sort();
    const acc = new Set(x.accepted.names);
    // the creator's number and place in TikTok's order (results saved before 2026-12-17 have only the names)
    const list = x.invited.list || x.invited.names.map((name) => ({ id: "", name }));
    const at = new Map(), accIds = new Set((x.accepted.list || []).map((a) => a.id).filter(Boolean));
    list.forEach((c, i) => { if (c.name && !at.has(c.name)) at.set(c.name, i); });
    const noName = list.map((c, i) => ({ ...c, i })).filter((c) => !c.name);
    const recs = x.invited.names.map((u) => [owner, req, due, x.name, PRODUCT, u, "", "", acc.has(u) ? "Y" : "", ""]);
    recs.forEach((rec) => { const i = at.get(rec[5]); rec.id = list[i]?.id || ""; rec.pos = i ?? 0; });
    for (let i = 0; i < x.invited.blank; i++) {
      const c = noName[i], rec = [owner, req, due, x.name, PRODUCT, "", "", "", (c?.id ? accIds.has(c.id) : i < x.accepted.blank) ? "Y" : "", NO_NAME];
      rec.id = c?.id || ""; rec.pos = c?.i ?? list.length + i;
      recs.push(rec);
    }
    for (const a of acc) if (!x.invited.names.includes(a)) recs.push([owner, req, due, x.name, PRODUCT, a, "", "", "Y", "초대 목록에 없음"]);
    if (!x.ok) recs.forEach((rec) => { rec[9] = rec[9] || "인원 수 불일치 — 확인 필요"; });
    groups.push({ key: [req, [owner, ...words].join("_"), suffix, x.id], recs });
  }
  // same name and number (e.g. many "PJH_DCC_0919_") keep a fixed order by invitation id
  groups.sort((a, b) => a.key[0].localeCompare(b.key[0]) || a.key[1].localeCompare(b.key[1]) || a.key[2] - b.key[2] || a.key[3].localeCompare(b.key[3]));
  groups.forEach((g, n) => g.recs.forEach((rec) => { rec.seq = n * 1e5 + (rec.pos ?? 99999); }));
  return dedupe(groups.flatMap((g) => g.recs));
}

// The same name is sometimes sent twice (the first one ended the same day and was sent again), so one creator
// shows up in both. Keep one row per 캠페인 명 + 크리에이터명: the accepted one (Y), else the later 마감일.
// Rows without a creator name are kept as they are.
let DUP_REMOVED = { rows: 0, Y: 0 };
function dedupe(rows) {
  const best = new Map();
  rows.forEach((r, i) => {
    if (!r[5]) return;
    const k = `${r[3]}\t${r[5]}`;
    const j = best.get(k);
    if (j == null) { best.set(k, i); return; }
    const o = rows[j];
    if ((r[8] === "Y") > (o[8] === "Y") || ((r[8] === "Y") === (o[8] === "Y") && r[2] > o[2])) best.set(k, i);
  });
  const out = rows.filter((r, i) => !r[5] || best.get(`${r[3]}\t${r[5]}`) === i);
  const gone = rows.filter((r, i) => r[5] && best.get(`${r[3]}\t${r[5]}`) !== i);
  DUP_REMOVED = { rows: gone.length, Y: gone.filter((r) => r[8] === "Y").length };
  if (gone.length) log(`같은 캠페인 명·크리에이터 중복 ${gone.length}행 제외 (같은 이름으로 다시 보낸 초대장)`);
  return out;
}

// ---- 3. Google Sheet ----
const exportUrl = (fmt) => `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=${fmt}&gid=${GID}`;
async function readTab2D(page) {
  // through the profile's cookies outside the page: the export redirects to another Google domain
  let res;
  for (let i = 0; ; i++) {
    res = await page.context().request.get(exportUrl("tsv"), { timeout: 60_000 });
    // 429 = too many reads in a short time: wait and read again
    if (res.status() !== 429 || i >= 5) break;
    await page.waitForTimeout(15_000 * (i + 1));
  }
  if (!res.ok()) throw new Error(`시트를 읽지 못했습니다 (HTTP ${res.status()})`);
  return (await res.text()).split(/\r?\n/).map((l) => l.split("\t"));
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
    const before = (await readTab2D(page)).filter((c) => c.some((v) => v.replace(/[\s\u200b]/g, "")));
    if (before[0]?.slice(0, 6).join("|") !== HEADER.slice(0, 6).join("|")) throw new Error(`'${tabName}' 탭 머리글이 양식과 다릅니다: ${before[0]?.join(", ")}`);
    if (before.length > 1 && REPLACE) {
      // only clear rows this script wrote: every old row's 캠페인 명 (D) must contain the keyword,
      // or (product jobs without a keyword) be one of the invitations just read
      const mineNames = new Set(rows.map((x) => x[3].trim()));
      const isMine = (d) => (KEYWORD ? d.toUpperCase().includes(KEYWORD.toUpperCase()) : mineNames.has(d.trim()));
      const foreign = before.slice(1).filter((c) => !isMine(c[3] || ""));
      // --drop-other N|all: the person agreed to delete N (or all) rows of other invitations; they are saved to a backup file first
      const dropOther = opt("drop-other");
      if (foreign.length && dropOther && (dropOther === "all" || Number(dropOther) === foreign.length)) {
        const bak = path.join(OUT_DIR, `${KEY}-${LABEL}-removed-${stamp}.tsv`);
        fs.writeFileSync(bak, foreign.map((c) => c.join("\t")).join("\n") + "\n", "utf8");
        log(`'${LABEL}' 초대장이 아닌 행 ${foreign.length}개도 지웁니다 (백업 ${bak})`);
      } else if (foreign.length) throw new Error(`'${tabName}' 탭에 '${LABEL}' 초대장이 아닌 행 ${foreign.length}개가 있어 지우지 않았습니다 (예: ${foreign[0].slice(0, 4).join(" / ")})`);
      log(`'${tabName}' 탭의 기존 ${before.length - 1}행을 지우고 다시 씀`);
      await page.locator("#t-name-box").click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(`A2:J${before.length}`);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1500);
      await page.keyboard.press("Delete");
      for (let i = 0; i < 40; i++) {
        await page.waitForTimeout(3000);
        if ((await readTab2D(page)).filter((c) => c.some((v) => v.replace(/[\s\u200b]/g, ""))).length === 1) break;
        if (i === 39) throw new Error("기존 행이 지워지지 않았습니다 — 시트를 확인하세요");
      }
      before.length = 1;
    } else if (before.length > 1 && !APPEND) throw new Error(`'${tabName}' 탭에 이미 ${before.length - 1}행이 있습니다. 비운 뒤 다시 실행하거나 --replace / --append 를 붙이세요.`);
    const startRow = before.length + 1;
    log(`'${tabName}' 탭 A${startRow}부터 ${rows.length}행 붙여넣기`);
    await page.locator("#t-name-box").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(`A${startRow}`);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    // hand the rows to the sheet as a paste event: the Windows clipboard can be locked by other apps
    await page.evaluate((t) => {
      let el = document.activeElement;
      if (el && el.tagName === "IFRAME") el = el.contentDocument.activeElement || el.contentDocument.body;
      const dt = new DataTransfer();
      dt.setData("text/plain", t);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }, rows.map((x) => x.join("\t")).join("\n"));
    // wait until the tab reads back with all rows
    let after = [];
    for (let i = 0; i < 80; i++) { // large pastes (10k+ rows) take a while to save
      await page.waitForTimeout(3000);
      after = (await readTab2D(page)).filter((c) => c.some((v) => v.replace(/[\s\u200b]/g, "")));
      if (after.length >= before.length + rows.length) break;
    }
    const got = after.slice(before.length);
    let diffs = 0;
    rows.forEach((w, i) => { for (let c = 0; c < 10; c++) if ((w[c] || "") !== (got[i]?.[c] || "")) diffs++; });
    if (got.length !== rows.length || diffs) throw new Error(`시트 확인 실패: ${got.length}/${rows.length}행, 다른 칸 ${diffs}개 — 시트를 확인하세요`);
    log(`시트 확인 완료: ${rows.length}행 모두 일치`);
    return { tabName, startRow };
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- 3b. sync: change only what differs ----
// every name seen for a creator number: { number: [names, latest last] } (this PC's own file; without it the order of the list is used)
const IDS_FILE = path.join(OUT_DIR, `creators-${KEY}.json`);
const readIds = () => { try { return JSON.parse(fs.readFileSync(IDS_FILE, "utf8")); } catch { return {}; } };
function saveIds(ids, seen) {
  for (const [id, name] of seen) {
    if (!id || !name) continue;
    const l = (ids[id] || []).filter((n) => n !== name);
    ids[id] = [...l, name].slice(-10);
  }
  fs.writeFileSync(IDS_FILE + ".tmp", JSON.stringify(ids));
  fs.renameSync(IDS_FILE + ".tmp", IDS_FILE);
}
const filledRow = (c) => c.some((v) => (v || "").replace(/[\s​]/g, ""));
const runsOf = (items) => { // consecutive row numbers → [[item, item, …], …]
  const out = [];
  for (const x of [...items].sort((a, b) => a.row - b.row)) { const last = out.at(-1); if (last && last.at(-1).row === x.row - 1) last.push(x); else out.push([x]); }
  return out;
};
async function syncSheet(rows) {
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
    const goTo = async (ref) => {
      await page.locator("#t-name-box").click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(ref);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(600);
    };
    const cellText = async (ref) => { await goTo(ref); return ((await page.evaluate(() => document.querySelector("#t-formula-bar-input")?.innerText)) || "").replace(/[\s​]+$/g, "").trim(); };
    const paste = async (ref, lines) => {
      await goTo(ref);
      await page.evaluate((t) => {
        let el = document.activeElement;
        if (el && el.tagName === "IFRAME") el = el.contentDocument.activeElement || el.contentDocument.body;
        const dt = new DataTransfer();
        dt.setData("text/plain", t);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }, lines.join("\n"));
      await page.waitForTimeout(1200);
    };

    const raw = await readTab2D(page); // raw[i] is sheet row i + 1
    if (raw[0]?.slice(0, 6).join("|") !== HEADER.slice(0, 6).join("|")) throw new Error(`'${tabName}' 탭 머리글이 양식과 다릅니다: ${raw[0]?.join(", ")}`);
    let lastRow = 1;
    raw.forEach((c, i) => { if (i > 0 && filledRow(c)) lastRow = i + 1; });
    const mineNames = new Set(rows.map((x) => x[3].trim()));
    const isMine = (d) => (KEYWORD ? d.toUpperCase().includes(KEYWORD.toUpperCase()) : mineNames.has(d.trim()));
    const mineRows = [];
    for (let i = 1; i < lastRow; i++) if (filledRow(raw[i]) && isMine(raw[i][3] || "")) mineRows.push({ row: i + 1, c: raw[i] }); // other invitations and blank rows stay as they are
    const mine = mineRows.length, ids = readIds();
    const { plan, add, del, learned } = matchCreators(mineRows, rows, ids);
    const cell = (c, k) => (c[k] || "").trim();
    const fix = plan.filter((x) => [0, 1, 2, 3, 4, 5].some((k) => cell(x.c, k) !== (x.to[k] || "").trim()));
    const acc = plan.filter((x) => cell(x.c, 8) !== x.acc), notes = plan.filter((x) => cell(x.c, 9) !== x.note);
    const renamed = plan.filter((x) => x.kind === "renamed"), lost = notes.filter((x) => x.kind === "gone" || x.kind === "missing");
    log(`'${tabName}' 탭: 이 초대장 행 ${mine}개 중 닉네임 변경 ${renamed.length} · 계정 삭제/목록에 없음 표시 ${lost.length} · 수락여부 변경 ${acc.length} · 시트에 없는 초대 ${add.length} (팀 기입 대기, 추가하지 않음)`);
    for (const x of renamed) log(`  ${x.row}행 닉네임 변경: ${cell(x.c, 5) || "(이름 없음)"} → ${x.to[5]}`);
    for (const x of lost) log(`  ${x.row}행 ${cell(x.c, 5)}: ${x.kind === "gone" ? GONE : NOT_LISTED}`);
    // invitations on TikTok that nobody has typed into the sheet yet: the team adds those rows, the sync only says so
    const extra = Object.entries(add.reduce((o, w) => { const k = `${cell(w, 3) || "(캠페인 명 없음)"} · 요청일 ${cell(w, 1) || "?"}`; o[k] = (o[k] || 0) + 1; return o; }, {}));
    for (const [k, n] of extra.slice(0, 30)) log(`  시트에 없음: ${k} — ${n}명`);
    if (extra.length > 30) log(`  … 그 밖에 캠페인 ${extra.length - 30}개`);
    // a wrong guess must not wipe the tab: many deletions at once need a person to look first
    if (del.length > Math.max(50, Math.floor(mine * 0.2)) && !flag("allow-many-deletes"))
      throw new Error(`지울 행이 ${del.length}개로 너무 많아 멈췄습니다 (이 초대장 행 ${mine}개). 확인 후 --allow-many-deletes 로 다시 실행하세요.`);
    if (renamed.length + lost.length > Math.max(50, Math.floor(mine * 0.2)) && !flag("allow-many-changes"))
      throw new Error(`닉네임 변경·계정 삭제로 보이는 행이 ${renamed.length + lost.length}개로 너무 많아 멈췄습니다 (이 초대장 행 ${mine}개). 확인 후 --allow-many-changes 로 다시 실행하세요.`);

    // the export can lag behind the sheet: check in the page that each place holds what was read before changing it
    for (const run of [...runsOf(del), ...runsOf(fix), ...runsOf(acc), ...runsOf(notes)]) {
      for (const x of [run[0], run.at(-1)]) {
        const d = await cellText(`D${x.row}`);
        if (d !== (x.c[3] || "").trim()) throw new Error(`시트 ${x.row}행이 읽은 내용과 달라 멈췄습니다 (D: '${d}' / 예상 '${(x.c[3] || "").trim()}') — 잠시 뒤 다시 실행하세요`);
      }
    }
    // fix F (new nickname), I (수락여부) and our note in J in place. A~E are the team's and rows are never added or deleted
    for (const run of runsOf(fix)) await paste(`F${run[0].row}`, run.map((x) => x.to[5]));
    for (const run of runsOf(acc)) {
      // an empty paste changes nothing: clear blank 수락여부 with Delete, paste the Y's
      for (const part of run.reduce((o, x) => { const l = o.at(-1); if (l && !!l[0].acc === !!x.acc) l.push(x); else o.push([x]); return o; }, [])) {
        if (part[0].acc) await paste(`I${part[0].row}`, part.map((x) => x.acc));
        else { await goTo(`I${part[0].row}:I${part.at(-1).row}`); await page.keyboard.press("Delete"); await page.waitForTimeout(800); }
      }
    }
    // 특이사항 is the team's cell: look at what it really holds (the export flattens line breaks) and leave anything unusual alone
    for (const x of notes) {
      const now = await cellText(`J${x.row}`);
      if (now !== cell(x.c, 9) || now.startsWith("=")) { log(`  ${x.row}행 특이사항은 여러 줄이거나 수식이라 그대로 둠`); x.note = cell(x.c, 9); continue; }
      if (x.note) await paste(`J${x.row}`, [x.note]);
      else { await goTo(`J${x.row}`); await page.keyboard.press("Delete"); await page.waitForTimeout(800); }
    }
    if (del.length) throw new Error(`지울 행 ${del.length}개 — 동기화는 행을 지우지 않습니다`); // matchCreators never returns any

    // read back: this keyword's rows must now be exactly these (same creators, same 수락여부, same note of ours in 특이사항)
    const ours = (j) => String((j || "").trim() !== withNote(j, ""));
    const want = new Map(), keyOf = (d, f, i, j) => [d, f, i, ours(j)].map((v) => (v || "").trim()).join("\t");
    const goal = plan.map((x) => keyOf(x.to[3], x.to[5], x.acc, x.note));
    for (const k of goal) want.set(k, (want.get(k) || 0) + 1);
    let bad = -1, count = 0;
    for (let i = 0; i < 30 && bad !== 0; i++) {
      await page.waitForTimeout(i ? 6000 : 3000);
      const got = new Map(want);
      count = 0;
      for (const c of (await readTab2D(page)).slice(1)) {
        if (!filledRow(c) || !isMine(c[3] || "")) continue;
        count++;
        const k = keyOf(c[3], c[5], c[8], c[9]);
        got.set(k, (got.get(k) || 0) - 1);
      }
      bad = [...got.values()].reduce((n, v) => n + Math.abs(v), 0);
    }
    if (bad !== 0) throw new Error(`시트 확인 실패: 이 초대장 행 ${count}/${goal.length}개, 맞지 않는 행 ${bad}개 — 시트를 확인하세요`);
    log(`시트 확인 완료: 이 초대장 행 ${goal.length}개 모두 일치`);
    saveIds(ids, [...learned, ...rows.map((w) => [w.id, (w[5] || "").trim()])]);
    return { tabName, deleted: 0, fixed: fix.length, accepted: acc.length, added: 0, notInSheet: add.length, renamed: renamed.length, lost: lost.length };
  } finally {
    await context.close().catch(() => {});
  }
}

// ---- run ----
try {
  const results = FROM ? JSON.parse(fs.readFileSync(path.resolve(FROM), "utf8")) : await collectInvitations();
  if (FROM) log(`저장된 결과 사용: ${FROM} (초대장 ${results.length}개)`);
  const rows = buildRows(results);
  const base = path.join(OUT_DIR, `${KEY}-${LABEL}-${stamp}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(results, null, 1));
  fs.writeFileSync(`${base}.tsv`, [HEADER, ...rows].map((x) => x.join("\t")).join("\n"));
  const bad = results.filter((x) => !x.ok).map((x) => x.name);
  log(`행 ${rows.length}개 · 수락(Y) ${rows.filter((x) => x[8] === "Y").length}개 → ${base}.tsv`);
  if (bad.length) log(`인원 수가 맞지 않은 초대장 ${bad.length}개 (특이사항에 표시): ${bad.join(", ")}`);
  let res = null;
  if (PUSH) {
    if (SYNC) {
      res = await syncSheet(rows);
      log(`✔ 완료: '${res.tabName}' 탭 — 닉네임 변경 ${res.renamed} · 계정 삭제/목록에 없음 표시 ${res.lost} · 수락여부 ${res.accepted} · 시트에 없는 초대 ${res.notInSheet} (추가하지 않음)`);
    } else {
      res = await pushToSheet(rows);
      log(`✔ 완료: '${res.tabName}' 탭 A${res.startRow}:J${res.startRow + rows.length - 1}`);
    }
  }
  if (SUMMARY_OUT) {
    // totals for the weekly tracking sheet: cumulative invited creators and those who added the product
    fs.writeFileSync(SUMMARY_OUT, JSON.stringify({
      region: KEY, keyword: KEYWORD, productId: PRODUCT_ID, at: new Date().toISOString(), tab: res?.tabName || null,
      invitations: results.length, invited: results.reduce((n, x) => n + x.invited.expected, 0) - DUP_REMOVED.rows,
      accepted: results.reduce((n, x) => n + x.accepted.expected, 0) - DUP_REMOVED.Y, duplicatesRemoved: DUP_REMOVED.rows,
      rows: rows.length, Y: rows.filter((x) => x[8] === "Y").length, mismatched: bad,
    }, null, 1));
  }
} catch (err) {
  log(`✘ ${err.message}`);
  process.exit(1);
}
