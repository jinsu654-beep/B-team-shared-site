// One automation run, started by collector/requests.mjs when the dashboard hands this PC a job:
//   node collector/auto-run.mjs sales|content|invites [--slot "2026-12-15 09:00"] [--request <id>]
//     --slot     a scheduled run (관리자 페이지 「자동화 일정」의 요일·시각)
//     --request  a site button (「매출 업데이트」 = UPDATE_REQUEST id, 「콘텐츠 업데이트」 = CONTENT_REQUEST id)
// 1. Checks each needed country's TikTok sign-in (its own browser profile, no window). A country that is
//    signed out is signed in with the password its browser profile saved (collector/login.mjs --auto);
//    if TikTok asks for a verification code, an admin types it on the site's admin page.
// 2. Runs the job:  sales → collector/daily.mjs · content → collector/content-periods.mjs --dashboard
//                   invites → collector/invitations-weekly.mjs (needs collector\invitation-jobs.json, or data\invitation-jobs.json on this PC)
// 3. Tells the dashboard the result (autoDone). Log: data\auto-run.log (+ each job's own log).
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { ROOT, REGIONS, openProfile, signedIn, startUrl, profileInUse } from "./regions.mjs";
import { DATA, log, callWebApp, withLock } from "./common.mjs";

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };
const KIND = argv[0];
const SLOT = opt("slot");
const REQ = opt("request");
const JOBS = {
  sales: { name: "매출 자동화", script: "daily.mjs", args: REQ ? ["--request", REQ] : [], log: "sync-run.log" },
  content: { name: "콘텐츠 자동화", script: "content-periods.mjs", args: ["--dashboard"], log: "content-run.log" },
  invites: { name: "초대/수락 수 자동화", script: "invitations-weekly.mjs", args: [], log: "invitations-run.log" },
};
const job = JOBS[KIND];
if (!job) { console.error("사용법: node collector/auto-run.mjs sales|content|invites [--slot …] [--request …]"); process.exit(2); }
const report = (ok, note) => callWebApp({ action: "autoDone", kind: KIND, slot: SLOT, id: KIND === "content" ? REQ : null, ok, note }, { tries: 3 }).catch(() => {});

// the same job already running on this PC (e.g. the button pressed during the scheduled run): leave it to that run
const RUN_LOCK = path.join(DATA, `auto-${KIND}.lock`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
try {
  const other = Number(fs.readFileSync(RUN_LOCK, "utf8").split(" ")[0]);
  if (other && other !== process.pid && alive(other)) {
    log(`${job.name}: 이미 실행 중 (pid ${other}) — 이번 요청은 그 실행 결과로 대신함`);
    await report(true, "이미 실행 중인 같은 작업이 있어 그 결과로 대신함");
    process.exit(0);
  }
} catch {}
fs.writeFileSync(RUN_LOCK, `${process.pid} ${new Date().toISOString()}`);
const cleanup = () => { try { if (fs.readFileSync(RUN_LOCK, "utf8").startsWith(`${process.pid} `)) fs.rmSync(RUN_LOCK); } catch {} };

async function countries() {
  if (KIND === "sales") return [...new Set((await callWebApp({ action: "products" }, { tries: 3 })).products.map((p) => p.country))];
  if (KIND === "content") return [...new Set(((await callWebApp({ action: "contentJobs" }, { tries: 3 })).jobs || []).map((j) => String(j.region).toUpperCase()))];
  const file = [path.join(ROOT, "data", "invitation-jobs.json"), path.join(ROOT, "collector", "invitation-jobs.json")].find((f) => fs.existsSync(f));
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  return [...new Set((cfg.jobs || []).map((j) => String(j.region || "US").toUpperCase()))];
}

// 1. sign-in check (one country at a time, under the browser lock shared with the other collectors)
async function signedOut(list) {
  const out = [];
  const res = await withLock(async () => {
    for (const c of list) {
      const r = REGIONS[c];
      if (!r || r.egoProfile) continue; // ego lite profiles keep their own sign-in
      if (!fs.existsSync(r.profile)) { out.push(c); continue; }
      if (profileInUse(r)) continue;
      const context = await openProfile(r);
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto(startUrl(r), { waitUntil: "domcontentloaded", timeout: 90_000 });
        await page.waitForTimeout(5000);
        if (!(await signedIn(page, r))) out.push(c);
      } catch (err) {
        log(`${c}: 로그인 확인 실패 (${err.message}) — 그대로 진행`);
      } finally {
        await context.close().catch(() => {});
      }
    }
  }, { waitMs: 30 * 60_000 });
  if (res?.busy) log("다른 수집이 30분 넘게 브라우저를 쓰고 있어 로그인 확인을 건너뜀");
  return out;
}

