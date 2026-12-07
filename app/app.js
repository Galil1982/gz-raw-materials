/* GZ Raw Materials – app (no build step). Data comes from ./data, written by fetch.py in GitHub Actions. */
"use strict";

const SERIES = [
  { id: "lme_cu_3m",  name: "נחושת LME",    sym: "MCU",     unit: "$ לטון",        ccy: "USD", dec: 2, color: "#d6803e" },
  { id: "dce_pp",     name: "פוליפרופילן",  sym: "DCCPc1",  unit: "יואן לטון",     ccy: "CNY", dec: 0, color: "#2e86ab" },
  { id: "comex_hg",   name: "נחושת COMEX",  sym: "HG",      unit: "$ לליברה",      ccy: "USD", dec: 4, color: "#a23b72" },
  { id: "cny_usd",    name: "יואן מול דולר", sym: "CNY/USD", unit: "$ ליואן",       ccy: "FX",  dec: 4, color: "#c8372d" },
  { id: "twd_usd",    name: "טאיוואני מול דולר", sym: "TWD/USD", unit: "$ לדולר טאיוואני", ccy: "FX", dec: 5, color: "#6a4c93" },
  { id: "brass_2424", name: "Brass",        sym: "2424",    unit: "ין יפני למניה",  ccy: "JPY", dec: 1, color: "#8a9a5b" },
  { id: "jtgroup",    name: "JTGROUP",      sym: "601609",  unit: "יואן למניה",    ccy: "CNY", dec: 2, color: "#3d5a80" },
];
const BYID = Object.fromEntries(SERIES.map(s => [s.id, s]));
const RANGES = [["1W", "שבוע"], ["1M", "חודש"], ["3M", "3 חודשים"], ["6M", "חצי שנה"], ["1Y", "שנה"],
                ["3Y", "3 שנים"], ["5Y", "5 שנים"], ["ALL", "הכול"], ["CUSTOM", "תאריכים"]];

