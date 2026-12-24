// Sign-in for a country's browser — run when the daily collection says sign-in is needed.
//   node collector/login.mjs US   → Chrome
//   node collector/login.mjs UK   → Chrome (UK profile)
//   node collector/login.mjs DE   → Chrome (DE profile)
//   node collector/login.mjs US --request <id>   started by the site's '로그인 창 열기' button (requests.mjs):
//        reports the result to the site and, once signed in, updates that country right away
// Opens that browser with its own profile on the Seller Center sign-in page. Sign in yourself
// (password and verification codes are never typed by this script; the browser may offer to save
// the password in this profile). As soon as the Seller Center home appears, the script checks the
// Affiliate Center data and closes the window by itself. Closing the window yourself also works.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, REGIONS, openProfile, openAnalytics, signedIn, startUrl, loginMarker, profileInUse, readAccount, rememberAccountId } from "./regions.mjs";
import { egoLogin } from "./ego.mjs";
import { markSignedIn, saveSignin } from "./login-alerts.mjs";

const args = process.argv.slice(2);
const key = (args[0] || "").toUpperCase();
const r = REGIONS[key];
if (!r) {
  console.error("사용법: node collector/login.mjs US|UK|DE");
  process.exit(2);
}
const reqIdx = args.indexOf("--request");
const REQUEST_ID = reqIdx >= 0 ? args[reqIdx + 1] : null;
// --auto: '사이트에서 로그인' — sign in with the password this browser profile saved earlier and take the
// verification code typed on the site. The script never sees or types a password: it only presses the
// sign-in button after the browser filled the form. Security puzzles are left to a person at the PC.
const AUTO = args.includes("--auto") && !!REQUEST_ID;
// --give-up (auto-run.mjs, when another collection PC can take this country over): as soon as a verification code or a person
// is needed, close the window and exit with code 4 instead of waiting. The other PC then updates the country.
const GIVE_UP = AUTO && args.includes("--give-up");
// --give-up-by <time in ms>: the run's own limit (5 minutes from the scheduled time), shared by its countries
const byIdx = args.indexOf("--give-up-by");
const GIVE_UP_AT = Math.min(Date.now() + 5 * 60_000, Number(byIdx >= 0 && args[byIdx + 1]) || Infinity);

// Loaded at the start: a sign-in can take 20 minutes, and collector files changed (git pull) in that time must not
// break the report at the end (the site would keep showing '로그인 진행 중')
const common = REQUEST_ID ? await import("./common.mjs") : null;

// Report to the site (only when the site asked for this window). extra: { hint, account, shot }
async function report(status, error, extra = {}) {
  if (!REQUEST_ID) return null;
  try {
    return await common.callWebApp({ action: "loginStatus", country: key, id: REQUEST_ID, status, error: error || "", ...extra }, { tries: 3 });
  } catch (err) {
    console.log(`could not report to the site: ${err.message}`);
    return null;
  }
}
async function fetchCode() {
  try {
    return (await common.callWebApp({ action: "loginCode", country: key, id: REQUEST_ID }, { tries: 2 })).code || "";
  } catch { return ""; }
}
// Small picture of the sign-in window for the site (so the person there can see what the PC shows).
// CSS-pixel scale and at most 1280×800, so it fits the sheet's cache even on high-DPI screens.
async function shot(page) {
  try {
    const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight })).catch(() => ({ w: 1280, h: 800 }));
    const buf = await page.screenshot({ type: "jpeg", quality: 40, scale: "css", timeout: 10_000, clip: { x: 0, y: 0, width: Math.min(vp.w, 1280), height: Math.min(vp.h, 800) } });
    return buf.toString("base64");
  } catch { return ""; }
}

