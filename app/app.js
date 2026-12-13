/* GZ Raw Materials – app (no build step). Data comes from ./data, written by fetch.py in GitHub Actions. */
"use strict";

const CATALOG = [
  {id:"lme_cu_close", name:"נחושת · סגירה", sym:"LME 3M", unit:"$ לטון", ccy:"USD",dec:2,color:"#BD6A28",label:"מחיר סגירה", source:"Stock Market Data",short:true},
  {id:"lme_cu_3m", name:"נחושת · ייחוס", sym:"LME 3M",unit:"$ לטון",ccy:"USD",dec:2,color:"#C98A1E",label:"מחיר ייחוס בצהריים",source:"Westmetall"},
  {id:"cny_usd", name:"יואן סיני",sym:"CNY/USD",unit:"$ ליואן",ccy:"FX",dec:8,color:"#D5566B"},
  {id:"twd_usd", name:"דולר טאיוואני",sym:"TWD/USD",unit:"$ לדולר טאיוואני",ccy:"FX",dec:8,color:"#2F6BE0"},
  {id:"dce_pp", name:"פוליפרופילן",sym:"PP0",unit:"יואן לטון",ccy:"CNY",dec:0,color:"#1597A6",source:"AKShare / Sina",label:"סגירת החוזה הראשי"},
  {id:"comex_hg", name:"נחושת COMEX",sym:"HG=F",unit:"$ לליברה",ccy:"USD",dec:4,color:"#6E63D9",source:"Yahoo Finance",label:"סדרת חוזים רציפה"},
  {id:"lme_cu_cash",name:"נחושת · מזומן",sym:"LME Cash",unit:"$ לטון",ccy:"USD",dec:2,color:"#AC6434",source:"Westmetall",label:"מחיר למזומן"},
  {id:"lme_zn_3m", name:"אבץ · ייחוס",sym:"LME 3M",unit:"$ לטון",ccy:"USD",dec:2,color:"#457D99",source:"Westmetall",label:"מחיר ייחוס בצהריים"},
  {id:"lme_zn_cash", name:"אבץ · מזומן",sym:"LME Cash",unit:"$ לטון",ccy:"USD",dec:2,color:"#31778B",source:"Westmetall",label:"מחיר למזומן"},
  {id:"brass_idx",name:"פליז · הערכה",sym:"60/40",unit:"$ לטון",ccy:"USD",dec:2,color:"#1C9A76",source:"Westmetall · Cash",label:"הערכה, ללא פרמיה ועיבוד"},
  {id:"comex_hg_t",name:"נחושת COMEX",sym:"HG=F · t",unit:"$ לטון",ccy:"USD",dec:2,color:"#8061AB",source:"Yahoo Finance",label:"מחיר לליברה × 2,204.62"},
  {id:"jtgroup",name:"מניית Jintian",sym:"601609.SS",unit:"יואן למניה",ccy:"CNY",dec:2,color:"#1B2D52",source:"Yahoo Finance",label:"מניה · מדד משלים בלבד"},
];
let SERIES = [];
const BYID = Object.fromEntries(CATALOG.map(s=>[s.id,s]));
function sourceAt(s,d,i) {
  if(s.source) return s.source;
  const name=d.src[i].replace("1 / ","");
  return name.startsWith("Yahoo ")?"Yahoo Finance":name;
}
const sideLabel=(s,d,i)=>s.ccy==="FX" ? ("דולר ארה״ב = "+fmt(1/d.v[i],4)+(s.id==="cny_usd"?" יואן":" TWD")) : s.label;
const RANGES = [["1W", "שבוע"], ["1M", "חודש"], ["3M", "3 חודשים"], ["6M", "חצי שנה"], ["1Y", "שנה"],
                ["3Y", "3 שנים"], ["5Y", "5 שנים"], ["ALL", "הכול"], ["CUSTOM", "תאריכים"]];
