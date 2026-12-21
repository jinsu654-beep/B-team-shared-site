// Which sheet row is which invited creator? (used by invitations.mjs --sync)
// The team types every invitation into the sheet themselves (담당자 · 요청일 · 마감일 · 캠페인 명 · 제품 구분 · 크리에이터명 · 수락여부),
// so the sync never adds or deletes rows and never rewrites A~E: it only fixes 크리에이터명 (F) for a new nickname,
// 수락여부 (I), and our note in 특이사항 (J) for an account that is gone or a creator no longer in TikTok's list.
// A creator who changed the nickname or whose account is gone keeps the row it has: the team's own cells (GMV, 등급, 특이사항, K~) stay.
// TikTok's list tells them apart in two ways:
//   - the creator number (creator_oec_id) never changes, also without a name. data\invitations\creators-<나라>.json keeps every name seen for it
//   - the order of an invitation's creators never changes: a new name stands where the old one stood
//     (for names that changed before their number was saved, or that the other PC saw)
// Sheet rows: [담당자, 요청일, 마감일, 캠페인 명, 제품 구분, 크리에이터명, GMV, 등급, 수락여부, 특이사항, …]
// TikTok rows: the same, with .id (creator number, may be missing) and .seq (place in TikTok's order); no name = account gone or private

export const GONE = "계정 삭제/비공개 추정";
export const NOT_LISTED = "틱톡 초대 목록에 없음";
export const NO_NAME = "크리에이터 정보 없음(탈퇴/비공개 추정)"; // a new row that never had a name
const NOTES = [GONE, NOT_LISTED, NO_NAME];
const t = (v) => (v || "").trim();

/** 특이사항 with this note at its end (note = "" only takes our notes away). The team's own text stays as it is. */
export function withNote(text, note) {
  let s = t(text);
  for (let again = true; again;) {
    again = false;
    for (const n of NOTES) {
      if (s === n) { s = ""; again = true; }
      else if (s.endsWith(` / ${n}`)) { s = s.slice(0, -(n.length + 3)).trimEnd(); again = true; }
    }
  }
  return note ? (s ? `${s} / ${note}` : note) : s;
}

/**
 * sheet: [{ row, c }] this keyword's rows from top to bottom · rows: TikTok's rows · ids: { number: [names seen, latest last] }
 * → { plan: [{ row, c, to: A~F, acc, note, kind }], add: [TikTok rows not in the sheet: reported, never written], del: [] (always empty), learned: [[number, name]] }
 *   kind: same | renamed | gone | missing (not in TikTok's list any more, or the whole invitation is gone: the row stays, marked)
 *   to: A~E are the sheet's own cells (the team's), F is TikTok's current name
 */
