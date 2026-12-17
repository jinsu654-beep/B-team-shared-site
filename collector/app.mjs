// 「B팀 관리제품 자동화」 — the program window for the collection PCs (tools\run-app-hidden.vbs, desktop shortcut).
//   node collector/app.mjs [--no-window]
// A small web page on this PC only (127.0.0.1), shown in a Chrome window without tabs. It starts nothing by itself: the automation is
// the 2-minute Windows task (collector/requests.mjs), which goes on when this window is closed. The window shows both PCs (from the
// dashboard: action "appStatus") and does, on a click:
//   먼저 실행 (appMain) · 지금 실행 (appRun) · sign-in windows on this PC · the Windows task on/off · git update
// Every call needs the key made at each start (in the window's address, after #), so other web pages cannot use it.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { ROOT, REGIONS, GOOGLE_PROFILE, loginMarker, profileInUse } from "./regions.mjs";

const DATA = path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });
const STATE = path.join(DATA, "app.json");
const TASK = "B팀 매출 대시보드 제품 추가 확인";
const SITE = "https://script.google.com/a/macros/brand501.com/s/AKfycbxym37fgqMgIY51zP-x1r2Myijnf0jvC1VNWHh0sWKVBD5SAAcq348HfA7vmBucnNZw/exec";
const BRANCH = "origin/seorin/work";
const NO_WINDOW = process.argv.includes("--no-window");
const IDLE_MS = 6 * 60_000; // the page asks every few seconds (once a minute when minimized): no page for this long = closed
const say = (t) => console.log(`[${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}] ${t}`);

function openWindow(port, key) {
  if (NO_WINDOW) return;
  const url = `http://127.0.0.1:${port}/#${key}`;
  const chrome = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean)
    .map((d) => path.join(d, "Google", "Chrome", "Application", "chrome.exe")).find((f) => fs.existsSync(f));
  if (chrome) spawn(chrome, [`--app=${url}`, "--window-size=1060,860"], { detached: true, stdio: "ignore" }).unref();
  else spawn("rundll32", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
}
// already running: only show the window again
try {
  const old = JSON.parse(fs.readFileSync(STATE, "utf8"));
  const r = await fetch(`http://127.0.0.1:${old.port}/api/ping`, { headers: { "x-key": old.key }, signal: AbortSignal.timeout(2000) });
  if (r.ok) { openWindow(old.port, old.key); await new Promise((ok) => setTimeout(ok, 500)); process.exit(0); }
} catch {}

// ---- the dashboard ----
let common = null, commonError = "";
try { common = await import("./common.mjs"); } catch (err) {
  commonError = fs.existsSync(path.join(ROOT, "collector", "sheet-config.json")) ? err.message : "연결 정보(collector\\sheet-config.json)가 없습니다. 이어받기_설정.cmd 를 먼저 실행하세요.";
}
let remote = null, remoteError = commonError, remoteAt = 0, asking = null;
function ask(payload = { action: "appStatus" }, tries = 2) {
  if (!common) return Promise.reject(new Error(commonError));
  return common.callWebApp(payload, { tries }).then((r) => {
    // an older site does not know this request and answers it like an empty save (with a log line): ask it only every 5 minutes
    if (!r.status) throw Object.assign(new Error("사이트가 아직 이전 버전이라 이 프로그램과 연결되지 않습니다. 사이트를 새 버전으로 배포하면 저절로 연결됩니다."), { old: true });
    remote = r; remoteError = ""; remoteAt = Date.now();
    return r;
  });
}
function refresh() {
  if (asking || Date.now() - remoteAt < 15_000) return;
  asking = ask().catch((err) => { remoteError = err.message.replace(/^sheet: /, ""); remoteAt = Date.now() + (err.old ? 5 * 60_000 : -5000); }).finally(() => { asking = null; });
}