const INFO = {
  base100: ["בסיס 100", "כל מדד מחולק בערך שלו ביום הראשון של התקופה וכפול 100. מדד שמגיע ל-110 עלה ב-10%, גם אם הוא נמדד בדולר לטון וגם אם ביואן למניה."],
  weights: ["משקלות", "איזה חלק מעלות המוצר אצל הספק בא מכל מדד. למשל ברז: נחושת 55%, עלויות מקומיות ביואן 15%, והיתר (30%) נחשב קבוע. מספרים מדויקים יותר מגיעים מפירוט עלויות של הספק."],
  chg: ["שינוי מצטבר", "ההפרש באחוזים בין הערך בסוף התקופה לערך בתחילתה."],
  mcu: ["נחושת לשלושה חודשים", "מחיר הייחוס בצהריים ומחיר הסגירה בערב מתפרסמים בנפרד. לבדיקת ספק בחרו את סוג המחיר שבהסכם, והשוו אותו סוג בשני התאריכים. מחיר העסקה האחרונה עשוי להיות שונה משניהם."],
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
  const wanted=d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCFullYear(d.getUTCFullYear()-m[0],d.getUTCMonth()-m[1],1);
  const monthEnd=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(wanted,monthEnd)-m[2]);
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
  if (a < 0 || b < 0 || b <= a) return null;
  return { a, b, d0: s.d[a], v0: s.v[a], d1: s.d[b], v1: s.v[b], r: s.v[b] / s.v[a] - 1 };
}
async function loadAll(force) {
  const {meta,data,missing,unlocked}=await Market.load(CATALOG);
  if(force && missing.length) throw Error("partial refresh");
  Object.keys(DATA).forEach(id=>delete DATA[id]);
  Object.assign(DATA, data); META=meta;
  SERIES=CATALOG.filter(s=>DATA[s.id]);
  if(!DATA[prSel]) prSel=SERIES[0].id;
  cmpSel=cmpSel.filter(id=>DATA[id]);
  if(!cmpSel.length) cmpSel=SERIES.slice(0,2).map(s=>s.id);
  const u=META.updated_at;
  $("#stamp").textContent="בדיקה אחרונה · "+dmy(u.slice(0,10))+" "+u.slice(11,16)+" UTC";
  const notice=$("#market-note");
  const notices=[];
  if(!unlocked) notices.push("מחירי לונדון והפליז זמינים בקישור האישי. פתחו אותו פעם אחת בדפדפן הזה.");
  if(missing.length) notices.push("חלק מהנתונים לא נטענו. יש לרענן את הדף לפני בדיקת מחיר.");
  if(DATA.lme_cu_close && DATA.lme_cu_3m && DATA.lme_cu_close.d.at(-1)<DATA.lme_cu_3m.d.at(-1))
    notices.push("מחיר הסגירה טרם פורסם לתאריך הייחוס האחרון. מוצג התאריך של כל מחיר.");
  notice.textContent=notices.join(" ");notice.hidden=!notices.length;
}

