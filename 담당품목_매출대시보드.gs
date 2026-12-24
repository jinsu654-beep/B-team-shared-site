/*
 * 담당품목 매출 대시보드 (구글 시트 + 앱스 스크립트)
 * 담당품목_매출대시보드_PRD.md 반영본
 *
 * ▷ 사용법: 이 코드 전체를 복사해 Apps Script 편집기에 붙여넣고 저장하세요.
 *   시트로 돌아가 새로고침하면 상단에 '매출 대시보드' 메뉴가 생깁니다.
 *   메뉴 → ① 최초 설정 을 한 번 누르면 탭·제품목록·대시보드·자동 점검이 스스로 만들어집니다.
 *   그다음 '배포 → 새 배포 → 웹 앱'으로 배포하면, 틱톡샵에서 모은 일별 데이터가 이 시트로 들어옵니다.
 *
 * ※ 담당 제품 목록의 기준은 시트의 '제품목록' 탭입니다. 제품 추가·제외는 대시보드 사이트의 '관리자' 페이지에서 합니다.
 *   (아래 SEED_PRODUCTS 는 제품목록 탭이 비어 있을 때 처음 한 번 채우는 값)
 * ※ 제품별 탭에는 그 제품의 일별 표·차트를 채웁니다. 그 밖의 기존 탭은 건드리지 않습니다.
 */

// ===== 설정 =====================================================

// 처음 제품목록: 국가 / 팀에서 부르는 제품명 / 틱톡샵 제품 ID(PID) / 제품별 탭 이름
var SEED_PRODUCTS = [
  { country: 'US', name: '다크서클 커버 아이크림',  pid: '1729718097057910811', tab: '다크서클 커버 아이크림US' },
  { country: 'UK', name: '다크서클 커버 아이크림',  pid: '1729773554625976498', tab: '다크서클 커버 아이크림UK' },
  { country: 'DE', name: '다크서클 커버 아이크림',  pid: '1729855314355067149', tab: '다크서클 커버 아이크림DE' },
  { country: 'US', name: 'TX크림(미국)',           pid: '1729717561093951515', tab: 'TX크림US' },
  { country: 'DE', name: 'TX크림(독일)',           pid: '1729795676628097293', tab: 'TX크림DE' },
  { country: 'US', name: 'TXA&코직 7종번들(미국)', pid: '1732630893397315611', tab: 'TXA&코직 7종번들US' },
  { country: 'UK', name: '코직 5종번들(영국)',     pid: '1729882306526746802', tab: '코직 5종번들UK' },
  { country: 'UK', name: '코직 3종번들(영국)',     pid: '1729882238561458354', tab: '코직 3종번들UK' },
  { country: 'DE', name: '필샷 듀오(독일)',        pid: '1729795616842094861', tab: '필샷듀오DE' }
];

// 나라별 통화 (PRD 예외 2: 통화가 다른 GMV는 더하거나 환산하지 않음)
var CURRENCY = { US: 'USD', UK: 'GBP', DE: 'EUR' };
var CURRENCY_SYMBOL = { USD: '$', GBP: '£', EUR: '€' };

// 탭 이름과 헤더 (PRD 2절)
var RAW_SHEET     = '원본데이터';
var RAW_HEADERS   = ['날짜', '국가', '제품명', 'PID', '판매수', '비디오', '라이브', 'GMV', '통화', '수집시각'];
var LIST_SHEET    = '제품목록';
var LIST_HEADERS  = ['이미지', '국가', '제품명', 'PID', '통화', '표시 이름', '이미지 주소', '틱톡 제품명',
                     '탭 이름', '상태', '메모', '추가한 사람', '추가일', '연동 시트 주소', '연동 시트', '연동 탭'];
// 제품에 연동한 구글 시트 (관리자 페이지에서 제품을 추가·수정할 때 고름): 14열 탭 주소(…#gid=) · 15열 시트 이름 · 16열 탭 이름
var LINK_COL = 14;
// 제품 상태: 사용 = 사이트·대시보드에 보임 / 수집 대기 = 관리자가 추가, PC가 가져가길 기다림 / 실패 / 제외
var STATUS = { ACTIVE: '사용', PENDING: '수집 대기', FAILED: '실패', REMOVED: '제외' };
var NEW_PRODUCT_DAYS = 90; // 새 제품을 추가하면 처음에 가져올 일수
// 사이트의 '지금 업데이트' 버튼: 요청을 Script Properties 'UPDATE_REQUEST' 에 두면 수집 PC가 2분마다 확인해 실행
var UPDATE_STALE_MIN = 30; // 시작했다고 알린 뒤 이 시간 넘게 결과가 없으면 다시 요청을 받을 수 있게 함
var DASH_SHEET    = '대시보드';
var SUMMARY_SHEET = '전체요약';
var LOG_SHEET     = '로그';
var LOG_HEADERS   = ['시각', '구분', '대상', '내용'];
// 예전 '영상목록' 탭 (사이트에서 뺌). 남아 있으면 「지금 맞추기」·메뉴 다시 만들기 때 지움
var OLD_VIDEO_SHEET = '영상목록';

// 자동 점검: 매일 오전 10시(한국 시간)에 데이터가 끊기지 않았는지 확인 (PRD 4절)
var TRIGGER_HANDLER = 'dailyCheck';
var TRIGGER_HOUR    = 10;
var STALE_DAYS      = 3;   // 최근 데이터가 이 일수보다 오래되면 경고

// 자동 수집 확인: PC가 매일 15시에 수집 → 16시에 오늘 데이터가 들어왔는지 보고, 안 들어온 나라가 있으면 메일
var COLLECT_HOUR  = 15;
var CHECK_HANDLER = 'collectionCheck';
var CHECK_HOUR    = 16;
// 알림 받을 메일 주소. 비워 두면 최초 설정을 한 계정(스크립트 주인)에게 보냄. 예: ['a@brand501.com', 'b@brand501.com']
var ALERT_EMAILS  = ['lsr20538@brand501.com'];
var COUNTRY_INFO  = {
  US: { label: '미국', browser: 'Chrome' },
  UK: { label: '영국', browser: 'Chrome' },
  DE: { label: '독일', browser: 'Chrome' }
};

// 동시에 데이터가 두 번 들어올 때 기다리는 시간 (PRD 예외 1)
var LOCK_WAIT_MS = 30000;

// 대시보드 기간 선택지(최근 N일)
var PERIODS = ['1', '7', '30', '60', '90', '이번 달'];

// 셀러센터에서 받은 제품 이미지 주소인지 (https 이미지 주소만 기록)
function isImageUrl_(u) {
  return /^https:\/\/[^\s"'<>]+$/.test(String(u || '')) && String(u).length < 1000;
}

// 제품 이미지 (셀러센터 이미지를 받기 전 임시): 틱톡샵 제품 커버를 PID로 바로 보여주는 주소
function imageUrl_(pid) {
  return 'https://img.kalocdn.com/tiktok.product/' + pid + '/cover.png';
}

// ===== 메뉴 =====================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('매출 대시보드')
    .addItem('① 최초 설정', 'menuSetup')
    .addItem('② 대시보드 다시 만들기', 'menuRebuild')
    .addSeparator()
    .addItem('③ 자동 점검 켜기 / 끄기', 'menuToggleAuto')
    .addItem('④ 수집 연결 정보 보기', 'menuConnection')
    .addItem('⑤ 문제 진단', 'menuDiagnose')
    .addItem('⑥ 알림 메일 테스트', 'menuTestAlert')
    .addToUi();
}

// ⑥ 알림 메일 테스트: 메일이 실제로 오는지 확인 (처음 한 번은 '메일 보내기' 권한 승인이 필요)
function menuTestAlert() {
  ensureTrigger_();
  var to = alertRecipients_();
  MailApp.sendEmail({
    to: to.join(','),
    subject: '[매출 대시보드] 알림 테스트',
    body: '자동 수집 알림 메일 테스트입니다.\n\n' +
      '매일 ' + COLLECT_HOUR + '시 자동 수집 뒤 ' + CHECK_HOUR + '시에 확인해서, 오늘 데이터가 안 들어온 나라가 있으면 이런 메일이 옵니다.\n\n' +
      '시트: ' + ss_().getUrl()
  });
  log_('정보', '알림', '테스트 메일을 보냈습니다: ' + to.join(', '));
  SpreadsheetApp.getUi().alert('테스트 메일을 보냈습니다.\n받는 사람: ' + to.join(', ') +
    '\n\n매일 ' + CHECK_HOUR + '시 수집 확인도 켜져 있습니다.');
}

// ① 최초 설정: 탭·제품목록·대시보드·전체요약·자동 점검·연결 토큰 (여러 번 눌러도 안전)
function menuSetup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  ensureAllSheets_();
  ensureProductList_();
  removeOldVideoSheet_();
  buildProductTabs_();
  buildSummary_();
  buildDashboard_();
  ensureToken_();
  var created = ensureTrigger_();
  log_('정보', '시스템', '최초 설정 완료. 자동 점검 ' + (created ? '등록됨' : '이미 등록되어 있음') + '.');
  SpreadsheetApp.getUi().alert(
    '최초 설정 완료',
    '탭과 대시보드를 만들었고, 매일 오전 10시 자동 점검을 켰습니다.\n\n' +
    '다음 단계: Apps Script 편집기에서 [배포 → 새 배포 → 웹 앱]으로 배포한 뒤,\n' +
    '나오는 웹 앱 URL과 [④ 수집 연결 정보 보기]의 토큰을 수집 담당(Claude)에게 전달하세요.',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

// ② 대시보드 다시 만들기: 제품 목록을 고쳤거나 차트가 망가졌을 때
function menuRebuild() {
  ensureAllSheets_();
  ensureProductList_();
  removeOldVideoSheet_();
  buildProductTabs_();
  buildSummary_();
  buildDashboard_();
  ensureTrigger_();
  log_('정보', '시스템', '대시보드와 전체요약을 다시 만들었습니다.');
  SpreadsheetApp.getActiveSpreadsheet().toast('대시보드와 전체요약을 다시 만들었습니다.', '완료', 5);
}

// ③ 자동 점검 켜기/끄기
function menuToggleAuto() {
  var ui = SpreadsheetApp.getUi();
  if (hasTrigger_()) {
    removeTriggers_();
    log_('정보', '시스템', '자동 점검을 껐습니다.');
    ui.alert('자동 점검을 껐습니다.\n다시 켜려면 이 메뉴를 한 번 더 누르세요.');
  } else {
    ensureTrigger_();
    log_('정보', '시스템', '자동 점검을 켰습니다. (매일 오전 ' + TRIGGER_HOUR + '시 점검, ' + CHECK_HOUR + '시 수집 확인)');
    ui.alert('자동 점검을 켰습니다.\n매일 오전 ' + TRIGGER_HOUR + '시에 데이터가 끊기지 않았는지 보고,\n' +
      CHECK_HOUR + '시에 오늘 자동 수집이 됐는지 확인해 안 됐으면 메일을 보냅니다.');
  }
}

// ④ 수집 연결 정보: 토큰을 복사하기 쉽게 보여줌
function menuConnection() {
  var token = ensureToken_();
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;font-size:13px;line-height:1.6">' +
    '<p><b>수집 토큰</b> (수집 담당에게 전달)</p>' +
    '<input style="width:100%;font-size:13px;padding:6px" readonly onclick="this.select()" value="' + token + '">' +
    '<p style="margin-top:14px"><b>웹 앱 URL</b>은 Apps Script 편집기의 [배포 → 배포 관리]에서 복사하세요. ' +
    '주소가 <code>/exec</code>로 끝나야 합니다.</p>' +
    '<p style="color:#666">토큰이 새어 나갔다고 생각되면 편집기에서 <code>resetToken</code> 함수를 한 번 실행하면 새 토큰으로 바뀝니다.</p>' +
    '</div>').setWidth(460).setHeight(240);
  SpreadsheetApp.getUi().showModalDialog(html, '수집 연결 정보');
}

// ⑤ 문제 진단: 탭·자동 점검·토큰·제품별 최신 날짜를 보여줌
function menuDiagnose() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lines = [];
  [RAW_SHEET, LIST_SHEET, DASH_SHEET, SUMMARY_SHEET, LOG_SHEET].forEach(function (name) {
    lines.push('· ' + name + ' 탭: ' + (ss.getSheetByName(name) ? '있음' : '없음'));
  });
  lines.push('· 자동 점검(오전 ' + TRIGGER_HOUR + '시): ' + (hasHandler_(TRIGGER_HANDLER) ? '켜짐' : '꺼짐'));
  lines.push('· 수집 확인·메일(' + CHECK_HOUR + '시): ' + (hasHandler_(CHECK_HANDLER) ? '켜짐' : '꺼짐') + ' → ' + alertRecipients_().join(', '));
  var lastC = lastCollectedByCountry_();
  var tzD = ss.getSpreadsheetTimeZone();
  Object.keys(COUNTRY_INFO).forEach(function (c) {
    lines.push('  ' + COUNTRY_INFO[c].label + '(' + COUNTRY_INFO[c].browser + ') 마지막 수집: ' +
      (lastC[c] ? Utilities.formatDate(lastC[c], tzD, 'yyyy-MM-dd HH:mm') : '없음'));
  });
  lines.push('· 수집 토큰: ' + (PropertiesService.getScriptProperties().getProperty('TOKEN') ? '있음' : '없음'));
  lines.push('· 시트 시간대: ' + ss.getSpreadsheetTimeZone());

  var latest = latestByPid_();
  var raw = ss.getSheetByName(RAW_SHEET);
  lines.push('· 원본데이터 줄 수: ' + (raw ? Math.max(0, raw.getLastRow() - 1) : 0));
  lines.push('');
  lines.push('· 관리자: ' + adminEmails_().join(', '));
  var poll = PropertiesService.getScriptProperties().getProperty('LAST_POLL');
  lines.push('· 수집 PC 마지막 확인: ' + (poll ? Utilities.formatDate(new Date(poll), tzD, 'yyyy-MM-dd HH:mm') : '없음'));
  lines.push('');
  lines.push('제품별 최근 데이터 날짜:');
  products_().forEach(function (p) {
    var d = latest[p.pid];
    lines.push('  ' + label_(p) + ': ' + (d ? d + (isStale_(d) ? '  ← 오래됨' : '') : '아직 없음'));
  });
  var msg = lines.join('\n');
  log_('정보', '시스템', '문제 진단 실행:\n' + msg);
  SpreadsheetApp.getUi().alert('문제 진단 결과', msg, SpreadsheetApp.getUi().ButtonSet.OK);
}

// 편집기에서 직접 실행: 토큰을 새로 만듦 (이전 토큰은 더 이상 통하지 않음)
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  var t = ensureToken_();
  log_('정보', '시스템', '수집 토큰을 새로 만들었습니다.');
  Logger.log('새 토큰: ' + t);
}

// ===== 데이터 받는 곳 (웹 앱) ====================================

// 대시보드 사이트: 웹 앱 주소를 열면 Dashboard.html 화면이 보임.
// 회사(시트 주인과 같은 도메인) 계정으로 로그인한 사람에게만 화면을 보여 줌.
// 데이터 받는 배포('모든 사용자')로 로그인 없이 열면 안내 문구만 나옴.
function doGet(e) {
  var login = e && e.parameter && e.parameter.login; // 로그인 풀림 메일의 「로그인하기」 버튼
  if (!sameDomain_(viewerEmail_())) {
    if (login) return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:24px">회사 구글 계정으로 로그인한 브라우저에서 버튼을 다시 눌러 주세요.</p>').addMetaTag('viewport', 'width=device-width, initial-scale=1');
    return json_({ ok: true, message: '담당품목 매출 대시보드 수집 주소입니다. 데이터는 POST로 보내야 합니다.' });
  }
  if (login) return loginPage_(e.parameter);
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('담당품목 매출 대시보드')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 사이트가 부르는 함수. 제품·수치·초대장은 캐시에서 바로 주고(cached, ageMs), 접속자·관리자 여부·수집 상태는 늘 지금 값.
// fresh=true: 시트를 새로 읽음 (사이트가 첫 화면을 보여 준 뒤 뒤에서, 그리고 제품을 바꾸거나 수집이 끝난 뒤에 부름)
var SALES_CACHE_KEY = 'SALES_V1';
var SALES_CACHE_SEC = 21600;
function getDashboardData(fresh) {
  var viewer = requireCompany_();
  var d = salesData_(fresh === true);
  d.viewer = viewer;
  d.isAdmin = isAdmin_(viewer);
  d.update = updateStatus_();
  return d;
}

// 매출 원본·제품목록이 바뀜: 저장해 둔 첫 화면 데이터를 버림 (writing=true: 쓰는 중이라 이때 읽은 값은 캐시에 넣지 않음)
function salesChanged_(writing) {
  cacheTouch_(SALES_CACHE_KEY, writing);
  bigCacheDrop_(SALES_CACHE_KEY);
}

// 제품·일별 수치 (최근 180일, 금액은 나라별 통화 그대로)
function salesData_(fresh) {
  var startedAt = Date.now();
  if (!fresh) {
    var c = bigCacheGet_(SALES_CACHE_KEY);
    // 날짜가 바뀌면 '오늘' 기준 집계가 달라지므로 새로 읽음
    if (c && c.rows && String(c.generatedAt).slice(0, 10) === Utilities.formatDate(new Date(), c.tz, 'yyyy-MM-dd')) {
      c.cached = true;
      c.ageMs = Math.max(0, startedAt - c.readAt);
      return c;
    }
  }
  var ver = cacheVer_(SALES_CACHE_KEY);
  var PRODUCTS = products_();
  var ss = ss_();
  var tz = ss.getSpreadsheetTimeZone();
  var links = productLinks_();
  var since = Utilities.formatDate(new Date(Date.now() - 180 * 86400000), tz, 'yyyy-MM-dd');
  var num = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };

  var rows = {};
  PRODUCTS.forEach(function (p) { rows[p.pid] = []; });
  var raw = ss.getSheetByName(RAW_SHEET);
  if (raw && raw.getLastRow() > 1) {
    raw.getRange(2, 1, raw.getLastRow() - 1, 8).getValues().forEach(function (r) {
      var pid = String(r[3]);
      var day = dayKey_(r[0], tz);
      if (!rows[pid] || day < since) return;
      rows[pid].push([day, num(r[4]), num(r[5]), num(r[6]), num(r[7])]);
    });
  }
  Object.keys(rows).forEach(function (pid) { rows[pid].sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }); });

  var out = {
    products: PRODUCTS.map(function (p) {
      return { pid: p.pid, country: p.country, name: p.name, label: label_(p), currency: CURRENCY[p.country],
               image: p.image || imageUrl_(p.pid), title: p.title || '',
               sheet: p.sheet ? { url: p.sheet.url, name: p.sheet.name, tab: p.sheet.tab } : null, links: links[p.pid] || null };
    }),
    rows: rows,
    invites: inviteSummaries_(),
    tz: tz,
    readAt: startedAt,   // 읽기 시작한 시각 (늦게 도착한 옛 데이터가 새 데이터를 덮지 않게)
    generatedAt: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm')
  };
  cachePutIfSame_(SALES_CACHE_KEY, out, SALES_CACHE_SEC, ver);
  return out;
}

// ===== '지금 업데이트' 버튼 =======================================

function readJsonProp_(key) {
  var raw = PropertiesService.getScriptProperties().getProperty(key);
  try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function writeJsonProp_(key, obj) {
  PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(obj));
}

// 사이트에 보일 상태: 지금 요청(있으면), 나라별 마지막 수집 결과, 수집 PC 마지막 확인
function updateStatus_() {
  var poll = PropertiesService.getScriptProperties().getProperty('LAST_POLL');
  return {
    request: readJsonProp_('UPDATE_REQUEST'),
    content: readJsonProp_('CONTENT_REQUEST'),
    invites: readJsonProp_('INVITES_REQUEST'),
    auto: { schedule: autoSchedule_(), runs: readJsonProp_('AUTO_RUNS') || {} },
    collect: readJsonProp_('COLLECT_STATUS') || {},
    login: readJsonProp_('LOGIN_REQUESTS') || {},
    accounts: readJsonProp_('LOGIN_ACCOUNTS') || {},
    pcs: pcsStatus_(),
    handover: handoverPublic_(),
    lastPollMinutes: poll ? Math.round((Date.now() - new Date(poll).getTime()) / 60000) : null
  };
}

// ===== 수집 PC가 여러 대일 때 =====
// PC마다 이름을 보냄 (collector/sheet-config.json 의 pcName, 없으면 컴퓨터 이름).
// PCS 속성: { 이름: { lastPoll, collect: {US: 결과}, accounts: {US: 계정} } }
// 로그인 요청은 'PC이름|US' 키로 그 PC에만 보냄 (이름 없이 보낸 예전 요청 'US' 는 아무 PC나 받음)
var PC_HIDE_DAYS = 14; // 이만큼 연락 없는 PC는 목록에서 숨김
function pcName_(v) { return String(v || '').replace(/[|\r\n]/g, ' ').trim().slice(0, 40); }
function loginKey_(pc, c) { return pc ? pc + '|' + c : c; }
function touchPc_(pc, fn) {
  if (!pc) return;
  var all = readJsonProp_('PCS') || {};
  var e = all[pc] || (all[pc] = {});
  e.collect = e.collect || {};
  e.accounts = e.accounts || {};
  fn(e);
  writeJsonProp_('PCS', all);
}
function pcsStatus_() {
  var all = readJsonProp_('PCS') || {}, out = {}, main = mainPc_();
  Object.keys(all).forEach(function (n) {
    var e = all[n];
    var min = e.lastPoll ? Math.round((Date.now() - new Date(e.lastPoll).getTime()) / 60000) : null;
    if (min == null || min > PC_HIDE_DAYS * 1440) return;
    out[n] = { lastPollMinutes: min, collect: e.collect || {}, accounts: e.accounts || {},
               signin: e.signin || {}, main: n === main, takeover: (e.can || []).indexOf('takeover') >= 0,
               can: e.can || [], ver: e.ver || '' };
  });
  return out;
}

// ===== 로그인이 풀리면 다른 수집 PC가 이어받기 =====
// 먼저 실행하는 PC(AUTO_MAIN)가 일을 맡고, 그 PC에서 로그인이 풀린 나라만 다른 PC에 넘김. 정한 시각부터 5분 안에 로그인되지 않으면 넘김 (auto-run.mjs).
// 초대/수락 수는 두 PC가 같은 시트에 함께 쓰지 않도록 나라를 나누지 않고 전체를 넘김 (구글 시트에 로그인된 PC에만).
//   PC → handover { kind, slot?, id?, countries, lost? } : 넘길 나라, lost = 그중 로그인이 풀린 나라 (없으면 countries 모두)
//   다른 PC가 2분마다 확인(pending)할 때 받아서 그 나라만 실행하고 autoDone { handover: id, ok } 로 알림
// HANDOVER 속성: [{ id, kind, slot, reqId, countries, from, tried: [PC], status: requested|started|done|failed, pc, at, startedAt, finishedAt, note }]
var HANDOVER_KINDS = { sales: true, content: true, invites: true };
var HANDOVER_WAIT_MIN = 20;  // 이 시간 안에 이어받는 PC가 없으면 실패로 끝냄
var HANDOVER_KEEP = 12;      // 남겨 두는 기록 수 (스크립트 속성 하나에 9KB까지)
var PC_ON_MIN = 10;          // 이 시간 안에 연락한 PC는 켜져 있는 것으로 봄
var MAIN_WAIT_MIN = 5;       // 먼저 실행하는 PC가 켜져 있으면 다른 PC는 이만큼 기다렸다가 맡음
var SIGNIN_CHECK_MIN = 60;   // 자동화 시각 이만큼 전에 PC마다 로그인이 살아 있는지 미리 확인
function minutesSince_(iso) { var t = new Date(iso || 0).getTime(); return t ? (Date.now() - t) / 60000 : Infinity; }
function pcOn_(e) { return Boolean(e) && minutesSince_(e.lastPoll) <= PC_ON_MIN; }
function mainPc_() { return PropertiesService.getScriptProperties().getProperty('AUTO_MAIN') || ''; }
// 버튼 요청이 저장되는 속성
function reqProp_(kind) { return { sales: 'UPDATE_REQUEST', content: 'CONTENT_REQUEST', invites: 'INVITES_REQUEST' }[kind]; }
// 초대/수락 수: 이 PC의 구글 시트 로그인이 풀려 있고, 켜져 있는 다른 PC는 할 수 있으면 그 PC가 맡음
function googleLost_(e) { return (((e || {}).signin || {}).GOOGLE || {}).ok === false; }
function invitesElsewhere_(pc) {
  var all = readJsonProp_('PCS') || {};
  return googleLost_(all[pc]) && Object.keys(all).some(function (n) {
    return n !== pc && pcOn_(all[n]) && (all[n].can || []).indexOf('invites') >= 0 && !googleLost_(all[n]);
  });
}
// 먼저 실행하는 PC가 켜져 있고 그 일을 할 수 있으면, 다른 PC는 sinceIso 부터 잠시 양보함
function behindMain_(pc, kind, sinceIso) {
  var main = mainPc_();
  if (!main || main === pc) return false;
  var e = (readJsonProp_('PCS') || {})[main];
  if (kind === 'invites' && googleLost_(e)) return false;
  return pcOn_(e) && (e.can || []).indexOf(kind) >= 0 && minutesSince_(sinceIso) < MAIN_WAIT_MIN;
}
// 새 제품 수집: 먼저 실행하는 PC가 맡되, 그 나라 로그인이 풀려 있으면 이어받을 수 있는 다른 PC가 맡음
function productFor_(pc, country) {
  var all = readJsonProp_('PCS') || {}, main = mainPc_(), e = all[main];
  if (!pc || !main || !pcOn_(e)) return true;
  var lost = ((e.signin || {})[country] || {}).ok === false && backups_('sales', [main]).length > 0;
  return pc === main ? !lost : lost;
}
// 지금 켜져 있고 이어받을 수 있는 PC 이름들
function backups_(kind, tried) {
  var all = readJsonProp_('PCS') || {};
  return Object.keys(all).filter(function (n) {
    var can = all[n].can || [];
    return tried.indexOf(n) < 0 && pcOn_(all[n]) && can.indexOf('takeover') >= 0 && can.indexOf(kind) >= 0 && !(kind === 'invites' && googleLost_(all[n]));
  });
}
function saveSignin_(pc, country, ok) {
  touchPc_(pc, function (e) { e.signin = e.signin || {}; e.signin[country] = { at: new Date().toISOString(), ok: Boolean(ok) }; });
}
// PC가 확인한 나라별 로그인 { regions: { US: true, UK: false } }
function signinReport_(pc, b) {
  var now = new Date().toISOString(), lost = [];
  touchPc_(pc, function (e) {
    e.signin = e.signin || {};
    Object.keys(b.regions || {}).forEach(function (c) {
      if (!COUNTRY_INFO[c] && c !== 'GOOGLE') return;
      var ok = b.regions[c] === true;
      if (!ok && (e.signin[c] || {}).ok !== false) lost.push(c === 'GOOGLE' ? '구글 시트' : COUNTRY_INFO[c].label);
      e.signin[c] = { at: now, ok: ok };
    });
  });
  if (lost.length) log_('경고', '로그인', pc + ' · ' + lost.join('·') + ' 로그인이 풀려 있습니다');
  return { ok: true };
}
// 다음 자동화 1시간 전부터 그 시각까지, PC마다 한 번 로그인 확인을 시킴 (잠금 안에서 부름)
function signinCheckDue_(pc, can) {
  if (can.indexOf('takeover') < 0) return false;
  var sch = autoSchedule_(), now = Date.now(), slots = [];
  var day = Utilities.formatDate(new Date(), AUTO_TZ, 'yyyy-MM-dd'), dow = Number(Utilities.formatDate(new Date(), AUTO_TZ, 'u')) % 7;
  Object.keys(sch).forEach(function (k) {
    var x = sch[k];
    if (!x.on || x.days.indexOf(dow) < 0) return;
    var slot = day + ' ' + x.time, left = Utilities.parseDate(slot, AUTO_TZ, 'yyyy-MM-dd HH:mm').getTime() - now;
    if (left > 0 && left <= SIGNIN_CHECK_MIN * 60000) slots.push(slot);
  });
  if (!slots.length) return false;
  var last = slots.sort()[slots.length - 1], e = (readJsonProp_('PCS') || {})[pc] || {};
  if (e.checked && e.checked >= last) return false;
  touchPc_(pc, function (x) { x.checked = last; });
  return true;
}
function handovers_() { var l = readJsonProp_('HANDOVER'); return Array.isArray(l) ? l : []; }
function saveHandovers_(l) { writeJsonProp_('HANDOVER', l.slice(-HANDOVER_KEEP)); }
function handoverOpen_(x) { return x.status === 'requested' || x.status === 'started'; }
// 같은 실행(일정이면 slot, 버튼이면 요청 id)의 이어받기인지
function sameRun_(x, kind, slot, reqId) { return x.kind === kind && (reqId ? x.reqId === reqId : Boolean(slot) && x.slot === slot); }
function openHandover_(kind, slot, reqId) {
  return handovers_().some(function (x) { return handoverOpen_(x) && sameRun_(x, kind, slot, reqId); });
}
function handoverPublic_() {
  return handovers_().filter(function (x) { return handoverOpen_(x) || minutesSince_(x.finishedAt) < 24 * 60; }).map(function (x) {
    return { id: x.id, kind: x.kind, countries: x.countries, from: x.from, pc: x.pc || '', status: x.status, at: x.at, finishedAt: x.finishedAt || '', note: x.note || '' };
  });
}
function countryNames_(cs) { return cs.map(function (c) { return (COUNTRY_INFO[c] || {}).label || c; }).join('·'); }
function handover_(pc, b) {
  var kind = String(b.kind || ''), list = handovers_(), slot = String(b.slot || ''), reqId = String(b.id || '');
  var cs = (b.countries || []).map(String).filter(function (c, i, a) { return COUNTRY_INFO[c] && a.indexOf(c) === i; });
  if (!pc || !HANDOVER_KINDS[kind] || !cs.length || (!slot && !reqId)) throw new Error('이어받기 요청이 올바르지 않습니다.');
  var lost = Array.isArray(b.lost) ? cs.filter(function (c) { return b.lost.indexOf(c) >= 0; }) : cs;
  lost.forEach(function (c) { saveSignin_(pc, c, false); });
  var parent = list.filter(function (x) { return b.from && x.id === b.from; })[0];
  var tried = (parent ? parent.tried : []).concat(pc), pcs = backups_(kind, tried);
  if (!pcs.length) return { ok: true, none: true };
  var now = new Date().toISOString(), id = Utilities.getUuid();
  list.push({ id: id, kind: kind, slot: slot, reqId: reqId, countries: cs, from: pc, tried: tried, status: 'requested', at: now });
  saveHandovers_(list);
  // 매출 버튼 요청은 결과를 먼저 알렸을 수 있음 → 이어받기가 끝날 때까지 다시 '진행 중'
  var req = kind === 'sales' && reqId ? readJsonProp_('UPDATE_REQUEST') : null;
  if (req && req.id === reqId) { req.status = 'started'; req.startedAt = now; writeJsonProp_('UPDATE_REQUEST', req); }
  log_('경고', '자동화', pc + ' 에서 ' + countryNames_(lost) + ' 로그인이 풀려 ' + AUTO_KINDS[kind] + '를 ' + pcs.join(', ') + ' 에 넘김');
  return { ok: true, id: id, pcs: pcs };
}
// 이 PC가 이어받을 일 (잠금 안에서 부름)
function claimHandover_(pc, can) {
  if (can.indexOf('takeover') < 0) return [];
  var list = handovers_(), now = new Date().toISOString(), out = [];
  list.forEach(function (x) {
    if (x.status !== 'requested' || x.tried.indexOf(pc) >= 0 || can.indexOf(x.kind) < 0) return;
    x.status = 'started'; x.pc = pc; x.startedAt = now;
    out.push({ id: x.id, kind: x.kind, slot: x.slot, reqId: x.reqId, countries: x.countries });
    var prop = reqProp_(x.kind), req = x.reqId ? readJsonProp_(prop) : null;
    if (req && req.id === x.reqId) { req.startedAt = now; writeJsonProp_(prop, req); }
    log_('정보', '자동화', AUTO_KINDS[x.kind] + ' ' + countryNames_(x.countries) + ' → ' + pc + ' 가 이어받음 (' + x.from + ' 로그인 풀림)');
  });
  if (out.length) saveHandovers_(list);
  return out;
}
// 이어받는 PC가 없거나 끝내지 못한 것을 실패로 정리 (잠금 안에서 부름)
function sweepHandovers_() {
  var list = handovers_(), hit = [];
  list.forEach(function (x) {
    if (x.status === 'requested' && minutesSince_(x.at) > HANDOVER_WAIT_MIN) x.note = '이어받을 PC가 응답하지 않음';
    else if (x.status === 'started' && minutesSince_(x.startedAt) > claimMin_(x.kind)) x.note = (x.pc || '') + ' 에서 결과가 오지 않음';
    else return;
    x.status = 'failed'; x.finishedAt = new Date().toISOString();
    hit.push(x);
  });
  if (!hit.length) return;
  saveHandovers_(list);
  hit.forEach(handoverLost_);
}
// 끝내 업데이트하지 못한 나라를 사이트 위쪽 알림에 남기고, 그 실행의 결과를 정리
function handoverLost_(x) {
  if (x.kind === 'sales') {
    var st = readJsonProp_('COLLECT_STATUS') || {}, at = new Date().toISOString();
    x.countries.forEach(function (c) {
      var old = st[c] || {};
      if (old.at && old.at > x.at && old.ok) return;   // 그 사이 다른 실행이 업데이트함
      st[c] = { at: at, ok: false, through: old.through || '', error: '로그인이 필요합니다 — ' + x.from + ' 로그인이 풀렸고 ' + x.note, lastOkAt: old.lastOkAt || '', pc: x.from };
    });
    writeJsonProp_('COLLECT_STATUS', st);
    var req = x.reqId ? readJsonProp_('UPDATE_REQUEST') : null;
    if (req && req.id === x.reqId) {
      req.result = req.result || {};
      x.countries.forEach(function (c) { if (!(req.result[c] || {}).ok) req.result[c] = { ok: false, error: x.note }; });
      writeJsonProp_('UPDATE_REQUEST', req);
    }
  }
  log_('경고', '자동화', AUTO_KINDS[x.kind] + ' ' + countryNames_(x.countries) + ' 이어받기 실패 — ' + x.note);
  settleRun_(x.kind, x.slot, x.reqId);
}
// 한 실행의 최종 결과: 맡은 PC의 결과(own) + 이어받은 결과. 이어받기가 남아 있으면 아직 끝나지 않은 것으로 둠
function settleRun_(kind, slot, reqId) {
  var mine = handovers_().filter(function (x) { return sameRun_(x, kind, slot, reqId); });
  var open = mine.filter(handoverOpen_), bad = mine.filter(function (x) { return x.status === 'failed'; }), now = new Date().toISOString();
  // 한 PC가 실패한 나라를 그다음 PC가 해냈으면 성공
  bad = bad.filter(function (x) { return !x.countries.every(function (c) { return mine.some(function (y) { return y.status === 'done' && y.countries.indexOf(c) >= 0; }); }); });
  var note = mine.map(function (x) {
    return countryNames_(x.countries) + ': ' + (x.status === 'done' ? x.pc + ' 가 이어받아 완료' : x.status === 'failed' ? '이어받기 실패 (' + (x.note || '') + ')'
      : x.status === 'started' ? x.pc + ' 가 이어받아 진행 중' : '이어받을 PC를 기다리는 중');
  }).join(' · ');
  var apply = function (r, running) {
    r.handover = mine.length > 0;
    if (!r.own || open.length) { if (r.own) { r.status = running; r.note = note; delete r.finishedAt; } return; }
    r.status = r.own.ok && !bad.length ? 'done' : 'failed';
    r.finishedAt = now;
    r.note = [r.own.ok && mine.length ? '' : r.own.note, note].filter(Boolean).join(' / ').slice(0, 300);
  };
  if (slot) {
    var runs = readJsonProp_('AUTO_RUNS') || {}, r = runs[kind];
    if (r && r.slot === slot) { apply(r, 'handover'); writeJsonProp_('AUTO_RUNS', runs); }
  }
  if (reqId) {
    var prop = reqProp_(kind), q = readJsonProp_(prop);
    if (q && q.id === reqId && q.own) {
      apply(q, 'started');
      if (kind === 'sales' && q.status === 'failed') q.status = 'done';   // 매출 버튼은 나라별 결과(result)로 실패를 보여 줌
      writeJsonProp_(prop, q);
    }
  }
}
// 관리자: 자동화를 먼저 실행할 PC
function setMainPc(name) {
  changeMain_(name, requireAdmin_());
  return updateStatus_();
}
function changeMain_(name, who) {
  name = pcName_(name);
  if (!(readJsonProp_('PCS') || {})[name]) throw new Error('수집 PC 「' + name + '」를 찾지 못했습니다. 새로고침해 주세요.');
  if (mainPc_() === name) return;
  PropertiesService.getScriptProperties().setProperty('AUTO_MAIN', name);
  log_('정보', '자동화', who + ' — 먼저 실행할 PC: ' + name);
}
// 「B팀 관리제품 자동화」 프로그램(collector/app.mjs)이 쓰는 요청. 토큰이 있는 수집 PC만
//   appStatus            → 두 PC의 상태 · 일정 · 마지막 실행
//   appMain { name }     → 먼저 실행할 PC 바꾸기
//   appRun { kind }      → 매출 · 콘텐츠 · 초대/수락 수를 바로 실행 (먼저 실행하는 PC가 2분 안에 시작)
function appAction_(pc, b) {
  var who = (pc || '수집 PC') + ' 프로그램';
  if (b.action === 'appMain') changeMain_(b.name, who);
  if (b.action === 'appRun') {
    var kind = String(b.kind || '');
    if (!AUTO_KINDS[kind]) throw new Error('실행할 자동화를 알 수 없습니다: ' + kind);
    if (kind === 'invites') {
      var all = readJsonProp_('PCS') || {};
      if (!Object.keys(all).some(function (n) { return pcOn_(all[n]) && (all[n].can || []).indexOf('invites') >= 0; })) throw new Error('구글 시트에 로그인된 수집 PC가 켜져 있지 않습니다. 먼저 구글 시트에 로그인해 주세요.');
    }
    newRequest_(kind, who);
  }
  return { ok: true, pc: pc, names: AUTO_KINDS, status: updateStatus_() };
}
// 버튼 요청을 만듦. 이미 진행 중이면 새로 만들지 않음 (잠금 안에서 부름)
function newRequest_(kind, who) {
  var prop = reqProp_(kind), cur = readJsonProp_(prop);
  var busy = kind === 'sales' ? isUpdateBusy_(cur)
    : cur && (cur.status === 'requested' || (cur.status === 'started' && minutesSince_(cur.startedAt || cur.at) < claimMin_(kind)));
  if (busy) return;
  var req = { id: Utilities.getUuid(), at: new Date().toISOString(), by: who, status: 'requested' };
  if (kind === 'sales') {
    req.countries = [];
    products_().forEach(function (p) { if (req.countries.indexOf(p.country) < 0) req.countries.push(p.country); });
  }
  writeJsonProp_(prop, req);
  log_('정보', '업데이트', who + ' — ' + AUTO_KINDS[kind].replace(' 자동화', '') + ' 업데이트 요청');
}
// id로 로그인 요청 찾기 (키가 'US' 든 'PC|US' 든)
function loginKeyById_(all, id) {
  var k = Object.keys(all).filter(function (x) { return all[x] && all[x].id === id; })[0];
  return k || '';
}

function isUpdateBusy_(req) {
  if (!req || req.status === 'done') return false;
  var since = new Date(req.startedAt || req.at).getTime();
  return Date.now() - since < UPDATE_STALE_MIN * 60000;
}

// 버튼: 관리자만. 이미 진행 중이면 새로 만들지 않고 지금 상태를 돌려줌
function requestUpdate() {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.');
  try {
    newRequest_('sales', me);
  } finally {
    lock.releaseLock();
  }
  return updateStatus_();
}

// ===== 자동화 일정 (관리자 페이지에서 요일·시각을 고름) =====
// 수집 PC가 2분마다 확인(pending)할 때, 정한 요일·시각이 지났고 아직 아무 PC도 맡지 않았으면 그 PC에 맡김.
// PC는 나라별 로그인을 확인해 풀렸으면 저장된 비밀번호로 로그인(인증번호는 관리자 페이지에서)한 뒤 실행하고 결과를 알림(autoDone).
var AUTO_TZ = 'Asia/Seoul';
var AUTO_KINDS = { sales: '매출 자동화', invites: '초대/수락 수 자동화', content: '콘텐츠 자동화' };
var AUTO_DEFAULT = {
  sales:   { on: true, days: [0, 1, 2, 3, 4, 5, 6], time: '15:00' },
  invites: { on: true, days: [1], time: '08:00' },
  content: { on: true, days: [0, 1, 2, 3, 4, 5, 6], time: '09:00' }
};
var AUTO_GRACE_MIN = 180;  // PC가 꺼져 있었으면 정한 시각부터 이 시간 안에 켜질 때 실행
var AUTO_CLAIM_MIN = 150;  // 맡은 PC가 이 시간 안에 결과를 안 보내면 다른 PC가 다시 맡을 수 있음
// 초대/수락 수는 몇 시간 걸림(PC에서 최대 4시간): 아직 쓰고 있는데 다른 PC가 또 맡지 않게 더 기다림
function claimMin_(kind) { return kind === 'invites' ? 270 : AUTO_CLAIM_MIN; }
function autoSchedule_() {
  var s = readJsonProp_('AUTO_SCHEDULE') || {}, out = {};
  Object.keys(AUTO_KINDS).forEach(function (k) {
    var x = s[k] || AUTO_DEFAULT[k];
    out[k] = { on: x.on !== false,
               days: (Array.isArray(x.days) ? x.days : []).map(Number).filter(function (d) { return d >= 0 && d <= 6; }),
               time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x.time)) ? String(x.time) : AUTO_DEFAULT[k].time };
  });
  return out;
}
function getAutoSchedule() {
  requireCompany_();
  return { schedule: autoSchedule_(), runs: readJsonProp_('AUTO_RUNS') || {}, kinds: AUTO_KINDS, content: readJsonProp_('CONTENT_REQUEST'), pcs: pcsStatus_() };
}
function setAutoSchedule(s) {
  var me = requireCompany_();
  if (!isAdmin_(me)) throw new Error('자동화 일정은 관리자만 바꿀 수 있습니다.');
  var clean = {};
  Object.keys(AUTO_KINDS).forEach(function (k) {
    var x = (s || {})[k] || {};
    var days = (Array.isArray(x.days) ? x.days : []).map(Number).filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }).sort();
    var time = String(x.time || '');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(AUTO_KINDS[k] + ' 시각을 확인해 주세요 (예: 09:00).');
    if (x.on !== false && !days.length) throw new Error(AUTO_KINDS[k] + ' 요일을 하나 이상 골라 주세요 (끄려면 「사용」을 끄세요).');
    clean[k] = { on: x.on !== false, days: days, time: time };
  });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.');
  try { writeJsonProp_('AUTO_SCHEDULE', clean); } finally { lock.releaseLock(); }
  var D = ['일', '월', '화', '수', '목', '금', '토'];
  log_('정보', '자동화', me + ' — 일정 변경: ' + Object.keys(clean).map(function (k) {
    var x = clean[k]; return AUTO_KINDS[k] + ' ' + (x.on ? x.days.map(function (d) { return D[d]; }).join('') + ' ' + x.time : '꺼짐');
  }).join(' · '));
  return getAutoSchedule();
}
// 지금 실행할 일정 (잠금 안에서 부름): [{ kind, slot }]
function autoDue_(pc, can) {
  var sch = autoSchedule_(), runs = readJsonProp_('AUTO_RUNS') || {}, now = Date.now(), out = [];
  var day = Utilities.formatDate(new Date(), AUTO_TZ, 'yyyy-MM-dd'), dow = Number(Utilities.formatDate(new Date(), AUTO_TZ, 'u')) % 7;
  Object.keys(sch).forEach(function (k) {
    var x = sch[k];
    if (!x.on || can.indexOf(k) < 0 || x.days.indexOf(dow) < 0) return;
    var slot = day + ' ' + x.time, at = Utilities.parseDate(slot, AUTO_TZ, 'yyyy-MM-dd HH:mm').getTime();
    if (now < at || now - at > AUTO_GRACE_MIN * 60000) return;
    var r = runs[k];
    if (r && r.slot === slot && (r.status !== 'started' || now - new Date(r.at).getTime() < claimMin_(k) * 60000)) return;
    if (behindMain_(pc, k, new Date(at).toISOString()) || (k === 'invites' && invitesElsewhere_(pc))) return;
    runs[k] = { slot: slot, pc: pc, at: new Date(now).toISOString(), status: 'started' };
    out.push({ kind: k, slot: slot });
    log_('정보', '자동화', AUTO_KINDS[k] + ' (' + slot + ') → ' + pc + ' 에서 시작');
  });
  if (out.length) writeJsonProp_('AUTO_RUNS', runs);
  return out;
}
// 사이트의 「콘텐츠 업데이트」 버튼 (관리자만)
function requestContentUpdate() {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.');
  try {
    newRequest_('content', me);
  } finally {
    lock.releaseLock();
  }
  return updateStatus_();
}
function claimContentRequest_(pc, can) {
  if (can.indexOf('content') < 0) return null;
  var r = readJsonProp_('CONTENT_REQUEST');
  if (!r) return null;
  var stale = r.status === 'started' && Date.now() - new Date(r.startedAt || r.at).getTime() > AUTO_CLAIM_MIN * 60000;
  if (r.status !== 'requested' && !stale) return null;
  if (behindMain_(pc, 'content', r.at) || openHandover_('content', '', r.id)) return null;
  r.status = 'started'; r.pc = pc; r.startedAt = new Date().toISOString(); delete r.own;
  writeJsonProp_('CONTENT_REQUEST', r);
  return { id: r.id, by: r.by };
}
function claimInvitesRequest_(pc, can) {
  if (can.indexOf('invites') < 0 || can.indexOf('takeover') < 0) return null;
  var r = readJsonProp_('INVITES_REQUEST');
  if (!r || (r.status !== 'requested' && !(r.status === 'started' && minutesSince_(r.startedAt || r.at) > claimMin_('invites')))) return null;
  if (r.status === 'requested' && minutesSince_(r.at) > 12 * 60) return null;   // 하루 지난 요청을 뒤늦게 실행하지 않음
  if (behindMain_(pc, 'invites', r.at) || invitesElsewhere_(pc)) return null;
  r.status = 'started'; r.pc = pc; r.startedAt = new Date().toISOString(); delete r.own;
  writeJsonProp_('INVITES_REQUEST', r);
  return { id: r.id, by: r.by };
}
// PC가 알리는 결과: { kind, slot?, id?, ok, note } (id = 버튼 요청, 매출은 req 로 보냄), 이어받은 일이면 handover: id 도 보냄
function autoDone_(b) {
  var now = new Date().toISOString(), note = String(b.note || '').slice(0, 300), reqId = String(b.id || b.req || '');
  if (b.handover) {
    var list = handovers_(), h = list.filter(function (y) { return y.id === b.handover; })[0];
    if (h) {
      h.status = b.ok ? 'done' : 'failed'; h.finishedAt = now; h.note = note; h.pc = b.pc || h.pc;
      saveHandovers_(list);
      settleRun_(h.kind, h.slot, h.reqId);
    }
    log_(b.ok ? '정보' : '경고', '자동화', (AUTO_KINDS[b.kind] || b.kind) + ' 이어받기 ' + (b.ok ? '완료' : '실패') + (note ? ' — ' + note : '') + ' · ' + (b.pc || ''));
    return { ok: true };
  }
  var own = { ok: Boolean(b.ok), note: note };
  if (reqId) {
    var prop = reqProp_(b.kind), r = readJsonProp_(prop);
    if (r && r.id === reqId) { r.own = own; writeJsonProp_(prop, r); }
  }
  if (b.slot && AUTO_KINDS[b.kind]) {
    var runs = readJsonProp_('AUTO_RUNS') || {}, x = runs[b.kind];
    if (x && x.slot === b.slot) { x.own = own; writeJsonProp_('AUTO_RUNS', runs); }
  }
  settleRun_(b.kind, String(b.slot || ''), reqId);
  if (b.kind === 'invites') { try { inviteDiffDue_(Boolean(b.ok)); } catch (e) { log_('경고', '초대장', '지난주 대비 계산을 예약하지 못했습니다: ' + errMsg_(e)); } }
  log_(b.ok ? '정보' : '경고', '자동화', (AUTO_KINDS[b.kind] || b.kind) + (b.slot ? ' (' + b.slot + ')' : ' (버튼)') + ' ' + (b.ok ? '완료' : '실패') + (note ? ' — ' + note : '') + ' · ' + (b.pc || ''));
  return { ok: true };
}
// 자동화 전에 로그인이 풀린 나라: 그 PC의 '사이트에서 로그인' 요청을 만들어 id를 줌 (PC가 바로 login.mjs --auto 실행)
function autoLogin_(pc, b) {
  var country = String(b.country || '').toUpperCase();
  if (!COUNTRY_INFO[country]) throw new Error('나라를 알 수 없습니다: ' + country);
  // 이어받을 PC가 있으면 인증번호를 기다리지 않고 그 PC에 넘김 (b.handover: 이 PC도 이어받은 것이면 그 앞의 PC들은 뺌)
  var before = handovers_().filter(function (x) { return b.handover && x.id === b.handover; })[0];
  var backup = HANDOVER_KINDS[b.kind] ? backups_(b.kind, (before ? before.tried : []).concat(pc)) : [];
  var all = readJsonProp_('LOGIN_REQUESTS') || {}, key = loginKey_(pc, country), cur = all[key];
  if (cur && LOGIN_ACTIVE.test(cur.status) && Date.now() - new Date(cur.at).getTime() < 25 * 60000) return { ok: true, busy: true, backup: backup };
  var id = Utilities.getUuid();
  all[key] = { id: id, at: new Date().toISOString(), by: '자동화(' + (AUTO_KINDS[b.kind] || '') + ')', status: 'signing', mode: 'auto', country: country, pc: pc };
  writeJsonProp_('LOGIN_REQUESTS', all);
  log_('정보', '로그인', (pc ? pc + ' · ' : '') + COUNTRY_INFO[country].label + ' 로그인이 풀려 자동화 전에 저장된 비밀번호로 로그인 시작');
  return { ok: true, id: id, backup: backup };
}

// '로그인 창 열기' 버튼: 수집 PC가 2분 안에 그 나라 로그인 창을 띄움 (로그인은 PC 앞에서 사람이 직접)
// mode 'auto' = '사이트에서 로그인' (관리자만): PC가 브라우저에 저장된 비밀번호로 로그인하고, 인증번호는 사이트에서 입력
var LOGIN_ACTIVE = /^(requested|opened|signing|needCode|codeSent|needPc|updating)$/;
function requestLogin(country, mode, pc) {
  var me = requireCompany_();
  country = String(country || '').toUpperCase();
  pc = pcName_(pc);
  if (pc && !(readJsonProp_('PCS') || {})[pc]) throw new Error('수집 PC 「' + pc + '」를 찾지 못했습니다. 새로고침해 주세요.');
  mode = mode === 'auto' ? 'auto' : 'window';
  if (mode === 'auto' && !isAdmin_(me)) throw new Error('사이트에서 로그인은 관리자만 할 수 있습니다.');
  if (!COUNTRY_INFO[country]) throw new Error('나라를 알 수 없습니다: ' + country);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.');
  try {
    var all = readJsonProp_('LOGIN_REQUESTS') || {};
    var key = loginKey_(pc, country);
    var cur = all[key];
    var active = cur && LOGIN_ACTIVE.test(cur.status) && Date.now() - new Date(cur.at).getTime() < 25 * 60000;
    if (!active) {
      all[key] = { id: Utilities.getUuid(), at: new Date().toISOString(), by: me, status: 'requested', mode: mode, country: country, pc: pc };
      writeJsonProp_('LOGIN_REQUESTS', all);
      log_('정보', '로그인', me + ' — ' + (pc ? pc + ' · ' : '') + COUNTRY_INFO[country].label + '(' + COUNTRY_INFO[country].browser + ') ' +
        (mode === 'auto' ? '사이트에서 로그인 요청' : '로그인 창 열기 요청'));
    }
  } finally {
    lock.releaseLock();
  }
  return updateStatus_();
}

// 예전 버전이 매출 업데이트 뒤에 예약해 둔 운영현황 맞추기 트리거 정리 (지금은 매주 월요일 16시에만 채움)
var SYNC_AFTER = 'syncAfterUpdate';
function syncAfterUpdate() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === SYNC_AFTER) ScriptApp.deleteTrigger(t); });
}

function getUpdateStatus() {
  requireCompany_();
  return updateStatus_();
}

// PC가 수집을 끝내고 보내는 결과 { id?, kind, regions: { US: {ok, through, error, ...} } }
function saveRunReport_(b) {
  var status = readJsonProp_('COLLECT_STATUS') || {};
  var at = new Date().toISOString();
  Object.keys(b.regions || {}).forEach(function (c) {
    if (!COUNTRY_INFO[c]) return;
    var r = b.regions[c];
    if (r.account) saveAccount_(c, r.account, b.pc);
    status[c] = { at: at, ok: !!r.ok, through: r.through || (status[c] && status[c].through) || '', error: r.ok ? '' : String(r.error || '').slice(0, 300),
                  lastOkAt: r.ok ? at : (status[c] && status[c].lastOkAt) || '', pc: b.pc || '' };
  });
  writeJsonProp_('COLLECT_STATUS', status);
  touchPc_(b.pc, function (e) {
    Object.keys(b.regions || {}).forEach(function (c) {
      if (!COUNTRY_INFO[c]) return;
      var r = b.regions[c], old = e.collect[c] || {};
      e.collect[c] = { at: at, ok: !!r.ok, through: r.through || old.through || '', error: r.ok ? '' : String(r.error || '').slice(0, 300), lastOkAt: r.ok ? at : old.lastOkAt || '' };
      if (r.ok || /로그인이 필요/.test(String(r.error || ''))) { e.signin = e.signin || {}; e.signin[c] = { at: at, ok: Boolean(r.ok) }; }
    });
  });
  var req = readJsonProp_('UPDATE_REQUEST');
  if (req && b.id && req.id === b.id) {
    // 다른 PC가 이어받은 나라가 남아 있으면 그 결과까지 모은 뒤 끝냄 (settleRun_)
    req.result = Object.assign({}, req.result || {}, b.regions || {});
    if (!openHandover_('sales', '', req.id)) { req.status = 'done'; req.finishedAt = at; }
    writeJsonProp_('UPDATE_REQUEST', req);
  }
  return { ok: true };
}

// 수집 프로그램(PC)이 보내는 요청. 모두 token 이 맞아야 함.
//   { rows: [{day, pid, units, videos, lives, gmv}], products: [{pid, title}] }  → 일별 수치 저장
//   { action: 'products' }  → 매일 수집할 제품(상태 '사용')
//   { action: 'pending' }   → 관리자가 추가해 '수집 대기'인 제품
//   { action: 'done', pid, ok, title, error } → 새 제품 수집 결과 (성공이면 탭 만들고 사이트에 표시)
function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || body.token !== token) {
      log_('경고', '수집', '토큰이 맞지 않는 요청을 거절했습니다.');
      return json_({ ok: false, error: '토큰이 맞지 않습니다.' });
    }
    var pc = pcName_(body.pc);
    body.pc = pc;
    if (body.action === 'products') {
      return json_({ ok: true, products: products_().map(function (p) { return { pid: p.pid, country: p.country }; }) });
    }
    if (body.action === 'inviteAppend') {
      var lockI = LockService.getScriptLock();
      if (!lockI.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try {
        return json_(inviteAppend_(body));
      } finally {
        lockI.releaseLock();
      }
    }
    if (body.action === 'autoDone') {
      var lockD2 = LockService.getScriptLock();
      if (!lockD2.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(autoDone_(body)); } finally { lockD2.releaseLock(); }
    }
    if (body.action === 'autoLogin') {
      var lockL2 = LockService.getScriptLock();
      if (!lockL2.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(autoLogin_(pc, body)); } finally { lockL2.releaseLock(); }
    }
    if (body.action === 'appStatus') return json_(appAction_(pc, body));
    if (body.action === 'loginAlert') return json_(loginAlert_(pc, body));
    if (body.action === 'toolLogin') {
      var lockTl = LockService.getScriptLock();
      if (!lockTl.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(toolLoginReport_(body)); } finally { lockTl.releaseLock(); }
    }
    if (body.action === 'appMain' || body.action === 'appRun') {
      var lockApp = LockService.getScriptLock();
      if (!lockApp.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(appAction_(pc, body)); } finally { lockApp.releaseLock(); }
    }
    if (body.action === 'handover' || body.action === 'signinReport') {
      var lockH = LockService.getScriptLock();
      if (!lockH.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(body.action === 'handover' ? handover_(pc, body) : signinReport_(pc, body)); } finally { lockH.releaseLock(); }
    }
    if (body.action === 'contentJobs') {
      return json_({ ok: true, jobs: contentJobs_() });
    }
    if (body.action === 'contentWrite') {
      var lockC = LockService.getScriptLock();
      if (!lockC.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try {
        return json_(contentWrite_(body));
      } finally {
        lockC.releaseLock();
      }
    }
    if (body.action === 'resendFailed') {
      var lockS = LockService.getScriptLock();
      if (!lockS.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(resendFailed_(body)); } finally { lockS.releaseLock(); }
    }
    // 썸네일 수집 프로그램(thumbs.mjs)이 이어서 받을 영상만 물음: 다른 일은 확인하지 않고 바로 답함
    if (body.action === 'pending' && body.only === 'thumbs') return json_({ ok: true, thumbs: thumbNext_(60) });
    if (body.action === 'pending') {
      PropertiesService.getScriptProperties().setProperty('LAST_POLL', new Date().toISOString());
      if (pc) {
        var lockP = LockService.getScriptLock();
        if (lockP.tryLock(5000)) { try {
          touchPc_(pc, function (e) { e.lastPoll = new Date().toISOString(); if (Array.isArray(body.can)) e.can = body.can.map(String); if (body.ver != null) e.ver = String(body.ver).slice(0, 12); });
          // 먼저 실행하는 PC를 아직 정하지 않았으면, 새 프로그램으로 처음 연락한 PC
          if (!mainPc_() && Array.isArray(body.can) && body.can.indexOf('takeover') >= 0) PropertiesService.getScriptProperties().setProperty('AUTO_MAIN', pc);
        } finally { lockP.releaseLock(); } }
      }
      try { syncTriggerHours_(); } catch (err) { log_('경고', '시스템', '자동 점검 시각 변경 실패: ' + err); }
      var req = readJsonProp_('UPDATE_REQUEST');
      var offer = req && req.status !== 'done' && (req.status === 'requested' || !isUpdateBusy_(req)) ? req : null;
      if (offer && (behindMain_(pc, 'sales', offer.at) || openHandover_('sales', '', offer.id))) offer = null;
      var lr = readJsonProp_('LOGIN_REQUESTS') || {};
      // 이 PC에 보낸 요청 + PC를 정하지 않은 예전 요청
      var logins = Object.keys(lr).filter(function (k) { return lr[k].status === 'requested' && (!lr[k].pc || lr[k].pc === pc); })
        .map(function (k) { return { country: lr[k].country || k, id: lr[k].id, by: lr[k].by, mode: lr[k].mode || 'window' }; });
      var thumbWant = thumbNext_(60);
      // 자동화 일정·콘텐츠 업데이트 버튼: 할 수 있다고 알린 PC(can) 한 대에만 맡김 (PC가 두 대여도 한 번만 실행)
      var can = Array.isArray(body.can) ? body.can.map(String) : [];
      var auto = [], contentReq = null, resend = [], over = [], check = false, invitesReq = null;
      if (pc && can.length) {
        var lockA = LockService.getScriptLock();
        if (lockA.tryLock(10000)) {
          try { auto = autoDue_(pc, can); contentReq = claimContentRequest_(pc, can); invitesReq = claimInvitesRequest_(pc, can); resend = claimResend_(pc, can);
            sweepHandovers_(); over = claimHandover_(pc, can); check = signinCheckDue_(pc, can); } finally { lockA.releaseLock(); }
        }
      }
      return json_({ ok: true, days: NEW_PRODUCT_DAYS, update: offer, logins: logins, toolLogins: toolLoginsFor_(pc), loginAlerts: true, thumbs: thumbWant, auto: auto, content: contentReq, invites: invitesReq, resend: resend, handover: over, checkSignin: check, pending: allProducts_().filter(function (p) { return p.status === STATUS.PENDING && productFor_(pc, p.country); })
        .map(function (p) { return { pid: p.pid, country: p.country, name: p.name }; }) });
    }
    if (body.action === 'videoMore') {
      var lockV = LockService.getScriptLock();
      if (!lockV.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try { return json_(saveVideoMore_(body)); } finally { lockV.releaseLock(); }
    }
    if (body.action === 'thumbs') {
      var lockT = LockService.getScriptLock();
      if (!lockT.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 작업이 진행 중입니다.' });
      try { return json_({ ok: true, saved: saveThumbs_(body.thumbs, body.failed) }); } finally { lockT.releaseLock(); }
    }
    if (body.action === 'loginStatus') {
      var lockL = LockService.getScriptLock();
      if (!lockL.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try {
        var lm = readJsonProp_('LOGIN_REQUESTS') || {};
        var lkey = loginKeyById_(lm, body.id) || body.country;
        var e0 = lm[lkey];
        if (body.account) saveAccount_(body.country, body.account, pc);
        if (e0 && e0.id === body.id) {
          // 지금 진행 중인 요청의 화면만 저장 (예전 로그인 창이 보낸 화면은 무시)
          var saved = body.shot ? saveLoginShot_(lkey, String(body.shot)) : false;
          // 화면 캡처만 보낸 경우(status 없음)는 상태를 바꾸지 않음
          if (!body.status) {
            if (saved) { e0.shotAt = new Date().toISOString(); writeJsonProp_('LOGIN_REQUESTS', lm); }
            return json_({ ok: true });
          }
          // PC가 인증번호를 입력한 뒤 상태를 알리면 그 번호를 지움 (가져가는 도중 응답이 끊겨도 다시 받을 수 있게)
          if (body.status !== 'needCode') CacheService.getScriptCache().remove('LOGIN_CODE_' + body.id);
          e0.status = String(body.status || '');
          e0.error = String(body.error || '').slice(0, 300);
          e0.hint = String(body.hint || '').slice(0, 200);
          e0.shotAt = saved ? new Date().toISOString() : (e0.shotAt || '');
          e0[e0.status + 'At'] = new Date().toISOString();
          writeJsonProp_('LOGIN_REQUESTS', lm);
          if (e0.status === 'updating' || e0.status === 'done') saveSignin_(pc, body.country, true);
          if (e0.status === 'done' || e0.status === 'failed') {
            log_(e0.status === 'done' ? '정보' : '경고', '로그인', (COUNTRY_INFO[body.country] || {}).label + ' 로그인 ' + (e0.status === 'done' ? '완료 후 업데이트함' : '실패: ' + e0.error));
          }
        }
        return json_({ ok: true });
      } finally {
        lockL.releaseLock();
      }
    }
    // 사이트에서 입력한 인증번호를 PC가 가져감 (PC가 다음 상태를 알릴 때 지움)
    if (body.action === 'loginCode') {
      var cache = CacheService.getScriptCache();
      var code = body.id ? cache.get('LOGIN_CODE_' + body.id) : null;
      return json_({ ok: true, code: code || '' });
    }
    if (body.action === 'updateStarted') {
      var r0 = readJsonProp_('UPDATE_REQUEST');
      if (r0 && r0.id === body.id) { r0.status = 'started'; r0.startedAt = new Date().toISOString(); if (pc) r0.pc = pc; delete r0.own; writeJsonProp_('UPDATE_REQUEST', r0); }
      return json_({ ok: true });
    }
    if (body.action === 'runReport') {
      var lockR = LockService.getScriptLock();
      if (!lockR.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try {
        return json_(saveRunReport_(body));
      } finally {
        lockR.releaseLock();
      }
    }
    if (body.action === 'done') {
      var lockD = LockService.getScriptLock();
      if (!lockD.tryLock(LOCK_WAIT_MS)) return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다.' });
      try {
        return json_(finishCollection_(body));
      } finally {
        lockD.releaseLock();
      }
    }
    // PRD 예외 1: 다른 저장이 진행 중이면 잠시 기다렸다가 처리
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) {
      log_('경고', '수집', '다른 저장이 끝나지 않아 이번 요청을 처리하지 못했습니다. 수집 프로그램이 다시 보냅니다.');
      return json_({ ok: false, retry: true, error: '다른 저장이 진행 중입니다. 잠시 후 다시 보내 주세요.' });
    }
    var result;
    try {
      ensureAllSheets_();
      salesChanged_(true);
      result = upsertRows_(body.rows || []);
      if (body.products && body.products.length) updateTitles_(body.products);
      SpreadsheetApp.flush();
      salesChanged_(false);
    } finally {
      lock.releaseLock();
    }
    log_('정보', '수집', '저장 완료: 새 줄 ' + result.inserted + ', 갱신 ' + result.updated +
      (result.skipped ? ', 건너뜀 ' + result.skipped : '') + ' (전체 ' + result.total + '줄)');
    return json_(Object.assign({ ok: true }, result));
  } catch (err) {
    // PRD 예외 7: 모든 오류는 로그 탭에
    log_('오류', '수집', String(err && err.message ? err.message : err));
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

// ===== 자동 점검 (트리거) ========================================

// 매일 오전 10시: 제품별로 데이터가 끊기지 않았는지 확인해 로그에 남김
function dailyCheck() {
  ensureAllSheets_();
  var latest = latestByPid_();
  var stale = [];
  products_().forEach(function (p) {
    var d = latest[p.pid];
    if (!d || isStale_(d)) stale.push(label_(p) + '(' + (d || '없음') + ')');
  });
  if (stale.length) {
    log_('경고', '자동 점검', STALE_DAYS + '일 넘게 새 데이터가 없는 제품: ' + stale.join(', ') + ' — 틱톡샵 수집을 확인하세요.');
  } else {
    log_('정보', '자동 점검', '모든 제품 데이터가 최신입니다.');
  }
}

// ===== 저장 로직 =================================================

// 날짜+PID가 같으면 덮어쓰고(PRD 예외 4), 없으면 새 줄 추가. 날짜순·제품순으로 정렬해 저장.
function upsertRows_(rows) {
  var ss = ss_();
  var tz = ss.getSpreadsheetTimeZone();
  var sheet = getOrCreateSheet_(RAW_SHEET, RAW_HEADERS);
  formatRawSheet_(sheet);

  // 사용 중이거나 수집 대기 중인 제품만 받음 (제외된 제품의 데이터는 더 쌓지 않음)
  var byPid = {};
  var order = {};
  allProducts_().forEach(function (p, i) {
    order[p.pid] = i;
    if (p.status !== STATUS.REMOVED) byPid[p.pid] = p;
  });

  var last = sheet.getLastRow();
  var data = last > 1 ? sheet.getRange(2, 1, last - 1, RAW_HEADERS.length).getValues() : [];
  var index = {};
  data.forEach(function (r, i) { index[dayKey_(r[0], tz) + '|' + String(r[3])] = i; });

  var now = new Date();
  var inserted = 0, updated = 0, skipped = 0;
  var names = ['판매수', '비디오', '라이브', 'GMV'];

  rows.forEach(function (x) {
    var pid = String(x.pid || '').trim();
    var p = byPid[pid];
    if (!p) {
      log_('경고', pid || '(PID 없음)', '제품목록에 없거나 제외된 PID라 저장하지 않았습니다.');
      skipped++;
      return;
    }
    var day = String(x.day || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      log_('경고', label_(p), '날짜 형식이 이상해 건너뜀: ' + day);
      skipped++;
      return;
    }
    // PRD 예외 3: 한 항목이 비어도 나머지는 저장, 빈 항목만 로그
    var missing = [];
    var vals = ['units', 'videos', 'lives', 'gmv'].map(function (k, j) {
      var v = x[k];
      if (v === null || v === undefined || v === '' || !isFinite(Number(v))) {
        missing.push(names[j]);
        return '';
      }
      return Number(v);
    });
    if (missing.length) log_('경고', label_(p), day + ' 일부 값 없음: ' + missing.join(', '));

    var row = [Utilities.parseDate(day, tz, 'yyyy-MM-dd'), p.country, p.name || pid, pid,
               vals[0], vals[1], vals[2], vals[3], CURRENCY[p.country], now];
    var key = day + '|' + pid;
    if (index.hasOwnProperty(key)) {
      data[index[key]] = row;
      updated++;
    } else {
      index[key] = data.length;
      data.push(row);
      inserted++;
    }
  });

  data.sort(function (a, b) {
    var da = a[0] instanceof Date ? a[0].getTime() : 0;
    var db = b[0] instanceof Date ? b[0].getTime() : 0;
    if (da !== db) return da - db;
    return (order[String(a[3])] || 0) - (order[String(b[3])] || 0);
  });
  if (data.length) sheet.getRange(2, 1, data.length, RAW_HEADERS.length).setValues(data);
  return { inserted: inserted, updated: updated, skipped: skipped, total: data.length };
}

// 틱톡샵 공식 제품명 · 셀러센터 제품 이미지를 제품목록 탭에 기록
function updateTitles_(products) {
  var sheet = getOrCreateSheet_(LIST_SHEET, LIST_HEADERS);
  var last = sheet.getLastRow();
  if (last < 2) return;
  var pids = sheet.getRange(2, 4, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
  products.forEach(function (x) {
    var i = pids.indexOf(String(x.pid));
    if (i >= 0 && x.title) sheet.getRange(i + 2, 8).setValue(String(x.title));
    if (i >= 0 && isImageUrl_(x.cover)) sheet.getRange(i + 2, 7).setValue(String(x.cover));
  });
  _productsCache = null;
}

// ===== 제품목록 (시트가 기준) ======================================

var _productsCache = null;

// 제품목록 탭의 모든 제품 (상태 무관). 각 항목: { row, country, name, pid, tab, status, note, title, image, addedBy, addedAt }
function allProducts_() {
  if (_productsCache) return _productsCache;
  var sheet = ss_().getSheetByName(LIST_SHEET);
  var out = [];
  if (sheet && sheet.getLastRow() > 1) {
    var w = Math.min(LIST_HEADERS.length, sheet.getMaxColumns());
    sheet.getRange(2, 1, sheet.getLastRow() - 1, w).getValues().forEach(function (r, i) {
      var pid = String(r[3] || '').trim();
      var country = String(r[1] || '').trim();
      if (!pid || !COUNTRY_INFO[country]) return;
      out.push({ row: i + 2, country: country, name: String(r[2] || ''), pid: pid, image: String(r[6] || ''), title: String(r[7] || ''),
                 tab: String(r[8] || ''), status: String(r[9] || STATUS.ACTIVE), note: String(r[10] || ''),
                 addedBy: String(r[11] || ''), addedAt: r[12],
                 sheet: productSheetRef_(r[LINK_COL - 1], r[LINK_COL], r[LINK_COL + 1]) });
    });
  }
  _productsCache = out;
  return out;
}

// 사이트·대시보드·매일 수집에 쓰는 제품 (상태 '사용')
function products_() {
  return allProducts_().filter(function (p) { return p.status === STATUS.ACTIVE; });
}

// 제품목록 탭 준비: 비어 있으면 SEED_PRODUCTS 로 채우고, 새로 생긴 열(탭 이름·상태 …)을 채움
function ensureProductList_() {
  var sheet = getOrCreateSheet_(LIST_SHEET, LIST_HEADERS);
  listSheet_();
  sheet.getRange(1, 1, 1, LIST_HEADERS.length).setValues([LIST_HEADERS]).setFontWeight('bold').setBackground('#f1f3f4');
  if (sheet.getLastRow() < 2) {
    var n = SEED_PRODUCTS.length;
    sheet.getRange(2, 4, n, 1).setNumberFormat('@');
    sheet.getRange(2, 1, n, LIST_HEADERS.length).setValues(SEED_PRODUCTS.map(function (p) {
      return ['', p.country, p.name, p.pid, CURRENCY[p.country], label_(p), imageUrl_(p.pid), '', p.tab, STATUS.ACTIVE, '', '', '', '', '', ''];
    }));
  }
  var seedTab = {};
  SEED_PRODUCTS.forEach(function (p) { seedTab[p.pid] = p.tab; });
  var last = sheet.getLastRow();
  var vals = sheet.getRange(2, 1, last - 1, LIST_HEADERS.length).getValues();
  vals.forEach(function (r, i) {
    var pid = String(r[3] || '');
    if (!pid) return;
    if (!r[8]) sheet.getRange(i + 2, 9).setValue(seedTab[pid] || tabNameFor_({ name: String(r[2] || pid), country: String(r[1]) }));
    if (!r[9]) sheet.getRange(i + 2, 10).setValue(STATUS.ACTIVE);
  });
  _productsCache = null;
  refreshProductRows_();
  sheet.setColumnWidth(1, 80);
  sheet.setColumnWidth(6, 220);
  sheet.setColumnWidth(7, 320);
  sheet.setColumnWidth(9, 180);
  sheet.setColumnWidth(11, 260);
}

// 각 줄의 이미지 수식·통화·표시 이름·기본 이미지 주소를 맞춤
function refreshProductRows_() {
  var sheet = listSheet_();
  if (!sheet || sheet.getLastRow() < 2) return;
  var n = sheet.getLastRow() - 1;
  sheet.getRange(2, 4, n, 1).setNumberFormat('@');
  var vals = sheet.getRange(2, 1, n, LIST_HEADERS.length).getValues();
  vals.forEach(function (r, i) {
    var row = i + 2;
    var p = { country: String(r[1]), name: String(r[2] || r[3]), pid: String(r[3]) };
    if (!p.pid) return;
    if (!r[6]) sheet.getRange(row, 7).setValue(imageUrl_(p.pid));
    sheet.getRange(row, 5).setValue(CURRENCY[p.country] || '');
    sheet.getRange(row, 6).setValue(label_(p));
    sheet.getRange(row, 1).setFormula('=IF(G' + row + '="", "", IMAGE(G' + row + '))');
  });
  sheet.setRowHeights(2, n, 64);
  _productsCache = null;
}

// 제품목록 탭: 새로 생긴 열(연동 시트 …)이 들어갈 칸과 머리글을 맞춤 (예전 시트에도 안전하게)
function listSheet_() {
  var sheet = ss_().getSheetByName(LIST_SHEET);
  if (!sheet) return sheet;
  var need = LIST_HEADERS.length - sheet.getMaxColumns();
  if (need > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), need);
  var head = sheet.getRange(1, 1, 1, LIST_HEADERS.length).getValues()[0];
  if (head.some(function (h, i) { return i >= LINK_COL - 1 && String(h) !== LIST_HEADERS[i]; })) {
    sheet.getRange(1, LINK_COL, 1, LIST_HEADERS.length - LINK_COL + 1).setValues([LIST_HEADERS.slice(LINK_COL - 1)])
      .setFontWeight('bold').setBackground('#f1f3f4');
  }
  return sheet;
}

// 제품목록 14~16열 → { id, gid, url, name, tab } (없으면 null)
function productSheetRef_(url, name, tab) {
  var ref = sheetRefFrom_(url);
  if (!ref.id) return null;
  return { id: ref.id, gid: ref.gid, name: String(name || ''), tab: String(tab || ''),
           url: 'https://docs.google.com/spreadsheets/d/' + ref.id + '/edit' + (ref.gid != null ? '#gid=' + ref.gid : '') };
}

function setProductFields_(p, fields) {
  var sheet = listSheet_();
  var col = { name: 3, image: 7, title: 8, tab: 9, status: 10, note: 11, addedBy: 12, addedAt: 13 };
  Object.keys(fields).forEach(function (k) { sheet.getRange(p.row, col[k]).setValue(fields[k]); });
  _productsCache = null;
}

// 탭 이름: 제품명 + 국가 (예: TX크림US). 시트에서 못 쓰는 글자는 빼고, 겹치면 숫자를 붙임
function tabNameFor_(p) {
  var base = String(p.name || p.pid).replace(/[\[\]\*\?:\/\\]/g, '').trim().slice(0, 80) + (p.country || '');
  var ss = ss_();
  var name = base, k = 2;
  while (ss.getSheetByName(name) && name !== p.tab) name = base + ' ' + (k++);
  return name;
}

// 틱톡샵 제품명에서 짧은 이름 만들기: "[Dr.Melaxin Official] TXA Cream 50ml, ..." → "TXA Cream 50ml"
function shortTitle_(title) {
  var t = String(title || '').replace(/^\s*\[[^\]]*\]\s*/, '');
  t = t.split(/[|,–-]/)[0].trim();
  return t.slice(0, 40) || String(title || '').slice(0, 40);
}

// 새 제품 수집 결과 처리 (PC가 'done'으로 보냄)
function finishCollection_(b) {
  _productsCache = null;
  var p = allProducts_().filter(function (x) { return x.pid === String(b.pid); })[0];
  if (!p) return { ok: false, error: '제품목록에 없는 PID: ' + b.pid };
  if (!b.ok) {
    setProductFields_(p, { status: STATUS.FAILED, note: String(b.error || '알 수 없는 오류').slice(0, 300) });
    log_('경고', label_(p), '새 제품 수집 실패: ' + b.error);
    return { ok: true, status: STATUS.FAILED };
  }
  var name = p.name || shortTitle_(b.title) || p.pid;
  var fields = { status: STATUS.ACTIVE, note: '', name: name };
  if (b.title) fields.title = String(b.title);
  if (isImageUrl_(b.cover)) fields.image = String(b.cover);
  p.name = name;
  if (!p.tab || ss_().getSheetByName(p.tab) === null) fields.tab = tabNameFor_(p);
  setProductFields_(p, fields);
  refreshProductRows_();
  p = allProducts_().filter(function (x) { return x.pid === String(b.pid); })[0];
  buildProductTab_(p);
  rebuildViews_();
  log_('정보', label_(p), '새 제품 추가 완료 — 탭 "' + p.tab + '" 만들고 사이트에 표시');
  try { syncProductSheets_({ only: p.pid }); } catch (e) { log_('경고', label_(p), '시트 연동 실패: ' + errMsg_(e)); }
  return { ok: true, status: STATUS.ACTIVE, tab: p.tab };
}

// 제품이 바뀐 뒤 요약·대시보드 탭 다시 그리기
function rebuildViews_() {
  _productsCache = null;
  buildSummary_();
  buildDashboard_();
  removeOldVideoSheet_();
}

// ===== 탭·헤더 준비 (PRD 예외 6: 없으면 스스로 만듦) ===============

function ensureAllSheets_() {
  formatRawSheet_(getOrCreateSheet_(RAW_SHEET, RAW_HEADERS));
  getOrCreateSheet_(LIST_SHEET, LIST_HEADERS);
  getOrCreateSheet_(LOG_SHEET, LOG_HEADERS);
  var ss = ss_();
  if (!ss.getSheetByName(SUMMARY_SHEET)) ss.insertSheet(SUMMARY_SHEET);
  if (!ss.getSheetByName(DASH_SHEET)) ss.insertSheet(DASH_SHEET);
}

function getOrCreateSheet_(name, headers) {
  var ss = ss_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  var first = sheet.getRange(1, 1).getValue();
  if (first === '' || first === null) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#f1f3f4');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// 원본데이터 칸 형식: PID는 글자로(19자리 숫자가 반올림되지 않게), 날짜·숫자 형식 지정
function formatRawSheet_(sheet) {
  var rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 4, rows, 1).setNumberFormat('@');
  sheet.getRange(2, 1, rows, 1).setNumberFormat('yyyy-mm-dd');
  sheet.getRange(2, 5, rows, 3).setNumberFormat('#,##0');
  sheet.getRange(2, 8, rows, 1).setNumberFormat('#,##0.00');
  sheet.getRange(2, 10, rows, 1).setNumberFormat('yyyy-mm-dd hh:mm');
}

// ===== 제품별 탭 (예: 다크서클 커버 아이크림US) ====================
// 제품마다 한 탭: 이미지, 기간별(당일·7·30일·이번 달·60·90일) 합계, 일별 표(최근 날짜가 위), 차트 3개.
// 표는 원본데이터에서 그 제품만 골라 보여 주는 수식이라, 데이터가 들어오면 저절로 늘어남.

function buildProductTabs_() {
  products_().forEach(buildProductTab_);
}

function buildProductTab_(p) {
  var ss = ss_();
  if (!p.tab) return;
  (function () {
    var sh = ss.getSheetByName(p.tab) || ss.insertSheet(p.tab);
    if (sh.isSheetHidden()) sh.showSheet();
    sh.getCharts().forEach(function (c) { sh.removeChart(c); });
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
    sh.clear();

    var R = RAW_SHEET + '!';
    var pidText = '"' + p.pid + '"';
    sh.setColumnWidth(1, 110);
    for (var c = 2; c <= 5; c++) sh.setColumnWidth(c, 100);

    sh.getRange('A1:E1').merge().setValue(label_(p)).setFontSize(16).setFontWeight('bold');
    sh.getRange('A2').setValue('PID');
    sh.getRange('B2:C2').merge().setNumberFormat('@').setValue(p.pid);
    sh.getRange('A3').setValue('통화');
    sh.getRange('B3').setValue(CURRENCY[p.country]);
    sh.getRange('A4').setValue('최근일');
    sh.getRange('B4').setFormula('=IFERROR(MAX(FILTER(' + R + '$A$2:$A, ' + R + '$D$2:$D=' + pidText + ')), "")').setNumberFormat('yyyy-mm-dd');
    sh.getRange('A2:A4').setFontColor('#666666');

    // 기간별 합계 (최근일 기준): 당일 · 7일 · 30일 · 이번 달 · 60일 · 90일
    sh.getRange('A6:E6').setValues([['기간', '판매수', '비디오', '라이브', 'GMV']]).setFontWeight('bold').setBackground('#f1f3f4');
    var spans = [['당일', 1], ['최근 7일', 7], ['최근 30일', 30], ['이번 달', 'month'], ['최근 60일', 60], ['최근 90일', 90]];
    spans.forEach(function (w, i) {
      var row = 7 + i;
      sh.getRange(row, 1).setValue(w[0]);
      var from = w[1] === 'month' ? R + '$A$2:$A>=DATE(YEAR($B$4), MONTH($B$4), 1)' : R + '$A$2:$A>$B$4-' + w[1];
      [['E', 2], ['F', 3], ['G', 4], ['H', 5]].forEach(function (k) {
        sh.getRange(row, k[1]).setFormula('=IF($B$4="", "", IFERROR(SUM(FILTER(' + R + '$' + k[0] + '$2:$' + k[0] + ', ' +
          R + '$D$2:$D=' + pidText + ', ' + from + ', ' + R + '$A$2:$A<=$B$4)), 0))');
      });
    });
    sh.getRange('B7:D12').setNumberFormat('#,##0');
    sh.getRange('E7:E12').setNumberFormat(CURRENCY_SYMBOL[CURRENCY[p.country]] + '#,##0.00');

    // 제품 이미지
    sh.getRange('G1:H5').merge().setFormula('=IFERROR(IMAGE(INDEX(' + LIST_SHEET + '!$G$2:$G, MATCH($B$2, ' + LIST_SHEET + '!$D$2:$D, 0))), "")');

    // 일별 표 (최근 날짜가 맨 위)
    sh.getRange('A14').setValue('일별 데이터').setFontWeight('bold');
    sh.getRange('A15:E15').setValues([['날짜', '판매수', '비디오', '라이브', 'GMV']]).setFontWeight('bold').setBackground('#f1f3f4');
    sh.getRange('A16').setFormula('=IFERROR(SORT(FILTER({' + R + '$A$2:$A, ' + R + '$E$2:$H}, ' + R + '$D$2:$D=' + pidText + '), 1, FALSE), "")');
    sh.getRange('A16:A1000').setNumberFormat('yyyy-mm-dd');
    sh.getRange('B16:D1000').setNumberFormat('#,##0');
    sh.getRange('E16:E1000').setNumberFormat(CURRENCY_SYMBOL[CURRENCY[p.country]] + '#,##0.00');
    sh.setFrozenRows(15);

    // 차트 3개 (표 오른쪽, 고정된 머리 줄 아래에 배치해 겹치지 않게)
    addChart_(sh, Charts.ChartType.LINE, ['A15:A1000', 'E15:E1000'], 16, 7, '일별 GMV (' + CURRENCY[p.country] + ')', ['#2563eb']);
    addChart_(sh, Charts.ChartType.COLUMN, ['A15:A1000', 'B15:B1000'], 32, 7, '일별 판매수', ['#16a34a']);
    addChart_(sh, Charts.ChartType.LINE, ['A15:A1000', 'C15:D1000'], 48, 7, '일별 비디오 · 라이브 수', ['#f59e0b', '#db2777']);
  })();
}

// ===== 예전 영상목록 탭 지우기 =====
function removeOldVideoSheet_() {
  var sh = ss_().getSheetByName(OLD_VIDEO_SHEET);
  if (!sh) return false;
  ss_().deleteSheet(sh);
  return true;
}

// ===== 전체요약 탭 ===============================================

function buildSummary_() {
  var PRODUCTS = products_();
  var ss = ss_();
  var sh = ss.getSheetByName(SUMMARY_SHEET) || ss.insertSheet(SUMMARY_SHEET);
  sh.clear();
  var headers = ['이미지', '국가', '제품명', '통화', 'PID', '최근일', '최근일 판매수', '최근일 GMV',
                 '7일 판매수', '7일 비디오', '7일 라이브', '7일 GMV', '30일 GMV', '이번 달 GMV', '60일 GMV', '90일 GMV', 'GMV 추이(30일)'];
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#f1f3f4').setWrap(true);
  sh.setFrozenRows(1);

  var n = PRODUCTS.length;
  if (!n) return;
  sh.getRange(2, 5, n, 1).setNumberFormat('@');
  sh.getRange(2, 2, n, 4).setValues(PRODUCTS.map(function (p) { return [p.country, p.name, CURRENCY[p.country], p.pid]; }));

  var R = RAW_SHEET + '!';
  var A = R + '$A$2:$A', D = R + '$D$2:$D';
  var col = function (c) { return R + '$' + c + '$2:$' + c; };
  for (var i = 0; i < n; i++) {
    var r = i + 2;
    var pid = '$E' + r, last = '$F' + r;
    var sumIn = function (c, from) {
      return '=IF(' + last + '="", "", IFERROR(SUM(FILTER(' + col(c) + ', ' + D + '=' + pid + ', ' +
        A + '>' + last + '-' + from + ', ' + A + '<=' + last + ')), 0))';
    };
    sh.getRange(r, 1).setFormula('=IFERROR(IMAGE(INDEX(' + LIST_SHEET + '!$G$2:$G, MATCH(' + pid + ', ' + LIST_SHEET + '!$D$2:$D, 0))), "")');
    sh.getRange(r, 6).setFormula('=IFERROR(MAX(FILTER(' + A + ', ' + D + '=' + pid + ')), "")');
    sh.getRange(r, 7).setFormula(sumIn('E', 1));
    sh.getRange(r, 8).setFormula(sumIn('H', 1));
    sh.getRange(r, 9).setFormula(sumIn('E', 7));
    sh.getRange(r, 10).setFormula(sumIn('F', 7));
    sh.getRange(r, 11).setFormula(sumIn('G', 7));
    sh.getRange(r, 12).setFormula(sumIn('H', 7));
    sh.getRange(r, 13).setFormula(sumIn('H', 30));
    // 이번 달: 최근일이 속한 달 1일 ~ 최근일
    sh.getRange(r, 14).setFormula('=IF(' + last + '="", "", IFERROR(SUM(FILTER(' + col('H') + ', ' + D + '=' + pid + ', ' +
      A + '>=DATE(YEAR(' + last + '), MONTH(' + last + '), 1), ' + A + '<=' + last + ')), 0))');
    sh.getRange(r, 15).setFormula(sumIn('H', 60));
    sh.getRange(r, 16).setFormula(sumIn('H', 90));
    sh.getRange(r, 17).setFormula('=IF(' + last + '="", "", IFERROR(SPARKLINE(INDEX(SORT(FILTER({' + A + ', ' + col('H') + '}, ' +
      D + '=' + pid + ', ' + A + '>' + last + '-30), 1, TRUE), 0, 2), {"charttype","line";"color","#2563eb";"linewidth",2}), ""))');
    // GMV는 그 나라 통화 기호로 표시 (환산하지 않음)
    var sym = CURRENCY_SYMBOL[CURRENCY[PRODUCTS[i].country]];
    sh.getRange(r, 8).setNumberFormat(sym + '#,##0.00');
    sh.getRange(r, 12, 1, 5).setNumberFormat(sym + '#,##0.00');
  }

  // 통화별 합계 (다른 통화끼리는 더하지 않음)
  var t = n + 3;
  sh.getRange(t - 1, 3).setValue('통화별 합계').setFontWeight('bold');
  ['USD', 'GBP', 'EUR'].forEach(function (cur, k) {
    var row = t + k;
    sh.getRange(row, 3).setValue(cur + ' 제품 합계');
    sh.getRange(row, 4).setValue(cur);
    [8, 12, 13, 14, 15, 16].forEach(function (c) {
      var L = String.fromCharCode(64 + c);
      sh.getRange(row, c).setFormula('=SUMIF($D$2:$D$' + (n + 1) + ', $D' + row + ', ' + L + '$2:' + L + '$' + (n + 1) + ')')
        .setNumberFormat(CURRENCY_SYMBOL[cur] + '#,##0.00').setFontWeight('bold');
    });
    [7, 9, 10, 11].forEach(function (c) {
      var L = String.fromCharCode(64 + c);
      sh.getRange(row, c).setFormula('=SUMIF($D$2:$D$' + (n + 1) + ', $D' + row + ', ' + L + '$2:' + L + '$' + (n + 1) + ')')
        .setNumberFormat('#,##0').setFontWeight('bold');
    });
  });

  sh.getRange(2, 6, n, 1).setNumberFormat('yyyy-mm-dd');
  sh.getRange(2, 7, n, 1).setNumberFormat('#,##0');
  sh.getRange(2, 9, n, 3).setNumberFormat('#,##0');
  sh.setRowHeights(2, n, 64);
  sh.setColumnWidth(1, 80);
  sh.setColumnWidth(3, 190);
  sh.setColumnWidth(5, 170);
  sh.setColumnWidth(17, 160);
  sh.getRange(2, 1, n, headers.length).setVerticalAlignment('middle');
}

// ===== 대시보드 탭 ===============================================

function buildDashboard_() {
  var PRODUCTS = products_();
  var ss = ss_();
  var sh = ss.getSheetByName(DASH_SHEET) || ss.insertSheet(DASH_SHEET);
  sh.getCharts().forEach(function (c) { sh.removeChart(c); });
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).clearDataValidations();
  try { ss.setActiveSheet(sh); ss.moveActiveSheet(1); } catch (e) { /* 웹 앱에서 부를 때는 탭 순서를 건드리지 않음 */ }

  var n = PRODUCTS.length;
  if (!n) return;
  sh.setColumnWidth(1, 110);
  for (var c = 2; c <= 12; c++) sh.setColumnWidth(c, 110);
  for (var c2 = 13; c2 <= 17; c2++) sh.setColumnWidth(c2, 100);

  sh.getRange('A1:F1').merge().setValue('담당품목 매출 대시보드').setFontSize(18).setFontWeight('bold');

  // 선택 칸
  sh.getRange('A3').setValue('제품 선택');
  sh.getRange('A4').setValue('기간');
  sh.getRange('A5').setValue('데이터 기준일');
  sh.getRange('A6').setValue('통화');
  sh.getRange('A3:A6').setFontWeight('bold');
  sh.getRange('C3:F3').merge().setValue(label_(PRODUCTS[0])).setBackground('#fff8e1')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PRODUCTS.map(label_), true).setAllowInvalid(false).build());
  sh.getRange('C4').setValue(30).setBackground('#fff8e1')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PERIODS, true).setAllowInvalid(false).build());
  sh.getRange('C5').setFormula('=N2').setNumberFormat('yyyy-mm-dd');
  sh.getRange('C6').setFormula('=N5');
  sh.getRange('D4').setValue('← 1(당일)·7·30·60·90일 · 이번 달 중 선택').setFontColor('#888888');

  // 계산용 칸 (M1:N5)
  var L = LIST_SHEET + '!';
  sh.getRange('M1:M5').setValues([['PID'], ['기준일'], ['시작일'], ['이미지 주소'], ['통화']]).setFontColor('#888888');
  sh.getRange('N1').setFormula('=IFERROR(INDEX(' + L + '$D$2:$D, MATCH($C$3, ' + L + '$F$2:$F, 0)), "")');
  sh.getRange('N2').setFormula('=IFERROR(MAX(FILTER(' + RAW_SHEET + '!$A$2:$A, ' + RAW_SHEET + '!$D$2:$D=$N$1)), "")').setNumberFormat('yyyy-mm-dd');
  sh.getRange('N3').setFormula('=IF($N$2="", "", IF($C$4="이번 달", DATE(YEAR($N$2), MONTH($N$2), 1), $N$2-$C$4+1))').setNumberFormat('yyyy-mm-dd');
  sh.getRange('N4').setFormula('=IFERROR(INDEX(' + L + '$G$2:$G, MATCH($C$3, ' + L + '$F$2:$F, 0)), "")');
  sh.getRange('N5').setFormula('=IFERROR(INDEX(' + L + '$E$2:$E, MATCH($C$3, ' + L + '$F$2:$F, 0)), "")');
  sh.getRange('N1:N5').setFontColor('#888888');

  // 제품 이미지
  sh.getRange('H2:I6').merge().setFormula('=IF($N$4="", "", IMAGE($N$4))');
  sh.setRowHeights(2, 5, 26);

  // 요약 숫자 (기간 합계 / 최근일)
  sh.getRange('A9').setValue('기간 합계');
  sh.getRange('A10').setValue('최근일');
  sh.getRange('A9:A10').setFontWeight('bold');
  var kpis = [['B', 'C', '판매수', 'N', '#,##0'], ['D', 'E', '비디오', 'O', '#,##0'],
              ['F', 'G', '라이브', 'P', '#,##0'], ['H', 'I', null, 'Q', '#,##0.00']];
  kpis.forEach(function (k) {
    var lab = sh.getRange(k[0] + '8:' + k[1] + '8').merge();
    if (k[2]) lab.setValue(k[2]); else lab.setFormula('="GMV ("&$N$5&")"');
    lab.setFontColor('#666666').setHorizontalAlignment('center');
    sh.getRange(k[0] + '9:' + k[1] + '9').merge().setFormula('=IFERROR(SUM(' + k[3] + '13:' + k[3] + '), 0)')
      .setNumberFormat(k[4]).setFontSize(16).setFontWeight('bold').setHorizontalAlignment('center');
    sh.getRange(k[0] + '10:' + k[1] + '10').merge()
      .setFormula('=IFERROR(INDEX(' + k[3] + '13:' + k[3] + ', COUNT(M13:M)), "")')
      .setNumberFormat(k[4]).setHorizontalAlignment('center');
  });
  sh.getRange('B8:I10').setBackground('#f8fafc');

  // 일별 데이터 표 (차트 원본) — 선택한 제품·기간만 골라 날짜순으로
  sh.getRange('M11').setValue('일별 데이터 (차트 원본)').setFontWeight('bold');
  sh.getRange('M12:Q12').setValues([['날짜', '판매수', '비디오', '라이브', 'GMV']]).setFontWeight('bold').setBackground('#f1f3f4');
  sh.getRange('M13').setFormula('=IFERROR(SORT(FILTER({' + RAW_SHEET + '!$A$2:$A, ' + RAW_SHEET + '!$E$2:$H}, ' +
    RAW_SHEET + '!$D$2:$D=$N$1, ' + RAW_SHEET + '!$A$2:$A>=$N$3), 1, TRUE), "")');
  sh.getRange('M13:M200').setNumberFormat('yyyy-mm-dd');
  sh.getRange('N13:P200').setNumberFormat('#,##0');
  sh.getRange('Q13:Q200').setNumberFormat('#,##0.00');

  // 차트 3개: 제품·기간을 바꾸면 표가 바뀌고 차트도 따라 바뀜
  addChart_(sh, Charts.ChartType.LINE, ['M12:M200', 'Q12:Q200'], 12, 1, '일별 GMV', ['#2563eb']);
  addChart_(sh, Charts.ChartType.COLUMN, ['M12:M200', 'N12:N200'], 12, 7, '일별 판매수', ['#16a34a']);
  addChart_(sh, Charts.ChartType.LINE, ['M12:M200', 'O12:P200'], 28, 1, '일별 비디오 · 라이브 수', ['#f59e0b', '#db2777']);
}

function addChart_(sh, type, ranges, row, col, title, colors) {
  var b = sh.newChart().setChartType(type);
  ranges.forEach(function (r) { b.addRange(sh.getRange(r)); });
  b.setMergeStrategy(Charts.ChartMergeStrategy.MERGE_COLUMNS)
    .setNumHeaders(1)
    .setPosition(row, col, 0, 0)
    .setOption('title', title)
    .setOption('width', 640)
    .setOption('height', 300)
    .setOption('legend', { position: 'bottom' })
    .setOption('colors', colors);
  sh.insertChart(b.build());
}

// ===== 자동 점검 트리거 (PRD 예외 5: 중복 생성 방지) ===============

// 이 스크립트의 자동 실행 2개: 오전 10시 데이터 끊김 점검, 16시 오늘 수집 확인(+메일)
var MY_TRIGGERS = [[TRIGGER_HANDLER, TRIGGER_HOUR], [CHECK_HANDLER, CHECK_HOUR]];

function hasHandler_(handler) {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === handler; });
}

function hasTrigger_() {
  return MY_TRIGGERS.some(function (x) { return hasHandler_(x[0]); });
}

// 없는 것만 만듦 (여러 번 눌러도 중복 없음). 하나라도 새로 만들었으면 true.
function ensureTrigger_() {
  var created = false;
  MY_TRIGGERS.forEach(function (x) {
    if (hasHandler_(x[0])) return;
    ScriptApp.newTrigger(x[0]).timeBased().atHour(x[1]).nearMinute(5).everyDays(1).create();
    created = true;
  });
  return created;
}

// 코드의 시각(*_HOUR)을 바꾸면, 수집 PC가 다음에 연락할 때(2분마다) 켜져 있는 트리거를 새 시각으로 다시 만듦
function syncTriggerHours_() {
  var want = MY_TRIGGERS.map(function (x) { return x[0] + '@' + x[1]; }).join(',');
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('TRIGGER_HOURS') === want) return;
  if (hasTrigger_()) {
    removeTriggers_();
    ensureTrigger_();
    log_('정보', '시스템', '자동 점검 시각 변경: 오전 ' + TRIGGER_HOUR + '시 점검, ' + CHECK_HOUR + '시 수집 확인');
  }
  props.setProperty('TRIGGER_HOURS', want);
}

function removeTriggers_() {
  var mine = MY_TRIGGERS.map(function (x) { return x[0]; });
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
}

// ===== 오늘 자동 수집 확인 + 메일 알림 ============================

// 매일 16시: 나라별로 오늘 15시 이후 저장된 줄이 있는지 봄. 없으면(로그아웃·PC 꺼짐 등) 메일 한 번.
function collectionCheck() {
  // 오늘 수집이 끝난 뒤: 제품별 시트 연동은 매일 맞추고, 운영현황 블록(주간 매출·게시 수·초대·캠페인)은 월요일에만
  // 채움 — 월요일 줄 = 지난주 일~토 7일 (월요일 15시 수집이면 토요일까지 다 들어와 있음)
  var monday = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'u') === '1';
  try { syncAfterUpdate(); } catch (e) {}
  try { syncProductSheets_({ fill: monday }); } catch (e) { log_('경고', '시트 연동', errMsg_(e)); }
  try { inviteDiffCatchUp_(); } catch (e) { log_('경고', '초대장', '지난주 대비 점검: ' + errMsg_(e)); }
  var ss = ss_();
  var tz = ss.getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  // 매출 자동화 일정(관리자에서 정함): 오늘 수집하는 날이 아니거나, 수집 시각 + 1시간이 아직 안 됐으면 확인 메일은 건너뜀
  var sales = autoSchedule_().sales;
  var dow = Number(Utilities.formatDate(new Date(), AUTO_TZ, 'u')) % 7;
  if (!sales.on || sales.days.indexOf(dow) < 0) { log_('정보', '수집 확인', '오늘은 매출 자동화 요일이 아니라 수집 확인을 건너뜀'); return; }
  var since = Utilities.parseDate(today + ' ' + sales.time, AUTO_TZ, 'yyyy-MM-dd HH:mm');
  if (Date.now() < since.getTime() + 60 * 60000) { log_('정보', '수집 확인', '매출 자동화(' + sales.time + ') 뒤 1시간이 안 돼 수집 확인을 건너뜀'); return; }
  var last = lastCollectedByCountry_();
  var used = {};
  products_().forEach(function (p) { used[p.country] = true; });
  var failed = Object.keys(COUNTRY_INFO).filter(function (c) { return used[c] && (!last[c] || last[c] < since); });
  if (!failed.length) {
    log_('정보', '수집 확인', '오늘 자동 수집 정상 (미국·영국·독일)');
    return;
  }
  var props = PropertiesService.getScriptProperties();
  var names = failed.map(function (c) { return COUNTRY_INFO[c].label; }).join('·');
  log_('경고', '수집 확인', '오늘 ' + sales.time + ' 이후 데이터가 안 들어온 나라: ' + names);
  if (props.getProperty('ALERT_SENT_DAY') === today) return; // 하루에 한 번만
  sendCollectionAlert_(failed, last, tz);
  props.setProperty('ALERT_SENT_DAY', today);
}

// 나라별 마지막 저장 시각 (원본데이터 J열 '수집시각')
function lastCollectedByCountry_() {
  var sheet = ss_().getSheetByName(RAW_SHEET);
  var last = {};
  if (!sheet || sheet.getLastRow() < 2) return last;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, RAW_HEADERS.length).getValues().forEach(function (r) {
    var c = String(r[1]);
    var t = r[9];
    if (t instanceof Date && (!last[c] || t > last[c])) last[c] = t;
  });
  return last;
}

function sendCollectionAlert_(failed, last, tz) {
  var to = alertRecipients_();
  var names = failed.map(function (c) { return COUNTRY_INFO[c].label; }).join('·');
  var lines = failed.map(function (c) {
    var i = COUNTRY_INFO[c];
    return '· ' + i.label + ' (' + i.browser + ') — 마지막 수집: ' +
      (last[c] ? Utilities.formatDate(last[c], tz, 'yyyy-MM-dd HH:mm') : '없음');
  });
  MailApp.sendEmail({
    to: to.join(','),
    subject: 'B팀 관리제품 ' + names + ' 업데이트 안 됨',
    body: '오늘 ' + COLLECT_HOUR + '시 자동 수집 뒤 ' + CHECK_HOUR + '시까지 아래 나라의 데이터가 시트에 들어오지 않았습니다.\n\n' +
      lines.join('\n') + '\n\n' +
      '확인할 것\n' +
      '1. 틱톡샵 로그인이 풀렸을 수 있습니다 → 수집 PC의 프로젝트 폴더에서 로그인_' +
      failed.map(function (c) { return COUNTRY_INFO[c].label; }).join('.cmd / 로그인_') + '.cmd 를 더블클릭해 다시 로그인\n' +
      '2. 수집 PC가 꺼져 있었거나 로그아웃 상태였을 수 있습니다 → PC를 켜면 자동으로 다시 실행됩니다\n' +
      '3. 자세한 이유: 수집 PC의 data\\sync-run.log\n' +
      '4. 다시 로그인한 뒤 바로 반영하려면 tools\\run-daily.cmd 를 더블클릭\n\n' +
      '시트: ' + ss_().getUrl()
  });
  log_('경고', '알림', '수집 실패 메일을 보냈습니다 (' + names + '): ' + to.join(', '));
}

// ===== 로그인 풀림 메일 + 「로그인하기」 버튼 ======================
// 수집 PC가 자동화 5개의 로그인 상태를 보고(collector/login-alerts.mjs) 새로 풀린 나라가 있으면 loginAlert 로 알림 → 메일 한 통.
// 메일의 버튼 = 사이트 주소 + ?login=<자동화>&country=<나라>&pc=<PC 이름> → loginPage_ 가 그 PC에 로그인 창을 요청.
// B팀 관리제품·B팀 다마고치는 같은 브라우저를 써서 '로그인 창 열기'(requestLogin)로, 나머지는 TOOL_LOGINS 로 보냄 (tool-login.mjs).
var LOGIN_TOOLS = {
  dash:   { name: 'B팀 관리제품' },
  invite: { name: 'B팀 초대 자동화', own: true },
  btama:  { name: 'B팀 다마고치' },
  crm:    { name: 'Melaxin-creator-crm', own: true },
  tama:   { name: '다마고치 자동화', own: true }
};
var SITE_URL = 'https://script.google.com/a/macros/brand501.com/s/AKfycbxym37fgqMgIY51zP-x1r2Myijnf0jvC1VNWHh0sWKVBD5SAAcq348HfA7vmBucnNZw/exec';
// 이 PC에서 풀린 로그인은 이 주소로 보냄 (여기 없는 PC는 ALERT_EMAILS)
var LOGIN_MAIL_TO = { 'DESKTOP-56NG980': ['jinsu654@brand501.com'] };
var TOOL_LOGIN_MIN = 60; // 이보다 오래된 요청은 끝난 것으로 봄 (꺼져 있던 PC가 나중에 갑자기 창을 띄우지 않게)

function own_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function escHtml_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

function loginAlertMail_(tool, countries, pc, to) {
  var name = LOGIN_TOOLS[tool].name;
  var title = name + ' ' + countries.map(function (c) { return COUNTRY_INFO[c].label; }).join(', ') + ' 로그인 필요';
  var links = countries.map(function (c) {
    return { label: countries.length > 1 ? COUNTRY_INFO[c].label + ' 로그인하기' : '로그인하기',
             url: SITE_URL + '?login=' + tool + '&country=' + c + '&pc=' + encodeURIComponent(pc) };
  });
  var how = '버튼을 누르면 ' + (pc || '수집 PC') + ' 화면에 로그인 창이 뜹니다 (최대 2분). 그 PC에서 로그인해 주세요.';
  var info = [['PC', pc || '수집 PC'], ['이메일', to]];
  return {
    to: to,
    subject: title,
    body: title + '\n\n틱톡샵 셀러센터 로그인이 풀렸습니다.\n\n' + info.map(function (x) { return x[0] + ': ' + x[1]; }).join('\n') + '\n\n' + links.map(function (l) { return l.label + ': ' + l.url; }).join('\n') + '\n\n' + how,
    htmlBody: '<div style="font-family:\'Malgun Gothic\',sans-serif;max-width:480px;color:#191f28">' +
      '<h2 style="font-size:20px;margin:0 0 8px">' + escHtml_(title) + '</h2>' +
      '<p style="font-size:15px;line-height:1.6;margin:0 0 12px">틱톡샵 셀러센터 로그인이 풀렸습니다.</p>' +
      '<table style="border-collapse:collapse;margin:0 0 20px;font-size:15px;line-height:1.6">' + info.map(function (x) {
        return '<tr><td style="padding:2px 16px 2px 0;color:#4e5968">' + x[0] + '</td><td style="padding:2px 0;font-weight:bold">' + escHtml_(x[1]) + '</td></tr>';
      }).join('') + '</table>' +
      links.map(function (l) {
        return '<p style="margin:0 0 12px"><a href="' + escHtml_(l.url) + '" style="display:inline-block;padding:13px 26px;background:#1b64da;color:#ffffff;text-decoration:none;border-radius:10px;font-size:16px;font-weight:bold">' + escHtml_(l.label) + '</a></p>';
      }).join('') +
      '<p style="font-size:13px;line-height:1.6;color:#4e5968;margin:20px 0 0">' + escHtml_(how) + '</p></div>'
  };
}
function loginAlert_(pc, b) {
  var tool = String(b.tool || '');
  if (!own_(LOGIN_TOOLS, tool)) throw new Error('자동화를 알 수 없습니다: ' + tool);
  var countries = (b.countries || []).map(String).filter(function (c, i, a) { return own_(COUNTRY_INFO, c) && a.indexOf(c) === i; });
  if (!countries.length) throw new Error('나라가 없습니다.');
  var mail = loginAlertMail_(tool, countries, pc, (own_(LOGIN_MAIL_TO, pc) ? LOGIN_MAIL_TO[pc] : alertRecipients_()).join(', '));
  MailApp.sendEmail(mail);
  log_('경고', '로그인', mail.subject + ' — 메일을 보냈습니다 (' + pc + ')');
  return { ok: true, sent: true };
}

function toolLoginLive_(x) { return Boolean(x) && /^(requested|waiting|opened)$/.test(x.status) && minutesSince_(x.at) < TOOL_LOGIN_MIN; }
// 메일 버튼으로 연 화면이 부름: 그 PC에 로그인 창을 띄워 달라고 함
function openToolLogin(tool, country, pc) {
  var me = requireCompany_();
  tool = String(tool || ''); country = String(country || ''); pc = pcName_(pc);
  if (!own_(LOGIN_TOOLS, tool) || !own_(COUNTRY_INFO, country)) throw new Error('주소가 올바르지 않습니다. 메일의 버튼을 다시 눌러 주세요.');
  if (!pc || !own_(readJsonProp_('PCS') || {}, pc)) throw new Error('수집 PC 「' + pc + '」를 찾지 못했습니다.');
  if (!LOGIN_TOOLS[tool].own) { requestLogin(country, 'window', pc); return toolLoginStatus(tool, country, pc); }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 눌러 주세요.');
  try {
    var all = readJsonProp_('TOOL_LOGINS') || {}, key = pc + '|' + tool + '|' + country;
    if (!toolLoginLive_(all[key])) {
      Object.keys(all).forEach(function (k) { if (minutesSince_(all[k].at) > 7 * 1440) delete all[k]; });
      all[key] = { id: Utilities.getUuid(), at: new Date().toISOString(), by: me, status: 'requested', tool: tool, country: country, pc: pc };
      writeJsonProp_('TOOL_LOGINS', all);
      log_('정보', '로그인', me + ' — ' + pc + ' · ' + LOGIN_TOOLS[tool].name + ' ' + COUNTRY_INFO[country].label + ' 로그인 창 열기 요청 (메일)');
    }
  } finally { lock.releaseLock(); }
  return toolLoginStatus(tool, country, pc);
}
function toolLoginStatus(tool, country, pc) {
  requireCompany_();
  pc = pcName_(pc);
  var x = own_(LOGIN_TOOLS, tool) && LOGIN_TOOLS[tool].own ? (readJsonProp_('TOOL_LOGINS') || {})[pc + '|' + tool + '|' + country]
                                                            : (readJsonProp_('LOGIN_REQUESTS') || {})[loginKey_(pc, country)];
  var seen = ((readJsonProp_('PCS') || {})[pc] || {}).lastPoll;
  return { status: x ? x.status : '', note: x ? x.note || x.error || '' : '', off: minutesSince_(seen) > PC_ON_MIN };
}
function toolLoginsFor_(pc) {
  var all = readJsonProp_('TOOL_LOGINS') || {};
  return Object.keys(all).map(function (k) { return all[k]; })
    .filter(function (x) { return x.status === 'requested' && x.pc === pc && toolLoginLive_(x); })
    .map(function (x) { return { id: x.id, tool: x.tool, country: x.country, by: x.by }; });
}
function toolLoginReport_(b) {
  var all = readJsonProp_('TOOL_LOGINS') || {};
  Object.keys(all).forEach(function (k) {
    if (all[k].id !== b.id || !/^(waiting|opened|done|failed)$/.test(b.status)) return;
    all[k].status = b.status; all[k].note = String(b.note || '').slice(0, 200);
    writeJsonProp_('TOOL_LOGINS', all);
    if (b.status === 'done' || b.status === 'failed') log_(b.status === 'done' ? '정보' : '경고', '로그인', LOGIN_TOOLS[all[k].tool].name + ' ' + COUNTRY_INFO[all[k].country].label + ' 로그인 ' + (b.status === 'done' ? '완료' : '실패: ' + all[k].note));
  });
  return { ok: true };
}

// 「로그인하기」를 누르면 열리는 작은 화면
function loginPage_(p) {
  var tool = String(p.login || ''), country = String(p.country || ''), pc = pcName_(p.pc);
  var known = own_(LOGIN_TOOLS, tool) && own_(COUNTRY_INFO, country);
  var title = known ? LOGIN_TOOLS[tool].name + ' ' + COUNTRY_INFO[country].label + ' 로그인' : '로그인';
  var arg = JSON.stringify([tool, country, pc]).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
  return HtmlService.createHtmlOutput('<!doctype html><html lang="ko"><head><base target="_top"><style>' +
    'body{margin:0;font-family:Pretendard,"Malgun Gothic",sans-serif;background:#f2f4f6;color:#191f28;display:grid;place-items:center;min-height:100vh}' +
    'main{background:#fff;border-radius:20px;padding:32px 28px;margin:16px;max-width:420px;box-sizing:border-box}' +
    'h1{font-size:20px;margin:0 0 12px}p{font-size:16px;line-height:1.6;margin:0}#n{font-size:14px;color:#4e5968;margin-top:10px}' +
    'button{margin-top:20px;padding:13px 24px;border:0;border-radius:10px;background:#1b64da;color:#fff;font:inherit;font-weight:700;cursor:pointer}[hidden]{display:none}' +
    '</style></head><body><main><h1>' + escHtml_(title) + '</h1><p id="m" role="status">로그인 창을 요청하는 중입니다…</p><p id="n"></p><button id="b" hidden>로그인 창 다시 열기</button></main><script>' +
    'var a=' + arg + ',m=document.getElementById("m"),n=document.getElementById("n"),b=document.getElementById("b"),pc=a[2]||"수집 PC",t;' +
    'function end(x,y){m.textContent=x;n.textContent=y||"";b.hidden=false}' +
    'function show(s){var k=s.status;b.hidden=true;' +
    'if(k==="failed")return end("로그인하지 못했습니다.",s.note);' +
    'if(k==="done"||k==="updating"){m.textContent="로그인이 완료됐습니다.";n.textContent="이 화면은 닫아도 됩니다.";return}' +
    'if(k==="requested"&&s.off){m.textContent=pc+" 가 꺼져 있거나 인터넷이 끊겨 있습니다.";n.textContent="PC를 켜면 로그인 창이 뜹니다."}' +
    'else if(k==="requested"){m.textContent="잠시 뒤 "+pc+" 화면에 로그인 창이 뜹니다.";n.textContent="최대 2분 걸립니다."}' +
    'else if(k==="waiting"){m.textContent=pc+" 에서 로그인 창을 여는 중입니다.";n.textContent=s.note}' +
    'else{m.textContent=pc+" 화면에 로그인 창이 떴습니다. 그 PC에서 로그인해 주세요.";n.textContent="로그인하면 창이 저절로 닫힙니다."}' +
    't=setTimeout(poll,5000)}' +
    'function bad(e){end("로그인 창을 요청하지 못했습니다.",e.message)}' +
    'function poll(){google.script.run.withSuccessHandler(show).withFailureHandler(function(){t=setTimeout(poll,10000)}).toolLoginStatus(a[0],a[1],a[2])}' +
    'function go(){clearTimeout(t);b.hidden=true;m.textContent="로그인 창을 요청하는 중입니다…";n.textContent="";google.script.run.withSuccessHandler(show).withFailureHandler(bad).openToolLogin(a[0],a[1],a[2])}' +
    'b.onclick=go;go();</script></body></html>')
    .setTitle(title).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ===== 사이트 접속자 · 관리자 ====================================
// 사이트는 '나'(시트 주인) 권한으로 실행되고, 접속한 회사 계정의 이메일로 권한을 나눔.
// 관리자 목록은 Script Properties 'ADMIN_EMAILS' 에 저장. 시트 주인은 항상 관리자이고, 관리자 목록은 주인만 바꿀 수 있음.

function viewerEmail_() {
  try { return String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) { return ''; }
}
function ownerEmail_() {
  try { return String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { return ''; }
}
function sameDomain_(email) {
  var d = ownerEmail_().split('@')[1];
  return !!email && !!d && email.split('@')[1] === d;
}
function requireCompany_() {
  var e = viewerEmail_();
  if (!sameDomain_(e)) throw new Error('회사 계정으로 로그인해야 볼 수 있습니다.');
  return e;
}
function adminEmails_() {
  var raw = PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS');
  var list = [];
  try { list = raw ? JSON.parse(raw) : []; } catch (e) { list = []; }
  var owner = ownerEmail_();
  if (owner && list.indexOf(owner) < 0) list.unshift(owner);
  return list;
}
function isAdmin_(email) {
  return !!email && adminEmails_().indexOf(String(email).toLowerCase()) >= 0;
}
function requireAdmin_() {
  var e = viewerEmail_();
  if (!isAdmin_(e)) throw new Error('관리자만 사용할 수 있습니다.');
  return e;
}

// 관리자 페이지 데이터: 모든 제품(상태 포함), 관리자 목록, 수집 PC 마지막 확인 시각
function getAdminData() {
  var me = requireAdmin_();
  _productsCache = null;
  var tz = ss_().getSpreadsheetTimeZone();
  var latest = latestByPid_();
  var poll = PropertiesService.getScriptProperties().getProperty('LAST_POLL');
  var fmt = function (d) { return d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd HH:mm') : String(d || ''); };
  var links = productLinks_();
  var inv = {};
  inviteLinks_().forEach(function (l) { if (l.invites) inv[l.pid] = 'https://docs.google.com/spreadsheets/d/' + l.invites.id + '/edit#gid=' + l.invites.gid; });
  var mins = contentMins_(), resend = readJsonProp_('CONTENT_RESEND') || {}, jobs = readJsonProp_('CONTENT_TABS') || {};
  return {
    me: me,
    owner: ownerEmail_(),
    isOwner: me === ownerEmail_(),
    admins: adminEmails_(),
    lastPoll: poll ? Utilities.formatDate(new Date(poll), tz, 'yyyy-MM-dd HH:mm') : '',
    lastPollMinutes: poll ? Math.round((Date.now() - new Date(poll).getTime()) / 60000) : null,
    newDays: NEW_PRODUCT_DAYS,
    sync: readJsonProp_('SHEET_SYNC_STATUS'),
    ops: { url: opsUrl_(opsRef_()) },
    products: allProducts_().map(function (p) {
      return { pid: p.pid, country: p.country, name: p.name, label: label_(p), status: p.status, note: p.note,
               tab: p.tab, title: p.title, image: p.image || imageUrl_(p.pid), latest: latest[p.pid] || '',
               addedBy: p.addedBy, addedAt: fmt(p.addedAt), sheet: p.sheet, invite: inv[p.pid] || '', links: links[p.pid] || null,
               min: contentMin_(p.pid, mins), minDefault: !mins[p.pid], hasContent: Boolean(jobs[p.pid]),
               resend: resend[p.pid] ? { status: resend[p.pid].status, at: resend[p.pid].at, doneAt: resend[p.pid].doneAt || '' } : null };
    })
  };
}

// 제품 추가: 국가 + PID (+ 팀 제품명, 비워 두면 틱톡샵 이름으로). 수집 PC가 가져가면 탭이 생기고 사이트에 나타남
function adminAddProduct(input) {
  var me = requireAdmin_();
  var country = String(input && input.country || '').toUpperCase();
  var pid = String(input && input.pid || '').replace(/\D/g, '');
  var name = String(input && input.name || '').trim().slice(0, 60);
  if (!COUNTRY_INFO[country]) throw new Error('국가를 선택해 주세요.');
  if (!/^\d{15,22}$/.test(pid)) throw new Error('PID는 15~22자리 숫자입니다. 틱톡샵 제품 주소의 숫자를 확인해 주세요.');
  // 제품 시트(선택): 그 제품 초대장 탭. 저장하기 전에 실제로 열어 '요청일' 머리글이 있는지 확인
  var link = input && input.sheetUrl ? resolveProductSheet_(input.sheetUrl, input.gid) : null;
  if (link) checkInviteTab_(link);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var ex = allProducts_().filter(function (p) { return p.pid === pid; })[0];
    if (ex && ex.status === STATUS.ACTIVE) throw new Error('이미 사용 중인 제품입니다: ' + label_(ex));
    if (ex && ex.status === STATUS.PENDING) throw new Error('이미 수집 대기 중입니다: ' + label_(ex));
    if (ex) {
      if (ex.country !== country) ss_().getSheetByName(LIST_SHEET).getRange(ex.row, 2).setValue(country);
      setProductFields_(ex, { status: STATUS.PENDING, note: '', name: name || ex.name, addedBy: me, addedAt: new Date() });
      if (link) writeProductSheet_(ex.row, link);
    } else {
      var sheet = listSheet_();
      var row = sheet.getLastRow() + 1;
      sheet.getRange(row, 4).setNumberFormat('@');
      sheet.getRange(row, 1, 1, LIST_HEADERS.length).setValues([['', country, name, pid, CURRENCY[country], '', imageUrl_(pid), '',
        '', STATUS.PENDING, '', me, new Date(), '', '', '']]);
      if (link) writeProductSheet_(row, link);
    }
    refreshProductRows_();
    clearProductSheetCache_(pid);
    clearInviteCache_(pid);
    log_('정보', '관리자', me + ' — 제품 추가 요청: ' + COUNTRY_INFO[country].label + ' ' + pid + (name ? ' (' + name + ')' : '') +
      (link ? ' · 초대장 탭 ' + link.name + ' › ' + link.tab : ''));
  } finally {
    lock.releaseLock();
  }
  // 이름이 있으면 바로 콘텐츠 탭·운영현황 슬롯을 연결 (이름을 비워 두면 수집이 끝나 틱톡 이름이 정해진 뒤 연결)
  var synced = null;
  if (name) { try { synced = syncProductSheets_({ only: pid }); } catch (e) { synced = { added: [], errors: [errMsg_(e)] }; } }
  var d = getAdminData();
  d.syncResult = synced;
  return d;
}

// 제품 제외: 사이트·대시보드에서 빼고 제품 탭은 숨김. 원본데이터는 남겨 둠 (다시 추가하면 복구)
function adminRemoveProduct(pid) {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var p = allProducts_().filter(function (x) { return x.pid === String(pid); })[0];
    if (!p) throw new Error('제품목록에 없는 PID입니다.');
    setProductFields_(p, { status: STATUS.REMOVED, note: '제외: ' + me });
    var sh = p.tab && ss_().getSheetByName(p.tab);
    if (sh && !sh.isSheetHidden()) { try { sh.hideSheet(); } catch (e) {} }
    rebuildViews_();
    log_('정보', '관리자', me + ' — 제품 제외: ' + label_(p));
  } finally {
    lock.releaseLock();
  }
  return getAdminData();
}

// 제품 이름 바꾸기 (관리자 페이지 제품 목록의 연필 버튼). 사이트·요약 탭에 보이는 이름만 바뀌고
// 제품 탭 이름·연동(운영현황·콘텐츠·초대장 탭)은 PID로 이어져 있어 그대로 둠
function adminRenameProduct(pid, name) {
  var me = requireAdmin_();
  name = String(name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('제품 이름을 넣어 주세요.');
  if (name.length > 60) throw new Error('제품 이름은 60자까지입니다.');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var p = allProducts_().filter(function (x) { return x.pid === String(pid); })[0];
    if (!p) throw new Error('제품목록에 없는 PID입니다.');
    if (p.name === name) return getAdminData();
    var old = label_(p);
    setProductFields_(p, { name: name });
    refreshProductRows_();
    rebuildViews_();
    log_('정보', '관리자', me + ' — 제품 이름 변경: ' + old + ' → ' + p.country + ' · ' + name);
  } finally {
    lock.releaseLock();
  }
  return getAdminData();
}

// 다시 수집: 실패했거나 제외된 제품을 다시 '수집 대기'로 (최근 데이터를 새로 가져와 다시 표시)
function adminRecollect(pid) {
  var me = requireAdmin_();
  _productsCache = null;
  var p = allProducts_().filter(function (x) { return x.pid === String(pid); })[0];
  if (!p) throw new Error('제품목록에 없는 PID입니다.');
  return adminAddProduct({ country: p.country, pid: p.pid, name: p.name, _by: me });
}

// ===== 제품 연동 시트 =====
// 제품마다 구글 시트 탭 하나를 연동해 둠 (제품목록 14~16열). 관리자 제품 목록에 함께 보이고,
// 사이트 제품 페이지에 그 탭의 내용이 표로 나옴. 사이트는 시트 주인 권한으로 읽으므로 시트 주인이 그 시트를 열 수 있어야 함.
var PRODUCT_SHEET_CACHE_SEC = 300;
var PRODUCT_SHEET_MAX_ROWS = 1000; // 읽을 최대 줄 (머리글 포함)
var PRODUCT_SHEET_MAX_COLS = 26;

// 시트 주소(+ 탭 gid) → { id, gid, name, tab, url }. 열 수 없거나 탭이 없으면 오류
function resolveProductSheet_(url, gid) {
  var ref = sheetRefFrom_(url);
  if (!ref.id) throw new Error('연동 시트: 구글 시트 주소(…/spreadsheets/d/…/edit) 또는 시트 ID를 넣어 주세요.');
  if (gid !== undefined && gid !== null && gid !== '') ref.gid = Number(gid);
  if (ref.gid == null) throw new Error('연동 시트: 탭을 골라 주세요.');
  var t = openTab_(ref, '연동');
  return { id: ref.id, gid: ref.gid, name: t.ss.getName(), tab: t.sh.getName(),
           url: 'https://docs.google.com/spreadsheets/d/' + ref.id + '/edit#gid=' + ref.gid };
}

// 제품 시트의 초대장 탭인지 확인 (1행에 '요청일' 머리글)
function checkInviteTab_(link) {
  try { readInviteRows_({ id: link.id, gid: link.gid }); }
  catch (e) { throw new Error('「' + link.name + ' › ' + link.tab + '」: ' + errMsg_(e) + ' 그 제품의 초대장 탭을 골라 주세요.'); }
}

// 제품목록 한 줄의 연동 시트 칸 쓰기 (link 가 없으면 비움)
function writeProductSheet_(row, link) {
  listSheet_().getRange(row, LINK_COL, 1, 3).setValues([link ? [link.url, link.name, link.tab] : ['', '', '']]);
  _productsCache = null;
}

function clearProductSheetCache_(pid) {
  CacheService.getScriptCache().remove('PSHEET_' + pid);
}

// 제품 추가·수정 화면: 시트 주소를 넣으면 탭 목록을 돌려줌 (주소에 #gid= 가 있으면 그 탭을 골라 둠)
function adminSheetTabsFor(url) {
  requireAdmin_();
  var ref = sheetRefFrom_(url);
  if (!ref.id) throw new Error('구글 시트 주소(…/spreadsheets/d/…/edit) 또는 시트 ID를 넣어 주세요.');
  var ss;
  try { ss = SpreadsheetApp.openById(ref.id); } catch (e) { throw new Error(NO_ACCESS_()); }
  var tabs = ss.getSheets().map(function (sh) {
    return { gid: sh.getSheetId(), name: sh.getName(), rows: Math.max(0, sh.getLastRow() - 1), hidden: sh.isSheetHidden() };
  });
  var pick = tabs.some(function (t) { return t.gid === ref.gid; }) ? ref.gid : null;
  return { id: ref.id, name: ss.getName(), url: ss.getUrl(), gid: pick, tabs: tabs };
}

// 제품 목록에서 연동 시트 바꾸기·해제 (url 이 비면 해제). 시트 파일은 건드리지 않음
function adminSetProductSheet(pid, url, gid) {
  var me = requireAdmin_();
  pid = String(pid || '');
  var link = String(url || '').trim() ? resolveProductSheet_(url, gid) : null;
  if (link) checkInviteTab_(link);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var p = allProducts_().filter(function (x) { return x.pid === pid; })[0];
    if (!p) throw new Error('제품목록에 없는 PID입니다. 새로고침해 주세요.');
    writeProductSheet_(p.row, link);
    clearProductSheetCache_(pid);
    clearInviteCache_(pid);
    log_('정보', '관리자', me + ' — 제품 초대장 탭 ' + (link ? '저장: ' + label_(p) + ' · ' + link.name + ' › ' + link.tab : '해제: ' + label_(p) + ' (시트는 그대로)'));
  } finally {
    lock.releaseLock();
  }
  var d = getAdminData();
  d.sheetSaved = { label: label_(p), link: link };
  return d;
}

// 사이트 제품 페이지: 연동 탭의 내용 (보이는 글자 그대로). 머리글은 위쪽 10줄 중 처음으로 칸이 2개 이상 찬 줄
function getProductSheetData(pid, fresh) {
  requireCompany_();
  pid = String(pid || '');
  var p = allProducts_().filter(function (x) { return x.pid === pid; })[0];
  if (!p || !p.sheet) return null;
  if (fresh) clearProductSheetCache_(pid);
  return cachedJson_('PSHEET_' + pid, PRODUCT_SHEET_CACHE_SEC, function () {
    var t = openTab_(p.sheet, '연동');
    var tz = t.ss.getSpreadsheetTimeZone();
    var lastRow = Math.min(t.sh.getLastRow(), PRODUCT_SHEET_MAX_ROWS);
    var lastCol = Math.min(t.sh.getLastColumn(), PRODUCT_SHEET_MAX_COLS);
    var out = { sheetName: t.ss.getName(), tabName: t.sh.getName(), url: p.sheet.url, header: [], rows: [], total: 0,
                truncated: t.sh.getLastRow() > PRODUCT_SHEET_MAX_ROWS,
                readAt: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm') };
    if (lastRow < 1 || lastCol < 1) return out;
    var vals = t.sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    var filled = function (r) { return r.filter(function (v) { return String(v).trim() !== ''; }).length; };
    var h = 0;
    for (var i = 0; i < Math.min(10, vals.length); i++) if (filled(vals[i]) >= 2) { h = i; break; }
    // 오른쪽 끝의 빈 열은 뺌
    var width = 0;
    vals.forEach(function (r) { for (var c = r.length - 1; c >= width; c--) if (String(r[c]).trim() !== '') { width = c + 1; break; } });
    out.header = vals[h].slice(0, width).map(function (v) { return String(v).trim(); });
    var rows = vals.slice(h + 1).filter(function (r) { return filled(r) > 0; })
      .map(function (r) { return r.slice(0, width).map(function (v) { return String(v).slice(0, 300); }); });
    out.total = rows.length;
    // 캐시(100KB) 안에 들어가게 줄 수를 줄임
    out.rows = rows.slice(0, 300);
    while (out.rows.length > 20 && JSON.stringify(out).length > 90000) out.rows = out.rows.slice(0, Math.floor(out.rows.length * 0.7));
    return out;
  });
}

// 제품 순서 바꾸기: 제품목록 탭에서 바로 위/아래 제품과 자리를 바꿈 (dir: -1 위로, 1 아래로).
// 사이트·전체요약·대시보드 드롭다운이 모두 이 순서를 따름
function adminMoveProduct(pid, dir) {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var all = allProducts_();
    var i = -1;
    all.forEach(function (p, k) { if (p.pid === String(pid)) i = k; });
    if (i < 0) throw new Error('제품목록에 없는 PID입니다.');
    var j = i + (Number(dir) < 0 ? -1 : 1);
    if (j < 0 || j >= all.length) return getAdminData();
    var sheet = listSheet_();
    var w = LIST_HEADERS.length - 1; // 1열(이미지 수식)은 refreshProductRows_ 가 다시 씀
    var a = sheet.getRange(all[i].row, 2, 1, w);
    var b = sheet.getRange(all[j].row, 2, 1, w);
    var va = a.getValues(), vb = b.getValues();
    a.setValues(vb);
    b.setValues(va);
    refreshProductRows_();
    rebuildViews_();
    log_('정보', '관리자', me + ' — 제품 순서 변경: ' + label_(all[i]) + ' ' + (j < i ? '위로' : '아래로'));
  } finally {
    lock.releaseLock();
  }
  return getAdminData();
}

// 끌어서 놓기로 정한 순서를 한 번에 저장: pids = 원하는 순서의 PID 목록 (빠진 제품은 뒤에 그대로)
function adminSetOrder(pids) {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var all = allProducts_();
    var by = {};
    all.forEach(function (p) { by[p.pid] = p; });
    var order = [];
    (pids || []).forEach(function (x) { x = String(x); if (by[x] && order.indexOf(x) < 0) order.push(x); });
    all.forEach(function (p) { if (order.indexOf(p.pid) < 0) order.push(p.pid); });
    var same = order.every(function (pid, k) { return all[k].pid === pid; });
    if (same) return getAdminData();
    var sheet = listSheet_();
    var w = LIST_HEADERS.length - 1; // 1열(이미지 수식)은 refreshProductRows_ 가 다시 씀
    var rows = all.map(function (p) { return p.row; }).sort(function (a, b) { return a - b; });
    var vals = {};
    all.forEach(function (p) { vals[p.pid] = sheet.getRange(p.row, 2, 1, w).getValues()[0]; });
    order.forEach(function (pid, k) { sheet.getRange(rows[k], 2, 1, w).setValues([vals[pid]]); });
    refreshProductRows_();
    rebuildViews_();
    log_('정보', '관리자', me + ' — 제품 순서 변경(끌어서 놓기): ' + order.map(function (pid) { return label_(by[pid]); }).join(' → '));
  } finally {
    lock.releaseLock();
  }
  return getAdminData();
}

// 관리자 목록 바꾸기 (시트 주인만). 회사 계정만 추가 가능
function adminSetAdmins(list) {
  var me = requireAdmin_();
  if (me !== ownerEmail_()) throw new Error('관리자 목록은 시트 주인(' + ownerEmail_() + ')만 바꿀 수 있습니다.');
  var clean = [];
  (list || []).forEach(function (e) {
    var v = String(e || '').trim().toLowerCase();
    if (!v) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new Error('이메일 형식이 아닙니다: ' + v);
    if (!sameDomain_(v)) throw new Error('회사 계정(@' + ownerEmail_().split('@')[1] + ')만 추가할 수 있습니다: ' + v);
    if (clean.indexOf(v) < 0 && v !== ownerEmail_()) clean.push(v);
  });
  PropertiesService.getScriptProperties().setProperty('ADMIN_EMAILS', JSON.stringify(clean));
  log_('정보', '관리자', me + ' — 관리자 목록 변경: ' + [ownerEmail_()].concat(clean).join(', '));
  return getAdminData();
}

// ===== 연동 시트 · 탭 관리 (관리자 페이지) ==========================
// 대시보드 시트(항상 맨 앞, 연결 해제 불가) + 관리자가 연결한 다른 시트들 (예: 초대장 시트).
// 연결 목록은 Script Properties 'LINKED_SHEETS' = [{ id, name, by, at }]. 연결을 끊어도 시트 파일은 그대로 둠.
// 사이트는 시트 주인 권한으로 실행되므로, 시트 주인 계정이 그 시트를 열 수 있어야 연결됨.
var CONTENT_SUMMARY_SHEET = '콘텐츠요약';
var SYSTEM_TABS = [RAW_SHEET, LIST_SHEET, DASH_SHEET, SUMMARY_SHEET, LOG_SHEET, OLD_VIDEO_SHEET, '썸네일', CONTENT_SUMMARY_SHEET, '콘텐츠즐겨찾기', '콘텐츠메모', '영상메모작성자', '피드백완료', '최근영상', '영상메모', '초대장변동'];
var MAX_LINKED_SHEETS = 20;

// 탭 하나의 종류: 시스템(대시보드가 씀, 삭제 불가) / 제품(사용·수집 대기 중이면 삭제 불가) / 기타
function tabKind_(name, byTab) {
  if (SYSTEM_TABS.indexOf(name) >= 0) return { kind: '시스템', locked: true, why: '대시보드가 쓰는 탭' };
  var p = byTab[name];
  if (p) {
    var live = p.status === STATUS.ACTIVE || p.status === STATUS.PENDING;
    return { kind: '제품', locked: live, product: label_(p), why: live ? '사용 중인 제품 탭 — 제품을 먼저 제외하세요' : '' };
  }
  return { kind: '기타', locked: false, why: '' };
}

function linkedSheets_() {
  var list = readJsonProp_('LINKED_SHEETS');
  return Array.isArray(list) ? list : [];
}

// 시트 주소(…/spreadsheets/d/<ID>/edit…) 또는 ID 만 → ID
function sheetIdFrom_(input) {
  var s = String(input || '').trim();
  var m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/^([a-zA-Z0-9_-]{20,})$/);
  return m ? m[1] : '';
}

var NO_ACCESS_ = function () {
  return '시트를 열 수 없습니다. 시트 주인(' + ownerEmail_() + ') 계정에 그 시트를 공유(편집자 권장)했는지 확인해 주세요.';
};

// 시트 하나의 탭 목록. 대시보드 시트는 시스템·제품 탭을 잠그고, 연결한 시트의 탭은 모두 '연동'
function sheetInfo_(ss, primary, link, roles) {
  var byTab = {};
  if (primary) allProducts_().forEach(function (p) { if (p.tab) byTab[p.tab] = p; });
  var used = usedTabs_(ss.getId());
  return {
    id: ss.getId(), name: ss.getName(), url: ss.getUrl(), primary: primary,
    by: link ? link.by || '' : '', at: link ? link.at || '' : '',
    roles: roles || [], linked: !!link,
    tabs: ss.getSheets().map(function (sh) {
      var k = primary ? tabKind_(sh.getName(), byTab) : { kind: '연동', locked: false, why: '' };
      if (used[sh.getSheetId()]) k = { kind: '데이터', locked: true, why: used[sh.getSheetId()] };
      return { name: sh.getName(), gid: sh.getSheetId(), rows: Math.max(0, sh.getLastRow() - 1), hidden: sh.isSheetHidden(),
               kind: k.kind, locked: k.locked, why: k.why, product: k.product || '' };
    })
  };
}

// 대시보드 시트 + 연결한 시트 전부. 열 수 없는 시트도 목록에 남겨 이유를 보여 줌 (연결 해제는 가능)
// 데이터 연동 시트(콘텐츠·초대장)도 함께 보여 줌 (연결 해제 대신 관리자 '데이터 연동'에서 바꿈)
function allSheetTabs_() {
  var roles = dataSheetRoles_();
  var primaryId = ss_().getId();
  var links = linkedSheets_();
  var out = [sheetInfo_(ss_(), true, null, roles[primaryId])];
  var seen = {}; seen[primaryId] = 1;
  var add = function (id, link) {
    if (seen[id]) return;
    seen[id] = 1;
    try {
      out.push(sheetInfo_(SpreadsheetApp.openById(id), false, link, roles[id]));
    } catch (e) {
      out.push({ id: id, name: (link && link.name) || '(이름 모름)', url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit',
                 primary: false, by: link ? link.by || '' : '', at: link ? link.at || '' : '', roles: roles[id] || [], linked: !!link,
                 tabs: [], error: NO_ACCESS_() });
    }
  };
  Object.keys(roles).forEach(function (id) { add(id, links.filter(function (l) { return l.id === id; })[0] || null); });
  links.forEach(function (l) { add(l.id, l); });
  return out;
}

function getSheetTabs() {
  requireAdmin_();
  _productsCache = null;
  return allSheetTabs_();
}

// 시트 연결: 주소나 ID 를 넣으면 시트 주인 권한으로 열어 보고, 열리면 목록에 더함
function adminLinkSheet(input) {
  var me = requireAdmin_();
  var id = sheetIdFrom_(input);
  if (!id) throw new Error('구글 시트 주소(…/spreadsheets/d/…/edit) 또는 시트 ID를 넣어 주세요.');
  if (id === ss_().getId()) throw new Error('대시보드 시트는 이미 맨 위에 연결돼 있습니다.');
  var ext;
  try { ext = SpreadsheetApp.openById(id); } catch (e) { throw new Error(NO_ACCESS_()); }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var list = linkedSheets_();
    if (list.some(function (l) { return l.id === id; })) throw new Error('이미 연결된 시트입니다: ' + ext.getName());
    if (list.length >= MAX_LINKED_SHEETS) throw new Error('시트는 ' + MAX_LINKED_SHEETS + '개까지 연결할 수 있습니다. 안 쓰는 시트의 연결을 먼저 해제해 주세요.');
    list.push({ id: id, name: ext.getName(), by: me, at: new Date().toISOString() });
    writeJsonProp_('LINKED_SHEETS', list);
    log_('정보', '관리자', me + ' — 시트 연결: ' + ext.getName() + ' (' + id + ')');
  } finally {
    lock.releaseLock();
  }
  return allSheetTabs_();
}

// 연결 해제: 목록에서만 뺌. 시트 파일과 탭은 그대로
function adminUnlinkSheet(id) {
  var me = requireAdmin_();
  id = String(id || '');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var list = linkedSheets_();
    var hit = list.filter(function (l) { return l.id === id; })[0];
    if (!hit) throw new Error('연결된 시트가 아닙니다. 새로고침해 주세요.');
    writeJsonProp_('LINKED_SHEETS', list.filter(function (l) { return l.id !== id; }));
    log_('정보', '관리자', me + ' — 시트 연결 해제: ' + (hit.name || id) + ' (파일은 그대로)');
  } finally {
    lock.releaseLock();
  }
  return allSheetTabs_();
}

// 탭을 바꿀 시트: 비우면 대시보드 시트, 아니면 연결 목록에 있는 시트만
function targetSheet_(sheetId) {
  var primary = ss_();
  sheetId = String(sheetId || '');
  if (!sheetId || sheetId === primary.getId()) return { ss: primary, primary: true };
  if (!linkedSheets_().some(function (l) { return l.id === sheetId; }) && !dataSheetRoles_()[sheetId]) throw new Error('연결되지 않은 시트입니다. 새로고침해 주세요.');
  try { return { ss: SpreadsheetApp.openById(sheetId), primary: false }; } catch (e) { throw new Error(NO_ACCESS_()); }
}

function adminAddTab(name, sheetId) {
  var me = requireAdmin_();
  name = String(name || '').trim();
  if (!name || name.length > 90) throw new Error('탭 이름은 1~90자로 입력해 주세요.');
  if (/[\[\]\*\?:\/\\]/.test(name)) throw new Error('탭 이름에는 [ ] * ? : / \\ 를 쓸 수 없습니다.');
  var t = targetSheet_(sheetId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    if (t.ss.getSheetByName(name)) throw new Error('같은 이름의 탭이 이미 있습니다: ' + name);
    try { t.ss.insertSheet(name, t.ss.getSheets().length); }
    catch (e) { throw new Error('탭을 만들지 못했습니다 — 시트 주인 계정에 편집 권한이 있는지 확인해 주세요. (' + (e && e.message ? e.message : e) + ')'); }
    log_('정보', '관리자', me + ' — 탭 추가: ' + t.ss.getName() + ' › ' + name);
  } finally {
    lock.releaseLock();
  }
  return allSheetTabs_();
}

// 탭 삭제: 대시보드 시트의 시스템 탭·사용 중인 제품 탭은 막음.
// gid 와 이름이 둘 다 맞아야 지움 (화면이 오래돼 다른 탭을 지우는 일 방지)
function adminDeleteTab(gid, name, sheetId) {
  var me = requireAdmin_();
  var t = targetSheet_(sheetId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var ss = t.ss;
    var sh = ss.getSheets().filter(function (s) { return s.getSheetId() === Number(gid); })[0];
    if (!sh || sh.getName() !== String(name)) throw new Error('탭을 찾지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.');
    if (t.primary) {
      var byTab = {};
      allProducts_().forEach(function (p) { if (p.tab) byTab[p.tab] = p; });
      var k = tabKind_(sh.getName(), byTab);
      if (k.locked) throw new Error('지울 수 없는 탭입니다: ' + k.why);
    }
    if (ss.getSheets().length < 2) throw new Error('마지막 탭은 지울 수 없습니다.');
    var rows = sh.getLastRow();
    try { ss.deleteSheet(sh); }
    catch (e) { throw new Error('탭을 지우지 못했습니다 — 보호된 탭이거나 시트 주인 계정에 편집 권한이 없습니다. (' + (e && e.message ? e.message : e) + ')'); }
    log_('정보', '관리자', me + ' — 탭 삭제: ' + ss.getName() + ' › ' + name + ' (' + rows + '줄)');
  } finally {
    lock.releaseLock();
  }
  return allSheetTabs_();
}

// ===== 사이트에서 로그인: 인증번호 전달 =============================
// 수집 PC가 저장된 비밀번호로 로그인을 시도하고, 인증번호가 필요하면 사이트에 입력칸을 띄움.
// 입력한 번호는 10분 동안만 캐시에 두고, PC가 한 번 가져가면 지움 (시트·로그에는 남기지 않음).
function submitLoginCode(country, id, code) {
  var me = requireAdmin_();
  country = String(country || '').toUpperCase();
  code = String(code || '').replace(/\s/g, '');
  if (!/^[0-9A-Za-z]{4,8}$/.test(code)) throw new Error('인증번호는 4~8자리 숫자/영문입니다.');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var all = readJsonProp_('LOGIN_REQUESTS') || {};
    var cur = all[loginKeyById_(all, id)];
    if (!cur || cur.id !== id || cur.status !== 'needCode') throw new Error('지금은 인증번호를 받을 수 있는 상태가 아닙니다. 새로고침해 주세요.');
    CacheService.getScriptCache().put('LOGIN_CODE_' + id, code, 600);
    cur.status = 'codeSent';
    cur.codeSentAt = new Date().toISOString();
    cur.codeBy = me;
    writeJsonProp_('LOGIN_REQUESTS', all);
    log_('정보', '로그인', me + ' — ' + COUNTRY_INFO[country].label + ' 인증번호 입력');
  } finally {
    lock.releaseLock();
  }
  return updateStatus_();
}

// 로그인 중인 수집 PC 화면 (상태가 바뀔 때마다 PC가 보내는 작은 캡처). key = 'US' 또는 'PC이름|US'
function getLoginShot(country) {
  requireAdmin_();
  country = String(country || '').slice(0, 60);
  var c = CacheService.getScriptCache();
  var meta = c.get('LOGIN_SHOT_' + country);
  if (!meta) return null;
  var m = JSON.parse(meta);
  var keys = [];
  for (var i = 0; i < m.n; i++) keys.push('LOGIN_SHOT_' + country + '_' + i);
  var got = c.getAll(keys);
  var parts = [];
  for (var k = 0; k < keys.length; k++) {
    if (!got[keys[k]]) return null; // 일부가 캐시에서 지워졌으면 깨진 그림 대신 없음으로
    parts.push(got[keys[k]]);
  }
  return { at: m.at, src: 'data:image/jpeg;base64,' + parts.join('') };
}

// 저장했으면 true (너무 크면 저장하지 않음)
function saveLoginShot_(country, b64) {
  if (!b64 || b64.length > 900000) return false;
  try {
    var c = CacheService.getScriptCache();
    var size = 90000, n = Math.ceil(b64.length / size), put = {};
    for (var i = 0; i < n; i++) put['LOGIN_SHOT_' + country + '_' + i] = b64.slice(i * size, (i + 1) * size);
    put['LOGIN_SHOT_' + country] = JSON.stringify({ n: n, at: new Date().toISOString() });
    c.putAll(put, 1800);
    return true;
  } catch (e) {
    return false;
  }
}

// 수집 PC에 로그인된 TikTok 계정: { id: 이메일 @ 앞부분, name: 이름 } 을 나라별로 저장
function saveAccount_(country, acc, pc) {
  if (!acc || !COUNTRY_INFO[country]) return;
  var id = String(acc.id || '').slice(0, 64), name = String(acc.name || '').slice(0, 40);
  if (!id && !name) return;
  var all = readJsonProp_('LOGIN_ACCOUNTS') || {};
  all[country] = { id: id, name: name, at: new Date().toISOString() };
  writeJsonProp_('LOGIN_ACCOUNTS', all);
  touchPc_(pc, function (e) { e.accounts[country] = all[country]; });
}

function alertRecipients_() {
  if (ALERT_EMAILS.length) return ALERT_EMAILS;
  var me = Session.getEffectiveUser().getEmail();
  return me ? [me] : [];
}

// ===== 로그 (PRD 예외 7) ========================================

function log_(level, target, message) {
  try {
    var ss = ss_(), sheet = ss.getSheetByName(LOG_SHEET) || getOrCreateSheet_(LOG_SHEET, LOG_HEADERS);
    sheet.appendRow([Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm:ss'), level, target, message]);
  } catch (e) {
    Logger.log('로그 실패: ' + e);
  }
}

// ===== 콘텐츠 대시보드 =======================================
// 'B-주간 콘텐츠 모음 시트'의 탭(제품·나라별)마다 영상 목록을 읽어 사이트의 콘텐츠 탭에 보여 줌.
// 열은 머리글 이름으로 찾음 (탭마다 첫 열 이름이 달라도 됨): PID · 날짜 · VIEW · GMV · iteam sold · URL · 특이사항
// 콘텐츠 시트는 여러 개 연동할 수 있음 (관리자 '데이터 연동'에서 추가·수정·삭제): 스크립트 속성 CONTENT_SHEETS = [시트ID, …]
// (예전 설정 CONTENT_SHEET_ID 하나만 있으면 그것을, 아무것도 없으면 기본 시트를 씀)
var CONTENT_SHEET_DEFAULT = '1ND3IRYdvMS7kxF13zA4Vo38eXNcbFQsnRWgihzhZc5Y';
var CONTENT_CACHE_SEC = 1800;   // 30분. 수집 PC가 쓰면 바로 지우고, 사이트는 2분 넘은 캐시를 받으면 뒤에서 새로 읽어 맞춤
var CONTENT_CACHE_KEY = 'CONTENT_V3';
var RECENT_CACHE_KEY = 'RECENT_V2';   // 당일·7일용 최근 영상 (수천 개라 따로 보냄: 콘텐츠 화면이 먼저 뜨고 뒤에서 받음)

// 큰 값 캐시: CacheService 값 하나는 100KB까지라 영상 1,000개가 넘는 콘텐츠 데이터는 그대로 못 넣음 →
// gzip으로 줄이고(보통 1/8) base64로 바꿔 90KB씩 나눠 넣음. 조각 이름에 넣은 시각을 붙여, 동시에 써도 다른 회차 조각이 섞이지 않음
function bigCachePut_(key, obj, sec) {
  try {
    var b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(obj), 'application/json')).getBytes());
    var size = 90000, n = Math.ceil(b64.length / size);
    if (n > 40) return false;
    var stamp = String(Date.now()) + Math.floor(Math.random() * 1000), put = {};
    for (var i = 0; i < n; i++) put[key + '#' + stamp + '#' + i] = b64.slice(i * size, (i + 1) * size);
    put[key] = JSON.stringify({ n: n, s: stamp });
    CacheService.getScriptCache().putAll(put, sec);
    return true;
  } catch (e) { return false; }
}
function bigCacheGet_(key) {
  try {
    var c = CacheService.getScriptCache(), meta = c.get(key);
    if (!meta) return null;
    var m = JSON.parse(meta), keys = [];
    if (!(m.n > 0)) return null;
    for (var i = 0; i < m.n; i++) keys.push(key + '#' + m.s + '#' + i);
    var got = c.getAll(keys), parts = [];
    for (var k = 0; k < keys.length; k++) { if (!got[keys[k]]) return null; parts.push(got[keys[k]]); }   // 조각이 하나라도 빠지면 없음으로
    var gz = Utilities.newBlob(Utilities.base64Decode(parts.join('')), 'application/x-gzip');
    return JSON.parse(Utilities.ungzip(gz).getDataAsString('UTF-8'));
  } catch (e) { return null; }
}
function bigCacheDrop_(key) {
  try { CacheService.getScriptCache().remove(key); } catch (e) {}   // 이름표만 지우면 조각은 쓰이지 않다가 저절로 만료
}
// 시트가 바뀐 표시. 시트를 읽는 사이에 누가 쓰면(또는 쓰는 중이면) 그때 읽은 값은 캐시에 넣지 않음 → 반쯤 쓴 데이터·옛 데이터가 남지 않음
function cacheVer_(key) {
  try { return CacheService.getScriptCache().get(key + '_VER') || ''; } catch (e) { return 'w'; }
}
function cacheTouch_(key, writing) {
  try { CacheService.getScriptCache().put(key + '_VER', (writing ? 'w' : 'v') + Date.now() + Math.random(), writing ? 360 : 21600); } catch (e) {}
}
function cachePutIfSame_(key, obj, sec, ver) {
  if (ver.charAt(0) !== 'w' && cacheVer_(key) === ver) bigCachePut_(key, obj, sec);
}
function contentChanged_(writing) {
  cacheTouch_(CONTENT_CACHE_KEY, writing);
  bigCacheDrop_(CONTENT_CACHE_KEY);
  bigCacheDrop_(RECENT_CACHE_KEY);
}
var MAX_CONTENT_SHEETS = 10;

function contentSheetIds_() {
  var list = readJsonProp_('CONTENT_SHEETS');
  if (Array.isArray(list)) return list.filter(function (x) { return typeof x === 'string' && x; });
  return [PropertiesService.getScriptProperties().getProperty('CONTENT_SHEET_ID') || CONTENT_SHEET_DEFAULT];
}
function setContentSheetIds_(ids) {
  writeJsonProp_('CONTENT_SHEETS', ids);
  PropertiesService.getScriptProperties().deleteProperty('CONTENT_SHEET_ID');
  contentChanged_(false);
}

// fresh=true 면 캐시를 건너뛰고 시트를 다시 읽음 (사이트의 '새로 고침')
// 시트가 여럿이면 탭 이름 앞에 시트 이름을 붙여 구분 (tab.key). 열 수 없는 시트는 sheets[].error 로 알림
function getContentData(fresh) {
  requireCompany_();
  return withoutOld_(contentData_(fresh));
}
// 90일 지난 영상(수천 개)은 첫 화면을 늦추지 않게 빼고, getContentRecent 가 짧은 모양으로 따로 보냄.
// 기준일 = 가장 최근 게시일에서 89일 전이 든 달의 1일 (30·60·90일과 최근 몇 달은 첫 화면 데이터만으로 보임)
function oldCut_(tabs) {
  var last = '';
  tabs.forEach(function (t) { t.videos.forEach(function (v) { if (/^20\d\d-\d\d-\d\d$/.test(v.date) && v.date > last) last = v.date; }); });
  return last ? new Date(Date.parse(last + 'T00:00:00Z') - 89 * 86400000).toISOString().slice(0, 7) + '-01' : '';
}
function isOldVideo_(v, cut) { return Boolean(cut) && /^20\d\d-\d\d-\d\d$/.test(v.date) && v.date < cut && CONTENT_VIDEO_URL.test(v.url); }
function withoutOld_(d) {
  var cut = oldCut_(d.tabs), months = {}, from = '';
  d.tabs.forEach(function (t) {
    t.videos = t.videos.filter(function (v) {
      if (!isOldVideo_(v, cut)) return true;
      months[v.date.slice(0, 7)] = true;
      if (!from || v.date < from) from = v.date;
      return false;
    });
  });
  d.old = { cut: cut, months: Object.keys(months).sort(), from: from };
  return d;
}
// { '시트ID|gid': [['핸들/영상ID', 날짜, VIEW, GMV, sold, 메모], …] }
function oldVideos_(tabs) {
  var cut = oldCut_(tabs), out = {};
  tabs.forEach(function (t) {
    var rows = t.videos.filter(function (v) { return isOldVideo_(v, cut); }).map(function (v) {
      return [v.url.replace('https://www.tiktok.com/@', '').replace('/video/', '/'), v.date, v.views, v.gmv, v.sold, v.memo || ''];
    });
    if (rows.length) out[t.sheetId + '|' + t.gid] = rows;
  });
  return out;
}

// 당일·7일용 최근 영상 tabs 와 90일 지난 영상 old: { tabs: { '시트ID|gid': [['핸들/영상ID', 날짜, VIEW, GMV, sold, 메모], …] }, old: 같은 모양 }
function getContentRecent() {
  requireCompany_();
  var ids = contentSheetIds_(), c = bigCacheGet_(RECENT_CACHE_KEY);
  if (c && c.tabs && c.ids && c.ids.join() === ids.join()) return c;
  // 최근 영상만 캐시에서 빠졌으면 콘텐츠 시트를 다시 열지 않고, 캐시에 있는 콘텐츠 탭에 「최근영상」 탭만 읽어 붙임
  var ver = cacheVer_(CONTENT_CACHE_KEY), d = bigCacheGet_(CONTENT_CACHE_KEY);
  if (d && d.tabs && d.ids && d.ids.join() === ids.join()) {
    var known = {};
    allProducts_().forEach(function (p) { known[String(p.pid)] = p; });
    var out = { ids: ids, tabs: attachRecent_(d.tabs, known), old: oldVideos_(d.tabs) };
    if (ver.charAt(0) !== 'w' && cacheVer_(CONTENT_CACHE_KEY) === ver) bigCachePut_(RECENT_CACHE_KEY, out, CONTENT_CACHE_SEC);
    return out;
  }
  var box = {};
  contentData_(true, box);
  return box.recent;
}

// box 를 주면 최근 영상을 box.recent 에 담아 줌
function contentData_(fresh, box) {
  var ids = contentSheetIds_();
  if (!fresh) {
    var c = bigCacheGet_(CONTENT_CACHE_KEY);
    if (c && c.ids && c.ids.join() === ids.join()) { c.cached = true; c.mins = contentMins_(); c.ageMs = Math.max(0, Date.now() - (c.readAt || 0)); return c; }
  }
  var ver = cacheVer_(CONTENT_CACHE_KEY);
  var known = {};
  allProducts_().forEach(function (p) { known[String(p.pid)] = p; });
  var tz = ss_().getSpreadsheetTimeZone();
  var sheets = [], tabs = [];
  ids.forEach(function (id) {
    var ss;
    try { ss = SpreadsheetApp.openById(id); }
    catch (e) {
      sheets.push({ id: id, name: '(열 수 없음)', url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit',
                    error: '콘텐츠 시트를 열 수 없습니다. 시트 주인(' + ownerEmail_() + ') 계정이 그 시트를 볼 수 있게 공유돼 있는지 확인해 주세요.' });
      return;
    }
    var info = { id: id, name: ss.getName(), url: ss.getUrl() };
    sheets.push(info);
    var stz = ss.getSpreadsheetTimeZone();
    ss.getSheets().filter(function (sh) { return !sh.isSheetHidden(); }).forEach(function (sh) {
      var t = contentTab_(sh, stz, known);
      t.sheetId = id; t.sheetName = info.name; t.url = info.url + '#gid=' + t.gid;
      tabs.push(t);
    });
  });
  if (!sheets.some(function (x) { return !x.error; }) && sheets.length) throw new Error(sheets[0].error);
  tabs = mergeContentTabsByPid_(tabs.filter(function (t) { return !t.summary; }));
  var recent = { ids: ids, tabs: attachRecent_(tabs, known), old: oldVideos_(tabs) };
  if (box) box.recent = recent;
  var multi = sheets.filter(function (x) { return !x.error; }).length > 1;
  tabs.forEach(function (t) { t.key = multi ? t.sheetName + ' › ' + t.name : t.name; });
  var out = {
    ids: ids,
    sheet: sheets.filter(function (x) { return !x.error; })[0] || null,
    sheets: sheets,
    tabs: tabs,
    generatedAt: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'),
    readAt: Date.now()   // 시트를 실제로 읽은 시각 (사이트가 캐시가 오래됐는지 판단)
  };
  cachePutIfSame_(CONTENT_CACHE_KEY, out, CONTENT_CACHE_SEC, ver);
  out.mins = contentMins_();
  if (ver.charAt(0) !== 'w' && cacheVer_(CONTENT_CACHE_KEY) === ver) bigCachePut_(RECENT_CACHE_KEY, recent, CONTENT_CACHE_SEC);
  return out;
}

// ===== 최근 영상 (당일 · 7일용) =====
// 콘텐츠 시트에는 조회수·판매 기준을 채운 영상만 있음. 당일·7일 화면은 기준과 관계없이 그 기간에 올라온 영상을 모두 보여 주므로,
// 수집 PC가 최근 8일치 중 콘텐츠 시트에 없는 영상을 같이 보내면(contentWrite 의 recent) 이 대시보드 시트의 숨긴 탭 「최근영상」에 둠.
// 30·60·90일·월별은 지금처럼 콘텐츠 시트의 영상만 씀. 기간이 지난 줄은 다음 수집 때 빠지고, 메모·즐겨찾기·피드백 완료한 영상은 남김
var RECENT_SHEET = '최근영상';
var RECENT_HEAD = ['제품 PID', '날짜', 'VIEW', 'GMV', 'iteam sold', 'URL', '특이사항'];
function recentRows_() {
  var sh = ss_().getSheetByName(RECENT_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, RECENT_HEAD.length).getValues().filter(function (r) { return r[0] && r[5]; });
}
// 팀이 즐겨찾기·피드백 완료로 표시했거나 메모를 쓴 영상 { url: true }
function markedUrls_() {
  var m = {};
  [FAV_SHEET, DONE_SHEET].forEach(function (n) { tabRows_(n, 1).forEach(function (r) { if (r[0]) m[r[0]] = true; }); });
  tabRows_(VMEMO_SHEET, 2).forEach(function (r) { if (r[1]) m[r[1]] = true; });
  return m;
}
// 한 제품의 최근 영상을 통째로 바꿈. list = [[날짜, VIEW, GMV, sold, URL], …], inTab = 콘텐츠 시트에 쓰는 영상 { url: 날짜 }, memo = { url: 메모 },
// left = 콘텐츠 시트에서 빠지지만 메모·표시가 있어 여기로 옮겨 둘 줄 (콘텐츠 시트와 같은 열)
function writeRecent_(pid, list, inTab, memo, marked, left) {
  var all = recentRows_(), mine = {}, others = [], seen = {};
  marked = marked || markedUrls_();
  all.forEach(function (r) { if (String(r[0]) === pid) mine[r[5]] = r; else others.push(r); });
  var num = function (v) { var n = Number(v); return v === '' || v == null || !isFinite(n) ? '' : n; };
  var dated = function (u) { return String(inTab[u] || '') >= '2000'; };   // 콘텐츠 시트에 날짜까지 바르게 있으면 여기에는 두지 않음
  var rows = [];
  (list || []).forEach(function (x) {
    var u = String(x[4] || '');
    if (!CONTENT_VIDEO_URL.test(u) || !/^\d{4}-\d\d-\d\d$/.test(String(x[0])) || dated(u) || seen[u]) return;
    seen[u] = true;
    rows.push([pid, String(x[0]), num(x[1]), num(x[2]), num(x[3]), u, String(memo[u] || (mine[u] || [])[6] || '')]);
  });
  Object.keys(mine).forEach(function (u) { if (!seen[u] && !dated(u) && (mine[u][6] || marked[u])) rows.push(mine[u].slice(0, RECENT_HEAD.length)); });
  var have = {};
  rows.forEach(function (r) { have[r[5]] = true; });
  (left || []).forEach(function (r) { if (!have[r[5]]) rows.push([pid].concat(r.slice(1, RECENT_HEAD.length))); });
  var sh = hiddenTab_(RECENT_SHEET, RECENT_HEAD), W = RECENT_HEAD.length, out = others.concat(rows), last = sh.getLastRow();
  if (sh.getMaxRows() < out.length + 1) sh.insertRowsAfter(sh.getMaxRows(), out.length + 1 - sh.getMaxRows());   // 지우기 전에: 실패하면 있던 줄이 그대로 남게
  if (last > 1) sh.getRange(2, 1, last - 1, W).clearContent();
  if (!out.length) return 0;
  sh.getRange(2, 1, out.length, 2).setNumberFormat('@');
  sh.getRange(2, 6, out.length, 2).setNumberFormat('@');
  sh.getRange(2, 1, out.length, W).setValues(out);
  return rows.length;
}
// 최근 영상의 메모를 고침 (콘텐츠 시트에 없는 영상도 메모를 남길 수 있게). 고친 줄 수를 돌려줌
function setRecentMemo_(url, text) {
  var sh = ss_().getSheetByName(RECENT_SHEET), n = 0;
  if (!sh || sh.getLastRow() < 2) return 0;
  sh.getRange(2, 6, sh.getLastRow() - 1, 1).getValues().forEach(function (r, i) {
    if (String(r[0]) === url) { sh.getRange(i + 2, 7).setNumberFormat('@').setValue(text); n++; }
  });
  return n;
}
// 콘텐츠 탭마다 [['핸들/영상ID', 날짜, VIEW, GMV, sold, 메모], …] (수천 줄이라 짧은 모양으로 보냄)
function attachRecent_(tabs, known) {
  var by = {}, out = {};
  recentRows_().forEach(function (r) { (by[String(r[0])] = by[String(r[0])] || []).push(r); });
  if (!Object.keys(by).length) return out;
  var map = readJsonProp_('CONTENT_TABS') || {};
  Object.keys(by).forEach(function (pid) {
    var t = tabs.filter(function (x) { return !x.error && x.pid === pid; })[0];
    if (!t) {   // 기준을 채운 영상이 아직 없는 제품: 연동된 탭으로 찾음
      var m = map[pid];
      t = m && tabs.filter(function (x) { return !x.error && !x.pid && x.sheetId === m.id && x.gid === m.gid; })[0];
      if (!t) return;
      setTabProduct_(t, pid, known);
    }
    var at = {}, n = function (v) { return typeof v === 'number' ? v : null; };
    t.videos.forEach(function (v) { at[v.url] = v; });
    out[t.sheetId + '|' + t.gid] = by[pid].map(function (r) {
      var u = String(r[5]), o = at[u], memo = String(r[6] || '').slice(0, 300);
      if (o) { if (o.memo) memo = o.memo; else if (memo) o.memo = memo; }
      return [u.replace('https://www.tiktok.com/@', '').replace('/video/', '/'), String(r[1]), n(r[2]), n(r[3]), n(r[4]), memo];
    });
  });
  return out;
}

function mergeContentTabsByPid_(tabs) {
  var first = {}, out = [];
  // 이름이 짧은(= _90일원본 같은 꼬리표 없는) 탭을 기준으로
  tabs.slice().sort(function (a, b) { return a.name.length - b.name.length; }).forEach(function (t) {
    var k = t.pid ? t.sheetId + '|' + t.pid : '';
    var m = k && first[k];
    if (!m) { if (k) first[k] = t; return; }
    var at = {};
    m.videos.forEach(function (v, i) { at[v.url] = i; });
    t.videos.forEach(function (v) {
      var i = at[v.url];
      if (i == null) { at[v.url] = m.videos.length; m.videos.push(v); return; }
      var o = m.videos[i];
      if ((v.views || 0) > (o.views || 0)) m.videos[i] = Object.assign({}, v, { memo: o.memo || v.memo });
      else if (!o.memo && v.memo) o.memo = v.memo;
    });
    t.mergedInto = m.name;
    (m.gids = m.gids || [m.gid]).push(t.gid);   // 합친 탭들 (영상 메모를 저장할 때 이 탭들만 열어 봄)
  });
  tabs.forEach(function (t) { if (!t.mergedInto) out.push(t); });
  return out;
}

// 콘텐츠 시트에 'OO_90일원본' · 'OO_기간요약' 탭이 따로 있으면 제품 탭 'OO' 하나로 합침:
// 영상 줄(A~G)은 링크 기준으로 합치고(특이사항은 제품 탭 것 유지, 최신 게시일 순), 기간별 요약은 I열부터, 두 탭은 지움
var CONTENT_RAW_HEAD = ['제품 PID', '날짜', 'VIEW', 'GMV', 'iteam sold', 'URL', '특이사항'];
var CONTENT_SUM_COL = 9; // I열
function mergeSplitContentTabs_(ss, res) {
  var groups = {};
  ss.getSheets().forEach(function (sh) {
    var m = sh.getName().match(/^(.+)_(90일원본|기간요약)$/);
    if (m) (groups[m[1]] = groups[m[1]] || {})[m[2] === '90일원본' ? 'raw' : 'sum'] = sh;
  });
  Object.keys(groups).forEach(function (base) {
    var g = groups[base], t = ss.getSheetByName(base);
    if (!t) {
      if (!g.raw) return;
      g.raw.setName(base); t = g.raw; g.raw = null;
    }
    var W = CONTENT_RAW_HEAD.length;
    var read = function (sh) {
      var n = sh.getLastRow();
      if (n < 2) return [];
      var rng = sh.getRange(2, 1, n - 1, W), v = rng.getValues(), d = rng.getDisplayValues();
      return v.map(function (r, i) { r[0] = d[i][0]; return r; })
        .filter(function (r) { return /^https?:\/\//.test(String(r[5]).trim()); });
    };
    var rows = read(t), at = {};
    rows.forEach(function (r, i) { at[String(r[5]).trim()] = i; });
    var tz = ss.getSpreadsheetTimeZone();
    var day = function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v || ''); };
    if (g.raw) read(g.raw).forEach(function (r) {
      var u = String(r[5]).trim(), i = at[u];
      if (i == null) { at[u] = rows.length; rows.push(r); return; }
      var memo = rows[i][6] || r[6];
      rows[i] = r; rows[i][6] = memo;   // 숫자는 매일 다시 읽은 원본 쪽이 최신
    });
    rows.forEach(function (r) { r[1] = day(r[1]); });   // 날짜는 2026-12-11 글자로 (수집 PC가 쓰는 형식과 같게)
    rows.sort(function (a, b) { return b[1].localeCompare(a[1]) || (Number(b[3]) || 0) - (Number(a[3]) || 0); });
    var old = Math.max(t.getLastRow(), 1);
    if (old > 1) t.getRange(2, 1, old - 1, W).clearContent();
    t.getRange(1, 1, 1, W).setValues([CONTENT_RAW_HEAD]);
    if (rows.length) {
      t.getRange(2, 1, rows.length, 2).setNumberFormat('@');
      t.getRange(2, 1, rows.length, W).setValues(rows);
    }
    if (g.sum && g.sum.getLastRow() > 0) {
      var sv = g.sum.getRange(1, 1, g.sum.getLastRow(), 9).getDisplayValues();
      t.getRange(1, CONTENT_SUM_COL, Math.max(t.getMaxRows(), 1), 9).clearContent();
      if (t.getMaxRows() < sv.length) t.insertRowsAfter(t.getMaxRows(), sv.length - t.getMaxRows());
      t.getRange(1, CONTENT_SUM_COL, sv.length, 9).setNumberFormat('@').setValues(sv);
      t.getRange(1, CONTENT_SUM_COL, 1, 9).setFontWeight('bold');
    }
    if (g.raw) ss.deleteSheet(g.raw);
    if (g.sum) ss.deleteSheet(g.sum);
    if (res) res.added.push('콘텐츠 「' + base + '」 탭 하나로 합침 (영상 ' + rows.length + '줄 + 기간별 요약)');
  });
  if (Object.keys(groups).length) contentChanged_(false);
}

// ===== 수집 PC → 콘텐츠 시트 (매일 09:00, collector/content-periods.mjs --dashboard) =====
// 작업 목록 = 제품 목록(상태 '사용')의 제품마다 연동된 콘텐츠 탭 (CONTENT_TABS, 「지금 맞추기」·16시 연동이 정함)
function contentJobs_() {
  var map = readJsonProp_('CONTENT_TABS') || {}, ids = contentSheetIds_(), seen = {};
  // keep = 팀이 표시해 둔 영상 ID: 기간·기준과 관계없이 수집 PC가 최신 숫자를 같이 보냄
  var keep = {}, put = function (pid, u) { var id = videoIdFrom_(u); if (id && pid) (keep[pid] = keep[pid] || {})[id] = true; };
  [FAV_SHEET, DONE_SHEET].forEach(function (n) { tabRows_(n, 2).forEach(function (r) { put(String(r[1]), r[0]); }); });
  tabRows_(VMEMO_SHEET, 3).forEach(function (r) { put(String(r[2]), r[1]); });
  recentRows_().forEach(function (r) { if (r[6]) put(String(r[0]), r[5]); });
  var mins = contentMins_();
  return products_().filter(function (p) {
    var m = map[p.pid];
    if (!m || ids.indexOf(m.id) < 0 || !COUNTRY_INFO[p.country]) return false;
    var k = m.id + '|' + m.gid;
    if (seen[k]) return false;   // 한 탭에 제품 하나
    return (seen[k] = true);
  }).map(function (p) {
    var m = map[p.pid];
    var c = contentMin_(p.pid, mins);
    return { name: m.name, region: p.country, product: String(p.pid), sheet: m.id, gid: m.gid, keep: Object.keys(keep[String(p.pid)] || {}),
             minGmv: c.gmv, minViews: c.views, minSold: c.sold, min: minKey_(c) };
  });
}

// ===== 제품별 콘텐츠 기준 (관리자 「제품 목록」) =====
// 30·60·90일·월별 화면과 콘텐츠 시트에는 GMV · 조회수 · 판매 수가 모두 이 기준 이상인 영상만 넣음 (당일·7일은 기준과 관계없이 모두).
// CONTENT_MIN = { pid: [GMV, 조회수, 판매 수] } (기본값과 같은 제품은 적지 않음). 수집 PC는 작업 목록(contentJobs)에서 받아 씀
var CONTENT_MIN_DEFAULT = { gmv: 0, views: 2000, sold: 5 };
function contentMins_() { return readJsonProp_('CONTENT_MIN') || {}; }
function contentMin_(pid, mins) {
  var c = (mins || contentMins_())[String(pid)];
  return Array.isArray(c) ? { gmv: Number(c[0]) || 0, views: Number(c[1]) || 0, sold: Number(c[2]) || 0 } : Object.assign({}, CONTENT_MIN_DEFAULT);
}
function minKey_(c) { return [c.gmv, c.views, c.sold].join('|'); }
// 기준 저장 → 다음 자동화부터 쓰고, 수집 PC가 2분 안에 저장해 둔 90일 영상 목록으로 시트를 바로 다시 맞춤 (틱톡에는 다시 묻지 않음).
// CONTENT_RESEND = { pid: { at, by, status: requested|started|done|later, pc, startedAt, tried: [PC], doneAt } }. later = 다음 콘텐츠 자동화 때 적용
var RESEND_CLAIM_MIN = 15;
function adminSetContentMin(pid, v) {
  var me = requireAdmin_();
  pid = String(pid || ''); v = v || {};
  var read = function (x, label, def, dec) {
    var t = String(x == null ? '' : x).replace(/[,\s]/g, '');
    if (t === '') return def;
    var n = Number(t);
    if (!isFinite(n) || n < 0 || n > 1e9) throw new Error(label + ' 기준은 0 이상의 숫자로 넣어 주세요.');
    return dec ? Math.round(n * 100) / 100 : Math.round(n);
  };
  var c = { gmv: read(v.gmv, 'GMV', CONTENT_MIN_DEFAULT.gmv, true), views: read(v.views, '조회수', CONTENT_MIN_DEFAULT.views), sold: read(v.sold, '판매 수', CONTENT_MIN_DEFAULT.sold) };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    var p = allProducts_().filter(function (x) { return x.pid === pid; })[0];
    if (!p) throw new Error('제품목록에 없는 PID입니다. 새로고침해 주세요.');
    var mins = contentMins_(), old = contentMin_(pid, mins);
    if (minKey_(old) !== minKey_(c)) {
      if (minKey_(c) === minKey_(CONTENT_MIN_DEFAULT)) delete mins[pid]; else mins[pid] = [c.gmv, c.views, c.sold];
      writeJsonProp_('CONTENT_MIN', mins);
      queueResend_(pid, me);
      log_('정보', '관리자', me + ' — 콘텐츠 기준 변경: ' + label_(p) + ' GMV ' + old.gmv + '→' + c.gmv + ' · 조회 ' + old.views + '→' + c.views + ' · 판매 ' + old.sold + '→' + c.sold);
    }
  } finally { lock.releaseLock(); }
  return getAdminData();
}
function queueResend_(pid, by) {
  var all = readJsonProp_('CONTENT_RESEND') || {};
  all[pid] = { at: new Date().toISOString(), by: by, status: 'requested', tried: [] };
  writeJsonProp_('CONTENT_RESEND', all);
}
// 할 수 있다고 알린 PC(can 에 'resend') 한 대에 맡김: 다시 맞출 제품 PID 목록. 저장된 파일이 없거나 오래된 PC는 빼고 다른 PC에
function claimResend_(pc, can) {
  if (can.indexOf('resend') < 0) return [];
  var all = readJsonProp_('CONTENT_RESEND') || {}, now = Date.now(), out = [], late = false;
  Object.keys(all).forEach(function (pid) {
    var r = all[pid], stale = r.status === 'started' && now - new Date(r.startedAt || r.at).getTime() > RESEND_CLAIM_MIN * 60000;
    if ((r.status !== 'requested' && !stale) || (r.tried || []).indexOf(pc) >= 0) return;
    if (now - new Date(r.at).getTime() > 24 * 3600000) { r.status = 'later'; late = true; return; }
    if (behindMain_(pc, 'resend', r.at)) return;   // 저장된 목록은 매일 실행하는 PC에 있음
    r.status = 'started'; r.pc = pc; r.startedAt = new Date(now).toISOString();
    out.push(pid);
  });
  if (out.length || late) writeJsonProp_('CONTENT_RESEND', all);
  return out;
}
// PC가 다시 보내지 못함: 다른 PC가 이어받게 두고, 모든 PC가 못 하면 다음 콘텐츠 자동화 때 적용
function resendFailed_(b) {
  var all = readJsonProp_('CONTENT_RESEND') || {}, pcs = Object.keys(readJsonProp_('PCS') || {}), hit = false;
  (b.pids || []).map(String).forEach(function (pid) {
    var r = all[pid];
    if (!r || r.status !== 'started' || r.pc !== b.pc) return;
    r.tried = (r.tried || []).concat(b.pc);
    r.status = pcs.some(function (x) { return r.tried.indexOf(x) < 0; }) ? 'requested' : 'later';
    hit = true;
  });
  if (hit) writeJsonProp_('CONTENT_RESEND', all);
  return { ok: true };
}
// 한 제품을 쓴 뒤: 어느 기준으로 썼는지 보고, 수집하는 사이 기준이 바뀌었으면 다시 맞추게 함. 수집 시각(dataAt)도 적어 둠
function contentWritten_(pid, b) {
  var at = readJsonProp_('CONTENT_AT') || {};
  if (/^\d{14}$/.test(String(b.dataAt || ''))) at[pid] = String(b.dataAt); else delete at[pid];
  writeJsonProp_('CONTENT_AT', at);
  if (b.min == null) return;   // 예전 수집 프로그램
  var all = readJsonProp_('CONTENT_RESEND') || {}, r = all[pid], same = String(b.min) === minKey_(contentMin_(pid));
  if (!same) queueResend_(pid, (r && r.by) || '자동');
  else if (r && r.status !== 'done') { r.status = 'done'; r.doneAt = new Date().toISOString(); writeJsonProp_('CONTENT_RESEND', all); }
}
// 지금 시트에 있는 것보다 오래된 수집인지. 적어 둔 수집 시각이 없으면 시트의 '갱신(KST)' 과 비교 (수집은 몇 시간 안에 끝나므로 4시간 여유)
function contentOld_(b, sheetAt) {
  var mine = String(b.dataAt || ''), have = (readJsonProp_('CONTENT_AT') || {})[String(b.product)];
  if (!/^\d{14}$/.test(mine)) return true;
  if (have) return mine < have;
  var t = Date.parse(String(sheetAt || '').trim().replace(' ', 'T') + ':00Z');
  if (!t) return false;
  return mine < new Date(t - 4 * 3600000).toISOString().replace(/\D/g, '').slice(0, 14);
}

// 제품 탭 하나에 씀: A~G 영상 목록(기준 충족 영상, 특이사항은 링크로 찾아 유지, 90일보다 오래된 줄은 아래에 남김),
// I~Q 기간별 요약(보낸 줄 + 시트에 있던 90일보다 오래된 달 줄). A~G에 영상 줄이 아닌 내용이 있거나 I1이 '기간'이 아니면 멈춤
var CONTENT_SUM_HEAD = ['기간', '시작일', '종료일', '영상 수', 'VIEW', 'GMV', 'iteam sold', '기준 충족 영상 수', '갱신(KST)'];
var CONTENT_VIDEO_URL = /^https:\/\/www\.tiktok\.com\/@[^\/]*\/video\/\d+$/;
function contentWrite_(b) {
  var sid = String(b.sheet || '');
  if (contentSheetIds_().indexOf(sid) < 0) throw new Error('연동된 콘텐츠 시트가 아닙니다: ' + sid);
  var first = String(b.first || '');
  if (!/^\d{4}-\d\d-\d\d$/.test(first)) throw new Error('first(90일 시작일)가 없습니다.');
  var ss = SpreadsheetApp.openById(sid), sh = null;
  if (b.gid != null) ss.getSheets().some(function (s) { if (s.getSheetId() === Number(b.gid)) { sh = s; return true; } return false; });
  if (!sh && b.tab) sh = ss.getSheetByName(String(b.tab)) || ss.insertSheet(String(b.tab));
  if (!sh) throw new Error('콘텐츠 탭을 찾지 못했습니다 (gid ' + b.gid + ')');
  var name = sh.getName(), W = CONTENT_RAW_HEAD.length, C = CONTENT_SUM_COL, SW = CONTENT_SUM_HEAD.length;
  var last = sh.getLastRow();
  var cur = last ? sh.getRange(1, 1, last, W).getDisplayValues() : [];
  var sums = last ? sh.getRange(1, C, last, SW).getDisplayValues() : [];
  // PC에 저장해 둔 파일을 다시 보낸 것(saved)이 지금 시트보다 오래된 수집이면 덮어쓰지 않음
  if (b.saved && contentOld_(b, (sums[1] || [])[SW - 1])) return { ok: false, stale: true, error: '이 PC에 저장된 파일이 지금 시트보다 오래되어 보내지 않았습니다.' };
  var filled = function (r) { return r.some(function (v) { return String(v).trim() !== ''; }); };
  if (cur.length && String(cur[0][5]).trim() && !/url/i.test(cur[0][5])) throw new Error('「' + name + '」 A~G열 머리글이 양식과 다릅니다: ' + cur[0].join(', '));
  var body = cur.slice(1).filter(filled);
  if (body.some(function (r) { return !CONTENT_VIDEO_URL.test(String(r[5]).trim()); })) {
    throw new Error('「' + name + '」 A~G열에 영상 줄이 아닌 내용이 있어 덮어쓰지 않았습니다. 시트를 확인해 주세요.');
  }
  if (sums.length && String(sums[0][0]).trim() && String(sums[0][0]).trim() !== '기간') {
    throw new Error('「' + name + '」 I열부터 다른 내용이 있습니다 (I1: ' + sums[0][0] + '). 비워 주세요.');
  }
  var num = function (v) { var t = String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''); return t ? Number(t) : ''; };
  var clean = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim(); };
  var memo = {}, fresh = {};
  body.forEach(function (r) { memo[String(r[5]).trim()] = r[6]; });
  // 최근 영상에 적어 둔 메모: 기준을 채워 콘텐츠 시트로 옮겨 올 때 같이 가져옴
  recentRows_().forEach(function (r) { if (r[6] && !memo[r[5]]) memo[r[5]] = r[6]; });
  var rows = (b.rows || []).filter(function (x) { return CONTENT_VIDEO_URL.test(String(x[5])); }).map(function (x) {
    var u = String(x[5]); fresh[u] = true;
    return [String(x[0]), String(x[1]), num(x[2]), num(x[3]), num(x[4]), u, clean(memo[u])];
  });
  // 90일 지난 영상도 다시 읽은 날짜(oldFrom ~ oldTo)라면, 이번에 안 온 줄(기준을 올렸거나 지워진 영상, 크리에이터 이름이 바뀐 예전 주소)은 뺌.
  // 특이사항·메모·즐겨찾기·피드백 완료가 있는 것은 남김
  var marked = markedUrls_(), isYmd = function (v) { return /^\d{4}-\d\d-\d\d$/.test(String(v || '')); }, reread = isYmd(b.oldFrom) && isYmd(b.oldTo);
  var old = body.filter(function (r) {
    var u = String(r[5]).trim(), d = String(r[1]);
    if (fresh[u] || d >= first) return false;
    return !(reread && d >= b.oldFrom && d <= b.oldTo) || Boolean(clean(r[6]) || marked[u]);
  })
    .map(function (r) { return [String(r[0]).replace(/^'/, ''), String(r[1]), num(r[2]), num(r[3]), num(r[4]), String(r[5]).trim(), clean(r[6])]; });
  // 90일 안인데 이번에 안 온 영상(기준을 올렸거나 숫자가 줄어 빠짐) 중 특이사항·메모·즐겨찾기·피드백 완료가 있는 것은 버리지 않고
  // 「최근영상」 탭으로 옮김. 그 탭에 못 쓰면 콘텐츠 시트에 그대로 둠
  var pid = /^\d{15,22}$/.test(String(b.product || '')) ? String(b.product) : '';
  var left = body.filter(function (r) { var u = String(r[5]).trim(); return !fresh[u] && String(r[1]) >= first && (clean(r[6]) || marked[u]); })
    .map(function (r) { return [String(r[0]).replace(/^'/, ''), String(r[1]), num(r[2]), num(r[3]), num(r[4]), String(r[5]).trim(), clean(r[6])]; });
  contentChanged_(true);   // 여기부터 끝날 때까지 읽은 값은 캐시에 넣지 않음
  // 당일·7일용 최근 영상 (예전 수집 프로그램은 보내지 않음 → 있던 것을 그대로 둠). 콘텐츠 시트를 지우기 전에 먼저 써서 메모가 사라지는 틈이 없게
  var recentN = null, recentErr = '';
  if (Array.isArray(b.recent) && pid) {
    var inTab = {};
    rows.concat(old).forEach(function (r) { inTab[r[5]] = r[1]; });
    try { recentN = writeRecent_(pid, b.recent, inTab, memo, marked, left); left = []; }
    catch (e) { recentErr = errMsg_(e); log_('경고', '콘텐츠', '「' + name + '」 최근 영상을 저장하지 못했습니다: ' + recentErr); }
  }
  var vids = [CONTENT_RAW_HEAD].concat(rows, left, old);
  // 기간별 요약: 보낸 줄 + 시트에 있던 달 줄 중 보낸 줄에 없고 90일보다 오래된 달
  var sent = (b.summary || []).map(function (x) { return CONTENT_SUM_HEAD.map(function (_, k) { return String(x[k] == null ? '' : x[k]); }); });
  var has = {};
  sent.forEach(function (x) { has[x[0]] = true; });
  var keep = sums.slice(1).filter(function (r) { return /^\d{4}-\d\d$/.test(String(r[0]).trim()) && !has[String(r[0]).trim()] && String(r[0]).trim() + '-01' < first; })
    .map(function (r) { return r.map(String); })
    .sort(function (a, b2) { return b2[0].localeCompare(a[0]); });
  var per = [CONTENT_SUM_HEAD].concat(sent, keep);
  var need = Math.max(vids.length, per.length);
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
  if (sh.getMaxColumns() < C + SW - 1) sh.insertColumnsAfter(sh.getMaxColumns(), C + SW - 1 - sh.getMaxColumns());
  if (last) { sh.getRange(1, 1, last, W).clearContent(); sh.getRange(1, C, last, SW).clearContent(); }
  sh.getRange(1, 1, vids.length, 2).setNumberFormat('@');
  sh.getRange(1, 1, vids.length, W).setValues(vids);
  sh.getRange(1, C, per.length, SW).setNumberFormat('@').setValues(per);
  sh.getRange(1, C, 1, SW).setFontWeight('bold');
  SpreadsheetApp.flush();
  contentChanged_(false);
  if (pid) contentWritten_(pid, b);
  // 썸네일: 화면에 먼저 나오는 영상(GMV 상위·조회수 상위, 당일·7일 상위) 중 커버가 없거나 곧 만료될 것을 미리 받게 함
  try {
    var store = thumbStore_(), nowMs = Date.now(), pre = [];
    var top = function (list, k, n) { return list.slice().sort(function (a, b2) { return (Number(b2[k]) || 0) - (Number(a[k]) || 0); }).slice(0, n); };
    top(rows, 3, 9).concat(top(rows, 2, 4)).forEach(function (r) { pre.push(r[5]); });
    top(Array.isArray(b.recent) ? b.recent : [], 2, 4).forEach(function (r) { pre.push(String(r[4] || '')); });
    thumbQueue_(THUMB_BG_PROP, pre.filter(function (u) { return thumbNeeds_(store[videoIdFrom_(u)], nowMs); }), false);
  } catch (e) {}
  var out = { ok: true, tab: name, videos: rows.length, kept: old.length, periods: per.length - 1, recent: recentN, recentError: recentErr || undefined };
  log_('정보', '콘텐츠', '「' + name + '」 영상 ' + rows.length + '줄' + (old.length ? ' (+ 90일 전 ' + old.length + '줄 유지)' : '') + (recentN == null ? '' : ' · 최근 영상 ' + recentN + '줄') + ' · 기간 ' + (per.length - 1) + '줄 (' + (b.pc || '수집 PC') + ')');
  return out;
}

function contentTab_(sh, tz, known) {
  var name = sh.getName();
  var m = name.match(/^(US|UK|DE)/i);
  var tab = { name: name, gid: sh.getSheetId(), country: m ? m[1].toUpperCase() : '', videos: [] };
  var lastRow = sh.getLastRow(), lastCol = Math.min(sh.getLastColumn(), 26);
  if (lastRow < 1 || lastCol < 1) return finishContentTab_(tab, known);
  var vals = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var head = vals[0].map(function (h) { return String(h).replace(/\s/g, '').toLowerCase(); });
  var stop = head.indexOf('');
  if (stop > 0) head = head.slice(0, stop);
  if (head[0] === '기간') { tab.summary = true; return finishContentTab_(tab, known); }
  var col = function (re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  var c = { pid: col(/pid/), date: col(/날짜|date|게시/), view: col(/^view|조회/), gmv: col(/gmv/),
            sold: col(/sold|판매/), url: col(/url|링크/), memo: col(/특이|메모|note/) };
  if (c.url < 0) { tab.error = 'URL 열을 찾지 못했습니다 (1행 머리글 확인)'; return finishContentTab_(tab, known); }
  var num = function (v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var t = String(v || '').replace(/[^0-9.\-]/g, '');
    return t ? Number(t) : null;
  };
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    var url = String(row[c.url] || '').trim();
    if (!/^https?:\/\//.test(url)) continue;
    var d = c.date >= 0 ? row[c.date] : '';
    tab.videos.push({
      pid: c.pid >= 0 ? String(row[c.pid] || '').trim() : '',
      date: d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : String(d || '').trim(),
      views: c.view >= 0 ? num(row[c.view]) : null,
      gmv: c.gmv >= 0 ? num(row[c.gmv]) : null,
      sold: c.sold >= 0 ? num(row[c.sold]) : null,
      url: url,
      creator: (url.match(/tiktok\.com\/@([^\/?#]+)/) || [])[1] || '',
      memo: c.memo >= 0 ? String(row[c.memo] || '').trim().slice(0, 300) : ''
    });
  }
  return finishContentTab_(tab, known);
}

// 탭의 제품: 가장 많이 나온 PID. 대시보드에 있는 제품이면 이름·나라·통화를 가져옴
function finishContentTab_(tab, known) {
  var count = {}, best = '', n = 0;
  tab.videos.forEach(function (v) { if (v.pid) { count[v.pid] = (count[v.pid] || 0) + 1; if (count[v.pid] > n) { n = count[v.pid]; best = v.pid; } } });
  return setTabProduct_(tab, best, known);
}
function setTabProduct_(tab, pid, known) {
  var p = pid && known[pid];
  tab.pid = pid;
  if (p) { tab.product = label_(p); tab.image = p.image || imageUrl_(p.pid); tab.title = p.title || ''; if (!tab.country) tab.country = p.country; }
  tab.currency = CURRENCY[tab.country] || 'USD';
  return tab;
}

// ===== 콘텐츠 기간별 요약 탭 (이 대시보드 시트) =====
// 영상 기록은 콘텐츠 시트에 모두 그대로 두고, 여기에는 기간별(당일·7·30일·이번 달·60·90일) 합계만 정리.
// 기준일 = 콘텐츠 시트 전체에서 가장 최근 게시일 (사이트 콘텐츠 대시보드와 같은 기준). 매일 16시·「지금 맞추기」에 다시 씀
var CONTENT_SPANS = [['당일', 1], ['최근 7일', 7], ['최근 30일', 30], ['이번 달', 'month'], ['최근 60일', 60], ['최근 90일', 90]];
function writeContentSummary_() {
  var d = contentData_(true);
  var isDay = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ''); };
  var last = '';
  d.tabs.forEach(function (t) { t.videos.forEach(function (v) { if (isDay(v.date) && v.date > last) last = v.date; }); });
  var ss = ss_(), sh = ss.getSheetByName(CONTENT_SUMMARY_SHEET) || ss.insertSheet(CONTENT_SUMMARY_SHEET);
  sh.clear();
  var tz = ss.getSpreadsheetTimeZone();
  sh.getRange('A1').setValue('콘텐츠 기간별 요약').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2').setValue('기준일(가장 최근 게시일) ' + (last || '—') + ' · 업데이트 ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm') +
    ' · 매일 16시 자동 · 영상 원본은 콘텐츠 시트에 그대로 있습니다.').setFontColor('#666666');
  var head = ['제품 (콘텐츠 탭)', '나라', '통화', '기간', '시작일', '종료일', '영상 수', '조회수', 'GMV', '판매 수', '베스트 영상 (GMV 1위)'];
  sh.getRange(4, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#f1f3f4');
  sh.setFrozenRows(4);
  if (!last) return;
  var ranges = CONTENT_SPANS.map(function (s) {
    var start = s[1] === 'month' ? last.slice(0, 8) + '01' : addDay_(last, -(s[1] - 1));
    return { label: s[0], start: start, end: last };
  });
  var rows = [], fmts = [];
  var add = function (name, country, cur, list) {
    ranges.forEach(function (g) {
      var vs = list.filter(function (v) { return isDay(v.date) && v.date >= g.start && v.date <= g.end; });
      var o = { views: 0, gmv: 0, sold: 0, best: null };
      vs.forEach(function (v) {
        o.views += v.views || 0; o.gmv += v.gmv || 0; o.sold += v.sold || 0;
        if (v.gmv != null && (!o.best || v.gmv > o.best.gmv)) o.best = v;
      });
      rows.push([name, country, cur || '', g.label, g.start, g.end, vs.length, o.views, cur ? Math.round(o.gmv * 100) / 100 : '', o.sold, o.best ? o.best.url : '']);
      fmts.push(cur ? CURRENCY_SYMBOL[cur] + '#,##0.00' : '@');
    });
  };
  var all = [];
  d.tabs.forEach(function (t) { if (!t.error) all = all.concat(t.videos); });
  add('전체 제품 (GMV는 통화가 달라 합치지 않음)', '', '', all);
  d.tabs.forEach(function (t) {
    if (t.error || !t.videos.length) return;
    add(t.product ? t.product + ' · ' + t.key : t.key, t.country, t.currency, t.videos);
  });
  sh.getRange(5, 1, rows.length, head.length).setValues(rows);
  sh.getRange(5, 9, rows.length, 1).setNumberFormats(fmts.map(function (f) { return [f]; }));
  sh.getRange(5, 7, rows.length, 2).setNumberFormat('#,##0');
  sh.getRange(5, 10, rows.length, 1).setNumberFormat('#,##0');
  // 제품마다 6줄씩: 첫 줄 위에 선을 그어 구분
  for (var r = 0; r < rows.length; r += CONTENT_SPANS.length) {
    sh.getRange(5 + r, 1, 1, head.length).setBorder(true, null, null, null, null, null, '#c7c7cc', SpreadsheetApp.BorderStyle.SOLID);
  }
  sh.setColumnWidth(1, 300);
  sh.setColumnWidth(11, 360);
}

// ===== 영상마다 자세한 지표 =====
// 셀러센터 All videos 화면의 나머지 숫자(주문·좋아요·노출·클릭·환불·커미션 …)와, 콘텐츠 기준에 못 미쳐도 판매가 1개 이상이거나
// 조회수 1,000 이상인 영상. 제품 하나에 수천 개라 첫 화면 데이터와 섞지 않고, 사이트에서 열어 볼 때만 제품 하나씩 받음.
// 수집 PC가 줄여서(gzip → base64) 보낸 글자를 풀지 않고 그대로 저장했다가 그대로 화면에 줌 (푸는 것은 화면에서).
// 대시보드 시트가 무거워지지 않게 따로 만든 구글 시트에 제품마다 한 줄: PID | 수집 시각 | 영상 수 | 내용(한 칸에 4만 5천 자씩)
var VMORE_PROP = 'VIDEO_MORE_BOOK', VMORE_CHUNK = 45000, VMORE_MAX = 8000000;
function vmoreTab_(make) {
  var id = PropertiesService.getScriptProperties().getProperty(VMORE_PROP);
  if (id) return SpreadsheetApp.openById(id).getSheets()[0];
  if (!make) return null;
  var ss = SpreadsheetApp.create('B팀 대시보드 영상 지표 (지우지 마세요)'), sh = ss.getSheets()[0];
  sh.appendRow(['제품 PID', '수집 시각', '영상 수', '내용']);
  PropertiesService.getScriptProperties().setProperty(VMORE_PROP, ss.getId());
  return sh;
}
function vmoreRow_(sh, pid) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var i = sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (r) { return r[0]; }).indexOf(pid);
  return i < 0 ? 0 : i + 2;
}
// 이미 압축된 글자라 다시 압축하지 않고 나눠 담기만 함. 저장할 때 바로 담아 두어(6시간) 사이트가 시트를 열지 않게 함
function vmoreCachePut_(pid, at, data) {
  try {
    var key = 'VMORE_' + pid, n = Math.ceil(data.length / 90000), s = at + Math.floor(Math.random() * 100000), put = {};
    for (var i = 0; i < n; i++) put[key + '#' + s + '#' + i] = data.slice(i * 90000, (i + 1) * 90000);
    put[key] = JSON.stringify({ n: n, s: s, at: at });
    CacheService.getScriptCache().putAll(put, 21600);
  } catch (e) { bigCacheDrop_('VMORE_' + pid); }
}
function vmoreCacheGet_(pid, have) {
  try {
    var key = 'VMORE_' + pid, c = CacheService.getScriptCache(), m = JSON.parse(c.get(key) || 'null'), keys = [];
    if (!m || !m.at) return null;
    if (have && have === m.at) return { at: m.at, same: true };
    for (var i = 0; i < m.n; i++) keys.push(key + '#' + m.s + '#' + i);
    var got = c.getAll(keys);
    if (keys.some(function (k) { return !got[k]; })) return null;   // 조각이 하나라도 빠지면 시트에서 다시
    return { at: m.at, data: keys.map(function (k) { return got[k]; }).join('') };
  } catch (e) { return null; }
}
function saveVideoMore_(b) {
  var pid = String(b.product || ''), at = String(b.at || ''), data = String(b.data || '');
  if (!/^\d{15,22}$/.test(pid) || !/^\d{14}$/.test(at)) throw new Error('videoMore: 제품 PID 또는 수집 시각이 없습니다.');
  if (!data || data.length > VMORE_MAX || !/^[A-Za-z0-9+\/]+=*$/.test(data)) throw new Error('videoMore: 내용이 올바르지 않습니다.');
  if (b.kind === 'covers') pid += ':c';   // 그 제품 영상들의 썸네일 주소 묶음 [[영상 번호, 주소], …]
  var sh = vmoreTab_(true), r = vmoreRow_(sh, pid);
  if (r && b.noOld) return { ok: true, kept: true };   // 예전 영상 파일이 없는 PC(이어받은 PC): 있던 묶음을 90일치로 줄이지 않음. content-old.mjs 가 읽은 뒤 다시 보냄
  if (r && String(sh.getRange(r, 2).getDisplayValue()) > at) return { ok: true, stale: true };   // 다른 PC가 더 새로 보낸 것이 있음
  var row = [pid, at, String(Number(b.n) || 0)];
  for (var i = 0; i < data.length; i += VMORE_CHUNK) row.push('d' + data.slice(i, i + VMORE_CHUNK));   // 앞의 d: 시트가 수식·숫자로 바꾸지 못하게
  if (!r) r = Math.max(sh.getLastRow(), 1) + 1;
  if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), r - sh.getMaxRows());
  if (sh.getMaxColumns() < row.length) sh.insertColumnsAfter(sh.getMaxColumns(), row.length - sh.getMaxColumns());
  var W = sh.getMaxColumns();
  while (row.length < W) row.push('');   // 지난번이 더 길었으면 남은 칸을 비움
  sh.getRange(r, 1, 1, W).setNumberFormat('@').setValues([row]);
  SpreadsheetApp.flush();
  vmoreCachePut_(pid, at, data);
  return { ok: true, n: Number(b.n) || 0 };
}
// 사이트: 제품 하나의 자세한 지표 { at, data } (아직 없으면 null). covers=true 면 썸네일 주소 묶음
// have: 브라우저가 이미 가진 것의 수집 시각. 그대로면 내용 없이 { at, same: true } 만 줌
function getVideoMore(pid, covers, have) {
  requireCompany_();
  pid = String(pid || '');
  if (!/^\d{15,22}$/.test(pid)) return null;
  if (covers) pid += ':c';
  have = String(have || '');
  var hit = vmoreCacheGet_(pid, have);
  if (hit) return hit;
  var sh = vmoreTab_(false), r = sh ? vmoreRow_(sh, pid) : 0;
  if (!r) return null;
  var v = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0];
  var out = { at: String(v[1]), data: v.slice(3).map(function (x) { return String(x).slice(1); }).join('') };
  if (!vmoreCacheGet_(pid)) vmoreCachePut_(pid, out.at, out.data);   // 읽는 사이에 새로 저장된 것이 있으면 그대로 둠
  return have && have === out.at ? { at: out.at, same: true } : out;
}

// ===== 콘텐츠 영상 썸네일 =====
// 틱톡은 구글 서버에는 영상 커버를 주지 않아서, 수집 PC가 대신 가져옴:
//  1. 사이트가 썸네일을 물으면(getVideoThumbs) 없는 영상은 '받을 목록'(THUMB_WANT)의 맨 앞에 넣음 = 지금 보고 있는 화면 먼저
//     미리 받아 둘 영상(THUMB_BG: 매일 정리할 때 상위 영상, 곧 만료될 커버)은 그다음 차례
//  2. 수집 PC가 2분마다 확인할 때(pending) 그 목록을 받아 틱톡 영상 페이지에서 커버 주소를 읽고 보냄(thumbs)
//  3. 커버 주소는 숨긴 '썸네일' 탭에 저장. 주소에 적힌 만료 시각(이틀쯤 뒤)까지 쓰고, 만료가 가까우면 쓰면서 미리 다시 받음
var THUMB_SHEET = '썸네일';
var THUMB_FRESH_MS = 30 * 3600 * 1000;  // 만료 시각이 안 적힌 주소에만
var THUMB_SOON_MS = 12 * 3600 * 1000;   // 만료가 이만큼 남으면 미리 다시 받음
var THUMB_FAIL_MS = 6 * 3600 * 1000;    // 지워진 영상은 6시간 동안 다시 묻지 않음
var THUMB_WANT_PROP = 'THUMB_WANT', THUMB_BG_PROP = 'THUMB_BG';
var THUMB_WANT_MAX = 180, THUMB_PROP_MAX = 8500;   // 스크립트 속성 하나는 9KB까지라 '핸들/영상ID'로 짧게 적음
var THUMB_ROWS_MAX = 9000, THUMB_ROWS_KEEP = 8000;   // 90일 지난 영상의 커버도 매일 새로 받아 둠

var videoIdFrom_ = function (u) {
  var m = String(u || '').match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@[\w.\-]+\/video\/(\d{8,})/);
  return m ? m[1] : '';
};
var videoShort_ = function (u) {
  var m = String(u || '').match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([\w.\-]+)\/video\/(\d{8,})/);
  return m ? m[1] + '/' + m[2] : '';
};

// 받을 목록 ['핸들/영상ID', …] (예전 목록에 남은 전체 주소도 읽음)
function thumbList_(prop) {
  var l = readJsonProp_(prop);
  return (Array.isArray(l) ? l : []).map(function (x) { return /^https:/.test(x) ? videoShort_(x) : String(x); }).filter(Boolean);
}
// urls 를 목록에 넣음. first=true 면 준 차례 그대로 맨 앞에. 이미 다 있으면 쓰지 않음.
// 두 사람이 동시에 넣어 한쪽이 빠져도, 화면이 잠시 뒤 다시 물으므로 다시 들어감 → 잠금 없이 빠르게
function thumbQueue_(prop, urls, first) {
  var add = [], seen = {};
  urls.forEach(function (u) { var x = videoShort_(u); if (x && !seen[x]) { seen[x] = true; add.push(x); } });
  if (!add.length) return;
  add = add.slice(0, THUMB_WANT_MAX);
  var old = thumbList_(prop), has = {};
  old.forEach(function (x) { has[x] = true; });
  if (add.every(function (x) { return has[x]; })) return;
  var list = first ? add.concat(old.filter(function (x) { return !seen[x]; })) : old.concat(add.filter(function (x) { return !has[x]; }));
  list = list.slice(0, THUMB_WANT_MAX);
  while (list.length && JSON.stringify(list).length > THUMB_PROP_MAX) list.pop();
  writeJsonProp_(prop, list);
}
// 수집 PC에 줄 다음 영상 주소: 사이트에서 보고 있는 것 먼저, 그다음 미리 받을 것
function thumbNext_(n) {
  var seen = {}, out = [];
  thumbList_(THUMB_WANT_PROP).concat(thumbList_(THUMB_BG_PROP)).forEach(function (x) {
    if (seen[x] || out.length >= n) return;
    seen[x] = true;
    out.push('https://www.tiktok.com/@' + x.replace('/', '/video/'));
  });
  return out;
}

// { id: { url, at(ms) } } — 시트를 읽되 30분 캐시. 읽는 사이에 새 커버가 저장되면 그때 읽은 것은 캐시에 넣지 않음
var THUMB_CACHE_KEY = 'THUMBS_V2';
function thumbStore_() {
  var hit = bigCacheGet_(THUMB_CACHE_KEY);
  if (hit) return hit;
  var ver = cacheVer_(THUMB_CACHE_KEY), out = {};
  var sh = ss_().getSheetByName(THUMB_SHEET);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (r) { if (r[0]) out[String(r[0])] = { url: String(r[1] || ''), at: thumbAt_(r[2]) }; });
  }
  cachePutIfSame_(THUMB_CACHE_KEY, out, 1800, ver);
  return out;
}
function thumbAt_(v) { return v instanceof Date ? v.getTime() : Date.parse(v) || 0; }
// 커버 주소를 쓸 수 있는 남은 시간(ms). 주소에 적힌 만료 시각(x-expires, 초)을 믿고, 없으면 받은 뒤 30시간
function thumbLeft_(x, now) {
  if (!x || !x.url) return 0;
  if (x.url.indexOf('data:') === 0) return 365 * 86400 * 1000;   // 수집 PC가 영상에서 딴 장면은 주소가 아니라 그림 자체라 만료 없음
  var exp = Number((x.url.match(/[?&]x-expires=(\d{9,})/) || [])[1]);
  return exp ? exp * 1000 - now : x.at + THUMB_FRESH_MS - now;
}
function thumbOk_(x, now) { return thumbLeft_(x, now) > 3600 * 1000; }
// 받으러 갈 영상인지: 없거나 곧 만료. 지워진 영상으로 확인된 지 6시간이 안 됐으면 아님
function thumbNeeds_(x, now) { return x && !x.url ? now - x.at >= THUMB_FAIL_MS : thumbLeft_(x, now) < THUMB_SOON_MS; }

// broken = 사이트에서 그림이 안 열린 영상 ID → 그 주소는 새 주소를 받을 때까지 아무에게도 주지 않음
var THUMB_BAD_KEY = 'THUMB_BAD';
// quiet = 지금 보는 화면이 아니라 미리 주소만 받아 두는 것 → 없는 커버를 수집 PC에 부탁하지 않음
function getVideoThumbs(urls, broken, quiet) {
  requireCompany_();
  var now = Date.now(), store = thumbStore_(), out = {}, want = [], soon = [], gone = [], bad = {};
  var cache = CacheService.getScriptCache();
  try { bad = JSON.parse(cache.get(THUMB_BAD_KEY) || '{}'); } catch (e) {}
  var add = (Array.isArray(broken) ? broken : []).slice(0, 300).map(String).filter(function (id) { return store[id] && store[id].url; });
  if (add.length) {
    Object.keys(bad).forEach(function (id) { if (!store[id] || store[id].at > bad[id]) delete bad[id]; });
    add.forEach(function (id) { bad[id] = store[id].at; });
    try { cache.put(THUMB_BAD_KEY, JSON.stringify(bad), 21600); } catch (e) {}
  }
  (Array.isArray(urls) ? urls : []).slice(0, 300).forEach(function (u) {
    var id = videoIdFrom_(u), x = store[id];
    if (!id) return;
    var isBad = bad[id] && x && x.at <= bad[id];
    if (!isBad && thumbOk_(x, now)) { out[id] = x.url; if (thumbNeeds_(x, now)) soon.push(u); }
    else if (isBad || thumbNeeds_(x, now)) want.push(u);
    else gone.push(id);
  });
  // 목록에 못 넣어도 이미 있는 커버는 보여 줌
  if (!quiet) try { thumbQueue_(THUMB_WANT_PROP, want, true); thumbQueue_(THUMB_BG_PROP, soon, false); } catch (e) { log_('경고', '콘텐츠', '썸네일 받을 목록을 저장하지 못했습니다: ' + errMsg_(e)); }
  return { thumbs: out, waiting: want.length, gone: gone };
}

// 콘텐츠 첫 화면에 나올 영상(제품마다 이번 달·30일·전체의 GMV 상위, 이번 달 조회 상위)의 커버. 사이트가 콘텐츠 데이터와 동시에 물음.
// 영상 목록은 콘텐츠 캐시에서 고르고 15분 적어 둠. 캐시가 없으면 빈 답 → 화면이 그려진 뒤 getVideoThumbs 로 물음
var THUMB_TOP_KEY = 'THUMB_TOP';
function getTopThumbs() {
  requireCompany_();
  var cache = CacheService.getScriptCache(), urls = null;
  try { urls = JSON.parse(cache.get(THUMB_TOP_KEY) || 'null'); } catch (e) {}
  if (!Array.isArray(urls)) {
    var d = bigCacheGet_(CONTENT_CACHE_KEY);
    if (!d || !d.tabs) return { thumbs: {} };
    urls = topThumbUrls_(d.tabs);
    try { cache.put(THUMB_TOP_KEY, JSON.stringify(urls), 900); } catch (e) {}
  }
  return { thumbs: getVideoThumbs(urls).thumbs };
}
function topThumbUrls_(tabs) {
  var last = '', seen = {}, out = [];
  tabs.forEach(function (t) { (t.videos || []).forEach(function (v) { if (/^20\d\d-/.test(v.date || '') && v.date > last) last = v.date; }); });
  var d30 = last ? new Date(Date.parse(last + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10) : '', month = last.slice(0, 7) + '-01';
  var top = function (list, k, n, from) {
    return list.filter(function (v) { return !from || (v.date || '') >= from; }).sort(function (a, b) { return (b[k] || 0) - (a[k] || 0); }).slice(0, n);
  };
  var sets = tabs.map(function (t) { var l = t.videos || []; return top(l, 'gmv', 8, month).concat(top(l, 'gmv', 6, d30), top(l, 'gmv', 4, ''), top(l, 'views', 4, month)); });
  // 제품마다 한 줄씩 돌아가며 담아, 300개를 넘어도 모든 제품의 상위 영상이 들어감
  for (var i = 0; i < 22; i++) sets.forEach(function (s) { var v = s[i]; if (v && !seen[v.url] && out.length < 300) { seen[v.url] = true; out.push(v.url); } });
  return out;
}

// 틱톡이 커버를 주지 않는 영상: 수집 PC가 영상에서 딴 작은 장면(JPEG, 10KB쯤)을 주소 대신 받음
function thumbFrame_(u) { return typeof u === 'string' && u.length < 20000 && /^data:image\/jpeg;base64,[A-Za-z0-9+\/]+={0,2}$/.test(u); }
// 수집 PC가 보낸 커버 주소 저장: thumbs = { id: 주소 }, failed = [id]. 아직 쓸 수 있는 주소가 있으면 실패로 덮지 않음
function saveThumbs_(thumbs, failed) {
  var sh = ss_().getSheetByName(THUMB_SHEET) || hiddenTab_(THUMB_SHEET, ['영상 ID', '커버 이미지 주소', '받은 시각']);
  var got = {}, n = 0;
  Object.keys(thumbs || {}).forEach(function (id) {
    if (/^\d{8,}$/.test(id) && thumbFrame_(thumbs[id])) { got[id] = thumbs[id]; return; }
    if (/^\d{8,}$/.test(id) && isImageUrl_(thumbs[id]) && /^https:\/\/[\w.\-]+\.(tiktokcdn|tiktokcdn-us|tiktokcdn-eu|ibyteimg|byteimg)\.com\//.test(thumbs[id])) got[id] = thumbs[id];
  });
  (failed || []).forEach(function (id) { if (/^\d{8,}$/.test(String(id)) && !got[id]) got[String(id)] = ''; });
  var last = sh.getLastRow(), now = new Date(), nowMs = now.getTime();
  var all = last > 1 ? sh.getRange(2, 1, last - 1, 3).getValues() : [], row = {}, lo = -1, hi = -1, add = [];
  all.forEach(function (r, i) { if (r[0]) row[String(r[0])] = i; });
  Object.keys(got).forEach(function (id) {
    var i = row[id];
    n++;
    if (i === undefined) { add.push([id, got[id], now]); return; }
    if (!got[id] && thumbOk_({ url: String(all[i][1] || ''), at: thumbAt_(all[i][2]) }, nowMs)) return;
    all[i][1] = got[id]; all[i][2] = now;
    if (lo < 0 || i < lo) lo = i;
    if (i > hi) hi = i;
  });
  // 한 줄씩이 아니라 바뀐 구간을 한 번에 씀 (예전에는 60번 나눠 써서 그동안 메모 저장이 기다렸음)
  if (all.length + add.length > THUMB_ROWS_MAX) {
    var keep = all.filter(function (r) { return r[0]; }).concat(add).sort(function (a, b) { return thumbAt_(b[2]) - thumbAt_(a[2]); }).slice(0, THUMB_ROWS_KEEP);
    if (sh.getMaxRows() < keep.length + 1) sh.insertRowsAfter(sh.getMaxRows(), keep.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, keep.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, keep.length, 3).setValues(keep.map(function (r) { return [String(r[0]), r[1], r[2]]; }));
    if (all.length > keep.length) sh.getRange(keep.length + 2, 1, all.length - keep.length, 3).clearContent();
    all = keep;
  } else {
    if (hi >= 0) sh.getRange(lo + 2, 2, hi - lo + 1, 2).setValues(all.slice(lo, hi + 1).map(function (r) { return [r[1], r[2]]; }));
    if (add.length) {
      var r0 = Math.max(last, 1) + 1;
      if (sh.getMaxRows() < r0 + add.length - 1) sh.insertRowsAfter(sh.getMaxRows(), r0 + add.length - 1 - sh.getMaxRows());
      sh.getRange(r0, 1, add.length, 1).setNumberFormat('@');
      sh.getRange(r0, 1, add.length, 3).setValues(add);
      all = all.concat(add);
    }
  }
  SpreadsheetApp.flush();
  // 방금 쓴 것과 같은 내용으로 캐시도 바꿔 둠 → 다음에 묻는 사람이 시트를 다시 읽지 않음
  var store = {};
  all.forEach(function (r) { if (r[0]) store[String(r[0])] = { url: String(r[1] || ''), at: thumbAt_(r[2]) }; });
  cacheTouch_(THUMB_CACHE_KEY, false);
  if (!bigCachePut_(THUMB_CACHE_KEY, store, 1800)) bigCacheDrop_(THUMB_CACHE_KEY);
  [THUMB_WANT_PROP, THUMB_BG_PROP].forEach(function (p) {
    var l = thumbList_(p), left = l.filter(function (x) { return got[x.split('/')[1]] === undefined; });
    if (left.length !== l.length) writeJsonProp_(p, left);
  });
  return n;
}

// ===== 콘텐츠 즐겨찾기 · 메모장 (회사 계정이면 누구나 쓰고, 팀이 함께 봄) =====
// 이 대시보드 시트의 숨긴 탭 세 개에 저장. 콘텐츠 시트(수집 PC가 매일 다시 쓰는 시트)는 건드리지 않음
//  · 콘텐츠즐겨찾기: 영상 한 개가 한 줄 (영상 URL로 찾음. 영상이 콘텐츠 시트에서 빠져도 즐겨찾기는 남음)
//  · 콘텐츠메모: 메모 한 개가 한 줄. 구분 'all' = 콘텐츠 공통, 'p:제품PID(또는 탭 이름)' = 그 제품 상세 화면
var FAV_SHEET = '콘텐츠즐겨찾기';
var FAV_HEAD = ['영상 URL', '제품 PID', '콘텐츠 탭', '나라', '추가한 사람', '추가 시각', '카테고리'];
//  · 피드백완료: 피드백을 마친 영상. 영상 한 개가 한 줄
var DONE_SHEET = '피드백완료';
var DONE_HEAD = ['영상 URL', '제품 PID', '콘텐츠 탭', '나라', '완료한 사람', '완료 시각'];
// 즐겨찾기 카테고리 [{ id, name, parent }]: 팀이 함께 씀. 즐겨찾기 줄에는 id 를 적음 (이름을 바꿔도 그대로 이어짐)
// parent 가 있으면 그 대 카테고리 안의 상세 카테고리 (두 단계까지만). 영상은 대·상세 어느 쪽에든 넣을 수 있음
var FAV_CATS_PROP = 'FAV_CATS';
var FAV_CATS_MAX = 70, FAV_CAT_NAME_MAX = 20;   // 속성 한 칸(9KB)에 들어가는 만큼
var FAV_CATS_DEFAULT = [{ id: 'viral', name: '바이럴' }, { id: 'guide', name: '가이드' }, { id: 'format', name: '새로운 포맷' }];
var NOTE_SHEET = '콘텐츠메모';
var NOTE_HEAD = ['ID', '구분', '내용', '쓴 사람', '쓴 시각', '고친 사람', '고친 시각', '이미지', '공감'];   // 이미지 = '이미지ID:가로:세로' 를 빈칸으로 이은 것. 공감 = '종류:이메일,이메일' 을 빈칸으로 이은 것
//  · 영상메모작성자: 영상 카드 메모를 마지막으로 쓴 사람. 메모 글은 콘텐츠 시트 특이사항에 있고, 여기 글은 그때 쓴 글과 같은지 비교용
//    (시트에서 직접 고친 글에는 이름이 잘못 붙지 않게)
var VNOTE_SHEET = '영상메모작성자';
var VNOTE_HEAD = ['영상 URL', '메모', '쓴 사람', '쓴 시각'];
var FAV_MAX = 3000;
var NOTE_MAX = 1000;       // 메모 줄 수
var NOTE_TEXT_MAX = 2000;  // 메모 한 개 글자 수
var FAV_URL = /^https:\/\/(?:www\.|m\.)?tiktok\.com\/@[^\/?#\s]*\/video\/\d{8,}$/;

function hiddenTab_(name, head) {
  var old = ss_().getSheetByName(name);
  if (old && old.getLastRow() > 0) return old;   // 이미 만든 탭은 머리글·숨김을 다시 확인하지 않음 (저장할 때마다 느려짐)
  var sh = getOrCreateSheet_(name, head);
  if (!sh.isSheetHidden()) { try { sh.hideSheet(); } catch (e) {} }
  return sh;
}
function tabRows_(name, width) {
  var sh = ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, width).getDisplayValues();
}
// 즐겨찾기·메모 목록은 시트를 읽은 때부터 10분 캐시 (시트에서 직접 고친 것도 10분 안에 보임).
// 사이트에서 쓰면 시트에 쓴 직후 캐시에도 같은 내용만 고쳐 넣음. me(보는 사람)는 캐시에 넣지 않음
var NOTES_CACHE_KEY = 'NOTES_V5', NOTES_CACHE_SEC = 600;
function notesOk_(c) { return Boolean(c && c.favs && c.memos && c.vby && c.done && c.cats); }
// 채팅 맨 위에 고정한 공지 한 개: { id: 메모 ID, by, at }. 글은 메모에서 읽으므로 메모를 고치면 공지도 같이 바뀜
var CHAT_NOTICE_PROP = 'CHAT_NOTICE';
// rev = 이 목록이 맞는 시각: 화면은 답이 뒤바뀌어 도착하면 rev 가 더 큰 것을 씀
function contentNotes_(fresh) {
  var rev = Date.now();
  if (!fresh) {
    var c = bigCacheGet_(NOTES_CACHE_KEY);
    if (notesOk_(c)) { c.me = viewerEmail_(); c.rev = rev; return c; }
  }
  var ver = cacheVer_(NOTES_CACHE_KEY);
  var favs = tabRows_(FAV_SHEET, FAV_HEAD.length).filter(function (r) { return r[0]; }).map(function (r) {
    return { url: r[0], pid: r[1], tab: r[2], country: r[3], by: r[4], at: r[5], cat: r[6] || '' };
  });
  var done = tabRows_(DONE_SHEET, DONE_HEAD.length).filter(function (r) { return r[0]; }).map(function (r) {
    return { url: r[0], pid: r[1], tab: r[2], country: r[3], by: r[4], at: r[5] };
  });
  var cats = favCats_();
  var memos = tabRows_(NOTE_SHEET, NOTE_HEAD.length).filter(function (r) { return r[0] && (r[2] || r[7]); }).map(function (r) {
    var m = { id: r[0], scope: r[1], text: r[2], by: r[3], at: r[4], editBy: r[5], editAt: r[6] }, imgs = chatImgs_(r[7]);
    if (imgs.length) m.imgs = imgs;
    var reacts = chatReacts_(r[8]);
    if (reacts.length) m.reacts = reacts;
    return m;
  });
  memos.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });   // 최근에 쓴 것부터
  var vby = {};
  tabRows_(VNOTE_SHEET, VNOTE_HEAD.length).forEach(function (r) { if (r[0] && r[1]) vby[r[0]] = { memo: r[1], by: r[2], at: r[3] }; });
  var notice = readJsonProp_(CHAT_NOTICE_PROP);
  if (!notice || !memos.some(function (m) { return m.id === notice.id; })) notice = null;
  var out = { favs: favs, done: done, cats: cats, memos: memos, vby: vby, notice: notice, readAt: Date.now() };
  cachePutIfSame_(NOTES_CACHE_KEY, out, NOTES_CACHE_SEC, ver);
  return Object.assign({ me: viewerEmail_(), rev: rev }, out);
}
// vrev = 화면이 이미 가진 영상 메모의 rev. 바뀌었을 때만 vmemos 를 같이 보냄 (자주 묻는 채팅 확인이 무거워지지 않게)
function getContentNotes(vrev) {
  requireCompany_();
  var d = contentNotes_();
  try {
    var v = vmemos_();
    d.vrev = v.rev;
    if (v.rev !== vrev) d.vmemos = v.list;
  } catch (e) { log_('경고', '콘텐츠', '영상 메모를 읽지 못했습니다: ' + errMsg_(e)); }   // 즐겨찾기·채팅은 그대로 보이게
  return d;
}
// 즐겨찾기·메모끼리만 차례를 지킴: 문서 잠금을 써서 수집 PC가 콘텐츠를 쓰는 동안(스크립트 잠금)에도 기다리지 않음
// fn 은 시트에 쓰고, 같은 변경을 캐시 목록에 적용할 함수 patch(d) 를 돌려줌 → 탭 네 개를 다시 읽지 않아 저장이 빠름.
// patch 를 돌려주지 않거나 캐시가 없으면(오래됨 포함) 시트를 처음부터 다시 읽음
function withNoteLock_(fn) {
  var lock = LockService.getDocumentLock() || LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 사람이 저장하는 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var patch = fn();
    SpreadsheetApp.flush();
    cacheTouch_(NOTES_CACHE_KEY, false);   // 지금 시트를 읽고 있는 다른 화면이 옛 목록을 캐시에 넣지 못하게
    if (typeof patch === 'function') {
      var c = bigCacheGet_(NOTES_CACHE_KEY), left = c && c.readAt ? NOTES_CACHE_SEC - Math.ceil((Date.now() - c.readAt) / 1000) : 0;
      if (notesOk_(c) && left > 5) {
        patch(c);
        if (c.notice && !c.memos.some(function (m) { return m.id === c.notice.id; })) c.notice = null;
        if (!bigCachePut_(NOTES_CACHE_KEY, c, left)) bigCacheDrop_(NOTES_CACHE_KEY);
        c.me = viewerEmail_(); c.rev = Date.now();
        return c;
      }
    }
    bigCacheDrop_(NOTES_CACHE_KEY);
    return contentNotes_(true);
  } finally { lock.releaseLock(); }
}

// 즐겨찾기 켜기(on=true)·끄기. info: { pid, tab, country, cat(카테고리 id, ''=없음), newCat(새 카테고리 이름), newParent(그 대 카테고리 id) }
// — 영상이 시트에서 빠져도 어느 제품인지 보이게. 이미 즐겨찾기한 영상이면 카테고리만 바꿈
function setContentFav(url, on, info) {
  info = info || {};
  return setVideoMark_(url, on, info, FAV_SHEET, FAV_HEAD, '즐겨찾기', function () {
    if (info.newCat) return addFavCat_(info.newCat, info.newParent);
    var cat = String(info.cat || '');
    return favCats_().some(function (c) { return c.id === cat; }) ? cat : '';   // 그사이 지워진 카테고리면 '카테고리 없음'으로
  }, info.newCat != null || info.cat != null);
}
// 피드백 완료 켜기·끄기
function setFeedbackDone(url, on, info) {
  return setVideoMark_(url, on, info || {}, DONE_SHEET, DONE_HEAD, '피드백 완료', null, false);
}
function favCats_() {
  var c = readJsonProp_(FAV_CATS_PROP);
  return Array.isArray(c) ? c : FAV_CATS_DEFAULT.slice();
}
function catName_(v) {
  var name = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('카테고리 이름을 적어 주세요.');
  if (name.length > FAV_CAT_NAME_MAX) throw new Error('카테고리 이름은 ' + FAV_CAT_NAME_MAX + '자까지입니다.');
  return name;
}
// 상세 카테고리를 넣을 대 카테고리 id 확인 ('' = 대 카테고리로 만듦)
function catParent_(v, cats) {
  var id = String(v || '');
  if (!id) return '';
  var p = cats.filter(function (c) { return c.id === id; })[0];
  if (!p) throw new Error('그 대 카테고리는 이미 지워졌습니다.');
  if (p.parent) throw new Error('상세 카테고리 안에는 카테고리를 더 만들 수 없습니다.');
  return id;
}
// 같은 자리(같은 대 카테고리 안)에 같은 이름이 있으면 새로 만들지 않고 그것을 씀. 카테고리 id 를 돌려줌
function addFavCat_(v, parent) {
  var name = catName_(v), cats = favCats_(), up = catParent_(parent, cats);
  var same = cats.filter(function (c) { return (c.parent || '') === up && c.name.toLowerCase() === name.toLowerCase(); })[0];
  if (same) return same.id;
  if (cats.length >= FAV_CATS_MAX) throw new Error('카테고리는 상세까지 합쳐 ' + FAV_CATS_MAX + '개까지입니다.');
  var id = 'c' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  cats.push(up ? { id: id, name: name, parent: up } : { id: id, name: name });
  writeJsonProp_(FAV_CATS_PROP, cats);
  return id;
}
// 카테고리 만들기(id 없음, parent 를 주면 상세 카테고리) · 이름 바꾸기(id 있음)
function saveFavCategory(c) {
  requireCompany_();
  c = c || {};
  return withNoteLock_(function () {
    if (!c.id) addFavCat_(c.name, c.parent);
    else {
      var name = catName_(c.name), cats = favCats_(), me = cats.filter(function (x) { return x.id === c.id; })[0];
      if (!me) throw new Error('그 카테고리는 이미 지워졌습니다.');
      if (cats.some(function (x) { return x !== me && (x.parent || '') === (me.parent || '') && x.name.toLowerCase() === name.toLowerCase(); })) throw new Error('같은 이름의 카테고리가 있습니다.');
      me.name = name;
      writeJsonProp_(FAV_CATS_PROP, cats);
    }
    return function (d) { d.cats = favCats_(); };
  });
}
// 카테고리 지우기: 즐겨찾기한 영상은 지우지 않음. 상세 카테고리의 영상은 그 대 카테고리로,
// 대 카테고리(안의 상세까지 함께 지움)의 영상은 '카테고리 없음'으로 옮김
function deleteFavCategory(id) {
  requireCompany_();
  id = String(id || '');
  return withNoteLock_(function () {
    var cats = favCats_(), me = cats.filter(function (c) { return c.id === id; })[0], gone = {};
    cats.forEach(function (c) { if (id && (c.id === id || c.parent === id)) gone[c.id] = true; });
    var to = me && me.parent && !gone[me.parent] ? me.parent : '';
    writeJsonProp_(FAV_CATS_PROP, cats.filter(function (c) { return !gone[c.id]; }));
    var sh = ss_().getSheetByName(FAV_SHEET), n = sh ? sh.getLastRow() - 1 : 0;
    if (n > 0 && me) {
      var col = sh.getRange(2, 7, n, 1), v = col.getDisplayValues(), hit = false;
      v.forEach(function (r) { if (gone[r[0]]) { r[0] = to; hit = true; } });
      if (hit) col.setNumberFormat('@').setValues(v);
    }
    return function (d) { d.cats = favCats_(); d.favs.forEach(function (f) { if (gone[f.cat]) f.cat = to; }); };
  });
}
// 영상 한 개에 표시(즐겨찾기 · 피드백 완료)를 켜고 끔. 표시마다 숨긴 탭 하나, 영상 한 개가 한 줄.
// extra() = 7번째 칸 값(카테고리), setExtra = 이미 있는 줄의 그 칸도 바꿀지
function setVideoMark_(url, on, info, sheetName, head, what, extra, setExtra) {
  var me = requireCompany_();
  url = String(url || '').trim().split('?')[0];
  if (!FAV_URL.test(url)) throw new Error('틱톡 영상 주소가 아닙니다.');
  var clip = function (v, n) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim().slice(0, n); };
  return withNoteLock_(function () {
    var sh = hiddenTab_(sheetName, head);
    if (extra && !sh.getRange(1, 7).getValue()) sh.getRange(1, 7).setValue(head[6]);   // 예전 탭에는 카테고리 칸이 없음
    var n = sh.getLastRow() - 1;
    var urls = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
    var at = urls.indexOf(url), key = sheetName === FAV_SHEET ? 'favs' : 'done', cat;
    if (on && at < 0) {
      if (urls.length >= FAV_MAX) throw new Error(what + ' 영상은 ' + FAV_MAX + '개까지입니다. 안 쓰는 것을 빼 주세요.');
      var row = sh.getLastRow() + 1;
      // 「되돌리기」면 처음 표시한 사람·시각을 그대로 (피드백 완료는 완료한 날짜별로 보므로 날짜가 바뀌면 안 됨)
      var was = info.was || {}, wasAt = new Date(was.at || NaN).getTime(), back = wasAt <= Date.now() && sameDomain_(String(was.by || ''));
      var vals = [url, clip(info.pid, 30), clip(info.tab, 120), clip(info.country, 4), back ? clip(was.by, 120) : me, new Date(back ? wasAt : Date.now()).toISOString()];
      if (extra) vals.push(cat = extra());
      sh.getRange(row, 1, 1, head.length).setNumberFormat('@').setValues([vals]);
      var item = { url: vals[0], pid: vals[1], tab: vals[2], country: vals[3], by: vals[4], at: vals[5] };
      if (extra) item.cat = cat || '';
      return function (d) { d[key] = d[key].filter(function (f) { return f.url !== url; }).concat(item); if (extra) d.cats = favCats_(); };
    } else if (on && extra && setExtra) {
      cat = extra();
      sh.getRange(at + 2, 7).setNumberFormat('@').setValue(cat);
      return function (d) { var f = d.favs.filter(function (x) { return x.url === url; })[0]; if (f) f.cat = cat || ''; d.cats = favCats_(); };
    } else if (!on) {
      for (var i = urls.length - 1; i >= 0; i--) if (urls[i] === url) sh.deleteRow(i + 2);
      return function (d) { d[key] = d[key].filter(function (f) { return f.url !== url; }); };
    }
  });
}

// ===== 채팅 이미지 =====
// 화면이 작게 줄인 이미지를 글자(base64)로 바꿔 보내면, 사이트가 만든 별도의 구글 시트에 한 개를 한 줄로 저장 (한 칸에 5만 자까지라 나눠 담음).
// 대시보드 시트가 무거워지지 않게 따로 두고, 한 파일에 CHAT_IMG_PER_BOOK 개가 차면 다음 파일을 만듦. 파일 ID 목록은 속성 CHAT_IMG_BOOKS.
// 이미지 ID = 'i파일번호_무작위'. 파일은 사이트 주인만 열 수 있고, 팀은 사이트를 거쳐서만 봄
var CHAT_IMG_PROP = 'CHAT_IMG_BOOKS';
var CHAT_IMG_PER_BOOK = 150, CHAT_IMG_CHUNK = 45000, CHAT_IMG_MAX = 300000, CHAT_IMG_PER_MSG = 4;
var CHAT_IMG_HEAD = ['이미지 ID', '올린 사람', '올린 시각', '종류', '내용'];
var CHAT_IMG_ID = /^i(\d{1,3})_[0-9a-f]{16}$/;
function chatImgs_(v) {
  return String(v || '').split(/\s+/).map(function (x) { var p = x.split(':'); return { id: p[0], w: Number(p[1]) || 0, h: Number(p[2]) || 0 }; })
    .filter(function (x) { return CHAT_IMG_ID.test(x.id); });
}
function chatImgTab_(bookId) { return SpreadsheetApp.openById(bookId).getSheets()[0]; }
// 이미지를 넣을 파일: 마지막 파일에 자리가 있으면 그것, 없으면 새로 만듦 (둘이 한꺼번에 올려도 하나만 만들게 잠금)
function chatImgBook_() {
  var last = function () {
    var books = readJsonProp_(CHAT_IMG_PROP) || [];
    if (!books.length) return null;
    var sh = chatImgTab_(books[books.length - 1]);
    return sh.getLastRow() - 1 < CHAT_IMG_PER_BOOK ? { no: books.length - 1, sh: sh } : null;
  };
  var got = last();
  if (got) return got;
  var lock = LockService.getDocumentLock() || LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 사람이 저장하는 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    got = last();
    if (got) return got;
    var books = readJsonProp_(CHAT_IMG_PROP) || [];
    var ss = SpreadsheetApp.create('B팀 대시보드 채팅 이미지 ' + (books.length + 1) + ' (지우지 마세요)'), sh = ss.getSheets()[0];
    sh.appendRow(CHAT_IMG_HEAD);
    books.push(ss.getId());
    writeJsonProp_(CHAT_IMG_PROP, books);
    return { no: books.length - 1, sh: sh };
  } finally { lock.releaseLock(); }
}
// 이미지 한 개 저장 → { id }. 채팅 글은 saveContentMemo 가 이 ID로 이어 붙임
function saveChatImage(data) {
  var me = requireCompany_();
  data = String(data || '');
  if (data.length > CHAT_IMG_MAX) throw new Error('이미지가 너무 큽니다.');
  var m = data.match(/^data:(image\/(?:jpeg|webp|png|gif));base64,([A-Za-z0-9+\/]+=*)$/);
  if (!m) throw new Error('보낼 수 없는 이미지 형식입니다.');
  var book = chatImgBook_(), id = 'i' + book.no + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var row = [id, me, new Date().toISOString(), m[1]];
  for (var i = 0; i < m[2].length; i += CHAT_IMG_CHUNK) row.push('d' + m[2].slice(i, i + CHAT_IMG_CHUNK));   // 앞의 d: 시트가 수식·숫자로 바꾸지 못하게
  book.sh.appendRow(row);
  bigCachePut_('CIMG_' + id, data, 3600);
  return { id: id };
}
// 이미지 불러오기 → { imgs: { ID: 'data:...' }, gone: [지워진 ID] }
function getChatImages(ids) {
  requireCompany_();
  var out = { imgs: {}, gone: [] }, byBook = {}, books = readJsonProp_(CHAT_IMG_PROP) || [];
  (Array.isArray(ids) ? ids : []).slice(0, 8).forEach(function (id) {
    id = String(id);
    var m = id.match(CHAT_IMG_ID);
    if (!m || !books[Number(m[1])]) { out.gone.push(id); return; }
    var c = bigCacheGet_('CIMG_' + id);
    if (c) out.imgs[id] = c; else (byBook[m[1]] = byBook[m[1]] || []).push(id);
  });
  Object.keys(byBook).forEach(function (no) {
    var sh = chatImgTab_(books[Number(no)]);
    byBook[no].forEach(function (id) {
      for (var t = 0; t < 2; t++) {   // 읽는 사이에 다른 이미지가 지워져 줄이 밀리면 한 번 더 찾음
        var at = chatImgIds_(sh).indexOf(id);
        if (at < 0) break;
        var r = sh.getRange(at + 2, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
        if (r[0] !== id) continue;
        out.imgs[id] = 'data:' + r[3] + ';base64,' + r.slice(4).map(function (x) { return x.slice(1); }).join('');
        bigCachePut_('CIMG_' + id, out.imgs[id], 3600);
        return;
      }
      out.gone.push(id);
    });
  });
  return out;
}
function chatImgIds_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
}
// 글을 지우면 그 글의 이미지도 지움 (withNoteLock_ 안에서만 부름: 줄 번호가 서로 어긋나지 않게)
function dropChatImages_(ids) {
  var books = readJsonProp_(CHAT_IMG_PROP) || [];
  ids.forEach(function (id) {
    bigCacheDrop_('CIMG_' + id);
    var m = id.match(CHAT_IMG_ID), book = m && books[Number(m[1])];
    if (!book) return;
    try {
      var sh = chatImgTab_(book), at = chatImgIds_(sh).indexOf(id);
      if (at >= 0) sh.deleteRow(at + 2);
    } catch (e) { log_('경고', '채팅', '지운 글의 이미지를 지우지 못했습니다 (' + id + '): ' + errMsg_(e)); }
  });
}

// 메모 쓰기·고치기: m = { id(고칠 때), scope, text, imgs(새 글에 붙일 이미지 [{ id, w, h }]) }. 이미지가 있으면 글은 비어도 됨
function saveContentMemo(m) {
  var me = requireCompany_();
  m = m || {};
  var text = String(m.text == null ? '' : m.text).replace(/\r\n?/g, '\n').trim();
  var imgs = m.id ? [] : chatImgs_((Array.isArray(m.imgs) ? m.imgs : []).slice(0, CHAT_IMG_PER_MSG).map(function (x) { return [x && x.id, Math.round(x && x.w) || 0, Math.round(x && x.h) || 0].join(':'); }).join(' '));
  if (!text && !m.id && !imgs.length) throw new Error('메시지를 적어 주세요.');
  if (text.length > NOTE_TEXT_MAX) throw new Error('메시지는 ' + NOTE_TEXT_MAX + '자까지입니다.');
  var scope = String(m.scope || 'all').replace(/[\t\r\n]+/g, ' ').slice(0, 150);
  if (scope !== 'all' && !/^p:\S/.test(scope)) throw new Error('메모 구분이 잘못되었습니다.');
  var id = String(m.id || '');
  return withNoteLock_(function () {
    var sh = hiddenTab_(NOTE_SHEET, NOTE_HEAD);
    var n = sh.getLastRow() - 1;
    var now = new Date().toISOString();
    if (id) {
      var ids = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
      var at = ids.indexOf(id);
      if (at < 0) throw new Error('그 메시지는 이미 지워졌습니다. 새로 고침해 주세요.');
      if (!text && !chatImgs_(sh.getRange(at + 2, 8).getValue()).length) throw new Error('메시지를 적어 주세요.');
      sh.getRange(at + 2, 3).setNumberFormat('@').setValue(text);
      sh.getRange(at + 2, 6, 1, 2).setNumberFormat('@').setValues([[me, now]]);
      return function (d) { var m0 = d.memos.filter(function (x) { return x.id === id; })[0]; if (m0) { m0.text = text; m0.editBy = me; m0.editAt = now; } };
    } else {
      if (n >= NOTE_MAX) throw new Error('채팅 메시지가 ' + NOTE_MAX + '개를 넘었습니다. 안 쓰는 메시지를 지워 주세요.');
      var row = n + 2, nid = Utilities.getUuid().slice(0, 12);
      sh.getRange(row, 1, 1, NOTE_HEAD.length).setNumberFormat('@').setValues([[nid, scope, text, me, now, '', '', imgs.map(function (x) { return x.id + ':' + x.w + ':' + x.h; }).join(' '), '']]);
      if (imgs.length && !sh.getRange(1, 8).getValue()) sh.getRange(1, 8).setValue(NOTE_HEAD[7]);   // 예전 탭에는 이미지 칸이 없음
      return function (d) {
        var m1 = { id: nid, scope: scope, text: text, by: me, at: now, editBy: '', editAt: '' };
        if (imgs.length) m1.imgs = imgs;
        d.memos.unshift(m1);
      };
    }
  });
}

// 영상 카드 밑 메모 = 콘텐츠 시트의 그 영상 줄 '특이사항' 칸 (시트에서도 같은 글이 보임).
// 수집 PC가 매일 다시 쓸 때도 특이사항은 링크로 찾아 유지됨 (contentWrite_). 같은 스크립트 잠금 안에서 써서 겹치지 않음.
// m = { sheet: 먼저 찾아볼 콘텐츠 시트 ID, gid: 먼저 찾아볼 탭, url, text }. 빈 글이면 지움.
// 같은 영상이 여러 탭·시트에 있으면 (제품 탭이 시트 여러 개에서 합쳐진 경우 포함) 모두 같은 글로
var VIDEO_MEMO_MAX = 300;
function saveVideoMemo(m) {
  var me = requireCompany_();
  m = m || {};
  var sid = String(m.sheet || ''), url = String(m.url || '').trim().split('?')[0];
  var ids = contentSheetIds_().slice();
  if (!ids.length) throw new Error('연동된 콘텐츠 시트가 없습니다.');
  ids.sort(function (a, b) { return (b === sid) - (a === sid); });   // 알려준 시트 먼저
  if (!/^https?:\/\//.test(url)) throw new Error('영상 주소가 없습니다.');
  var text = String(m.text == null ? '' : m.text).replace(/[\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (text.length > VIDEO_MEMO_MAX) throw new Error('메모는 ' + VIDEO_MEMO_MAX + '자까지입니다.');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('수집 PC가 콘텐츠 시트를 쓰는 중입니다. 잠시 후 다시 저장해 주세요.');
  var n = 0, noCol = [];
  // 빠르게: 캐시된 콘텐츠 데이터로 이 영상이 있는 시트·탭만 열어 씀. 거기서 못 찾으면(캐시가 오래됨) 예전처럼 모든 탭을 찾아봄
  var cached = bigCacheGet_(CONTENT_CACHE_KEY), hint = null;
  if (cached && cached.tabs) {
    hint = {};
    cached.tabs.forEach(function (t) {
      if (!t.videos.some(function (v) { return String(v.url).split('?')[0] === url; })) return;
      var g = hint[t.sheetId] = hint[t.sheetId] || {};
      (t.gids || [t.gid]).forEach(function (x) { g[x] = true; });
    });
    if (!Object.keys(hint).length) hint = null;
  }
  try {
    var gid = Number(m.gid);
    var scan = function (only) {
    ids.forEach(function (id) {
    if (only && !only[id]) return;
    var ss;
    try { ss = SpreadsheetApp.openById(id); } catch (e) { return; }   // 열 수 없는 시트는 건너뜀
    var sheets = ss.getSheets().filter(function (sh) { return only ? only[id][sh.getSheetId()] : !sh.isSheetHidden(); });   // 화면에 보이는 탭과 같게
    sheets.sort(function (a, b) { return (b.getSheetId() === gid) - (a.getSheetId() === gid); });   // 알려준 탭 먼저
    sheets.forEach(function (sh) {
      var lr = sh.getLastRow(), lc = Math.min(sh.getLastColumn(), 26);
      if (lr < 2 || lc < 1) return;
      var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h).replace(/\s/g, '').toLowerCase(); });
      var stop = head.indexOf('');
      if (stop > 0) head = head.slice(0, stop);
      if (head[0] === '기간') return;   // 기간별 요약 탭
      var col = function (re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
      var cu = col(/url|링크/), cm = col(/특이|메모|note/);
      if (cu < 0) return;
      var urls = sh.getRange(2, cu + 1, lr - 1, 1).getDisplayValues();
      var hit = [];
      urls.forEach(function (r, i) { if (String(r[0]).trim().split('?')[0] === url) hit.push(i + 2); });
      if (!hit.length) return;
      if (cm < 0) { noCol.push(sh.getName()); return; }
      hit.forEach(function (row) { sh.getRange(row, cm + 1).setNumberFormat('@').setValue(text); n++; });
    });
    });
    };
    // 콘텐츠 시트에 없는 최근 영상(당일·7일)은 「최근영상」 탭에 씀. 거기서 찾았고 콘텐츠 시트에는 없는 줄 알면 시트를 뒤지지 않음
    var inRecent = setRecentMemo_(url, text);
    if (hint || !inRecent || !cached) scan(hint);
    if (!n && hint && !inRecent) { noCol = []; scan(null); }
    n += inRecent;
    SpreadsheetApp.flush();
    // 캐시는 지우지 않고 이 영상의 메모만 고쳐 둠 (지우면 다음 화면이 시트를 처음부터 다시 읽어 느려짐)
    if (n) {
      cacheTouch_(CONTENT_CACHE_KEY, false);
      cached = bigCacheGet_(CONTENT_CACHE_KEY);
      var inOld = false;   // 90일 지난 영상은 「최근영상」 캐시에도 들어 있음
      if (cached && cached.tabs) {
        var cut = oldCut_(cached.tabs);
        cached.tabs.forEach(function (t) { t.videos.forEach(function (v) { if (String(v.url).split('?')[0] === url) { v.memo = text; if (isOldVideo_(v, cut)) inOld = true; } }); });
        delete cached.cached;
        bigCachePut_(CONTENT_CACHE_KEY, cached, CONTENT_CACHE_SEC);
      } else bigCacheDrop_(CONTENT_CACHE_KEY);
      // 최근 영상 목록에 없는 영상이면 그 캐시는 그대로 맞음 (지우면 다음 화면이 다시 읽느라 느려짐)
      var rc = inRecent || inOld ? bigCacheGet_(RECENT_CACHE_KEY) : null;
      if (!inRecent && !inOld) { /* 그대로 */ }
      else if (rc && rc.tabs) {
        var short = url.replace('https://www.tiktok.com/@', '').replace('/video/', '/');
        [rc.tabs, rc.old || {}].forEach(function (g) { Object.keys(g).forEach(function (k) { g[k].forEach(function (x) { if (x[0] === short) x[5] = text; }); }); });
        bigCachePut_(RECENT_CACHE_KEY, rc, CONTENT_CACHE_SEC);
      } else bigCacheDrop_(RECENT_CACHE_KEY);
    }
  } finally {
    lock.releaseLock();
  }
  if (!n) throw new Error(noCol.length ? '「' + noCol.join('」, 「') + '」 탭에 특이사항 열이 없습니다.' : '콘텐츠 시트에서 이 영상을 찾지 못했습니다. 새로 고침해 주세요.');
  var who = { by: me, at: new Date().toISOString() };
  // 이름을 못 남겨도 메모 저장은 된 것이므로 실패로 돌려주지 않음
  try { who = setVideoMemoBy_(url, text, who); } catch (e) { log_('경고', '콘텐츠', '영상 메모 작성자를 남기지 못했습니다: ' + errMsg_(e)); }
  log_('정보', '콘텐츠', me + ' — 영상 메모 ' + (text ? '저장' : '지움') + ' (' + n + '줄): ' + url);
  return { url: url, memo: text, rows: n, by: who.by, at: who.at };
}
// 영상 메모를 쓴 사람 기록. 글이 그대로면 원래 쓴 사람을 지키고, 메모를 지우면 기록도 지움
function setVideoMemoBy_(url, text, who) {
  withNoteLock_(function () {
    if (!text && !ss_().getSheetByName(VNOTE_SHEET)) return function () {};
    var sh = hiddenTab_(VNOTE_SHEET, VNOTE_HEAD);
    var rows = tabRows_(VNOTE_SHEET, VNOTE_HEAD.length), at = -1;
    for (var i = rows.length - 1; i >= 0; i--) {
      if (rows[i][0] !== url) continue;
      if (!text) sh.deleteRow(i + 2); else at = i;
    }
    if (!text) return function (d) { delete d.vby[url]; };
    if (at >= 0 && rows[at][1] === text && rows[at][2]) { who = { by: rows[at][2], at: rows[at][3] }; return function () {}; }
    sh.getRange(at >= 0 ? at + 2 : sh.getLastRow() + 1, 1, 1, VNOTE_HEAD.length).setNumberFormat('@').setValues([[url, text, who.by, who.at]]);
    return function (d) { d.vby[url] = { memo: text, by: who.by, at: who.at }; };
  });
  return who;
}

// ===== 영상 메모 (영상마다 여러 개 쌓임) =====
// 이 대시보드 시트의 숨긴 탭 「영상메모」에 한 개가 한 줄. 콘텐츠 시트를 열지 않고 수집 PC의 잠금도 기다리지 않아 저장이 빠름.
// 콘텐츠 시트의 '특이사항' 글은 화면에서 맨 아래 메모로 같이 보이고, 그 글을 고치면 예전처럼 시트에 저장(saveVideoMemo)
var VMEMO_SHEET = '영상메모';
var VMEMO_HEAD = ['ID', '영상 URL', '제품 PID', '내용', '쓴 사람', '쓴 시각', '고친 사람', '고친 시각'];
var VMEMO_MAX = 5000, VMEMO_TEXT_MAX = 500, VMEMO_CACHE_KEY = 'VMEMO_V1', VMEMO_CACHE_SEC = 600;
// rev = 목록이 바뀌었는지 보는 짧은 글자. 화면이 가진 것과 같으면 목록을 다시 보내지 않음
function vmemoRev_(list) {
  var at = '', len = 0;
  list.forEach(function (m) { var t = m.editAt || m.at; if (t > at) at = t; len += m.text.length; });
  return list.length + '.' + at + '.' + len;
}
function vmemos_(fresh) {
  var c = fresh ? null : bigCacheGet_(VMEMO_CACHE_KEY);
  if (c && c.list) return c;
  var ver = cacheVer_(VMEMO_CACHE_KEY);
  var list = tabRows_(VMEMO_SHEET, VMEMO_HEAD.length).filter(function (r) { return r[0] && r[1] && r[3]; }).map(function (r) {
    return { id: r[0], url: r[1], pid: r[2], text: r[3], by: r[4], at: r[5], editBy: r[6], editAt: r[7] };
  });
  var out = { list: list, rev: vmemoRev_(list), readAt: Date.now() };
  cachePutIfSame_(VMEMO_CACHE_KEY, out, VMEMO_CACHE_SEC, ver);
  return out;
}
// fn(sh) 이 시트에 쓰고, 같은 변경을 목록에 적용할 함수를 돌려줌(바꿀 것이 없으면 null). 즐겨찾기·채팅과 같은 문서 잠금
// 답: { url, list: 그 영상의 메모 모두, rev, was: 바꾸기 전 rev } → 화면은 그 영상만 바꿈
function withVmemo_(url, fn) {
  var lock = LockService.getDocumentLock() || LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 사람이 저장하는 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var c = vmemos_(), was = c.rev, patch = fn(hiddenTab_(VMEMO_SHEET, VMEMO_HEAD), c.list);
    if (patch) {
      SpreadsheetApp.flush();
      cacheTouch_(VMEMO_CACHE_KEY, false);
      patch(c.list);
      c.rev = vmemoRev_(c.list);
      var left = VMEMO_CACHE_SEC - Math.ceil((Date.now() - c.readAt) / 1000);   // 시트에서 직접 고친 것도 10분 안에는 보이게
      if (left < 5 || !bigCachePut_(VMEMO_CACHE_KEY, c, left)) bigCacheDrop_(VMEMO_CACHE_KEY);
    }
    return { url: url, list: c.list.filter(function (m) { return m.url === url; }), rev: c.rev, was: was };
  } finally { lock.releaseLock(); }
}
function vmemoRow_(sh, id) {
  var n = sh.getLastRow() - 1;
  var ids = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
  return ids.indexOf(id) + 2;   // 없으면 1
}
// m = { id: 화면이 정한 새 메모 ID 또는 고칠 메모 ID, url, pid, text, edit: 고치기면 true }. 같은 새 메모가 두 번 와도 한 줄만
function saveVideoNote(m) {
  var me = requireCompany_();
  m = m || {};
  var id = String(m.id || ''), url = String(m.url || '').trim().split('?')[0];
  var text = String(m.text == null ? '' : m.text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (!/^v[\w-]{8,40}$/.test(id)) throw new Error('메모 번호가 잘못되었습니다. 새로 고침해 주세요.');
  if (!FAV_URL.test(url)) throw new Error('틱톡 영상 주소가 아닙니다.');
  if (!text) throw new Error('메모 내용을 적어 주세요.');
  if (text.length > VMEMO_TEXT_MAX) throw new Error('메모는 ' + VMEMO_TEXT_MAX + '자까지입니다.');
  var now = new Date().toISOString();
  return withVmemo_(url, function (sh, list) {
    if (m.edit) {
      var row = vmemoRow_(sh, id);
      if (row < 2) throw new Error('그 메모는 이미 지워졌습니다.');
      sh.getRange(row, 4).setNumberFormat('@').setValue(text);
      sh.getRange(row, 7, 1, 2).setNumberFormat('@').setValues([[me, now]]);
      return function (l) { l.forEach(function (x) { if (x.id === id) { x.text = text; x.editBy = me; x.editAt = now; } }); };
    }
    if (list.some(function (x) { return x.id === id; })) return null;
    var n = sh.getLastRow() - 1;
    if (n >= VMEMO_MAX) throw new Error('영상 메모가 ' + VMEMO_MAX + '개를 넘었습니다. 안 쓰는 메모를 지워 주세요.');
    var pid = String(m.pid || '').replace(/\D/g, '').slice(0, 30);
    sh.getRange(n + 2, 1, 1, VMEMO_HEAD.length).setNumberFormat('@').setValues([[id, url, pid, text, me, now, '', '']]);
    return function (l) { l.push({ id: id, url: url, pid: pid, text: text, by: me, at: now, editBy: '', editAt: '' }); };
  });
}
function deleteVideoNote(id, url) {
  requireCompany_();
  id = String(id || '');
  return withVmemo_(String(url || '').trim().split('?')[0], function (sh) {
    var row = vmemoRow_(sh, id);
    if (id && row >= 2) sh.deleteRow(row);
    return function (l) { for (var i = l.length - 1; i >= 0; i--) if (l[i].id === id) l.splice(i, 1); };
  });
}

function deleteContentMemo(id) {
  requireCompany_();
  id = String(id || '');
  if (!id) throw new Error('지울 메시지를 찾지 못했습니다.');
  return withNoteLock_(function () {
    var sh = ss_().getSheetByName(NOTE_SHEET), rows = tabRows_(NOTE_SHEET, NOTE_HEAD.length), gone = [], left = {};
    for (var i = rows.length - 1; i >= 0; i--) {
      var pics = chatImgs_(rows[i][7]);
      if (rows[i][0] === id) { sh.deleteRow(i + 2); gone = gone.concat(pics); } else pics.forEach(function (x) { left[x.id] = true; });
    }
    dropChatImages_(gone.map(function (x) { return x.id; }).filter(function (x) { return !left[x]; }));
    var cur = readJsonProp_(CHAT_NOTICE_PROP);
    if (cur && cur.id === id) PropertiesService.getScriptProperties().deleteProperty(CHAT_NOTICE_PROP);
    return function (d) { d.memos = d.memos.filter(function (m) { return m.id !== id; }); };
  });
}

// ===== 채팅 공감 =====
// 메시지 한 개에 한 사람이 공감 한 개 (카카오톡처럼 다른 것을 누르면 바뀜). 종류 이름은 화면의 REACTS 와 같아야 함
var CHAT_REACTS = ['check', 'heart', 'like', 'laugh', 'wow', 'sad'];
// '공감' 칸 글 → [{ k: 종류, by: [이메일] }] (종류는 늘 CHAT_REACTS 차례, 모르는 종류는 뺌)
function chatReacts_(v) {
  var m = {};
  String(v || '').split(/\s+/).forEach(function (x) {
    var i = x.indexOf(':');
    if (i > 0) m[x.slice(0, i)] = x.slice(i + 1).split(',').filter(String);
  });
  return CHAT_REACTS.filter(function (k) { return m[k] && m[k].length; }).map(function (k) { return { k: k, by: m[k] }; });
}
// 공감 달기(kind)·빼기(kind = ''). 글을 고친 것으로 치지 않음
function setChatReaction(id, kind) {
  var me = requireCompany_();
  id = String(id || ''); kind = String(kind || '');
  if (!id) throw new Error('공감할 메시지를 찾지 못했습니다.');
  if (kind && CHAT_REACTS.indexOf(kind) < 0) throw new Error('쓸 수 없는 공감입니다.');
  return withNoteLock_(function () {
    var sh = hiddenTab_(NOTE_SHEET, NOTE_HEAD);
    var at = tabRows_(NOTE_SHEET, 1).map(function (r) { return r[0]; }).indexOf(id);
    if (at < 0) throw new Error('그 메시지는 이미 지워졌습니다.');
    var cell = sh.getRange(at + 2, 9), m = {};
    chatReacts_(cell.getValue()).forEach(function (r) { m[r.k] = r.by.filter(function (b) { return b !== me; }); });
    if (kind) m[kind] = (m[kind] || []).concat(me);
    var text = CHAT_REACTS.filter(function (k) { return m[k] && m[k].length; }).map(function (k) { return k + ':' + m[k].join(','); }).join(' ');
    if (!sh.getRange(1, 9).getValue()) sh.getRange(1, 9).setValue(NOTE_HEAD[8]);   // 예전 탭에는 공감 칸이 없음
    cell.setNumberFormat('@').setValue(text);
    return function (d) {
      var x = d.memos.filter(function (y) { return y.id === id; })[0], list = chatReacts_(text);
      if (x) { if (list.length) x.reacts = list; else delete x.reacts; }
    };
  });
}

// 채팅 공지: on=true 면 그 메모를 맨 위에 고정(전에 있던 공지는 바뀜), false 면 공지만 내림(메모는 남음).
// 내릴 때 그사이 다른 사람이 새 공지를 올렸으면 새 공지는 그대로 둠
function setChatNotice(id, on) {
  var me = requireCompany_();
  id = String(id || '');
  if (!id) throw new Error('공지할 메시지를 찾지 못했습니다.');
  return withNoteLock_(function () {
    if (on) {
      if (!tabRows_(NOTE_SHEET, 1).some(function (r) { return r[0] === id; })) throw new Error('그 메시지는 이미 지워졌습니다.');
      var pin = { id: id, by: me, at: new Date().toISOString() };
      writeJsonProp_(CHAT_NOTICE_PROP, pin);
      return function (d) { d.notice = pin; };
    }
    var cur = readJsonProp_(CHAT_NOTICE_PROP);
    if (cur && cur.id === id) { PropertiesService.getScriptProperties().deleteProperty(CHAT_NOTICE_PROP); cur = null; }
    return function (d) { d.notice = cur || null; };
  });
}

// ===== 초대장 연동 (제품별) =======================================
// 제품마다 두 곳을 읽음
//  · 주간 트래킹 탭의 그 제품 블록 (예: '[US] 다크서클 커버 아이크림(미국)'): 주별 누적 총 초대수·수락수, 신규 초대·신규 수락
//    → 사이트 제품 카드·제품 페이지의 총 초대 수 / 수락 수 / 신규초대 / 신규수락
//  · 제품 초대장 탭 (크리에이터 한 명이 한 줄): 캠페인별로 묶어 제품 페이지 '초대장 추이' 표
// 시트가 바뀔 수 있어 관리자 페이지 '데이터 연동'에서 바꿈 (스크립트 속성 INVITE_LINKS)
var INVITE_DEFAULT = [{
  pid: '1729718097057910811', // US · 다크서클 커버 아이크림
  weekly: { id: '1pu6_47KJnSa33f6AAsin0UBLLzAfubddEaJMt6ee3bQ', gid: 1875530520, match: '[US] 다크서클 커버 아이크림' },
  invites: { id: '1vTmA7xxBHuHE1mNbzvb08u6Sn-oa_ONZllrF9k8uIkA', gid: 285365057 }
}];
var INVITE_CACHE_SEC = 600;

// 예전 방식(관리자가 주간 트래킹 탭·블록 글자·초대장 탭을 직접 넣은 것). 새 제품은 아래처럼 자동으로 이어짐
function manualInviteLinks_() {
  var list = readJsonProp_('INVITE_LINKS');
  return Array.isArray(list) ? list : INVITE_DEFAULT;
}

// 제품별 초대 연동 [{ pid, weekly, invites }] — 자동:
//  · invites = 제품을 추가할 때 넣은 제품 시트의 초대장 탭 (제품목록 연동 시트 칸)
//  · weekly  = 운영현황 「제품주간트래킹」에서 그 제품 슬롯 블록 (OPS_SLOTS)
// 둘 중 없는 것은 예전 수동 연동 값을 씀. weekly 가 없으면 사이트 숫자는 초대장 탭에서 바로 셈
function inviteLinks_() {
  var manual = {};
  manualInviteLinks_().forEach(function (l) { if (l && l.pid) manual[l.pid] = l; });
  var slots = readJsonProp_('OPS_SLOTS') || {}, ref = opsRef_(), out = [];
  allProducts_().forEach(function (p) {
    if (p.status === STATUS.REMOVED) return;
    var m = manual[p.pid], s = slots[p.pid];
    var inv = p.sheet && p.sheet.id && p.sheet.gid != null ? { id: p.sheet.id, gid: Number(p.sheet.gid) } : m ? m.invites : null;
    var weekly = s && s.slot ? { id: ref.id, gid: ref.gid, slot: s.slot, match: '' } : m ? m.weekly : null;
    if (!inv && !weekly) return;
    out.push({ pid: p.pid, weekly: weekly, invites: inv || null });
  });
  return out;
}

// 초대장 탭 한 줄 = 크리에이터 한 명 → [{ day(요청일), accepted, accDay(수락일, 없으면 요청일), post(콘텐츠 게시일) }]
var isAccepted_ = function (a) { return a === true || /^(y|yes|o|v|✓|✔|수락|true)$/i.test(String(a == null ? '' : a).trim()); };
function readInviteRows_(ref) {
  var t = openTab_(ref, '초대장');
  var tz = t.ss.getSpreadsheetTimeZone();
  var last = t.sh.getLastRow();
  if (last < 2) return [];
  var got = readCols_(t.sh, last, { date: /요청일|전송|발송|보낸/, acc: /수락여부|^수락$/, accDay: /수락일/, post: /게시일/ }), c = got.c, vals = got.rows;
  if (c.date < 0) throw new Error('초대장 탭 1행에 \'요청일\' 머리글이 없습니다.');
  var out = [];
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r], day = dayCell_(row[c.date], tz);
    if (!day) continue;
    var acc = c.acc >= 0 && isAccepted_(row[c.acc]);
    out.push({ day: day, accepted: acc, accDay: acc ? (c.accDay >= 0 && dayCell_(row[c.accDay], tz)) || day : '',
               post: c.post >= 0 ? dayCell_(row[c.post], tz) : '' });
  }
  return out;
}

var addDay_ = function (d, n) { return new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); };
// 운영현황 줄 날짜(월요일)는 그 8일 전 일요일 ~ 2일 전 토요일 7일치를 셈. 예: 12/14 줄 = 12/6(일) ~ 12/12(토)
var OPS_LAG_DAYS = 8;
function opsRowOf_(day) {   // 그 날짜가 들어가는 줄 날짜
  var t = Date.parse(day + 'T00:00:00Z');
  return new Date(t + (OPS_LAG_DAYS - new Date(t).getUTCDay()) * 86400000).toISOString().slice(0, 10);
}
function opsRange_(row) { return { from: addDay_(row, -OPS_LAG_DAYS), to: addDay_(row, -2) }; }
// 주(월요일 시작)별 초대 집계: { 주시작일: { total(누적), accepted(누적), newInv, newAcc, posts } } — 첫 초대 주 ~ 이번 주
function inviteWeeks_(rows, today) {
  var out = {};
  if (!rows.length) return out;
  var first = rows.reduce(function (m, x) { return x.day < m ? x.day : m; }, rows[0].day);
  // 줄 날짜 w = 운영현황 줄(월요일). 그 줄의 7일(w-8 ~ w-2) 끝까지 누적, 7일 안은 신규
  var end = opsRowOf_(today);
  for (var w = opsRowOf_(first), k = 0; w <= end && k < 300; w = addDay_(w, 7), k++) {
    var r = opsRange_(w), ws = r.from, we = r.to, o = { total: 0, accepted: 0, newInv: 0, newAcc: 0, posts: 0 };
    rows.forEach(function (x) {
      if (x.day <= we) { o.total++; if (x.day >= ws) o.newInv++; }
      if (x.accepted && x.accDay <= we) { o.accepted++; if (x.accDay >= ws) o.newAcc++; }
      if (x.post && x.post >= ws && x.post <= we) o.posts++;
    });
    out[w] = o;
  }
  return out;
}

// 시트 주소에서 ID 와 gid(#gid=… 또는 ?gid=…)
function sheetRefFrom_(input) {
  var s = String(input || '').trim();
  var id = sheetIdFrom_(s);
  var g = s.match(/[#?&]gid=(\d+)/);
  return { id: id, gid: g ? Number(g[1]) : null };
}

// { ss, sh } — gid 가 맞는 탭 (없으면 친절한 오류)
function openTab_(ref, what) {
  var ss;
  try { ss = SpreadsheetApp.openById(ref.id); } catch (e) { throw new Error(what + ' 시트를 열 수 없습니다. ' + NO_ACCESS_()); }
  var sh = ss.getSheets().filter(function (x) { return ref.gid != null && x.getSheetId() === Number(ref.gid); })[0];
  if (!sh) throw new Error(what + ' 탭을 찾지 못했습니다 (gid ' + ref.gid + '). 탭 주소(…#gid=숫자)를 다시 넣어 주세요.');
  return { ss: ss, sh: sh };
}

// 큰 탭에서 머리글로 찾은 열만 읽음. wants = { 이름: 머리글 정규식 } → { c: { 이름: rows 안의 열 번호 또는 -1 }, rows: 머리글 빼고 }
function readCols_(sh, last, wants) {
  var head = sh.getRange(1, 1, 1, Math.min(Math.max(sh.getLastColumn(), 1), 30)).getValues()[0].map(normText_);
  var c = {}, lo = -1, hi = -1;
  Object.keys(wants).forEach(function (k) {
    c[k] = -1;
    for (var i = 0; i < head.length; i++) if (wants[k].test(head[i])) { c[k] = i; break; }
    if (c[k] >= 0) { if (lo < 0 || c[k] < lo) lo = c[k]; if (c[k] > hi) hi = c[k]; }
  });
  var rows = lo < 0 || last < 2 ? [] : sh.getRange(2, lo + 1, last - 1, hi - lo + 1).getValues();
  Object.keys(c).forEach(function (k) { if (c[k] >= 0) c[k] -= lo; });
  return { c: c, rows: rows };
}
var normText_ = function (v) { return String(v == null ? '' : v).replace(/\s/g, '').toLowerCase(); };
function numCell_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var t = String(v == null ? '' : v).replace(/[^0-9.\-]/g, '');
  return t && t !== '-' && t !== '.' ? Number(t) : null;
}
// 같은 날짜는 한 번만 바꿈: 초대장 탭은 만 줄이 넘는데 날짜는 몇십 가지뿐이라, 줄마다 formatDate 를 부르면 그것만 몇 초 걸림
var _dayText = {};
function dayCell_(v, tz) {
  if (v instanceof Date) { var k = tz + '|' + v.getTime(); return _dayText[k] || (_dayText[k] = Utilities.formatDate(v, tz, 'yyyy-MM-dd')); }
  var m = String(v || '').trim().match(/^(\d{4})[-.\/]\s*(\d{1,2})[-.\/]\s*(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}

// 주간 트래킹 블록: 제목 줄(match 글자 포함) → 그 아래 머리글 줄('총 초대수') → 날짜가 있는 줄들 (다음 블록 머리글에서 멈춤)
// 한 번 실행하는 동안 같은 주간 트래킹 탭은 한 번만 읽음 (제품마다 같은 운영현황 탭)
var _weeklyTabs = {};
function weeklyTab_(w) {
  var key = w.id + '#' + w.gid;
  if (_weeklyTabs[key]) return _weeklyTabs[key];
  var t = openTab_(w, '주간 트래킹');
  var last = t.sh.getLastRow();
  if (last < 2) throw new Error('주간 트래킹 탭이 비어 있습니다.');
  return (_weeklyTabs[key] = { t: t, tz: t.ss.getSpreadsheetTimeZone(), last: last,
    vals: t.sh.getRange(1, 1, last, Math.min(Math.max(t.sh.getLastColumn(), 1), 20)).getValues(), blocks: null });
}
function readWeekly_(w) {
  var wt = weeklyTab_(w);
  var t = wt.t, tz = wt.tz, vals = wt.vals;
  var r0 = -1;
  if (w.slot) {
    // 자동 연동: 운영현황 담당배정 슬롯 번호로 블록을 찾음
    wt.blocks = wt.blocks || opsBlocks_(t.sh).blocks;
    var blk = wt.blocks.filter(function (b) { return b.slot === Number(w.slot); })[0];
    if (!blk) throw new Error('운영현황 「' + t.sh.getName() + '」에서 이 제품 블록을 찾지 못했습니다. 관리자 → 지금 맞추기를 눌러 주세요.');
    r0 = blk.title - 1;
  } else {
    var key = normText_(w.match);
    if (!key) throw new Error('블록 제목에 들어간 글자를 넣어 주세요 (예: [US] 다크서클 커버 아이크림).');
    for (var i = 0; i < vals.length && r0 < 0; i++) {
      for (var c = 0; c < Math.min(4, vals[i].length); c++) if (normText_(vals[i][c]).indexOf(key) >= 0) { r0 = i; break; }
    }
    if (r0 < 0) throw new Error('주간 트래킹 탭에서 「' + w.match + '」 블록을 찾지 못했습니다. 블록 제목 글자를 확인해 주세요.');
  }
  var hasHead = function (row) { return row.some(function (x) { return normText_(x).indexOf('총초대') >= 0; }); };
  var h = -1;
  for (var j = r0; j < Math.min(r0 + 8, vals.length); j++) if (hasHead(vals[j])) { h = j; break; }
  if (h < 0) throw new Error('「' + (w.match || String(vals[r0][0]).trim()) + '」 블록 아래에서 \'총 초대수\' 머리글을 찾지 못했습니다.');
  var head = vals[h].map(normText_);
  var col = function (re) { for (var k = 0; k < head.length; k++) if (re.test(head[k])) return k; return -1; };
  var c = { total: col(/총초대/), acc: col(/^수락수/), newInv: col(/신규초대/), newAcc: col(/신규수락/) };
  if (c.total < 0 || c.acc < 0) throw new Error('「' + (w.match || String(vals[r0][0]).trim()) + '」 블록에 \'총 초대수\'·\'수락수\' 열이 없습니다.');
  var weeks = [];
  for (var r = h + 1; r < vals.length; r++) {
    var row = vals[r];
    if (hasHead(row) || /^\[/.test(String(row[0] || '').trim())) break; // 다음 블록
    var day = dayCell_(row[0], tz);
    var total = numCell_(row[c.total]), acc = numCell_(row[c.acc]);
    if (!day || total == null) continue;
    weeks.push({ week: day, total: total, accepted: acc == null ? 0 : acc,
                 newInv: c.newInv >= 0 ? numCell_(row[c.newInv]) : null, newAcc: c.newAcc >= 0 ? numCell_(row[c.newAcc]) : null });
  }
  weeks.sort(function (a, b) { return a.week < b.week ? -1 : a.week > b.week ? 1 : 0; });
  return { weeks: weeks, sheetName: t.ss.getName(), tabName: t.sh.getName(), title: String(vals[r0][0] || w.match || '').trim() };
}

// 초대장 탭: 1행 머리글. 캠페인 명으로 묶어 전송 날짜(요청일)·마감일·초대 인원·수락 수
function readCampaigns_(ref) {
  var t = openTab_(ref, '초대장');
  var tz = t.ss.getSpreadsheetTimeZone();
  var last = t.sh.getLastRow();
  var out = { campaigns: [], sheetName: t.ss.getName(), tabName: t.sh.getName() };
  if (last < 2) return out;
  var got = readCols_(t.sh, last, { date: /요청일|전송|발송|보낸/, end: /마감/, camp: /캠페인/, acc: /수락여부|^수락$/, owner: /담당/ }), c = got.c, vals = got.rows;
  if (c.camp < 0 && c.date < 0) throw new Error('초대장 탭 1행에 \'캠페인 명\' 또는 \'요청일\' 머리글이 없습니다.');
  var groups = {}, order = [];
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r];
    var day = c.date >= 0 ? dayCell_(row[c.date], tz) : '';
    var name = c.camp >= 0 ? String(row[c.camp] || '').trim() : '';
    if (!name && !day) continue;
    var key = name || day;
    var g = groups[key];
    if (!g) { g = groups[key] = { key: key, campaign: name, date: day, end: '', total: 0, accepted: 0, owner: '' }; order.push(key); }
    g.total++;
    var a = c.acc >= 0 ? row[c.acc] : '';
    if (a === true || /^(y|yes|o|v|✓|✔|수락|true)$/i.test(String(a || '').trim())) g.accepted++;
    if (day && (!g.date || day < g.date)) g.date = day;
    var end = c.end >= 0 ? dayCell_(row[c.end], tz) : '';
    if (end && end > g.end) g.end = end;
    if (!g.owner && c.owner >= 0) g.owner = String(row[c.owner] || '').trim();
  }
  out.campaigns = order.map(function (k) { return groups[k]; }).slice(0, 1000);
  return out;
}

// 캠페인 이름 끝의 묶음 번호를 뗌: YBJ_1DCC_1203_9 → YBJ_1DCC_1203.
// 날짜(숫자 4자리) 뒤에 붙은 _번호만 뗌 (AHJ_DCC_1014 처럼 날짜로 끝나는 이름은 그대로)
function campaignBase_(name) { return String(name || '').trim().replace(/^(.*_\d{4})_\d{1,3}$/, '$1'); }
// 같은 묶음 이름끼리 초대·수락을 더함. names = 원래 캠페인 키들
function groupCampaigns_(list) {
  var g = {}, order = [];
  (list || []).forEach(function (c) {
    var k = c.campaign ? campaignBase_(c.campaign) : c.key;
    var x = g[k];
    if (!x) { x = g[k] = { key: k, campaign: c.campaign ? k : '', date: c.date || '', end: c.end || '', total: 0, accepted: 0, owner: c.owner || '', parts: 0, names: [] }; order.push(k); }
    x.total += c.total || 0; x.accepted += c.accepted || 0; x.parts++; x.names.push(c.key);
    if (c.date && (!x.date || c.date < x.date)) x.date = c.date;
    if (c.end && c.end > x.end) x.end = c.end;
    if (!x.owner && c.owner) x.owner = c.owner;
  });
  return order.map(function (k) { return g[k]; });
}

function cachedJson_(key, sec, fn) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var v = fn();
  var s = JSON.stringify(v);
  if (s.length < 95000) { try { cache.put(key, s, sec); } catch (e) {} }
  return v;
}
// 수집 PC → 제품의 초대장 탭 (collector/invitations.mjs --dashboard-append):
// 탭에 아직 없는 캠페인(초대장 이름, D열)의 줄만 A~J 마지막 줄 아래에 붙임. 이미 있는 캠페인·다른 열은 그대로
var INVITE_HEAD = ['담당자', '요청일', '마감일', '캠페인 명', '제품 구분', '크리에이터명', 'GMV', '등급', '수락여부', '특이사항'];
function inviteAppend_(b) {
  var pid = String(b.pid || '');
  var l = inviteLinks_().filter(function (x) { return x.pid === pid && x.invites; })[0];
  if (!l) throw new Error('이 제품(' + pid + ')에 연동된 초대장 탭이 없습니다.');
  var t = openTab_(l.invites, '초대장'), sh = t.sh, W = INVITE_HEAD.length;
  var head = sh.getRange(1, 1, 1, W).getDisplayValues()[0];
  if (head.slice(0, 6).map(normText_).join('|') !== INVITE_HEAD.slice(0, 6).map(normText_).join('|')) {
    throw new Error('「' + sh.getName() + '」 탭 머리글이 양식과 다릅니다: ' + head.join(', '));
  }
  var last = sh.getLastRow(), cur = last > 1 ? sh.getRange(2, 1, last - 1, W).getDisplayValues() : [];
  var used = 0, have = {};
  cur.forEach(function (r, i) { if (r.some(function (v) { return String(v).trim() !== ''; })) used = i + 1; if (r[3]) have[String(r[3]).trim()] = true; });
  var skipped = {}, rows = [];
  (b.rows || []).forEach(function (x) {
    var c = String(x[3] || '').trim();
    if (!c) return;
    if (have[c]) { skipped[c] = true; return; }
    rows.push(INVITE_HEAD.map(function (_, k) { return x[k] == null ? '' : String(x[k]); }));
  });
  var added = {};
  rows.forEach(function (r) { added[r[3].trim()] = true; });
  if (rows.length) {
    var at = used + 2;
    if (sh.getMaxRows() < at + rows.length - 1) sh.insertRowsAfter(sh.getMaxRows(), at + rows.length - 1 - sh.getMaxRows());
    sh.getRange(at, 1, rows.length, W).setValues(rows);
    SpreadsheetApp.flush();
    clearInviteCache_(pid);
  }
  var out = { ok: true, tab: t.ss.getName() + ' › ' + sh.getName(), rows: rows.length, campaigns: Object.keys(added).length,
              skipped: Object.keys(skipped).length, from: used + 2 };
  log_('정보', '초대장', '「' + out.tab + '」 캠페인 ' + out.campaigns + '개 ' + rows.length + '줄 추가 (이미 있는 캠페인 ' + out.skipped + '개는 그대로, ' + (b.pc || '수집 PC') + ')');
  return out;
}

function clearInviteCache_(pid) {
  CacheService.getScriptCache().removeAll(['INV_W_' + pid, 'INV_D_' + pid]);
  cacheTouch_('INV_D_' + pid, false);   // 지금 탭을 읽고 있는 화면이 옛 목록을 캐시에 넣지 못하게
  salesChanged_(false);   // 첫 화면 데이터에 초대장 요약이 들어 있음
}

// 사이트 첫 화면용: { pid: { weeks, title } 또는 { error } }
function inviteSummaries_() {
  var out = {};
  inviteLinks_().forEach(function (l) {
    try {
      out[l.pid] = cachedJson_('INV_W_' + l.pid, INVITE_CACHE_SEC, function () {
        // 운영현황 블록(팀이 보는 숫자)이 있으면 그것, 없거나 비었으면 초대장 탭에서 바로 셈
        var w = null, werr = '';
        if (l.weekly) { try { w = readWeekly_(l.weekly); } catch (e) { werr = errMsg_(e); } }
        if (w && w.weeks.length) return { weeks: w.weeks, title: w.title, tab: !!l.invites };
        if (!l.invites) { if (werr) throw new Error(werr); return { weeks: [], title: '', tab: false }; }
        var today = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
        var iw = inviteWeeks_(readInviteRows_(l.invites), today);
        var weeks = Object.keys(iw).sort().map(function (k) {
          var o = iw[k];
          return { week: k, total: o.total, accepted: o.accepted, newInv: o.newInv, newAcc: o.newAcc };
        });
        if (!weeks.length && werr) throw new Error(werr);
        return { weeks: weeks, title: '초대장 탭 집계', tab: true };
      });
    } catch (e) {
      out[l.pid] = { error: String(e && e.message ? e.message : e) };
    }
  });
  return out;
}

// 캠페인 목록 캐시 (6시간). 화면은 이것을 먼저 보여 주고, 바로 시트를 다시 읽어(fresh) 맞춤.
// ref = 어느 탭에서 읽었는지: 연동 탭을 바꾸면 쓰지 않음. readAt = 시트를 읽은 시각
var INVITE_DETAIL_SEC = 21600;
function inviteRef_(l) { return l.invites.id + '#' + l.invites.gid; }
function inviteCached_(l) {
  var d = bigCacheGet_('INV_D_' + l.pid);
  return d && d.campaigns && d.ref === inviteRef_(l) ? d : null;
}
function inviteRead_(l) {
  var key = 'INV_D_' + l.pid, ver = cacheVer_(key), at = Date.now();   // 읽기 시작한 시각
  var d = readCampaigns_(l.invites);
  d.ref = inviteRef_(l); d.readAt = at;
  cachePutIfSame_(key, d, INVITE_DETAIL_SEC, ver);
  return d;
}

// 제품 페이지 '초대장 추이': 캠페인 목록 + 메모. fresh 면 시트를 다시 읽음 (그사이 바뀌었을 때만 매출 첫 화면 캐시도 비움)
function getInviteDetail(pid, fresh) {
  requireCompany_();
  pid = String(pid || '');
  var l = inviteLinks_().filter(function (x) { return x.pid === pid; })[0];
  if (!l || !l.invites) return null;
  var old = inviteCached_(l), d = old;
  if (fresh || !old) {
    d = inviteRead_(l);
    if (fresh && (!old || JSON.stringify(old.campaigns) !== JSON.stringify(d.campaigns))) {
      CacheService.getScriptCache().remove('INV_W_' + pid);
      salesChanged_(false);
    }
  }
  return inviteOut_(l, d, !fresh && Boolean(old));
}
// 이미 캐시에 있는 제품들의 초대장 추이를 한 번에 (시트는 열지 않음): 사이트가 미리 받아 두었다가 제품을 열면 바로 보여 줌
function getInviteCache() {
  requireCompany_();
  var out = {}, missing = [];
  inviteLinks_().forEach(function (l) {
    if (!l.invites) return;
    var d = inviteCached_(l);
    if (d) out[l.pid] = inviteOut_(l, d, true); else missing.push(l.pid);
  });
  return { details: out, missing: missing };
}
function inviteOut_(l, d, cached) {
  var pid = l.pid;
  // 사이트에는 묶음(YBJ_1DCC_1203_1~13 → YBJ_1DCC_1203)으로. 예전에 낱개 캠페인에 쓴 메모는 묶음으로 옮겨 보여 줌
  var memos = readJsonProp_('INVITE_MEMO_' + pid) || {};
  var camps = groupCampaigns_(d.campaigns);
  camps.forEach(function (c) {
    if (!memos[c.key]) { var from = c.names.filter(function (k) { return memos[k]; })[0]; if (from) memos[c.key] = memos[from]; }
    delete c.names;
  });
  var diff = null;
  try { diff = inviteDiffs_()[pid] || null; } catch (e) { log_('경고', '초대장', '지난주 대비를 읽지 못했습니다: ' + errMsg_(e)); }
  return {
    campaigns: camps, sheetName: d.sheetName, tabName: d.tabName,
    url: 'https://docs.google.com/spreadsheets/d/' + l.invites.id + '/edit#gid=' + l.invites.gid,
    weeklyUrl: l.weekly ? 'https://docs.google.com/spreadsheets/d/' + l.weekly.id + '/edit#gid=' + l.weekly.gid : '',
    memos: memos, diff: diff, readAt: d.readAt, ageMs: Math.max(0, Date.now() - d.readAt), cached: cached,
    today: Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd')
  };
}

// ===== 초대장별 지난주 대비 (자동) =====
// 매주 초대/수락 자동화가 초대장 탭을 새로 맞춘 뒤 한 번, 초대장(묶음 이름)마다 초대 인원 · 수락 수 · 크리에이터 이름을 지난주에 저장해 둔 것과 비교.
// 숨긴 탭 「초대장변동」: 제품마다 cur(이번 주 목록) · base(지난주 목록) · diff(비교 결과). 목록은 압축해 여러 칸에 나눠 적음.
// 같은 주(일~토)에 다시 돌면 base 는 그대로 두고 cur · diff 만 새로 계산하므로 하루에 두 번 돌아도 숫자가 0이 되지 않음
var INVDIFF_SHEET = '초대장변동', INVDIFF_HEAD = ['제품 PID', '종류', '조각', '내용'], INVDIFF_CACHE_KEY = 'INVDIFF_V1', INVDIFF_JOB = 'inviteDiffRun';
function packText_(o) { return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(o), 'application/json')).getBytes()); }
function unpackText_(s) { return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(s), 'application/x-gzip')).getDataAsString('UTF-8')); }
// { pid: { kind: 값 } }. kinds 만 읽음
function invDiffRead_(sh, pid, kinds) {
  var n = sh.getLastRow() - 1, out = {}, at = {};
  if (n < 1) return out;
  sh.getRange(2, 1, n, 2).getDisplayValues().forEach(function (r, i) {
    if ((pid && r[0] !== pid) || kinds.indexOf(r[1]) < 0) return;
    var k = r[0] + '|' + r[1];
    if (!at[k]) at[k] = { from: i + 2, n: 0 };
    at[k].n++;   // 한 종류의 조각은 늘 이어진 줄에 씀
  });
  Object.keys(at).forEach(function (k) {
    var a = at[k], id = k.split('|');
    try { (out[id[0]] = out[id[0]] || {})[id[1]] = unpackText_(sh.getRange(a.from, 4, a.n, 1).getDisplayValues().map(function (r) { return r[0]; }).join('')); }
    catch (e) { log_('경고', '초대장', '「' + INVDIFF_SHEET + '」 ' + k + ' 를 읽지 못했습니다'); }
  });
  return out;
}
// 새 줄을 먼저 아래에 쓰고 나서 그 제품의 옛 줄을 지움
function invDiffWrite_(sh, pid, vals) {
  var n = sh.getLastRow() - 1, rows = [];
  var old = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues().map(function (r) { return r[0] === pid; }) : [];
  Object.keys(vals).forEach(function (kind) {
    if (!vals[kind]) return;
    var s = packText_(vals[kind]), size = 45000;
    for (var i = 0; i * size < s.length; i++) rows.push([pid, kind, String(i), s.slice(i * size, (i + 1) * size)]);
  });
  if (sh.getMaxRows() < n + 1 + rows.length) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 50);
  sh.getRange(n + 2, 1, rows.length, 4).setNumberFormat('@').setValues(rows);
  SpreadsheetApp.flush();
  for (var r = old.length - 1; r >= 0; r--) if (old[r]) sh.deleteRow(r + 2);
}
// 초대장 탭 → { 묶음 이름: { t: 초대 줄 수, a: 수락 수, n: [크리에이터] } }. t · a 는 화면 표와 같은 방법으로 셈
function readInviteNames_(ref) {
  var t = openTab_(ref, '초대장'), tz = t.ss.getSpreadsheetTimeZone(), last = t.sh.getLastRow(), out = {}, seen = {};
  if (last < 2) return out;
  var got = readCols_(t.sh, last, { date: /요청일|전송|발송|보낸/, camp: /캠페인/, acc: /수락여부|^수락$/, who: /크리에이터/ }), c = got.c;
  if (c.camp < 0 && c.date < 0) throw new Error('초대장 탭 1행에 \'캠페인 명\' 또는 \'요청일\' 머리글이 없습니다.');
  got.rows.forEach(function (row) {
    var name = c.camp >= 0 ? String(row[c.camp] || '').trim() : '', key = name ? campaignBase_(name) : c.date >= 0 ? dayCell_(row[c.date], tz) : '';
    if (!key) return;
    var g = out[key];
    if (!g) { g = out[key] = { t: 0, a: 0, n: [] }; seen[key] = {}; }
    g.t++;
    if (c.acc >= 0 && isAccepted_(row[c.acc])) g.a++;
    var w = c.who >= 0 ? String(row[c.who] || '').trim().replace(/^@/, '').toLowerCase() : '';
    if (w && !seen[key]['@' + w]) { seen[key]['@' + w] = true; g.n.push(w); }
  });
  return out;
}
// 비교 결과 { from, to, dt, da, c: { 묶음: { isNew } 또는 { t, a, add, del, adds: [이름…], dels: [이름…] } } } (바뀐 초대장만)
var INVDIFF_NAMES = 10;
function inviteDiff_(base, cur) {
  var out = { from: base.day, to: cur.day, dt: 0, da: 0, c: {} }, set = function (l) { var m = {}; l.forEach(function (x) { m['@' + x] = true; }); return m; };
  Object.keys(cur.camps).forEach(function (k) {
    var n = cur.camps[k], o = base.camps[k];
    out.dt += n.t - (o ? o.t : 0); out.da += n.a - (o ? o.a : 0);
    if (!o) { out.c[k] = { isNew: true }; return; }
    var os = set(o.n), ns = set(n.n);
    var add = n.n.filter(function (x) { return !os['@' + x]; }), del = o.n.filter(function (x) { return !ns['@' + x]; });
    if (n.t !== o.t || n.a !== o.a || add.length || del.length) {
      out.c[k] = { t: n.t - o.t, a: n.a - o.a, add: add.length, del: del.length, adds: add.slice(0, INVDIFF_NAMES), dels: del.slice(0, INVDIFF_NAMES) };
    }
  });
  Object.keys(base.camps).forEach(function (k) { if (!cur.camps[k]) { out.dt -= base.camps[k].t; out.da -= base.camps[k].a; } });
  return out;
}
function sundayOf_(day) { return addDay_(day, -new Date(Date.parse(day + 'T00:00:00Z')).getUTCDay()); }   // 그 주 일요일
// 한 제품: 새 목록을 받아 다음에 저장할 값을 정함. 저장할 것이 없으면 { skip: 이유 }. sure = 초대/수락 자동화가 성공으로 끝났음
function inviteStep_(old, camps, ref, day, sure) {
  var cur = { day: day, ref: ref, camps: camps }, sum = function (x) { return Object.keys(x.camps).reduce(function (n, k) { return n + x.camps[k].t; }, 0); };
  var o = old && old.cur && old.cur.ref === ref ? old : null;   // 연결한 탭이 바뀌었으면 새로 시작
  if (!sum(cur)) return { skip: '초대장 탭이 비어 있음' };
  if (!o) return { cur: cur };
  if (sum(cur) < sum(o.cur) / 2 && Date.parse(day) - Date.parse(o.cur.day) < 13 * 86400000) return { skip: '초대 줄이 절반 아래로 줄어 비교하지 않음 (' + sum(o.cur) + ' → ' + sum(cur) + ')' };
  if (!sure && JSON.stringify(o.cur.camps) === JSON.stringify(camps)) return { skip: '자동화가 이 제품을 새로 맞추지 못함' };
  var base = sundayOf_(o.cur.day) === sundayOf_(day) ? o.base : o.cur;
  return { cur: cur, base: base || null, diff: base ? inviteDiff_(base, cur) : null };
}
// 초대/수락 자동화가 끝났을 때: 1분 뒤에 따로 계산 (수집 PC를 기다리게 하지 않음)
function inviteDiffDue_(ok, pids) {
  writeJsonProp_('INVITE_DUE', { at: new Date().toISOString(), ok: ok, left: pids || inviteLinks_().filter(function (l) { return l.invites; }).map(function (l) { return l.pid; }) });
  if (!hasHandler_(INVDIFF_JOB)) ScriptApp.newTrigger(INVDIFF_JOB).timeBased().after(60000).create();
}
// 매일 점검: 아직 못 한 제품이 남았거나, 처음 저장할 목록(기준)이 없는 제품이 있으면 계산을 예약
function inviteDiffCatchUp_() {
  var due = readJsonProp_('INVITE_DUE');
  if (due && due.left && due.left.length) { inviteDiffDue_(due.ok, due.left); return; }
  var sh = ss_().getSheetByName(INVDIFF_SHEET), n = sh ? sh.getLastRow() - 1 : 0, have = {};
  if (n > 0) sh.getRange(2, 1, n, 1).getDisplayValues().forEach(function (r) { have[r[0]] = true; });
  var miss = inviteLinks_().filter(function (l) { return l.invites && !have[l.pid]; }).map(function (l) { return l.pid; });
  if (miss.length) inviteDiffDue_(true, miss);
}
function inviteDiffRun() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === INVDIFF_JOB) ScriptApp.deleteTrigger(t); });
  var due = readJsonProp_('INVITE_DUE'), run = (readJsonProp_('AUTO_RUNS') || {}).invites, t0 = Date.now(), n = 0;
  if (!due || !due.left || !due.left.length) return;
  // 자동화가 초대장 탭을 고치는 중이면 하지 않음 (끝나면 다시 예약됨)
  if (run && run.status === 'started' && Date.now() - new Date(run.at || run.startedAt || 0).getTime() < 6 * 3600000) return;
  var links = {}, day = Utilities.formatDate(new Date(), AUTO_TZ, 'yyyy-MM-dd');
  inviteLinks_().forEach(function (l) { if (l.invites) links[l.pid] = l; });
  var lock = LockService.getDocumentLock() || LockService.getScriptLock();
  while (due.left.length && Date.now() - t0 < 240000) {
    var pid = due.left[0], l = links[pid];
    try {
      if (l) {
        var camps = readInviteNames_(l.invites);
        if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 저장이 진행 중이라 건너뜀');
        try {
          var sh = hiddenTab_(INVDIFF_SHEET, INVDIFF_HEAD);
          var x = inviteStep_(invDiffRead_(sh, pid, ['cur', 'base'])[pid], camps, inviteRef_(l), day, due.ok);
          if (x.skip) log_('경고', '초대장', pid + ' 지난주 대비를 건너뜀: ' + x.skip); else { invDiffWrite_(sh, pid, x); n++; }
        } finally { lock.releaseLock(); }
        clearInviteCache_(pid);
      }
    } catch (e) { log_('경고', '초대장', pid + ' 지난주 대비를 계산하지 못했습니다: ' + errMsg_(e)); }
    due.left.shift();
    writeJsonProp_('INVITE_DUE', due);
  }
  cacheTouch_(INVDIFF_CACHE_KEY, false);
  bigCacheDrop_(INVDIFF_CACHE_KEY);
  if (due.left.length) inviteDiffDue_(due.ok, due.left);   // 실행 시간이 모자라면 이어서
  if (n) log_('정보', '초대장', '초대장별 지난주 대비 계산: 제품 ' + n + '개');
}
// 화면용: { pid: 비교 결과 또는 { first: 기준을 저장한 날 } }. 초대장 탭은 열지 않음
var _invDiffs = null;
function inviteDiffs_() {
  if (_invDiffs) return _invDiffs;
  var c = bigCacheGet_(INVDIFF_CACHE_KEY);
  if (c && c.d) return (_invDiffs = c.d);
  var ver = cacheVer_(INVDIFF_CACHE_KEY), sh = ss_().getSheetByName(INVDIFF_SHEET), out = {};
  if (sh) {
    var got = invDiffRead_(sh, '', ['diff']);
    Object.keys(got).forEach(function (pid) { out[pid] = got[pid].diff; });
    var n = sh.getLastRow() - 1;
    if (n > 0) sh.getRange(2, 1, n, 1).getDisplayValues().forEach(function (r) { if (r[0] && !out[r[0]]) out[r[0]] = { first: true }; });
  }
  cachePutIfSame_(INVDIFF_CACHE_KEY, { d: out }, 21600, ver);
  return (_invDiffs = out);
}

// 캠페인 메모 (사이트에만 저장, 팀 시트는 건드리지 않음). 빈 글이면 지움. 지금 화면은 쓰지 않음 (열려 있던 예전 화면용으로 남겨 둠)
function saveInviteMemo(pid, key, text) {
  var me = requireCompany_();
  pid = String(pid || ''); key = String(key || '').slice(0, 200);
  if (!inviteLinks_().some(function (x) { return x.pid === pid && x.invites; })) throw new Error('초대장이 연동되지 않은 제품입니다.');
  if (!key) throw new Error('캠페인을 찾지 못했습니다. 새로고침해 주세요.');
  text = String(text || '').trim().slice(0, 300);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var memos = readJsonProp_('INVITE_MEMO_' + pid) || {};
    if (text) memos[key] = { text: text, by: me, at: new Date().toISOString() }; else delete memos[key];
    writeJsonProp_('INVITE_MEMO_' + pid, memos);
  } finally {
    lock.releaseLock();
  }
  return readJsonProp_('INVITE_MEMO_' + pid) || {};
}

// 연동에 쓰는 탭: { gid: 이유 } — 시트·탭 관리에서 지우지 못하게 잠금
function usedTabs_(sheetId) {
  var out = {};
  inviteLinks_().forEach(function (l) {
    if (l.weekly && l.weekly.id === sheetId) out[l.weekly.gid] = '운영현황 주간 트래킹 탭';
    if (l.invites && l.invites.id === sheetId) out[l.invites.gid] = '초대장 연동(초대장 추이)에 쓰는 탭';
  });
  allProducts_().forEach(function (p) {
    if (p.sheet && p.sheet.id === sheetId && p.sheet.gid != null) out[p.sheet.gid] = '제품 연동(' + label_(p) + ')에 쓰는 탭 — 제품 목록에서 해제';
  });
  return out;
}

// 데이터 연동 시트: { 시트ID: ['콘텐츠 대시보드', '초대장 · US · …'] }
function dataSheetRoles_() {
  var out = {};
  var put = function (id, role) { if (!id) return; (out[id] = out[id] || []).indexOf(role) < 0 && out[id].push(role); };
  contentSheetIds_().forEach(function (id) { put(id, '콘텐츠 대시보드'); });
  var byPid = {};
  allProducts_().forEach(function (p) { byPid[p.pid] = label_(p); });
  inviteLinks_().forEach(function (l) {
    var who = byPid[l.pid] || l.pid;
    put(l.weekly && l.weekly.id, '주간 트래킹 · ' + who);
    put(l.invites && l.invites.id, '초대장 · ' + who);
  });
  return out;
}

// ===== 관리자: 데이터 연동 설정 =====
function sheetLabel_(id, gid) {
  try {
    var ss = SpreadsheetApp.openById(id);
    var sh = gid == null ? null : ss.getSheets().filter(function (x) { return x.getSheetId() === Number(gid); })[0];
    return { name: ss.getName(), tab: sh ? sh.getName() : '', ok: gid == null || !!sh, url: ss.getUrl() + (gid != null ? '#gid=' + gid : '') };
  } catch (e) {
    return { name: '', tab: '', ok: false, url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit', error: NO_ACCESS_() };
  }
}

function getDataLinks() {
  requireAdmin_();
  _productsCache = null;
  var byPid = {};
  allProducts_().forEach(function (p) { byPid[p.pid] = p; });
  return {
    content: contentSheetIds_().map(function (cid) {
      var x = sheetLabel_(cid, null); x.id = cid; x.isDefault = cid === CONTENT_SHEET_DEFAULT; return x;
    }),
    invites: [], // 초대장은 제품마다 자동 연결 (관리자 제품 목록의 '초대장' 링크)
    products: allProducts_().filter(function (p) { return p.status !== STATUS.REMOVED; })
      .map(function (p) { return { pid: p.pid, label: label_(p) }; })
  };
}

// 콘텐츠 시트 추가 · 수정(다른 시트로 바꾸기, oldId) · 삭제. 저장하기 전에 시트를 실제로 열어 확인
function openContentSheet_(input) {
  var id = sheetIdFrom_(input);
  if (!id) throw new Error('구글 시트 주소(…/spreadsheets/d/…/edit) 또는 시트 ID를 넣어 주세요.');
  try { return SpreadsheetApp.openById(id); } catch (e) { throw new Error('콘텐츠 시트를 열 수 없습니다. ' + NO_ACCESS_()); }
}
function adminAddContentSheet(input) {
  var me = requireAdmin_();
  var ss = openContentSheet_(input);
  var id = ss.getId();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var ids = contentSheetIds_();
    if (ids.indexOf(id) >= 0) throw new Error('이미 연동된 콘텐츠 시트입니다: ' + ss.getName());
    if (ids.length >= MAX_CONTENT_SHEETS) throw new Error('콘텐츠 시트는 ' + MAX_CONTENT_SHEETS + '개까지 연동할 수 있습니다.');
    setContentSheetIds_(ids.concat([id]));
    log_('정보', '관리자', me + ' — 콘텐츠 시트 추가: ' + ss.getName() + ' (' + id + ')');
  } finally {
    lock.releaseLock();
  }
  var d = getDataLinks();
  d.contentSaved = ss.getName();
  return d;
}
function adminReplaceContentSheet(oldId, input) {
  var me = requireAdmin_();
  oldId = String(oldId || '');
  var ss = openContentSheet_(input);
  var id = ss.getId();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var ids = contentSheetIds_();
    var i = ids.indexOf(oldId);
    if (i < 0) throw new Error('연동된 콘텐츠 시트가 아닙니다. 새로고침해 주세요.');
    if (id !== oldId && ids.indexOf(id) >= 0) throw new Error('이미 연동된 콘텐츠 시트입니다: ' + ss.getName());
    ids[i] = id;
    setContentSheetIds_(ids);
    log_('정보', '관리자', me + ' — 콘텐츠 시트 변경: ' + oldId + ' → ' + ss.getName() + ' (' + id + ')');
  } finally {
    lock.releaseLock();
  }
  var d = getDataLinks();
  d.contentSaved = ss.getName();
  return d;
}
function adminRemoveContentSheet(id) {
  var me = requireAdmin_();
  id = String(id || '');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var ids = contentSheetIds_();
    if (ids.indexOf(id) < 0) throw new Error('연동된 콘텐츠 시트가 아닙니다. 새로고침해 주세요.');
    setContentSheetIds_(ids.filter(function (x) { return x !== id; }));
    log_('정보', '관리자', me + ' — 콘텐츠 시트 연동 해제: ' + id + ' (시트 파일은 그대로)');
  } finally {
    lock.releaseLock();
  }
  return getDataLinks();
}

// 초대장 연동 저장 (같은 제품이 있으면 바꿈). 저장 전에 두 탭을 실제로 읽어 확인
function adminSaveInviteLink(input) {
  var me = requireAdmin_();
  var pid = String(input && input.pid || '');
  _productsCache = null;
  var p = allProducts_().filter(function (x) { return x.pid === pid; })[0];
  if (!p) throw new Error('제품을 선택해 주세요.');
  var w = sheetRefFrom_(input.weeklyUrl), v = sheetRefFrom_(input.invitesUrl);
  if (!w.id || w.gid == null) throw new Error('주간 트래킹 탭 주소를 넣어 주세요. 그 탭을 연 상태의 주소(…/edit#gid=숫자)를 복사하면 됩니다.');
  if (!v.id || v.gid == null) throw new Error('초대장 탭 주소를 넣어 주세요. 그 탭을 연 상태의 주소(…/edit#gid=숫자)를 복사하면 됩니다.');
  var link = { pid: pid, weekly: { id: w.id, gid: w.gid, match: String(input.match || '').trim().slice(0, 80) }, invites: { id: v.id, gid: v.gid } };
  var wk = readWeekly_(link.weekly);      // 못 읽으면 여기서 오류 → 저장하지 않음
  var cp = readCampaigns_(link.invites);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    var list = manualInviteLinks_().filter(function (x) { return x.pid !== pid; });
    list.push(link);
    writeJsonProp_('INVITE_LINKS', list);
    clearInviteCache_(pid);
    log_('정보', '관리자', me + ' — 초대장 연동 저장: ' + label_(p) + ' · 주간 ' + wk.sheetName + ' › ' + wk.tabName + ' · 초대장 ' + cp.sheetName + ' › ' + cp.tabName);
  } finally {
    lock.releaseLock();
  }
  var d = getDataLinks();
  d.saved = { label: label_(p), weeks: wk.weeks.length, campaigns: cp.campaigns.length };
  return d;
}

function adminRemoveInviteLink(pid) {
  var me = requireAdmin_();
  pid = String(pid || '');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    writeJsonProp_('INVITE_LINKS', manualInviteLinks_().filter(function (x) { return x.pid !== pid; }));
    clearInviteCache_(pid);
    log_('정보', '관리자', me + ' — 초대장 연동 해제: ' + pid + ' (메모는 남겨 둠)');
  } finally {
    lock.releaseLock();
  }
  return getDataLinks();
}

// ===== 관리자: 제품 완전 삭제 =====
// 제품목록 줄 · 제품 탭 · 원본데이터의 그 제품 기록 · 초대장 연동·메모를 모두 지움 (되돌리려면 시트 버전 기록)
function adminPurgeProduct(pid) {
  var me = requireAdmin_();
  pid = String(pid || '');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  var label, removedRows = 0, opsNote = '';
  try {
    _productsCache = null;
    var p = allProducts_().filter(function (x) { return x.pid === pid; })[0];
    if (!p) throw new Error('제품목록에 없는 PID입니다. 새로고침해 주세요.');
    label = label_(p);
    var ss = ss_();
    // 1) 원본데이터: 그 PID 줄만 빼고 다시 씀 (한 줄씩 지우는 것보다 빠름)
    var raw = ss.getSheetByName(RAW_SHEET);
    if (raw && raw.getLastRow() > 1) {
      var n = raw.getLastRow() - 1, w = raw.getLastColumn();
      var range = raw.getRange(2, 1, n, w);
      var vals = range.getValues();
      var keep = vals.filter(function (r) { return String(r[3]) !== pid; });
      removedRows = vals.length - keep.length;
      if (removedRows) {
        range.clearContent();
        if (keep.length) raw.getRange(2, 1, keep.length, w).setValues(keep);
      }
    }
    // 최근 영상(당일·7일용)에서도 그 제품 줄을 뺌
    if (recentRows_().some(function (r) { return String(r[0]) === pid; })) {
      var rs = ss.getSheetByName(RECENT_SHEET), rest = recentRows_().filter(function (r) { return String(r[0]) !== pid; });
      rs.getRange(2, 1, rs.getLastRow() - 1, RECENT_HEAD.length).clearContent();
      if (rest.length) rs.getRange(2, 1, rest.length, RECENT_HEAD.length).setValues(rest);
    }
    // 2) 제품 탭 (시스템 탭이면 건드리지 않음)
    var sh = p.tab && SYSTEM_TABS.indexOf(p.tab) < 0 && ss.getSheetByName(p.tab);
    if (sh && ss.getSheets().length > 1) ss.deleteSheet(sh);
    // 3) 제품목록 줄
    ss.getSheetByName(LIST_SHEET).deleteRow(p.row);
    _productsCache = null;
    // 4) 초대장 연동·메모
    var links = readJsonProp_('INVITE_LINKS');
    var all = Array.isArray(links) ? links : INVITE_DEFAULT;
    if (all.some(function (x) { return x.pid === pid; })) writeJsonProp_('INVITE_LINKS', all.filter(function (x) { return x.pid !== pid; }));
    PropertiesService.getScriptProperties().deleteProperty('INVITE_MEMO_' + pid);
    ['CONTENT_MIN', 'CONTENT_RESEND', 'CONTENT_AT'].forEach(function (k) { var o = readJsonProp_(k); if (o && o[pid]) { delete o[pid]; writeJsonProp_(k, o); } });
    // 초대장 지난주 대비 자료 (팀이 쓴 영상 메모·즐겨찾기는 기록이라 그대로 둠)
    var ids = ss.getSheetByName(INVDIFF_SHEET), idn = ids ? ids.getLastRow() - 1 : 0;
    if (idn > 0) { var idr = ids.getRange(2, 1, idn, 1).getDisplayValues(); for (var q = idn - 1; q >= 0; q--) if (idr[q][0] === pid) ids.deleteRow(q + 2); bigCacheDrop_(INVDIFF_CACHE_KEY); }
    clearInviteCache_(pid);
    clearProductSheetCache_(pid);
    // 5) 운영현황 시트 슬롯 비우기 (콘텐츠 시트 탭은 영상 기록이 있어 그대로 둠)
    opsNote = releaseProductSheets_(pid, label);
    rebuildViews_();
    log_('정보', '관리자', me + ' — 제품 완전 삭제: ' + label + ' (원본데이터 ' + removedRows + '줄, 탭 ' + (sh ? p.tab : '없음') + (opsNote ? ', ' + opsNote : '') + ')');
  } finally {
    lock.releaseLock();
  }
  var d = getAdminData();
  d.purged = { label: label, rows: removedRows, sheets: opsNote };
  return d;
}

// ===== 제품별 시트 자동 연동 =====
// 제품마다 시트 세 곳이 따라감:
//  1. 이 대시보드 시트의 제품 탭 (수집할 때 자동으로 생김)
//  2. 콘텐츠 시트(첫 번째)의 제품 탭 — 없으면 기존 탭 양식(머리글·서식)을 복사해 만듦
//  3. 운영현황 시트: 「담당배정」 빈 슬롯에 제품을 넣으면 「제품주간트래킹」의 그 슬롯 블록 제목이 바뀜.
//     블록에 주 시작일·주간 매출(원본데이터 GMV 합계)을 채우고, 줄이 모자라면 줄을 넣고 위 줄 양식(수식)을 복사함
// 제품을 완전 삭제하면 그 슬롯(담당배정 줄 · 블록 데이터)을 비우고, 늘렸던 블록 줄은 기본 크기로 되돌림.
// 연결은 스크립트 속성 CONTENT_TABS {pid:{id,gid,name}}, OPS_SLOTS {pid:{slot,row}} 에 저장 (슬롯 = 담당배정 줄 번호)
var OPS_DEFAULT = { id: '1pu6_47KJnSa33f6AAsin0UBLLzAfubddEaJMt6ee3bQ', gid: 1875530520 };
var OPS_ASSIGN_TAB = '담당배정';
var OPS_TRACK_TAB = '제품주간트래킹';
var OPS_COLS = 14;        // 블록 열 A~N
var OPS_COL_GMV = 9;      // I열 '주간 매출'
var OPS_BLOCK_ROWS = 13;  // 머리글 아래 기본 줄 수 (데이터 12줄 + 빈 줄 1)
var OPS_NEW_WEEKS = 8;    // 빈 블록에 처음 채울 주 수
var OPS_KEEP_WEEKS = 16;  // 이보다 오래된 주의 매출은 건드리지 않음
// 대시보드 이름과 시트 이름이 달라 이름으로 못 찾는 제품
var OPS_ALIAS = { '1732821494201159707': '다크서클 커버 아이크림 3종' };
var CONTENT_TAB_ALIAS = { '1729773554625976498': 'UK다크커버', '1729855314355067149': 'DE다크커버', '1732273382370938907': 'US8종세트' };

function opsRef_() { var x = readJsonProp_('OPS_SHEET'); return x && x.id ? x : OPS_DEFAULT; }
function opsUrl_(ref, row) {
  return 'https://docs.google.com/spreadsheets/d/' + ref.id + '/edit#gid=' + ref.gid + (row ? '&range=A' + row : '');
}
// 이름 비교용: 공백·괄호 나라 표시 빼고 소문자
var normName_ = function (s) {
  return String(s == null ? '' : s).replace(/\((미국|영국|독일|US|UK|DE)\)/gi, '').replace(/[\s()]/g, '').toLowerCase();
};
var cellEmpty_ = function (v) { return v === '' || v == null || String(v).trim() === '-'; };
function weekOf_(day) {
  var t = Date.parse(day + 'T00:00:00Z');
  var dow = new Date(t).getUTCDay();
  return new Date(t - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
}
function errMsg_(e) { return String(e && e.message ? e.message : e); }

// 운영현황 시트 열기 → { ss, assign, track, ref }
function openOps_(ref) {
  ref = ref || opsRef_();
  var ss;
  try { ss = SpreadsheetApp.openById(ref.id); } catch (e) { throw new Error('운영현황 시트를 열 수 없습니다. ' + NO_ACCESS_()); }
  var track = ss.getSheets().filter(function (x) { return x.getSheetId() === Number(ref.gid); })[0] || ss.getSheetByName(OPS_TRACK_TAB);
  var assign = ss.getSheetByName(OPS_ASSIGN_TAB);
  if (!track) throw new Error('운영현황 시트에 「' + OPS_TRACK_TAB + '」 탭이 없습니다.');
  if (!assign) throw new Error('운영현황 시트에 「' + OPS_ASSIGN_TAB + '」 탭이 없습니다.');
  return { ss: ss, assign: assign, track: track, ref: { id: ss.getId(), gid: track.getSheetId() } };
}

// 담당배정 슬롯: A열이 번호인 줄 → [{ row, no, market, name }]
function opsSlots_(assign) {
  var last = assign.getLastRow();
  if (last < 2) return [];
  return assign.getRange(1, 1, last, 4).getValues().map(function (r, i) {
    var no = String(r[0]).trim();
    return /^\d+$/.test(no) ? { row: i + 1, no: Number(no), market: String(r[1] || '').trim().toUpperCase(), name: String(r[2] || '').trim() } : null;
  }).filter(Boolean);
}

// 제품주간트래킹 블록: 제목 줄(담당배정 $C$n 을 쓰는 수식, 또는 [US] … / (빈 슬롯 …) 글자) 단위로 나눔
function opsBlocks_(track) {
  var last = Math.max(track.getLastRow(), 1);
  var vals = track.getRange(1, 1, last, OPS_COLS).getValues();
  var forms = track.getRange(1, 1, last, OPS_COLS).getFormulas();
  var blocks = [];
  for (var i = 0; i < last; i++) {
    var m = String(forms[i][0]).match(/담당배정'?!\$?C\$?(\d+)/);
    if (m || /^(\[(US|UK|DE)\]|\(빈 슬롯)/.test(String(vals[i][0]).trim())) blocks.push({ title: i + 1, slot: m ? Number(m[1]) : null });
  }
  blocks.forEach(function (b, k) {
    b.end = k + 1 < blocks.length ? blocks[k + 1].title - 1 : last;
    for (var r = b.title + 1; r <= Math.min(b.end, b.title + 4); r++) {
      if (normText_(vals[r - 1][1]).indexOf('총초대') >= 0) { b.head = r; break; }
    }
  });
  return { blocks: blocks.filter(function (b) { return b.head; }), vals: vals, forms: forms };
}

// 블록 오른쪽 P~S열: 초대장 탭 캠페인 묶음별 총 초대 · 수락 · 수락률 (O열은 띄움). 최근 캠페인부터, 줄이 모자라면 마지막 줄에 '외 n개'
var OPS_CAMP_COL = 16;
function opsWriteCampaigns_(t, b, p, camps, res) {
  var n = b.end - b.head;
  if (n < 1) return;
  var list = camps.slice().sort(function (x, y) { return (y.date || '').localeCompare(x.date || '') || (y.key < x.key ? -1 : 1); });
  var row = function (c) { return [c.campaign || c.key, c.total, c.accepted, c.total ? Math.round((c.accepted / c.total) * 10000) / 10000 : 0]; };
  var rows = list.length > n
    ? list.slice(0, n - 1).map(row).concat([['외 ' + (list.length - n + 1) + '개 — 사이트 「초대장 추이」에서 전체 보기', '', '', '']])
    : list.map(row);
  while (rows.length < n) rows.push(['', '', '', '']);
  var want = [['캠페인 (초대장 탭 자동)', '총 초대', '수락', '수락률']].concat(rows);
  var rng = t.getRange(b.head, OPS_CAMP_COL, n + 1, 4);
  t.getRange(b.head + 1, OPS_CAMP_COL + 1, n, 3).setHorizontalAlignment('center').setVerticalAlignment('middle');   // 총 초대 · 수락 · 수락률 가운데
  var key = function (v) { return JSON.stringify(v.map(function (r) { return r.map(function (x) { return typeof x === 'number' ? Math.round(x * 10000) / 10000 : String(x); }); })); };
  if (key(rng.getValues()) === key(want)) return;
  rng.setValues(want);
  t.getRange(b.head, 2).copyTo(t.getRange(b.head, OPS_CAMP_COL, 1, 4), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  t.getRange(b.head + 1, OPS_CAMP_COL + 1, n, 2).setNumberFormat('#,##0');
  t.getRange(b.head + 1, OPS_CAMP_COL + 3, n, 1).setNumberFormat('0.0%');
  res.filled.push(label_(p) + ' — 캠페인 ' + list.length + '개 묶음');
}

// 블록의 데이터 줄 비우기: 수식 칸은 두고 입력 칸만 지움. shrink=true 면 기본 크기보다 늘어난 줄을 지움
function opsClearBlock_(track, b, shrink) {
  var n = b.end - b.head;
  if (n < 1) return;
  track.getRange(b.head, OPS_CAMP_COL, n + 1, 4).clearContent();
  var rng = track.getRange(b.head + 1, 1, n, OPS_COLS);
  var forms = rng.getFormulas();
  rng.setValues(forms.map(function (r) { return r.map(function (f) { return f || ''; }); }));
  if (shrink && n > OPS_BLOCK_ROWS) track.deleteRows(b.head + 1 + OPS_BLOCK_ROWS, n - OPS_BLOCK_ROWS);
}

// 빈 슬롯이 없으면: 담당배정 마지막 슬롯 아래에 줄을 넣고, 마지막 블록을 복사해 새 슬롯 블록을 만듦
function opsAppendSlot_(o, slots, blocks) {
  var lastSlot = slots[slots.length - 1];
  var src = blocks.filter(function (b) { return b.slot === lastSlot.row; })[0] || blocks[blocks.length - 1];
  if (!lastSlot || !src) throw new Error('담당배정에 빈 슬롯이 없고, 복사할 블록도 찾지 못했습니다.');
  var a = o.assign, row = lastSlot.row + 1, w = a.getLastColumn();
  a.insertRowAfter(lastSlot.row);
  a.getRange(lastSlot.row, 1, 1, w).copyTo(a.getRange(row, 1, 1, w));
  var f = a.getRange(row, 1, 1, w).getFormulas()[0];
  f.forEach(function (x, c) { if (!x && c > 0) a.getRange(row, c + 1).clearContent(); });
  a.getRange(row, 1).setValue(lastSlot.no + 1);
  // 블록 복사 → 담당배정 줄 번호를 새 줄로 바꿈
  var t = o.track, h = src.end - src.title + 1, at = t.getLastRow() + 1;
  var need = at + h - 1 - t.getMaxRows();
  if (need > 0) t.insertRowsAfter(t.getMaxRows(), need);
  t.getRange(src.title, 1, h, t.getMaxColumns()).copyTo(t.getRange(at, 1, h, t.getMaxColumns()));
  var rng = t.getRange(at, 1, h, OPS_COLS), forms = rng.getFormulas();
  var re = new RegExp("(담당배정'?!\\$?[A-Z]+\\$?)" + src.slot + '(?!\\d)', 'g');
  forms.forEach(function (r, i) {
    r.forEach(function (x, c) {
      var y = x ? x.replace(re, '$1' + row) : x;
      if (y !== x) t.getRange(at + i, c + 1).setFormula(y);
    });
  });
  var nb = { title: at, slot: row, head: at + (src.head - src.title), end: at + h - 1 };
  opsClearBlock_(t, nb, false);
  return { row: row, no: lastSlot.no + 1, market: '', name: '' };
}

// 제품 → 슬롯 연결. 이미 연결된 것 → 이름이 같은 슬롯 → (assign 이면) 빈 슬롯에 새로 넣음
function opsMatch_(o, products, assign, res) {
  var map = readJsonProp_('OPS_SLOTS') || {};
  var slots = opsSlots_(o.assign);
  var byRow = {};
  slots.forEach(function (s) { byRow[s.row] = s; });
  var used = {};
  Object.keys(map).forEach(function (pid) {
    var s = byRow[map[pid].slot];
    if (s && s.name) used[s.row] = pid; else delete map[pid];
  });
  var tz = ss_().getSpreadsheetTimeZone();
  var info = null;
  products.forEach(function (p) {
    if (map[p.pid] || !p.name) return;
    var want = [normName_(p.name)];
    if (OPS_ALIAS[p.pid]) want.push(normName_(OPS_ALIAS[p.pid]));
    var s = slots.filter(function (x) { return !used[x.row] && x.name && x.market === p.country && want.indexOf(normName_(x.name)) >= 0; })[0];
    if (!s && assign) {
      try {
      info = info || opsBlocks_(o.track);
      var hasBlock = function (x) { return info.blocks.some(function (b) { return b.slot === x.row; }); };
      s = slots.filter(function (x) { return !used[x.row] && !x.name && hasBlock(x); })[0];
      if (!s) { s = opsAppendSlot_(o, slots, info.blocks); slots.push(s); info = null; }
      var name = p.name + (/\((미국|영국|독일)\)$/.test(p.name) ? '' : '(' + COUNTRY_INFO[p.country].label + ')');
      o.assign.getRange(s.row, 2, 1, 6).setValues([[p.country, name, '', Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), '대시보드에서 추가', 'PID ' + p.pid]]);
      // 시트 쓰기는 모아 두었다가 나중에 반영되므로, 보호 범위 오류가 여기(이 제품)에서 나도록 바로 반영
      SpreadsheetApp.flush();
      // 빈 슬롯 블록에 남아 있던 숫자는 그대로 둠 (매출은 빈 칸에만 채워지고, 새 주는 마지막 날짜 아래에 이어 씀)
      s.name = name; s.market = p.country;
      res.added.push(label_(p) + ' → 담당배정 ' + s.no + '번');
      } catch (e) {
        // 보호된 범위 등으로 못 쓰면 이 제품만 건너뜀 (다른 제품의 매출 채우기는 계속)
        res.errors.push(label_(p) + ' 담당배정 슬롯 배정 실패: ' + errMsg_(e));
        s = null; info = null;
      }
    }
    if (s) { map[p.pid] = { slot: s.row }; used[s.row] = p.pid; }
    else if (!assign || !res.errors.some(function (x) { return x.indexOf(label_(p)) === 0; })) res.missing.push(label_(p));
  });
  writeJsonProp_('OPS_SLOTS', map);
  return map;
}

// 원본데이터 → { pid: { 'yyyy-MM-dd(월요일)': GMV 합계 } }
// 콘텐츠 시트(사이트 콘텐츠 대시보드와 같은 영상 목록) → { pid: { 주 시작일: 게시 영상 수 } }
function weeklyPosts_() {
  var out = {};
  var d = contentData_(true);
  (d.tabs || []).forEach(function (t) {
    if (t.error) return;
    (t.videos || []).forEach(function (v) {
      var pid = v.pid || t.pid, day = v.date;
      if (!pid || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return;
      var m = out[pid] = out[pid] || {};
      var wk = opsRowOf_(day);
      m[wk] = (m[wk] || 0) + 1;
    });
  });
  return out;
}

function weeklyGmv_() {
  var ss = ss_(), tz = ss.getSpreadsheetTimeZone(), out = {};
  var raw = ss.getSheetByName(RAW_SHEET);
  if (!raw || raw.getLastRow() < 2) return out;
  raw.getRange(2, 1, raw.getLastRow() - 1, 8).getValues().forEach(function (r) {
    var day = dayKey_(r[0], tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof r[7] !== 'number') return;
    var pid = String(r[3]), wk = opsRowOf_(day);
    var m = out[pid] = out[pid] || {};
    m[wk] = (m[wk] || 0) + r[7];
  });
  return out;
}

// 블록 하나 채우기: 줄 날짜(월요일, 그 8일 전 일요일 ~ 2일 전 토요일 집계) + 주간 매출 + (초대장 탭이 있으면) 총 초대수·수락수·수락률·신규 초대·신규 수락·콘텐츠 게시 수.
// 비어 있거나 지난번에 이 스크립트가 쓴 값과 같은 칸만 고침(팀이 직접 쓴 값·수식 칸은 그대로)
function opsFillBlock_(o, b, p, gmv, tz, res, inv, posts) {
  var t = o.track;
  gmv = gmv || {};
  inv = inv || {};
  var cutoff = Utilities.formatDate(new Date(Date.now() - OPS_KEEP_WEEKS * 7 * 86400000), tz, 'yyyy-MM-dd');
  // 7일이 다 끝난 줄만: 오늘 이전(포함) 월요일 줄까지 (예: 12/14 월요일 → 12/14 줄 = 12/6~12/12)
  var thisWeek = weekOf_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'));
  var seen = {};
  Object.keys(gmv).concat(Object.keys(inv), Object.keys(posts || {})).forEach(function (w) { if (w >= cutoff && w <= thisWeek) seen[w] = true; });
  var weeks = Object.keys(seen).sort();
  if (!weeks.length) return;
  var n = b.end - b.head;
  var vals = n > 0 ? t.getRange(b.head + 1, 1, n, OPS_COLS).getValues() : [];
  var forms = n > 0 ? t.getRange(b.head + 1, 1, n, OPS_COLS).getFormulas() : [];
  // 머리글 글자로 열 찾기 (없으면 그 값은 건너뜀)
  var head = t.getRange(b.head, 1, 1, OPS_COLS).getValues()[0].map(normText_);
  var hcol = function (re) { for (var k = 1; k < head.length; k++) if (re.test(head[k])) return k; return -1; };
  var cols = { total: hcol(/총초대/), accepted: hcol(/^수락수/), rate: hcol(/수락률/), newInv: hcol(/신규초대/),
               newAcc: hcol(/신규수락/), posts: hcol(/콘텐츠게시/) };
  var gcol = hcol(/주간매출/);
  if (gcol < 0) gcol = OPS_COL_GMV - 1;
  var rowEmpty = function (i) { return vals[i].every(function (v, c) { return forms[i][c] || cellEmpty_(v); }); };
  var byWeek = {}, lastPos = -1, lastDay = '';
  vals.forEach(function (r, i) {
    var d = dayCell_(r[0], tz);
    if (!d) return;
    var wk = weekOf_(d);
    if (!(wk in byWeek)) byWeek[wk] = i;
    lastPos = Math.max(lastPos, i);
    if (d > lastDay) lastDay = d;
  });
  // 비어 있던 블록은 최근 몇 주만 채움, 날짜가 있던 블록은 마지막 날짜 뒤의 주만 아래에 이어 씀
  var add = lastPos < 0 ? weeks.slice(-OPS_NEW_WEEKS) : weeks.filter(function (w) { return w > weekOf_(lastDay) && !(w in byWeek); });
  var spacer = n > 0 && rowEmpty(n - 1) && b.end < t.getLastRow();
  var usable = spacer ? n - 1 : n;
  var pos = lastPos;
  var inserted = 0, dirty = {}, dirtyCols = { 0: true };
  add.forEach(function (w) {
    var i = pos + 1;
    while (i < usable && !rowEmpty(i)) i++;
    if (i >= usable) {
      // 줄이 모자람: 블록 마지막 데이터 줄 아래에 한 줄 넣고 그 줄 양식(수식·서식)을 복사
      var tpl = b.head + usable;
      t.insertRowsAfter(tpl, 1);
      if (usable > 0) t.getRange(tpl, 1, 1, OPS_COLS).copyTo(t.getRange(tpl + 1, 1, 1, OPS_COLS));
      var tf = t.getRange(tpl + 1, 1, 1, OPS_COLS).getFormulas()[0];
      tf.forEach(function (f, c) { if (!f) t.getRange(tpl + 1, c + 1).clearContent(); });
      i = usable;
      vals.splice(i, 0, tf.map(function () { return ''; }));
      forms.splice(i, 0, tf);
      usable++; n++; b.end++; inserted++;
    }
    vals[i][0] = w;
    dirty[i] = true;
    byWeek[w] = i;
    pos = i;
  });
  // 값 칸: 지난번에 쓴 값(OPSW_ = 매출, OPSI_ = 초대 숫자)과 같거나 빈 칸만 고침
  var wroteG = readJsonProp_('OPSW_' + p.pid) || {};
  var wroteI = readJsonProp_('OPSI_' + p.pid) || {};
  var changed = { gmv: 0, inv: 0, posts: 0 };
  // 아직 7일이 안 끝난 줄에 예전에 이 스크립트가 쓴 값은 지움 (팀이 고친 값은 그대로)
  var unwrite = function (i, c, v) {
    if (i == null || c < 0 || v == null || forms[i][c] || cellEmpty_(vals[i][c]) || Number(vals[i][c]) !== Number(v)) return;
    vals[i][c] = ''; dirty[i] = true; dirtyCols[c] = true;
  };
  Object.keys(wroteG).forEach(function (w) { if (w > thisWeek) { unwrite(byWeek[w], gcol, wroteG[w]); delete wroteG[w]; } });
  Object.keys(wroteI).forEach(function (w) {
    if (w <= thisWeek) return;
    var o = wroteI[w] || {};
    [['t', cols.total], ['a', cols.accepted], ['r', cols.rate], ['ni', cols.newInv], ['na', cols.newAcc], ['p', cols.posts]]
      .forEach(function (kc) { unwrite(byWeek[w], kc[1], o[kc[0]]); });
    delete wroteI[w];
  });
  var put = function (w, c, v, store, key, kind) {
    var i = byWeek[w];
    if (i == null || c < 0 || forms[i][c] || v == null) return;
    var cur = vals[i][c];
    var prev = key == null ? store[w] : (store[w] || {})[key];
    var mine = prev != null && Number(cur) === Number(prev);
    var save = function () { if (key == null) store[w] = v; else (store[w] = store[w] || {})[key] = v; };
    if (!cellEmpty_(cur) && Number(cur) === v) { save(); return; }
    if (!(cellEmpty_(cur) || mine)) return;
    vals[i][c] = v;
    dirty[i] = true; dirtyCols[c] = true;
    save(); changed[kind]++;
  };
  // 게시 수는 매일 읽는 90일 안에 다 들어가는 주만 (그 앞 주는 적힌 값 그대로. 캘린더용 예전 영상 때문에 지난 숫자가 바뀌지 않게)
  var postFrom = addDay_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), -80);
  weeks.forEach(function (w) {
    if (gmv[w] != null) put(w, gcol, Math.round(gmv[w] * 100) / 100, wroteG, null, 'gmv');
    // 콘텐츠 게시 수: 콘텐츠 시트에 이 제품 영상이 있으면 그 주 게시 수(없는 주는 0), 없으면 초대장 탭의 게시일
    if (posts && w >= postFrom) put(w, cols.posts, posts[w] || 0, wroteI, 'p', 'posts');
    var s = inv[w];
    if (!s) return;
    put(w, cols.total, s.total, wroteI, 't', 'inv');
    put(w, cols.accepted, s.accepted, wroteI, 'a', 'inv');
    put(w, cols.rate, s.total ? Math.round((s.accepted / s.total) * 10000) / 10000 : null, wroteI, 'r', 'inv');
    put(w, cols.newInv, s.newInv, wroteI, 'ni', 'inv');
    put(w, cols.newAcc, s.newAcc, wroteI, 'na', 'inv');
    if (!posts) put(w, cols.posts, s.posts, wroteI, 'p', 'posts');
  });
  // 바뀐 줄 범위에서 바뀐 열만 한 번에 씀 (수식 칸은 수식 그대로 다시 씀)
  var idx = Object.keys(dirty).map(Number);
  if (idx.length) {
    var lo = Math.min.apply(null, idx), hi = Math.max.apply(null, idx);
    Object.keys(dirtyCols).map(Number).forEach(function (c) {
      t.getRange(b.head + 1 + lo, c + 1, hi - lo + 1, 1).setValues(vals.slice(lo, hi + 1).map(function (r, k) {
        return [forms[lo + k][c] || r[c]];
      }));
    });
    var fmt = { GBP: '[$£]#,##0', EUR: '[$€]#,##0' }[CURRENCY[p.country]];
    if (fmt && dirtyCols[gcol]) t.getRange(b.head + 1 + lo, gcol + 1, hi - lo + 1, 1).setNumberFormat(fmt);
    if (cols.rate >= 0 && dirtyCols[cols.rate]) t.getRange(b.head + 1 + lo, cols.rate + 1, hi - lo + 1, 1).setNumberFormat('0.0%');
  }
  // 글자 정렬·숫자 형식 맞춤: 데이터 줄의 B~K열은 모두 가운데, 초대·수락·신규·게시 수는 1,234, 주간 매출은 나라 통화 형식
  if (usable > 0) {
    t.getRange(b.head + 1, 2, usable, 10).setHorizontalAlignment('center').setVerticalAlignment('middle');
    [cols.total, cols.accepted, cols.newInv, cols.newAcc, cols.posts].forEach(function (c) {
      if (c >= 0) t.getRange(b.head + 1, c + 1, usable, 1).setNumberFormat('#,##0');
    });
    t.getRange(b.head + 1, gcol + 1, usable, 1).setNumberFormat({ GBP: '[$£]#,##0', EUR: '[$€]#,##0' }[CURRENCY[p.country]] || '#,##0');
  }
  var trim = function (m) { var k = {}; Object.keys(m).sort().slice(-24).forEach(function (w) { k[w] = m[w]; }); return k; };
  writeJsonProp_('OPSW_' + p.pid, trim(wroteG));
  writeJsonProp_('OPSI_' + p.pid, trim(wroteI));
  if (add.length || changed.gmv || changed.inv || changed.posts) {
    res.filled.push(label_(p) + ' — 주 ' + add.length + '개 추가' + (inserted ? '(줄 ' + inserted + '개 늘림)' : '') +
      ', 매출 ' + changed.gmv + '칸' + (changed.inv ? ', 초대 ' + changed.inv + '칸' : '') + (changed.posts ? ', 게시 수 ' + changed.posts + '칸' : ''));
  }
}

// 콘텐츠 시트(첫 번째)의 제품 탭 연결. 없으면 기존 탭 양식을 복사해 새 탭을 만듦
function syncContentTabs_(products, res) {
  var id = contentSheetIds_()[0];
  if (!id) return;
  var ss;
  try { ss = SpreadsheetApp.openById(id); } catch (e) { throw new Error('콘텐츠 시트를 열 수 없습니다. ' + NO_ACCESS_()); }
  try { mergeSplitContentTabs_(ss, res); } catch (e) { res.errors.push('콘텐츠 탭 합치기: ' + errMsg_(e)); }
  var map = readJsonProp_('CONTENT_TABS') || {};
  var sheets = ss.getSheets(), byGid = {}, byName = {}, byPid = {}, tpl = null;
  var tz = ss.getSpreadsheetTimeZone();
  sheets.forEach(function (sh) {
    byGid[sh.getSheetId()] = sh;
    byName[normName_(sh.getName())] = sh;
    var t = contentTab_(sh, tz, {});
    if (t.pid && !byPid[t.pid]) byPid[t.pid] = sh;
    if (!tpl && !t.error && sh.getLastColumn() >= 5) tpl = sh;
  });
  var made = false;
  products.forEach(function (p) {
    if (!p.name) return;
    var m = map[p.pid];
    var sh = m && m.id === id && byGid[m.gid];
    if (!sh) sh = byPid[p.pid] || byName[normName_(p.country + p.name)] || (CONTENT_TAB_ALIAS[p.pid] && byName[normName_(CONTENT_TAB_ALIAS[p.pid])]);
    if (!sh) {
      if (!tpl) { res.missing.push(label_(p) + ' (콘텐츠 시트에 복사할 탭 양식이 없음)'); return; }
      var base = (p.country + String(p.name).replace(/\((미국|영국|독일)\)/g, '')).replace(/[\s\[\]\*\?:\/\\]/g, '').slice(0, 90);
      var name = base, k = 2;
      while (ss.getSheetByName(name)) name = base + ' ' + (k++);
      sh = tpl.copyTo(ss).setName(name);
      if (sh.getMaxRows() > 1) sh.getRange(2, 1, sh.getMaxRows() - 1, sh.getMaxColumns()).clearContent();
      byGid[sh.getSheetId()] = sh;
      made = true;
      res.added.push(label_(p) + ' → 콘텐츠 탭 「' + name + '」');
    }
    map[p.pid] = { id: id, gid: sh.getSheetId(), name: sh.getName() };
  });
  writeJsonProp_('CONTENT_TABS', map);
  if (made) contentChanged_(false);
}

// 초대장 탭 자동 찾기: 운영현황 「담당배정」 H열 '운영 시트'(제품 시트 링크) → 그 시트에서 나라에 맞는 '초대' 탭.
// 제품 목록에 초대장 탭이 아직 없고, 예전 수동 연동도 없는 제품만. 1행에 '요청일' 머리글이 있는 탭 하나로 정해질 때만 연결
var OPS_COL_SHEET = 8; // 담당배정 H열 '운영 시트'
function discoverInviteTabs_(o, products, map, res) {
  var manual = {};
  manualInviteLinks_().forEach(function (l) { if (l && l.pid) manual[l.pid] = true; });
  var todo = products.filter(function (p) { return map[p.pid] && !p.sheet && !manual[p.pid]; });
  if (!todo.length) return;
  var last = o.assign.getLastRow();
  var rng = o.assign.getRange(1, OPS_COL_SHEET, last, 1);
  var rich = rng.getRichTextValues(), forms = rng.getFormulas();
  var linkAt = function (row) {
    var r = rich[row - 1] && rich[row - 1][0], url = '';
    if (r) {
      url = r.getLinkUrl() || '';
      if (!url) r.getRuns().some(function (x) { url = x.getLinkUrl() || ''; return !!url; });
    }
    if (!url) { var m = String(forms[row - 1][0] || '').match(/HYPERLINK\(\s*"([^"]+)"/i); if (m) url = m[1]; }
    return sheetIdFrom_(url);
  };
  var opened = {};
  var tabsOf = function (id) {
    if (!(id in opened)) {
      try {
        var ss = SpreadsheetApp.openById(id);
        opened[id] = { ss: ss, tabs: ss.getSheets().filter(function (sh) { return /초대/.test(sh.getName()); }) };
      } catch (e) { opened[id] = null; }
    }
    return opened[id];
  };
  var hasHead = function (sh) {
    var w = Math.min(Math.max(sh.getLastColumn(), 1), 30);
    return sh.getRange(1, 1, 1, w).getValues()[0].some(function (h) { return /요청일/.test(normText_(h)); });
  };
  todo.forEach(function (p) {
    var id = linkAt(map[p.pid].slot);
    if (!id) return;
    var s = tabsOf(id);
    if (!s) { res.missing.push(label_(p) + ' (운영 시트를 열 수 없음)'); return; }
    var c = p.country, kr = COUNTRY_INFO[c].label;
    var want = function (sh) { var n = sh.getName().toUpperCase(); return n.indexOf(c) >= 0 || n.indexOf(kr) >= 0; };
    var cand = s.tabs.filter(want);
    if (!cand.length && s.tabs.length === 1) cand = s.tabs; // 나라별로 따로 만든 제품 시트
    if (cand.length > 1) {
      // 여러 개면 제품 이름 낱말이 들어간 탭
      var words = String(p.name).replace(/\((미국|영국|독일)\)/g, ' ').split(/[\s()\/&,·]+/).filter(function (x) { return x.length >= 2; });
      var named = cand.filter(function (sh) { return words.some(function (wd) { return sh.getName().indexOf(wd) >= 0; }); });
      if (named.length) cand = named;
    }
    cand = cand.filter(hasHead);
    if (cand.length !== 1) {
      if (cand.length > 1) res.missing.push(label_(p) + ' (초대장 탭이 여러 개: ' + cand.map(function (x) { return x.getName(); }).join(', ') + ')');
      return;
    }
    var sh = cand[0];
    var link = { id: id, gid: sh.getSheetId(), name: s.ss.getName(), tab: sh.getName(),
                 url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=' + sh.getSheetId() };
    writeProductSheet_(p.row, link);
    p.sheet = link;
    clearInviteCache_(p.pid);
    clearProductSheetCache_(p.pid);
    res.added.push(label_(p) + ' → 초대장 탭 「' + link.name + ' › ' + link.tab + '」');
  });
}

// 전체 맞추기. opt.only = pid 면 그 제품만, opt.fill=false 면 매출 채우기는 건너뜀
function syncProductSheets_(opt) {
  opt = opt || {};
  _productsCache = null;
  var products = allProducts_().filter(function (p) {
    return (p.status === STATUS.ACTIVE || p.status === STATUS.PENDING) && (!opt.only || p.pid === String(opt.only));
  });
  var res = { added: [], filled: [], missing: [], errors: [] };
  try { syncContentTabs_(products, res); } catch (e) { res.errors.push('콘텐츠 시트: ' + errMsg_(e)); }
  try {
    var o = openOps_();
    var map = opsMatch_(o, products, true, res);
    try { discoverInviteTabs_(o, products, map, res); } catch (e) { res.errors.push('초대장 탭 찾기: ' + errMsg_(e)); }
    if (opt.fill !== false) {
      var tz = ss_().getSpreadsheetTimeZone(), gmv = weeklyGmv_();
      var posts = {};
      try { posts = weeklyPosts_(); } catch (e) { res.errors.push('콘텐츠 게시 수: ' + errMsg_(e)); }
      var info = opsBlocks_(o.track);
      var todo = [];
      products.forEach(function (p) {
        var b = map[p.pid] && info.blocks.filter(function (x) { return x.slot === map[p.pid].slot; })[0];
        if (b) todo.push({ b: b, p: p });
      });
      // 제품 시트 초대장 탭 → 주별 초대 숫자
      var invRef = {}, today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
      inviteLinks_().forEach(function (l) { if (l.invites) invRef[l.pid] = l.invites; });
      // 아래 블록부터: 줄을 넣어도 위쪽 블록 위치는 그대로
      todo.sort(function (a, b) { return b.b.title - a.b.title; }).forEach(function (x) {
        var inv = null, camps = null, raw = null, rawAt = Date.now(), rawVer = cacheVer_('INV_D_' + x.p.pid);
        if (invRef[x.p.pid]) {
          try { inv = inviteWeeks_(readInviteRows_(invRef[x.p.pid]), today); raw = readCampaigns_(invRef[x.p.pid]); camps = groupCampaigns_(raw.campaigns); }
          catch (e) { res.errors.push(label_(x.p) + ' 초대장 탭: ' + errMsg_(e)); }
        }
        try { opsFillBlock_(o, x.b, x.p, gmv[x.p.pid], tz, res, inv, posts[x.p.pid] || null); SpreadsheetApp.flush(); } catch (e) { res.errors.push(label_(x.p) + ': ' + errMsg_(e)); }
        if (camps) { try { opsWriteCampaigns_(o.track, x.b, x.p, camps, res); SpreadsheetApp.flush(); } catch (e) { res.errors.push(label_(x.p) + ' 캠페인: ' + errMsg_(e)); } }
        // 방금 읽은 초대장 목록은 버리지 않고 캐시에 둠 → 정리한 뒤 처음 여는 사람도 기다리지 않음 (그사이 탭이 바뀌었으면 버림)
        var same = raw && rawVer.charAt(0) !== 'w' && cacheVer_('INV_D_' + x.p.pid) === rawVer;
        clearInviteCache_(x.p.pid);
        if (same) { raw.ref = inviteRef_({ invites: invRef[x.p.pid] }); raw.readAt = rawAt; bigCachePut_('INV_D_' + x.p.pid, raw, INVITE_DETAIL_SEC); }
      });
    }
    // 링크용 블록 위치 저장
    var blocks = opsBlocks_(o.track).blocks;
    Object.keys(map).forEach(function (pid) {
      var b = blocks.filter(function (x) { return x.slot === map[pid].slot; })[0];
      if (b) map[pid].row = b.title;
    });
    writeJsonProp_('OPS_SLOTS', map);
  } catch (e) { res.errors.push('운영현황 시트: ' + errMsg_(e)); }
  if (!opt.only) { try { writeContentSummary_(); } catch (e) { res.errors.push(CONTENT_SUMMARY_SHEET + ' 탭: ' + errMsg_(e)); } }
  var tz2 = ss_().getSpreadsheetTimeZone();
  res.at = Utilities.formatDate(new Date(), tz2, 'yyyy-MM-dd HH:mm');
  if (!opt.only) writeJsonProp_('SHEET_SYNC_STATUS', { at: res.at, added: res.added.slice(0, 20), filled: res.filled.length, missing: res.missing, errors: res.errors });
  var msg = [res.added.length ? '연결 ' + res.added.join(', ') : '', res.filled.length ? '매출 ' + res.filled.join(' / ') : '',
             res.missing.length ? '못 찾음 ' + res.missing.join(', ') : '', res.errors.join(' / ')].filter(String).join(' · ');
  if (msg) log_(res.errors.length ? '경고' : '정보', '시트 연동', msg.slice(0, 1000));
  return res;
}

// 완전 삭제한 제품의 운영현황 슬롯 비우기 (담당배정 줄의 입력 칸 + 블록 데이터, 늘린 줄은 되돌림)
function releaseProductSheets_(pid, label) {
  var map = readJsonProp_('OPS_SLOTS') || {};
  var cmap = readJsonProp_('CONTENT_TABS') || {};
  var out = '';
  if (cmap[pid]) { delete cmap[pid]; writeJsonProp_('CONTENT_TABS', cmap); }
  PropertiesService.getScriptProperties().deleteProperty('OPSW_' + pid);
  PropertiesService.getScriptProperties().deleteProperty('OPSI_' + pid);
  var m = map[pid];
  if (!m) return out;
  try {
    var o = openOps_();
    var a = o.assign.getRange(m.slot, 2, 1, 7), f = a.getFormulas()[0];
    f.forEach(function (x, c) { if (!x) o.assign.getRange(m.slot, c + 2).clearContent(); });
    var b = opsBlocks_(o.track).blocks.filter(function (x) { return x.slot === m.slot; })[0];
    if (b) opsClearBlock_(o.track, b, true);
    out = '운영현황 담당배정 ' + m.slot + '행·제품주간트래킹 블록 비움';
  } catch (e) {
    out = '운영현황 시트 정리 실패: ' + errMsg_(e);
    log_('경고', label || pid, out);
  }
  delete map[pid];
  writeJsonProp_('OPS_SLOTS', map);
  return out;
}

// 제품별 연동 시트 링크 { dash, content, ops } (사이트·관리자 화면용, 시트를 열지 않음)
function productLinks_() {
  var ss = ss_(), base = ss.getUrl(), out = {};
  var cmap = readJsonProp_('CONTENT_TABS') || {}, smap = readJsonProp_('OPS_SLOTS') || {}, ref = opsRef_();
  allProducts_().forEach(function (p) {
    var sh = p.tab && ss.getSheetByName(p.tab);
    var c = cmap[p.pid], s = smap[p.pid];
    out[p.pid] = {
      dash: sh ? { url: base + '#gid=' + sh.getSheetId(), name: p.tab } : null,
      content: c ? { url: 'https://docs.google.com/spreadsheets/d/' + c.id + '/edit#gid=' + c.gid, name: c.name } : null,
      ops: s ? { url: opsUrl_(ref, s.row), name: OPS_TRACK_TAB } : null
    };
  });
  return out;
}

// 시트 탭 양식 다시 만들기 (기간을 바꾼 뒤 한 번): 제품 탭 · 전체요약 · 대시보드 · 콘텐츠요약. 편집기에서 실행
function adminRebuildSheets() {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  try {
    _productsCache = null;
    buildProductTabs_();
    buildSummary_();
    buildDashboard_();
    writeContentSummary_();
    removeOldVideoSheet_();
  } finally {
    lock.releaseLock();
  }
  log_('정보', '관리자', me + ' — 시트 탭 양식 다시 만들기 (기간: 당일·7·30일·이번 달·60·90일)');
  return 'ok';
}

// 관리자: 지금 맞추기
function adminSyncSheets() {
  var me = requireAdmin_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.');
  var res;
  try { res = syncProductSheets_({}); } finally { lock.releaseLock(); }
  log_('정보', '관리자', me + ' — 제품 시트 연동 맞추기');
  var d = getAdminData();
  d.syncResult = res;
  return d;
}

// 관리자: 운영현황 시트 바꾸기 (주소에 #gid= 가 있으면 그 탭을 제품주간트래킹으로 씀)
function adminSetOpsSheet(url) {
  var me = requireAdmin_();
  var ref = sheetRefFrom_(url);
  if (!ref.id) throw new Error('구글 시트 주소를 넣어 주세요.');
  var ss;
  try { ss = SpreadsheetApp.openById(ref.id); } catch (e) { throw new Error('운영현황 시트를 열 수 없습니다. ' + NO_ACCESS_()); }
  var track = ss.getSheetByName(OPS_TRACK_TAB) || (ref.gid != null && ss.getSheets().filter(function (x) { return x.getSheetId() === ref.gid; })[0]);
  if (!track || !ss.getSheetByName(OPS_ASSIGN_TAB)) throw new Error('그 시트에 「' + OPS_TRACK_TAB + '」·「' + OPS_ASSIGN_TAB + '」 탭이 있어야 합니다.');
  var o = { id: ss.getId(), gid: track.getSheetId() };
  if (o.id !== opsRef_().id) writeJsonProp_('OPS_SLOTS', {});
  writeJsonProp_('OPS_SHEET', o);
  log_('정보', '관리자', me + ' — 운영현황 시트 변경: ' + ss.getName());
  return getAdminData();
}

// ===== 작은 도우미 함수들 =======================================

// 메뉴에서는 지금 열린 시트, 웹 앱에서는 최초 설정 때 저장한 시트
function ss_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return SpreadsheetApp.openById(id);
}

function ensureToken_() {
  var props = PropertiesService.getScriptProperties();
  var t = props.getProperty('TOKEN');
  if (!t) {
    t = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TOKEN', t);
  }
  return t;
}

function label_(p) {
  return p.country + ' · ' + p.name;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// 날짜 칸 값(날짜 또는 글자)을 'yyyy-MM-dd'로
function dayKey_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  return String(v).trim();
}

// 제품별 가장 최근 데이터 날짜 { pid: 'yyyy-MM-dd' }
function latestByPid_() {
  var ss = ss_();
  var tz = ss.getSpreadsheetTimeZone();
  var sheet = ss.getSheetByName(RAW_SHEET);
  var out = {};
  if (!sheet || sheet.getLastRow() < 2) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues().forEach(function (r) {
    var d = dayKey_(r[0], tz);
    var pid = String(r[3]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!out[pid] || d > out[pid])) out[pid] = d;
  });
  return out;
}

// 틱톡샵 데이터는 하루 늦게 나오므로, 오늘 기준 STALE_DAYS일보다 오래되면 '오래됨'
function isStale_(day) {
  var tz = ss_().getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var diff = (Date.parse(today + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400000;
  return diff > STALE_DAYS;
}
