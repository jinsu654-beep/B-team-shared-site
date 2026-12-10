// Target-collaboration invitations → Google Sheet (초대장 시트).
//
//   node collector/invitations.mjs --keyword 3DCC --product "다크아 3종" --sheet <spreadsheetId> --gid <gid>
//   options: --region US (default)   --no-push (save files only)   --append (write below existing rows)
//
// 1. Opens the country's signed-in Chrome profile (로그인_미국.cmd) without a window, searches the
//    invitation list for the keyword and reads every matching invitation's
//    Valid until · Invited creators · Creators who added products.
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

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");

// ---- arguments ----
const argv = process.argv.slice(2);
const opt = (name, def = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);
const KEY = (opt("region", "US") || "US").toUpperCase();
const KEYWORD = opt("keyword");
// 제품 구분 (E열 드롭다운 값). 없으면 검색어로 정함: 1DCC → 다크아 1종, 3DCC → 다크아 3종
const PRODUCT = opt("product") || (/^(\d)DCC$/i.test(KEYWORD || "") ? `다크아 ${KEYWORD[0]}종` : "");
const SHEET = opt("sheet");
const GID = opt("gid");
const PUSH = !flag("no-push");
const APPEND = flag("append");
const HEADER = ["담당자", "요청일", "마감일", "캠페인 명", "제품 구분", "크리에이터명", "GMV", "등급", "수락여부", "특이사항"];
const r = REGIONS[KEY];
if (!r || !KEYWORD || (PUSH && (!SHEET || !GID))) {
  console.error('사용법: node collector/invitations.mjs --keyword 3DCC --product "다크아 3종" --sheet <시트ID> --gid <탭gid> [--region US] [--no-push] [--append]');
  process.exit(2);
}
const GOOGLE_PROFILE = path.join(PROFILE_ROOT, "google-chrome"); // same path as collector/login-google.mjs
const OUT_DIR = path.join(ROOT, "data", "invitations");
fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/[: ]/g, "").replace(/-/g, "");
const log = (line) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${line}`);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---- 1. TikTok: list + details ----
const listUrl = `${r.origin}/affiliate/collaboration/target-invitation?shop_region=${r.shopRegion}&shop_id=${r.sellerId}&tab=1`;
const detailUrl = (id) => `${r.origin}/affiliate/collaboration/target-invitation/detail?invitation_id=${id}&enter_from=target_invitation_list&shop_region=${r.shopRegion}&shop_id=${r.sellerId}`;

// in-page helpers (run with page.evaluate)
const READ_LIST = () => {
  const rows = [...document.querySelectorAll("tbody tr.core-table-tr")];
  const out = rows.map((tr) => {
    const k = Object.keys(tr).find((x) => x.startsWith("__reactFiber"));
    let f = tr[k], rec = null;
    for (let i = 0; !rec && f && i < 8; i++) { if (f.memoizedProps?.record) rec = f.memoizedProps.record; f = f.return; }
    return rec ? { name: rec.name, id: String(rec.id), invited: rec.creator_cnt, accepted: rec.creator_added_cnt } : null;
  }).filter(Boolean);
  const next = [...document.querySelectorAll(".core-pagination-item-next")].find((n) => n.offsetParent);
  return { out, hasNext: !!next && !next.className.includes("disabled") };
};
const READ_TABLE = () => {
  const rows = [...document.querySelectorAll("tbody tr.core-table-tr")].filter((tr) => tr.offsetParent);
  const names = rows.map((tr) => tr.querySelector(".pulse-overflow-text")?.textContent.trim() || null);
  const total = [...document.querySelectorAll(".core-pagination-total-text")].find((n) => n.offsetParent)?.textContent || "";
  const next = [...document.querySelectorAll(".core-pagination-item-next")].find((n) => n.offsetParent);
  const active = ([...document.querySelectorAll(".core-pagination-item-active")].find((n) => n.offsetParent)?.textContent || "").trim();
  return { names, total, hasNext: !!next && !next.className.includes("disabled"), active };
};
const CLICK_NEXT = () => [...document.querySelectorAll(".core-pagination-item-next")].find((n) => n.offsetParent)?.click();
const CARD = ({ labels, click }) => {
  for (const t of labels) {
    const s = [...document.querySelectorAll("span")].find((n) => n.textContent.trim() === t);
    if (!s) continue;
    let el = s;
    for (let i = 0; i < 6 && el; i++) { if (String(el.className).includes("rounded-6")) break; el = el.parentElement; }
    const n = Number(el?.querySelector(".text-head-xl")?.textContent ?? NaN);
    if (click) (el || s).click();
    return { label: t, n };
  }
  return null;
};
const INVITED = ["Invited creators"];
const ACCEPTED = ["Creators who added products", "Creators with added products"];

async function openDetail(page, id) {
  await page.goto(detailUrl(id), { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => /Valid until\s*\n?\s*[0-9]/.test(document.body.innerText) && document.body.innerText.includes("Creator details"), null, { timeout: 45_000 });
  await page.waitForTimeout(1500);
  const shown = () => page.evaluate(() => [...document.querySelectorAll("span")].some((n) => n.textContent.trim() === "Invited creators" && n.offsetParent));
  if (!(await shown())) {
    await page.getByText("Creator details (").first().click();
    await page.waitForFunction(() => [...document.querySelectorAll("span")].some((n) => n.textContent.trim() === "Invited creators" && n.offsetParent), null, { timeout: 20_000 });
  }
  await page.waitForTimeout(2000);
  return page.evaluate(() => (document.body.innerText.match(/Valid until\s*\n?\s*([0-9/]+)/) || [])[1] || "");
}

/** Reads one creator tab on a freshly loaded page (tabs keep their page number, so never switch in place). */
async function readTab(page, id, labels, invitedTab) {
  let res;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const valid = await openDetail(page, id);
    const c = await page.evaluate(CARD, { labels, click: !invitedTab });
    if (!c) throw new Error(`탭을 찾지 못함: ${labels.join(" / ")}`);
    if (c.n === 0) return { names: [], blank: 0, expected: 0, valid };
    await page.waitForTimeout(1500);
    for (let i = 0; i < 30; i++) {
      const t = await page.evaluate(READ_TABLE);
      const n = Number((t.total.match(/(\d+)/) || [])[1] || -1);
      if (n === c.n || (n === -1 && t.names.length === c.n)) break;
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(800);
    let t = await page.evaluate(READ_TABLE);
    const all = [];
    for (let guard = 0; guard < 60; guard++) {
      all.push(...t.names);
      if (!t.hasNext) break;
      const prev = t.active;
      await page.evaluate(CLICK_NEXT);
      for (let i = 0; i < 24; i++) { await page.waitForTimeout(500); t = await page.evaluate(READ_TABLE); if (t.active !== prev && t.names.length) break; }
      await page.waitForTimeout(700);
      t = await page.evaluate(READ_TABLE);
    }
    const named = all.filter(Boolean);
    res = { names: [...new Set(named)], blank: all.length - named.length, expected: c.n, valid };
    if (res.names.length + res.blank === c.n) return res;
    log(`  다시 읽기 ${attempt}/3: ${labels[0]} ${res.names.length}+${res.blank}/${c.n}`);
  }
  return res;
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
    const search = page.locator('input[placeholder="Search by invitation name"]');
    await search.waitFor({ timeout: 45_000 });
    await search.fill(KEYWORD);
    await search.press("Enter");
    await page.waitForTimeout(4000);
    const list = [];
    for (let p = 0; p < 30; p++) {
      const l = await page.evaluate(READ_LIST);
      list.push(...l.out);
      if (!l.hasNext) break;
      const first = l.out[0]?.id;
      await page.evaluate(CLICK_NEXT);
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(500); if ((await page.evaluate(READ_LIST)).out[0]?.id !== first) break; }
    }
    const found = list.filter((x) => x.name.toUpperCase().includes(KEYWORD.toUpperCase()));
    log(`'${KEYWORD}' 초대장 ${found.length}개`);
    const results = [];
    for (const item of found) {
      const invited = await readTab(page, item.id, INVITED, true);
      const accepted = await readTab(page, item.id, ACCEPTED, false);
      const ok = invited.names.length + invited.blank === invited.expected && accepted.names.length + accepted.blank === accepted.expected;
      results.push({ name: item.name, id: item.id, validUntil: invited.valid, invited, accepted, ok });
      log(`${ok ? "OK " : "확인필요"} ${item.name} | 마감 ${invited.valid} | 초대 ${invited.names.length + invited.blank}/${invited.expected} | 수락 ${accepted.names.length + accepted.blank}/${accepted.expected}`);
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
    const parts = x.name.split("_");
    const owner = parts[0];
    const dateTok = parts.find((p) => /^\d{4}$/.test(p)) || "";
    const year = new Date().getFullYear();
    const req = dateTok ? `${year}-${dateTok.slice(0, 2)}-${dateTok.slice(2)}` : "";
    const [vm, vd, vy] = (x.validUntil || "").split("/");
    const due = vy ? `${vy}-${vm}-${vd}` : "";
    const last = parts[parts.length - 1];
    const suffix = /^\d{1,2}$/.test(last) && last !== dateTok ? Number(last) : 0;
    const words = parts.slice(1).filter((p) => p !== dateTok && !(suffix && p === last)).sort();
    const acc = new Set(x.accepted.names);
    const recs = x.invited.names.map((u) => [owner, req, due, x.name, PRODUCT, u, "", "", acc.has(u) ? "Y" : "", ""]);
    for (let i = 0; i < x.invited.blank; i++) recs.push([owner, req, due, x.name, PRODUCT, "", "", "", i < x.accepted.blank ? "Y" : "", "크리에이터 정보 없음(탈퇴/비공개 추정)"]);
    for (const a of acc) if (!x.invited.names.includes(a)) recs.push([owner, req, due, x.name, PRODUCT, a, "", "", "Y", "초대 목록에 없음"]);
    if (!x.ok) recs.forEach((rec) => { rec[9] = rec[9] || "인원 수 불일치 — 확인 필요"; });
    groups.push({ key: [req, [owner, ...words].join("_"), suffix], recs });
  }
  groups.sort((a, b) => a.key[0].localeCompare(b.key[0]) || a.key[1].localeCompare(b.key[1]) || a.key[2] - b.key[2]);
  return groups.flatMap((g) => g.recs);
}

// ---- 3. Google Sheet ----
const exportUrl = (fmt) => `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=${fmt}&gid=${GID}`;
async function readTab2D(page) {
  // through the profile's cookies outside the page: the export redirects to another Google domain
  const res = await page.context().request.get(exportUrl("tsv"), { timeout: 60_000 });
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
    const before = (await readTab2D(page)).filter((c) => c.some((v) => v.trim()));
    if (before[0]?.slice(0, 6).join("|") !== HEADER.slice(0, 6).join("|")) throw new Error(`'${tabName}' 탭 머리글이 양식과 다릅니다: ${before[0]?.join(", ")}`);
    if (before.length > 1 && !APPEND) throw new Error(`'${tabName}' 탭에 이미 ${before.length - 1}행이 있습니다. 비운 뒤 다시 실행하거나 --append 를 붙이세요.`);
    const startRow = before.length + 1;
    log(`'${tabName}' 탭 A${startRow}부터 ${rows.length}행 붙여넣기`);
    await page.locator("#t-name-box").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(`A${startRow}`);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    await page.evaluate((t) => navigator.clipboard.writeText(t), rows.map((x) => x.join("\t")).join("\n"));
    await page.keyboard.press("Control+V");
    // wait until the tab reads back with all rows
    let after = [];
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(3000);
      after = (await readTab2D(page)).filter((c) => c.some((v) => v.trim()));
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

// ---- run ----
try {
  const results = await collectInvitations();
  const rows = buildRows(results);
  const base = path.join(OUT_DIR, `${KEYWORD}-${stamp}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(results, null, 1));
  fs.writeFileSync(`${base}.tsv`, [HEADER, ...rows].map((x) => x.join("\t")).join("\n"));
  const bad = results.filter((x) => !x.ok).map((x) => x.name);
  log(`행 ${rows.length}개 · 수락(Y) ${rows.filter((x) => x[8] === "Y").length}개 → ${base}.tsv`);
  if (bad.length) log(`인원 수가 맞지 않은 초대장 ${bad.length}개 (특이사항에 표시): ${bad.join(", ")}`);
  if (PUSH) {
    const res = await pushToSheet(rows);
    log(`✔ 완료: '${res.tabName}' 탭 A${res.startRow}:J${res.startRow + rows.length - 1}`);
  }
} catch (err) {
  log(`✘ ${err.message}`);
  process.exit(1);
}
