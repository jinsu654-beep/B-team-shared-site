// The window of 「B팀 관리제품 자동화」 (served by collector/app.mjs)
const KEY = location.hash.slice(1), $ = (id) => document.getElementById(id);
const NAMES = { US: '미국', UK: '영국', DE: '독일', GOOGLE: '구글 시트' }, LOGINS = ['US', 'UK', 'DE', 'GOOGLE'];
const KINDS = [['sales', '매출'], ['content', '콘텐츠'], ['invites', '초대/수락 수']];
const KIND = Object.fromEntries(KINDS), DAYS = ['일', '월', '화', '수', '목', '금', '토'];
let state = null, flash = null, flashAt = 0, busy = '';

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}
const chip = (text, cls = '') => el('span', { class: 'chip ' + cls, text });
const kst = (d) => new Date(new Date(d).getTime() + 9 * 3600e3);   // read with getUTC…
const two = (n) => String(n).padStart(2, '0');
const md = (d) => (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
function when(iso) {
  if (!iso) return '';
  const d = kst(iso), t = kst(Date.now()), same = (a, b) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
  return (same(d, t) ? '오늘' : same(d, new Date(t - 864e5)) ? '어제' : md(d)) + ' ' + two(d.getUTCHours()) + ':' + two(d.getUTCMinutes());
}
const ago = (m) => (m == null ? '기록 없음' : m < 1 ? '방금' : m < 60 ? Math.round(m) + '분 전' : m < 1440 ? Math.round(m / 60) + '시간 전' : Math.round(m / 1440) + '일 전');
const isOn = (p) => Boolean(p) && p.lastPollMinutes != null && p.lastPollMinutes <= 10;
function nextRun(x) {
  if (!x || !x.on || !(x.days || []).length) return '꺼짐';
  const now = kst(Date.now()), [h, m] = x.time.split(':').map(Number);
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getTime() + i * 864e5);
    if (!x.days.includes(d.getUTCDay()) || (i === 0 && now.getUTCHours() * 60 + now.getUTCMinutes() >= h * 60 + m)) continue;
    return (i === 0 ? '오늘' : i === 1 ? '내일' : md(d) + '(' + DAYS[d.getUTCDay()] + ')') + ' ' + x.time;
  }
  return '꺼짐';
}
// { text, cls } of one sign-in on one PC
function signin(p, c) {
  const OK = { text: '연결됨', cls: 'ok' }, LOST = { text: '끊김', cls: 'bad' };
  const g = (p.signin || {})[c], s = (p.collect || {})[c], t = (x) => (x && x.at ? new Date(x.at).getTime() : 0);
  if (c === 'GOOGLE') return !(p.can || []).includes('invites') ? { text: '로그인 안 함', cls: 'warn' } : g && !g.ok ? LOST : OK;
  if (g && t(g) >= t(s)) return g.ok ? OK : LOST;
  if (!s) return { text: '확인 전', cls: '' };
  return s.ok || !/로그인/.test(s.error || '') ? OK : LOST;
}

async function api(url, body) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'x-key': KEY }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error || '프로그램 오류'), { old: r.status === 403 });
  return j;
}
async function act(body, label) {
  if (busy) return;
  busy = label || '처리하는 중…'; flash = null; draw();
  try { const r = await api('/api/do', body); flash = r.text ? { cls: r.ok ? 'ok' : 'bad', text: r.text } : null; }
  catch (e) { flash = { cls: 'bad', text: e.message }; }
  busy = ''; flashAt = Date.now();
  await load();
}
function ask(title, text, yes) {
  const d = $('ask');
  $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-yes').textContent = yes;
  d.returnValue = 'no'; d.showModal();
  return new Promise((ok) => d.addEventListener('close', () => ok(d.returnValue === 'yes'), { once: true }));
}

