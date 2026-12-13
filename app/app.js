/* GZ Raw Materials – app (no build step). Data comes from ./data, written by fetch.py in GitHub Actions. */
"use strict";

const SERIES = [
  { id: "lme_cu_3m",  name: "נחושת LME",          sym: "MCU",     unit: "$ לטון",           ccy: "USD", dec: 2, color: "#C98A1E" },
  { id: "dce_pp",     name: "פוליפרופילן",         sym: "DCCPc1",  unit: "יואן לטון",        ccy: "CNY", dec: 0, color: "#1597A6" },
  { id: "comex_hg",   name: "נחושת COMEX",         sym: "HG",      unit: "$ לליברה",         ccy: "USD", dec: 4, color: "#6E63D9" },
  { id: "cny_usd",    name: "יואן מול דולר",       sym: "CNY/USD", unit: "$ ליואן",          ccy: "FX",  dec: 4, color: "#D5566B" },
  { id: "twd_usd",    name: "טאיוואני מול דולר",   sym: "TWD/USD", unit: "$ לדולר טאיוואני", ccy: "FX",  dec: 5, color: "#2F6BE0" },
  { id: "brass_2424", name: "Brass",               sym: "2424",    unit: "ין יפני למניה",    ccy: "JPY", dec: 1, color: "#1C9A76" },
  { id: "jtgroup",    name: "JTGROUP",             sym: "601609",  unit: "יואן למניה",       ccy: "CNY", dec: 2, color: "#1B2D52" },
];
const BYID = Object.fromEntries(SERIES.map(s => [s.id, s]));
const RANGES = [["1W", "שבוע"], ["1M", "חודש"], ["3M", "3 חודשים"], ["6M", "חצי שנה"], ["1Y", "שנה"],
                ["3Y", "3 שנים"], ["5Y", "5 שנים"], ["ALL", "הכול"], ["CUSTOM", "תאריכים"]];
const INFO = {
  base100: ["בסיס 100", "כל מדד מחולק בערך שלו ביום הראשון של התקופה וכפול 100. מדד שמגיע ל-110 עלה ב-10%, גם אם הוא נמדד בדולר לטון וגם אם ביואן למניה."],
  weights: ["משקלות", "איזה חלק מעלות המוצר אצל הספק בא מכל מדד. למשל ברז: נחושת 55%, עלויות מקומיות ביואן 15%, והיתר (30%) נחשב קבוע. מספרים מדויקים יותר מגיעים מפירוט עלויות של הספק."],
  chg: ["שינוי מצטבר", "ההפרש באחוזים בין הערך בסוף התקופה לערך בתחילתה."],
  mcu: ["נחושת LME 3 חודשים", "מחיר חוזה נחושת לאספקה בעוד 3 חודשים בבורסת המתכות בלונדון. זה מחיר הייחוס המקובל בעולם לנחושת."],
};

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
const pctT = x => pct(x).replace(/^\+/, "");
const dmy = d => d ? d.slice(8, 10) + "." + d.slice(5, 7) + "." + d.slice(0, 4) : "—";
const cls = x => x > 0 ? "up" : x < 0 ? "down" : "";
const iso = dt => dt.toISOString().slice(0, 10);
function addPeriod(dateStr, code) {
  const d = new Date(dateStr + "T00:00:00Z");
  const m = { "1W": [0, 0, 7], "1M": [0, 1, 0], "3M": [0, 3, 0], "6M": [0, 6, 0], "1Y": [1, 0, 0], "3Y": [3, 0, 0], "5Y": [5, 0, 0] }[code];
  d.setUTCFullYear(d.getUTCFullYear() - m[0]); d.setUTCMonth(d.getUTCMonth() - m[1]); d.setUTCDate(d.getUTCDate() - m[2]);
  return iso(d);
}
function idxLE(s, date) { let lo = 0, hi = s.d.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.d[m] <= date) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
function idxGE(s, date) { let lo = 0, hi = s.d.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.d[m] >= date) { r = m; hi = m - 1; } else lo = m + 1; } return r; }
const lastDateAll = () => SERIES.map(s => DATA[s.id]).filter(Boolean).map(s => s.d[s.d.length - 1]).sort().pop();
function rangeDates(code, custom) {
  const end = lastDateAll();
  if (code === "CUSTOM") return [custom.from || "2019-01-01", custom.to || end];
  if (code === "ALL") return ["2019-01-01", end];
  return [addPeriod(end, code), end];
}
function change(s, from, to) {
  const a = idxGE(s, from), b = idxLE(s, to);
  if (a < 0 || b < 0 || b < a) return null;
  return { a, b, d0: s.d[a], v0: s.v[a], d1: s.d[b], v1: s.v[b], r: s.v[b] / s.v[a] - 1 };
}
const dayChg = s => s && s.v.length > 1 ? s.v[s.v.length - 1] / s.v[s.v.length - 2] - 1 : null;
const isStale = id => META && META.series[id] && META.series[id].stale;

