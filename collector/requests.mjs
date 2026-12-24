// Requests from the dashboard site, checked every 2 minutes by Windows Task Scheduler
// "B팀 매출 대시보드 제품 추가 확인" (tools\run-requests-hidden.vbs → run-requests.cmd):
//   1. products added on the admin page ('수집 대기') → read the last 90 days, send them, report done
//      (the sheet then makes the product tab and the site shows it)
//   2. the site's 「매출 업데이트」 / 「콘텐츠 업데이트」 buttons and the admin page's 자동화 일정 (요일·시각):
//      the dashboard hands each job to one PC → collector/auto-run.mjs (checks sign-ins, signs in with the saved
//      password if needed, runs daily.mjs / content-periods.mjs / invitations-weekly.mjs, reports the result)
//      · a product's 콘텐츠 기준 changed on the admin page → content-periods.mjs --dashboard --saved --pids … (sends the newest
//        saved video list again with the new minimums; TikTok is not read)
//      · a country another PC could not update because its TikTok sign-in had ended → auto-run.mjs --handover … (that country only)
//      · an hour before a scheduled run → auto-run.mjs check (are the sign-ins still good? shown on the admin page)
//   3. the site's '로그인 창 열기' button → open that country's sign-in window on this PC (collector/login.mjs);
//      after the sign-in, login.mjs updates that country and tells the site
//      · the 「로그인하기」 button of a sign-out mail, for the other automations → collector/tool-login.mjs
//      · the sign-out mails themselves (all five automations of this PC) → collector/login-alerts.mjs
//   4. video thumbnails the content dashboard is missing → collector/thumbs.mjs reads each TikTok video page's cover image and sends it
//      (TikTok does not give covers to Google's servers, so this PC fetches them)
// With nothing to do it exits at once and prints nothing.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { ROOT, REGIONS, PROFILE_ROOT } from "./regions.mjs";
import { canStart } from "./thumbs.mjs";
import { alertSignOuts } from "./login-alerts.mjs";
import { DATA, LATEST, VERSION, log, toast, callWebApp, sendRows, collectRegion, withLock, LoginNeeded } from "./common.mjs";

let pending, days, update, logins, thumbs, auto, contentReq, invitesReq, resend, scheduleOn, handover, checkSignin, toolLogins, canAlert;
// jobs this PC can run: sales and content always; invites only with its job list and the Google sign-in it writes with
// takeover: this PC knows how to take over a country from another PC, and to hand one over
const CAN = ["sales", "content", "resend", "takeover"];
// (the job list: data\invitation-jobs.json on this PC, or the team's shared collector\invitation-jobs.json)
if ([path.join(DATA, "invitation-jobs.json"), path.join(ROOT, "collector", "invitation-jobs.json")].some((f) => fs.existsSync(f)) && fs.existsSync(path.join(PROFILE_ROOT, "google-chrome"))) CAN.push("invites");
try {
  const res = await callWebApp({ action: "pending", can: CAN, ver: VERSION }, { tries: 2 });
  pending = res.pending ?? [];
  days = res.days ?? 90;
  update = res.update ?? null;
  logins = res.logins ?? [];
  thumbs = res.thumbs ?? [];
  auto = res.auto ?? [];
  contentReq = res.content ?? null;
  invitesReq = res.invites ?? null;
  resend = res.resend ?? [];
  handover = res.handover ?? [];
  checkSignin = res.checkSignin === true;
  toolLogins = res.toolLogins ?? [];
  canAlert = res.loginAlerts === true; // the dashboard can send the mails (from this version on)
  scheduleOn = Array.isArray(res.auto); // the dashboard runs the schedule (관리자 「자동화 일정」)
} catch (err) {
  // The PC may be offline for a moment; the next run (2 minutes later) tries again.
  process.exit(0);
}
// The schedule now lives on the dashboard: the old fixed-time Windows tasks would run the same jobs again
if (scheduleOn) retireFixedTasks();
// scheduled runs and the content button: each in its own process (a run takes minutes; this check repeats every 2 minutes)
for (const a of auto) { log(`schedule: ${a.kind} ${a.slot} → auto-run`); startAutoRun([a.kind, "--slot", a.slot]); }
if (contentReq) { log(`content update requested on the site by ${contentReq.by} → auto-run`); startAutoRun(["content", "--request", contentReq.id]); }
if (invitesReq) { log(`invitation update requested by ${invitesReq.by} → auto-run`); startAutoRun(["invites", "--request", invitesReq.id]); }
for (const h of handover) {
  log(`taking over ${h.kind} ${h.countries.join(", ")} from another PC → auto-run`);
  startAutoRun([h.kind, "--handover", h.id, "--countries", h.countries.join(","), ...(h.slot ? ["--slot", h.slot] : []), ...(h.reqId ? ["--request", h.reqId] : [])]);
}
if (checkSignin && !auto.length) startAutoRun(["check"]);
if (resend.length) {
  log(`content minimums changed for ${resend.join(", ")} → sending the saved lists again`);
  const out = fs.openSync(path.join(DATA, "content-run.log"), "a");
  spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "content-periods.mjs"), "--dashboard", "--saved", "--pids", resend.join(",")], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true }).unref();
}
for (const t of toolLogins) {
  log(`sign-in window requested by ${t.by} → ${t.tool} ${t.country}`);
  // reported first: a request the site still shows as new would be opened again 2 minutes later
  try { await callWebApp({ action: "toolLogin", id: t.id, status: "waiting", note: "" }, { tries: 3 }); } catch { continue; }
  const out = fs.openSync(path.join(DATA, "tool-login.log"), "a");
  spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "tool-login.mjs"), t.tool, t.country, t.id], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true }).unref();
}
if (canAlert) await alertSignOuts(callWebApp, log).catch((err) => log(`sign-in mails: ${err.message}`));
if (!pending.length && !update && !logins.length && !thumbs.length) process.exit(0);