// ---- this PC ----
const run = (cmd, args, opt = {}) => new Promise((ok) => execFile(cmd, args, { cwd: ROOT, windowsHide: true, timeout: 120_000, encoding: "utf8", ...opt },
  (err, out, errOut) => ok({ ok: !err, out: String(out || "").trim(), err: String(errOut || err?.message || "").trim() })));
const ps = (script) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
  Buffer.from(`$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`, "utf16le").toString("base64")]);
let task = { state: "확인 중" }, taskAt = 0;
async function readTask() {
  const r = await ps(`$t=Get-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue; if($t){ @{ on=($t.Settings.Enabled); args=($t.Actions[0].Arguments) } | ConvertTo-Json -Compress } else { 'none' }`);
  if (!r.ok) task = { state: "알 수 없음" };
  else if (r.out === "none") task = { state: "없음" };
  else {
    try { const t = JSON.parse(r.out); task = { state: t.on ? "켜짐" : "꺼짐", here: String(t.args).toLowerCase().includes((ROOT + path.sep).toLowerCase()) }; }
    catch { task = { state: "알 수 없음" }; }
  }
  taskAt = Date.now();
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const locked = (name) => { try { const p = Number(fs.readFileSync(path.join(DATA, name), "utf8").split(" ")[0]); return p > 0 && alive(p); } catch { return false; } };
const working = () => ["sales", "content", "invites"].filter((k) => locked(`auto-${k}.lock`));
function lastLines(n = 40) {
  try {
    const f = path.join(DATA, "auto-run.log"), size = fs.statSync(f).size, fd = fs.openSync(f, "r"), buf = Buffer.alloc(Math.min(size, 24_000));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    fs.closeSync(fd);
    return buf.toString("utf8").split(/\r?\n/).filter((l) => l.startsWith("[")).slice(-n);
  } catch { return []; }
}
// the 2-minute task at once, so a button does not wait for it
const poke = () => (process.env.APP_TEST ? Promise.resolve() : run("schtasks", ["/Run", "/TN", TASK]));

// one sign-in window at a time
let login = null, message = null;
function startLogin(what) {
  if (login) throw new Error("이미 로그인 창이 열려 있습니다. 그 창을 먼저 끝내 주세요.");
  const r = Object.hasOwn(REGIONS, what) ? REGIONS[what] : null;
  if (what !== "GOOGLE" && !r) throw new Error("나라를 알 수 없습니다.");
  const label = r ? r.label : "구글 시트";
  if (r && fs.existsSync(loginMarker(what)) && Date.now() - fs.statSync(loginMarker(what)).mtimeMs < 5 * 60_000) throw new Error(`${label} 로그인 창이 이미 열려 있습니다.`);
  if (r ? profileInUse(r) : working().includes("invites") || locked("auto-check.lock")) throw new Error(`지금 자동화가 ${label} 브라우저를 쓰고 있습니다. 끝난 뒤 다시 눌러 주세요.`);
  const logFile = path.join(DATA, `login-${what}.log`), start = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
  const out = fs.openSync(logFile, "a");
  const child = spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", r ? "login.mjs" : "login-google.mjs"), ...(r ? [what] : [])], { cwd: ROOT, stdio: ["ignore", out, out], windowsHide: true });
  fs.closeSync(out);
  login = { what, label, at: Date.now() };
  child.on("error", () => { login = null; });
  child.on("exit", async (code) => {
    // (Node on Windows sometimes crashes while closing, after the sign-in was confirmed: then its own ✔ line counts)
    let done = code === 0;
    if (code > 255 || code === null) try { done = fs.readFileSync(logFile).subarray(start).toString("utf8").includes("✔"); } catch {}
    message = done ? { ok: true, text: `${label} 로그인을 확인했습니다.` } : { ok: false, text: `${label} 로그인이 확인되지 않았습니다. 다시 눌러 주세요.` };
    login = null;
    if (!common) return;
    await common.callWebApp({ action: "signinReport", regions: { [what]: done } }, { tries: 3 }).catch(() => {});
    if (what === "GOOGLE") await poke(); // this PC can do the invitation run now: tell the dashboard
    remoteAt = 0;
  });
}

// ---- new version ----
const version = { now: common?.VERSION || "", behind: null, at: 0 };
const hasGit = () => fs.existsSync(path.join(ROOT, ".git"));
async function checkVersion() {
  version.at = Date.now();
  if (!hasGit()) return;
  await run("git", ["fetch", "-q", "origin"]);
  const r = await run("git", ["rev-list", "--count", `HEAD..${BRANCH}`]);
  version.behind = r.ok ? Number(r.out) : null;
}
async function update() {
  if (!hasGit()) throw new Error("git 으로 받은 폴더가 아니라 여기서는 새 버전을 받을 수 없습니다.");
  if (working().length || login) throw new Error("지금 자동화나 로그인이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.");
  const f = await run("git", ["fetch", "-q", "origin"]);
  if (!f.ok) throw new Error("새 버전을 확인하지 못했습니다. 인터넷 연결과 GitHub 로그인을 확인해 주세요.");
  const before = (await run("git", ["rev-parse", "HEAD"])).out;
  // only forward: never mixes with, or throws away, changes made on this PC
  const m = await run("git", ["merge", "--ff-only", BRANCH]);
  if (!m.ok) throw new Error("이 컴퓨터에서 고친 내용이 있어 자동으로 받지 못했습니다. Claude 에게 「origin/seorin/work 를 합쳐 줘」라고 해 주세요.");
  const after = (await run("git", ["rev-parse", "HEAD"])).out;
  version.behind = 0;
  if (before === after) return "이미 최신 버전입니다.";
  const files = (await run("git", ["diff", "--name-only", before, after])).out;
  if (/^package(-lock)?\.json$/m.test(files)) {
    const n = await run("cmd", ["/c", "npm install --no-fund --no-audit"], { timeout: 10 * 60_000 });
    if (!n.ok) throw new Error("새 버전은 받았지만 패키지를 설치하지 못했습니다. 폴더에서 npm install 을 실행해 주세요.");
  }
  // start again with the new program on the same address, so the open window goes on
  setTimeout(() => {
    server.close();
    server.closeAllConnections();
    spawn(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "app.mjs"), "--no-window"],
      { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, APP_PORT: String(port), APP_KEY: key } }).unref();
    setTimeout(() => process.exit(0), 300);
  }, 800);
  return "새 버전을 받았습니다. 프로그램을 다시 시작합니다.";
}