/* ---------- charts ---------- */
const charts = {};
function chart(el) { if (!charts[el.id]) charts[el.id] = echarts.init(el, null, { renderer: "canvas" }); return charts[el.id]; }
window.addEventListener("resize", () => Object.values(charts).forEach(c => c.resize()));
const axisStyle = { axisLine: { lineStyle: { color: "#E5EAF3" } }, axisLabel: { color: "#67708A" }, splitLine: { lineStyle: { color: "#EEF1F6" } } };
const baseOpt = () => ({
  textStyle: { fontFamily: "Tahoma, Arial" }, animation: false,
  grid: { left: 64, right: 18, top: 34, bottom: 64 },
  tooltip: { trigger: "axis", backgroundColor: "#fff", borderColor: "#E5EAF3", textStyle: { color: "#1A2440" },
    axisPointer: { type: "line", lineStyle: { color: "#67708A", type: "dashed" } } },
  xAxis: { type: "time", ...axisStyle, splitLine: { show: false }, axisLabel: { color: "#67708A", hideOverlap: true } },
  dataZoom: [{ type: "inside" }, { type: "slider", height: 20, bottom: 10, borderColor: "#E5EAF3", fillerColor: "rgba(47,107,224,.10)",
    handleStyle: { color: "#2F6BE0" }, dataBackground: { lineStyle: { color: "#AFC0DB" }, areaStyle: { color: "#F4F7FC" } },
    labelFormatter: v => dmy(iso(new Date(v))) }],
});
function spark(el, s, from, to, color) {
  const a = idxGE(s, from), b = idxLE(s, to);
  if (charts[el.id]) charts[el.id].dispose();
  delete charts[el.id]; if(a<0 || b<=a) return;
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
  const latest=d.d[n], prev=d.d[n-1], fx=s.ccy==="FX";
  const near=prev && (Date.parse(latest)-Date.parse(prev))<=86400000;
  const different=fx && d.src[n]!==d.src[n-1];
  if(idPrefix==="hs") {
    sub=prev ? "מ־"+dmy(prev).slice(0,5) : "תצפית יחידה";
    if(different || s.id.startsWith("comex_hg")) {chg=null;sub=different?"היסטוריה · FRED":"חוזה רציף";}
    else if(near) sub="שינוי יומי";
  }
  const caption=sideLabel(s,d,n);
  return `<button class="tile" data-id="${s.id}" style="--tc:${s.color}" ${pressed != null ? `aria-pressed="${pressed}"` : ""}>
    <div class="h"><span class="l">${s.name}</span><span class="sym">${s.sym}</span></div>
    <div class="v">${fmt(d.v[n], s.dec)}</div>
    <div class="s">${s.unit} · <bdi>${dmy(latest)}</bdi></div>
    <div class="s kind">${caption}</div>
    <div class="s source">${sourceAt(s,d,n)}</div>
    <div class="f"><span class="s">${sub}</span>${chg==null?"":`<span class="chg ${cls(chg)}">${pct(chg)}</span>`}</div>
    ${idPrefix ? `<div class="sp" id="${idPrefix}_${s.id}"></div>` : ""}</button>`;
}