// ---- 3. sign-in windows asked for on the site (opened first: someone may be waiting at the PC) ----
for (const req of logins) {
  const r = REGIONS[req.country];
  if (!r) continue;
  const auto = req.mode === "auto" && !r.egoProfile; // '사이트에서 로그인': saved password + code typed on the site
  log(`sign-in ${auto ? "from the site" : "window"} requested by ${req.by} → ${req.country} (${r.browserName})`);
  await callWebApp({ action: "loginStatus", country: req.country, id: req.id, status: auto ? "signing" : "opened" }).catch(() => {});
  // A separate process, so this 2-minute check is not held up while someone signs in (up to 20 minutes).
  const out = fs.openSync(path.join(DATA, `login-${req.country}.log`), "a");
  const child = spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "login.mjs"), req.country, "--request", req.id, ...(auto ? ["--auto"] : [])], {
    cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: false,
  });
  child.unref();
}
// ---- 4. video thumbnails: in a process of their own, so the next 2-minute checks go on meanwhile ----
if (thumbs.length && canStart()) {
  const out = fs.openSync(path.join(DATA, "thumbs.log"), "a");
  spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "thumbs.mjs")], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true }).unref();
}
if (!pending.length && !update) process.exit(0);

// ---- 1. new products ----
if (pending.length) {
  await withLock(async () => {
    log(`new products waiting: ${pending.map((p) => `${p.country} ${p.pid}`).join(", ")} · last ${days} days`);
    const by = {};
    for (const p of pending) (by[p.country] ??= []).push(p.pid);
    for (const [key, pids] of Object.entries(by)) {
      const r = REGIONS[key];
      if (!r) continue;
      try {
        log(`${key} (${r.browserName}): collecting ${pids.length} new product(s)…`);
        const out = await collectRegion(key, pids, days);
        fs.writeFileSync(path.join(LATEST, `${key}-new.json`), JSON.stringify(out, null, 1));
        const found = pids.filter((pid) => out.products?.[pid]);
        const missing = pids.filter((pid) => !out.products?.[pid]);
        if (found.length) {
          const sent = await sendRows(out, found);
          log(`${key}: ${found.length} found · ${sent.rows} rows → sheet: new ${sent.inserted}, updated ${sent.updated}`);
        }
        for (const pid of found) {
          await callWebApp({ action: "done", pid, ok: true, title: out.products[pid].title ?? "", cover: out.products[pid].cover ?? "" });
          log(`${key} ${pid}: done (${out.products[pid].title ?? ""})`);
        }
        for (const pid of missing) {
          const error = `${r.label} 상점에서 최근 ${days}일 동안 이 PID의 판매·콘텐츠 기록을 찾지 못했습니다. PID와 국가를 확인해 주세요.`;
          await callWebApp({ action: "done", pid, ok: false, error });
          log(`${key} ${pid}: not found in the shop`);
        }
      } catch (err) {
        log(`${key}: FAILED — ${err.message}`);
        const error = err instanceof LoginNeeded ? `수집 PC의 ${r.label}(${r.browserName}) 로그인이 풀렸습니다. 로그인_${r.label}.cmd 로 다시 로그인한 뒤 '다시 수집'을 눌러 주세요.` : err.message;
        for (const pid of pids) await callWebApp({ action: "done", pid, ok: false, error }).catch(() => {});
        toast(`매출 대시보드 제품 추가 실패 — ${r.label}`, error);
      }
    }
    fs.appendFileSync(path.join(DATA, "sync-log.jsonl"), JSON.stringify({ kind: "new-products", at: new Date().toISOString(), pending }) + "\n");
  });
  // If the daily run is busy, the products stay '수집 대기' and the next run picks them up.
}

// ---- 2. 「매출 업데이트」 button: sign-in check + daily.mjs (which reports the result for this request id) ----
if (update) {
  log(`sales update requested on the site by ${update.by} → auto-run`);
  await callWebApp({ action: "updateStarted", id: update.id }).catch(() => {});
  startAutoRun(["sales", "--request", update.id]);
}
process.exit(0);

function startAutoRun(args) {
  const out = fs.openSync(path.join(DATA, "auto-run.log"), "a");
  const child = spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "auto-run.mjs"), ...args], {
    cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true,
  });
  child.unref();
}

// once per PC: remove the fixed-time tasks the dashboard schedule replaces (매출 15:00 · 콘텐츠 · 초대장 주간)
function retireFixedTasks() {
  const mark = path.join(DATA, "fixed-tasks-retired");
  if (fs.existsSync(mark)) return;
  const names = ["B팀 매출 대시보드 수집", "B팀 콘텐츠 기간별 정리", "B팀 초대장 주간"];
  const gone = [];
  for (const n of names) {
    const q = spawnSync("schtasks", ["/Query", "/TN", n], { windowsHide: true });
    if (q.status !== 0) continue;
    const d = spawnSync("schtasks", ["/Delete", "/TN", n, "/F"], { windowsHide: true });
    if (d.status === 0) gone.push(n);
  }
  fs.writeFileSync(mark, `${new Date().toISOString()} ${gone.join(", ")}\n`);
  log(`schedule moved to the dashboard (관리자 「자동화 일정」) — removed fixed tasks: ${gone.join(", ") || "none"}`);
}
