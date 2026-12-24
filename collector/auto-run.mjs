// One automation run, started by collector/requests.mjs when the dashboard hands this PC a job:
//   node collector/auto-run.mjs sales|content|invites [--slot "2026-12-15 09:00"] [--request <id>]
//     --slot     a scheduled run (관리자 페이지 「자동화 일정」의 요일·시각)
//     --handover <id> --countries UK,DE   only these countries, taken over from another PC that is signed out there
//   node collector/auto-run.mjs check     only tells the dashboard which countries are signed in (an hour before a scheduled run)
//     --request  a site button (「매출 업데이트」 = UPDATE_REQUEST id, 「콘텐츠 업데이트」 = CONTENT_REQUEST id)
// 1. Checks each needed country's TikTok sign-in (its own browser profile, no window). A country that is
//    signed out is signed in with the password its browser profile saved (collector/login.mjs --auto);
//    if TikTok asks for a verification code, an admin types it on the site's admin page — unless another collection PC is on:
//    then that country is handed over to it (action "handover") and this PC runs the other countries: at once when a code or a
//    person is needed, and in any case when it is not signed in 5 minutes after the scheduled time.
//    The invitation run is handed over whole (two PCs must not write the same sheets at the same time).
// 2. Runs the job:  sales → collector/daily.mjs · content → collector/content-periods.mjs --dashboard
//                   invites → collector/invitations-weekly.mjs (needs collector\invitation-jobs.json, or data\invitation-jobs.json on this PC)
//    A country whose sign-in turns out to be gone during the run is handed over too.
// 3. Tells the dashboard the result (autoDone). Log: data\auto-run.log (+ each job's own log).
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { saveSignin } from "./login-alerts.mjs";
import { ROOT, REGIONS, GOOGLE_PROFILE, googleSignedIn, openProfile, signedIn, startUrl, profileInUse } from "./regions.mjs";
import { DATA, log, callWebApp, withLock } from "./common.mjs";

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };
const KIND = argv[0];
const SLOT = opt("slot");
const REQ = opt("request");
const TAKEN = opt("handover");   // id of the handover this run is for
const ONLY = (opt("countries") || "").split(",").filter(Boolean);
const JOBS = {
  sales: { name: "매출 자동화", script: "daily.mjs", args: REQ ? ["--request", REQ] : [], log: "sync-run.log" },
  content: { name: "콘텐츠 자동화", script: "content-periods.mjs", args: ["--dashboard"], log: "content-run.log" },
  check: { name: "로그인 확인" },
  invites: { name: "초대/수락 수 자동화", script: "invitations-weekly.mjs", args: [], log: "invitations-run.log" },
};
const job = JOBS[KIND];
if (!job) { console.error("사용법: node collector/auto-run.mjs sales|content|invites [--slot …] [--request …]"); process.exit(2); }
const report = (ok, note) => callWebApp({ action: "autoDone", kind: KIND, slot: SLOT, id: KIND === "content" ? REQ : null, req: REQ, handover: TAKEN, ok, note }, { tries: TAKEN ? 5 : 3 }).catch(() => {});

// A country that is not signed in by this time goes to another PC: 5 minutes from the scheduled time (from now for a button,
// a run taken over, or a PC that was switched on later)
const HAND_BY = (() => {
  const now = Date.now(), due = SLOT && !TAKEN ? Date.parse(SLOT.replace(" ", "T") + ":00+09:00") : NaN;
  return (now - due >= 0 && now - due < 3 * 60_000 ? due : now) + 5 * 60_000;
})();

