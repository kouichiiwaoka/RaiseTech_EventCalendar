// イベントカレンダー 静的デモ（画面設計書 第4章〜第9章）
// 予定はすべて架空。サーバーには接続せず、ブラウザのメモリ上だけで動く（再読み込みで初期状態に戻る）。

"use strict";

// ===== 日付の小道具 =====
const WD = "日月火水木金土";
const HOUR_PX = 48; // 時間軸 1時間あたり48px（画面設計書 4.3）
const DAY_MS = 864e5;

function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function sameDay(a, b) { return startOfDay(a).getTime() === startOfDay(b).getTime(); }
function startOfWeek(d) { const s = startOfDay(d); return addDays(s, -s.getDay()); }
function pad(n) { return String(n).padStart(2, "0"); }
function hm(d) { return `${d.getHours()}:${pad(d.getMinutes())}`; }
function md(d) { return `${d.getMonth() + 1}月${d.getDate()}日（${WD[d.getDay()]}）`; }
function ymd(d) { return `${d.getFullYear()}年${md(d)}`; }
function mdShort(d) { return `${d.getMonth() + 1}月${d.getDate()}日`; }
function toDateInput(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function toTimeInput(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fromInputs(date, time = "00:00") { return date ? new Date(`${date}T${time || "00:00"}`) : null; }
function T(s) { return new Date(s.length === 10 ? s + "T00:00" : s); }

// ===== DOMの小道具 =====
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function btn(label, cls, onClick) {
  const b = el("button", "btn" + (cls ? " " + cls : ""), label);
  b.type = "button";
  if (onClick) b.addEventListener("click", onClick);
  return b;
}
function dot(color) { return el("i", `dot ${color}`); }

// ===== カテゴリ（色名は画面設計書 4.4） =====
const COLORS = [
  ["red", "赤"], ["orange", "オレンジ"], ["green", "緑"], ["teal", "青緑"],
  ["blue", "青"], ["indigo", "藍"], ["purple", "紫"], ["pink", "ピンク"],
];
let catSeq = 1;
const categories = [];
function addCategory(name, color) { const c = { id: catSeq++, name, color }; categories.push(c); return c; }
const C = {
  work: addCategory("仕事", "blue"),
  private: addCategory("プライベート", "pink"),
  license: addCategory("資格", "teal"),
  study: addCategory("学習", "purple"),
  health: addCategory("健康", "green"),
  travel: addCategory("旅行", "orange"),
  company: addCategory("会社行事", "red"),
  friend: addCategory("友人", "indigo"),
};
const NO_CATEGORY = { name: "カテゴリ未設定", color: "gray" };
function categoryOf(catId) { return categories.find((c) => c.id === catId) || NO_CATEGORY; }

// ===== 予定データ =====
// 1件の予定 = 繰り返しの規則を持つ「シリーズ」。単発の予定は freq: "none"。
//   s, e      : 初回の開始・終了（終日は e を最終日の翌日0時にし、終了を含まない扱いにそろえる）
//   rule      : { freq: none|daily|weekly|monthly|yearly, days: [曜日], until: Date, count: 数 }
//   ex[key]   : 回ごとの例外。key は本来の開始時刻。ov = この回のみの変更、deletedAt = この回のみ削除
//   deletedAt : 予定全体の削除日時（ゴミ箱）
let seriesSeq = 1;
const series = [];
function addSeries(o) {
  const sr = {
    id: seriesSeq++,
    title: o.title,
    catId: o.catId ?? null,
    allDay: !!o.allDay,
    s: o.s,
    e: o.e,
    rule: o.rule || { freq: "none" },
    note: o.note || "",
    ex: {},
    deletedAt: o.deletedAt || null,
    catLost: false,
  };
  series.push(sr);
  return sr;
}
function allDaySeries(title, cat, first, last, note) {
  return addSeries({ title, catId: cat.id, allDay: true, s: T(first), e: addDays(T(last), 1), note });
}

// 初期データ（架空）
allDaySeries("出張", C.work, "2026-12-01", "2026-12-02", "大阪支社へ訪問");
allDaySeries("資格試験の申込締切", C.license, "2026-12-03", "2026-12-03");
addSeries({ title: "歯医者", catId: C.private.id, s: T("2026-12-03T10:00"), e: T("2026-12-03T11:00"),
  rule: { freq: "weekly", days: [4], count: 3 }, note: "定期検診" });
const meeting = addSeries({ title: "定例会議", catId: C.work.id, s: T("2026-12-03T15:00"), e: T("2026-12-03T16:00"),
  rule: { freq: "weekly", days: [4], until: T("2026-12-31") }, note: "週次の進捗共有\n資料は前日までに共有する" });
// 12/10 の回だけ 16:00〜17:00 に変更済み
meeting.ex[T("2026-12-10T15:00").getTime()] = { ov: { s: T("2026-12-10T16:00"), e: T("2026-12-10T17:00") } };
addSeries({ title: "設計レビュー", catId: C.work.id, s: T("2026-12-03T15:30"), e: T("2026-12-03T17:00") });
addSeries({ title: "書類の提出", catId: C.work.id, s: T("2026-12-03T17:00"), e: T("2026-12-03T17:30") });
addSeries({ title: "買い物", s: T("2026-12-03T19:00"), e: T("2026-12-03T20:00") });
addSeries({ title: "ジム", catId: C.health.id, s: T("2026-12-04T07:00"), e: T("2026-12-04T08:30"),
  rule: { freq: "weekly", days: [5] } });
addSeries({ title: "夜行バス", s: T("2026-12-05T22:00"), e: T("2026-12-06T06:00") });
const english = addSeries({ title: "英語学習", catId: C.study.id, s: T("2026-12-01T20:00"), e: T("2026-12-01T21:00"),
  rule: { freq: "weekly", days: [2], until: T("2026-12-22") } });
// 12/15 の回だけ削除済み（ゴミ箱にある）
english.ex[T("2026-12-15T20:00").getTime()] = { deletedAt: T("2026-12-02T21:00") };
allDaySeries("友人と旅行", C.travel, "2026-12-12", "2026-12-13", "箱根");
addSeries({ title: "忘年会", catId: C.company.id, s: T("2026-12-18T18:30"), e: T("2026-12-18T21:00") });
addSeries({ title: "クリスマス会", catId: C.friend.id, s: T("2026-12-24T19:00"), e: T("2026-12-24T22:00") });
allDaySeries("仕事納め", C.company, "2026-12-28", "2026-12-28");
allDaySeries("大掃除", C.private, "2026-12-31", "2026-12-31");
// ゴミ箱にある予定
addSeries({ title: "美容院", catId: C.private.id, s: T("2026-12-05T14:00"), e: T("2026-12-05T15:00"),
  deletedAt: T("2026-12-01T09:30") });

// ===== 繰り返しの展開 =====
function* generate(sr) {
  const s0 = sr.s, r = sr.rule;
  const at = (y, mo, d) => new Date(y, mo, d, s0.getHours(), s0.getMinutes());
  const Y = s0.getFullYear(), M = s0.getMonth(), D = s0.getDate();
  if (r.freq === "none") { yield s0; return; }
  if (r.freq === "daily") for (let i = 0; ; i++) yield at(Y, M, D + i);
  if (r.freq === "weekly") {
    const ws = startOfWeek(s0);
    const days = [...r.days].sort((a, b) => a - b);
    for (let w = 0; ; w++) {
      for (const d of days) {
        const t = at(ws.getFullYear(), ws.getMonth(), ws.getDate() + w * 7 + d);
        if (t >= s0) yield t;
      }
    }
  }
  if (r.freq === "monthly") {
    for (let i = 0; i < 1200; i++) { const t = at(Y, M + i, D); if (t.getDate() === D) yield t; } // 31日がない月は飛ばす
  }
  if (r.freq === "yearly") {
    for (let i = 0; i < 100; i++) { const t = at(Y + i, M, D); if (t.getMonth() === M) yield t; } // 2/29は閏年のみ
  }
}

// 予定 sr の各回を列挙する（回ごとの変更を反映。削除済みの回は includeDeleted のときだけ）
function occurrencesOf(sr, until, { includeDeleted = false } = {}) {
  const out = [];
  const dur = sr.e - sr.s;
  const r = sr.rule;
  let n = 0;
  for (const start of generate(sr)) {
    if (start >= until) break;
    if (r.until && startOfDay(start) > r.until) break;
    if (r.count && n >= r.count) break;
    n++;
    const key = start.getTime();
    const x = sr.ex[key];
    if (x?.deletedAt && !includeDeleted) continue;
    const o = { sr, key, title: sr.title, catId: sr.catId, allDay: sr.allDay, s: start, e: new Date(key + dur), note: sr.note, modified: false };
    if (x?.ov) { Object.assign(o, x.ov); o.modified = true; }
    out.push(o);
  }
  return out;
}

// [from, to) の期間に重なる、表示する予定の各回
function eventsIn(from, to) {
  return series.filter((sr) => !sr.deletedAt)
    .flatMap((sr) => occurrencesOf(sr, addDays(to, 62)))
    .filter((o) => o.s < to && o.e > from)
    .map((o) => ({ ...o, category: categoryOf(o.catId) }));
}
function isBar(o) { return o.allDay; }

// ===== 表示用の文言 =====
function whenText(o) {
  if (o.allDay) {
    const last = addDays(o.e, -1);
    return sameDay(o.s, last) ? `${ymd(o.s)} 終日` : `${md(o.s)}〜${md(last)} 終日`;
  }
  return sameDay(o.s, o.e)
    ? `${ymd(o.s)} ${hm(o.s)}〜${hm(o.e)}`
    : `${ymd(o.s)} ${hm(o.s)}〜${md(o.e)} ${hm(o.e)}`;
}
function ruleText(sr) {
  const r = sr.rule;
  const base = {
    daily: "毎日",
    weekly: "毎週 " + [...r.days].sort((a, b) => a - b).map((d) => WD[d] + "曜日").join("・"),
    monthly: `毎月 ${sr.s.getDate()}日`,
    yearly: `毎年 ${mdShort(sr.s)}`,
  }[r.freq];
  const end = r.until ? `（${mdShort(r.until)}まで）` : r.count ? `（${r.count}回）` : "";
  return base + end;
}
const isRecurring = (sr) => sr.rule.freq !== "none";

// ===== 状態と描画 =====
const state = { view: "month", base: startOfDay(new Date()) };
const $view = document.getElementById("view");

function render() {
  document.querySelectorAll("[data-view]").forEach((b) => {
    const on = b.dataset.view === state.view;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", on);
  });
  if (state.view === "month") renderMonth();
  else renderTimeGrid(state.view === "week" ? 7 : 1);
}
function goDay(d) { state.view = "day"; state.base = startOfDay(d); render(); }

// 表示中の期間 [from, to)
function currentPeriod() {
  const b = state.base;
  if (state.view === "month") return [new Date(b.getFullYear(), b.getMonth(), 1), new Date(b.getFullYear(), b.getMonth() + 1, 1)];
  if (state.view === "week") { const s = startOfWeek(b); return [s, addDays(s, 7)]; }
  return [b, addDays(b, 1)];
}

// 次の正時から1時間（23時台は 23:00〜翌0:00）（画面設計書 4.2）
function nextHourRange(day) {
  const h = new Date().getHours();
  const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h === 23 ? 23 : h + 1);
  return { s, e: new Date(s.getTime() + 36e5) };
}

// 予定の要素（帯 or 色の印）
function eventEl(o, day, { bar }) {
  const a = el("button");
  a.type = "button";
  const cont = o.s < startOfDay(day); // 初日以外
  if (bar) {
    a.className = `ev bar ${o.category.color}`;
    a.textContent = (cont ? "（続き）" : "") + o.title;
  } else {
    a.className = "ev";
    a.append(dot(o.category.color), cont ? `（続き）${o.title}` : `${hm(o.s)} ${o.title}`);
  }
  a.addEventListener("click", (ev) => { ev.stopPropagation(); openDetail(o); });
  return a;
}

// ----- 月表示（画面設計書 4.2） -----
function renderMonth() {
  const b = state.base;
  document.getElementById("period").textContent = `${b.getFullYear()}年${b.getMonth() + 1}月`;

  const first = new Date(b.getFullYear(), b.getMonth(), 1);
  const last = new Date(b.getFullYear(), b.getMonth() + 1, 0);
  const gridStart = startOfWeek(first);
  const gridEnd = addDays(startOfWeek(last), 7);

  const wrap = el("div", "month");
  wrap.innerHTML = `<div class="weekdays">${[...WD].map((w, i) =>
    `<div class="${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("")}</div>`;
  const grid = el("div", "grid");

  for (let d = gridStart; d < gridEnd; d = addDays(d, 1)) {
    const day = d;
    const cell = el("div", "day");
    if (d.getMonth() !== b.getMonth()) cell.classList.add("other");
    if (sameDay(d, new Date())) cell.classList.add("today");
    // 空いている部分を押すと、その日の予定を追加
    cell.addEventListener("click", (ev) => {
      if (ev.target === cell) openForm({ mode: "add", init: { ...nextHourRange(day), allDay: false } });
    });

    const date = el("button", "date", d.getDate());
    date.type = "button";
    date.addEventListener("click", () => goDay(day));
    cell.append(date);

    // 並び順：終日・複数日 → 時刻付き（開始順）
    const list = eventsIn(d, addDays(d, 1)).sort((x, y) => (isBar(y) - isBar(x)) || (x.s - y.s));
    list.slice(0, 3).forEach((o) => cell.append(eventEl(o, d, { bar: isBar(o) })));
    if (list.length > 3) {
      const more = el("button", "more", `他${list.length - 3}件`);
      more.type = "button";
      more.addEventListener("click", () => goDay(day));
      cell.append(more);
    }
    grid.append(cell);
  }
  wrap.append(grid);
  $view.replaceChildren(wrap);
}

// ----- 週表示・日表示（画面設計書 4.3） -----
function renderTimeGrid(n) {
  const [from, to] = currentPeriod();
  const days = Array.from({ length: n }, (_, i) => addDays(from, i));
  const lastDay = days[n - 1];

  document.getElementById("period").textContent = n === 7
    ? `${from.getFullYear()}年${mdShort(from)}〜${lastDay.getMonth() === from.getMonth() ? "" : lastDay.getMonth() + 1 + "月"}${lastDay.getDate()}日`
    : ymd(from);

  const wrap = el("div", "tg");
  wrap.style.setProperty("--cols", n);

  // 列の見出し
  const head = el("div", "tg-row tg-head");
  head.append(el("div"));
  for (const d of days) {
    const h = el(n === 7 ? "button" : "div", "tg-dayhead" + (sameDay(d, new Date()) ? " today" : ""));
    h.innerHTML = `<span class="wd">${WD[d.getDay()]}</span><span class="num">${d.getDate()}</span>`;
    if (n === 7) { h.type = "button"; h.addEventListener("click", () => goDay(d)); }
    head.append(h);
  }

  // 終日欄：複数日は列をまたぐ帯
  const allday = el("div", "tg-row tg-allday");
  allday.append(el("div", "tg-label", "終日"));
  const lanes = el("div", "tg-lanes");
  const used = [];
  eventsIn(from, to).filter(isBar).sort((x, y) => x.s - y.s).forEach((o) => {
    const c0 = Math.max(0, Math.round((startOfDay(o.s) - from) / DAY_MS));
    const c1 = Math.min(n, Math.round((o.e - from) / DAY_MS));
    let lane = 0;
    while (used[lane] && [...Array(c1 - c0)].some((_, k) => used[lane].has(c0 + k))) lane++;
    used[lane] ??= new Set();
    for (let k = c0; k < c1; k++) used[lane].add(k);
    const a = eventEl(o, days[c0], { bar: true });
    a.style.gridColumn = `${c0 + 1} / ${c1 + 1}`;
    a.style.gridRow = lane + 1;
    lanes.append(a);
  });
  // 終日欄の空いている部分を押すと、その日の終日予定を追加
  lanes.addEventListener("click", (ev) => {
    if (ev.target !== lanes) return;
    const rect = lanes.getBoundingClientRect();
    const c = Math.min(n - 1, Math.floor((ev.clientX - rect.left) / rect.width * n));
    openForm({ mode: "add", init: { s: days[c], e: addDays(days[c], 1), allDay: true } });
  });
  allday.append(lanes);

  // 時間軸
  const scroll = el("div", "tg-scroll");
  const body = el("div", "tg-row tg-body");
  body.style.height = `${24 * HOUR_PX}px`;
  const axis = el("div", "tg-axis");
  for (let h = 1; h < 24; h++) {
    const t = el("span", null, `${h}:00`);
    t.style.top = `${h * HOUR_PX}px`;
    axis.append(t);
  }
  body.append(axis);

  for (const d of days) {
    const col = el("div", "tg-col");
    const dEnd = addDays(d, 1);

    // 空いている時間帯を押すと、30分単位に切り捨てた時刻から1時間の予定を追加
    col.addEventListener("click", (ev) => {
      if (ev.target !== col) return;
      const min = Math.floor(ev.offsetY / HOUR_PX * 2) * 30;
      const s = new Date(d.getTime() + min * 60000);
      openForm({ mode: "add", init: { s, e: new Date(s.getTime() + 36e5), allDay: false } });
    });

    // 日ごとに切り分けた区間（日をまたぐ予定は分割する）
    const segs = eventsIn(d, dEnd).filter((o) => !isBar(o))
      .map((o) => ({ o, s: Math.max(o.s, d), t: Math.min(o.e, dEnd) }))
      .sort((x, y) => x.s - y.s || y.t - x.t);
    layoutOverlaps(segs);

    for (const g of segs) {
      const top = (g.s - d) / 36e5 * HOUR_PX;
      const h = Math.max((g.t - g.s) / 36e5 * HOUR_PX, 18);
      const a = el("button", `tg-ev ${g.o.category.color}`);
      a.type = "button";
      a.style.top = `${top}px`;
      a.style.height = `${h - 2}px`;
      a.style.left = `${(g.col / g.cols) * 100}%`;
      a.style.width = `calc(${100 / g.cols}% - 4px)`;
      a.append(el("b", null, g.o.title), el("span", null, `${hm(g.o.s)}〜${hm(g.o.e)}`));
      a.title = `${g.o.title} ${hm(g.o.s)}〜${hm(g.o.e)}`;
      a.addEventListener("click", () => openDetail(g.o));
      col.append(a);
    }

    if (sameDay(d, new Date())) {
      const line = el("div", "now-line");
      col.append(line);
      placeNowLine(line);
    }
    body.append(col);
  }
  scroll.append(body);

  wrap.append(head, allday, scroll);
  $view.replaceChildren(wrap);
  scroll.scrollTop = 8 * HOUR_PX; // 8:00 を上端に
}

// 時間帯が重なる予定を、列の幅を等分して横に並べる
function layoutOverlaps(segs) {
  let cluster = [];
  let clusterEnd = 0;
  const flush = () => {
    const cols = [];
    for (const g of cluster) {
      let c = cols.findIndex((end) => end <= g.s);
      if (c === -1) { c = cols.length; cols.push(0); }
      cols[c] = g.t;
      g.col = c;
    }
    cluster.forEach((g) => { g.cols = cols.length; });
    cluster = [];
  };
  for (const g of segs) {
    if (cluster.length && g.s >= clusterEnd) flush();
    cluster.push(g);
    clusterEnd = Math.max(clusterEnd, g.t);
  }
  if (cluster.length) flush();
}

function placeNowLine(line) {
  const now = new Date();
  line.style.top = `${(now - startOfDay(now)) / 36e5 * HOUR_PX}px`;
}
let lastSeenDay = startOfDay(new Date());
setInterval(() => {
  if (!sameDay(lastSeenDay, new Date())) { lastSeenDay = startOfDay(new Date()); render(); return; }
  document.querySelectorAll(".now-line").forEach(placeNowLine);
}, 60 * 1000);

// ===== モーダルの土台 =====
// 開いた順に重ねる。Escキーは一番上のモーダルの「キャンセル」「閉じる」と同じ動作。
const stack = [];
function makeDialog(title, { bgClose = false, wide = false, onCancel } = {}) {
  const root = el("div", "modal");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  const bg = el("div", "modal-bg");
  const box = el("div", "modal-box" + (wide ? " wide" : ""));
  const h = el("h2", "modal-title", title);
  const x = el("button", "modal-close", "×");
  x.type = "button";
  x.setAttribute("aria-label", "閉じる");
  const body = el("div", "modal-body");
  const actions = el("div", "modal-actions");
  box.append(h, x, body, actions);
  root.append(bg, box);
  const d = {
    root, box, body, actions,
    close() {
      root.remove();
      const i = stack.indexOf(d);
      if (i >= 0) stack.splice(i, 1);
    },
    cancel() { d.close(); onCancel?.(); },
  };
  x.addEventListener("click", () => d.cancel());
  if (bgClose) bg.addEventListener("click", () => d.cancel());
  stack.push(d);
  document.body.append(root);
  return d;
}
function closeAll() { [...stack].forEach((d) => d.close()); }
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && stack.length) { ev.preventDefault(); stack.at(-1).cancel(); }
});
function p(parent, ...nodes) { const e = el("p"); e.append(...nodes); parent.append(e); return e; }
function label(text) { return el("span", "label", text); }
function errorBox(parent) { const e = el("p", "form-error"); e.hidden = true; parent.prepend(e); return e; }
// 送信中の表示（デモなので少し待ってから成功させる）
function sending(button, text, done) {
  const orig = button.textContent;
  button.disabled = true;
  button.textContent = text;
  setTimeout(() => { button.disabled = false; button.textContent = orig; done(); }, 400);
}