// ---- '사이트에서 로그인' steps, checked every few seconds from the wait loop ----
const SEL = {
  email: 'input[type="email"], input[name*="email" i], input[autocomplete="username"], input[name="account"]',
  password: 'input[type="password"]',
  code: 'input[autocomplete="one-time-code"], input[maxlength="6"], input[placeholder*="code" i], input[placeholder*="코드"], input[placeholder*="인증"]',
  captcha: '[id*="captcha" i], [class*="captcha" i], iframe[src*="captcha" i], [class*="secsdk" i]',
};
const visible = (page, css) => page.locator(css).filter({ visible: true }).first();
async function isShown(page, css) {
  return (await page.locator(css).filter({ visible: true }).count().catch(() => 0)) > 0;
}
async function clickByName(page, re) {
  const b = page.getByRole("button", { name: re }).filter({ visible: true }).first();
  if ((await b.count().catch(() => 0)) === 0) return false;
  await b.click({ timeout: 5000 }).catch(() => {});
  return true;
}
// onEmail: called with the e-mail the sign-in form shows (read right after the password click,
// when Chrome has handed over the saved sign-in) — only the address is kept, never the password.
function makeAuto(page, onEmail) {
  // want = the status the site should show for the current step; it is sent again every tick until
  // the site has it (a report lost while the sheet was busy, or overwritten by a captcha, is repaired)
  const st = { step: "start", at: Date.now(), lastShot: 0, reported: "", want: null, captcha: false };
  const want = (status, hint, error) => { st.want = { status, hint: hint || "", error: error || "" }; };
  const sync = async () => {
    if (!st.want) return;
    const { status, hint, error } = st.want;
    const keyNow = status + "|" + hint + "|" + error;
    if (st.reported === keyNow) return;
    console.log(`[site sign-in] ${status}${hint ? " — " + hint : ""}${error ? " — " + error : ""}`);
    const res = await report(status, error, { hint, shot: await shot(page) });
    st.lastShot = Date.now();
    if (res && res.ok) st.reported = keyNow; // otherwise try again next tick
  };
  const step = async () => {
    const now = Date.now();
    // A security puzzle (captcha) is never solved by this script: ask for a person at the PC.
    if (await isShown(page, SEL.captcha)) {
      if (!st.captcha) { st.captcha = true; st.before = st.want; }
      want("needPc", "보안 확인 퍼즐이 떴습니다. 수집 PC 앞에서 퍼즐을 풀어 주세요. 풀면 이어서 진행합니다.");
      return;
    }
    if (st.captcha) { st.captcha = false; st.want = st.before; } // puzzle solved: back to the step's own status
    if (st.step === "start") {
      if (!(await isShown(page, SEL.password))) {
        // Some sign-in pages first show phone/QR: switch to e-mail + password if offered.
        await page.getByText(/^(email|e-mail|이메일)$/i).filter({ visible: true }).first().click({ timeout: 2000 }).catch(() => {});
        await page.getByText(/(log ?in|sign ?in) with (email|password)|use password|비밀번호로 로그인/i).filter({ visible: true }).first().click({ timeout: 2000 }).catch(() => {});
        if (now - st.at > 30_000) {
          st.step = "manual"; // stop touching the page: a person signs in at the PC
          want("needPc", "로그인 화면에서 비밀번호 칸을 찾지 못했습니다. 수집 PC 앞에서 로그인해 주세요.");
        }
        return;
      }
      const pw = visible(page, SEL.password);
      await pw.click({ timeout: 5000 }).catch(() => {}); // a click lets Chrome hand its saved password to the page
      await page.waitForTimeout(1200);
      const email = await visible(page, SEL.email).inputValue({ timeout: 1000 }).catch(() => "");
      if (email.includes("@")) onEmail(email);
      const filled = ((await pw.inputValue().catch(() => "")) || "").length > 0;
      if (!filled) {
        st.step = "manual";
        want("needPc", "이 PC 브라우저에 저장된 비밀번호가 없습니다. 한 번은 수집 PC 앞에서 로그인하고 비밀번호 저장을 눌러 주세요.");
        return;
      }
      const pressed = (await clickByName(page, /^(log ?in|sign ?in|continue|next|로그인|계속)$/i)) ||
        (await page.locator('button[type="submit"]').filter({ visible: true }).first().click({ timeout: 5000 }).then(() => true).catch(() => false));
      if (!pressed) await pw.press("Enter").catch(() => {});
      st.step = "submitted"; st.at = Date.now();
      want("signing", "저장된 비밀번호로 로그인 버튼을 눌렀습니다.");
      return;
    }
    if (st.step === "submitted" || st.step === "needCode" || st.step === "codeTyped") {
      if (await isShown(page, SEL.code)) {
        if (st.step === "codeTyped" && now - st.at > 12_000) {
          const wrong = await page.getByText(/incorrect|invalid|expired|wrong|try again|올바르지|잘못|만료/i).filter({ visible: true }).count().catch(() => 0);
          st.step = "needCode"; st.at = now;
          want("needCode", codeHint(await page.innerText("body").catch(() => "")), wrong ? "인증번호가 맞지 않거나 만료됐습니다. 새 번호를 입력해 주세요." : "인증번호가 확인되지 않았습니다. 새 번호를 입력해 주세요.");
          return;
        }
        if (st.step === "submitted") {
          st.step = "needCode"; st.at = now;
          want("needCode", codeHint(await page.innerText("body").catch(() => "")));
          return;
        }
        if (st.step === "needCode" && st.reported.startsWith("needCode|")) {
          const code = await fetchCode();
          if (code) {
            const box = visible(page, SEL.code);
            await box.click({ timeout: 5000 }).catch(() => {});
            await box.fill("").catch(() => {});
            await page.keyboard.type(code, { delay: 80 });
            await page.waitForTimeout(800);
            if (!(await clickByName(page, /^(confirm|verify|submit|next|continue|log ?in|확인|인증|다음)$/i))) await page.keyboard.press("Enter").catch(() => {});
            st.step = "codeTyped"; st.at = Date.now();
            want("signing", "인증번호를 입력했습니다. 확인 중…");
          }
          return;
        }
      }
      if (st.step === "submitted" && now - st.at > 60_000) {
        want("needPc", "로그인이 더 진행되지 않습니다. 수집 PC 화면을 확인해 주세요.");
      }
    }
  };
  return async function tick() {
    await step();
    // the code is not asked for on the site: another PC does this country
    if (GIVE_UP && /^need(Code|Pc)$/.test(st.want?.status ?? "")) return st.want.status === "needCode" ? "인증번호가 필요함" : st.want.hint;
    await sync();
    // keep the site's picture of the PC fresh while someone waits there
    if (Date.now() - st.lastShot > 20_000) {
      st.lastShot = Date.now();
      await report("", "", { shot: await shot(page) });
    }
  };
}
// "We sent a code to j****@…" → that sentence, for the site's code box
function codeHint(text) {
  const line = String(text).split("\n").map((s) => s.trim()).find((s) => /sent|보냈|발송|전송/i.test(s) && s.length < 200);
  return line || "TikTok이 보낸 인증번호를 입력해 주세요.";
}