export function matchCreators(sheet, rows, ids = {}) {
  const pair = new Map(), used = new Set(); // sheet item → TikTok row
  const take = (s, w) => { pair.set(s, w); used.add(w); };
  const groups = new Map(); // by 캠페인 명
  const group = (name) => { if (!groups.has(name)) groups.set(name, { s: [], w: [] }); return groups.get(name); };
  for (const s of sheet) group(t(s.c[3])).s.push(s);
  for (const w of rows) group(t(w[3])).w.push(w);
  const del = [], missing = [];

  for (const g of groups.values()) {
    if (!g.w.length) { g.s.forEach((s) => missing.push(s)); continue; } // the whole invitation is gone from TikTok: rows stay, marked
    const name = (s) => t(s.c[5]);
    // 1) the same name
    const byName = new Map(g.w.filter((w) => t(w[5])).map((w) => [t(w[5]), w]));
    const double = new Set();
    for (const s of g.s) {
      const w = name(s) && byName.get(name(s));
      if (!w) continue;
      if (!used.has(w)) take(s, w);
      else double.add(s);
    }
    for (const s of double) pair.set(s, byName.get(name(s))); // the same creator twice (the team's rows): both follow the same 수락여부
    const open = () => g.s.filter((s) => !pair.has(s) && !double.has(s) && name(s)), free = () => g.w.filter((w) => !used.has(w));
    // 2) the creator number seen with this name before
    for (const s of open()) {
      const w = free().find((x) => x.id && (ids[x.id] || []).includes(name(s)));
      if (w) take(s, w);
    }
    // rows already known to be missing from the list stay out of the guesses below
    const known = (s) => t(s.c[9]).endsWith(NOT_LISTED), guess = () => open().filter((s) => !known(s));
    // 3) the same place in the order: between the same two neighbours
    const anchors = g.s.filter((s) => pair.has(s) && !double.has(s)).map((s) => pair.get(s).seq);
    if (guess().length && anchors.every((q, i) => !i || q > anchors[i - 1])) {
      const gaps = new Map();
      let from = -Infinity;
      for (const s of g.s) {
        if (pair.has(s) && !double.has(s)) from = pair.get(s).seq;
        else if (!double.has(s) && name(s) && !known(s)) { if (!gaps.has(from)) gaps.set(from, []); gaps.get(from).push(s); }
      }
      for (const [lo, list] of gaps) {
        const hi = Math.min(...anchors.filter((q) => q > lo), Infinity);
        const here = free().filter((w) => w.seq > lo && w.seq < hi).sort((a, b) => a.seq - b.seq);
        const named = here.filter((w) => t(w[5])), blank = here.filter((w) => !t(w[5]));
        // (a row without a name may already be at the bottom of the tab: it can stand in this gap without belonging to it)
        const pick = here.length === list.length ? here : named.length === list.length ? named : !named.length && blank.length > list.length ? blank.slice(0, list.length) : [];
        pick.forEach((w, i) => take(list[i], w));
      }
    }
    // 4) one left on each side
    {
      const o = guess(), blankRows = g.s.filter((s) => !pair.has(s) && !double.has(s) && !name(s)).length;
      const named = free().filter((w) => t(w[5])), blank = free().filter((w) => !t(w[5]));
      if (o.length === 1 && named.length === 1 && blank.length <= blankRows) take(o[0], named[0]);
      else if (o.length && !named.length && blank.length - blankRows === o.length) o.forEach((s, i) => take(s, blank[i]));
    }
    // 5) rows without a name: they cannot be told apart, so keep 수락여부 the same where possible
    const noName = () => g.s.filter((s) => !pair.has(s) && !double.has(s) && !name(s));
    for (const same of [true, false]) for (const s of noName()) {
      const w = free().find((x) => !t(x[5]) && (!same || t(x[8]) === t(s.c[8])));
      if (w) take(s, w);
    }
    // … and an account that is back takes such a row
    const back = free().filter((w) => t(w[5]));
    if (!guess().length && back.length && back.length <= noName().length) noName().slice(0, back.length).forEach((s, i) => take(s, back[i]));
    for (const s of g.s) if (!pair.has(s) && !double.has(s)) missing.push(s);
  }

  const plan = [], learned = [];
  const gone = new Set(del);
  for (const s of sheet) {
    if (gone.has(s)) continue;
    const w = pair.get(s), was = t(s.c[5]);
    const own = s.c.slice(0, 5).map((v) => v || "");
    if (!w) { // not in the list any more: the row stays as the team wrote it, marked in 특이사항
      plan.push({ ...s, to: [...own, was], acc: t(s.c[8]), note: was ? withNote(s.c[9], NOT_LISTED) : t(s.c[9]), kind: "missing" });
      continue;
    }
    const now = t(w[5]);
    const kind = now && now !== was ? "renamed" : !now && was ? "gone" : "same";
    plan.push({ ...s, to: [...own, now || was], acc: t(w[8]), kind,
      note: now ? withNote(s.c[9], "") : was ? withNote(s.c[9], GONE) : t(s.c[9]) });
    if (w.id && was) learned.push([w.id, was]);
    if (w.id && now && now !== was) learned.push([w.id, now]);
  }
  return { plan, add: rows.filter((w) => !used.has(w)), del, learned };
}
