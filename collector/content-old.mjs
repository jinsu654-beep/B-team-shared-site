// Videos posted 91 to 270 days ago, for the calendar of the content dashboard (content-periods.mjs reads the newest 90 days).
//   node collector/content-old.mjs --due [--max 3]    (products whose file is missing or 6 days old, oldest first; auto-run.mjs does this
//                                                      after every content update, 3 products a time, so each product comes about once a week)
//   node collector/content-old.mjs --pids <PID,PID>   (these products now)      --no-push (files only)
//   node collector/content-old.mjs --covers           (only the covers of the older videos on the site, for all products; --due does it too:
//                                                      a cover address works for about a day, so it is asked for again every day)
// Seller Center gives sales for at most about 130 days in one question and for about 280 days back; further back it answers
// with an empty list and no error, so 270 days is the limit here. The sales of a video = the sum of the 90-day pieces since
// its post date (checked: the pieces add up to the same numbers as one question over the whole time).
// → data/content-old/<PID>.json, every video with a sale or 1,000 views. content-periods.mjs puts those that meet the product's
//   콘텐츠 기준 into the content tab, below the newest 90 days.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, REGIONS, openProfile, profileInUse, loginMarker, within } from "./regions.mjs";
import { DATA, callWebApp, withLock } from "./common.mjs";
import { readPage, PAGE_SIZE, openVideoList, saveCovers, OLD_DIR, oldFile, readOld, packCovers, MORE, MORE_SUMS } from "./video-list.mjs";

const F = MORE.indexOf("finish"), B = MORE.indexOf("perBuyer");   // the two averages in v.x

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const PIDS = opt("pids") ? opt("pids").split(",").map((x) => x.trim()).filter(Boolean) : null;
const DUE = argv.includes("--due"), COVERS = argv.includes("--covers"), MAX = Number(opt("max")) || 99, PUSH = !argv.includes("--no-push");
if (!PIDS && !DUE && !COVERS) { console.error("사용법: node collector/content-old.mjs --due | --pids <PID,PID> | --covers [--no-push]"); process.exit(2); }

const REGION = (opt("region") || "").toUpperCase().split(",").filter(Boolean);   // only these countries (auto-run.mjs: those this PC has read)
const WIN = 90, PIECES = 3;          // three 90-day pieces = 270 days
const CHUNK = 7;                     // post dates asked for at once; split when a list does not come back complete
const FRESH_MS = 5.5 * 86400_000;    // --due: read again after this
const PRODUCT_MS = 30 * 60_000;      // per product (withLock ends the whole program after 40 minutes)
const kst = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
const log = (t) => console.log(`[${kst()}] ${t}`);
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (s, n) => ymd(Date.parse(s + "T00:00:00Z") + n * 86400_000);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000);

