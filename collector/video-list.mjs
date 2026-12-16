// Affiliate Center "All videos" list, read through a country's signed-in browser profile, and the video covers that come with it.
// Used by content-periods.mjs (the whole list of 90 days) and thumbs.mjs (one post date at a time, only for covers).
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { ROOT, signedIn, within } from "./regions.mjs";

const API_RE = /\/api\/v1\/oec\/affiliate\/compass\/transaction\/detail_list\/get/;
const ASK_MS = 45_000;   // one request of the list normally takes 1 to 3 seconds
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
const FETCH_PAGE = async ({ api, pid, mStart, mEnd, pStart, pEnd, tz, page, size, play, askMs, sort = 1 }) => {
  const body = { params: { detail_list_type: 3, video_list_params_v2: [{
    time_descriptor: { granularity_type: 1, timezone_offset: tz, start_time: mStart, end_time: mEnd, time_option_type: 1 }, // 1 = custom range (3 only accepts 7 days)
    metric_types: [1, 2, 5, 14, 15, 16, 7, 8, 9, 18, 19, 17, 3, 21, 22, 20, 11, 12, 13],
    page_param: { page_no: page, page_size: size },
    sorter: { sort_type: sort, order_type: 1 },   // 1 = GMV, 3 = views
    filter: { video_post_date: { start_time: pStart, end_time: pEnd, timezone_offset: tz }, product_id: pid } }] },
    module_type: 501, locale: "en" };
  let res, text;
  try {
    res = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "include", signal: AbortSignal.timeout(askMs) });
    text = await res.text();
  } catch (e) { return { bad: e.name === "TimeoutError" ? `${askMs / 1000}초 동안 답이 없음` : e.message }; }
  let j;
  try { j = JSON.parse(text); } catch { return { bad: `HTTP ${res.status}: ${(text.match(/<title>([^<]*)/i) || [])[1] || text.replace(/<[^>]*>/g, " ").trim().slice(0, 80) || "empty answer"}` }; }
  if (j.code !== 0) return { error: j.message || `code ${j.code}` };
  const s = j.data?.video_list_segments_v2?.[0] || {};
  const n = (m) => Number(m?.amount ?? m?.value ?? 0) || 0;
  return {
    total: Number(s.total || 0),
    rows: (s.video_performances || []).map((v) => ({
      id: v.video_info.item_id, create: Number(v.video_info.create_time), handle: v.creator_base?.handle_name || "",
      views: Number(v.video_metrics?.video_views_cnt?.value || 0), gmv: Number(v.video_metrics?.video_gmv?.amount || 0),
      sold: Number(v.video_metrics?.video_items_sold_cnt?.value || 0),
      cover: v.video_info.cover?.thumb_url_list?.[0] || "",
      title: String(v.video_info.title || "").replace(/\s+/g, " ").trim().slice(0, 150),
      // the other numbers of the page, in the order of MORE
      x: ((m) => [n(m.video_orders_cnt), n(m.video_likes_cnt), n(m.video_comments_cnt), n(m.video_shares_cnt), n(m.video_product_impressions_cnt), n(m.video_product_clicks_cnt),
        n(m.video_refunded_gmv), n(m.video_refunded_items_cnt), n(m.video_estimated_commission), n(m.video_finish_rate), n(m.video_average_gmv_per_buyer),
        Math.round(Number(v.video_info.play_info?.duration || 0) / 1000), Number(v.creator_base?.follower_cnt || 0)])(v.video_metrics || {}),
      // a few live videos come without a cover: the address of the video itself, for takeFrame (thumbs.mjs)
      ...(play && !v.video_info.cover?.thumb_url_list?.[0] && Number(v.video_info.create_time) > 1e9 ? { play: v.video_info.play_info?.play_urls?.[0] || "" } : {}),
    })),
  };
};

/**
 * Reads one page of the list. Seller Center sometimes answers once with a web page instead of data, or the connection drops:
 * the same page is asked again after a pause, and after three pauses it counts as failed. → { total, rows } or { error }
 * A request without an answer is given up after ASK_MS. When the browser page itself no longer reacts, asking again there is
 * no use: { error, stuck: true } at once, and the caller opens the browser anew
 */
export async function readPage(page, args, { pauses = [10_000, 30_000, 90_000], log = () => {} } = {}) {
  for (let i = 0; ; i++) {
    const seg = await within(page.evaluate(FETCH_PAGE, { ...args, askMs: ASK_MS }), ASK_MS + 15_000, "page stuck").catch((e) => (e.stuck ? { error: "셀러센터 화면이 응답하지 않음", stuck: true } : { bad: e.message.split("\n")[0] }));
    if (!seg.bad) return seg;
    if (i >= pauses.length || page.isClosed()) return { error: `셀러센터가 데이터 대신 다른 응답을 보냄 (${seg.bad})` };
    log(`셀러센터 응답 이상 (${seg.bad}) — ${pauses[i] / 1000}초 뒤 다시 시도 (${i + 1}/${pauses.length})`);
    await page.waitForTimeout(pauses[i]);
  }
}