/* ---------- data ---------- */
async function loadAll(force) {
  const res = await fetch("data/latest.json" + (force ? "?t=" + Date.now() : ""), { cache: "no-store" });
  META = await res.json();
  const v = encodeURIComponent(META.updated_at || "") + (force ? "-" + Date.now() : "");
  await Promise.all(SERIES.map(async s => {
    try {
      const t = await (await fetch(`data/${s.id}.csv?v=${v}`)).text();
      const d = [], val = [];
      t.trim().split(/\r?\n/).slice(1).forEach(line => {
        const [dd, vv] = line.split(","); const x = parseFloat(vv);
        if (dd && isFinite(x)) { d.push(dd); val.push(x); }
      });
      if (d.length) DATA[s.id] = { d, v: val }; else delete DATA[s.id];
    } catch { delete DATA[s.id]; }
  }));
  const u = META.updated_at || "";
  $("#stamp").innerHTML = `עודכן ${dmy(u.slice(0, 10))} ${u.slice(11, 16)} UTC<br>נתונים עד ${dmy(lastDateAll())}`;
}

/* ---------- charts ---------- */
const charts = {};
function chart(el) { if (!charts[el.id]) charts[el.id] = echarts.init(el, null, { renderer: "canvas" }); return charts[el.id]; }
window.addEventListener("resize", () => Object.values(charts).forEach(c => c.resize()));
const axisStyle = { axisLine: { lineStyle: { color: "#E5EAF3" } }, axisLabel: { color: "#67708A" }, splitLine: { lineStyle: { color: "#EEF1F6" } } };
const baseOpt = () => ({
  textStyle: { fontFamily: "Heebo, Tahoma, Arial" }, animation: false,
  grid: { left: 64, right: 18, top: 34, bottom: 64 },
  tooltip: { trigger: "axis", backgroundColor: "#fff", borderColor: "#E5EAF3", textStyle: { color: "#1A2440" },
    axisPointer: { type: "line", lineStyle: { color: "#67708A", type: "dashed" } } },
  xAxis: { type: "time", ...axisStyle, splitLine: { show: false }, axisLabel: { color: "#67708A", hideOverlap: true } },
  dataZoom: [{ type: "inside" }, { type: "slider", height: 20, bottom: 10, borderColor: "#E5EAF3", fillerColor: "rgba(47,107,224,.10)",
    handleStyle: { color: "#2F6BE0" }, dataBackground: { lineStyle: { color: "#AFC0DB" }, areaStyle: { color: "#F4F7FC" } },
    labelFormatter: v => dmy(iso(new Date(v))) }],
});
function spark(el, s, from, to, color) {
  const a = Math.max(0, idxGE(s, from)), b = idxLE(s, to);
  if (charts[el.id]) charts[el.id].dispose();
  const c = echarts.init(el); charts[el.id] = c;
  c.setOption({ animation: false, grid: { left: 0, right: 0, top: 2, bottom: 2 }, xAxis: { type: "category", show: false },
    yAxis: { type: "value", show: false, scale: true },
    series: [{ type: "line", data: s.v.slice(a, b + 1), symbol: "none", lineStyle: { width: 1.6, color },
      areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: color + "33" }, { offset: 1, color: color + "00" }]) } }] });
}
function segButtons(el, get, set) {
  el.innerHTML = RANGES.map(([c, l]) => `<button class="btn ghost" data-r="${c}" aria-pressed="${c === get()}">${l}</button>`).join("");
  el.onclick = e => { const b = e.target.closest("button"); if (!b) return;
    el.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); set(b.dataset.r); };
}
function tileHtml(s, d, sub, chg, idPrefix, pressed) {
  const n = d.v.length - 1;
  return `<button class="tile" data-id="${s.id}" style="--tc:${s.color}" ${pressed != null ? `aria-pressed="${pressed}"` : ""}>
    <div class="h"><span class="l">${s.name}</span><span class="sym">${s.sym}</span></div>
    <div class="v">${fmt(d.v[n], s.dec)}</div>
    <div class="s">${s.unit} · ${dmy(d.d[n])}</div>
    <div class="f"><span class="s">${sub}</span>${isStale(s.id) ? '<span class="pill yellow">לא עדכני</span>' : ""}<span class="chg ${cls(chg)}">${pct(chg)}</span></div>
    ${idPrefix ? `<div class="sp" id="${idPrefix}_${s.id}"></div>` : ""}</button>`;
}

