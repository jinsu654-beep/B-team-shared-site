// Video covers for the content dashboard (started by requests.mjs when the dashboard asks for some; a process of its own,
// so sign-ins and product adds never wait for it).
//   · covers come from our own Affiliate Center video list: small 3:4 pictures (300×400), the same cut the site's cards show.
//     TikTok's public video pages answer this PC with a bot check, so they are not read
//   · 1st: data/covers.json, filled by every content update (content-periods.mjs) → no browser needed
//   · 2nd: for a cover that is missing or about to expire (an address works for about a day) the list is read again for just
//     that product and post date. Only while no other collector uses the browsers, under the same lock
//   · 3rd: a live video that the list gives no cover for (about 1 in 300): a small picture taken from the video itself
//   · keeps asking for the next ones while people are looking at the site, then stops (8 minutes at most)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REGIONS, openProfile, profileInUse, loginMarker } from "./regions.mjs";
import { DATA, log, callWebApp, withLock } from "./common.mjs";
import { readPage, PAGE_SIZE, openVideoList, takeFrame, readCovers, saveCovers, coverLeft, readOld } from "./video-list.mjs";

const LOCK = path.join(DATA, "thumbs.lock"), REST = path.join(DATA, "thumbs-rest"), LISTS = path.join(DATA, "content");
const MAX_MS = 8 * 60_000, IDLE_MS = 90_000, ASK_MS = 15_000, REST_MS = 10 * 60_000;
const SOON_MS = 2 * 3600_000;   // a saved cover with less time left is read again
const DAYS_MAX = 60;            // post dates read in one go (per country)
const FRAMES_MAX = 10;          // pictures taken from videos in one go (each reads 4 to 80 MB)
const DAY = 86400_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idOf = (url) => (String(url).match(/\/video\/(\d{8,})/) || [])[1] || "";
const age = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs; } catch { return Infinity; } };

/** Where each video is in the list: id → { pid, day, first, today }, from the newest content update of every product */
function videoIndex() {
  const newest = {}, out = new Map();
  out.at = 0;   // when the newest list was read
  let files = [];
  try { files = fs.readdirSync(LISTS); } catch {}
  for (const f of files.sort()) { const m = f.match(/^(\d{15,22})-\d+\.json$/); if (m) newest[m[1]] = f; }
  for (const [pid, f] of Object.entries(newest)) {
    for (const v of readOld(pid)?.videos ?? []) out.set(String(v.id), { pid, day: v.date, first: v.w });   // posted more than 90 days ago
    try {
      const d = JSON.parse(fs.readFileSync(path.join(LISTS, f), "utf8"));
      out.at = Math.max(out.at, fs.statSync(path.join(LISTS, f)).mtimeMs);
      for (const v of d.videos) out.set(String(v.id), { pid, day: v.day || v.date, first: d.first });
    } catch {}
  }
  return out;
}