async function readProduct(job) {
  const r = REGIONS[job.region], pid = String(job.product), until = Date.now() + PRODUCT_MS;
  for (let i = 0; i < 20 && profileInUse(r); i++) await new Promise((ok) => setTimeout(ok, 1000));
  if (profileInUse(r)) throw new Error("브라우저가 다른 작업에서 열려 있음");
  const context = await within(openProfile(r), 60_000, "브라우저가 열리지 않음");
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const { api, tz } = await within(openVideoList(page, r), 4 * 60_000, "셀러센터 화면이 열리지 않음");
    const sec = (d) => Date.parse(d + "T00:00:00Z") / 1000 - tz;
    const today = ymd(Date.now() + tz * 1000), end = addDays(today, 1);
    const first = addDays(end, -WIN), from = addDays(end, -WIN * PIECES);   // first = first day of the daily update's 90 days
    const videos = new Map();
    let asked = 0, hidden = 0;
    // one list: posted a ≤ day < b, numbers of the piece starting at w
    const list = async (a, b, w) => {
      const got = new Map();
      let total = 0;
      for (let pass = 1; pass <= (days(a, b) > 1 ? 1 : 4); pass++) {
        const before = got.size;
        for (let p = 1; p <= 100; p++) {
          if (Date.now() > until) throw new Error(`${PRODUCT_MS / 60_000}분을 넘어 멈춤`);
          const seg = await readPage(page, { api, pid, mStart: sec(w), mEnd: sec(addDays(w, WIN)), pStart: sec(a), pEnd: sec(b), tz, page: p, size: PAGE_SIZE }, { log: (t) => log(`[${job.name}] ${a} ${t}`) });
          if (seg.error) throw new Error(`영상 목록 읽기 실패 (${a}, ${p}쪽): ${seg.error}`);
          asked++;
          total = Math.max(total, seg.total);
          for (const v of seg.rows) got.set(v.id, v);
          if (!seg.rows.length || p * PAGE_SIZE >= total) break;
          await page.waitForTimeout(200);
        }
        // one page cannot shift; and when reading a day again brings nothing new, the rest is never given (deleted or private since)
        if (got.size >= total || total <= PAGE_SIZE || (pass > 1 && got.size === before)) break;
      }
      // videos with equal sales move between pages while reading: ask for fewer days at a time (a few are never given: deleted or private)
      if (got.size < total * 0.985 - 1 && total > PAGE_SIZE && days(a, b) > 1) {
        const mid = addDays(a, Math.ceil(days(a, b) / 2));
        for (const [x, y] of [[a, mid], [mid, b]]) for (const [id, v] of await list(x, y, w)) got.set(id, v);
        return got;
      }
      if (got.size < total * 0.5 - 5) throw new Error(`${a} 영상 ${total}개 중 ${got.size}개만 읽음`);
      hidden += Math.max(0, total - got.size);
      return got;
    };
    for (let a = from; a < first; a = addDays(a, CHUNK)) {
      const b = addDays(a, CHUNK) < first ? addDays(a, CHUNK) : first;
      for (let k = 0; k < PIECES; k++) {
        const w = addDays(from, k * WIN);
        if (addDays(w, WIN) <= a) continue;   // this piece ended before these videos were posted
        for (const [id, v] of await list(a, b, w)) {
          const o = videos.get(id) || { id, handle: "", date: "", views: 0, gmv: 0, sold: 0, w, most: -1, title: "", x: MORE.map(() => 0), seen: 0, buyers: 0 };
          o.views += v.views; o.gmv += v.gmv; o.sold += v.sold;
          // sums are added up; the averages are weighed again from what they stand for (views watched to the end, customers)
          for (let i = 0; i < MORE_SUMS; i++) o.x[i] += v.x[i];
          o.seen += v.x[F] * v.views; if (v.x[B]) o.buyers += v.gmv / v.x[B];
          for (let i = B + 1; i < MORE.length; i++) o.x[i] = v.x[i] || o.x[i];
          if (v.title) o.title = v.title;
          if (v.handle) o.handle = v.handle;
          if (v.cover) o.cover = v.cover;
          // the post date comes from create_time (milliseconds), else the time inside the video id
          o.date = ymd((v.create > 1e12 ? v.create : Number(BigInt(id) >> 32n) * 1000) + tz * 1000);
          if (v.views > o.most) { o.most = v.views; o.w = w; }   // thumbs.mjs finds it again in this piece
          videos.set(id, o);
        }
        await page.waitForTimeout(200);
      }
    }
    // a few were made earlier than they were posted: they keep the date TikTok shows, like in the daily update
    const all = [...videos.values()].filter((v) => v.date >= "2020" && v.date < first);
    if (videos.size > 20 && all.filter((v) => v.date >= from).length < videos.size * 0.5) throw new Error(`게시일이 물어본 기간과 다른 영상이 너무 많음 (${videos.size}개 중 ${videos.size - all.length}개) — 셀러센터 형식이 바뀌었을 수 있음`);
    return { job: job.name, at: new Date().toISOString(), from, first, tz, asked, hidden, read: videos.size,
      videos: all.filter((v) => v.handle && (v.sold > 0 || v.views >= 1000)).map(({ most, seen, buyers, ...v }) => {
        v.x[F] = v.views ? Number((seen / v.views).toFixed(4)) : 0; v.x[B] = buyers ? v.gmv / buyers : 0;
        return { ...v, gmv: Number(v.gmv.toFixed(2)), x: v.x.map((n) => Number(n.toFixed(4))) };
      }) };
  } finally {
    await within(context.close(), 20_000, "").catch(() => {});
  }
}