/* ---------- HOME ---------- */
function renderHome() {
  const end = lastDateAll(), from1m = addPeriod(end, "1M");
  const nOk = SERIES.filter(s => DATA[s.id]).length;
  $("#home-facts").innerHTML = [[nOk, "מדדים במעקב"], ["2019", "תחילת המעקב"], ["×2", "בדיקות מתוכננות ביום"], [dmy(end), "נתון אחרון"]]
    .map(([b, s]) => `<li><b class="ltr">${b}</b><span>${s}</span></li>`).join("");
  $("#home-asof").textContent = "מחיר אחרון לפי מקור ותאריך";
  $("#home-tiles").innerHTML = SERIES.map(s => DATA[s.id] ? tileHtml(s, DATA[s.id], "יומי", DATA[s.id].v.length>1 ? DATA[s.id].v.at(-1)/DATA[s.id].v.at(-2)-1 : null, "hs") :
    `<div class="tile" style="--tc:${s.color}"><span class="l">${s.name}</span><span class="s">אין נתונים</span></div>`).join("");
  SERIES.forEach(s => { const el = document.getElementById("hs_" + s.id); if (el && DATA[s.id] && el.offsetParent) spark(el, DATA[s.id], from1m, end, s.color); });
  const m = SERIES.filter(s => DATA[s.id] && DATA[s.id].d[0]<=from1m && s.id!=="comex_hg_t").map(s => ({ s, c: change(DATA[s.id], from1m, end) })).filter(x => x.c);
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
let prRange = store.get("ovRange", "1Y"), prCustom = store.get("ovCustom", {}), prSel = store.get("ovSel", "lme_cu_close");
function renderPrices() {
  const [from, to] = rangeDates(prRange, prCustom);
  $("#pr-custom").classList.toggle("hidden", prRange !== "CUSTOM");
  $("#pr-tiles").innerHTML = SERIES.map(s=>{
    const d=DATA[s.id], c=change(d,from,to);
    const label=!c?"אין השוואה":Date.parse(c.d0)-Date.parse(from)>3*864e5?"מ־"+dmy(c.d0):"בתקופה";
    return tileHtml(s,d,label,c?.r,"ps",s.id===prSel);
  }).join("");
  SERIES.forEach(s => { const el = document.getElementById("ps_" + s.id); if (el && DATA[s.id] && el.offsetParent) spark(el, DATA[s.id], from, to, s.color); });
  renderDetail(from, to);
}
function renderDetail(from, to) {
  const s = BYID[prSel], d = DATA[prSel];
  $("#pr-title").innerHTML = `${s.name} <span class="muted ltr" style="font-size:15px">${s.sym}</span>` + ((s.id==="lme_cu_3m" || s.id==="lme_cu_close") ? '<button class="ib" data-ib="mcu">?</button>' : "");
  const tail=d.d.length-1;
  const details=[s.unit, sideLabel(s,d,tail),sourceAt(s,d,tail),"נתון אחרון "+dmy(d.d[tail])];
  if(s.short) details.push("סגירות זמינות מ־"+dmy(d.d[0])+". להיסטוריה משנת 2019 בחרו נחושת · ייחוס.");
  if(s.ccy==="FX") details.push("היסטוריה מ־FRED וציטוט אחרון מ־Yahoo לפי מועד הפרסום.");
  if(s.id==="lme_cu_3m") details.push("מחיר ייחוס לשלושה חודשים, נפרד ממחיר הסגירה.");
  if(s.id==="brass_idx") details.push("60% נחושת ו־40% אבץ לפי מחירי מזומן.");
  $("#pr-sub").textContent=details.join(" · ");
  if(s.id.startsWith("comex_hg")) $("#pr-sub").textContent+=" סדרת החוזים עשויה לעבור מחודש מסירה אחד לאחר.";
  const pill = $("#pr-pill");
  if (!d) { chart($("#pr-chart")).clear(); $("#pr-kpis").innerHTML = ""; pill.className = "pill gray"; pill.textContent = "אין נתונים"; return; }
  const c = change(d, from, to);
  pill.className = "pill " + (!c ? "gray" : c.r > 0 ? "green" : c.r < 0 ? "red" : "gray");
  pill.textContent = c ? (c.r >= 0 ? "▲ " : "▼ ") + pctT(c.r) + " בתקופה" : "אין נתונים בטווח";
  if(!c) {chart($("#pr-chart")).clear(); $("#pr-kpis").innerHTML='<p class="muted">בטווח זה אין שתי תצפיות להשוואה.</p>';return;}
  const a=c.a,b=c.b;
  if(d.d[0]>from && (Date.parse(d.d[0])-Date.parse(from))>3*864e5) pill.textContent="מ־"+dmy(c.d0)+" · "+pct(c.r);
  if(s.ccy==="FX") $("#pr-sub").textContent+=" התחלה · "+sourceAt(s,d,a)+" · סוף · "+sourceAt(s,d,b);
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
    ['שינוי מצטבר<button class="ib" data-ib="chg">?</button>', `<span class="${cls(c.r)}">${pct(c.r)}</span>`, `${(b - a + 1).toLocaleString()} תצפיות`],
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
    const s = BYID[id], d = DATA[id];
    const delayed=d && d.d[0]>from && (Date.parse(d.d[0])-Date.parse(from))>3*864e5;
    const c=d&&!delayed?change(d,from,to):null; rows.push({s,c});
    if (!c) return;
    const pts = []; for (let i = c.a; i <= c.b; i++) pts.push([d.d[i], d.v[i] / c.v0 * 100]);
    o.series.push({ name: `${s.name} ${s.sym}`, type: "line", data: pts, symbol: "none", lineStyle: { width: 2.2, color: s.color }, itemStyle: { color: s.color } });
  });
  chart($("#cmp-chart")).setOption(o, true);
  rows.sort((x, y) => (y.c ? y.c.r : -9) - (x.c ? x.c.r : -9));
  $("#cmp-table").innerHTML = `<thead><tr><th>#</th><th>מדד</th><th>מתאריך</th><th class="hide-m">ערך</th><th>עד תאריך</th><th class="hide-m">ערך</th><th>שינוי</th></tr></thead><tbody>` +
    rows.map(({ s, c }, i) => c ? `<tr><td>${i + 1}</td><td><span class="dot" style="--c:${s.color}"></span><span class="tk">${s.name}</span> <span class="muted small ltr">${s.sym}</span><small class="muted" style="display:block">${sourceAt(s,DATA[s.id],c.b)}</small>${(new Date(c.d0) - new Date(from)) > 10 * 864e5 ? ` <span class="pill yellow">נתונים מ-${dmy(c.d0)}</span>` : ""}</td>
      <td class="n">${dmy(c.d0)}</td><td class="n hide-m">${fmt(c.v0, s.dec)}</td><td class="n">${dmy(c.d1)}</td><td class="n hide-m">${fmt(c.v1, s.dec)}</td>
      <td class="n"><span class="pill ${c.r > 0 ? "green" : c.r < 0 ? "red" : "gray"}">${pct(c.r)}</span></td></tr>`
      : `<tr><td>${i + 1}</td><td>${s.name}</td><td colspan="5" class="muted">אין כיסוי לתקופה. הנתונים מתחילים ב־${dmy(DATA[s.id].d[0])}</td></tr>`).join("") + "</tbody>";
}