// ===== MDL-01 予定詳細（第5章） =====
function openDetail(o) {
  const d = makeDialog(o.title, { bgClose: true });
  p(d.body, whenText(o));
  if (isRecurring(o.sr)) {
    p(d.body, label("繰り返し："), ruleText(o.sr), o.modified ? "（この回のみ変更済み）" : "");
  }
  const cat = categoryOf(o.catId);
  p(d.body, dot(cat.color), cat.name);
  if (o.note) p(d.body, label("説明："), el("span", "note", o.note));

  d.actions.append(
    btn("編集", "", () => {
      if (isRecurring(o.sr)) openScope(o, d);
      else { d.close(); openForm({ mode: "edit-all", sr: o.sr }); }
    }),
    btn("削除", "btn-danger", () => openDelete(o, d)),
  );
  d.root.querySelector(".modal-close").focus();
}

// 「この予定のみ／すべての予定」のラジオ
function scopeRadios(parent, name) {
  const wrap = el("div", "radios");
  wrap.innerHTML = `
    <label><input type="radio" name="${name}" value="one" checked> この予定のみ</label>
    <label><input type="radio" name="${name}" value="all"> すべての予定</label>`;
  parent.append(wrap);
  return () => wrap.querySelector("input:checked").value;
}

// ===== MDL-03 繰り返し予定の対象範囲の選択（7.1） =====
function openScope(o, detail) {
  const d = makeDialog("繰り返し予定の編集");
  const get = scopeRadios(d.body, "scope-edit");
  d.actions.append(
    btn("キャンセル", "", () => d.cancel()),
    btn("次へ", "btn-primary", () => {
      const scope = get();
      d.close();
      detail.close();
      if (scope === "one") openForm({ mode: "edit-one", occ: o });
      else openForm({ mode: "edit-all", sr: o.sr });
    }),
  );
}