const FRAME_MAX = 80e6; // bytes of video read at most
/** A small 3:4 picture (180×240 JPEG, about 10 KB, as a data: address) taken half a second into the video. "" when it cannot be made */
export async function takeFrame(page, url) {
  if (!/^https:\/\/[\w.-]+\.tiktok(cdn|cdn-us|cdn-eu|v)\.(com|us|eu)\//.test(url || "")) return "";
  const draw = (b64) => page.evaluate(async (b64) => {
    const src = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "video/mp4" }));
    const v = document.createElement("video");
    const on = (name) => new Promise((ok, no) => {
      v.addEventListener(name, ok, { once: true });
      v.addEventListener("error", () => no(new Error("not playable")), { once: true });
      setTimeout(() => no(new Error("too slow")), 10_000);
    });
    try {
      v.muted = true; v.src = src;
      await on("loadeddata");
      const there = on("seeked");
      v.currentTime = Math.min(0.5, v.duration / 2 || 0);
      await there;
      const c = document.createElement("canvas"), k = Math.max(180 / v.videoWidth, 240 / v.videoHeight);
      c.width = 180; c.height = 240;
      c.getContext("2d").drawImage(v, (180 - v.videoWidth * k) / 2, (240 - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
      return c.toDataURL("image/jpeg", 0.6);
    } catch { return ""; } finally { v.removeAttribute("src"); URL.revokeObjectURL(src); }
  }, b64).catch(() => "");
  // the first 4 MB are usually enough; the whole file only when they are not
  for (const range of ["bytes=0-3999999", `bytes=0-${FRAME_MAX - 1}`]) {
    const res = await page.context().request.get(url, { headers: { range }, timeout: 60_000 }).catch(() => null);
    if (!res || ![200, 206].includes(res.status())) return "";
    const img = await draw((await res.body()).toString("base64"));
    if (img.startsWith("data:image/jpeg") && img.length < 20_000) return img;
  }
  return "";
}

// ---- every number of the page, for the site's 「자세한 지표」 and 「기준 미달 영상도 보기」 ----
/** Names of the numbers in v.x (the first nine can be added up over periods; finish and perBuyer are averages) */
export const MORE = ["orders", "likes", "comments", "shares", "impressions", "clicks", "refundGmv", "refundItems", "commission", "finish", "perBuyer", "seconds", "followers"];
export const MORE_SUMS = 9;
const MORE_DIR = path.join(ROOT, "data", "content-more");
const moreFile = (pid) => path.join(MORE_DIR, `${pid}.json`);
/** Worth keeping with all numbers: a sale, or 1,000 views */
export const moreOk = (v) => Boolean(v.handle) && (v.sold > 0 || v.views >= 1000);
/** The daily update's videos of a product: data/content-more/<product>.json (always the newest only; they are too many to keep every day's) */
export function saveMore(pid, d) {
  fs.mkdirSync(MORE_DIR, { recursive: true });
  const tmp = `${moreFile(pid)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, moreFile(pid));
}
export function readMore(pid) {
  try { const d = JSON.parse(fs.readFileSync(moreFile(pid), "utf8")); return Array.isArray(d.videos) ? d : null; } catch { return null; }
}
const seoulStamp = (d) => d.toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(/\D/g, "");   // 20261216153517
/** One packed text (gzip, base64) with the newest 90 days and the older videos → { at, n, data } or null */
export function packMore(pid) {
  const now = readMore(pid), old = readOld(pid), all = new Map();
  if (!now) return null;
  for (const v of [...now.videos, ...(old?.videos ?? [])]) if (!all.has(v.id) && moreOk(v)) all.set(v.id, v);
  const rows = [...all.values()].sort((a, b) => b.date.localeCompare(a.date) || b.gmv - a.gmv)
    .map((v) => [`${v.handle}/${v.id}`, v.date, v.views, Number(v.gmv.toFixed(2)), v.sold, v.title || "", ...(v.x || [])]);
  // the later of the two readings: browsers keep the pack and only take it again when this changes
  const oldAt = old?.at ? seoulStamp(new Date(old.at)) : "", at = oldAt > now.at ? oldAt : now.at;
  return { at, n: rows.length, data: gzipSync(JSON.stringify({ first: now.first, at, f: MORE, v: rows })).toString("base64") };
}

// ---- videos older than the 90 days of the daily update (content-old.mjs): data/content-old/<product>.json ----
export const OLD_DIR = path.join(ROOT, "data", "content-old");
export const oldFile = (pid) => path.join(OLD_DIR, `${pid}.json`);
/** { from, first, videos: [{ id, handle, date, views, gmv, sold, w }] } (posted from ≤ date < first) or null */
export function readOld(pid) {
  try { const d = JSON.parse(fs.readFileSync(oldFile(pid), "utf8")); return Array.isArray(d.videos) && d.from && d.first ? d : null; } catch { return null; }
}

/** One packed text with the cover addresses of a product's videos (those that still work for an hour) → { at, n, data } or null.
 *  The site takes it in one go when the product is opened, so nobody waits for this PC to answer picture by picture */
export function packCovers(pid) {
  const have = readCovers(), ids = new Set([...(readMore(pid)?.videos ?? []), ...(readOld(pid)?.videos ?? [])].map((v) => v.id));
  const rows = [...ids].filter((id) => /^https:/.test(have[id] || "") && coverLeft(have[id]) > 3600_000).map((id) => [id, have[id]]);
  const at = seoulStamp(new Date());
  return rows.length ? { kind: "covers", at, n: rows.length, data: gzipSync(JSON.stringify(rows), { level: 9 }).toString("base64") } : null;
}

// ---- covers on this PC: data/covers.json = { video id: address }. An address works for about a day (x-expires) ----
const COVERS = path.join(ROOT, "data", "covers.json");
/** How long an address still works (ms). A picture made by takeFrame never ends */
export const coverLeft = (url) => { if (String(url || "").startsWith("data:")) return Infinity; const m = String(url || "").match(/[?&]x-expires=(\d{9,})/); return m ? m[1] * 1000 - Date.now() : 0; };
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
