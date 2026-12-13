/* Pure period and labor calculations. Rates are USD per local currency unit. */
"use strict";
const Labor=(()=>{
  const countries={
    cn:"סין",il:"ישראל",tw:"טייוואן",gr:"יוון",de:"גרמניה",it:"איטליה",
    pl:"פולין",ro:"רומניה",cz:"צ׳כיה",hu:"הונגריה",bg:"בולגריה",sk:"סלובקיה",
    hr:"קרואטיה",si:"סלובניה",ee:"אסטוניה",lv:"לטביה",lt:"ליטא",
    at:"אוסטריה",be:"בלגיה",es:"ספרד",pt:"פורטוגל",fr:"צרפת",nl:"הולנד",
    mt:"מלטה",cy:"קפריסין",dk:"דנמרק",ie:"אירלנד",se:"שוודיה",fi:"פינלנד",lu:"לוקסמבורג",
    ea20:"גוש האירו · 20 מדינות",eu:"האיחוד האירופי · להשוואה מקומית בלבד"
  };
  const areas={cn:"כל סין · תעשייה פרטית",zj:"ג׳ג׳יאנג · תעשייה פרטית (כולל נינגבו)",
    east:"מזרח סין · כלל הענפים",central:"מרכז סין · כלל הענפים",west:"מערב סין · כלל הענפים",northeast:"צפון מזרח סין · כלל הענפים"};
  const areasHint={
    cn:"ממוצע ארצי של השכר השנתי בתעשייה הפרטית העירונית.",
    zj:"ממוצע מחוזי בתעשייה הפרטית. מתאים גם לנינגבו ולהאנגג׳ואו. הגדרות הסקר עשויות להשתנות בין שנים.",
    east:"כולל שאנדונג (צ׳ינגדאו), גואנגדונג, ג׳יאנגסו, פוג׳יין, ג׳ג׳יאנג ושנגחאי.",
    west:"כולל סצ׳ואן, צ׳ונגצ׳ינג, גואנגשי ויונאן.",
    central:"כולל חנאן, חוביי, חונאן, אנחווי, ג׳יאנגשי ושאנשי.",
    northeast:"ליאונינג, ג׳ילין וחיילונגג׳יאנג."
  };
  function keys(period) {
    const m=/^(20\d\d)(?:-(?:Q([1234])|(0[1-9]|1[012])))?$/.exec(period);
    if(!m || +m[1]<2019) return [];
    const start=m[2]?3*(+m[2]-1)+1:m[3]?+m[3]:1;
    return Array.from({length:m[2]?3:m[3]?1:12},(_,i)=>m[1]+"-"+String(start+i).padStart(2,"0"));
  }
  function aggregate(period,read) {
    let sum=0,count=0,n=0,last;
    for(const k of keys(period)) {
      const row=read(k);
      if(!row?.ok || !Number.isFinite(row.mean) || row.mean<=0 || !Number.isInteger(row.count) || row.count<1) return null;
      sum+=row.mean*row.count; count+=row.count; last=row;n++;
    }
    return count?{mean:sum/count,count,stop:last.stop,last:last.last,months:n}:null;
  }
  function currency(country) {
    if(!Object.hasOwn(countries,country)) return null;
    return ({cn:"CNY",tw:"TWD",il:"ILS",pl:"PLN",cz:"CZK",ro:"RON",hu:"HUF",se:"SEK",dk:"DKK",eu:""})[country]??"EUR";
  }
  function rate(country,period,fx,months){
    const code=currency(country);
    if(!code) return null;
    if(code==="CNY"||code==="TWD"){
      const history=months.buckets(code==="CNY"?"cny_usd":"twd_usd");
      return aggregate(period,m=>history.get(m));
    }
    return aggregate(period,m=>{
      let cur=code,k=1;
      // Express predecessor rates per EUR-equivalent at the adopted conversion factor.
      if(country==="hr" && m<"2023-01"){cur="HRK";k=7.53450;}
      if(country==="bg" && m<"2026-01"){cur="BGN";k=1.95583;}
      const row=fx?.[cur]?.find(x=>x.period===m);
      return row?{ok:true,mean:row.value*k,count:row.days,last:m}:null;
    });
  }
  function series(pkg,id){
    const s=pkg?.version===1?pkg.series?.[id]:null;
    if(!s || s.status!=="ok" || !Array.isArray(s.rows)||s.rows.length<2)return null;
    const n=Object.hasOwn(areas,id)?12:["tw","il"].includes(id)?1:3;
    if((s.kind==="unit_cost")!==(id==="tw")) return null;
    return s.rows.every((r,i)=>typeof r.period==="string"&&keys(r.period).length===n &&
      (!i || r.period>s.rows[i-1].period)&&Number.isFinite(r.value)&&r.value>0)?s:null;
  }
  function estimate({ratio,fx,productivity=0,unit=false,weight,claim=null,others=0,demand=null}){
    if(![ratio,fx,productivity,weight,others].every(Number.isFinite)||ratio<=0||fx<=0||weight<=0||weight>1||
       productivity<=-1||(unit&&productivity!==0)||(claim!==null&&(!Number.isFinite(claim)||claim<=-1))||
       (demand!==null&&!Number.isFinite(demand))) return null;
    const factor=(unit?1:1+productivity), local=ratio/factor-1, usd=ratio*fx/factor-1;
    const contribution=weight*usd, total=others+contribution;
    const threshold=demand===null?null:((1+(demand-others)/weight)*factor/fx-1);
    const claimGap=claim===null?null:claim-(ratio-1);
    const scenario=claim===null?null:others+weight*((1+claim)*fx/factor-1);
    if(![local,usd,contribution,total,threshold,claimGap,scenario].every(x=>x===null||Number.isFinite(x))) return null;
    return {local,usd,contribution,total,threshold,claimGap,scenario};
  }
  return {countries,areas,areasHint,keys,aggregate,rate,currency,series,estimate};
})();
if(typeof module!=="undefined")module.exports=Labor;
