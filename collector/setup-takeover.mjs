// Sets this PC up as a collection PC that takes over when the other PC is signed out (이어받기_설정.cmd). Safe to run again.
//   node collector/setup-takeover.mjs [--check]     --check: only look, change nothing
// 1. collector\sheet-config.json is there and the dashboard answers
// 2. every country is signed in (opens the sign-in window for those that are not; a person signs in and lets Chrome save the password)
// 3. only then: the 2-minute Windows task, so this PC is never given a job it cannot do
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { spawn, spawnSync } from "node:child_process";
import { ROOT, REGIONS, PROFILE_ROOT, openProfile, signedIn, startUrl, profileInUse } from "./regions.mjs";

const LOOK = process.argv.includes("--check");
const say = (t) => console.log(t);
// let the last output and connections finish before closing
const end = async (code) => { await new Promise((ok) => setTimeout(ok, 500)); process.exit(code); };
const NAMES = { US: "미국", UK: "영국", DE: "독일" };

say("\n[1/3] 대시보드 연결 확인");
const CFG = path.join(ROOT, "collector", "sheet-config.json");
if (!fs.existsSync(CFG)) {
  say("  ✘ collector\\sheet-config.json 이 없습니다.");
  if (LOOK) await end(1);
  fs.copyFileSync(path.join(ROOT, "collector", "sheet-config.example.json"), CFG);
  say("  → 파일을 만들어 메모장으로 열었습니다. url 과 token 을 채우고 저장한 뒤 이 파일을 다시 실행하세요.");
  say("    가장 쉬운 방법: 지금 수집하는 PC의 collector\\sheet-config.json 내용을 그대로 옮기고, pcName 은 비워 둡니다.");
  say("    (이 파일은 시트에 쓸 수 있는 열쇠라 GitHub 에 올라가지 않습니다. 단체방에 올리지 마세요.)");
  spawn("notepad.exe", [CFG], { detached: true, stdio: "ignore" }).unref();
  await end(1);
}
let common, countries;
try {
  common = await import("./common.mjs");
  countries = [...new Set((await common.callWebApp({ action: "products" }, { tries: 2 })).products.map((p) => p.country))].filter((c) => REGIONS[c]);
} catch (err) {
  say(`  ✘ 연결되지 않습니다: ${err.message}`);
  say("  → collector\\sheet-config.json 의 url(…/exec 로 끝남)과 token 을 확인한 뒤 다시 실행하세요.");
  await end(1);
}
say(`  ✔ 연결됨 · 이 PC 이름: ${common.PC_NAME}`);

async function isIn(c) {
  const r = REGIONS[c];
  if (r.egoProfile) return true;
  if (!fs.existsSync(r.profile) || profileInUse(r)) return false;
  const context = await openProfile(r);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(startUrl(r), { waitUntil: "domcontentloaded", timeout: 90_000 });
    for (let i = 0; i < 4; i++) { await page.waitForTimeout(3000); if (await signedIn(page, r)) return true; }
    return false;
  } catch { return false; } finally { await context.close().catch(() => {}); }
}
say("\n[2/3] 틱톡샵 로그인 확인 (나라마다 10초쯤)");
const state = {};
for (const c of countries) {
  const look = () => common.withLock(() => isIn(c), { waitMs: 10 * 60_000 }).then((x) => x === true);
  state[c] = await look();
  if (!state[c] && !LOOK) {
    say(`  ${NAMES[c]}: 로그인이 필요합니다. 열리는 창에서 로그인하고, 비밀번호 저장을 물으면 꼭 「저장」을 누르세요.`);
    spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "login.mjs"), c], { cwd: ROOT, stdio: "inherit" });
    state[c] = await look();
  }
  say(`  ${state[c] ? "✔" : "✘"} ${NAMES[c]} ${state[c] ? "로그인됨" : "로그인 안 됨"}`);
}
await common.callWebApp({ action: "signinReport", regions: state }, { tries: 2 }).catch(() => {});
const missing = countries.filter((c) => !state[c]);
if (LOOK) await end(missing.length ? 1 : 0);
if (missing.length) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`\n  ${missing.map((c) => NAMES[c]).join("·")} 는 이 PC가 이어받아도 업데이트하지 못할 수 있습니다. 그래도 등록할까요? (Y/N) `);
  rl.close();
  if (!/^(y|ㅛ|예|네)/i.test(a.trim())) { say("  등록하지 않았습니다. 로그인한 뒤 다시 실행하세요."); await end(1); }
}

say("\n[3/3] 2분마다 확인하는 작업 등록");
const t = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "tools", "register-requests-task.ps1")], { stdio: "inherit" });
const there = spawnSync("schtasks", ["/Query", "/TN", "B팀 매출 대시보드 제품 추가 확인"], { windowsHide: true }).status === 0;
if (t.status !== 0 || !there) { say("  ✘ 작업이 등록되지 않았습니다."); await end(1); }
say("\n✔ 끝났습니다. 5분 안에 사이트의 관리자 페이지 「수집 PC 로그인」에 이 PC가 나옵니다.");
say("  다른 수집 PC의 틱톡 로그인이 풀리면, 풀린 나라를 이 PC가 이어받아 업데이트합니다 (매출 · 콘텐츠).");
say("  이 PC가 켜져 있고 Windows 에 로그인돼 있어야 합니다(화면 잠금은 괜찮음). 절전 모드로 들어가지 않게 해 주세요.");
if (!fs.existsSync(path.join(PROFILE_ROOT, "google-chrome"))) say("  (선택) 초대/수락 수 자동화도 이 PC가 하려면 로그인_구글시트.cmd 를 한 번 실행하세요.");
await end(0);