// ===== カテゴリのプルダウン（画面設計書 6.1「[■ 仕事 ▼]」） =====
// ブラウザ標準の select では選択肢に色を付けられないため、色の印付きのプルダウンを自作する。
// ボタンを押すか ↓ キーで一覧を開き、↑↓ で移動、Enter で決定、Esc で一覧だけを閉じる。
let ddSeq = 0;
function categoryDropdown(root, selectedId) {
  const options = [{ id: null, ...NO_CATEGORY }, ...categories];
  let value = selectedId ?? null;
  let active = 0;
  const listId = `dd-list-${++ddSeq}`;

  const button = el("button", "dd-btn");
  button.type = "button";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", listId);
  const list = el("ul", "dd-list");
  list.id = listId;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "カテゴリ");
  list.tabIndex = -1;
  list.hidden = true;
  root.append(button, list);

  function drawButton() {
    const c = options.find((o) => o.id === value) || options[0];
    button.replaceChildren(dot(c.color), el("span", "dd-name", c.name), el("span", "dd-arrow", "▼"));
    button.setAttribute("aria-label", `カテゴリ：${c.name}`);
  }
  function drawList() {
    list.replaceChildren();
    options.forEach((c, i) => {
      const li = el("li", "dd-item" + (i === active ? " active" : ""));
      li.id = `${listId}-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", c.id === value);
      li.append(dot(c.color), el("span", null, c.name));
      li.addEventListener("mousedown", (ev) => ev.preventDefault()); // フォーカスを一覧に残す
      li.addEventListener("click", () => choose(i));
      list.append(li);
    });
    list.setAttribute("aria-activedescendant", `${listId}-${active}`);
  }
  function open() {
    active = Math.max(0, options.findIndex((o) => o.id === value));
    drawList();
    list.hidden = false;
    place();
    button.setAttribute("aria-expanded", "true");
    list.focus({ preventScroll: true });
    list.children[active]?.scrollIntoView({ block: "nearest" });
  }
  // 一覧はモーダルの枠に切られないよう画面に固定して重ねる。下に余白がなければ上に開く
  function place() {
    const r = button.getBoundingClientRect();
    const h = Math.min(list.scrollHeight, 260);
    const below = window.innerHeight - r.bottom - 8;
    list.style.left = `${r.left}px`;
    list.style.width = `${Math.max(r.width, 220)}px`;
    list.style.maxHeight = `${Math.max(below >= h ? below : r.top - 8, 120)}px`;
    if (below >= h || below >= r.top) list.style.top = `${r.bottom + 2}px`;
    else list.style.top = `${Math.max(8, r.top - 2 - Math.min(h, r.top - 8))}px`;
  }
  function close(focusButton = true) {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focusButton) button.focus();
  }
  function choose(i) { value = options[i].id; drawButton(); close(); }

  button.addEventListener("click", () => (list.hidden ? open() : close()));
  button.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); open(); }
  });
  list.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") active = Math.min(options.length - 1, active + 1);
    else if (ev.key === "ArrowUp") active = Math.max(0, active - 1);
    else if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); choose(active); return; }
    else if (ev.key === "Escape") { ev.stopPropagation(); close(); return; } // モーダルは閉じない
    else if (ev.key === "Tab") { close(false); return; }
    else return;
    ev.preventDefault();
    drawList();
    list.children[active].scrollIntoView({ block: "nearest" });
  });
  list.addEventListener("blur", () => { if (!list.hidden) close(false); });
  root.closest(".modal-box")?.addEventListener("scroll", () => { if (!list.hidden) close(false); });

  drawButton();
  return { get: () => value };
}

// ===== MDL-02 予定の追加・編集（第6章） =====
// mode: add / edit-one（この予定のみ）/ edit-all（すべての予定・単発の予定）
function openForm({ mode, init, sr, occ }) {
  const v = mode === "add" ? { title: "", catId: null, note: "", rule: { freq: "none" }, ...init }
    : mode === "edit-one" ? { ...occ, rule: { freq: "none" } }
    : { ...sr, rule: { ...sr.rule, days: [...(sr.rule.days || [])] } };

  const d = makeDialog(mode === "add" ? "予定を追加" : "予定を編集", { wide: true });
  const f = el("form", "form");
  f.noValidate = true;
  const lastDate = v.allDay ? addDays(v.e, -1) : v.e;
  f.innerHTML = `
    ${mode === "edit-one" ? '<p class="hint">この回の予定だけを変更します</p>' : ""}
    <div class="field"><label class="fl" for="f-title">タイトル<span class="req">*</span></label>
      <div><input id="f-title" name="title" maxlength="100"><p class="err" data-for="title"></p></div></div>
    <div class="field"><span class="fl"></span>
      <label class="check"><input type="checkbox" name="allDay"> 終日</label></div>
    <div class="field"><label class="fl">開始<span class="req">*</span></label>
      <div><input type="date" name="sd" aria-label="開始日"> <input type="time" name="st" step="300" aria-label="開始時刻" class="time">
      <p class="err" data-for="start"></p></div></div>
    <div class="field"><label class="fl">終了<span class="req">*</span></label>
      <div><input type="date" name="ed" aria-label="終了日"> <input type="time" name="et" step="300" aria-label="終了時刻" class="time">
      <p class="err" data-for="end"></p></div></div>
    <div class="rep">
      <div class="field"><label class="fl" for="f-freq">繰り返し</label>
        <div><select id="f-freq" name="freq">
          <option value="none">なし</option><option value="daily">毎日</option><option value="weekly">毎週</option>
          <option value="monthly">毎月</option><option value="yearly">毎年</option></select></div></div>
      <div class="field weekly"><span class="fl"></span>
        <div class="days">${[...WD].map((w, i) => `<label><input type="checkbox" name="day" value="${i}">${w}</label>`).join("")}</div></div>
      <div class="field endcond"><span class="fl">終了条件</span>
        <div><div class="radios">
          <label><input type="radio" name="endType" value="none"> なし</label>
          <label><input type="radio" name="endType" value="until"> 終了日 <input type="date" name="until" aria-label="繰り返しの終了日"></label>
          <label><input type="radio" name="endType" value="count"> 回数 <input type="number" name="count" min="1" max="999" class="count" aria-label="繰り返しの回数">回</label>
        </div><p class="err" data-for="endcond"></p></div></div>
    </div>
    <div class="field"><span class="fl" id="f-cat-label">カテゴリ</span>
      <div class="dropdown"></div></div>
    <div class="field"><label class="fl" for="f-note">説明</label>
      <div><textarea id="f-note" name="note" rows="3" maxlength="2000"></textarea><p class="err" data-for="note"></p></div></div>`;
  d.body.append(f);
  const catDropdown = categoryDropdown(f.querySelector(".dropdown"), v.catId);
  const formError = errorBox(d.body);
  const q = (n) => f.elements[n];

  // 初期値
  q("title").value = v.title;
  q("allDay").checked = v.allDay;
  q("sd").value = toDateInput(v.s);
  q("st").value = toTimeInput(v.s);
  q("ed").value = toDateInput(lastDate);
  q("et").value = toTimeInput(v.e);
  q("freq").value = v.rule.freq;
  f.querySelectorAll("[name=day]").forEach((c) => { c.checked = (v.rule.days || []).includes(+c.value); });
  q("endType").value = v.rule.until ? "until" : v.rule.count ? "count" : "none";
  q("until").value = v.rule.until ? toDateInput(v.rule.until) : "";
  q("count").value = v.rule.count || "";
  q("note").value = v.note;
  if (mode === "edit-one") f.querySelector(".rep").hidden = true;

  // 表示の切り替え
  function startDow() { return fromInputs(q("sd").value)?.getDay(); }
  function syncDays() {
    const dow = startDow();
    f.querySelectorAll("[name=day]").forEach((c) => {
      const isStart = +c.value === dow;
      if (c.disabled && !isStart) c.checked = false; // 前の開始日の曜日は外す
      if (isStart) c.checked = true;
      c.disabled = isStart; // 開始日の曜日は外せない
    });
  }
  function syncVisibility() {
    f.querySelectorAll(".time").forEach((t) => { t.hidden = q("allDay").checked; });
    const freq = q("freq").value;
    f.querySelector(".weekly").hidden = freq !== "weekly";
    f.querySelector(".endcond").hidden = freq === "none";
    syncDays();
  }
  syncVisibility();

  q("allDay").addEventListener("change", () => {
    if (!q("allDay").checked) {
      // 終日をオフに戻したら、開始日の次の正時から1時間
      const r = nextHourRange(fromInputs(q("sd").value) || new Date());
      q("st").value = toTimeInput(r.s);
      q("ed").value = toDateInput(r.e);
      q("et").value = toTimeInput(r.e);
    }
    syncVisibility();
  });
  q("freq").addEventListener("change", syncVisibility);

  // 開始日時を変えたら、予定の長さを保ったまま終了日時も動かす
  let prevStart = fromInputs(q("sd").value, q("st").value);
  function onStartChange() {
    const ns = fromInputs(q("sd").value, q("st").value);
    const oe = fromInputs(q("ed").value, q("allDay").checked ? "00:00" : q("et").value);
    if (ns && prevStart && oe) {
      const ne = new Date(oe.getTime() + (ns - prevStart));
      q("ed").value = toDateInput(ne);
      if (!q("allDay").checked) q("et").value = toTimeInput(ne);
    }
    prevStart = ns;
    syncDays();
  }
  q("sd").addEventListener("change", onStartChange);
  q("st").addEventListener("change", onStartChange);

  // 入力の確認
  function validate() {
    f.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
    const errs = [];
    const err = (key, msg, focusEl) => {
      f.querySelector(`[data-for=${key}]`).textContent = msg;
      errs.push(focusEl);
    };
    const title = q("title").value.trim();
    if (!title) err("title", "タイトルを入力してください", q("title"));
    const allDay = q("allDay").checked;
    const s = fromInputs(q("sd").value, allDay ? "00:00" : q("st").value);
    let e = fromInputs(q("ed").value, allDay ? "00:00" : q("et").value);
    if (!q("sd").value || (!allDay && !q("st").value)) err("start", "開始日時を入力してください", q("sd"));
    // 時刻は5分単位（画面設計書 6.1）
    else if (!allDay && s.getMinutes() % 5) err("start", "時刻は5分単位で入力してください", q("st"));
    if (!q("ed").value || (!allDay && !q("et").value)) err("end", "終了日時を入力してください", q("ed"));
    else if (!allDay && e.getMinutes() % 5) err("end", "時刻は5分単位で入力してください", q("et"));
    else if (s && allDay && e < s) err("end", "終了日は開始日以降にしてください", q("ed"));
    else if (s && !allDay && e <= s) err("end", "終了日時は開始日時より後にしてください", q("ed"));
    if (allDay && e) e = addDays(e, 1);
    if (s && e && e > s && e - s > 366 * DAY_MS) err("end", "予定の期間は366日以内にしてください", q("ed"));

    const rule = { freq: mode === "edit-one" ? "none" : q("freq").value };
    if (rule.freq === "weekly") rule.days = [...f.querySelectorAll("[name=day]:checked")].map((c) => +c.value);
    if (rule.freq !== "none") {
      const et = q("endType").value;
      if (et === "until") {
        const u = fromInputs(q("until").value);
        if (!u) err("endcond", "繰り返しの終了日を入力してください", q("until"));
        else if (s && u < startOfDay(s)) err("endcond", "繰り返しの終了日は開始日以降にしてください", q("until"));
        else rule.until = u;
      } else if (et === "count") {
        const c = Number(q("count").value);
        if (!Number.isInteger(c) || c < 1 || c > 999) err("endcond", "回数は1〜999で入力してください", q("count"));
        else rule.count = c;
      }
    }
    if (q("note").value.length > 2000) err("note", "説明は2000文字以内にしてください", q("note"));

    if (errs.length) { errs[0].focus(); return null; }
    return { title, allDay, s, e, rule, catId: catDropdown.get(), note: q("note").value };
  }

  function apply(val) {
    if (mode === "add") addSeries(val);
    else if (mode === "edit-one") {
      const { sr, key } = occ;
      sr.ex[key] = { ...sr.ex[key], ov: { title: val.title, catId: val.catId, allDay: val.allDay, s: val.s, e: val.e, note: val.note } };
    } else {
      Object.assign(sr, { title: val.title, catId: val.catId, allDay: val.allDay, s: val.s, e: val.e, rule: val.rule, note: val.note });
    }
  }

  const save = btn("保存", "btn-primary", () => {
    formError.hidden = true;
    const val = validate();
    if (!val) return;
    const run = () => sending(save, "保存中…", () => { apply(val); d.close(); render(); });
    // すべての予定で繰り返し規則か開始日時を変え、1回分の変更がある場合は MDL-04
    const exCount = sr ? Object.keys(sr.ex).length : 0;
    const changed = sr && (JSON.stringify(val.rule) !== JSON.stringify(sr.rule) || val.s.getTime() !== sr.s.getTime());
    if (mode === "edit-all" && changed && exCount) {
      openDiscardConfirm(exCount, () => { sr.ex = {}; run(); });
    } else run();
  });
  d.actions.append(btn("キャンセル", "", () => d.cancel()), save);
  f.addEventListener("submit", (ev) => { ev.preventDefault(); save.click(); });
  q("title").focus();
}

// ===== MDL-04 1回分の変更の破棄の確認（7.2） =====
function openDiscardConfirm(n, onOk) {
  const d = makeDialog("繰り返し予定の変更");
  p(d.body, `繰り返しの設定または開始日時を変更すると、この繰り返しで個別に変更・削除した${n}回分の内容が元に戻ります。ゴミ箱にあるこの繰り返しの回も復元できなくなります。保存しますか？`);
  d.actions.append(
    btn("キャンセル", "", () => d.cancel()),
    btn("保存する", "btn-primary", () => { d.close(); onOk(); }),
  );
}

// ===== MDL-05 予定の削除確認（7.3） =====
function openDelete(o, detail) {
  const d = makeDialog("予定の削除");
  p(d.body, el("b", null, o.title));
  p(d.body, whenText(o));
  p(d.body, "削除した予定はゴミ箱に移り、30日後に完全に削除されます。");
  const get = isRecurring(o.sr) ? scopeRadios(d.body, "scope-del") : () => "all";
  const error = errorBox(d.body);
  const del = btn("削除", "btn-danger-fill", () => {
    error.hidden = true;
    sending(del, "削除中…", () => {
      const now = new Date();
      if (get() === "one") o.sr.ex[o.key] = { ...o.sr.ex[o.key], deletedAt: now };
      else o.sr.deletedAt = now;
      d.close();
      detail.close();
      render();
    });
  });
  d.actions.append(btn("キャンセル", "", () => d.cancel()), del);
}

// ===== MDL-06 カテゴリ管理（第8章） =====
function colorPicker(name, selected) {
  const wrap = el("div", "swatches");
  wrap.setAttribute("role", "radiogroup");
  wrap.setAttribute("aria-label", "色");
  for (const [value, jp] of COLORS) {
    const l = el("label", "swatch");
    l.title = jp;
    l.innerHTML = `<input type="radio" name="${name}" value="${value}" aria-label="${jp}"><i class="${value}"></i>`;
    if (value === selected) l.querySelector("input").checked = true;
    wrap.append(l);
  }
  return { el: wrap, get: () => wrap.querySelector("input:checked").value };
}
function categoryError(name, selfId) {
  const n = name.trim();
  if (!n) return "名前を入力してください";
  if (n.length > 30) return "名前は30文字以内にしてください";
  // 大文字・小文字、全角・半角だけが違う名前も同じとみなす（受入条件 A-25）
  const norm = (x) => x.normalize("NFKC").toLowerCase();
  if (categories.some((c) => norm(c.name) === norm(n) && c.id !== selfId)) return "同じ名前のカテゴリがあります";
  return "";
}
let pickerSeq = 0;

function openCategories() {
  const d = makeDialog("カテゴリ", { wide: true });
  const list = el("ul", "cat-list");
  d.body.append(list);

  function drawList() {
    list.replaceChildren();
    if (!categories.length) list.append(el("li", "empty", "カテゴリはまだありません"));
    for (const c of categories) {
      const li = el("li", "cat-row");
      const name = el("span", "cat-name");
      name.append(dot(c.color), c.name);
      li.append(name,
        btn("編集", "btn-sm", () => drawEdit(li, c)),
        btn("削除", "btn-sm btn-danger", () => openCategoryDelete(c, () => { drawList(); render(); })));
      list.append(li);
    }
  }
  function drawEdit(li, c) {
    li.replaceChildren();
    li.classList.add("editing");
    const input = el("input");
    input.value = c.name;
    input.maxLength = 30;
    input.setAttribute("aria-label", "カテゴリ名");
    const picker = colorPicker(`edit-color-${++pickerSeq}`, c.color);
    const err = el("p", "err");
    const save = btn("保存", "btn-sm btn-primary", () => {
      const msg = categoryError(input.value, c.id);
      err.textContent = msg;
      if (msg) { input.focus(); return; }
      sending(save, "保存中…", () => {
        c.name = input.value.trim();
        c.color = picker.get();
        drawList();
        render();
      });
    });
    const row = el("div", "cat-edit-row");
    row.append(input, save, btn("キャンセル", "btn-sm", drawList));
    li.append(row, picker.el, err);
    input.focus();
  }
  drawList();

  // 新しいカテゴリ
  const add = el("div", "cat-add");
  add.append(el("h3", null, "新しいカテゴリ"));
  const nameRow = el("div", "field");
  const input = el("input");
  input.id = "cat-new-name";
  input.maxLength = 30;
  const fl = el("label", "fl", "名前");
  fl.htmlFor = "cat-new-name";
  const err = el("p", "err");
  const inner = el("div");
  inner.append(input, err);
  nameRow.append(fl, inner);
  const colorRow = el("div", "field");
  let picker;
  function resetPicker() {
    // まだ使われていない色のうち先頭（すべて使用済みなら赤）
    const free = COLORS.find(([v]) => !categories.some((c) => c.color === v));
    picker = colorPicker(`new-color-${++pickerSeq}`, free ? free[0] : "red");
    colorRow.replaceChildren(el("span", "fl", "色"), picker.el);
  }
  resetPicker();
  const addBtn = btn("追加", "btn-primary", () => {
    const msg = categoryError(input.value);
    err.textContent = msg;
    if (msg) { input.focus(); return; }
    sending(addBtn, "追加中…", () => {
      addCategory(input.value.trim(), picker.get());
      input.value = "";
      drawList();
      resetPicker();
    });
  });
  const addActions = el("div", "modal-actions");
  addActions.append(addBtn);
  add.append(nameRow, colorRow, addActions);
  d.body.append(add);
}

// ===== MDL-07 カテゴリの削除確認（8.1） =====
function openCategoryDelete(c, onDone) {
  const n = series.filter((sr) => !sr.deletedAt && sr.catId === c.id).length;
  const d = makeDialog("カテゴリの削除");
  p(d.body, `カテゴリ『${c.name}』を削除しますか？このカテゴリの予定${n}件は『カテゴリ未設定』になります。予定は削除されません。`);
  const del = btn("削除", "btn-danger-fill", () => sending(del, "削除中…", () => {
    categories.splice(categories.indexOf(c), 1);
    for (const sr of series) {
      if (sr.catId === c.id) { sr.catId = null; if (sr.deletedAt) sr.catLost = true; }
      for (const x of Object.values(sr.ex)) {
        if (x.ov?.catId === c.id) { x.ov.catId = null; if (x.deletedAt) sr.catLost = true; }
      }
    }
    d.close();
    onDone();
  }));
  d.actions.append(btn("キャンセル", "", () => d.cancel()), del);
}

// ===== MDL-08 ゴミ箱（第9章） =====
function trashItems() {
  const limit = new Date(Date.now() - 30 * DAY_MS);
  const items = [];
  for (const sr of series) {
    if (sr.deletedAt) {
      if (sr.deletedAt > limit) items.push({ kind: "series", sr, deletedAt: sr.deletedAt });
      continue;
    }
    const occs = occurrencesOf(sr, addDays(new Date(), 3650), { includeDeleted: true });
    for (const o of occs) {
      const x = sr.ex[o.key];
      if (x?.deletedAt && x.deletedAt > limit) items.push({ kind: "one", sr, occ: o, deletedAt: x.deletedAt });
    }
  }
  return items.sort((a, b) => b.deletedAt - a.deletedAt);
}
function trashTitle(it) {
  return it.sr.title + (it.kind === "one" ? "（この回のみ）" : isRecurring(it.sr) ? "（繰り返し）" : "");
}
function trashWhen(it) {
  if (it.kind === "one") return whenText(it.occ);
  const first = occurrencesOf(it.sr, addDays(new Date(), 3650), { includeDeleted: true })[0] || it.sr;
  return whenText(first) + (isRecurring(it.sr) ? ` ・ ${ruleText(it.sr)}` : "");
}

function openTrash() {
  const d = makeDialog("ゴミ箱", { wide: true });
  p(d.body, "削除した予定は30日後に完全に削除されます。").className = "hint";
  const list = el("ul", "trash-list");
  d.body.append(list);
  function draw() {
    list.replaceChildren();
    const items = trashItems();
    if (!items.length) list.append(el("li", "empty", "ゴミ箱は空です"));
    for (const it of items) {
      const li = el("li", "trash-row");
      const info = el("div");
      const cat = categoryOf(it.kind === "one" ? it.occ.catId : it.sr.catId);
      const t = el("div", "trash-title");
      t.append(dot(cat.color), el("b", null, trashTitle(it)), "　", trashWhen(it));
      const sub = el("div", "trash-sub", `${mdShort(it.deletedAt)}に削除 ・ ${mdShort(addDays(it.deletedAt, 30))}に完全に削除`);
      info.append(t, sub);
      li.append(info, btn("元に戻す", "btn-sm", () => openRestore(it, () => { draw(); render(); })));
      list.append(li);
    }
  }
  draw();
}

// ===== MDL-09 予定の復元確認（9.1） =====
function openRestore(it, onDone) {
  const d = makeDialog("予定の復元");
  p(d.body, el("b", null, trashTitle(it)));
  p(d.body, trashWhen(it));
  p(d.body, "この予定をカレンダーに戻しますか？");
  if (it.kind === "series" && isRecurring(it.sr)) p(d.body, "この予定のみで変更・削除した回も、削除前のとおりに戻ります。");
  if (it.sr.catLost) p(d.body, "元のカテゴリは削除されているため、カテゴリ未設定で戻ります。");
  const error = errorBox(d.body);
  const ok = btn("元に戻す", "btn-primary", () => {
    error.hidden = true;
    sending(ok, "復元中…", () => {
      if (it.kind === "series") it.sr.deletedAt = null;
      else {
        const x = it.sr.ex[it.occ.key];
        delete x.deletedAt;
        if (!x.ov) delete it.sr.ex[it.occ.key]; // 変更がなければ例外ごと消す
      }
      d.close();
      onDone();
    });
  });
  d.actions.append(btn("キャンセル", "", () => d.cancel()), ok);
}

// ===== ヘッダーの操作 =====
document.getElementById("btn-today").addEventListener("click", () => { state.base = startOfDay(new Date()); render(); });
function move(dir) {
  const b = state.base;
  if (state.view === "month") state.base = new Date(b.getFullYear(), b.getMonth() + dir, 1);
  else state.base = addDays(b, dir * (state.view === "week" ? 7 : 1));
  render();
}
document.getElementById("btn-prev").addEventListener("click", () => move(-1));
document.getElementById("btn-next").addEventListener("click", () => move(1));
document.querySelectorAll("[data-view]").forEach((b) =>
  b.addEventListener("click", () => { state.view = b.dataset.view; render(); }));
document.getElementById("btn-category").addEventListener("click", openCategories);
document.getElementById("btn-trash").addEventListener("click", openTrash);
document.getElementById("btn-add").addEventListener("click", () => {
  // 表示中の期間に今日を含めば今日、含まなければ期間の初日の、次の正時から1時間
  const [from, to] = currentPeriod();
  const today = startOfDay(new Date());
  const day = today >= from && today < to ? today : from;
  openForm({ mode: "add", init: { ...nextHourRange(day), allDay: false } });
});

render();