/** Today's cover addresses of the older videos the site can show. By views, then by GMV, so each 90-day piece is read only as far as needed → { id: address } */
async function readOldCovers(region, jobs) {
  const r = REGIONS[region], covers = {};
  for (let i = 0; i < 20 && profileInUse(r); i++) await new Promise((ok) => setTimeout(ok, 1000));
  if (profileInUse(r)) throw new Error("브라우저가 다른 작업에서 열려 있음");
  const context = await within(openProfile(r), 60_000, "브라우저가 열리지 않음");
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const { api, tz } = await within(openVideoList(page, r), 4 * 60_000, "셀러센터 화면이 열리지 않음");
    const sec = (d) => Date.parse(d + "T00:00:00Z") / 1000 - tz;
    for (const job of jobs) {
      const d = readOld(job.product), want = new Set((d?.videos ?? []).map((v) => v.id));
      const starts = [...new Set((d?.videos ?? []).map((v) => v.w))].sort();
      for (const w of starts) for (const sort of [3, 1]) {
        const here = d.videos.filter((v) => v.w === w && want.has(v.id)).length;
        for (let p = 1, dry = 0; p <= 60 && dry < 3 && d.videos.some((v) => v.w === w && want.has(v.id)) && here; p++) {
          const seg = await readPage(page, { api, pid: String(job.product), mStart: sec(w), mEnd: sec(addDays(w, WIN)), pStart: sec(d.from), pEnd: sec(d.first), tz, page: p, size: PAGE_SIZE, sort }, { pauses: [10_000] });
          if (seg.error) throw new Error(`[${job.name}] ${seg.error}`);
          const n = want.size;
          for (const v of seg.rows) if (v.cover && want.delete(v.id)) covers[v.id] = v.cover;
          dry = n === want.size ? dry + 1 : 0;
          if (!seg.rows.length || p * PAGE_SIZE >= seg.total) break;
          await page.waitForTimeout(200);
        }
      }
    }
  } finally {
    await within(context.close(), 20_000, "").catch(() => {});
  }
  return covers;
}
const passes = (job) => (v) => v.views >= Number(job.minViews ?? 2000) && v.sold >= Number(job.minSold ?? 5) && v.gmv >= Number(job.minGmv ?? 0);
/** To this PC's list and to the site, so nobody waits for a picture. first = the videos that meet the minimums (the rest goes in the packs) */
async function giveCovers(covers, first) {
  saveCovers(covers);
  const ids = Object.keys(covers).filter((id) => !first || first.has(id));
  if (PUSH) for (let i = 0; i < ids.length; i += 400) await callWebApp({ action: "thumbs", thumbs: Object.fromEntries(ids.slice(i, i + 400).map((id) => [id, covers[id]])), failed: [] }, { tries: 2 });
  return ids.length;
}

const age = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs; } catch { return Infinity; } };
/** Not read for FRESH_MS, or read before the other numbers (x) were kept */
const due = (pid) => { const d = age(oldFile(pid)) > FRESH_MS ? null : readOld(pid); return !d || (d.videos.length > 0 && !d.videos[0].x); };
// one run at a time
const RUN = path.join(DATA, "content-old.lock");
try {
  const other = Number(fs.readFileSync(RUN, "utf8"));
  process.kill(other, 0);
  log(`이미 실행 중 (pid ${other})`);
  process.exit(0);
} catch {}
fs.writeFileSync(RUN, String(process.pid));
process.on("exit", () => { try { if (fs.readFileSync(RUN, "utf8") === String(process.pid)) fs.rmSync(RUN); } catch {} });
const every = ((await callWebApp({ action: "contentJobs" })).jobs || [])
  .map((j) => ({ ...j, product: String(j.product || ""), region: String(j.region || "US").toUpperCase() }))
  .filter((j) => REGIONS[j.region] && /^\d{15,22}$/.test(j.product) && (!REGION.length || REGION.includes(j.region)));