/* ---------- HOME ---------- */
function renderHome() {
  const end = lastDateAll(), from1m = addPeriod(end, "1M");
  const nOk = SERIES.filter(s => DATA[s.id]).length;
  $("#home-facts").innerHTML = [[nOk, "מדדים במעקב"], ["2019", "היסטוריה מלאה מ-"], ["×2", "עדכון אוטומטי ביום"], [dmy(end), "נתון אחרון"]]
    .map(([b, s]) => `<li><b class="ltr">${b}</b><span>${s}</span></li>`).join("");
  $("#home-asof").textContent = "שינוי יומי אחרון";
  $("#home-tiles").innerHTML = SERIES.map(s => DATA[s.id] ? tileHtml(s, DATA[s.id], "יומי", dayChg(DATA[s.id]), "hs") :
    `<div class="tile" style="--tc:${s.color}"><span class="l">${s.name}</span><span class="s">אין נתונים</span></div>`).join("");
  SERIES.forEach(s => { const el = document.getElementById("hs_" + s.id); if (el && DATA[s.id] && el.offsetParent) spark(el, DATA[s.id], from1m, end, s.color); });
  const m = SERIES.filter(s => DATA[s.id]).map(s => ({ s, c: change(DATA[s.id], from1m, end) })).filter(x => x.c);
  const max = Math.max(...m.map(x => Math.abs(x.c.r)), 0.0001);
  const row = ({ s, c }) => `<button class="drow" data-id="${s.id}"><span><span class="dot" style="--c:${s.color}"></span><b>${s.name}</b> <span class="muted small">${s.sym}</span></span>
    <span class="v ${cls(c.r)}">${pct(c.r)}</span><div class="bar"><i style="width:${Math.abs(c.r) / max * 100}%;--bc:${c.r >= 0 ? "var(--green)" : "var(--red)"}"></i></div>
    <span class="sub">${dmy(c.d0)}: ${fmt(c.v0, s.dec)} · ${dmy(c.d1)}: ${fmt(c.v1, s.dec)}</span></button>`;
  const ups = m.filter(x => x.c.r > 0).sort((a, b) => b.c.r - a.c.r), downs = m.filter(x => x.c.r < 0).sort((a, b) => a.c.r - b.c.r);
  $("#home-up").innerHTML = ups.map(row).join("") || '<p class="muted">אף מדד לא עלה החודש</p>';
  $("#home-down").innerHTML = downs.map(row).join("") || '<p class="muted">אף מדד לא ירד החודש</p>';
  if (!$("#q-base").value) $("#q-base").value = addPeriod(end, "1Y");
}