let note = "";
try {
  const list = (await countries()).filter((c) => REGIONS[c]);
  log(`${job.name} 시작${SLOT ? ` (일정 ${SLOT})` : REQ ? " (사이트 버튼)" : ""} · 나라 ${list.join(", ") || "없음"}`);
  const out = await signedOut(list);
  for (const c of out) {
    const res = await callWebApp({ action: "autoLogin", country: c, kind: KIND }, { tries: 3 }).catch((e) => ({ error: e.message }));
    if (!res.id) { log(`${c}: 자동 로그인 요청 못 함 (${res.busy ? "다른 로그인 진행 중" : res.error})`); continue; }
    log(`${c}: 로그인이 풀려 저장된 비밀번호로 로그인 (인증번호는 관리자 페이지에서)`);
    const lr = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "login.mjs"), c, "--request", res.id, "--auto"], {
      cwd: ROOT, stdio: ["ignore", fs.openSync(path.join(DATA, `login-${c}.log`), "a"), fs.openSync(path.join(DATA, `login-${c}.log`), "a")],
      windowsHide: false, timeout: 25 * 60_000,
    });
    log(`${c}: 로그인 ${lr.status === 0 ? "완료" : "실패 — 이 나라는 이번 실행에서 빠질 수 있음"}`);
  }
  // 2. the job (it takes the browser lock itself)
  const logFile = path.join(DATA, job.log);
  const start = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
  const runLog = fs.openSync(logFile, "a");
  fs.writeSync(runLog, `==== ${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })} ${job.name}${SLOT ? ` 일정 ${SLOT}` : " 사이트 버튼"} ====\n`);
  const res = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", job.script), ...job.args], {
    cwd: ROOT, stdio: ["ignore", runLog, runLog], windowsHide: true, timeout: 4 * 3600_000,
  });
  fs.closeSync(runLog);
  // only this run's lines (the log keeps earlier runs)
  const tail = fs.readFileSync(logFile).subarray(start).toString("utf8").trim().split(/\r?\n/);
  const bad = tail.filter((l) => /✘|FAILED|실패/.test(l)).map((l) => l.replace(/^\[[^\]]+\]\s*/, ""));
  note = res.status === 0 ? `완료${out.length ? ` (로그인 다시 함: ${out.join(", ")})` : ""}` : (bad.slice(-2).join(" / ") || `종료 코드 ${res.status}`);
  log(`${job.name} ${res.status === 0 ? "완료" : "실패"} — ${note}`);
  await report(res.status === 0, note);
} catch (err) {
  log(`${job.name} 실패 — ${err.message}`);
  await report(false, err.message);
} finally {
  cleanup();
}
// after the content update: videos older than its 90 days, a few products a day (content-old.mjs). A process of its own,
// so the 「콘텐츠 업데이트」 button works while it reads
if (KIND === "content") {
  const out = fs.openSync(path.join(DATA, "content-old.log"), "a");
  spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "content-old.mjs"), "--due", "--max", "3"], { cwd: ROOT, detached: true, windowsHide: true, stdio: ["ignore", out, out] }).unref();
}
process.exit(0);