// the same job already running on this PC (e.g. the button pressed during the scheduled run): leave it to that run
const RUN_LOCK = path.join(DATA, `auto-${KIND}.lock`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const lockedBy = () => { try { const p = Number(fs.readFileSync(RUN_LOCK, "utf8").split(" ")[0]); return p && p !== process.pid && alive(p) ? p : 0; } catch { return 0; } };
// a country taken over from another PC is not part of the run going on here: wait for that run to end
if (TAKEN && lockedBy()) {
  log(`${job.name}: 이 PC에서 같은 작업이 실행 중이라 끝난 뒤 ${ONLY.join(", ")} 를 이어받음`);
  for (const until = Date.now() + 100 * 60_000; lockedBy() && Date.now() < until;) await new Promise((ok) => setTimeout(ok, 15_000));
  if (lockedBy()) { await report(false, "이 PC의 다른 실행이 끝나지 않아 이어받지 못함"); process.exit(0); }
}
try {
  const other = Number(fs.readFileSync(RUN_LOCK, "utf8").split(" ")[0]);
  if (KIND === "check" && lockedBy()) process.exit(0);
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

// the countries of the dashboard's products
const checkList = async () => [...new Set((await callWebApp({ action: "products" }, { tries: 3 })).products.map((p) => p.country))].filter((c) => REGIONS[c]);

// 1. sign-in check (one country at a time, under the browser lock shared with the other collectors)
async function signedOut(list) {
  const out = [], known = {};
  const res = await withLock(async () => {
    for (const c of list) {
      const r = REGIONS[c];
      if (!r || r.egoProfile) continue; // ego lite profiles keep their own sign-in
      if (!fs.existsSync(r.profile)) { out.push(c); known[c] = false; continue; }
      if (profileInUse(r)) continue;
      const context = await openProfile(r);
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto(startUrl(r), { waitUntil: "domcontentloaded", timeout: 90_000 });
        await page.waitForTimeout(5000);
        known[c] = await signedIn(page, r);
        // one slow page is not a sign-out: look once more
        if (!known[c]) { await page.waitForTimeout(5000); known[c] = await signedIn(page, r); }
        if (!known[c]) out.push(c);
      } catch (err) {
        log(`${c}: 로그인 확인 실패 (${err.message}) — 그대로 진행`);
      } finally {
        await context.close().catch(() => {});
      }
    }
  }, { waitMs: 30 * 60_000 });
  if (res?.busy) log("다른 수집이 30분 넘게 브라우저를 쓰고 있어 로그인 확인을 건너뜀");
  // for the sign-out mail (login-alerts.mjs). Before a run the saved password is tried first: signed out is written down only when that failed
  for (const c of Object.keys(known)) if (known[c] || KIND === "check") saveSignin(c, known[c]);
  // shown on the admin page (수집 PC 로그인)
  if (Object.keys(known).length) await callWebApp({ action: "signinReport", regions: known }, { tries: 2 }).catch(() => {});
  return out;
}
// Sign in with the saved password. quick = another PC can do this country: do not wait for a code or a person
async function signIn(c, quick) {
  if (quick && HAND_BY - Date.now() < 15_000) { saveSignin(c, false); log(`${c}: 5분 안에 로그인되지 않아 다른 PC에 넘김`); return { ok: false, quick }; }
  const res = await callWebApp({ action: "autoLogin", country: c, kind: KIND, handover: TAKEN }, { tries: 3 }).catch((e) => ({ error: e.message }));
  quick = quick && res.backup?.length > 0;
  if (!res.id) { log(`${c}: 자동 로그인 요청 못 함 (${res.busy ? "다른 로그인 진행 중" : res.error})`); return { ok: false, quick }; }
  log(`${c}: 로그인이 풀려 저장된 비밀번호로 로그인 (${quick ? `안 되면 ${res.backup.join(", ")} 에 넘김` : "인증번호는 관리자 페이지에서"})`);
  const out = fs.openSync(path.join(DATA, `login-${c}.log`), "a");
  const lr = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "login.mjs"), c, "--request", res.id, "--auto", ...(quick ? ["--give-up", "--give-up-by", String(HAND_BY)] : [])], {
    cwd: ROOT, stdio: ["ignore", out, out], windowsHide: false, timeout: quick ? Math.max(0, HAND_BY - Date.now()) + 60_000 : 25 * 60_000,
  });
  fs.closeSync(out);
  if (lr.status !== 0) saveSignin(c, false);
  return { ok: lr.status === 0, quick };
}
// Leave these countries to another PC. → the PCs that can take them, or null when there is none
async function handOver(lost) {
  const cs = KIND === "invites" ? all : lost;   // invitations: the whole run
  const res = await callWebApp({ action: "handover", kind: KIND, slot: SLOT, id: REQ, countries: cs, lost, from: TAKEN }, { tries: 3 }).catch((e) => ({ error: e.message }));
  if (!res.id) { log(`${lost.join(", ")}: 다른 PC에 넘기지 못함 (${res.error || "켜져 있는 다른 수집 PC가 없음"})`); return null; }
  log(`${lost.join(", ")}: 로그인이 풀려 있어 ${KIND === "invites" ? "전체를 " : ""}${res.pcs.join(", ")} 에 넘김`);
  return res.pcs;
}

if (KIND === "check") {
  try {
    const out = await signedOut(await checkList());
    // the Google sign-in of the invitation run (초대/수락 수), when this PC has one
    if (fs.existsSync(GOOGLE_PROFILE)) {
      const google = await googleSignedIn();
      if (google !== null) await callWebApp({ action: "signinReport", regions: { GOOGLE: google } }, { tries: 2 }).catch(() => {});
      if (google === false) out.push("구글 시트");
    }
    log(out.length ? `로그인 확인: ${out.join(", ")} 로그인이 풀려 있음` : "로그인 확인: 모두 정상");
  } catch (err) { log(`로그인 확인 실패 — ${err.message}`); }
  cleanup();
  process.exit(0);
}