/* ---------- SUPPLIER ---------- */
const SP_DEFAULT = () => { const end = lastDateAll();
  return { base: addPeriod(end, "1Y"), now: end, demand: "", price: "", rows: [{ id: "lme_cu_3m", w: 55, usd: true }, { id: "cny_usd", w: 15, usd: true }] }; };
let sp = null;
const spSum = () => sp.rows.reduce((a, r) => a + (+r.w || 0), 0);
function spRowsHtml() {
  const opts=id=>(!DATA[id] || id==="jtgroup"?'<option selected disabled>בחרו מדד זמין</option>':"") + SERIES.filter(s=>s.id!=="jtgroup").map(s => `<option value="${s.id}" ${s.id === id ? "selected" : ""}>${s.sym} · ${s.name}</option>`).join("");
  const sum = spSum();
  return sp.rows.map((r, i) => { const s = BYID[r.id]||{ccy:"",color:"#9ba3ad"};
    const conv = !DATA[r.id] ? `<span class="conv">חסר מדד</span>` : s.ccy === "CNY" ? `<label class="conv"><input type="checkbox" data-i="${i}" data-k="usd" ${r.usd ? "checked" : ""}> המרה לדולר</label>`
      : `<span class="conv">בדולר</span>`;
    return `<div class="sp-row" style="border-inline-start:4px solid ${s.color}"><select data-i="${i}" data-k="id" aria-label="מדד">${opts(r.id)}</select>
      <input type="number" min="0" max="100" step="1" data-i="${i}" data-k="w" value="${r.w}" aria-label="משקל באחוזים">${conv}
      <button class="x" data-del="${i}" title="מחק">×</button></div>`; }).join("") +
    `<div class="sp-row fixed"><span>עלויות שלא השתנו (קבוע)</span><b id="sp-fixed" style="color:${sum > 100 ? "var(--red)" : "inherit"}">${Math.max(0, 100 - sum)}%</b></div>`;
}
function valAt(id, date, usd) {
  const d = DATA[id]; if (!d) return null;
  const i = idxLE(d, date); if (i < 0) return null;
  let v = d.v[i]; const used = d.d[i]; if(used!==date) return null;
  if (usd && BYID[id].ccy === "CNY") { const f = DATA.cny_usd; const j = f ? idxLE(f, date) : -1; if (j < 0 || f.d[j]!==date) return null; v *= f.v[j]; }
  return { v, used, lag: (new Date(date) - new Date(used)) / 864e5 };
}
function renderSupplier() {
  $("#sp-base").value = sp.base; $("#sp-now").value = sp.now; $("#sp-demand").value = sp.demand; $("#sp-price").value = sp.price;
  $("#sp-rows").innerHTML = spRowsHtml(); calcSupplier();
}
function calcSupplier() {
  if (sp.rows.every(r=>!!BYID[r.id])) store.set("sp", sp);
  const out = $("#sp-result"), notes = [], sum = spSum();
  const D = sp.demand === "" ? null : +sp.demand / 100;
  const answer = (color, q, a, p) => `<div class="answer" style="--sc:${color}"><span class="q">${q}</span><span class="a">${a}</span>${p ? `<p>${p}</p>` : ""}</div>`;
  const stop = msg => { out.innerHTML = `<h2>התשובה</h2>` + answer("var(--muted)", "לא ניתן לחשב", msg); };
  if (!sp.base || !sp.now || sp.base >= sp.now) return stop("בחר תאריך בסיס מוקדם מתאריך הבדיקה.");
  if (sum > 100) return stop(`סך המשקלות ${sum}%, יותר מ-100%. תקן את המשקלות.`);
  if(sum<=0 || sp.rows.some(r=>+r.w<0 || !Number.isFinite(+r.w))) return stop("נדרש משקל חיובי לכל רכיב פעיל.");
  let J = 0; const lines = [];
  for (const r of sp.rows) {
    const s = BYID[r.id], w = (+r.w || 0) / 100; if (!w) continue;
    if(!s || !DATA[r.id] || r.id==="jtgroup") return stop("מדד שנשמר אינו זמין לחישוב. יש לבחור מדד אחר.");
    const usd = r.usd && s.ccy === "CNY";
    const a = valAt(r.id, sp.base, usd), b = valAt(r.id, sp.now, usd);
    if (!a || !b) return stop(`אין נתונים ל-${s.name} בתאריכים שנבחרו, ולכן אין מסקנה.`);
    const series=DATA[r.id];
    notes.push(s.name+" · "+sourceAt(s,series,idxLE(series,a.used))+" עד "+sourceAt(s,series,idxLE(series,b.used))+" · "+dmy(b.used));

    if (s.ccy === "CNY" && !usd) notes.push(`${s.name} מחושב ביואן ללא המרה לדולר.`);
    const rr = b.v / a.v - 1; J += w * rr;
    lines.push(`<tr><td><span class="dot" style="--c:${s.color}"></span>${s.name} <span class="muted small ltr">${s.sym}</span></td><td class="n">${(w * 100).toFixed(0)}%</td>
      <td class="n ${cls(rr)}">${pct(rr)}</td><td class="n ${cls(w * rr)}"><b>${pct(w * rr)}</b></td></tr>`);
  }
  const price = +sp.price > 0 ? +sp.price : null;
  let color, a, p;
  if (D == null) { color = "var(--brand)"; a = `העלות השתנתה ב-${pctT(J)}`; p = "הזן כמה אחוז הספק מבקש כדי לקבל מסקנה."; }
  else if (D <= J + 0.005) { color = "var(--green)"; a = "הדרישה נתמכת"; p = `הספק מבקש ${pctT(D)} והשינוי המחושב הוא ${pctT(J)} לפי המשקלות שהוזנו.`; }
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
const route = () => {
  if (location.hash.startsWith("#view=")) {location.reload(); return;}
  show(location.hash.slice(1) || "home");
};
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
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).catch(() => {});
init();
