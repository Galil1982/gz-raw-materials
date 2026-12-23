"use strict";
/* Separate, user-selected dashboard. The existing home view is unchanged. */
const Overview=(()=>{
 const DEFAULT=["lme_cu_close","dce_pp","usd_cny","usd_ils"];
 const LABELS={lme_cu_close:"נחושת MCU",dce_pp:"פוליפרופילן",usd_cny:"דולר / יואן",usd_ils:"דולר / שקל",comex_hg_t:"נחושת COMEX",twd_usd:"דולר / טאיוואני",lme_zn_cash:"אבץ LME",lme_cu_cash:"נחושת מזומן",jtgroup:"מניית Jintian"};
 const UNITS={lme_cu_close:"דולר לטון",dce_pp:"יואן לטון",usd_cny:"יואן לדולר",usd_ils:"ש״ח לדולר",comex_hg_t:"דולר לטון",twd_usd:"דולר טאיוואני לדולר",lme_zn_cash:"דולר לטון",lme_cu_cash:"דולר לטון",jtgroup:"יואן למניה"};
 const STORE="gz_overview_selection_v1",GRAPH="gz_overview_graph_v1";
 let selected=DEFAULT.slice(), chartId=DEFAULT[0], rates=null,loaded=false, chart=null, bound=false;
 const $=id=>document.getElementById(id);
 function persist(){try{localStorage.setItem(STORE,JSON.stringify(selected));localStorage.setItem(GRAPH,chartId);}catch{}}
 function series(id){
  if(id==="usd_ils"){const rows=rates?.rates?.ILS||[];return rows.length?{d:rows.map(r=>r[0]),v:rows.map(r=>r[1]>0?1/r[1]:NaN)}:null;}
  const s=DATA[id];if(!s||!s.d?.length)return null;
  if(id==="usd_cny"||id==="twd_usd")return {d:s.d,v:s.v.map(v=>v>0?1/v:NaN)};
  return s;
 }
 function valid(id){const s=series(id);return !!(s&&Number.isFinite(s.v.at(-1))&&s.v.at(-1)>0);}
 function choices(){return Object.keys(LABELS).filter(valid);}
 const decimals=id=>id==="usd_ils"?4:(id==="usd_cny"||id==="twd_usd"?4:id==="dce_pp"?0:2);
 const number=(x,n)=>Number.isFinite(x)?x.toLocaleString("en-US",{minimumFractionDigits:n,maximumFractionDigits:n}):"—";
 const date=d=>d?d.slice(8,10)+"."+d.slice(5,7)+"."+d.slice(0,4):"—";
 function monthly(s){
   const last=s.d.at(-1),month=last.slice(0,7),prevIndex=s.d.findLastIndex(d=>d.slice(0,7)<month);
   if(prevIndex<0)return null;
   const previous=s.v[prevIndex],current=s.v.at(-1);
   return previous>0&&Number.isFinite(previous)&&Number.isFinite(current)?{value:(current/previous-1)*100,baseline:s.d[prevIndex],price:previous}:null;
 }
 function fmtPct(x){return x==null?"אין נתון להשוואה":(x>0?"+":"")+x.toFixed(2)+"%";}
 function safeSelection(){
  const available=choices(), unique=[];
  for(const id of selected)if(available.includes(id)&&!unique.includes(id)&&unique.length<4)unique.push(id);
  for(const id of DEFAULT.concat(available))if(available.includes(id)&&!unique.includes(id)&&unique.length<4)unique.push(id);
  selected=unique;
  if(!available.includes(chartId))chartId=unique[0]||available[0]||"";
 }
 function render(){
  if(!$("ov-cards"))return;
  safeSelection();const available=choices();
  $("ov-checked").textContent=$("stamp")?.textContent||"";
  const cards=$("ov-cards"),table=$("ov-table-body");
  cards.replaceChildren();table.replaceChildren();
  if(!selected.length){cards.textContent="לא נמצאו מדדים זמינים כרגע. נסו לרענן נתונים.";clearChart();return;}
  selected.forEach((id,pos)=>{
   const s=series(id),value=s.v.at(-1),m=monthly(s),change=m?.value,card=document.createElement("div");
   card.className="ov-card";
   const head=document.createElement("div");head.className="ov-card-head";
   const title=document.createElement("strong");title.textContent=LABELS[id]||id;head.append(title);
   const changeBtn=document.createElement("button");changeBtn.type="button";changeBtn.className="ov-edit";changeBtn.textContent="✎";changeBtn.title="החלפת מדד";changeBtn.setAttribute("aria-label","החלפת מדד "+title.textContent);
   changeBtn.onclick=()=>{
    const select=document.createElement("select");select.className="ov-picker";select.setAttribute("aria-label","בחירת מדד לכרטיס");
    for(const optId of available){if(selected.includes(optId)&&optId!==id)continue;const opt=document.createElement("option");opt.value=optId;opt.textContent=LABELS[optId]||optId;opt.selected=optId===id;select.append(opt);}
    head.replaceChild(select,changeBtn);select.focus();const restore=()=>render();
    select.onchange=()=>{selected[pos]=select.value;if(chartId===id)chartId=select.value;persist();render();};
    select.onblur=()=>{setTimeout(restore,100);};
   };
   head.append(changeBtn);card.append(head);
   const valueNode=document.createElement("div");valueNode.className="ov-price";valueNode.textContent=number(value,decimals(id));card.append(valueNode);
   const unit=document.createElement("div");unit.className="ov-unit";unit.textContent=UNITS[id]||"";card.append(unit);
   const pill=document.createElement("div");pill.className="ov-change "+(change>0?"ov-up":change<0?"ov-down":"");pill.textContent="שינוי חודשי: "+fmtPct(change);card.append(pill);
   const stamp=document.createElement("small");stamp.className="ov-stamp";stamp.textContent="מחיר מ־"+date(s.d.at(-1))+(m?" · בסיס: "+date(m.baseline):"");card.append(stamp);
   const graphBtn=document.createElement("button");graphBtn.className="ov-graph-link";graphBtn.textContent="הצג בגרף";graphBtn.onclick=()=>{chartId=id;persist();render();$("ov-chart").scrollIntoView({behavior:"smooth",block:"center"});};card.append(graphBtn);
   cards.append(card);
   const tr=document.createElement("tr");[LABELS[id]||id,number(value,decimals(id))+" "+(UNITS[id]||""),date(s.d.at(-1)),fmtPct(change)].forEach((t,i)=>{const td=document.createElement("td");td.textContent=t;if(i===3)td.className=change>0?"ov-positive":change<0?"ov-negative":"";tr.append(td);});table.append(tr);
  });
  const chartSelect=$("ov-chart-select");chartSelect.replaceChildren();
  selected.forEach(id=>{const opt=document.createElement("option");opt.value=id;opt.textContent=LABELS[id]||id;chartSelect.append(opt);});
  if(!selected.includes(chartId))chartId=selected[0];chartSelect.value=chartId;
  renderChart();
 }
 function clearChart(){if(chart){chart.dispose();chart=null;}const node=$("ov-chart");if(node)node.textContent="";}
 function renderChart(){
  const id=chartId,s=series(id),el=$("ov-chart");if(!el||!s)return;
  const code=$("ov-period").value,now=s.d.at(-1),start=code==="ALL"?"2019-01-01":addPeriod(now,code);
  const points=s.d.map((d,i)=>[d,s.v[i]]).filter(([d,v])=>d>=start&&Number.isFinite(v)&&v>0);
  $("ov-chart-note").textContent=(LABELS[id]||id)+" · "+(UNITS[id]||"")+" · מחיר היסטורי, לא נתון בזמן אמת";
  if(typeof echarts==="undefined"){el.textContent="הגרף אינו זמין בדפדפן זה.";return;}
  if(!chart)chart=echarts.init(el,null,{renderer:"canvas"});
  chart.setOption({animation:false,grid:{left:65,right:20,top:14,bottom:45},tooltip:{trigger:"axis",formatter:params=>params[0]?params[0].axisValue+" · "+number(params[0].data[1],decimals(id)):""},xAxis:{type:"category",data:points.map(p=>p[0]),axisLabel:{hideOverlap:true,formatter:d=>d.slice(5)},boundaryGap:false},yAxis:{type:"value",scale:true,axisLabel:{formatter:v=>number(v,decimals(id))}},series:[{name:LABELS[id],type:"line",showSymbol:false,smooth:false,data:points.map(p=>p[1]),lineStyle:{color:"#2464c9",width:2.5},areaStyle:{color:"rgba(36,100,201,.10)"},itemStyle:{color:"#2464c9"}}]},true);chart.resize();
 }
 async function bind(){
  if(bound)return;bound=true;
  try{const value=JSON.parse(localStorage.getItem(STORE)||"null");if(Array.isArray(value)&&value.length<=4&&value.length>0)selected=value.filter(x=>typeof x==="string");chartId=localStorage.getItem(GRAPH)||DEFAULT[0];}catch{}
  $("ov-chart-select").addEventListener("change",e=>{chartId=e.target.value;persist();renderChart();});
  $("ov-period").addEventListener("change",renderChart);
  window.addEventListener("resize",()=>{if(chart)chart.resize();});
  try{const response=await fetch("data/quick_fx.json",{cache:"no-store"});if(response.ok){const json=await response.json();if(json.status==="ok"&&json.rates?.ILS?.length)rates=json;}}catch{}
  loaded=true;
  if(location.hash==="#overview")render();
 }
 return {bind,render};
})();
