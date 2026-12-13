"use strict";
// Everything here uses unrounded ratios. The raw percentage inputs are the only exception.
const SupplierMath=((L,M,Q)=>{
  const materials=new Set(["comex_hg","comex_hg_t","lme_cu_3m","lme_cu_close","lme_cu_cash",
    "lme_zn_3m","lme_zn_cash","brass_idx","dce_pp"]);
  const positive=x=>Number.isFinite(x)&&x>0;
  function periods(pkg,country){
    if(!L.currency(country)||country==="ea20")return [];
    const s=L.series(pkg,country);
    return s?s.rows.map(r=>r.period):[];
  }
  const badFx=()=>({error:"אין כיסוי מלא של שערי המטבע לתקופות האלה. לא ניתן לחשב אומדן."});
  const badPrice=()=>({error:"אין כיסוי מלא של מחיר חומר הגלם. בחר מדד אחר או תקופות אחרות."});
  function compare({pkg,country,quote,id,data,rates,months,from,to}){
    const available=periods(pkg,country);
    if(!available.length)return {error:"אין נתוני עבודה מאומתים למדינה שנבחרה."};
    const a=available.indexOf(from),b=available.indexOf(to);
    if(a<0||b<=a)return {error:"בחר שתי תקופות זמינות, מהמוקדמת למאוחרת."};
    const labor=pkg.series[country].rows.slice(a,b+1);
    if(labor.slice(1).some(r=>r.status?.includes("b")))
      return {error:"שיטת המדידה השתנתה בטווח הזה. בחר שתי תקופות מאותה שיטה."};
    const flags=labor.map(r=>r.status||"").join("");
    const warnings=[];
    if(flags.includes("p"))warnings.push("חלק מנתוני העבודה זמניים.");
    if(flags.includes("e"))warnings.push("חלק מנתוני העבודה הם אומדן של המקור.");
    if(from.slice(4)!==to.slice(4))warnings.push("עונתיות עשויה להשפיע על ההשוואה.");
    if(!materials.has(id)||!data?.[id]?.d?.length||!months?.buckets)return badPrice();
    if(!rates||!["USD","EUR","ILS"].includes(quote))return badFx();
    const local=L.currency(country),base=id==="dce_pp"?"CNY":"USD";
    const tickers=new Set([local,base,quote]);
    tickers.delete("USD");
    const tables={},byMonth={};
    const fx=pkg.fx_status==="ok"?pkg.fx:null;
    for(const code of tickers){
      const t=code===local?Q.localRate(country,local,rates):rates[code];
      if(!t?.d?.length||t.d.length!==t.v?.length)return badFx();
      tables[code]=t;
      byMonth[code]=new Map();
      for(let i=0;i<t.d.length;i++){
        if(!Q.validDay(t.d[i])||!positive(t.v[i])||(i&&t.d[i]<=t.d[i-1]))return badFx();
        const m=M.key(t.d[i]);
        if(!byMonth[code].has(m))byMonth[code].set(m,[]);
        byMonth[code].get(m).push(i);
      }
    }
    // Verify each daily source against the independently aggregated monthly benchmarks.
    const checkMonth=(code,m)=>{
      const observations=byMonth[code].get(m);
      if(!observations?.length)return false;
      const geo=code===local?country:({CNY:"cn",EUR:"de",ILS:"il"})[code];
      const check=L.rate(geo,m,fx,months);
      if(!check||check.count!==observations.length)return false;
      const mean=observations.reduce((sum,i)=>sum+tables[code].v[i],0)/observations.length;
      return Math.abs(mean/check.mean-1)<1e-10;
    };
    // A carry is a lookup, never an observation. Do not count it as a market session.
    const held=new Set();
    function at(code,date){
      if(code==="USD")return 1;
      const t=tables[code];
      let lo=0,hi=t.d.length;
      while(lo<hi){
        const i=(lo+hi)>>1;
        if(t.d[i]<=date)lo=i+1;else hi=i;
      }
      const i=lo-1;
      if(i<0||Date.parse(date)-Date.parse(t.d[i])>7*86400000)return NaN;
      if(t.d[i]!==date)held.add(code+" "+date);
      return t.v[i];
    }
    const prices=months.buckets(id),raw=data[id],points=[];
    let previous="";
    for(const row of labor){
      const keys=L.keys(row.period);
      if(previous&&M.shift(previous,1)!==keys[0])
        return {error:"חסרים נתוני עבודה בתוך התקופה שנבחרה."};
      previous=keys.at(-1);
      let rateSum=0,rateN=0,priceSum=0,localSum=0,n=0;
      for(const m of keys){
        const bucket=prices.get(m);
        if(!bucket?.ok||bucket.stop-bucket.start+1!==bucket.count)return badPrice();
        for(const code of tickers)if(!checkMonth(code,m))return badFx();
        // Labor uses the mean of daily cross rates on local FX observation dates.
        for(const i of byMonth[local].get(m)){
          const day=tables[local].d[i];
          rateSum+=tables[local].v[i]/at(quote,day);
          rateN++;
        }
        // Material is averaged only on actual material trading dates, after conversion.
        for(let i=bucket.start;i<=bucket.stop;i++){
          const day=raw.d[i],price=raw.v[i];
          if(!positive(price)||!Q.validDay(day)||M.key(day)!==m)return badPrice();
          const usd=price*at(base,day);
          priceSum+=base===quote?price:usd/at(quote,day);
          localSum+=base===local?price:usd/at(local,day);
          n++;
        }
      }
      const cross=rateSum/rateN;
      if(!positive(cross)||!positive(priceSum/n)||!positive(localSum/n))return badFx();
      points.push({date:row.period,material:priceSum/n,fx:cross,localCost:localSum/n,
        labor:row.value*cross,localLabor:row.value});
    }
    if(held.size)warnings.push("ב־"+held.size+" המרות שימש השער האחרון הידוע, עד שבעה ימים אחורה.");
    if((country==="bg"&&from<"2026")||(country==="hr"&&from<"2023"))
      warnings.push("לפני המעבר לאירו חושב שער שווה ערך לפי מקדם ההמרה הקבוע.");
    const start=points[0],end=points.at(-1),changes={};
    for(const k of ["material","fx","localCost","labor","localLabor"]){
      const r=end[k]/start[k]-1;
      if(!Number.isFinite(r))return badFx();
      changes[k]=Math.abs(r)<1e-12?0:r;
    }
    return {points,start,end,changes,warnings,carries:held.size};
  }
  function percent(v){
    if(typeof v==="number")return v;
    if(typeof v!=="string"||!/^\s*(?:\d+(?:[.,]\d*)?|[.,]\d+)\s*$/.test(v))return NaN;
    return Number(v.replace(",","."));
  }
  function weighted({material,labor=null,materialWeight,laborWeight,demand}){
    const enabled=labor!==null;
    if(!Number.isFinite(material)||material<=-1||(enabled&&(!Number.isFinite(labor)||labor<=-1)))
      return {error:"אין נתונים מספיקים לחישוב העלות המשוקללת."};
    const wm=percent(materialWeight),wl=enabled?percent(laborWeight):0;
    const ask=demand==null||String(demand).trim()===""?null:percent(demand);
    if(ask!==null&&(!Number.isFinite(ask)||ask<0))return {error:"הזן דרישת התייקרות של אפס אחוזים ומעלה."};
    if(!positive(wm)||wm>100)return {error:"הזן את חלקו של חומר הגלם בעלות המוצר, מעל 0% ועד 100%."};
    if(enabled&&(!positive(wl)||wl>100))return {error:"הזן את חלק העבודה בעלות המוצר, מעל 0% ועד 100%."};
    if(wm+wl>100+1e-10)return {error:"סך המשקלות גדול מ־100%. בדוק את חלקי החומר והעבודה."};
    const materialPart=material*(wm/100),laborPart=enabled?labor*(wl/100):0;
    const total=materialPart+laborPart,fixed=Math.max(0,(100-wm-wl)/100);
    const difference=ask===null?null:ask/100-total;
    const gap=difference!==null&&Math.abs(difference)<1e-12?0:difference;
    return {total,materialPart,laborPart,fixed,gap};
  }
  return {periods,compare,weighted};
})(...(typeof module!=="undefined"&&module.exports?
  [require("./labor.js"),require("./months.js"),require("./quick-math.js")]:[Labor,Months,QuickMath]));
if(typeof module!=="undefined")module.exports=SupplierMath;