const marker = loginMarker(key);
if (fs.existsSync(marker) && Date.now() - fs.statSync(marker).mtimeMs < 25 * 60_000) {
  console.log(`${r.label} 로그인 창이 이미 열려 있습니다. 그 창에서 로그인해 주세요.`);
  await report("failed", "이미 수집 PC에 로그인 창이 열려 있습니다. 그 창에서 로그인해 주세요.");
  process.exit(0);
}
if (!r.egoProfile && profileInUse(r)) {
  console.log(`${r.label}(${r.browserName}) 브라우저가 다른 작업에서 아직 열려 있습니다. 잠시 뒤 다시 실행해 주세요.`);
  await report("failed", `${r.label}(${r.browserName}) 브라우저가 수집 PC의 다른 작업에서 아직 열려 있습니다. 몇 분 뒤 다시 눌러 주세요.`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(marker), { recursive: true });
fs.writeFileSync(marker, `${process.pid} ${new Date().toISOString()}`);

let ok = false;
let account = null;
let gaveUp = "";
try {
  if (r.egoProfile) {
    // ego lite: the sign-in page opens as a tab handed to you. Sign in, then hand control back in ego lite.
    console.log(`${r.label} Seller Center 로그인 — ego lite 에 탭이 열립니다 (프로필 ${r.egoProfile}).`);
    const keepMarker = setInterval(() => { try { fs.utimesSync(marker, new Date(), new Date()); } catch {} }, 60_000);
    try {
      ok = await egoLogin(key, r, {
        onHandOff: () => console.log(`ego lite 탭에서 ${r.label} 계정으로 로그인한 뒤, ego lite 화면에서 제어를 돌려주세요(완료). 최대 20분 기다립니다.`),
      });
    } finally {
      clearInterval(keepMarker);
    }
  } else {
  console.log(`${r.label} Seller Center 로그인 — ${r.browserName} 창이 열립니다.`);
  console.log(`${r.label} 계정으로 로그인해 주세요. 비밀번호 저장을 물으면 '저장'을 누르면 다음부터 자동 입력됩니다.`);
  console.log(`셀러센터 홈이 나오면 확인 후 창이 저절로 닫힙니다. (최대 20분)`);
  const context = await openProfile(r, { headed: true });
  let closed = false;
  context.on("close", () => { closed = true; });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.bringToFront().catch(() => {});
  await page.goto(r.loginUrl, { waitUntil: "domcontentloaded", timeout: GIVE_UP ? Math.max(5000, Math.min(90_000, GIVE_UP_AT - Date.now())) : 90_000 }).catch(() => {});

  // Signed in = the seller home is showing (seller*.tiktok.com/homepage) or the affiliate page answers.
  const deadline = GIVE_UP ? GIVE_UP_AT : Date.now() + 20 * 60_000;
  let lastEmail = "";
  const auto = AUTO ? makeAuto(page, (e) => { lastEmail = e; }) : null;
  while (!closed && Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 3000));
    if (closed) break;
    fs.utimesSync(marker, new Date(), new Date());
    const url = page.url();
    // Remember the e-mail shown in the sign-in form (only the address, for the admin page — never the password)
    const typed = await page.locator(SEL.email).filter({ visible: true }).first().inputValue({ timeout: 500 }).catch(() => "");
    if (typed.includes("@")) lastEmail = typed;
    const onSignIn = /^https:\/\/seller[^/]*\.tiktok\.com\/(account|login|passport)/.test(url) || (await isShown(page, SEL.password)) || (await isShown(page, SEL.code));
    if (auto && onSignIn) {
      gaveUp = (await auto().catch((err) => console.log(`site sign-in step failed: ${err.message}`))) || "";
      if (gaveUp) break;
    }
    if (url.startsWith(r.origin) && (await signedIn(page, r))) { ok = true; break; }
    if (/^https:\/\/seller[^/]*\.tiktok\.com\/homepage/.test(url)) {
      await page.waitForTimeout(3000);
      await page.goto(startUrl(r), { waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => {});
      await page.waitForTimeout(6000);
      if (await signedIn(page, r)) { ok = true; break; }
      console.log(`이 계정은 ${r.label} 상점(${r.shopRegion})이 아닌 것 같습니다. ${r.label} 계정으로 다시 로그인해 주세요.`);
      await page.goto(r.loginUrl, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => {});
    }
  }
  // Give the browser a moment to store a password the user chose to save, then close.
  if (ok) await page.waitForTimeout(2500).catch(() => {});
  if (ok && !closed) {
    if (lastEmail) rememberAccountId(key, lastEmail);
    account = await readAccount(context, r, key);
  }
  if (!closed) await context.close().catch(() => {});

  if (!ok && GIVE_UP) gaveUp ||= "저장된 비밀번호로 로그인되지 않음";
  else if (!ok) {
    // Window closed by hand (or time ran out): check once without a window.
    const check = await openProfile(r);
    ok = await openAnalytics(check.pages()[0] ?? (await check.newPage()), r).catch(() => false);
    await check.close().catch(() => {});
  }
  }
} finally {
  fs.rmSync(marker, { force: true });
}

