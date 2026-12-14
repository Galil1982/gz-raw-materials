/* GZ Raw Materials – app (no build step). Data comes from ./data, written by fetch.py in GitHub Actions. */
"use strict";

const CATALOG = [
  {id:"lme_cu_close", name:"נחושת · Copper", sym:"MCU", unit:"$ לטון", ccy:"USD",dec:2,color:"#BD6A28",label:"מחיר אחרון", source:"Stock Market Data"},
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
  const [{meta,data,missing,unlocked},benchmarks,fx]=await Promise.all([Market.load(CATALOG),LaborForm.load(),Quick.load()]);
  if(force && missing.length) throw Error("partial refresh");
  Object.keys(DATA).forEach(id=>delete DATA[id]);
  Object.assign(DATA, data); META=meta; LaborForm.setData(benchmarks); Quick.setRates(fx); Offer.data(benchmarks);
  monthly=Months.build(data,meta.updated_at);
  monthOptions=Months.list("2019-01",monthly.end).reverse().map(m=>`<option value="${m}">${Months.label(m)}</option>`).join("");
  SERIES=CATALOG.filter(s=>DATA[s.id]);
  if(!DATA[prSel]) prSel=SERIES[0].id;
  cmpSel=SimpleCompare.normalize(cmpSel);
  if(!cmpSel.length) cmpSel=SimpleCompare.normalize(SERIES.map(s=>s.id)).slice(0,2);
  const checks=Object.values(META.series).map(s=>Freshness.instant(s.collected_at)).filter(Boolean);
  const checked=checks.length?new Date(Math.max(...checks.map(t=>t.getTime()))).toISOString():null;
  const shown=Freshness.format(checked||META.updated_at);
  $("#stamp").textContent=shown?(checked?"בדיקה אחרונה: ":"איסוף הנתונים: ")+shown+" · שעון ישראל":"מועד הבדיקה אינו זמין";
  const notice=$("#market-note");
  const notices=[];
  if(!unlocked) notices.push("מחירי לונדון והפליז זמינים בקישור האישי. פתחו אותו פעם אחת בדפדפן הזה.");
  if(missing.length) notices.push("חלק מהנתונים לא נטענו. יש לרענן את הדף לפני בדיקת מחיר.");
  if(DATA.lme_cu_close && DATA.lme_cu_3m && DATA.lme_cu_close.d.at(-1)<DATA.lme_cu_3m.d.at(-1))
    notices.push("אחד ממקורות הנחושת טרם התעדכן. תאריך כל מחיר מוצג לצדו.");
  notice.classList.toggle("access-only",!unlocked&&notices.length===1);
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
function tileHtml(s, d, sub, chg, idPrefix, pressed, n=d.v.length-1) {
  if(n<0) return `<button class="tile" data-id="${s.id}" style="--tc:${s.color}" aria-pressed="${!!pressed}"><span class="l">${s.name} · ${s.sym}</span><span class="s">אין נתון בטווח שנבחר</span></button>`;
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
    <div class="s quote-date">${s.unit} · נתון מ־<bdi>${dmy(latest)}</bdi></div>
    <div class="s kind">${caption}</div>
    <div class="s source">${sourceAt(s,d,n)}</div>
    <div class="quote-checked" title="${Freshness.note}">${Freshness.label(META?.series[s.id])}</div>
    <div class="f"><span class="s">${sub}</span>${chg==null?"":`<span class="chg ${cls(chg)}">${pct(chg)}</span>`}</div>
    ${idPrefix ? `<div class="sp" id="${idPrefix}_${s.id}"></div>` : ""}</button>`;
}

/* ---------- HOME ---------- */
function renderHome(){Home.render();}

/* Monthly views always aggregate a single source series before limiting the dates. */
const CU_REF="lme_cu_3m", CU_CLOSE="lme_cu_close";
const copper=id=>id===CU_REF || id===CU_CLOSE;
let monthly, monthOptions="";
let prMonthly=store.get("prMonthly",false), cmpMonthly=store.get("cmpMonthly",false);
const monthRange={pr:store.get("prMonthRange",{n:12}),cmp:store.get("cmpMonthRange",{n:12})};
const monthlyPresets=[[3,"3 חודשים"],[6,"חצי שנה"],[12,"שנה"],[36,"3 שנים"],[60,"5 שנים"],[0,"הכול"]];
const validYM=v=>/^\d{4}-(?:0[1-9]|1[012])$/.test(v) && v>="2019-01" && v<=monthly.end;
function setMode(prefix,mode) {
  document.querySelectorAll("#"+prefix+"-modes button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.mode===mode));
  $("#"+prefix+"-daily").hidden=mode==="monthly";
  $("#"+prefix+"-monthly").hidden=mode!=="monthly";
}
function setMonths(prefix,from,to) {
  for (const [name,v] of [["from",from],["to",to]]) {
    const sel=$("#"+prefix+"-month-"+name);
    if(sel.dataset.end!==monthly.end) {
      sel.innerHTML=monthOptions;
      sel.dataset.end=monthly.end;
    }
    sel.value=validYM(v)?v:"";
  }
}
function monthBounds(prefix) {
  const state=monthRange[prefix];
  const end=validYM(state.to) ? state.to : monthly.end;
  const start=validYM(state.from) ? state.from : state.n===0?"2019-01":Months.shift(end,1-(state.n||12));
  setMonths(prefix,start,end);
  $("#"+prefix+"-month-ranges").innerHTML=monthlyPresets.map(([n,t])=>
    `<button class="btn ghost" aria-pressed="${state.n===n}" data-n="${n}">${t}</button>`).join("");
  return [start,end];
}
function selectPrice(id,asMonth=false) {
  if(!DATA[id]) return;
  prSel=id; prMonthly=asMonth;
  store.set("ovSel",id);store.set("prMonthly",asMonth);
  if(location.hash==="#prices") {renderPrices();$("#prices").scrollIntoView({block:"start"});}
  else location.hash="prices";
}
function bindMonths() {
  for(const [prefix,fn] of [["pr",renderPrices],["cmp",renderCompare]]) {
    const changeRange=range=>{monthRange[prefix]=range;store.set(prefix+"MonthRange",range);fn();};
    $("#"+prefix+"-month-ranges").onclick=e=>{
      const btn=e.target.closest("button[data-n]");
      if(btn) changeRange({n:Number(btn.dataset.n)});
    };
    for(const name of ["from","to"]) $("#"+prefix+"-month-"+name).onchange=()=>changeRange({
      from:$("#"+prefix+"-month-from").value,to:$("#"+prefix+"-month-to").value
    });
  }
  $("#pr-modes").onclick=e=>{
    const mode=e.target.closest("button")?.dataset.mode;
    if(mode==="monthly" && !prMonthly) selectPrice(copper(prSel)&&DATA[CU_REF]?CU_REF:prSel,true);
    else if(mode==="close") selectPrice(CU_CLOSE);
    else if(mode==="reference") selectPrice(CU_REF);
    else if(mode==="daily") selectPrice(prSel);
  };
  $("#pr-index").onchange=e=>{
    const id=e.target.value;
    selectPrice(copper(id)&&prMonthly&&DATA[CU_REF]?CU_REF:id,prMonthly);
  };
  $("#pr-month-source").onchange=e=>selectPrice(e.target.value,true);
  $("#monthly-link").onclick=()=>{
    monthRange.pr={n:12}; store.set("prMonthRange",monthRange.pr);
    selectPrice(CU_REF,true);
  };
  $("#cmp-modes").onclick=e=>{
    const b=e.target.closest("button"); if(!b) return;
    cmpMonthly=b.dataset.mode==="monthly";store.set("cmpMonthly",cmpMonthly);renderCompare();
  };
  $("#sp-modes").onclick=e=>{
    const b=e.target.closest("button"); if(!b) return;
    sp.monthly=b.dataset.mode==="monthly";renderSupplier();
  };
  for(const k of ["from","to"]) $("#sp-month-"+k).onchange=e=>{sp[k+"Month"]=e.target.value;calcSupplier();};
}
function renderPriceOptions(){
  const cu=copper(prSel), primary=DATA[CU_CLOSE]?CU_CLOSE:CU_REF;
  $("#pr-index").innerHTML=SERIES.filter(s=>!copper(s.id)||s.id===primary).map(s=>
    `<option value="${s.id}">${copper(s.id)?"נחושת לשלושה חודשים · LME":s.name+" · "+s.sym}</option>`).join("");
  $("#pr-index").value=cu?primary:prSel;
  const mode=prMonthly?"monthly":!cu?"daily":prSel===CU_CLOSE?"close":"reference";
  setMode("pr",mode);
  for(const [name,id] of [["close",CU_CLOSE],["reference",CU_REF]]) {
    $("#pr-modes [data-mode="+name+"]").hidden=!cu || !DATA[id];
    $("#pr-month-source [value="+id+"]").disabled=!DATA[id];
  }
  $("#pr-modes [data-mode=daily]").hidden=cu;
  $("#pr-basis").hidden=!prMonthly||!cu;
  if(cu) $("#pr-month-source").value=prSel;
  $("#pr-all").hidden=prMonthly;
  $("#pr-history").hidden=true;
  $("#pr-partial").hidden=true;
  $("#pr-summary").textContent="";
  $("#pr-chart").hidden=false;
  $("#pr-kpis").innerHTML="";
}
function monthlyHome() {
  const btn=$("#monthly-link");
  btn.hidden=!DATA[CU_REF];
  if(btn.hidden) return;
  const rows=monthly.buckets(CU_REF), end=rows.get(monthly.end), prev=rows.get(Months.shift(monthly.end,-1));
  $("#month-preview").innerHTML=end?.ok?
    `${Months.label(end.ym)} · <bdi>${fmt(end.mean,2)}</bdi> דולר לטון`+
    (prev?.ok?` · <bdi class="${cls(end.mean/prev.mean-1)}">${pct(end.mean/prev.mean-1)}</bdi> לעומת ${Months.label(prev.ym)}`:"")+
    ` · ייחוס · Westmetall · עד ${dmy(end.last)}`:"לצפייה בממוצעי הייחוס של Westmetall";
}
const kpi=(l,v,sub)=>`<div class="kpi"><span class="l">${l}</span><span class="v">${v}</span><span class="s">${sub}</span></div>`;
function priceMonths(from,to) {
  const s=BYID[prSel], d=DATA[prSel], rows=monthly.buckets(prSel);
  const months=Months.list(from,to), points=months.map(k=>rows.get(k));
  const ok=points.filter(p=>p?.ok), a=ok.at(0), b=ok.at(-1);
  const complete=ok.length===months.length && ok.length>1;
  const dec=Math.max(2,s.dec), price=p=>fmt(p.mean,dec);
  const source=p=>sourceAt(s,d,p.stop);
  const change=complete?b.mean/a.mean-1:null;
  const pill=$("#pr-pill"), summary=$("#pr-summary");
  $("#pr-title").innerHTML=`${s.name} <span class="muted ltr">${s.sym}</span> · ממוצע חודשי`;
  $("#pr-sub").textContent=`${s.unit} · ממוצע המחירים שפורסמו בכל חודש · ${sourceAt(s,d,d.d.length-1)} · נתון אחרון ${dmy(d.d.at(-1))}`;
  $("#pr-checked").replaceChildren(Freshness.node(META?.series[s.id]));
  const current=rows.get(monthly.current);
  if(current && current.count && to===monthly.end && from<=to) {
    const partial=$("#pr-partial");
    partial.hidden=false;
    partial.innerHTML=`<strong>${Months.label(monthly.current)} · חודש חלקי</strong> <bdi>${price(current)}</bdi> ${s.unit} · ${current.count} תצפיות עד ${dmy(current.last)} · ${source(current)}. מחוץ להשוואה.`;
  }
  pill.className="pill "+(change>0?"green":change<0?"red":"gray");
  pill.innerHTML=complete?`<bdi>${pct(change)}</bdi> בתקופה`:`${ok.length} חודשים זמינים`;
  if(!months.length) summary.textContent="חודש ההתחלה מאוחר מחודש הסיום. יש לשנות את הטווח.";
  else if(!ok.length) summary.textContent="אין חודש שהסתיים עם מספיק נתונים בטווח שנבחר."+(s.short?" להיסטוריה ארוכה יותר בחר במחירי ייחוס.":"");
  else if(ok.length<months.length) summary.textContent=`יש נתונים ל־${ok.length} מתוך ${months.length} חודשים. אין שינוי מחושב לכל הטווח.`+(s.short?" להיסטוריה משנת 2019 בחר במחירי ייחוס.":"");
  else if(ok.length===1) summary.textContent="בחר שני חודשים שונים כדי לחשב את השינוי.";
  else {
    const direction=change>0?"עלה":change<0?"ירד":"נשאר ללא שינוי";
    summary.innerHTML=`הממוצע ${direction}${change?` ב־<bdi>${pctT(Math.abs(change))}</bdi>`:""} בין ${Months.label(a.ym)} ל${Months.label(b.ym)}.`;
  }
  if(b) {
    const prev=rows.get(Months.shift(b.ym,-1));
    const one=p=>kpi(Months.label(p.ym),price(p),p.count+" תצפיות · עד "+dmy(p.last));
    $("#pr-kpis").innerHTML=(a!==b ? one(a) : "")+one(b)+
      (complete?kpi("שינוי בממוצע",`<span class="${cls(change)}">${pct(change)}</span>`,ok.length+" חודשים"):"")+
      (prev?.ok && ok.length>2 && prev.ym>=from ? kpi("לעומת החודש הקודם",pct(b.mean/prev.mean-1),Months.label(b.ym)+" מול "+Months.label(prev.ym)):"");
  }
  const cv=$("#pr-chart");
  cv.hidden=ok.length<2;
  if(!cv.hidden) {
    const o=baseOpt();
    o.grid.left=innerWidth<600?72:95;
    o.xAxis={...o.xAxis,type:"category",data:months.map(Months.label),boundaryGap:false};
    o.yAxis={...axisStyle,type:"value",scale:true,axisLabel:{color:"#67708A",formatter:v=>fmt(v,s.ccy==="FX"?5:0)}};
    o.dataZoom[1].labelFormatter=i=>Months.label(months[i]||from);
    o.tooltip.confine=true;
    o.tooltip.valueFormatter=v=>fmt(v,dec);
    o.series=[{name:"ממוצע",type:"line",symbol:"circle",symbolSize:6,showSymbol:ok.length<25,connectNulls:false,
      data:points.map(p=>p?.ok?p.mean:null),lineStyle:{width:2.6,color:s.color},itemStyle:{color:s.color},areaStyle:{color:s.color+"16"}}];
    const c=chart(cv); c.setOption(o,true);c.resize();
  } else charts["pr-chart"]?.clear();
  $("#pr-history").hidden=!months.length;
  $("#pr-month-table").innerHTML='<thead><tr><th>חודש</th><th>ממוצע</th><th>תצפיות</th><th>עד תאריך</th><th>מקור</th></tr></thead><tbody>'+
    months.slice().reverse().map(k=>{
      const p=rows.get(k);
      return `<tr><td>${Months.label(k)}</td>`+(p?.ok?
        `<td class="n">${price(p)}</td><td>${p.count}</td><td>${dmy(p.last)}</td><td>${source(p)}</td>`:
        `<td colspan="4">${p?.reason||"אין נתונים"}</td>`)+"</tr>";
    }).join("")+"</tbody>";
}

/* ---------- PRICES ---------- */
let prRange = store.get("ovRange", "1M"), prCustom = store.get("ovCustom", {}), prSel = store.get("ovSel", "lme_cu_close");
function renderPrices() {
  renderPriceOptions();
  if(prMonthly) return priceMonths(...monthBounds("pr"));
  const [from, to] = rangeDates(prRange, prCustom);
  $("#pr-custom").classList.toggle("hidden", prRange !== "CUSTOM");
  $("#pr-tiles").innerHTML = SERIES.filter(s=>s.id!==CU_REF).map(s=>{
    const d=DATA[s.id], c=change(d,from,to);
    const label=!c?"אין השוואה":Date.parse(c.d0)-Date.parse(from)>3*864e5?"מ־"+dmy(c.d0):"בתקופה";
    const i=idxLE(d,to);
    return tileHtml(s,d,label,c?.r,"ps",s.id===prSel,i>=0 && d.d[i]>=from ? i : -1);
  }).join("");
  SERIES.forEach(s => { const el = document.getElementById("ps_" + s.id); if (el && DATA[s.id] && el.offsetParent) spark(el, DATA[s.id], from, to, s.color); });
  renderDetail(from, to);labelHelp();
}
function renderDetail(from, to) {
  const s = BYID[prSel], d = DATA[prSel];
  if(!d) return;
  $("#pr-title").innerHTML = `${s.name} <span class="muted ltr" style="font-size:15px">${s.sym}</span>` + ((s.id==="lme_cu_3m" || s.id==="lme_cu_close") ? '<button class="ib" data-ib="mcu">?</button>' : "");
  const tail=d.d.length-1;
  $("#pr-checked").replaceChildren(Freshness.node(META?.series[s.id]));
  const details=[s.unit, sideLabel(s,d,tail),sourceAt(s,d,tail),"נתון אחרון "+dmy(d.d[tail])];
  if(s.id==="lme_cu_close") details.push("היסטוריה מאותו מקור מ־"+dmy(d.d[0]));
  if(s.ccy==="FX") details.push("היסטוריה מ־FRED וציטוט אחרון מ־Yahoo לפי מועד הפרסום.");
  if(s.id==="lme_cu_3m") details.push("מחיר ייחוס לשלושה חודשים, נפרד ממחיר הסגירה.");
  if(s.id==="brass_idx") details.push("60% נחושת ו־40% אבץ לפי מחירי מזומן.");
  $("#pr-sub").textContent=details.join(" · ");
  if(s.id.startsWith("comex_hg")) $("#pr-sub").textContent+=" סדרת החוזים עשויה לעבור מחודש מסירה אחד לאחר.";
  const pill = $("#pr-pill");
  
  const c = change(d, from, to);
  pill.className = "pill " + (!c ? "gray" : c.r > 0 ? "green" : c.r < 0 ? "red" : "gray");
  pill.textContent = c ? (c.r >= 0 ? "▲ " : "▼ ") + pctT(c.r) + " בתקופה" : "אין נתונים בטווח";
  if(!c) {
    const i=idxLE(d,to),single=i>=0 && d.d[i]>=from;
    charts["pr-chart"]?.clear(); $("#pr-chart").hidden=true;
    pill.textContent=single?"תצפית יחידה":"אין נתונים בטווח";
    if(single) $("#pr-kpis").innerHTML=kpi(dmy(d.d[i]),fmt(d.v[i],s.dec),sourceAt(s,d,i));
    $("#pr-summary").textContent=from>to?"תאריך ההתחלה מאוחר מתאריך הסיום.":"אין שתי תצפיות להשוואה בטווח שנבחר.";
    return;
  }
  const a=c.a,b=c.b;
  const truncated=d.d[0]>from && (Date.parse(d.d[0])-Date.parse(from))>3*864e5;
  if(truncated) pill.innerHTML=`מ־${dmy(c.d0)} · <bdi>${pct(c.r)}</bdi>`;
  $("#pr-summary").innerHTML=`<bdi>${fmt(c.v1,s.dec)}</bdi> ${s.unit} ב־${dmy(c.d1)} · ${c.r===0?"ללא שינוי":(c.r>0?"עלייה":"ירידה")+" של <bdi>"+pctT(Math.abs(c.r))+"</bdi>"} לעומת ${dmy(c.d0)}.`+(truncated?" מוצג החלק הזמין בלבד.":"");
  if(s.ccy==="FX") $("#pr-sub").textContent+=" התחלה · "+sourceAt(s,d,a)+" · סוף · "+sourceAt(s,d,b);
  const pts = []; let hi = -Infinity, lo = Infinity, hiD, loD;
  for (let i = a; i <= b; i++) { pts.push([d.d[i], d.v[i]]); if (d.v[i] > hi) { hi = d.v[i]; hiD = d.d[i]; } if (d.v[i] < lo) { lo = d.v[i]; loD = d.d[i]; } }
  const o = baseOpt();
  o.tooltip.valueFormatter = v => fmt(v, s.dec);
  o.yAxis = { type: "value", scale: true, ...axisStyle, axisLabel: { color: "#67708A", formatter: v => fmt(v, Math.min(s.dec, 3)) } };
  o.series = [{ type: "line", data: pts, symbol: "none", lineStyle: { width: 2.2, color: s.color },
    areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: s.color + "30" }, { offset: 1, color: s.color + "00" }]) } }];
  o.tooltip.confine=true;
  o.grid.left=s.ccy==="FX"?82:70;
  o.grid.right=28;
  o.yAxis.axisLabel.formatter=v=>fmt(v,s.ccy==="FX"?6:Math.min(4,s.dec));
  chart($("#pr-chart")).setOption(o, true);
  chart($("#pr-chart")).resize();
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
function renderCompare(){SimpleCompare.render();}

/* ---------- SUPPLIER ---------- */
const SP_DEFAULT = () => { const end = lastDateAll();
  return { base: addPeriod(end, "1Y"), now: end, demand: "", price: "", rows: DATA.lme_cu_3m ? [{ id: "lme_cu_3m", w: 55, usd: true }, { id: "cny_usd", w: 15, usd: true }] : [{id:"dce_pp",w:0,usd:true}] }; };
let sp = null;
const activeCosts = () => LaborForm.isolate()?[]:sp.rows;
const spSum = () => activeCosts().reduce((a,r)=>a+(+r.w||0),LaborForm.active()?(+sp.labor.weight||0):0);
function spRowsHtml() {
  const opts=id=>(!DATA[id] || id==="jtgroup"?'<option selected disabled>בחרו מדד זמין</option>':"") + SERIES.filter(s=>s.id!=="jtgroup").map(s => `<option value="${s.id}" ${s.id === id ? "selected" : ""}>${Quick.option(s.id)}</option>`).join("");
  const sum = spSum();
  return sp.rows.map((r, i) => { const s = BYID[r.id]||{ccy:"",color:"#9ba3ad"};
    const conv = !DATA[r.id] ? `<span class="conv">חסר מדד</span>` : s.ccy === "CNY" ? `<label class="conv"><input type="checkbox" data-i="${i}" data-k="usd" ${r.usd ? "checked" : ""}> המרה לדולר</label>`
      : `<span class="conv">בדולר</span>`;
    return `<div class="sp-row" style="border-inline-start:4px solid ${s.color}"><select data-i="${i}" data-k="id" aria-label="מדד">${opts(r.id)}</select>
      <input type="number" min="0" max="100" step="1" data-i="${i}" data-k="w" value="${Number.isFinite(+r.w)? +r.w:0}" aria-label="משקל באחוזים">${conv}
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
  setMode("sp",sp.monthly?"monthly":"daily");
  if(sp.monthly) {
    if(!sp.fromMonth) sp.fromMonth=Months.shift(monthly.end,-1);
    if(!sp.toMonth) sp.toMonth=monthly.end;
    setMonths("sp",sp.fromMonth,sp.toMonth);
  }
  $("#sp-base").value = sp.base; $("#sp-now").value = sp.now; $("#sp-demand").value = sp.demand; $("#sp-price").value = sp.price;
  LaborForm.configure();
  $("#sp-rows").innerHTML = spRowsHtml(); calcSupplier();
}
function calcSupplier() {
  if (sp.rows.every(r=>!!BYID[r.id])) store.set("sp", sp);
  const out = $("#sp-result"), notes = [], sum = spSum();
  const D = sp.demand === "" ? null : +sp.demand / 100;
  const answer = (color, q, a, p) => `<div class="answer" style="--sc:${color}"><span class="q">${q}</span><span class="a">${a}</span>${p ? `<p>${p}</p>` : ""}</div>`;
  const stop = msg => { out.innerHTML = `<h2>התשובה</h2>` + answer("var(--muted)", "לא ניתן לחשב", msg); };
  const fixed=$("#sp-fixed");
  if(fixed){fixed.textContent=Number(Math.max(0,100-sum).toFixed(6))+"%"; fixed.style.color=sum>100?"var(--red)":"inherit";}
  const labor=LaborForm.active()?LaborForm.read():null;
  if(labor?.error) return stop(labor.error);
  if(labor && sp.demand!=="" && (!Number.isFinite(D)||D<0))return stop("הזן דרישת התייקרות תקינה.");
  const range=labor?labor.range:sp.monthly ? (validYM(sp.fromMonth)&&validYM(sp.toMonth)?Months.label(sp.fromMonth)+" עד "+Months.label(sp.toMonth):"") : dmy(sp.base)+" עד "+dmy(sp.now);
  if(!labor && sp.monthly && (!range || sp.fromMonth>=sp.toMonth)) return stop("בחר שני חודשים שהסתיימו, מהמוקדם למאוחר.");
  if (!labor && !sp.monthly && (!sp.base || !sp.now || sp.base >= sp.now)) return stop("בחר תאריך בסיס מוקדם מתאריך הבדיקה.");
  if (sum > 100 + 1e-9) return stop(`סך המשקלות ${sum}%, יותר מ-100%. תקן את המשקלות.`);
  if(sum<=0 || activeCosts().some(r=>+r.w<0 || !Number.isFinite(+r.w))) return stop("נדרש משקל חיובי לכל רכיב פעיל.");
  let J = 0; const lines = [];
  for (const r of activeCosts()) {
    const s = BYID[r.id], w = (+r.w || 0) / 100; if (!w) continue;
    if(!s || !DATA[r.id] || r.id==="jtgroup") return stop("מדד שנשמר אינו זמין לחישוב. יש לבחור מדד אחר.");
    const usd = r.usd && s.ccy === "CNY";
    const series=DATA[r.id];
    let a,b;
    if(labor) {
      const buckets=monthly.buckets(r.id,usd);
      const periodValue=p=>Labor.aggregate(p,m=>buckets.get(m));
      const first=periodValue(sp.labor.from),last=periodValue(sp.labor.to);
      if(!first || !last) return stop(`אין כיסוי מלא ל${s.name} או לשער ההמרה בתקופות שנבחרו. ${s.short?"אפשר לבחור במחיר הייחוס במקום בסגירה. ":""}אין מסקנה.`);
      a={v:first.mean};b={v:last.mean};
      notes.push(`${s.name} · ${sourceAt(s,series,last.stop)}${usd?" × FRED":""} · ${labor.range} · <bdi>${fmt(a.v,Math.max(2,s.dec))}</bdi> לעומת <bdi>${fmt(b.v,Math.max(2,s.dec))}</bdi> ${usd?"דולר לטון":s.unit} · עד ${dmy(last.last)}`);
    } else if(sp.monthly) {
      const rows=monthly.buckets(r.id,usd);
      const first=rows.get(sp.fromMonth),last=rows.get(sp.toMonth);
      for(const [ym,row] of [[sp.fromMonth,first],[sp.toMonth,last]]) {
        if(!row?.ok) return stop(`${s.name} · ${Months.label(ym)} · ${row?.reason||"אין נתונים לחודש זה"}. אין מסקנה.`);
      }
      a={v:first.mean};b={v:last.mean};
      const print=p=>`${Months.label(p.ym)} · <bdi>${fmt(p.mean,Math.max(s.dec,2))}</bdi> (${p.count} תצפיות עד ${dmy(p.last)})`;
      notes.push(`${s.name} · ${sourceAt(s,series,last.stop)}${usd?" × FRED · המרה יומית לדולר":""} · ${usd?"דולר לטון":s.unit}<br>${print(first)}<br>${print(last)}`);
    } else {
      a=valAt(r.id,sp.base,usd); b=valAt(r.id,sp.now,usd);
      if (!a || !b) return stop(`אין נתונים ל${s.name} בתאריכים שנבחרו, ולכן אין מסקנה.`);
      notes.push(s.name+" · "+sourceAt(s,series,idxLE(series,a.used))+" עד "+sourceAt(s,series,idxLE(series,b.used))+" · "+dmy(b.used));
    }
    if (s.ccy === "CNY" && !usd) notes.push(`${s.name} מחושב ביואן ללא המרה לדולר.`);
    const rr = b.v / a.v - 1; J += w * rr;
    lines.push(`<tr><td><span class="dot" style="--c:${s.color}"></span>${s.name} <span class="muted small ltr">${s.sym}</span></td><td class="n">${Number((w * 100).toFixed(6))}%</td>
      <td class="n ${cls(rr)}">${pct(rr)}</td><td class="n ${cls(w * rr)}"><b>${pct(w * rr)}</b></td></tr>`);
  }
  let laborHTML="";
  if(labor){
    const r=LaborForm.result(labor,J,D);
    if(!r)return stop("לא ניתן לחשב את תרומת העבודה. בדוק את הקלט.");
    J=r.x.total; laborHTML=r.html;
    lines.push(`<tr><td>כוח אדם · ${labor.fxName}</td><td class="n">${Number(sp.labor.weight)}%</td><td class="n">${pct(r.x.usd)}</td><td class="n"><b>${pct(r.x.contribution)}</b></td></tr>`);
  }
  const price = +sp.price > 0 ? +sp.price : null;
  let color, a, p;
  if(labor && LaborForm.isolate() && D!=null) {
    color="var(--brand)";
    a=J+1e-12>=D?"רכיב העבודה לבדו יכול להסביר את הדרישה":"רכיב העבודה לבדו אינו מסביר את הדרישה";
    p=`הספק מבקש <bdi>${pctT(D)}</bdi>. השינוי המחושב בעלות המוצר עקב העבודה הוא <bdi>${pct(J)}</bdi>.`;
  }
  else if (D == null) { color = "var(--brand)"; a = J===0?"העלות לא השתנתה":`העלות ${J>0?"עלתה":"ירדה"} ב־<bdi>${pctT(Math.abs(J))}</bdi>`; p = "הזן כמה אחוז הספק מבקש כדי לקבל מסקנה."; }
  else if (D <= J + 1e-12) { color = "var(--green)"; a = "הדרישה נתמכת"; p = `הספק מבקש ${pctT(D)} והשינוי המחושב הוא ${pctT(J)} לפי המשקלות שהוזנו.`; }
  else if (J <= 0) { color = "var(--red)"; a = "הדרישה לא נתמכת"; p = `העלויות לפי השוק ירדו או לא השתנו (${pctT(J)}), והספק מבקש ${pctT(D)}. מומלץ לדחות ולבקש פירוט עלויות.`; }
  else if (D - J <= 0.02) { color = "var(--amber)"; a = "נתמכת חלקית"; p = `הספק מבקש ${pctT(D)} והשוק תומך ב-${pctT(J)}. מומלץ להציע עד ${pctT(J)}.`; }
  else { color = "var(--red)"; a = `גבוהה ב-${((D - J) * 100).toFixed(1)} נק' אחוז`; p = `השוק תומך ב-${pctT(J)} בלבד. מומלץ להציע עד ${pctT(J)} ולבקש מהספק פירוט מבנה עלויות.`; }
  out.innerHTML = `<div class="card-h"><h2>התשובה</h2><span class="muted small">${range}</span></div>
    ${answer(color, "האם השוק תומך בדרישת הספק?", a, p)}
    <div class="nums">
      <div class="nb"><span class="l">שינוי עלות משוקלל</span><span class="v ${cls(J)}">${pct(J)}</span><span class="s">לפי המדדים והמשקלות</span></div>
      <div class="nb"><span class="l">הספק מבקש</span><span class="v">${D == null ? "—" : pct(D)}</span><span class="s">${D == null ? "לא הוזן" : "פער " + pct(D - J)}</span></div>
      ${price ? `<div class="nb"><span class="l">אומדן מחיר ליחידה</span><span class="v">${fmt(price * (1 + J), 2)}</span><span class="s">במקום ${fmt(price, 2)} היום</span></div>
      <div class="nb"><span class="l">מחיר שהספק מבקש</span><span class="v">${D == null ? "—" : fmt(price * (1 + D), 2)}</span><span class="s">${D == null || D <= J ? "" : "חיסכון אפשרי " + fmt(price * (D - J), 2) + " ליחידה"}</span></div>` : ""}
    </div>
    ${laborHTML}
    <details class="how" open><summary>פירוט החישוב</summary>
      <div class="tbl"><table><thead><tr><th>רכיב</th><th>משקל</th><th>שינוי במדד</th><th>השפעה</th></tr></thead><tbody>${lines.join("")}
      <tr><td>קבוע</td><td class="n">${Number(Math.max(0,100-sum).toFixed(6))}%</td><td class="n">0.00%</td><td class="n">0.00%</td></tr>
      <tr><td><b>סה"כ</b></td><td></td><td></td><td class="n ${cls(J)}"><b>${pct(J)}</b></td></tr></tbody></table></div></details>
    ${notes.length ? `<ul class="warn sources">${notes.map(n => `<li>${n}</li>`).join("")}</ul>` : ""}
    <p class="muted small" style="margin:0">רמת הוודאות ${labor?labor.quality:notes.length ? "בינונית" : "תלויה בדיוק המשקלות"}. החישוב מניח שהמשקלות נכונים ושהספק קונה במחירי שוק. הוא לא כולל מלאי ישן, חוזים קבועים, גידור, הובלה ושינויים ברווחיות.</p>`;
}
function bindSupplier() {
  LaborForm.bind();
  ["base", "now", "demand", "price"].forEach(k => $("#sp-" + k).addEventListener("input", e => { sp[k] = e.target.value; calcSupplier(); }));
  $("#sp-rows").addEventListener("input", e => {
    const t = e.target, i = +t.dataset.i, k = t.dataset.k; if (k == null) return;
    if (sp.labor) sp.labor.confirm=false;
    if (sp.labor) $("#lb-confirm").checked=false;
    if (k === "usd") sp.rows[i].usd = t.checked; else if (k === "w") sp.rows[i].w = t.value; else { sp.rows[i].id = t.value; sp.rows[i].usd = true; }
    if (k === "id") $("#sp-rows").innerHTML = spRowsHtml();
    else if (k === "w") { const sum = spSum(), f = $("#sp-fixed"); f.textContent = Math.max(0, 100 - sum) + "%"; f.style.color = sum > 100 ? "var(--red)" : "inherit"; }
    calcSupplier();
  });
  $("#sp-rows").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (!b) return; sp.rows.splice(+b.dataset.del, 1); if(sp.labor)sp.labor.confirm=false; renderSupplier(); });
  $("#sp-add").onclick = () => { sp.rows.push({ id: "dce_pp", w: 0, usd: true }); renderSupplier(); };
  $("#sp-reset").onclick = () => { sp = SP_DEFAULT(); LaborForm.clear(); renderSupplier(); };
}

