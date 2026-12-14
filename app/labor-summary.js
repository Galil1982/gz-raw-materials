"use strict";

/* Read-only benchmark context. No network, storage, weights or currency conversion. */
const LaborSummary=(()=>{
  const model=typeof module!=="undefined"&&module.exports?require("./labor.js"):Labor;
  const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
  const units={
    annual:["CNY/year","יואן לשנה"],
    monthly_wage:["ILS/month","שקל לחודש"],
    unit_cost:["index 2021=100","נקודות · 2021=100"],
    hourly:["index 2020=100","נקודות · 2020=100"]
  };
  function definition(id){
    if(own(model.areas,id)){
      const manufacturing=id==="cn"||id==="zj";
      return {metric:manufacturing?"שכר שנתי ממוצע בתעשייה הפרטית":"שכר שנתי ממוצע בכלל הענפים הפרטיים",
        frequency:"annual",kind:manufacturing?"manufacturing":"all_private",units:units.annual};
    }
    if(!own(model.countries,id))return null;
    if(id==="tw")return {metric:"מדד עלות עבודה ליחידת תפוקה בתעשייה",frequency:"monthly",kind:"unit_cost",units:units.unit_cost};
    if(id==="il")return {metric:"שכר חודשי ממוצע למשרת שכיר בתעשייה",frequency:"monthly",kind:"monthly_wage",units:units.monthly_wage};
    return {metric:"מדד עלות מעסיק לשעה בתעשייה",frequency:"quarterly",kind:"hourly",units:units.hourly};
  }
  function validDay(value){
    if(typeof value!=="string"||!/^20\d\d-\d\d-\d\d$/.test(value))return false;
    const time=Date.parse(value+"T00:00:00Z");
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
  }
  function sourceUrl(value){
    if(typeof value!=="string"||!value.trim())return null;
    try{
      const url=new URL(value);
      return url.protocol==="https:"&&url.hostname&&!url.username&&!url.password?url.href:null;
    }catch{return null;}
  }
  function periodEnd(period){
    const last=model.keys(period).at(-1);
    if(!last)return null;
    const [year,month]=last.split("-").map(Number);
    return new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  }
  function ordinal(period){
    const first=model.keys(period)[0];
    const [year,month]=first.split("-").map(Number);
    return year*12+month-1;
  }
  function intervalReason(result,from,to){
    if(validDay(from)&&validDay(to)&&from<to&&result.latestPeriod){
      const end=periodEnd(result.latestPeriod);
      if(end<from)return "הנתון האחרון מתייחס ל־"+result.latestPeriod+" וקודם לתקופת הבדיקה שבחרת.";
      if(end<to)return "הנתון האחרון מתייחס ל־"+result.latestPeriod+". אין נתוני עבודה שמכסים את סוף תקופת הבדיקה.";
    }
    return "מדד רקע לתקופות פרסום. אינו מודד שינוי בין שני ימי הבדיקה ואינו נכלל בחישוב המחיר.";
  }
  function describe(pkg,country,from,to){
    const info=typeof country==="string"?definition(country):null;
    const result={status:"unavailable",reason:null,metric:info?.metric||"עלות עבודה",
      source:null,sourceUrl:null,frequency:info?.frequency||null,
      unit:info?.units[0]||null,unitLabel:info?.units[1]||null,
      latestPeriod:null,previousPeriod:null,latestValue:null,previousValue:null,
      change:null,checkedAt:null,flags:{provisional:false,estimated:false,methodBreak:false},
      referenceOnly:true,intervalCovered:false,intervalReason:""};
    const finish=()=>{result.intervalReason=intervalReason(result,from,to);return result;};
    if(!info){result.reason="אין מדד עבודה נתמך למדינה שנבחרה.";return finish();}
    const raw=pkg?.version===1?pkg.series?.[country]:null;
    // Labor.series validates frequency, ascending periods, positive finite values
    // and source availability. A malformed input must also fail without throwing.
    let series=null;
    try{series=model.series(pkg,country);}catch{}
    if(!series){
      result.reason=raw?.status==="unavailable"?"בדיקת מקור העבודה נכשלה. הנתון אינו זמין להשוואה.":"נתוני העבודה חסרים או אינם תקינים.";
      return finish();
    }
    if(series.kind!==info.kind||series.unit!==info.units[0]||
       series.rows.some(row=>row.unit!==undefined&&row.unit!==series.unit)){
      result.reason="הגדרת המדד או היחידות אינן תואמות. אין השוואת עבודה.";
      return finish();
    }
    if(typeof series.label!=="string"||!series.label.trim()||
       series.rows.some(row=>!sourceUrl(row.source)||
         (row.status!==undefined&&typeof row.status!=="string"))){
      result.reason="חסר מקור תקין או סימון תקין לנתוני העבודה.";
      return finish();
    }
    const latest=series.rows.at(-1);
    const checked=validDay(series.asof)?series.asof:validDay(pkg.checked)?pkg.checked:null;
    if(checked&&periodEnd(latest.period)>=checked){
      result.reason="תקופת העבודה טרם הסתיימה במועד בדיקת המקור.";
      return finish();
    }
    result.source=series.label.trim();result.sourceUrl=sourceUrl(latest.source);
    result.latestPeriod=latest.period;result.latestValue=latest.value;
    result.checkedAt=validDay(series.asof)?series.asof:null;
    const previousPeriod=String(Number(latest.period.slice(0,4))-1)+latest.period.slice(4);
    const previous=series.rows.find(row=>row.period===previousPeriod);
    const endpoints=previous?[previous,latest]:[latest];
    result.flags.provisional=endpoints.some(row=>(row.status||"").includes("p"));
    result.flags.estimated=endpoints.some(row=>(row.status||"").includes("e"));
    result.status="limited";
    if(!previous){
      result.reason="חסר נתון לאותה תקופה בשנה הקודמת. לא מוצג אחוז שינוי.";
      return finish();
    }
    result.previousPeriod=previous.period;result.previousValue=previous.value;
    const span=series.rows.filter(row=>row.period>=previous.period&&row.period<=latest.period);
    result.flags.methodBreak=span.some(row=>row.period>previous.period&&(row.status||"").includes("b"));
    if(result.flags.methodBreak){
      result.reason="המקור מסמן שינוי בשיטת המדידה בין התקופות. לא מוצג אחוז שינוי.";
      return finish();
    }
    const step=model.keys(latest.period).length;
    if(span.some((row,index)=>index&&ordinal(row.period)-ordinal(span[index-1].period)!==step)){
      result.reason="חסרות תקופות בדיווח שבין הנתונים. לא מוצג אחוז שינוי.";
      return finish();
    }
    const change=latest.value/previous.value-1;
    if(!Number.isFinite(change)||!Number.isFinite(100*change)){
      result.reason="ערכי המדד אינם מאפשרים לחשב שינוי תקין.";
      return finish();
    }
    result.status="ok";result.reason=null;result.change=change;
    return finish();
  }
  return {describe};
})();
if(typeof module!=="undefined")module.exports=LaborSummary;