// ---- actions from the window ----
const ACTIONS = {
  main: async ({ pc }) => { await ask({ action: "appMain", name: String(pc || "") }, 3); await poke(); return `이제 ${pc} 가 자동화를 먼저 실행합니다.`; },
  run: async ({ kind }) => { await ask({ action: "appRun", kind: String(kind || "") }, 3); await poke(); return "실행을 요청했습니다. 2분 안에 시작합니다."; },
  login: async ({ what }) => { startLogin(String(what || "")); return "로그인 창을 열었습니다. 로그인하고 비밀번호 저장을 물으면 「저장」을 누르세요."; },
  check: async () => {
    if (working().length || login || locked("auto-check.lock")) throw new Error("지금 자동화나 로그인이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.");
    const r = await run(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "auto-run.mjs"), "check"], { timeout: 35 * 60_000 });
    remoteAt = 0;
    // its own last line counts, not the exit code: Node on Windows sometimes crashes while closing, after everything is done
    const line = r.out.split(/\r?\n/).filter((l) => l.includes("로그인 확인")).pop();
    if (!line || line.includes("로그인 확인 실패")) throw new Error("로그인을 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
    return line.replace(/^\[[^\]]+\]\s*/, "");
  },
  task: async ({ on }) => {
    if (on && (task.state === "없음" || !task.here)) await ps(`& '${path.join(ROOT, "tools", "register-requests-task.ps1").replace(/'/g, "''")}'`);
    else await ps(`${on ? "Enable" : "Disable"}-ScheduledTask -TaskName '${TASK}' | Out-Null`);
    await readTask();
    if ((task.state === "켜짐") !== Boolean(on)) throw new Error("자동 실행을 바꾸지 못했습니다.");
    return on ? "이 컴퓨터의 자동 실행을 켰습니다." : "이 컴퓨터의 자동 실행을 껐습니다. 다른 컴퓨터가 켜져 있으면 그 컴퓨터가 맡습니다.";
  },
  update: () => update(),
  open: async ({ what }) => {
    if (what === "site") spawn("rundll32", ["url.dll,FileProtocolHandler", SITE], { detached: true, stdio: "ignore" }).unref();
    else if (what === "folder") spawn("explorer.exe", [DATA], { detached: true, stdio: "ignore" }).unref();
    else throw new Error("열 수 없습니다.");
    return "";
  },
};

