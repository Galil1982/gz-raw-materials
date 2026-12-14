"use strict";

/*
 * A new supplier price request, measured from the previous increase date.
 * This module never fetches or stores data.
 *
 * Percentage inputs use percentage units (3 means 3%). All returned changes
 * and gaps are ratios (.03 means 3%). A gap is measured in percentage points
 * after multiplying it by 100. Values remain unrounded until presentation.
 *
 * pricePath({requestedPercent, currentPrice?}) applies only the new request
 * to the current price. Requested increases must be nonnegative.
 * A missing request stays null. It is never treated as an increase of zero.
 * The previous increase percentage is optional historical information only:
 * it is never read, validated, compounded or used to reconstruct a price.
 *
 * assess({requestedPercent, previousDate, from, to, estimate, currentPrice?})
 * adds a comparison with the supplied cost model. from must equal
 * previousDate. That date alone defines the start of the comparison.
 *
 * The caller supplies estimate only after checking the series and weights
 * for the EXACT requested period. Its contract is
 *   {from, to, change, coverageComplete:true, weightsComplete:true}.
 * change is a weighted cost change in the invoice currency. Weights belong
 * to the previousDate baseline. Currency must already have been applied
 * exactly once to each relevant component. Missing price or currency data,
 * absent weights, and an error from the upstream calculation block assessment.
 *
 * Legacy basis, originalDate and resetConfirmed fields are ignored. They
 * cannot change the comparison period or require another confirmation.
 * The comparison describes only the supplied model, including its partial
 * scope and fixed-cost assumptions. It is not a profit calculation and does
 * not establish the supplier's actual costs or contractual rights.
 */
const RepeatMath=(()=>{
  const fail=(code,error,path=null)=>({code,error,path});
  const blank=x=>x==null||(typeof x==="string"&&x.trim()==="");

  function number(x){
    if(typeof x==="number")return Number.isFinite(x)?x:NaN;
    if(typeof x!=="string"||!/^\s*[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)\s*$/.test(x))return NaN;
    const n=Number(x.replace(",","."));
    return Number.isFinite(n)?n:NaN;
  }
  function validDay(s){
    if(typeof s!=="string"||!/^20\d\d-\d\d-\d\d$/.test(s)||s<"2019-01-01")return false;
    const t=Date.parse(s);
    return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;
  }
  const factor=p=>1+p/100;
  const positive=x=>Number.isFinite(x)&&x>0;

  function pricePath(input={}){
    const {requestedPercent,currentPrice}=input;
    const q=blank(requestedPercent)?null:number(requestedPercent);
    if(q!==null&&(!Number.isFinite(q)||q<0))
      return fail("requested_percent","הזן את אחוז ההעלאה החדשה המבוקשת, אפס או יותר.");
    const requestedFactor=q===null?null:factor(q);
    let prices=null;
    if(!blank(currentPrice)){
      const current=number(currentPrice);
      if(!positive(current))return fail("current_price","הזן מחיר נוכחי חיובי ותקין.");
      const proposed=q===null?null:current*requestedFactor;
      if(proposed!==null&&!positive(proposed))
        return fail("price_range","ההעלאה והמחיר שהוזנו אינם מאפשרים לחשב מחיר תקין.");
      prices={current,proposed};
    }
    return {
      requestedChange:q===null?null:q===0?0:q/100,
      requestedFactor,prices
    };
  }

  function assess(input={}){
    const path=pricePath(input);
    if(path.error)return path;
    const {previousDate,from,to,estimate}=input;
    if(!validDay(previousDate)||!validDay(from)||!validDay(to)||from>=to||previousDate>to)
      return fail("dates","יש לבחור תאריכים תקינים. תאריך ההתחלה והעדכון הקודם צריכים להיות עד מועד הבדיקה.",path);
    if(from!==previousDate)
      return fail("baseline_date","ההשוואה צריכה להתחיל בדיוק בתאריך ההעלאה הקודמת.",path);
    if(!estimate||estimate.error||estimate.coverageComplete!==true)
      return fail("coverage","חסרים נתוני מחיר או מטבע לתקופה שנבחרה. אין מסקנה לגבי הבקשה החדשה.",path);
    if(estimate.from!==from||estimate.to!==to)
      return fail("estimate_period","החישוב אינו מתייחס לתאריכי הבדיקה שנבחרו. יש לחשב שוב את אותה תקופה.",path);
    if(estimate.weightsComplete!==true)
      return fail("weights","יש להזין משקלות עלות תקינים לפני השוואת דרישת הספק לשינוי בעלות המוצר.",path);
    if(typeof estimate.change!=="number"||!Number.isFinite(estimate.change)||!positive(1+estimate.change))
      return fail("cost_change","אין שינוי עלות תקין לתקופה שנבחרה. אין מסקנה לגבי הבקשה החדשה.",path);
    const additionalChange=estimate.change===0?0:estimate.change;
    const gap=path.requestedChange===null?null:path.requestedChange-additionalChange;
    if(gap!==null&&!Number.isFinite(gap))return fail("cost_range","הערכים אינם מאפשרים לחשב פער תקין.",path);
    return {
      from,to,previousDate,path,
      costChange:additionalChange,additionalChange,gap,
      status:gap===null?null:gap>0?"above":gap<0?"below":"equal"
    };
  }

  return {pricePath,assess,validDay};
})();
if(typeof module!=="undefined")module.exports=RepeatMath;
