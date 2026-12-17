// Google sign-in for the invitation → sheet step (collector/invitations.mjs).
//   node collector/login-google.mjs
// Opens Chrome with its own profile (%LOCALAPPDATA%\BTeamSalesDashboard\profiles\google-chrome) on Google
// Sheets. Sign in with the company Google account yourself (password and codes are never typed by this
// script). As soon as Google Sheets opens, the window closes by itself. Closing it yourself also works.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, PROFILE_ROOT, googleSignedIn } from "./regions.mjs";

const require = createRequire(path.join(ROOT, "package.json"));
const { chromium } = require("playwright-core");
const PROFILE = path.join(PROFILE_ROOT, "google-chrome");
fs.mkdirSync(PROFILE, { recursive: true });

console.log("구글 시트 로그인 — Chrome 창이 열립니다.");
console.log("회사(BRAND501) 구글 계정으로 로그인해 주세요. 구글 시트 목록이 나오면 창이 저절로 닫힙니다. (최대 20분)");
const context = await chromium.launchPersistentContext(PROFILE, {
  headless: false, channel: "chrome", viewport: null, locale: "ko-KR", ignoreDefaultArgs: ["--enable-automation"],
});
let closed = false;
context.on("close", () => { closed = true; });
const page = context.pages()[0] ?? (await context.newPage());
await page.goto("https://docs.google.com/spreadsheets/", { waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => {});
let ok = false;
const deadline = Date.now() + 20 * 60_000;
while (!closed && Date.now() < deadline) {
  await new Promise((res) => setTimeout(res, 3000));
  if (closed) break;
  // in any tab: the sign-in may have gone on in another one
  if (context.pages().some((p) => p.url().startsWith("https://docs.google.com/spreadsheets"))) { ok = true; break; }
}
if (ok) await page.waitForTimeout(2500).catch(() => {});
if (!closed) await context.close().catch(() => {});
// the window was closed before Google Sheets was seen: the sign-in may still be done, so look once without a window
if (!ok) {
  console.log("창이 닫혀 로그인됐는지 다시 확인합니다…");
  await new Promise((res) => setTimeout(res, 3000));
  ok = (await googleSignedIn()) === true;
}
if (!ok) {
  console.log("✘ 구글 로그인이 확인되지 않았습니다. 로그인_구글시트.cmd 를 다시 실행해 주세요.");
  process.exit(1);
}
console.log("✔ 구글 시트 로그인 확인 완료. 초대장 기입에 사용됩니다.");