Object.assign(INFO,{
  repeat:["בדיקת התייקרות נוספת","מתחילים במחיר האחרון שסוכם ובבקשה החדשה. את השינוי בשוק בודקים מתאריך ההעלאה הקודמת. כדי לקבוע השפעה על המוצר כולו דרושים גם משקל החומר והבסיס שעליו הוסכם."],
  compound:["איך מצטברים אחוזים?","כל תוספת מחושבת על המחיר המעודכן. לדוגמה, 4% ואחריהם 6% הופכים מחיר של 100 ל־104 ואז ל־110.24. זו המחשה בלבד. השינוי המצטבר הוא 10.24%."],
  resetbase:["מאיזה מחיר בודקים?","אם המחיר האחרון כבר סגר את הפער בעלויות עד אותו מועד, בודקים את השינוי שקרה אחריו. כשבודקים מבסיס מוקדם יותר, מביאים בחשבון גם את ההתייקרות שכבר אושרה. חלק החומר צריך להתייחס לבסיס שנבחר."],
  pair:["חומר גלם ומטבע","בחר את המדינה שבה מיוצר המוצר. אם בחרת בסין, CNY/USD מציג כמה דולרים שווה יואן אחד. מחיר נחושת ביואן מתקבל מחלוקת המחיר בדולר בשער הזה."],
  claim:["בדיקת דרישת ספק","בחר את החומר, מדינת הייצור ומטבע העסקה. הזן את אחוז ההעלאה ואת חלקו של החומר בעלות המוצר. השינוי המחושב הוא אומדן, והוא אינו מוכיח שהספק מרוויח או מפסיד."],
  offer:["מה משמעות הפער?","הפער הוא הדרישה פחות השינוי שחושב. אם הספק מבקש 6% והעלות עלתה לפי החישוב ב־4%, הפער הוא 2 נקודות אחוז. שדה ריק משאיר את ההשוואה ללא דרישה."],
  tiles:["טווח המדדים","התקופה משנה את הגרף ואת אחוז השינוי בכל כרטיס. בשדה תאריכים אפשר לבחור גם מועד סיום היסטורי. לחץ על כרטיס כדי לראות את הגרף המלא."],
  rank:["העליות והירידות","הדירוג מתחיל בשלושה חודשים. אפשר לעבור לחודש או לחצי שנה בלי לשנות את שאר הגרפים. מדד שאין לו כיסוי מספיק לא מדורג."],
  latest:["איך נבחר המחיר?","לכל מדד נבחר המקור העדכני שמכסה את כל הטווח. לא מחברים מחיר משני מקורות שונים בקו נחושת אחד. המקור והתאריך מופיעים בטבלה."],
  lci:["מדד עלות העבודה (Labor Cost Index – LCI)","במדינות האיחוד האירופי נמדדת עלות המעסיק לשעה. בסין ובישראל נשתמש בשכר בתעשייה כאומדן. בטייוואן נמדדת עלות ליחידת תפוקה. בסימון התיבה משווים את החומר, העבודה והמטבע באותן תקופות."],
  weights:["מה להזין במשקלות?","מזינים את חלקו של כל רכיב בעלות המוצר לפני השינוי. לדוגמה, אם החומר עלה 60 מתוך 100, הזן 60. חלק העלות שנותר נחשב קבוע. אין לכלול את אותו רכיב פעמיים."],
  refresh:["רענון נתונים ועיצוב","לחיצה על רענון טוענת את הגרסה האחרונה שפורסמה, כולל הגרפים והמחירים. תאריך המסחר מוצג בכל מדד. הבדיקות השמורות נשארות במכשיר."]
});
let bubbleOwner;
function closeHelp(focus=false){
  const pop=$("#ib-pop");pop.hidden=true;
  if(bubbleOwner){
    bubbleOwner.setAttribute("aria-expanded","false");
    if(focus)bubbleOwner.focus({preventScroll:true});
    bubbleOwner=null;
  }
}
function labelHelp(){
  for(const b of document.querySelectorAll(".ib[data-ib]")){
    b.type="button";b.setAttribute("aria-label","הסבר על "+(INFO[b.dataset.ib]?.[0]||"המדד"));
    b.setAttribute("aria-controls","ib-pop");
    b.setAttribute("aria-expanded",String(b===bubbleOwner));
  }
}
document.addEventListener("click",e=>{
  const b=e.target.closest(".ib"),pop=$("#ib-pop");
  if(!b){
    if(e.target.closest("#ib-dismiss"))closeHelp(true);
    else if(!e.target.closest("#ib-pop"))closeHelp();
    return;
  }
  e.preventDefault();
  if(b===bubbleOwner){closeHelp(true);return;}
  closeHelp();bubbleOwner=b;
  const [title,body]=INFO[b.dataset.ib];
  pop.innerHTML='<h4 id="help-name">'+title+'</h4><p>'+body+'</p><button type="button" id="ib-dismiss" aria-label="סגירת ההסבר">×</button>';
  b.setAttribute("aria-expanded","true");pop.hidden=false;
  pop.style.top=pop.style.left="";
  if(innerWidth>640){
    const r=b.getBoundingClientRect();
    pop.style.top=Math.max(8,Math.min(innerHeight-pop.offsetHeight-8,r.bottom+8))+"px";
    pop.style.left=Math.max(8,Math.min(innerWidth-pop.offsetWidth-8,r.left-pop.offsetWidth/2))+"px";
  }
  $("#ib-dismiss").focus({preventScroll:true});
});
window.addEventListener("keydown",e=>{if(e.key==="Escape")closeHelp(true);});
window.addEventListener("resize",()=>closeHelp());