/* ---------- PRICES ---------- */
let prRange = store.get("ovRange", "1Y"), prCustom = store.get("ovCustom", {}), prSel = store.get("ovSel", "lme_cu_3m");
function renderPrices() {
  const [from, to] = rangeDates(prRange, prCustom);
  $("#pr-custom").classList.toggle("hidden", prRange !== "CUSTOM");
  $("#pr-tiles").innerHTML = SERIES.map(s => DATA[s.id] ? tileHtml(s, DATA[s.id], "בתקופה", (change(DATA[s.id], from, to) || {}).r, "ps", s.id === prSel) : "").join("");
  SERIES.forEach(s => { const el = document.getElementById("ps_" + s.id); if (el && DATA[s.id] && el.offsetParent) spark(el, DATA[s.id], from, to, s.color); });
  renderDetail(from, to);
}
function renderDetail(from, to) {
  const s = BYID[prSel], d = DATA[prSel];
  $("#pr-title").innerHTML = `${s.name} <span class="muted ltr" style="font-size:15px">${s.sym}</span>` + (s.id === "lme_cu_3m" ? '<button class="ib" data-ib="mcu">?</button>' : "");
  $("#pr-sub").textContent = s.unit + (s.id === "brass_2424" ? " · מניה של Brass Corporation, בורסת טוקיו" : s.id === "jtgroup" ? " · מניה של Ningbo Jintian Copper, שנגחאי" : "");
  const pill = $("#pr-pill");
  if (!d) { chart($("#pr-chart")).clear(); $("#pr-kpis").innerHTML = ""; pill.className = "pill gray"; pill.textContent = "אין נתונים"; return; }
  const c = change(d, from, to);
  pill.className = "pill " + (!c ? "gray" : c.r > 0 ? "green" : c.r < 0 ? "red" : "gray");
  pill.textContent = c ? (c.r >= 0 ? "▲ " : "▼ ") + pctT(c.r) + " בתקופה" : "אין נתונים בטווח";
  const a = c ? c.a : 0, b = c ? c.b : d.v.length - 1;
  const pts = []; let hi = -Infinity, lo = Infinity, hiD, loD;
  for (let i = a; i <= b; i++) { pts.push([d.d[i], d.v[i]]); if (d.v[i] > hi) { hi = d.v[i]; hiD = d.d[i]; } if (d.v[i] < lo) { lo = d.v[i]; loD = d.d[i]; } }
  const o = baseOpt();
  o.tooltip.valueFormatter = v => fmt(v, s.dec);
  o.yAxis = { type: "value", scale: true, ...axisStyle, axisLabel: { color: "#67708A", formatter: v => fmt(v, Math.min(s.dec, 3)) } };
  o.series = [{ type: "line", data: pts, symbol: "none", lineStyle: { width: 2.2, color: s.color },
    areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: s.color + "30" }, { offset: 1, color: s.color + "00" }]) } }];
  chart($("#pr-chart")).setOption(o, true);
  $("#pr-kpis").innerHTML = c ? [
    ["תחילת תקופה", fmt(c.v0, s.dec), dmy(c.d0)], ["סוף תקופה", fmt(c.v1, s.dec), dmy(c.d1)],
    ['שינוי מצטבר<button class="ib" data-ib="chg">?</button>', `<span class="${cls(c.r)}">${pct(c.r)}</span>`, `${(b - a + 1).toLocaleString()} ימי מסחר`],
    ["שיא בתקופה", fmt(hi, s.dec), dmy(hiD)], ["שפל בתקופה", fmt(lo, s.dec), dmy(loD)],
    ["מרחק מהשיא", `<span class="${cls(c.v1 / hi - 1)}">${pct(c.v1 / hi - 1)}</span>`, "ביחס לשיא בתקופה"],
  ].map(([l, v, sub]) => `<div class="kpi"><span class="l">${l}</span><span class="v">${v}</span><span class="s">${sub}</span></div>`).join("")
    : `<p class="muted">אין נתונים בטווח שנבחר</p>`;
}

