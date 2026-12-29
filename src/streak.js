/* Bloomi – Chuỗi ngày học (streak).
 * Nguồn dữ liệu: các bản ghi học tập đã có (việc đã tích xong, phiên Pomodoro).
 * Mỗi bản ghi chỉ được ghi nhận một lần (theo id), mỗi ngày chỉ tính một lần.
 * Ngày tính theo giờ Việt Nam (Asia/Ho_Chi_Minh, UTC+7, không có giờ mùa hè). */
(function (root) {
  "use strict";
  const MIN_SESSION = 10;                       // phút tối thiểu của một phiên chưa hoàn thành để được tính
  const MILESTONES = [
    { d: 3, deco: "scarecrow", name: "Bù nhìn rơm" },
    { d: 7, deco: "kite", name: "Cánh diều" },
    { d: 14, deco: "stork", name: "Cánh cò trắng" },
    { d: 30, deco: "hat", name: "Nón lá" },
    { d: 60, deco: "buffalo", name: "Chú trâu" },
    { d: 100, deco: "bamboo", name: "Lũy tre làng" }
  ];
  const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const vnDate = (d = new Date()) => new Date(d.getTime() + 7 * 36e5).toISOString().slice(0, 10);
  const shift = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const obj = v => (v && typeof v === "object" && !Array.isArray(v)) ? v : {};

  function ensure(S, today) {
    const L = S.learn = obj(S.learn);
    L.days = obj(L.days); L.seen = obj(L.seen); L.awards = obj(L.awards);
    if (isDate(today)) {
      Object.keys(L.days).forEach(d => { if (!isDate(d) || d > today) delete L.days[d]; });
    }
    L.best = Math.max(0, Math.floor(+L.best || 0));
    return L;
  }
  const qualifies = s => !!s && isDate(s.date) && (s.completed === true || (+s.actual || 0) >= MIN_SESSION);
  function add(L, d, kind, mins) {
    const e = L.days[d] = obj(L.days[d]);
    e[kind] = (+e[kind] || 0) + 1;
    if (mins) e.m = (+e.m || 0) + Math.max(0, Math.round(mins));
  }

  /* Ghi nhận bản ghi học tập mới. Trả về true nếu dữ liệu thay đổi.
   * Lần chạy đầu (chưa có L.v): việc đã xong trước đây được tính vào đúng ngày của việc. */
  function capture(S, today) {
    const L = ensure(S, today), first = !L.v;
    let changed = false;
    (Array.isArray(S.tasks) ? S.tasks : []).forEach(t => {
      if (!t || !t.done || !t.id || L.seen["t" + t.id]) return;
      const d = first && isDate(t.date) && t.date <= today ? t.date : today;
      add(L, d, "t", 0); L.seen["t" + t.id] = 1; changed = true;
    });
    (Array.isArray(S.sessions) ? S.sessions : []).forEach(s => {
      if (!qualifies(s) || !s.id || L.seen["s" + s.id]) return;
      const d = first && isDate(s.date) && s.date <= today ? s.date : today;
      add(L, d, "s", s.actual); L.seen["s" + s.id] = 1; changed = true;
    });
    if (first) { L.v = 1; changed = true; }
    return changed;
  }

  function stats(S, today) {
    const L = ensure(S, today);
    const days = Object.keys(L.days).filter(d => isDate(d) && d <= today).sort();
    const set = new Set(days);
    let cur = 0, p = set.has(today) ? today : shift(today, -1);
    while (set.has(p)) { cur++; p = shift(p, -1); }
    let longest = 0, run = 0, prev = "";
    days.forEach(d => { run = prev && shift(prev, 1) === d ? run + 1 : 1; prev = d; if (run > longest) longest = run; });
    const validBest = Math.min(L.best, days.length);
    return { current: cur, longest: Math.max(longest, validBest), total: days.length, today: set.has(today), set, days: L.days };
  }

  /* Cập nhật kỷ lục và mốc thưởng; trả về danh sách mốc mới đạt (mỗi mốc chỉ thưởng một lần). */
  function award(S, st, nowIso) {
    const L = ensure(S), fresh = [];
    if (L.best > st.longest) L.best = st.longest;
    if (st.longest > L.best) L.best = st.longest;
    Object.keys(L.awards).forEach(k => { if (+k > st.longest) delete L.awards[k]; });
    MILESTONES.forEach(m => { if (L.best >= m.d && !L.awards[m.d]) { L.awards[m.d] = nowIso; fresh.push(m); } });
    return fresh;
  }

  /* Hợp nhất dữ liệu chỉ-thêm từ bản cũ (prev) vào bản mới nhận (S) để không mất ngày học khi đồng bộ nhiều thiết bị. */
  function merge(S, prev) {
    if (!prev || !prev.learn) return false;
    const L = ensure(S), P = ensure({ learn: JSON.parse(JSON.stringify(prev.learn)) });
    let changed = false;
    Object.keys(P.days).forEach(d => {
      if (!isDate(d)) return;
      const a = obj(L.days[d]), b = P.days[d];
      ["t", "s", "m"].forEach(k => { if ((+b[k] || 0) > (+a[k] || 0)) { a[k] = +b[k]; changed = true; } });
      L.days[d] = a;
    });
    Object.keys(P.seen).forEach(k => { if (!L.seen[k]) { L.seen[k] = 1; changed = true; } });
    Object.keys(P.awards).forEach(k => { if (!L.awards[k] || P.awards[k] < L.awards[k]) { L.awards[k] = P.awards[k]; changed = true; } });
    if (P.best > L.best) { L.best = P.best; changed = true; }
    if (P.v && !L.v) { L.v = P.v; changed = true; }
    return changed;
  }

  /* Lịch tháng hiện tại (thứ Hai đầu tuần). */
  function monthCells(today) {
    const first = today.slice(0, 8) + "01", dow = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7;
    const cells = [];
    for (let i = 0; i < dow; i++) cells.push(null);
    for (let d = first; d.slice(0, 7) === today.slice(0, 7); d = shift(d, 1)) cells.push(d);
    return cells;
  }

  function sectionHTML(st, today, S, decoSVG) {
    const L = ensure(S), next = MILESTONES.find(m => st.longest < m.d);
    const cells = monthCells(today).map(d => {
      if (!d) return `<span class="cal-d empty" aria-hidden="true"></span>`;
      const on = st.set.has(d), e = st.days[d] || {};
      const tip = on ? `${+d.slice(8)}/${+d.slice(5, 7)}: ${e.t || 0} việc xong, ${e.s || 0} phiên học${e.m ? `, ${e.m} phút` : ""}` : `${+d.slice(8)}/${+d.slice(5, 7)}: chưa có hoạt động học`;
      return `<span class="cal-d${on ? " on" : ""}${d === today ? " today" : ""}${d > today ? " future" : ""}" title="${tip}" aria-label="${tip}">${+d.slice(8)}</span>`;
    }).join("");
    const ms = MILESTONES.map(m => {
      const got = L.awards[m.d];
      return `<li class="ms${got ? " got" : ""}"><span class="ms-ic" aria-hidden="true">${decoSVG ? decoSVG(m.deco) : ""}</span><div><b>${m.d} ngày</b><span class="small mut">${got ? `Đã mở: ${m.name}` : `Phần thưởng: ${m.name}`}</span></div></li>`;
    }).join("");
    return `<section class="sec streak"><h2>Chuỗi ngày học</h2>
      <dl class="facts"><div><dt>Chuỗi hiện tại</dt><dd>${st.current} ngày</dd></div><div><dt>Chuỗi dài nhất</dt><dd>${st.longest} ngày</dd></div><div><dt>Tổng số ngày học</dt><dd>${st.total}</dd></div></dl>
      <p class="small mut">${st.today ? "Hôm nay đã được tính. Giỏi lắm!" : st.current ? "Hoàn thành một việc hoặc một phiên Pomodoro hôm nay để giữ chuỗi." : "Hoàn thành một việc hoặc một phiên Pomodoro (từ 10 phút) để bắt đầu chuỗi."} Chỉ mở web thì chưa được tính.${next ? ` Mốc tiếp theo: ${next.d} ngày.` : ""}</p>
      <div class="cal" role="group" aria-label="Lịch học tháng ${+today.slice(5, 7)}/${today.slice(0, 4)}"><span class="cal-h">T2</span><span class="cal-h">T3</span><span class="cal-h">T4</span><span class="cal-h">T5</span><span class="cal-h">T6</span><span class="cal-h">T7</span><span class="cal-h">CN</span>${cells}</div>
      <h3 class="small" style="margin-top:14px">Mốc thành tích</h3><ol class="mslist">${ms}</ol></section>`;
  }

  const API = { MIN_SESSION, MILESTONES, vnDate, shift, isDate, ensure, capture, stats, award, merge, monthCells, sectionHTML };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BloomiStreak = API;
})(typeof window !== "undefined" ? window : this);