// A run by hand (no slot, no request) has nothing to hand over
const CAN_HAND = Boolean(SLOT || REQ);
let note = "", mine = [], all = [];
try {
  const list = all = (await countries()).filter((c) => REGIONS[c] && (!ONLY.length || ONLY.includes(c)));
  log(`${job.name} 시작${SLOT ? ` (일정 ${SLOT})` : REQ ? " (사이트 버튼)" : ""}${TAKEN ? " · 다른 PC에서 이어받음" : ""} · 나라 ${list.join(", ") || "없음"}`);
  const again = [];      // signed in again
  let handed = [];       // left to another PC
  const out = await signedOut(list);
  for (const c of out) {
    const r = await signIn(c, CAN_HAND);
    log(`${c}: 로그인 ${r.ok ? "완료" : "실패"}`);
    if (r.ok) again.push(c);
    else if (r.quick) {   // not quick: a person had the time to type the code; the job is tried anyway
      handed.push(c);
      if (KIND === "invites") break;   // the whole run goes: no need to try the others
    }
  }
  if (handed.length && !(await handOver(handed))) {
    // the other PC went off in the meantime: sign in the usual way, with the code typed on the admin page
    for (const c of out.filter((x) => !again.includes(x))) { const r = await signIn(c, false); log(`${c}: 로그인 ${r.ok ? "완료" : "실패 — 이 나라는 이번 실행에서 빠질 수 있음"}`); if (r.ok) again.push(c); }
    handed = [];
  }
  mine = handed.length && KIND === "invites" ? [] : list.filter((c) => !handed.includes(c));
  if (!mine.length && handed.length) {
    note = KIND === "invites" ? `${handed.join(", ")} 로그인이 풀려 전체를 다른 PC에 넘김` : `${handed.join(", ")} 는 다른 PC에 넘김`;
    log(`${job.name}: 이 PC에서 할 나라가 없음 — ${note}`);
    await report(!TAKEN, note);   // taken over and passed on again: the next PC's result counts
  } else {
    // 2. the job (it takes the browser lock itself)
    const pick = KIND === "invites" || !(ONLY.length || handed.length) ? [] : KIND === "sales" ? mine : ["--region", mine.join(",")];
    const logFile = path.join(DATA, job.log), resultFile = path.join(DATA, `auto-${KIND}-result.json`);
    fs.rmSync(resultFile, { force: true });
    const start = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    const runLog = fs.openSync(logFile, "a");
    fs.writeSync(runLog, `==== ${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })} ${job.name}${SLOT ? ` 일정 ${SLOT}` : " 사이트 버튼"}${pick.length ? ` (${mine.join(", ")})` : ""} ====\n`);
    const res = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", job.script), ...job.args, ...pick], {
      cwd: ROOT, stdio: ["ignore", runLog, runLog], windowsHide: true, timeout: 4 * 3600_000, env: { ...process.env, AUTO_RESULT: resultFile },
    });
    fs.closeSync(runLog);
    // only this run's lines (the log keeps earlier runs)
    const tail = fs.readFileSync(logFile).subarray(start).toString("utf8").trim().split(/\r?\n/);
    const bad = tail.filter((l) => /✘|FAILED|실패/.test(l)).map((l) => l.replace(/^\[[^\]]+\]\s*/, ""));
    let result = null;
    try { result = JSON.parse(fs.readFileSync(resultFile, "utf8")); } catch {}
    const failed = Object.entries(result?.failed ?? {});
    // Node on Windows sometimes crashes while closing (exit code 0xC0000409), after the job has done everything: the job's own result counts
    let ok = res.status === 0 || (res.status > 255 && result !== null && !failed.length && !result.other);
    note = ok ? `완료${again.length ? ` (로그인 다시 함: ${again.join(", ")})` : ""}` : (bad.slice(-2).join(" / ") || `종료 코드 ${res.status}`);
    // a sign-in that ended during the run (or that the check could not see)
    if (!ok && CAN_HAND) {
      // (the invitation run has no result file: look at the sign-ins again)
      const lost = KIND === "invites" ? await signedOut(list) : failed.filter(([c, why]) => REGIONS[c] && /로그인/.test(why)).map(([c]) => c);
      if (lost.length && (await handOver(lost))) {
        mine = mine.filter((c) => !lost.includes(c));
        if (KIND === "invites" || (lost.length === failed.length && !result.other)) {   // everything else went well (invitations: the next PC does it all again)
          ok = !TAKEN;
          note = `${lost.join(", ")} 는 다른 PC에 넘김`;
        }
      }
    }
    log(`${job.name} ${ok ? "완료" : "실패"} — ${note}`);
    await report(ok, note);
  }
} catch (err) {
  log(`${job.name} 실패 — ${err.message}`);
  await report(false, err.message);
} finally {
  cleanup();
}
// after the content update: videos older than its 90 days, a few products a day (content-old.mjs), in the countries this PC is
// signed in to. A process of its own, so the 「콘텐츠 업데이트」 button works while it reads
if (KIND === "content" && mine.length) {
  const out = fs.openSync(path.join(DATA, "content-old.log"), "a");
  spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "content-old.mjs"), "--due", "--max", "3", "--region", mine.join(",")], { cwd: ROOT, detached: true, windowsHide: true, stdio: ["ignore", out, out] }).unref();
}
process.exit(0);
