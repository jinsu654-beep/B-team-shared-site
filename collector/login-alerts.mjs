// 로그인 풀림 메일: 이 PC에서 도는 자동화 5개가 남긴 기록을 읽어, 틱톡샵 로그인이 새로 풀린 나라가 있으면
// 「<자동화 이름> <나라> 로그인 필요」 메일을 한 번 보냄 (메일은 대시보드 웹앱이 보냄: action "loginAlert").
// requests.mjs 가 2분마다 부름. 다른 자동화의 파일은 읽기만 하고 고치지 않음. 이 PC에 없는 자동화는 건너뜀.
//   dash   B팀 관리제품          data\signin-state.json (auto-run.mjs · login.mjs 가 씀)
//   invite B팀 초대 자동화       data\login-state.json
//   btama  B팀 다마고치          data\sync-log.jsonl
//   crm    Melaxin-creator-crm  .data\login-needed.json · .data\signed-out.json
//   tama   다마고치 자동화       data\sync-log.jsonl
// 같은 로그아웃으로는 한 번만 보냄. 다시 로그인된 뒤 또 풀리면 새로 보냄 (data\login-alerts.json).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ROOT } from "./regions.mjs";

const DATA = path.join(ROOT, "data");
const WORK = path.dirname(path.dirname(ROOT));                 // …\회사업무
const LOCAL = process.env.LOCALAPPDATA || "";
// 이 PC들은 적힌 자동화의 메일만 보냄 (여기 없는 PC는 5개 모두)
const MAIL_ONLY = { "DESKTOP-56NG980": ["dash"] };
export const COUNTRIES = ["US", "UK", "DE"];
const STATE = path.join(DATA, "login-alerts.json");
const SIGNIN = path.join(DATA, "signin-state.json");

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".tmp", JSON.stringify(v, null, 1)); fs.renameSync(f + ".tmp", f); };
const alive = (file) => { try { process.kill(Number(fs.readFileSync(file, "utf8")), 0); return true; } catch (e) { return e.code === "EPERM"; } };

/** The invitation checker's folder on this PC: the one whose worker is running, else the first one found. */
export function inviteDir() {
  const dirs = [path.join(WORK, "B팀 초대 자동화"), path.join(LOCAL, "TikTokInvitationChecker")].filter((d) => fs.existsSync(path.join(d, "tools", "config.json")));
  return dirs.find((d) => alive(path.join(d, "data", "worker.pid"))) ?? dirs[0] ?? null;
}
export const DIRS = {
  btama: path.join(WORK, "B팀_다마고치_사이트"),
  tama: path.join(path.dirname(WORK), "개인업무", "다마고치 자동화"),
  crm: path.join(LOCAL, "CreatorCRM"),
};

/** B팀 관리제품: remembers what a sign-in check of this PC found. */
export function saveSignin(country, ok) {
  try { writeJson(SIGNIN, { ...(readJson(SIGNIN) ?? {}), [country]: { ok, at: new Date().toISOString() } }); } catch {}
}
/** Signed in again just now: what these tools wrote down before this moment no longer counts. */
export function markSignedIn(tools, country) {
  try {
    const st = readJson(STATE) ?? {};
    st.ok ??= {};
    for (const t of tools) st.ok[`${t}|${country}`] = Date.now();
    writeJson(STATE, st);
  } catch {}
}

/** The end of a log with one JSON object per line, newest first. */
function lastLines(file, bytes = 3_000_000) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    return buf.toString("utf8").split("\n").reverse().flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const LOST = /로그인이 필요|log in to continue/i;
/** Countries whose sign-in has ended, by each tool's own records: [{ tool, country, at }] */
export function signedOutNow(dirs = { ...DIRS, invite: inviteDir(), signin: SIGNIN }) {
  const out = [];
  const add = (tool, country, at) => { if (COUNTRIES.includes(country) && !out.some((x) => x.tool === tool && x.country === country)) out.push({ tool, country, at: at || 0 }); };

  for (const [c, s] of Object.entries(readJson(dirs.signin) ?? {})) if (s.ok === false) add("dash", c, Date.parse(s.at));

  if (dirs.invite) for (const [c, s] of Object.entries(readJson(path.join(dirs.invite, "data", "login-state.json")) ?? {}))
    if (s.state === "need") add("invite", c, Date.parse(String(s.at).replace(" ", "T") + "+09:00"));

  // the newest run that says anything about the country decides
  const bruns = lastLines(path.join(dirs.btama, "data", "sync-log.jsonl"));
  for (const c of COUNTRIES) {
    const run = bruns.find((r) => r.regions?.[c]);
    if (run && !run.regions[c].ok && LOST.test(run.regions[c].error ?? "")) add("btama", c, Date.parse(run.finished));
  }

  // error: "[US] … / [GB] …"; an error without the country's name (Google, sheet) says nothing about it
  const truns = lastLines(path.join(dirs.tama, "data", "sync-log.jsonl"));
  for (const [key, c] of [["US", "US"], ["GB", "UK"]]) {
    for (const run of truns) {
      if (run.regions?.[key]) break;
      const part = String(run.error ?? "").split(/ \/ (?=\[)/).find((x) => x.startsWith(`[${key}]`));
      if (!part) continue;
      if (LOST.test(part)) add("tama", c, Date.parse(run.finished));
      break;
    }
  }

  // Spain is collected with Germany's sign-in
  for (const f of ["login-needed.json", "signed-out.json"]) {
    const s = readJson(path.join(dirs.crm, ".data", f));
    for (const r of s?.regions ?? []) add("crm", { GB: "UK", ES: "DE" }[r] ?? r, Date.parse(s.at));
  }
  return out;
}

/** Sends a mail for each tool with newly ended sign-ins. send = callWebApp */
export async function alertSignOuts(send, log, { found = signedOutNow(), stateFile = STATE, host = os.hostname() } = {}) {
  const only = MAIL_ONLY[host.toUpperCase()];
  if (only) found = found.filter((x) => only.includes(x.tool));
  const st = readJson(stateFile) ?? {};
  const ok = st.ok ?? {}, sent = st.sent ?? {};
  const need = found.filter((x) => x.at > (ok[`${x.tool}|${x.country}`] ?? 0));
  const keep = Object.fromEntries(Object.entries(sent).filter(([k]) => need.some((x) => `${x.tool}|${x.country}` === k)));
  const fresh = need.filter((x) => !keep[`${x.tool}|${x.country}`]);
  for (const tool of new Set(fresh.map((x) => x.tool))) {
    const countries = fresh.filter((x) => x.tool === tool).map((x) => x.country);
    try {
      const res = await send({ action: "loginAlert", tool, countries }, { tries: 1 });
      if (!res.sent) continue;
      for (const c of countries) keep[`${tool}|${c}`] = Date.now();
      log(`sign-in ended: ${tool} ${countries.join(", ")} → mail sent`);
    } catch (err) { log(`sign-in mail for ${tool} not sent (tried again in 2 minutes): ${err.message}`); }
  }
  if (JSON.stringify(keep) !== JSON.stringify(sent)) writeJson(stateFile, { ...(readJson(stateFile) ?? {}), sent: keep });
}
