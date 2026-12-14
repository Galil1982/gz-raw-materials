"use strict";
// USD per 1 unit everywhere. No conversion is applied twice, including for CNY PP.
const QuickMath=(()=>{
  const checks=typeof module!=="undefined"&&module.exports?require("./freshness.js"):Freshness;
  function validDay(s){
    if(typeof s!=="string"||!/^20\d\d-\d\d-\d\d$/.test(s)||s<"2019-01-01")return false;
    const t=Date.parse(s);
    return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;
  }
  function ecb(payload){
    if(payload?.version!==1||payload.status!=="ok"||payload.source!=="ECB"||!validDay(payload.checked))return {};
    const result={};
    for(const key of ["EUR","ILS","PLN","HUF","RON","SEK","DKK","CZK","HRK","BGN"]){
      const rows=payload.rates?.[key];
      if(!Array.isArray(rows)||rows.length<2||!rows.every((r,i)=>Array.isArray(r)&&r.length===2&&validDay(r[0])&&
        r[0]<=payload.checked&&(!i||r[0]>rows[i-1][0])&&Number.isFinite(r[1])&&r[1]>0))continue;
      result[key]={d:rows.map(r=>r[0]),v:rows.map(r=>r[1]),src:rows.map(()=>"ECB"),collected_at:payload.collected_at};
    }
    return result;
  }
  function localRate(country,code,series){
    const conversion={hr:["HRK","2023-01-01",7.53450],bg:["BGN","2026-01-01",1.95583]}[country];
    if(!conversion)return series[code];
    const [old,since,factor]=conversion, current=series.EUR, before=series[old];
    if(!current||!before||before.d.at(-1)>=since)return null;
    const i=current.d.findIndex(t=>t>=since);
    if(i<0)return null;
    const known=[before.collected_at,current.collected_at];
    const instants=known.map(t=>checks.instant(t));
    const collected_at=instants.every(Boolean)?known[instants[0]<=instants[1]?0:1]:undefined;
    return {d:before.d.concat(current.d.slice(i)),v:before.v.map(x=>x*factor).concat(current.v.slice(i)),
      src:before.src.map(()=>old+" · ECB").concat(current.src.slice(i)),collected_at};
  }
  function calculate({price,base,local,quote,rates,country,from,to,all=false}){
    if(!validDay(from)||!validDay(to)||from>=to)return {error:"בחר תאריך התחלה מוקדם מתאריך הסיום."};
    const required={material:price};
    if(base!=="USD")required[base]=rates[base];
    required[local]=localRate(country,local,rates);
    if(quote!=="USD")required[quote]=rates[quote];
    const names=Object.keys(required);
    if(names.some(id=>!required[id]?.d?.length))return {error:"חסרים מחיר או שער מטבע להשוואה. נסה לרענן את הנתונים."};
    const first=names.map(id=>required[id].d[0]).sort().at(-1);
    const earliest=first>from?first:from;
    const coverage=first>from && first>"2019-01-07";
    if((coverage&&!all)||earliest>=to)return {error:"הנתונים להשוואה זמינים מ־"+first.split("-").reverse().join(".")+". בחר טווח קצר יותר או מדד אחר."};
    const stamps=new Set([earliest,to]);
    const index={};
    for(const k of names){
      index[k]=-1;
      for(const day of required[k].d)if(day>=earliest&&day<=to)stamps.add(day);
    }
    const points=[];
    let carries=0,gaps=0;
    const dates=[...stamps].sort();
    for(const date of dates){
      const used={},value={USD:1};
      let old=false,held=false;
      for(const k of names){
        const a=required[k];
        while(index[k]+1<a.d.length&&a.d[index[k]+1]<=date)index[k]++;
        const i=index[k],day=a.d[i];
        used[k]={day,source:a.src[i]};
        value[k]=a.v[i];
        if(day!==date)held=true;
        if(i<0||Date.parse(date)-Date.parse(day)>7*86400000||!Number.isFinite(a.v[i])||a.v[i]<=0)old=true;
      }
      if(old){
        if(date===earliest||date===to)return {error:"חסר נתון סמוך לאחד מתאריכי ההשוואה. בחר טווח אחר."};
        gaps++;points.push({date,gap:true});continue;
      }
      if(held)carries++;
      const material=value.material*(base===quote?1:value[base]/value[quote]);
      const fx=value[local]/value[quote];
      const localCost=value.material*(base===local?1:value[base]/value[local]);
      points.push({date,used,held,material,fx,localCost});
    }
    const start=points[0],end=points.at(-1);
    if(names.some(k=>start.used[k].day===end.used[k].day))
      return {error:"אין שתי תצפיות שונות בכל סדרה בטווח הזה. בחר תקופה ארוכה יותר."};
    const change=key=>{
      const r=end[key]/start[key]-1;
      return Math.abs(r)<1e-12?0:r;
    };
    return {points,start,end,carries,gaps,coverage,required,changes:{
      material:change("material"),fx:change("fx"),localCost:change("localCost")
    }};
  }
  return {ecb,localRate,calculate,validDay};
})();
if(typeof module!=="undefined")module.exports=QuickMath;