// ---- server ----
const key = process.env.APP_KEY || crypto.randomBytes(24).toString("hex");
let port = Number(process.env.APP_PORT) || 0, seen = Date.now();
const same = (a) => typeof a === "string" && a.length === key.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(key));
const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/app.js": ["app.js", "text/javascript; charset=utf-8"], "/app.css": ["app.css", "text/css; charset=utf-8"], "/icon.png": ["icon.png", "image/png"] };
const server = http.createServer(async (q, s) => {
  const send = (code, body, type = "application/json; charset=utf-8") => {
    s.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'" });
    s.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    if (q.headers.host !== `127.0.0.1:${port}`) return send(403, { error: "거절" }); // only this address (no DNS tricks)
    const url = q.url.split("?")[0];
    if (q.method === "GET" && Object.hasOwn(FILES, url)) return send(200, fs.readFileSync(path.join(ROOT, "app", FILES[url][0])), FILES[url][1]);
    if (!same(q.headers["x-key"])) return send(403, { error: "오래된 창입니다. 닫고 바탕화면 아이콘으로 다시 열어 주세요." });
    seen = Date.now();
    if (url === "/api/ping") return send(200, { ok: true });
    if (url === "/api/state" && q.method === "GET") {
      refresh();
      if (Date.now() - taskAt > 60_000) { taskAt = Date.now(); readTask(); }
      if (Date.now() - version.at > 30 * 60_000) checkVersion();
      const m = message;
      message = null;
      return send(200, { pc: common?.PC_NAME || "", remote, error: remoteError, task, login, working: working(), lines: lastLines(), version: { now: version.now, behind: version.behind }, message: m });
    }
    if (url === "/api/do" && q.method === "POST") {
      let body = "";
      for await (const c of q) { body += c; if (body.length > 4000) return send(413, { error: "너무 깁니다." }); }
      const b = JSON.parse(body || "{}");
      if (!Object.hasOwn(ACTIONS, b.act)) return send(400, { error: "알 수 없는 요청입니다." });
      try { return send(200, { ok: true, text: await ACTIONS[b.act](b) }); }
      catch (err) { return send(200, { ok: false, text: String(err.message || err).replace(/^sheet: /, "") }); }
    }
    send(404, { error: "없음" });
  } catch (err) { say(err.message); if (!s.headersSent) send(500, { error: "프로그램 오류" }); }
});
server.on("error", (err) => { say(err.message); process.exit(1); });
server.listen(port, "127.0.0.1", () => {
  port = server.address().port;
  fs.writeFileSync(STATE, JSON.stringify({ port, key, pid: process.pid }));
  say(`열림 · ${common?.PC_NAME || "연결 정보 없음"}${NO_WINDOW ? ` · http://127.0.0.1:${port}` : ""}`);
  openWindow(port, key);
});
setInterval(() => {
  if (Date.now() - seen < IDLE_MS || login) return;
  try { if (JSON.parse(fs.readFileSync(STATE, "utf8")).pid === process.pid) fs.rmSync(STATE); } catch {}
  process.exit(0);
}, 30_000);
