// Weekly sales and content posts for the weekly tracking tab (used by invitations-weekly.mjs).
// Same sources and week as the dashboard's 운영현황 fill: the row dated Monday M covers Sunday M-8 … Saturday M-2.
//   - 주간 매출: the shop's own per-product daily GMV (collector/sc-product-daily.js, the dashboard's daily numbers)
//   - 콘텐츠 게시 수: videos (distinct links) dated in that week on the product's tab of the content sheet
import fs from "node:fs";
import path from "node:path";
import { ROOT, REGIONS, openProfile, openAnalytics, profileInUse } from "./regions.mjs";
import { egoRunInShop } from "./ego.mjs";

export const CONTENT_SHEET = "1ND3IRYdvMS7kxF13zA4Vo38eXNcbFQsnRWgihzhZc5Y";
const PAYLOAD = fs.readFileSync(path.join(ROOT, "collector", "sc-product-daily.js"), "utf8").replace(/^\s*\/\/.*$/gm, "").trim().replace(/;\s*$/, "");
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

/** The days a week row (its Monday) covers. */
export const weekRange = (monday) => ({ from: addDays(monday, -8), to: addDays(monday, -2) });

/** GMV of each product over from…to (shop's time zone) → { through, gmv: { pid: amount } }. */
export async function shopGmv(key, pids, from, to) {
  const r = REGIONS[key];
  const days = Math.ceil((Date.now() - Date.parse(from + "T00:00:00Z")) / 86400_000) + 2;
  const arg = { shopRegion: r.shopRegion, sellerId: r.sellerId, tz: r.tz, products: pids, days };
  let value;
  if (r.egoProfile) {
    const res = await egoRunInShop(key, r, PAYLOAD, arg);
    if (!res.login) throw new Error(`${r.label} 셀러센터 로그인이 필요합니다`);
    value = res.value;
  } else {
    if (profileInUse(r)) throw new Error(`${r.label} 브라우저가 다른 작업에서 열려 있습니다`);
    const context = await openProfile(r);
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      if (!(await openAnalytics(page, r))) throw new Error(`${r.label} 셀러센터 로그인이 필요합니다`);
      value = await page.evaluate(`(${PAYLOAD})(${JSON.stringify(arg)})`);
    } finally {
      await context.close().catch(() => {});
    }
  }
  if (value.through < to) throw new Error(`${r.label} 셀러센터 데이터가 ${value.through}까지라 ${from}~${to} 주가 아직 다 안 나왔습니다`);
  const gmv = Object.fromEntries(pids.map((p) => [p, 0]));
  for (const x of value.rows) if (x.day >= from && x.day <= to && x.pid in gmv) gmv[x.pid] += x.gmv;
  for (const p of pids) gmv[p] = Math.round(gmv[p] * 100) / 100;
  return { through: value.through, gmv };
}

/** Videos posted from…to on a content-sheet tab (A 제품 PID · B 날짜 · F URL), read with a signed-in Google context. */
export async function contentPosts(context, tab, from, to) {
  const res = await context.request.get(`https://docs.google.com/spreadsheets/d/${CONTENT_SHEET}/gviz/tq?tqx=out:csv&range=A:F&sheet=${encodeURIComponent(tab)}`);
  if (!res.ok()) throw new Error(`콘텐츠 시트 '${tab}' 탭을 읽지 못했습니다 (HTTP ${res.status()})`);
  const lines = (await res.text()).split(/\r?\n/);
  if (!/제품 PID/.test(lines[0] || "")) throw new Error(`콘텐츠 시트에 '${tab}' 탭이 없거나 양식이 다릅니다`);
  const urls = new Set();
  for (const line of lines.slice(1)) {
    const c = line.split('","').map((x) => x.replace(/^"|"$/g, ""));
    if (c[1] >= from && c[1] <= to && /^https:\/\/www\.tiktok\.com\/@[^/]*\/video\/\d+$/.test(c[5] || "")) urls.add(c[5]);
  }
  return urls.size;
}

/**
 * 총 초대 · 수락 up to the week's Saturday, counted from the invitation tab the way the dashboard does (readInviteRows_ /
 * inviteWeeks_ in the .gs): rows with a 요청일 on or before `to`; accepted = 수락여부 Y whose 수락일 (else 요청일) is on or before `to`.
 */
export async function inviteTotals(context, sheet, gid, to) {
  let res;
  for (let i = 0; ; i++) {
    res = await context.request.get(`https://docs.google.com/spreadsheets/d/${sheet}/export?format=tsv&gid=${gid}`, { timeout: 60_000 });
    if (res.status() !== 429 || i >= 5) break; // 429 = too many reads in a short time
    await new Promise((r) => setTimeout(r, 15_000 * (i + 1)));
  }
  if (!res.ok()) throw new Error(`초대장 탭을 읽지 못했습니다 (HTTP ${res.status()})`);
  const rows = (await res.text()).split(/\r?\n/).map((l) => l.split("\t"));
  const head = rows[0].map((h) => h.replace(/\s/g, ""));
  const col = (re) => head.findIndex((h) => re.test(h));
  const c = { date: col(/요청일|전송|발송|보낸/), acc: col(/수락여부|^수락$/), accDay: col(/수락일/) };
  if (c.date < 0 || c.acc < 0) throw new Error("초대장 탭 1행에 '요청일' · '수락여부' 머리글이 없습니다");
  const day = (v) => { const m = (v || "").trim().match(/^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : ""; };
  const out = { invited: 0, accepted: 0, later: 0, noDate: 0 };
  for (const r of rows.slice(1)) {
    const d = day(r[c.date]);
    if (!d) { if (r.join("").replace(/[\s\u200b]/g, "")) out.noDate++; continue; }
    if (d <= to) out.invited++; else out.later++;
    if (/^(y|yes|o|v|✓|✔|수락|true)$/i.test((r[c.acc] || "").trim()) && ((c.accDay >= 0 && day(r[c.accDay])) || d) <= to) out.accepted++;
  }
  if (!out.invited && !out.later) throw new Error("초대장 탭에 요청일이 있는 행이 없습니다");
  return out;
}
