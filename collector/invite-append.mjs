// Adds invitations from a saved invitations.mjs result (data\invitations\*.tsv) to the product's
// invitation tab through the dashboard web app (collector/sheet-config.json) — no Google sign-in needed.
//
//   node collector/invite-append.mjs --pid 1729718097057910811 --tsv data\invitations\US-1729718097057910811-….tsv
//
// Only invitations (캠페인 명, column D) the tab doesn't have yet are added, below the tab's last row (A~J).
// Invitations already in the tab and every other column stay as they are, so it is safe to run again.
// Typical use: bring in expired (completed) invitations:
//   node collector/invitations.mjs --region US --product-id <PID> --no-push      (all statuses)
//   node collector/invite-append.mjs --pid <PID> --tsv <the .tsv it printed>
import fs from "node:fs";
import path from "node:path";
import { callWebApp, log } from "./common.mjs";

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };
const PID = String(opt("pid") || "").replace(/\D/g, "");
const TSV = opt("tsv");
if (!/^\d{15,22}$/.test(PID) || !TSV || !fs.existsSync(TSV)) {
  console.error("사용법: node collector/invite-append.mjs --pid <제품 ID> --tsv data\\invitations\\<파일>.tsv");
  process.exit(2);
}
const lines = fs.readFileSync(path.resolve(TSV), "utf8").split(/\r?\n/).filter((l) => l.trim());
const rows = lines.slice(1).map((l) => l.split("\t").slice(0, 10));
log(`${path.basename(TSV)}: ${rows.length}행, 캠페인 ${new Set(rows.map((r) => r[3])).size}개`);
// one call per ~4,000 rows keeps each request small; the web app skips campaigns already in the tab
const byCampaign = new Map();
for (const r of rows) byCampaign.set(r[3], [...(byCampaign.get(r[3]) || []), r]);
let part = [], total = { rows: 0, campaigns: 0 };
const send = async () => {
  if (!part.length) return;
  const res = await callWebApp({ action: "inviteAppend", pid: PID, rows: part });
  total.rows += res.rows; total.campaigns += res.campaigns;
  log(`  → '${res.tab}' ${res.from}행부터 캠페인 ${res.campaigns}개 ${res.rows}행 추가 (이미 있는 캠페인 ${res.skipped}개 건너뜀)`);
  part = [];
};
for (const group of byCampaign.values()) {
  if (part.length && part.length + group.length > 4000) await send();
  part.push(...group);
}
await send();
log(`✔ 완료: 캠페인 ${total.campaigns}개 · ${total.rows}행 추가`);