async function makeMain(name, p) {
  const lost = ['US', 'UK', 'DE'].filter((c) => signin(p, c).cls === 'bad').map((c) => NAMES[c]);
  const warn = [!isOn(p) && '지금 이 컴퓨터는 응답이 없습니다. 켜질 때까지 다른 컴퓨터가 실행합니다.',
    signin(p, 'GOOGLE').cls !== 'ok' && '구글 시트 로그인이 필요합니다. 로그인하기 전에는 이 컴퓨터가 초대/수락 수를 실행하지 못합니다.',
    lost.length && lost.join(' · ') + ' 로그인이 풀려 있습니다.'].filter(Boolean);
  if (await ask(name + ' — 먼저 실행할까요?', '다음 실행부터 매출 · 콘텐츠 · 초대/수락 수 자동화를 이 컴퓨터가 맡습니다. 지금 진행 중인 작업은 하던 컴퓨터가 끝냅니다.'
    + (warn.length ? '\n\n확인할 점: ' + warn.join(' ') : ''), '먼저 실행')) act({ act: 'main', pc: name }, '먼저 실행할 컴퓨터를 바꾸는 중…');
}
async function runNow(kind) {
  const text = { sales: '최근 14일 매출을 다시 읽어 대시보드에 씁니다.', content: '제품별 최근 90일 영상을 다시 읽어 콘텐츠 시트에 씁니다.',
    invites: '초대장 탭을 새로 맞추고 제품주간트래킹에 총 초대수 · 수락수를 씁니다.' }[kind];
  if (await ask(KIND[kind] + ' 자동화를 지금 실행할까요?', text + ' 「먼저 실행」 컴퓨터가 2분 안에 시작합니다.', '지금 실행')) act({ act: 'run', kind }, '실행을 요청하는 중…');
}