/* ---------- COMPARE ---------- */
let cmpSel = store.get("cmpSel", ["lme_cu_3m", "comex_hg", "cny_usd"]), cmpRange = store.get("cmpRange", "1Y"), cmpCustom = store.get("cmpCustom", {});
function renderCompare() {
  $("#cmp-select").innerHTML = SERIES.map(s => `<button class="chip" data-id="${s.id}" style="--c:${s.color}" aria-pressed="${cmpSel.includes(s.id)}"><i></i>${s.name} <small class="ltr">${s.sym}</small></button>`).join("");
  $("#cmp-custom").classList.toggle("hidden", cmpRange !== "CUSTOM");
  const [from, to] = rangeDates(cmpRange, cmpCustom);
  const o = baseOpt(); const rows = [];
  o.grid.top = 44;
  o.yAxis = { type: "value", scale: true, ...axisStyle, axisLabel: { color: "#67708A", formatter: v => v.toFixed(0) } };
  o.tooltip.valueFormatter = v => v == null ? "—" : v.toFixed(1);
  o.legend = { top: 0, type: "scroll", textStyle: { color: "#1A2440" }, icon: "roundRect" };
  o.series = [{ type: "line", data: [], markLine: { silent: true, symbol: "none", data: [{ yAxis: 100 }], lineStyle: { color: "#AFC0DB", type: "dashed" }, label: { show: false } } }];
  cmpSel.forEach(id => {
    const s = BYID[id], d = DATA[id]; const c = d ? change(d, from, to) : null; rows.push({ s, c });
    if (!c) return;
    const pts = []; for (let i = c.a; i <= c.b; i++) pts.push([d.d[i], d.v[i] / c.v0 * 100]);
    o.series.push({ name: `${s.name} ${s.sym}`, type: "line", data: pts, symbol: "none", lineStyle: { width: 2.2, color: s.color }, itemStyle: { color: s.color } });
  });
  chart($("#cmp-chart")).setOption(o, true);
  rows.sort((x, y) => (y.c ? y.c.r : -9) - (x.c ? x.c.r : -9));
  $("#cmp-table").innerHTML = `<thead><tr><th>#</th><th>מדד</th><th>מתאריך</th><th class="hide-m">ערך</th><th>עד תאריך</th><th class="hide-m">ערך</th><th>שינוי</th></tr></thead><tbody>` +
    rows.map(({ s, c }, i) => c ? `<tr><td>${i + 1}</td><td><span class="dot" style="--c:${s.color}"></span><span class="tk">${s.name}</span> <span class="muted small ltr">${s.sym}</span>${(new Date(c.d0) - new Date(from)) > 10 * 864e5 ? ` <span class="pill yellow">נתונים מ-${dmy(c.d0)}</span>` : ""}</td>
      <td class="n">${dmy(c.d0)}</td><td class="n hide-m">${fmt(c.v0, s.dec)}</td><td class="n">${dmy(c.d1)}</td><td class="n hide-m">${fmt(c.v1, s.dec)}</td>
      <td class="n"><span class="pill ${c.r > 0 ? "green" : c.r < 0 ? "red" : "gray"}">${pct(c.r)}</span></td></tr>`
      : `<tr><td>${i + 1}</td><td>${s.name}</td><td colspan="5" class="muted">אין נתונים בטווח</td></tr>`).join("") + "</tbody>";
}

/* ---------- SUPPLIER ---------- */
const SP_DEFAULT = () => { const end = lastDateAll();
  return { base: addPeriod(end, "1Y"), now: end, demand: "", price: "", rows: [{ id: "lme_cu_3m", w: 55, usd: true }, { id: "cny_usd", w: 15, usd: true }] }; };
