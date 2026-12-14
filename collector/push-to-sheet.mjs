// Sends the collected Seller Center data (data/US.json, UK.json, DE.json) to the
// Google Sheet's Apps Script web app, which stores it in the 원본데이터 tab.
//   node collector/push-to-sheet.mjs            (all countries found in data/)
//   node collector/push-to-sheet.mjs US UK      (only these)
// Needs collector/sheet-config.json: { "url": "https://script.google.com/macros/s/.../exec", "token": "..." }
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, "collector", "sheet-config.json"), "utf8"));
if (!/\/exec$/.test(cfg.url ?? "")) throw new Error("sheet-config.json url must be the web app URL ending in /exec");

const countries = process.argv.slice(2).length ? process.argv.slice(2) : ["US", "UK", "DE"];
const CHUNK = 400;

async function post(payload) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      // Apps Script answers with a redirect to the result; fetch follows it.
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ token: cfg.token, ...payload }),
        redirect: "follow",
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`not JSON (HTTP ${res.status}) — is the web app shared with "Anyone"? ${text.slice(0, 120)}`);
      }
      if (json.ok) return json;
      last = json.error;
      if (!json.retry) break;
    } catch (err) {
      last = err.message;
    }
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
  throw new Error(`sheet rejected the data: ${last}`);
}

for (const c of countries) {
  const file = path.join(ROOT, "data", `${c}.json`);
  let out;
  try {
    out = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    console.log(`${c}: no ${path.relative(ROOT, file)} — skipped`);
    continue;
  }
  const products = Object.values(out.products ?? {}).map((p) => ({ pid: p.id, title: p.title, cover: p.cover ?? "" })); // 셀러센터 제품명 · 이미지
  const rows = out.rows.map((r) => ({ day: r.day, pid: r.pid, units: r.units, videos: r.videos, lives: r.lives, gmv: r.gmv }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    const res = await post({ rows: rows.slice(i, i + CHUNK), products: i === 0 ? products : [] });
    console.log(`${c}: rows ${i + 1}-${Math.min(i + CHUNK, rows.length)} → new ${res.inserted}, updated ${res.updated}, skipped ${res.skipped}, sheet total ${res.total}`);
  }
}
