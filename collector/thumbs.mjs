// Video covers for the content dashboard (started by requests.mjs when the dashboard asks for some; a process of its own,
// so sign-ins and product adds never wait for it). Plain page requests, no browser.
//   · two videos at a time with a pause after each; results go to the dashboard every 15 videos
//   · keeps asking for the next ones while people are looking at the site, then stops (8 minutes at most)
//   · the cover is TikTok's small 3:4 picture (about 30 KB), the same cut the site's cards show; the full one can be 700 KB+
//   · TikTok sometimes answers without the video data. That is not "no such video": it is tried again later,
//     and after several in a row this program rests for 10 minutes instead of pushing on
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DATA, log, callWebApp } from "./common.mjs";

const LOCK = path.join(DATA, "thumbs.lock"), REST = path.join(DATA, "thumbs-rest"), MISSED = path.join(DATA, "thumbs-missed.json");
const WORKERS = 2, PAUSE_MS = 400, SEND_EVERY = 15, MAX_MS = 8 * 60_000, IDLE_MS = 90_000, ASK_MS = 15_000, REST_MS = 10 * 60_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idOf = (url) => (String(url).match(/\/video\/(\d{8,})/) || [])[1] || "";

/** Reads a TikTok video page. { cover } · { gone: true } = removed or private · { none: true } = no video data this time */
export function readCover(html, id) {
  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  let d = null;
  try { d = m && JSON.parse(m[1])?.__DEFAULT_SCOPE__?.["webapp.video-detail"]; } catch {}
  const item = d?.itemInfo?.itemStruct;
  if (item && String(item.id) === id) {   // only this video's own picture
    const v = item.video || {}, zoom = v.zoomCover || {};
    const src = [zoom["720"], zoom["480"], v.originCover, v.cover].find((u) => /^https:\/\/[^\s"'<>]+$/.test(u || ""));
    if (src) return { cover: src };
  }
  // 102xx: the video was removed, is private or under review. Other codes are TikTok's own trouble
  if (d && /^102\d\d$/.test(String(d.statusCode)) && !item?.id) return { gone: true };
  return { none: true };
}

async function look(url) {
  try {
    const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "accept-language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return { none: true };
    return readCover(await res.text(), idOf(url));
  } catch {
    return { none: true };
  }
}

async function main(first) {
  let missed = {};   // { id: runs without video data }
  try { missed = JSON.parse(fs.readFileSync(MISSED, "utf8")); } catch {}
  const t0 = Date.now(), count = { sent: 0, gone: 0, later: 0 }, tries = new Map();
  let queue = [], found = {}, failed = [], misses = 0, rest = false, sending = Promise.resolve();
  const add = (urls) => { for (const u of urls) { const id = idOf(u); if (id && !tries.has(id)) { tries.set(id, 0); queue.push(u); } } };
  // 저장이 확인된 것만 셈
  const send = () => {
    const n = Object.keys(found).length, g = failed.length, body = { action: "thumbs", thumbs: found, failed };
    if (!n && !g) return sending;
    found = {}; failed = [];
    return (sending = sending.then(() => callWebApp(body)).then(() => { count.sent += n; count.gone += g; }).catch((e) => log(`thumbnails: ${n + g} not saved — ${e.message}`)));
  };
  const worker = async () => {
    while (queue.length && !rest && Date.now() - t0 < MAX_MS) {
      const url = queue.shift(), id = idOf(url), r = await look(url);
      if (r.none) {
        tries.set(id, tries.get(id) + 1);
        if (++misses >= 5) { rest = true; break; }
        if (tries.get(id) < 2) queue.push(url);   // once more at the end of the line
        else if ((missed[id] = (missed[id] || 0) + 1) >= 3) { delete missed[id]; failed.push(id); }   // three runs without data while others work: give it a longer break
        else count.later++;
      } else {
        misses = 0;
        delete missed[id];
        if (r.cover) found[id] = r.cover; else failed.push(id);
        if (Object.keys(found).length + failed.length >= SEND_EVERY) send();
      }
      await wait(PAUSE_MS);
    }
  };
  add(first);
  let idle = Date.now();
  while (!rest && Date.now() - t0 < MAX_MS && Date.now() - idle < IDLE_MS) {
    if (queue.length) {
      await Promise.all(Array.from({ length: WORKERS }, worker));
      await send();
      idle = Date.now();
    }
    if (rest) break;
    const n = queue.length;
    // "only" makes the answer short; an older dashboard version ignores it. No "can": this must not claim scheduled jobs
    try { add((await callWebApp({ action: "pending", only: "thumbs" }, { tries: 1 })).thumbs ?? []); } catch {}
    if (queue.length === n) await wait(ASK_MS);
  }
  await send();
  fs.writeFileSync(MISSED, JSON.stringify(Object.fromEntries(Object.entries(missed).slice(-500))));
  if (rest) fs.writeFileSync(REST, new Date().toISOString());
  if (count.sent || count.gone || count.later || rest) log(`thumbnails: ${count.sent} sent, ${count.gone} removed or private${count.later ? `, ${count.later} later` : ""}${rest ? " · TikTok gave no video data several times in a row → resting 10 minutes" : ""} (${Math.round((Date.now() - t0) / 1000)} s)`);
}

/** Should a new run start now? (not while one runs or rests) */
export function canStart() {
  const age = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs; } catch { return Infinity; } };
  return age(LOCK) > MAX_MS + 3 * 60_000 && age(REST) > REST_MS;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!canStart()) process.exit(0);
  fs.rmSync(LOCK, { force: true });
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: "wx" }); } catch { process.exit(0); }
  setTimeout(() => { fs.rmSync(LOCK, { force: true }); process.exit(3); }, MAX_MS + 2 * 60_000).unref();
  try {
    await main((await callWebApp({ action: "pending", only: "thumbs" }, { tries: 2 })).thumbs ?? []);
  } catch (e) {
    log(`thumbnails: FAILED — ${e.message}`);
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
  process.exit(0);
}
