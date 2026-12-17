// Daily TikTok Shop → Google Sheet update.
// Windows Task Scheduler "B팀 매출 대시보드 수집" runs it at 15:00 (tools\run-daily-hidden.vbs → run-daily.cmd).
//   node collector/daily.mjs              all countries, last 14 days
//   node collector/daily.mjs UK --days 30 only these countries / another window
//   node collector/daily.mjs --test-alert show the failure alert once
// The product list comes from the sheet (제품목록 tab, status 사용), so products added or removed
// on the dashboard's admin page are picked up automatically. Each country opens its own signed-in
// Chrome profile (US, UK, DE). Same day + same product is overwritten in the sheet.
import fs from "node:fs";
import path from "node:path";
import { REGIONS } from "./regions.mjs";
import { DATA, LATEST, log, toast, callWebApp, sendRows, collectRegion, withLock, runResult } from "./common.mjs";

const args = process.argv.slice(2);
if (args.includes("--test-alert")) {
  toast("매출 대시보드 자동 수집 — 알림 테스트", "자동 수집이 실패하면 이런 알림이 뜹니다. 예: 미국(Chrome) 로그인이 필요합니다 → 로그인_미국.cmd 실행");
  console.log("test alert shown");
  process.exit(0);
}
const daysIdx = args.indexOf("--days");
const DAYS = daysIdx >= 0 ? Number(args[daysIdx + 1]) : 14; // recent days get revised for a while, so re-read two weeks
const reqIdx = args.indexOf("--request"); // set when the site's '지금 업데이트' button started this run
const REQUEST_ID = reqIdx >= 0 ? args[reqIdx + 1] : null;
const only = args.filter((a, i) => /^(US|UK|DE)$/.test(a) && args[i - 1] !== "--days");

// 매일 수집할 제품: 시트의 제품목록(상태 '사용'). 시트에 닿지 않으면 regions.mjs 의 기본 목록
async function productsByCountry() {
  try {
    const res = await callWebApp({ action: "products" }, { tries: 3 });
    const by = {};
    for (const p of res.products) (by[p.country] ??= []).push(p.pid);
    return { by, from: "sheet" };
  } catch (err) {
    log(`product list from sheet failed (${err.message}) — using the built-in list`);
    return { by: Object.fromEntries(Object.entries(REGIONS).map(([k, r]) => [k, r.products])), from: "built-in" };
  }
}

const run = { started: new Date().toISOString(), days: DAYS, regions: {} };
const locked = await withLock(async () => {
  const { by, from } = await productsByCountry();
  const countries = (only.length ? only : ["US", "UK", "DE"]).filter((k) => by[k]?.length);
  log(`start: ${countries.map((k) => `${k}×${by[k].length}`).join(", ")} (list from ${from}) · last ${DAYS} days`);
  for (const key of countries) {
    const r = REGIONS[key];
    try {
      log(`${key} (${r.browserName}): collecting…`);
      const out = await collectRegion(key, by[key], DAYS);
      fs.writeFileSync(path.join(LATEST, `${key}.json`), JSON.stringify(out, null, 1));
      if (out.errors?.length) log(`${key}: Seller Center warnings: ${out.errors.join(" | ")}`);
      const sent = await sendRows(out);
      run.regions[key] = { ok: true, through: out.through, ...sent, warnings: out.errors ?? [], account: out.account ?? null };
      log(`${key}: data through ${out.through} · ${sent.rows} rows → sheet: new ${sent.inserted}, updated ${sent.updated}`);
    } catch (err) {
      run.regions[key] = { ok: false, error: err.message };
      log(`${key}: FAILED — ${err.message}`);
    }
  }
}, { waitMs: 45 * 60_000 }); // 15시 다마고치 동기화(약 20분)와 겹쳐도 기다렸다가 수집
if (locked?.busy) run.regions.ALL = { ok: false, error: "다른 수집(다마고치 동기화 등)이 45분 넘게 끝나지 않아 이번 수집을 건너뜀" };

run.ok = Object.values(run.regions).every((x) => x.ok);
run.finished = new Date().toISOString();
if (REQUEST_ID) run.request = REQUEST_ID;
fs.appendFileSync(path.join(DATA, "sync-log.jsonl"), JSON.stringify(run) + "\n");
runResult({ failed: Object.fromEntries(Object.entries(run.regions).filter(([, x]) => !x.ok).map(([k, x]) => [k, x.error])) });
log(run.ok ? "done: all countries updated" : "done with failures (see above)");
// 사이트에 결과 알림 (나라별 성공/실패 → 사이트 위쪽 알림, 버튼으로 시작했으면 그 요청을 완료 처리)
try {
  const regions = Object.fromEntries(Object.entries(run.regions).filter(([k]) => REGIONS[k]).map(([k, x]) => [k, { ok: x.ok, through: x.through ?? "", error: x.error ?? "", account: x.account ?? null }]));
  await callWebApp({ action: "runReport", kind: REQUEST_ID ? "manual" : "daily", id: REQUEST_ID, regions }, { tries: 3 });
} catch (err) {
  log(`could not report the result to the site: ${err.message}`);
}
if (!run.ok) {
  const failed = Object.entries(run.regions).filter(([, x]) => !x.ok);
  const name = (k) => REGIONS[k]?.label ?? "전체";
  const login = failed.filter(([, x]) => /로그인/.test(x.error));
  const body = failed.map(([k, x]) => `${name(k)}${REGIONS[k] ? `(${REGIONS[k].browserName})` : ""}: ${/로그인/.test(x.error) ? `로그인 필요 → 로그인_${name(k)}.cmd 실행` : x.error}`).join("\n");
  toast(`매출 대시보드 자동 수집 실패 — ${failed.map(([k]) => name(k)).join("·")}${login.length ? " (로그인 풀림)" : ""}`, body);
}
process.exit(run.ok ? 0 : 1);