let sp = null;
const spSum = () => sp.rows.reduce((a, r) => a + (+r.w || 0), 0);
function spRowsHtml() {
  const opts = id => SERIES.map(s => `<option value="${s.id}" ${s.id === id ? "selected" : ""}>${s.sym} · ${s.name}</option>`).join("");
  const sum = spSum();
  return sp.rows.map((r, i) => { const s = BYID[r.id];
    const conv = s.ccy === "CNY" ? `<label class="conv"><input type="checkbox" data-i="${i}" data-k="usd" ${r.usd ? "checked" : ""}> המרה לדולר</label>`
      : s.ccy === "JPY" ? `<span class="conv">ביין, ללא המרה</span>` : `<span class="conv">בדולר</span>`;
    return `<div class="sp-row" style="border-inline-start:4px solid ${s.color}"><select data-i="${i}" data-k="id" aria-label="מדד">${opts(r.id)}</select>
      <input type="number" min="0" max="100" step="1" data-i="${i}" data-k="w" value="${r.w}" aria-label="משקל באחוזים">${conv}
      <button class="x" data-del="${i}" title="מחק">×</button></div>`; }).join("") +
    `<div class="sp-row fixed"><span>עלויות שלא השתנו (קבוע)</span><b id="sp-fixed" style="color:${sum > 100 ? "var(--red)" : "inherit"}">${Math.max(0, 100 - sum)}%</b></div>`;
}
function valAt(id, date, usd) {
  const d = DATA[id]; if (!d) return null;
  const i = idxLE(d, date); if (i < 0) return null;
  let v = d.v[i]; const used = d.d[i];
  if (usd && BYID[id].ccy === "CNY") { const f = DATA.cny_usd; const j = f ? idxLE(f, date) : -1; if (j < 0) return null; v *= f.v[j]; }
  return { v, used, lag: (new Date(date) - new Date(used)) / 864e5 };
}
function renderSupplier() {
  $("#sp-base").value = sp.base; $("#sp-now").value = sp.now; $("#sp-demand").value = sp.demand; $("#sp-price").value = sp.price;
  $("#sp-rows").innerHTML = spRowsHtml(); calcSupplier();
}
function calcSupplier() {
  store.set("sp", sp);
  const out = $("#sp-result"), notes = [], sum = spSum();
  const D = sp.demand === "" ? null : +sp.demand / 100;
  const answer = (color, q, a, p) => `<div class="answer" style="--sc:${color}"><span class="q">${q}</span><span class="a">${a}</span>${p ? `<p>${p}</p>` : ""}</div>`;
  const stop = msg => { out.innerHTML = `<h2>התשובה</h2>` + answer("var(--muted)", "לא ניתן לחשב", msg); };
  if (!sp.base || !sp.now || sp.base >= sp.now) return stop("בחר תאריך בסיס מוקדם מתאריך הבדיקה.");
  if (sum > 100) return stop(`סך המשקלות ${sum}%, יותר מ-100%. תקן את המשקלות.`);
  let J = 0; const lines = [];
  for (const r of sp.rows) {
    const s = BYID[r.id], w = (+r.w || 0) / 100; if (!w) continue;
    const usd = r.usd && s.ccy === "CNY";
    const a = valAt(r.id, sp.base, usd), b = valAt(r.id, sp.now, usd);
    if (!a || !b) return stop(`אין נתונים ל-${s.name} בתאריכים שנבחרו, ולכן אין מסקנה.`);
    if (a.lag > 7 || b.lag > 7) notes.push(`${s.name}: הנתון הקרוב ביותר הוא מ-${dmy(a.lag > 7 ? a.used : b.used)}.`);
    if (s.ccy === "JPY") notes.push(`${s.name} (${s.sym}) הוא מחיר מניה ביפן ולא מחיר חומר גלם.`);
    if (s.ccy === "CNY" && !usd) notes.push(`${s.name} מחושב ביואן ללא המרה לדולר.`);
    const rr = b.v / a.v - 1; J += w * rr;
    lines.push(`<tr><td><span class="dot" style="--c:${s.color}"></span>${s.name} <span class="muted small ltr">${s.sym}</span></td><td class="n">${(w * 100).toFixed(0)}%</td>
      <td class="n ${cls(rr)}">${pct(rr)}</td><td class="n ${cls(w * rr)}"><b>${pct(w * rr)}</b></td></tr>`);
  }
  const price = +sp.price > 0 ? +sp.price : null;
  let color, a, p;
  if (D == null) { color = "var(--brand)"; a = `העלות השתנתה ב-${pctT(J)}`; p = "הזן כמה אחוז הספק מבקש כדי לקבל מסקנה."; }
  else if (D <= J + 0.005) { color = "var(--green)"; a = "הדרישה נתמכת"; p = `הספק מבקש ${pctT(D)} והשוק תומך ב-${pctT(J)}. אפשר לאשר.`; }
  else if (J <= 0) { color = "var(--red)"; a = "הדרישה לא נתמכת"; p = `העלויות לפי השוק ירדו או לא השתנו (${pctT(J)}), והספק מבקש ${pctT(D)}. מומלץ לדחות ולבקש פירוט עלויות.`; }
  else if (D - J <= 0.02) { color = "var(--amber)"; a = "נתמכת חלקית"; p = `הספק מבקש ${pctT(D)} והשוק תומך ב-${pctT(J)}. מומלץ להציע עד ${pctT(J)}.`; }
  else { color = "var(--red)"; a = `גבוהה ב-${((D - J) * 100).toFixed(1)} נק' אחוז`; p = `השוק תומך ב-${pctT(J)} בלבד. מומלץ להציע עד ${pctT(J)} ולבקש מהספק פירוט מבנה עלויות.`; }
  out.innerHTML = `<div class="card-h"><h2>התשובה</h2><span class="muted small">${dmy(sp.base)} עד ${dmy(sp.now)}</span></div>
    ${answer(color, "האם השוק תומך בדרישת הספק?", a, p)}
    <div class="nums">
      <div class="nb"><span class="l">שינוי עלות מוצדק</span><span class="v ${cls(J)}">${pct(J)}</span><span class="s">לפי המדדים והמשקלות</span></div>
      <div class="nb"><span class="l">הספק מבקש</span><span class="v">${D == null ? "—" : pct(D)}</span><span class="s">${D == null ? "לא הוזן" : "פער " + pct(D - J)}</span></div>
      ${price ? `<div class="nb"><span class="l">מחיר מוצדק ליחידה</span><span class="v">${fmt(price * (1 + J), 2)}</span><span class="s">במקום ${fmt(price, 2)} היום</span></div>
      <div class="nb"><span class="l">מחיר שהספק מבקש</span><span class="v">${D == null ? "—" : fmt(price * (1 + D), 2)}</span><span class="s">${D == null || D <= J ? "" : "חיסכון אפשרי " + fmt(price * (D - J), 2) + " ליחידה"}</span></div>` : ""}
    </div>
    <details class="how" open><summary>פירוט החישוב</summary>
      <div class="tbl"><table><thead><tr><th>רכיב</th><th>משקל</th><th>שינוי במדד</th><th>השפעה</th></tr></thead><tbody>${lines.join("")}
      <tr><td>קבוע</td><td class="n">${100 - sum}%</td><td class="n">0.00%</td><td class="n">0.00%</td></tr>
      <tr><td><b>סה"כ</b></td><td></td><td></td><td class="n ${cls(J)}"><b>${pct(J)}</b></td></tr></tbody></table></div></details>
    ${notes.length ? `<ul class="warn">${notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
    <p class="muted small" style="margin:0">רמת ודאות: ${notes.length ? "בינונית" : "תלויה בדיוק המשקלות"}. החישוב מניח שהמשקלות נכונים ושהספק קונה במחירי שוק. הוא לא כולל מלאי ישן, חוזים קבועים, גידור, הובלה ושינויים ברווחיות.</p>`;
}
function bindSupplier() {
  ["base", "now", "demand", "price"].forEach(k => $("#sp-" + k).addEventListener("input", e => { sp[k] = e.target.value; calcSupplier(); }));
  $("#sp-rows").addEventListener("input", e => {
    const t = e.target, i = +t.dataset.i, k = t.dataset.k; if (k == null) return;
    if (k === "usd") sp.rows[i].usd = t.checked; else if (k === "w") sp.rows[i].w = t.value; else { sp.rows[i].id = t.value; sp.rows[i].usd = true; }
    if (k === "id") $("#sp-rows").innerHTML = spRowsHtml();
    else if (k === "w") { const sum = spSum(), f = $("#sp-fixed"); f.textContent = Math.max(0, 100 - sum) + "%"; f.style.color = sum > 100 ? "var(--red)" : "inherit"; }
    calcSupplier();
  });
  $("#sp-rows").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (!b) return; sp.rows.splice(+b.dataset.del, 1); renderSupplier(); });
  $("#sp-add").onclick = () => { sp.rows.push({ id: "dce_pp", w: 0, usd: true }); renderSupplier(); };
  $("#sp-reset").onclick = () => { sp = SP_DEFAULT(); renderSupplier(); };
}

/* ---------- info bubbles ---------- */
document.addEventListener("click", e => {
  const pop = $("#ib-pop"), b = e.target.closest(".ib");
  if (!b) { if (!e.target.closest("#ib-pop")) { pop.hidden = true; document.querySelectorAll(".ib[aria-expanded=true]").forEach(x => x.setAttribute("aria-expanded", "false")); } return; }
  e.preventDefault(); e.stopPropagation();
  const [t, txt] = INFO[b.dataset.ib] || ["", ""];
  pop.innerHTML = `<h4>${t}</h4><p>${txt}</p>`; pop.hidden = false; b.setAttribute("aria-expanded", "true");
  if (innerWidth > 640) { const r = b.getBoundingClientRect();
    pop.style.top = Math.min(innerHeight - pop.offsetHeight - 8, r.bottom + 8) + "px";
    pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left - pop.offsetWidth / 2)) + "px"; }
});

/* ---------- navigation & init ---------- */
const VIEWS = ["home", "prices", "compare", "supplier"];
function show(v) {
  if (!VIEWS.includes(v)) v = "home";
  document.querySelectorAll("section[data-view]").forEach(x => { x.hidden = x.dataset.view !== v; });
  document.querySelectorAll("#tabs a").forEach(a => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  ({ home: renderHome, prices: renderPrices, compare: renderCompare, supplier: renderSupplier })[v]();
  Object.values(charts).forEach(c => c.resize());
  scrollTo(0, 0);
}
const route = () => show(location.hash.slice(1) || "home");
async function init() {
  try { await loadAll(); }
  catch (e) { $("#stamp").textContent = "שגיאה בטעינת נתונים"; console.error(e); return; }
  sp = store.get("sp", null) || SP_DEFAULT();
  segButtons($("#pr-ranges"), () => prRange, r => { prRange = r; store.set("ovRange", r); renderPrices(); });
  segButtons($("#cmp-ranges"), () => cmpRange, r => { cmpRange = r; store.set("cmpRange", r); renderCompare(); });
  const end = lastDateAll();
  [["pr", prCustom, "ovCustom", renderPrices], ["cmp", cmpCustom, "cmpCustom", renderCompare]].forEach(([p, obj, key, fn]) => {
    $(`#${p}-from`).value = obj.from || addPeriod(end, "1Y"); $(`#${p}-to`).value = obj.to || end;
    obj.from = $(`#${p}-from`).value; obj.to = $(`#${p}-to`).value;
    [["from", `#${p}-from`], ["to", `#${p}-to`]].forEach(([k, sel]) => $(sel).addEventListener("change", e => { obj[k] = e.target.value; store.set(key, obj); fn(); }));
  });
  $("#pr-tiles").onclick = e => { const t = e.target.closest(".tile[data-id]"); if (!t) return; prSel = t.dataset.id; store.set("ovSel", prSel);
    document.querySelectorAll("#pr-tiles .tile").forEach(x => x.setAttribute("aria-pressed", x === t)); renderDetail(...rangeDates(prRange, prCustom));
    if (innerWidth < 900) $("#pr-detail").scrollIntoView({ behavior: "smooth" }); };
  const openPrices = id => { prSel = id; store.set("ovSel", id); location.hash = "prices"; };
  $("#home-tiles").onclick = e => { const t = e.target.closest(".tile[data-id]"); if (t) openPrices(t.dataset.id); };
  ["#home-up", "#home-down"].forEach(s => { $(s).onclick = e => { const t = e.target.closest(".drow"); if (t) openPrices(t.dataset.id); }; });
  $("#cmp-select").onclick = e => { const b = e.target.closest(".chip"); if (!b) return; const id = b.dataset.id;
    cmpSel = cmpSel.includes(id) ? cmpSel.filter(x => x !== id) : [...cmpSel, id]; store.set("cmpSel", cmpSel); renderCompare(); };
  $("#q-go").onclick = () => { sp.demand = $("#q-demand").value; if ($("#q-base").value) sp.base = $("#q-base").value; sp.now = lastDateAll(); store.set("sp", sp); location.hash = "supplier"; };
  $("#refresh").onclick = async () => { const b = $("#refresh"); b.classList.add("busy"); b.disabled = true;
    try { await loadAll(true); route(); } catch { $("#stamp").textContent = "אין חיבור. מוצגים הנתונים האחרונים"; }
    b.classList.remove("busy"); b.disabled = false; };
  bindSupplier();
  window.addEventListener("hashchange", route);
  route();
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
init();