/* ---------- navigation & init ---------- */
const VIEWS = ["home", "prices", "compare", "supplier", "supplier-details", "calculator"];
function show(v) {
  if(v==="copper-china"){Quick.example();Claim.useQuick();v="supplier";history.replaceState(null,"",location.pathname+location.search+"#supplier");}
  closeHelp();
  const market=v==="home-market";
  if (!VIEWS.includes(v)) v = "home";
  const tab=(v==="calculator"||v==="supplier-details")?"supplier":v==="prices"?"home":v;
  $(".app").classList.toggle("quick-first",v==="supplier"||v==="supplier-details"||v==="home");
  document.querySelectorAll("section[data-view]").forEach(x => { x.hidden = x.dataset.view !== (v==="prices"?"home":v); });
  document.querySelectorAll("#tabs a").forEach(a => { if (a.dataset.view === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("#prices").hidden=true;
  ({ home: renderHome, prices: ()=>{renderHome();$("#prices").hidden=false;renderPrices();}, compare: renderCompare, supplier: Claim.render, "supplier-details": Quick.render, calculator: renderSupplier })[v]();
  Object.values(charts).forEach(c => c.resize());
  labelHelp();
  if(v==="prices")$("#prices").scrollIntoView({block:"start"});
  else if(market)$("#home-market").scrollIntoView({block:"start"});
  else scrollTo(0, 0);
}
const route = () => {
  if (location.hash.startsWith("#view=")) {location.reload(); return;}
  show(location.hash.slice(1) || "home");
};
async function init() {
  Refresh.bind();
  try { await loadAll(); }
  catch (e) { $("#stamp").textContent = "שגיאה בטעינת נתונים"; console.error(e); return; }
  sp = store.get("sp", null) || SP_DEFAULT();
  Home.bind();
  bindMonths();
  segButtons($("#pr-ranges"), () => prRange, r => { prRange = r; store.set("ovRange", r); renderPrices(); });
  segButtons($("#cmp-ranges"), () => cmpRange, r => { cmpRange = r; store.set("cmpRange", r); renderCompare(); });
  const end = lastDateAll();
  [["pr", prCustom, "ovCustom", renderPrices], ["cmp", cmpCustom, "cmpCustom", renderCompare]].forEach(([p, obj, key, fn]) => {
    $(`#${p}-from`).value = obj.from || addPeriod(end, "1Y"); $(`#${p}-to`).value = obj.to || end;
    obj.from = $(`#${p}-from`).value; obj.to = $(`#${p}-to`).value;
    [["from", `#${p}-from`], ["to", `#${p}-to`]].forEach(([k, sel]) => $(sel).addEventListener("change", e => { obj[k] = e.target.value; store.set(key, obj); fn(); }));
  });
  $("#prices-back").onclick=e=>{e.preventDefault();location.hash="home-market";};
  $("#pr-tiles").onclick=e=>{
    const t=e.target.closest(".tile[data-id]"); if(!t) return;
    selectPrice(t.dataset.id);
    $(".price-intro").scrollIntoView({behavior:"smooth"});
  };
  const openPrices=(id,rank=false)=>Home.open(id,rank);
  $("#home-tiles").onclick = e => { const t = e.target.closest(".tile[data-id]"); if (t) openPrices(t.dataset.id); };
  ["#home-up", "#home-down"].forEach(s => { $(s).onclick = e => { const t = e.target.closest(".drow"); if (t) openPrices(t.dataset.id,true); }; });
  $("#cmp-select").onclick = e => { const b = e.target.closest(".chip"); if (!b) return; const id = b.dataset.id;
    cmpSel = cmpSel.includes(id) ? cmpSel.filter(x => x !== id) : [...cmpSel, id]; store.set("cmpSel", cmpSel); renderCompare(); };
  $("#q-go").onclick = () => { if(sp.labor)sp.labor.on=false; sp.monthly=false; sp.demand = $("#q-demand").value; if ($("#q-base").value) sp.base = $("#q-base").value; sp.now = lastDateAll(); store.set("sp", sp); location.hash = "calculator"; };
  bindSupplier();
  Quick.bind();
  Claim.bind();
  window.addEventListener("hashchange", route);
  route();
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).catch(() => {});
init();