// products this PC has never read come on top of --max: a PC that has just become the one that runs first (관리자 「먼저 실행」) needs them all
const todo = COVERS ? [] : every.filter((j) => (PIDS ? PIDS.includes(j.product) : due(j.product)))
  .sort((a, b) => (age(oldFile(b.product)) === age(oldFile(a.product)) ? 0 : age(oldFile(b.product)) - age(oldFile(a.product))));
const fresh = todo.filter((j) => !fs.existsSync(oldFile(j.product)));
const jobs = [...fresh, ...todo.filter((j) => !fresh.includes(j)).slice(0, Math.max(0, MAX - fresh.length))];
fs.mkdirSync(OLD_DIR, { recursive: true });
let failed = 0;
const read = new Set(), skip = new Set();   // signed-out countries
for (const job of jobs) {
  if (skip.has(job.region)) { failed++; continue; }
  if (age(loginMarker(job.region)) < 5 * 60_000) { log(`[${job.name}] 로그인 창이 열려 있어 건너뜀`); failed++; continue; }
  const t0 = Date.now();
  try {
    // one product at a time under the shared lock, so the sales update never waits long
    const d = await withLock(() => readProduct(job), { waitMs: 60 * 60_000 });
    if (d?.busy) throw new Error("다른 수집이 1시간 넘게 브라우저를 쓰고 있음");
    const ok = passes(job);
    try { await giveCovers(Object.fromEntries(d.videos.filter((v) => v.cover).map((v) => [v.id, v.cover])), new Set(d.videos.filter(ok).map((v) => v.id))); } catch (err) { log(`[${job.name}] 썸네일 주소를 보내지 못함: ${err.message}`); }
    read.add(job.product);
    for (const v of d.videos) delete v.cover;
    const tmp = `${oldFile(job.product)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d));
    fs.renameSync(tmp, oldFile(job.product));
    log(`[${job.name}] 90일 지난 영상 ${d.read}개 읽음 (${d.from} ~ ${addDays(d.first, -1)}, 질문 ${d.asked}번, ${Math.round((Date.now() - t0) / 1000)}초, 목록에 나오지 않는 영상 ${d.hidden}개) · 기준 충족 ${d.videos.filter(ok).length}개`);
  } catch (err) {
    failed++;
    log(`✘ [${job.name}] 90일 지난 영상: ${err.message}`);
    if (/로그인/.test(err.message)) skip.add(job.region);
    continue;
  }
  // into the content tab, together with the newest daily update saved on this PC
  if (PUSH) {
    const res = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "content-periods.mjs"), "--dashboard", "--saved", "--only", job.name], { cwd: ROOT, stdio: "inherit", windowsHide: true, timeout: 10 * 60_000 });
    if (res.status !== 0) failed++;
  }
  await new Promise((ok) => setTimeout(ok, 15_000));   // a waiting job may take the browsers first
}
// the other products: only today's cover addresses (about a minute per country)
if (!PIDS) for (const key of Object.keys(REGIONS)) {
  const left = every.filter((j) => j.region === key && !read.has(j.product) && readOld(j.product)?.videos.length);
  if (!left.length || skip.has(key) || age(loginMarker(key)) < 5 * 60_000) continue;
  const t0 = Date.now();
  try {
    const covers = await withLock(() => readOldCovers(key, left), { waitMs: 60 * 60_000 });
    if (covers?.busy) throw new Error("다른 수집이 1시간 넘게 브라우저를 쓰고 있음");
    const first = new Set(left.flatMap((j) => readOld(j.product).videos.filter(passes(j)).map((v) => v.id)));
    await giveCovers(covers, first);
    log(`${key}: 예전 영상 썸네일 주소 ${Object.keys(covers).length}개 새로 받음 (제품 ${left.length}개, ${Math.round((Date.now() - t0) / 1000)}초)`);
    if (PUSH) for (const j of left) { const pack = packCovers(j.product); if (pack) await callWebApp({ action: "videoMore", product: j.product, ...pack }, { tries: 3 }); }
  } catch (err) { failed++; log(`✘ ${key}: 예전 영상 썸네일 — ${err.message}`); }
  await new Promise((ok) => setTimeout(ok, 15_000));
}
process.exit(failed ? 1 : 0);
