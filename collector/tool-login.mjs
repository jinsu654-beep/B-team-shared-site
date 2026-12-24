// 메일의 「로그인하기」 → 이 PC에 그 자동화의 로그인 창을 띄움 (requests.mjs 가 부름)
//   node collector/tool-login.mjs invite|tama|crm US|UK|DE <요청 id>
// (B팀 관리제품 · B팀 다마고치는 같은 브라우저를 쓰므로 login.mjs 가 맡음)
//   invite  B팀 초대 자동화의 작업기에게 창을 열게 함 (작업 중인 브라우저와 부딪히지 않게 작업기가 차례로 처리)
//   tama    다마고치 자동화는 미국·영국 로그인을 초대 자동화와 함께 씀 → 같은 방법
//   crm     설치된 Creator CRM 의 로그인 프로그램
// 로그인은 사람이 직접 함: 비밀번호·인증번호를 읽거나 입력하지 않음
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { callWebApp, log } from "./common.mjs";
import { DIRS, inviteDir, markSignedIn } from "./login-alerts.mjs";

const [tool, country, id] = process.argv.slice(2);
if (!["invite", "tama", "crm"].includes(tool) || !["US", "UK", "DE"].includes(country) || !id) { console.error("사용법: node collector/tool-login.mjs invite|tama|crm US|UK|DE <id>"); process.exit(2); }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let last = "";
async function report(status, note = "") {
  if (last === status + note) return;
  last = status + note;
  log(`${tool} ${country}: ${status}${note ? ` — ${note}` : ""}`);
  await callWebApp({ action: "toolLogin", id, status, note }, { tries: 3 }).catch((e) => log(`could not report: ${e.message}`));
}

try {
  if (tool === "crm") await crm(); else await invite();
} catch (err) { await report("failed", err.message); process.exit(1); }
process.exit(0);

async function invite() {
  const dir = inviteDir();
  if (!dir) throw new Error("이 PC에 B팀 초대 자동화가 없습니다.");
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, "tools", "config.json"), "utf8"));
  // the same call the invitation checker's own worker makes to its site
  const api = async (action, extra) => {
    const body = JSON.stringify({ token: cfg.token, action, ...extra });
    let text;
    if (cfg.apiVia === "browser") {
      const ab = (args, input) => spawnSync("agent-browser", args, { input, encoding: "utf8", shell: true, windowsHide: true, timeout: 120_000 });
      // never start this session here: without its profile it would run signed out and stop the worker
      if (!String(ab(["session", "list"]).stdout).split(/\s+/).includes(cfg.google.session)) throw new Error("B팀 초대 자동화 작업기가 꺼져 있습니다. 작업기를 켠 뒤 다시 눌러 주세요.");
      const r = ab(["--session", cfg.google.session, "eval", "--stdin"],
        `(async()=>{const r=await fetch(${JSON.stringify(cfg.siteUrl.split("?")[0])},{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:${JSON.stringify(body)}});return JSON.stringify({t:await r.text()})})()`);
      if (r.status !== 0) throw new Error("초대 자동화 사이트에 연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
      const v = JSON.parse(r.stdout.trim());
      text = (typeof v === "string" ? JSON.parse(v) : v).t;
    } else text = await (await fetch(cfg.apiUrl, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body, redirect: "follow" })).text();
    let j;
    try { j = JSON.parse(text); } catch { throw new Error("초대 자동화 사이트가 응답하지 않습니다. 잠시 뒤 다시 눌러 주세요."); }
    if (!j.ok) throw new Error(j.error);
    return j;
  };
  const browser = tool === "tama" ? "chrome" : cfg.regions[country]?.browser === "edge" ? "edge" : "chrome";
  const { id: loginId } = await api("requestLogin", { region: country, browser, host: os.hostname() });
  await report("waiting", "작업기가 로그인 창을 여는 중입니다.");
  let misses = 0;
  for (const until = Date.now() + 30 * 60_000; Date.now() < until;) {
    await sleep(6000);
    let r;
    try { r = await api("getLogin", { id: loginId }); misses = 0; } catch (err) { if (++misses >= 10) throw err; continue; }
    if (r.status === "완료") {
      // one browser profile for both tools in the US and the UK (Chrome)
      markSignedIn(browser === "chrome" && country !== "DE" ? ["invite", "tama"] : ["invite"], country);
      return report("done");
    }
    if (r.status === "실패" || r.status === "취소") throw new Error(r.msg || "로그인이 확인되지 않았습니다.");
    if (r.status === "진행") await report(/로그인 창을 열었습니다/.test(r.msg) ? "opened" : "waiting", String(r.msg || "").slice(0, 200));
  }
  throw new Error("30분 안에 로그인이 확인되지 않았습니다. 다시 눌러 주세요.");
}

async function crm() {
  const dir = DIRS.crm, tsx = path.join(dir, "node_modules", "tsx", "dist", "cli.mjs");
  if (!fs.existsSync(tsx)) throw new Error("이 PC에 Melaxin-creator-crm 수집 프로그램이 없습니다.");
  const held = (f) => { try { process.kill(Number(fs.readFileSync(path.join(dir, ".data", f), "utf8")), 0); return true; } catch { return false; } };
  if (held("login.lock")) throw new Error("다른 로그인 창이 이미 열려 있습니다. 그 창에서 먼저 로그인해 주세요.");
  for (const until = Date.now() + 45 * 60_000; held("worker.lock");) {   // a collection is using the browser
    if (Date.now() > until) throw new Error("수집이 끝나지 않아 로그인 창을 열지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
    await report("waiting", "지금 수집 중이라 끝나는 대로 로그인 창을 엽니다.");
    await sleep(5000);
  }
  const region = country === "UK" ? "GB" : country;
  const child = spawn(process.execPath, [tsx, path.join(dir, "scripts", "seller-center", "open-login.ts"), "--profile", country.toLowerCase(), "--until", region], { cwd: dir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  const read = (b) => { text += b; process.stdout.write(b); if (/Opened \d+ tab/.test(text)) report("opened"); };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  await new Promise((ok) => child.on("close", ok));
  if (!text.includes(`LOGGED_IN ${region}`)) throw new Error("로그인이 확인되지 않았습니다 (창을 닫았거나 시간이 지남). 다시 눌러 주세요.");
  markSignedIn(["crm"], country);
  await report("done");
}