/** Reads the covers of these videos from the list. → { covers, gone: [ids without a cover in the list, or no longer in it], ok: false when the browser could not be used } */
async function lookUp(ids, index, send) {
  const sent = new Set(), covers = {}, gone = [], by = {};
  let ok = true, frames = 0;
  const jobs = (await callWebApp({ action: "contentJobs" }, { tries: 2 })).jobs ?? [];
  if (!jobs.length) return { covers, gone, ok: false };
  const regionOf = Object.fromEntries(jobs.map((j) => [String(j.product), String(j.region || "").toUpperCase()]));
  for (const id of ids) {
    const at = index.get(id), key = at && regionOf[at.pid];
    // not in the list: removed, or older than its 90 days. (A video newer than this PC's list may still come: no answer yet)
    if (!at || !REGIONS[key]) { if (Number(BigInt(id) >> 32n) * 1000 < index.at - DAY) gone.push(id); continue; }
    ((by[key] ??= {})[`${at.pid} ${at.day} ${at.first}`] ??= new Set()).add(id);
  }
  for (const [key, groups] of Object.entries(by)) {
    const r = REGIONS[key];
    if (age(loginMarker(key)) < 5 * 60_000) { log(`thumbnails: ${key} skipped — its sign-in window is open`); ok = false; continue; }
    const res = await withLock(async () => {
      for (let i = 0; i < 20 && profileInUse(r); i++) await wait(1000);   // a browser closed a moment ago lets go of its profile a little later
      if (profileInUse(r)) return { busy: true };
      const context = await openProfile(r);
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        const { api, tz } = await openVideoList(page, r);
        const sec = (d) => Date.parse(`${d}T00:00:00Z`) / 1000 - tz;
        for (const [g, want] of Object.entries(groups).slice(0, DAYS_MAX)) {
          const [pid, day, first] = g.split(" ");
          const mEnd = Math.min(sec(first) + 90 * 86400, sec(new Date(Date.now() + tz * 1000).toISOString().slice(0, 10)) + 86400);
          const left = new Set(want);
          for (let p = 1; p <= 20 && left.size; p++) {
            const seg = await readPage(page, { api, pid, mStart: sec(first), mEnd, pStart: sec(day), pEnd: sec(day) + 86400, tz, page: p, size: PAGE_SIZE, play: true }, { pauses: [10_000] });
            if (seg.error) throw new Error(`${pid} ${day}: ${seg.error}`);
            for (const v of seg.rows) {
              if (v.cover && (p === 1 || left.has(v.id))) covers[v.id] = v.cover;
              if (!left.delete(v.id) || v.cover) continue;
              // no cover in the list: a live video has its own address → a picture from the video. Without a post date it is taken down or hidden
              if (v.play && frames >= FRAMES_MAX) continue;   // asked again later
              const img = v.play ? (frames++, await takeFrame(page, v.play)) : "";
              if (img) covers[v.id] = img; else gone.push(v.id);
            }
            if (!seg.rows.length || p * PAGE_SIZE >= seg.total) { gone.push(...left); break; }
            await page.waitForTimeout(250);
          }
          await page.waitForTimeout(250);
        }
      } finally {
        await context.close().catch(() => {});
      }
    }, { maxMs: 5 * 60_000 }).catch((e) => { log(`thumbnails: ${key} list not read — ${e.message}`); return { busy: true, told: true }; });
    if (res?.busy) { if (!res.told) log(`thumbnails: ${key} skipped — its browser is in use by another job`); ok = false; }
    if (Object.keys(covers).length) saveCovers(covers);
    await send(Object.fromEntries(ids.filter((id) => covers[id] && !sent.has(id)).map((id) => (sent.add(id), [id, covers[id]]))));   // country by country: no need to wait for the others
  }
  return { covers, gone: gone.filter((id) => !covers[id]), ok };
}

async function main(first) {
  const t0 = Date.now(), seen = new Set(), count = { file: 0, list: 0, gone: 0 };
  const index = videoIndex();
  if (!index.size) return;   // this PC has never run the content update: another PC answers
  let queue = first, idle = Date.now();
  const send = async (thumbs, failed = []) => {
    if (Object.keys(thumbs).length || failed.length) await callWebApp({ action: "thumbs", thumbs, failed });
  };
  while (Date.now() - t0 < MAX_MS && Date.now() - idle < IDLE_MS) {
    const ids = [...new Set(queue.map(idOf))].filter((id) => id && !seen.has(id));
    if (ids.length) {
      ids.forEach((id) => seen.add(id));
      const have = readCovers(), now = {}, ask = [];
      for (const id of ids) { if (coverLeft(have[id]) > SOON_MS) now[id] = have[id]; else ask.push(id); }
      await send(now);
      count.file += Object.keys(now).length;
      if (ask.length && age(REST) > REST_MS) {
        const { covers, gone, ok } = await lookUp(ask, index, send);
        await send({}, gone);
        count.list += ask.filter((id) => covers[id]).length; count.gone += gone.length;
        if (!ok) fs.writeFileSync(REST, new Date().toISOString());   // browser busy or signed out: not again for 10 minutes
      }
      idle = Date.now();
    }
    // "only" makes the answer short. No "can": this must not claim scheduled jobs
    queue = [];
    try { queue = (await callWebApp({ action: "pending", only: "thumbs" }, { tries: 1 })).thumbs ?? []; } catch {}
    if (!queue.some((u) => !seen.has(idOf(u)))) await wait(ASK_MS);
  }
  if (count.file || count.list || count.gone) log(`thumbnails: ${count.file} from the last content update, ${count.list} read again, ${count.gone} without a cover on TikTok (${Math.round((Date.now() - t0) / 1000)} s)`);
}

/** Should a new run start now? (not while one runs) */
export const canStart = () => age(LOCK) > MAX_MS + 15 * 60_000;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!canStart()) process.exit(0);
  fs.rmSync(LOCK, { force: true });
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: "wx" }); } catch { process.exit(0); }
  setTimeout(() => { fs.rmSync(LOCK, { force: true }); process.exit(3); }, MAX_MS + 14 * 60_000).unref();
  try {
    await main((await callWebApp({ action: "pending", only: "thumbs" }, { tries: 2 })).thumbs ?? []);
  } catch (e) {
    log(`thumbnails: FAILED — ${e.message}`);
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
  process.exit(0);
}