function pcCard(name, p) {
  const mine = name === state.pc, on = isOn(p);
  return el('article', { class: 'card pc' + (p.main ? ' main' : ''), 'aria-label': name },
    el('div', { class: 'pc-head' }, el('h3', { text: name }), chip(on ? '켜짐' : '응답 없음', on ? 'ok' : 'bad'), mine ? chip('이 컴퓨터') : null,
      el('span', { class: 'end' }, p.main ? chip('먼저 실행 컴퓨터', 'main')
        : el('button', { class: 'primary', type: 'button', disabled: Boolean(busy), 'aria-label': name + ' 먼저 실행', text: '먼저 실행', onclick: () => makeMain(name, p) }))),
    el('p', { class: 'meta', text: '마지막 확인 ' + ago(p.lastPollMinutes) + (p.ver ? ' · 버전 ' + p.ver : '') }),
    LOGINS.map((c) => {
      const s = signin(p, c), open = mine && state.login && state.login.what === c;
      return el('div', { class: 'row' }, el('span', { class: 'grow', text: NAMES[c] }), open ? chip('로그인 창 열림', 'busy') : chip(s.text, s.cls),
        mine ? el('button', { class: s.cls === 'ok' ? 'ghost' : 'primary', type: 'button', disabled: Boolean(busy || state.login), 'aria-label': NAMES[c] + ' 로그인', text: '로그인',
          onclick: () => act({ act: 'login', what: c }, '로그인 창을 여는 중…') }) : null);
    }),
    mine ? null : el('p', { class: 'meta', text: '로그인은 ' + name + ' 에서 합니다.' }));
}
function autoRow([kind, name]) {
  const st = state.remote.status, x = st.auto.schedule[kind], r = st.auto.runs[kind], req = { sales: st.request, content: st.content, invites: st.invites }[kind];
  const can = Object.entries(st.pcs).filter(([, p]) => isOn(p) && (p.can || []).includes(kind) && (kind !== 'invites' || signin(p, 'GOOGLE').cls === 'ok'));
  const who = (can.find(([, p]) => p.main) || can[0] || [])[0];
  const recent = (q, min) => q && Date.now() - new Date(q.startedAt || q.at).getTime() < min * 60e3;
  const long = kind === 'invites' ? 270 : 150;   // minutes a run may take (same as the site)
  const asked = req && (req.status === 'requested' || req.status === 'started') && recent(req, kind === 'sales' ? 30 : long) ? req : null;
  const going = asked || (r && ((r.status === 'started' && recent(r, long)) || r.status === 'handover') ? r : null);
  // the newest of the scheduled run and the button run
  const last = [r, req].filter((q) => q && q.finishedAt).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))[0];
  const bad = last && (last.status === 'failed' || Object.values(last.result || {}).some((v) => !v.ok));
  const text = !going ? (last ? '마지막 실행 ' + when(last.finishedAt) + (last.pc ? ' · ' + last.pc : '') : '아직 실행 기록 없음')
    : going.status === 'requested' ? '2분 안에 시작합니다' : going.status === 'handover' ? '다른 컴퓨터가 이어받는 중'
      : (going.pc ? going.pc + ' · ' : '') + when(going.startedAt || going.at) + ' 시작';
  return el('div', { class: 'row' },
    el('div', { class: 'grow' }, el('h3', { text: name }), el('div', { class: 'meta', text: '다음 실행 ' + nextRun(x) + (who ? ' · ' + who : '') }),
      !who ? el('div', { class: 'meta badtext', text: kind === 'invites' ? '실행할 컴퓨터가 없습니다. 구글 시트에 로그인해 주세요.' : '켜져 있는 컴퓨터가 없습니다.' }) : null),
    el('div', { class: 'grow' }, going ? chip(going.status === 'requested' ? '기다리는 중' : '실행 중', 'busy') : last ? chip(bad ? '실패' : '완료', bad ? 'bad' : 'ok') : chip('기록 없음'),
      el('div', { class: 'meta', text }), bad && !going && last.note ? el('div', { class: 'meta badtext', text: last.note }) : null),
    el('button', { class: 'ghost', type: 'button', disabled: Boolean(busy || going || !who), 'aria-label': name + ' 지금 실행', text: '지금 실행', onclick: () => runNow(kind) }));
}
function settings() {
  const t = state.task, v = state.version, on = t.state === '켜짐' && t.here, wrong = t.state === '켜짐' && !t.here, wait = t.state === '확인 중';
  return [
    el('div', { class: 'row' }, el('div', { class: 'grow' }, el('h3', { text: '자동 실행' }),
        el('div', { class: 'meta' + (wrong ? ' badtext' : ''), text: wrong ? '다른 폴더의 프로그램이 등록되어 있습니다. 「켜기」를 누르면 이 폴더로 바꿉니다.' : '2분마다 일정과 요청을 확인합니다. 이 창을 닫아도 계속됩니다.' })),
      chip(wrong ? '다른 폴더' : t.state, on ? 'ok' : wait ? '' : 'bad'),
      wait ? null : el('button', { class: on ? 'ghost' : 'primary', type: 'button', disabled: Boolean(busy), text: on ? '끄기' : '켜기', 'aria-label': '자동 실행 ' + (on ? '끄기' : '켜기'), onclick: async () => {
        if (on && !(await ask('이 컴퓨터의 자동 실행을 끌까요?', '이 컴퓨터는 자동화를 하지 않습니다. 다른 컴퓨터가 켜져 있으면 그 컴퓨터가 맡습니다.', '끄기'))) return;
        act({ act: 'task', on: !on }, '자동 실행을 바꾸는 중…');
      } })),
    el('div', { class: 'row' }, el('div', { class: 'grow' }, el('h3', { text: '프로그램 버전' }),
        el('div', { class: 'meta', text: (v.now || '알 수 없음') + (v.behind > 0 ? ' · 새 버전이 있습니다' : v.behind === 0 ? ' · 최신' : '') })),
      el('button', { class: v.behind > 0 ? 'primary' : 'ghost', type: 'button', disabled: Boolean(busy), 'aria-label': '새 버전 받기', text: '새 버전 받기', onclick: () => act({ act: 'update' }, '새 버전을 받는 중…') })),
    el('div', { class: 'row' }, el('div', { class: 'grow' }, el('h3', { text: '기록 폴더' }), el('div', { class: 'meta', text: '수집 기록과 파일이 있는 폴더를 엽니다.' })),
      el('button', { class: 'ghost', type: 'button', disabled: Boolean(busy), 'aria-label': '기록 폴더 열기', text: '폴더 열기', onclick: () => act({ act: 'open', what: 'folder' }, '여는 중…') })),
  ];
}
function notes() {
  const st = state.remote && state.remote.status, out = [];
  if (busy) out.push(['', busy]);
  if (flash) out.push([flash.cls, flash.text]);
  if (state.error) out.push(['bad', '사이트와 연결하지 못했습니다: ' + state.error]);
  if (!st) return out;
  const pcs = Object.entries(st.pcs), on = pcs.filter(([, p]) => isOn(p)), main = pcs.find(([, p]) => p.main);
  for (const h of st.handover || []) {
    if (h.status !== 'requested' && h.status !== 'started') continue;
    out.push(['', h.countries.map((c) => NAMES[c]).join(' · ') + ' ' + KIND[h.kind] + ': ' + h.from + ' 로그인이 풀려 ' + (h.pc ? h.pc + ' 가 이어받는 중입니다.' : '다른 컴퓨터가 곧 이어받습니다.')]);
  }
  if (main && !isOn(main[1])) out.push(['warn', '먼저 실행하는 ' + main[0] + ' 가 응답하지 않습니다.' + (on.length ? ' 켜져 있는 ' + on[0][0] + ' 가 대신 실행합니다.' : '')]);
  if (new Set(on.map(([, p]) => p.ver || '')).size > 1) out.push(['warn', '두 컴퓨터의 프로그램 버전이 다릅니다. 각 컴퓨터에서 「새 버전 받기」를 눌러 주세요.']);
  if (!Object.hasOwn(st.pcs, state.pc)) out.push(['warn', '이 컴퓨터가 아직 사이트에 연결되지 않았습니다. 아래에서 자동 실행을 켜 주세요.']);
  return out;
}
function draw() {
  if (!state) return;
  const st = state.remote && state.remote.status, focus = document.activeElement && document.activeElement.getAttribute('aria-label');
  $('notice').replaceChildren(...notes().map(([c, t]) => el('div', { class: 'note ' + c, text: t })));
  $('sub').textContent = '이 컴퓨터: ' + (state.pc || '알 수 없음') + (state.working.length ? ' · ' + state.working.map((k) => KIND[k]).join(', ') + ' 실행 중' : '');
  $('check').disabled = Boolean(busy || state.working.length || state.login);
  if (st) {
    $('pcs').replaceChildren(...Object.entries(st.pcs).sort((a, b) => a[0].localeCompare(b[0])).map(([n, p]) => pcCard(n, p)));
    $('autos').replaceChildren(...KINDS.map(autoRow));
  } else {
    $('pcs').replaceChildren(el('p', { class: 'meta', text: state.error ? '연결되면 표시됩니다.' : '컴퓨터 상태를 불러오는 중…' }));
    $('autos').replaceChildren(el('p', { class: 'meta', text: state.error ? '연결되면 표시됩니다.' : '불러오는 중…' }));
  }
  $('settings').replaceChildren(...settings());
  const log = $('log'), text = state.lines.join('\n') || '아직 기록이 없습니다.';
  if (log.textContent !== text) { log.textContent = text; log.scrollTop = log.scrollHeight; }
  if (focus) [...document.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label') === focus)?.focus();
}
// drawn again only when something changed, so the keyboard focus and text selection stay
let shown = '', timer = 0, misses = 0;
async function load() {
  clearTimeout(timer);
  try {
    state = await api('/api/state');
    misses = 0;
    if (state.message) { flash = { cls: state.message.ok ? 'ok' : 'bad', text: state.message.text }; flashAt = Date.now(); }
    if (flash && Date.now() - flashAt > (flash.cls === 'ok' ? 20e3 : 60e3)) flash = null;
    const sig = JSON.stringify([state, flash, busy, Math.floor(Date.now() / 60e3)]);
    if (sig !== shown) { shown = sig; draw(); }
  } catch (e) {
    // a few misses are normal while it starts again after an update
    if (e.old || ++misses >= 5) { $('notice').replaceChildren(el('div', { class: 'note bad', text: e.old ? e.message : '프로그램이 꺼졌습니다. 이 창을 닫고 바탕화면 아이콘으로 다시 열어 주세요.' })); shown = ''; }
    if (e.old) return;
  }
  timer = setTimeout(load, state && state.remote ? 4000 : 1500);
}
$('check').addEventListener('click', () => act({ act: 'check' }, '이 컴퓨터의 로그인을 확인하는 중… (1분쯤)'));
$('site').addEventListener('click', () => act({ act: 'open', what: 'site' }, '여는 중…'));
load();