const DATA = {};   // id -> {d:[YYYY-MM-DD], v:[num]}
let META = null;
const store = {
  get(k, def) { try { const v = localStorage.getItem("gz_" + k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { try { localStorage.setItem("gz_" + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

/* ---------- utils ---------- */
const $ = s => document.querySelector(s);
const fmt = (x, dec) => x == null || !isFinite(x) ? "—" :
  x.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const pct = x => x == null || !isFinite(x) ? "—" : (x > 0 ? "+" : "") + (x * 100).toFixed(2) + "%";
const pctT = x => pct(x).replace(/^\+/, ""); // for running text: "ב-3.56%" not "ב-+3.56%"
const dmy = d => d ? d.slice(8, 10) + "." + d.slice(5, 7) + "." + d.slice(0, 4) : "—";
const chgClass = x => x > 0 ? "up" : x < 0 ? "down" : "";
function iso(dt) { return dt.toISOString().slice(0, 10); }
function addPeriod(dateStr, code) {
  const d = new Date(dateStr + "T00:00:00Z");
  const m = { "1W": [0, 0, 7], "1M": [0, 1, 0], "3M": [0, 3, 0], "6M": [0, 6, 0], "1Y": [1, 0, 0], "3Y": [3, 0, 0], "5Y": [5, 0, 0] }[code];
  d.setUTCFullYear(d.getUTCFullYear() - m[0]); d.setUTCMonth(d.getUTCMonth() - m[1]); d.setUTCDate(d.getUTCDate() - m[2]);
  return iso(d);
}
// last index with d <= date, or -1
function idxLE(s, date) { let lo = 0, hi = s.d.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.d[m] <= date) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
// first index with d >= date, or -1
function idxGE(s, date) { let lo = 0, hi = s.d.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.d[m] >= date) { r = m; hi = m - 1; } else lo = m + 1; } return r; }
function lastDateAll() { return SERIES.map(s => DATA[s.id]).filter(Boolean).map(s => s.d[s.d.length - 1]).sort().pop(); }
function rangeDates(code, custom) {
  const end = lastDateAll();
  if (code === "CUSTOM") return [custom.from || "2019-01-01", custom.to || end];
  if (code === "ALL") return ["2019-01-01", end];
  return [addPeriod(end, code), end];
}
// change over [from,to]: base = first point >= from, end = last point <= to
function change(s, from, to) {
  const a = idxGE(s, from), b = idxLE(s, to);
  if (a < 0 || b < 0 || b < a) return null;
  return { a, b, d0: s.d[a], v0: s.v[a], d1: s.d[b], v1: s.v[b], r: s.v[b] / s.v[a] - 1 };
}

/* ---------- data ---------- */
async function loadAll() {
  const res = await fetch("data/latest.json", { cache: "no-store" });
  META = await res.json();
  const v = encodeURIComponent(META.updated_at || "");
  await Promise.all(SERIES.map(async s => {
    try {
      const t = await (await fetch(`data/${s.id}.csv?v=${v}`)).text();
      const d = [], val = [];
      t.trim().split(/\r?\n/).slice(1).forEach(line => {
        const [dd, vv] = line.split(","); const x = parseFloat(vv);
        if (dd && isFinite(x)) { d.push(dd); val.push(x); }
      });
      if (d.length) DATA[s.id] = { d, v: val };
    } catch { /* series unavailable – shown as missing */ }
  }));
  const upd = META.updated_at ? META.updated_at.replace(" UTC", "") : "";
  $("#updated").innerHTML = `עדכון אחרון: ${dmy(upd.slice(0, 10))} ${upd.slice(11, 16)} UTC<br>נתונים עד ${dmy(lastDateAll())}`;
}
const isStale = id => META && META.series[id] && META.series[id].stale;

/* ---------- charts ---------- */
const charts = {};
function chart(el) { const id = el.id || el.dataset.cid; if (!charts[id]) charts[id] = echarts.init(el, null, { renderer: "canvas" }); return charts[id]; }
window.addEventListener("resize", () => Object.values(charts).forEach(c => c.resize()));
const baseOpt = () => ({
  textStyle: { fontFamily: "Tahoma, Arial" }, animation: false,
  grid: { left: 60, right: 20, top: 30, bottom: 60, containLabel: false },
  tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
  xAxis: { type: "time", axisLabel: { hideOverlap: true } },
  dataZoom: [{ type: "inside" }, { type: "slider", height: 20, bottom: 8, labelFormatter: v => dmy(iso(new Date(v))) }],
});

/* ---------- 1. overview ---------- */
let ovRange = store.get("ovRange", "1Y"), ovCustom = store.get("ovCustom", {}), ovSel = store.get("ovSel", "lme_cu_3m");
function buildRanges(el, get, set) {
  el.innerHTML = RANGES.map(([c, l]) => `<button data-r="${c}" class="${c === get() ? "active" : ""}">${l}</button>`).join("");
  el.onclick = e => { const b = e.target.closest("button"); if (!b) return; set(b.dataset.r);
    el.querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b)); };
}
function renderOverview() {
  const [from, to] = rangeDates(ovRange, ovCustom);
  $("#ov-custom").classList.toggle("hidden", ovRange !== "CUSTOM");
  $("#cards").innerHTML = SERIES.map(s => {
    const d = DATA[s.id];
    if (!d) return `<div class="card"><div class="name">${s.name}</div><div class="muted">אין נתונים</div></div>`;
    const c = change(d, from, to); const n = d.v.length - 1;
    return `<div class="card ${s.id === ovSel ? "sel" : ""}" data-id="${s.id}">
      <div class="row"><span class="name">${s.name}</span><span class="sym">${s.sym}</span></div>
      <div class="val">${fmt(d.v[n], s.dec)}</div>
      <div class="row"><span class="unit">${s.unit} · ${dmy(d.d[n])}</span>${isStale(s.id) ? '<span class="badge">לא עדכני</span>' : ""}</div>
      <div class="row"><span class="muted small">שינוי בתקופה</span><span class="chg ${chgClass(c && c.r)}">${pct(c && c.r)}</span></div>
      <div class="spark" data-cid="sp_${s.id}"></div></div>`;
  }).join("");
  $("#cards").querySelectorAll(".spark").forEach(el => {
    const s = DATA[el.dataset.cid.slice(3)]; if (!s || el.offsetParent === null) return;
    const a = Math.max(0, idxGE(s, from)), b = idxLE(s, to);
    const c = echarts.init(el); charts[el.dataset.cid] = c;
    c.setOption({ animation: false, grid: { left: 0, right: 0, top: 2, bottom: 2 }, xAxis: { type: "category", show: false },
      yAxis: { type: "value", show: false, scale: true },
      series: [{ type: "line", data: s.v.slice(a, b + 1), symbol: "none", lineStyle: { width: 1.5, color: BYID[el.dataset.cid.slice(3)].color } }] });
  });
  renderDetail(from, to);
}
function renderDetail(from, to) {
  const s = BYID[ovSel], d = DATA[ovSel];
  $("#detail-title").textContent = `${s.name} (${s.sym})`;
  $("#detail-sub").textContent = s.unit + (s.id === "brass_2424" ? " · מניה של Brass Corporation, טוקיו" : "");
  if (!d) { chart($("#detail-chart")).clear(); $("#detail-stats").innerHTML = ""; return; }
  const c = change(d, from, to);
  const a = c ? c.a : 0, b = c ? c.b : d.v.length - 1;
  const pts = []; let hi = -Infinity, lo = Infinity, hiD, loD;
  for (let i = a; i <= b; i++) { pts.push([d.d[i], d.v[i]]); if (d.v[i] > hi) { hi = d.v[i]; hiD = d.d[i]; } if (d.v[i] < lo) { lo = d.v[i]; loD = d.d[i]; } }
  const o = baseOpt();
  o.tooltip.valueFormatter = v => fmt(v, s.dec);
  o.yAxis = { type: "value", scale: true, axisLabel: { formatter: v => fmt(v, Math.min(s.dec, 3)) } };
  o.series = [{ type: "line", data: pts, symbol: "none", lineStyle: { width: 2, color: s.color },
    areaStyle: { color: s.color, opacity: .08 } }];
  chart($("#detail-chart")).setOption(o, true);
  $("#detail-stats").innerHTML = c ? [
    ["תחילת תקופה (" + dmy(c.d0) + ")", fmt(c.v0, s.dec)], ["סוף תקופה (" + dmy(c.d1) + ")", fmt(c.v1, s.dec)],
    ["שינוי מצטבר", `<span class="chg ${chgClass(c.r)}">${pct(c.r)}</span>`],
    ["שיא (" + dmy(hiD) + ")", fmt(hi, s.dec)], ["שפל (" + dmy(loD) + ")", fmt(lo, s.dec)],
    ["ימי מסחר בתקופה", (b - a + 1).toLocaleString()],
  ].map(([k, v]) => `<div class="stat"><span class="muted small">${k}</span><b>${v}</b></div>`).join("")
    : `<div class="muted">אין נתונים בטווח שנבחר</div>`;
}

/* ---------- 2. compare ---------- */
let cmpSel = store.get("cmpSel", ["lme_cu_3m", "comex_hg", "cny_usd"]), cmpRange = store.get("cmpRange", "1Y"), cmpCustom = store.get("cmpCustom", {});
function renderCompare() {
  $("#cmp-select").innerHTML = SERIES.map(s => {
    const on = cmpSel.includes(s.id);
    return `<button data-id="${s.id}" class="${on ? "active" : ""}" style="${on ? `background:${s.color};border-color:${s.color}` : ""}">${s.name} <small>${s.sym}</small></button>`;
  }).join("");
  $("#cmp-custom").classList.toggle("hidden", cmpRange !== "CUSTOM");
  const [from, to] = rangeDates(cmpRange, cmpCustom);
  const o = baseOpt(); o.series = []; const rows = [];
  o.yAxis = { type: "value", scale: true, name: "בסיס 100", axisLabel: { formatter: v => v.toFixed(0) } };
  o.tooltip.valueFormatter = v => v == null ? "—" : v.toFixed(1);
  o.legend = { top: 0, type: "scroll" };
  o.series.push({ type: "line", data: [], markLine: { silent: true, symbol: "none", data: [{ yAxis: 100 }], lineStyle: { color: "#999", type: "dashed" }, label: { show: false } } });
  cmpSel.forEach(id => {
    const s = BYID[id], d = DATA[id]; if (!d) { rows.push({ s, c: null }); return; }
    const c = change(d, from, to); rows.push({ s, c });
    if (!c) return;
    const pts = []; for (let i = c.a; i <= c.b; i++) pts.push([d.d[i], d.v[i] / c.v0 * 100]);
    o.series.push({ name: `${s.name} ${s.sym}`, type: "line", data: pts, symbol: "none", lineStyle: { width: 2, color: s.color }, itemStyle: { color: s.color } });
  });
  chart($("#cmp-chart")).setOption(o, true);
  rows.sort((x, y) => (y.c ? y.c.r : -9) - (x.c ? x.c.r : -9));
  $("#cmp-table").innerHTML = `<tr><th>מדד</th><th>מתאריך</th><th class="hide-m">ערך</th><th>עד תאריך</th><th class="hide-m">ערך</th><th>שינוי</th></tr>` +
    rows.map(({ s, c }) => c ? `<tr><td>${s.name} <span class="muted small">${s.sym}</span>${c.d0 > from && (new Date(c.d0) - new Date(from)) > 10 * 864e5 ? ' <span class="badge">נתונים מ-' + dmy(c.d0) + "</span>" : ""}</td>
      <td class="num">${dmy(c.d0)}</td><td class="num hide-m">${fmt(c.v0, s.dec)}</td><td class="num">${dmy(c.d1)}</td><td class="num hide-m">${fmt(c.v1, s.dec)}</td>
      <td class="num"><span class="chg ${chgClass(c.r)}">${pct(c.r)}</span></td></tr>`
      : `<tr><td>${s.name}</td><td colspan="5" class="muted">אין נתונים בטווח</td></tr>`).join("");
}

/* ---------- 3. supplier claim ---------- */
const SP_DEFAULT = () => {
  const end = lastDateAll();
  return { base: addPeriod(end, "1Y"), now: end, demand: "", price: "",
    rows: [{ id: "lme_cu_3m", w: 55, usd: true }, { id: "cny_usd", w: 15, usd: true }] };
};
let sp = null;
function spRowsHtml() {
  const opts = id => SERIES.map(s => `<option value="${s.id}" ${s.id === id ? "selected" : ""}>${s.sym} · ${s.name}</option>`).join("");
  const sum = sp.rows.reduce((a, r) => a + (+r.w || 0), 0);
  return `<tr><th>רכיב / מדד</th><th>משקל %</th><th>המרה לדולר</th><th></th></tr>` +
    sp.rows.map((r, i) => {
      const s = BYID[r.id];
      const conv = s.ccy === "CNY" ? `<label class="small"><input type="checkbox" data-i="${i}" data-k="usd" ${r.usd ? "checked" : ""}> לפי CNY/USD</label>`
        : s.ccy === "JPY" ? `<span class="small muted">לא זמין (אין שער ין)</span>` : `<span class="small muted">—</span>`;
      return `<tr><td><select data-i="${i}" data-k="id">${opts(r.id)}</select></td>
        <td><input type="number" min="0" max="100" step="1" data-i="${i}" data-k="w" value="${r.w}"></td>
        <td>${conv}</td><td><button class="btn x" data-del="${i}" title="מחק">×</button></td></tr>`;
    }).join("") +
    `<tr><td>עלויות שלא השתנו (קבוע)</td><td class="num"><b style="color:${sum > 100 ? "var(--down)" : "inherit"}">${Math.max(0, 100 - sum)}</b></td>
      <td colspan="2" class="small muted">היתרה עד 100%. מניחים שלא השתנתה</td></tr>
    <tr><td colspan="4" class="small muted">שים לב: חומר גלם ביואן כבר מומר לדולר. הוסף את "יואן מול דולר" רק עבור עלויות מקומיות של הספק (שכר, אנרגיה, תקורה), כדי לא לספור את השפעת המטבע פעמיים.</td></tr>`;
}
// value at date (last known on/before), optionally converted CNY->USD
function valAt(id, date, usd) {
  const d = DATA[id]; if (!d) return null;
  const i = idxLE(d, date); if (i < 0) return null;
  let v = d.v[i], used = d.d[i];
  if (usd && BYID[id].ccy === "CNY") {
    const f = DATA.cny_usd; const j = f ? idxLE(f, date) : -1; if (j < 0) return null;
    v *= f.v[j];
  }
  return { v, used, lag: (new Date(date) - new Date(used)) / 864e5 };
}
function renderSupplier() {
  $("#sp-base").value = sp.base; $("#sp-now").value = sp.now; $("#sp-demand").value = sp.demand; $("#sp-price").value = sp.price;
  $("#sp-rows").innerHTML = spRowsHtml();
  calcSupplier();
}
function calcSupplier() {
  store.set("sp", sp);
  const out = $("#sp-result"); const notes = [];
  const sum = sp.rows.reduce((a, r) => a + (+r.w || 0), 0);
  const D = sp.demand === "" ? null : +sp.demand / 100;
  const show = (cls, html) => { out.className = "panel verdict " + cls; out.innerHTML = html; };
  if (!sp.base || !sp.now || sp.base >= sp.now) return show("na", "<b>בחר תאריך בסיס מוקדם מתאריך הבדיקה.</b>");
  if (sum > 100) return show("na", `<b>סך המשקלות ${sum}% – מעל 100%. תקן את המשקלות.</b>`);
  let J = 0; const lines = [];
  for (const r of sp.rows) {
    const s = BYID[r.id], w = (+r.w || 0) / 100; if (!w) continue;
    const usd = r.usd && s.ccy === "CNY";
    const a = valAt(r.id, sp.base, usd), b = valAt(r.id, sp.now, usd);
    if (!a || !b) return show("na", `<b>אין נתונים ל-${s.name} בתאריכים שנבחרו – לא ניתן להסיק מסקנה.</b>`);
    if (a.lag > 7 || b.lag > 7) notes.push(`${s.name}: הנתון הקרוב ביותר הוא מ-${dmy(a.lag > 7 ? a.used : b.used)}.`);
    if (s.ccy === "JPY") notes.push(`${s.name} (${s.sym}) הוא מחיר מניה ביפן, לא מחיר חומר גלם. השתמש בו בזהירות.`);
    if (s.ccy === "CNY" && !usd) notes.push(`${s.name} מחושב ביואן ללא המרה לדולר.`);
    const r_ = b.v / a.v - 1; J += w * r_;
    lines.push(`<tr><td>${s.name} <span class="muted small">${s.sym}${usd ? " · בדולר" : ""}</span></td><td class="num">${(w * 100).toFixed(0)}%</td>
      <td class="num"><span class="chg ${chgClass(r_)}">${pct(r_)}</span></td><td class="num"><span class="chg ${chgClass(w * r_)}">${pct(w * r_)}</span></td></tr>`);
  }
  const table = `<table class="tbl"><tr><th>רכיב</th><th>משקל</th><th>שינוי במדד</th><th>השפעה על העלות</th></tr>${lines.join("")}
    <tr><td>קבוע</td><td class="num">${100 - sum}%</td><td class="num">0.00%</td><td class="num">0.00%</td></tr>
    <tr><td><b>סה"כ שינוי עלות מוצדק</b></td><td></td><td></td><td class="num"><b class="chg ${chgClass(J)}">${pct(J)}</b></td></tr></table>`;
  const period = `${dmy(sp.base)} עד ${dmy(sp.now)}`;
  const price = +sp.price > 0 ? +sp.price : null;
  const priceLine = price ? `<div>מחיר מוצדק לפי הנתונים: <b>${fmt(price * (1 + J), 2)}</b> (במקום ${fmt(price * (1 + (D || 0)), 2)} שהספק דורש)</div>` : "";
  let cls, head, act;
  if (D == null) { cls = "na"; head = `לפי הנתונים, עלות הספק השתנתה ב-${pctT(J)}`; act = "הזן את אחוז ההעלאה שהספק דורש כדי לקבל מסקנה."; }
  else if (D <= J + 0.005) { cls = "ok"; head = "הדרישה נתמכת בנתוני השוק"; act = `הדרישה (${pctT(D)}) לא עולה על השינוי המוצדק (${pctT(J)}).`; }
  else if (J <= 0) { cls = "bad"; head = "הדרישה לא נתמכת – המגמה הפוכה"; act = `לפי המדדים העלויות ירדו או לא השתנו (${pctT(J)}), והספק מבקש ${pctT(D)}. מומלץ לדחות ולבקש פירוט עלויות.`; }
  else if (D - J <= 0.02) { cls = "mid"; head = "הדרישה נתמכת חלקית"; act = `הספק מבקש ${pctT(D)}, הנתונים תומכים ב-${pctT(J)}. מומלץ להציע עד ${pctT(J)}.`; }
  else { cls = "bad"; head = `הדרישה גבוהה מהנתונים ב-${((D - J) * 100).toFixed(1)} נקודות אחוז`; act = `הנתונים תומכים ב-${pctT(J)} בלבד. מומלץ להציע עד ${pctT(J)} ולבקש מהספק פירוט מבנה עלויות.`; }
  show(cls, `<div class="muted small">תקופה: ${period}</div><div class="big">${head}</div><div>${act}</div>${priceLine}
    <h3>פירוט החישוב</h3>${table}
    <div class="small muted">רמת ודאות: ${notes.length ? "בינונית" : "תלויה במשקלות שהזנת"}. החישוב מניח שמבנה העלות שהזנת נכון ושהספק קונה במחירי שוק. הוא לא כולל מלאי ישן, חוזים קבועים, גידור, הובלה ושינויים ברווחיות.</div>
    ${notes.length ? "<ul class='small'>" + notes.map(n => `<li>${n}</li>`).join("") + "</ul>" : ""}`);
}
function bindSupplier() {
  ["base", "now", "demand", "price"].forEach(k => $("#sp-" + k).addEventListener("input", e => { sp[k] = e.target.value; calcSupplier(); }));
  $("#sp-rows").addEventListener("input", e => {
    const t = e.target, i = +t.dataset.i, k = t.dataset.k; if (k == null) return;
    if (k === "usd") sp.rows[i].usd = t.checked; else if (k === "w") sp.rows[i].w = t.value; else { sp.rows[i].id = t.value; sp.rows[i].usd = true; }
    if (k === "id") $("#sp-rows").innerHTML = spRowsHtml(); else if (k === "w") updateFixed();
    calcSupplier();
  });
  $("#sp-rows").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (!b) return; sp.rows.splice(+b.dataset.del, 1); renderSupplier(); });
  $("#sp-add").onclick = () => { sp.rows.push({ id: "dce_pp", w: 0, usd: true }); renderSupplier(); };
  $("#sp-reset").onclick = () => { sp = SP_DEFAULT(); renderSupplier(); };
}
function updateFixed() { // refresh only the fixed-share cell without rebuilding inputs (keeps focus on mobile)
  const sum = sp.rows.reduce((a, r) => a + (+r.w || 0), 0);
  const cell = $("#sp-rows").querySelectorAll("tr")[sp.rows.length + 1];
  if (cell) cell.children[1].innerHTML = `<b style="color:${sum > 100 ? "var(--down)" : "inherit"}">${Math.max(0, 100 - sum)}</b>`;
}

/* ---------- navigation & init ---------- */
let view = "overview";
function show(v) {
  view = v;
  document.querySelectorAll(".view").forEach(x => x.classList.toggle("active", x.id === "view-" + v));
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.view === v));
  if (v === "overview") renderOverview(); else if (v === "compare") renderCompare(); else renderSupplier();
  Object.values(charts).forEach(c => c.resize());
}
async function init() {
  try { await loadAll(); }
  catch (e) { $("#updated").textContent = "שגיאה בטעינת נתונים – בדוק חיבור לאינטרנט"; console.error(e); return; }
  sp = store.get("sp", null) || SP_DEFAULT();
  $("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) show(b.dataset.view); };
  buildRanges($("#ov-ranges"), () => ovRange, r => { ovRange = r; store.set("ovRange", r); renderOverview(); });
  buildRanges($("#cmp-ranges"), () => cmpRange, r => { cmpRange = r; store.set("cmpRange", r); renderCompare(); });
  const end = lastDateAll();
  [["ov", ovCustom, "ovCustom", renderOverview], ["cmp", cmpCustom, "cmpCustom", renderCompare]].forEach(([p, obj, key, fn]) => {
    $(`#${p}-from`).value = obj.from || addPeriod(end, "1Y"); $(`#${p}-to`).value = obj.to || end;
    obj.from = $(`#${p}-from`).value; obj.to = $(`#${p}-to`).value;
    [["from", `#${p}-from`], ["to", `#${p}-to`]].forEach(([k, sel]) => $(sel).addEventListener("change", e => { obj[k] = e.target.value; store.set(key, obj); fn(); }));
  });
  $("#cards").onclick = e => { const c = e.target.closest(".card[data-id]"); if (!c) return; ovSel = c.dataset.id; store.set("ovSel", ovSel);
    document.querySelectorAll(".card").forEach(x => x.classList.toggle("sel", x === c)); renderDetail(...rangeDates(ovRange, ovCustom));
    if (innerWidth < 900) $("#detail").scrollIntoView({ behavior: "smooth" }); };
  $("#cmp-select").onclick = e => { const b = e.target.closest("button"); if (!b) return; const id = b.dataset.id;
    cmpSel = cmpSel.includes(id) ? cmpSel.filter(x => x !== id) : [...cmpSel, id]; store.set("cmpSel", cmpSel); renderCompare(); };
  bindSupplier();
  show("overview");
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
init();
