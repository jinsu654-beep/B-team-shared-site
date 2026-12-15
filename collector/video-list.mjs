// Affiliate Center "All videos" list, read through a country's signed-in browser profile, and the video covers that come with it.
// Used by content-periods.mjs (the whole list of 90 days) and thumbs.mjs (one post date at a time, only for covers).
import fs from "node:fs";
import path from "node:path";
import { ROOT, signedIn } from "./regions.mjs";

const API_RE = /\/api\/v1\/oec\/affiliate\/compass\/transaction\/detail_list\/get/;
export const PAGE_SIZE = 200; // the API accepts up to 500; a page can hold fewer rows than asked (hidden videos)

/** Opens the page and returns { api, tz }: the address of its own list request and the shop's time zone (seconds) */
export async function openVideoList(page, r) {
  let seen = null;
  page.on("request", (q) => { if (!seen && API_RE.test(q.url())) seen = q.url(); });
  await page.goto(`${r.origin}/insights/video-analysis?shop_region=${r.shopRegion}&shop_id=${r.sellerId}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(5000);
  if (!(await signedIn(page, r))) throw new Error(`${r.label} 로그인이 필요합니다. 로그인_${r.label}.cmd 를 실행해 다시 로그인하세요.`);
  await page.waitForFunction(() => /\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}/.test(document.body.innerText), null, { timeout: 60_000 });
  for (let i = 0; i < 40 && !seen; i++) await page.waitForTimeout(500);
  if (!seen) throw new Error("All videos 목록 요청을 찾지 못했습니다 (화면이 바뀌었을 수 있음).");
  const u = new URL(seen);
  for (const k of ["msToken", "X-Bogus", "X-Gnarly", "_signature"]) u.searchParams.delete(k);
  const gmt = await page.evaluate(() => (document.body.innerText.match(/GMT([+-]\d+):(\d\d)/) || []).slice(1));
  const tz = gmt.length ? (Number(gmt[0]) * 3600 + Math.sign(Number(gmt[0]) || 1) * Number(gmt[1]) * 60) : r.tz;
  return { api: u.pathname + u.search, tz };
}

/** One page of the list, run inside the page. Metrics over mStart..mEnd, videos posted in pStart..pEnd, highest GMV first */
const FETCH_PAGE = async ({ api, pid, mStart, mEnd, pStart, pEnd, tz, page, size }) => {
  const body = { params: { detail_list_type: 3, video_list_params_v2: [{
    time_descriptor: { granularity_type: 1, timezone_offset: tz, start_time: mStart, end_time: mEnd, time_option_type: 1 }, // 1 = custom range (3 only accepts 7 days)
    metric_types: [1, 2, 5, 14, 15, 16, 7, 8, 9, 18, 19, 17, 3, 21, 22, 20, 11, 12, 13],
    page_param: { page_no: page, page_size: size },
    sorter: { sort_type: 1, order_type: 1 },
    filter: { video_post_date: { start_time: pStart, end_time: pEnd, timezone_offset: tz }, product_id: pid } }] },
    module_type: 501, locale: "en" };
  const res = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "include" });
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { return { bad: `HTTP ${res.status}: ${(text.match(/<title>([^<]*)/i) || [])[1] || text.replace(/<[^>]*>/g, " ").trim().slice(0, 80) || "empty answer"}` }; }
  if (j.code !== 0) return { error: j.message || `code ${j.code}` };
  const s = j.data?.video_list_segments_v2?.[0] || {};
  return {
    total: Number(s.total || 0),
    rows: (s.video_performances || []).map((v) => ({
      id: v.video_info.item_id, create: Number(v.video_info.create_time), handle: v.creator_base?.handle_name || "",
      views: Number(v.video_metrics?.video_views_cnt?.value || 0), gmv: Number(v.video_metrics?.video_gmv?.amount || 0),
      sold: Number(v.video_metrics?.video_items_sold_cnt?.value || 0),
      cover: v.video_info.cover?.thumb_url_list?.[0] || "",
    })),
  };
};

/**
 * Reads one page of the list. Seller Center sometimes answers once with a web page instead of data, or the connection drops:
 * the same page is asked again after a pause, and after three pauses it counts as failed. → { total, rows } or { error }
 */
export async function readPage(page, args, { pauses = [10_000, 30_000, 90_000], log = () => {} } = {}) {
  for (let i = 0; ; i++) {
    const seg = await page.evaluate(FETCH_PAGE, args).catch((e) => ({ bad: e.message.split("\n")[0] }));
    if (!seg.bad) return seg;
    if (i >= pauses.length || page.isClosed()) return { error: `셀러센터가 데이터 대신 다른 응답을 보냄 (${seg.bad})` };
    log(`셀러센터 응답 이상 (${seg.bad}) — ${pauses[i] / 1000}초 뒤 다시 시도 (${i + 1}/${pauses.length})`);
    await page.waitForTimeout(pauses[i]);
  }
}

// ---- covers on this PC: data/covers.json = { video id: address }. An address works for about a day (x-expires) ----
const COVERS = path.join(ROOT, "data", "covers.json");
/** How long an address still works (ms) */
export const coverLeft = (url) => { const m = String(url || "").match(/[?&]x-expires=(\d{9,})/); return m ? m[1] * 1000 - Date.now() : 0; };
export function readCovers() {
  try { return JSON.parse(fs.readFileSync(COVERS, "utf8")); } catch { return {}; }
}
/** Adds covers and drops the expired ones */
export function saveCovers(add) {
  const all = Object.fromEntries(Object.entries({ ...readCovers(), ...add }).filter(([, u]) => coverLeft(u) > 0));
  const tmp = `${COVERS}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(all));
  fs.renameSync(tmp, COVERS);
}