if (!ok && gaveUp) {
  console.log(`${r.label}: ${gaveUp} → 다른 수집 PC에 넘김`);
  await report("failed", `${gaveUp} — 이번에는 다른 수집 PC가 이어받습니다. 시간이 될 때 다시 로그인해 주세요.`);
  process.exit(4);
}
if (!ok) {
  console.log(`✘ ${r.label} 상점(${r.shopRegion})으로 로그인되지 않았습니다. 로그인_${r.label}.cmd 를 다시 실행해 ${r.label} 계정으로 로그인해 주세요.`);
  await report("failed", `${r.label} 로그인이 확인되지 않았습니다 (창을 닫았거나 20분이 지남). 다시 눌러 주세요.`);
  process.exit(1);
}
saveSignin(key, true);
markSignedIn(["dash", "btama"], key); // B팀 다마고치 uses the same browser profiles
console.log(`✔ ${r.label}(${r.browserName}) 로그인 확인 완료. 매일 오후 3시 자동 수집에 사용됩니다.`);

if (REQUEST_ID) {
  await report("updating", "", account ? { account } : {});
  // 로그인했으니 그 나라를 바로 업데이트 (결과는 daily.mjs 가 사이트에 알림 → 사이트의 '로그인 필요' 알림이 사라짐)
  const runLog = fs.openSync(path.join(ROOT, "data", "sync-run.log"), "a");
  fs.writeSync(runLog, `==== ${new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })} after sign-in from the site (${key}) ====\n`);
  const res = spawnSync(process.execPath, ["--no-deprecation", path.join(ROOT, "collector", "daily.mjs"), key], {
    cwd: ROOT, stdio: ["ignore", runLog, runLog], windowsHide: true, timeout: 20 * 60_000,
  });
  fs.closeSync(runLog);
  await report(res.status === 0 ? "done" : "failed", res.status === 0 ? "" : "로그인은 됐지만 업데이트가 실패했습니다. 사이트에서 '매출 업데이트'를 눌러 주세요.");
}
process.exit(0);
