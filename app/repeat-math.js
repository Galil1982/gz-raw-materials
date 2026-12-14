"use strict";

/*
 * Repeat supplier price changes. This module never fetches or stores data.
 *
 * Percentage inputs use percentage units (3 means 3%). All returned changes
 * and gaps are ratios (.03 means 3%). A gap is measured in percentage points
 * after multiplying it by 100. Values remain unrounded until presentation.
 *
 * pricePath({previousPercent, requestedPercent, currentPrice?}) calculates
 * successive price adjustments independently of any market estimate.
 * currentPrice, if supplied, means the price AFTER the previous adjustment.
 * A missing request stays null. It is never treated as an increase of zero.
 *
 * assess({basis, previousPercent, requestedPercent, previousDate, from, to,
 *         resetConfirmed, estimate, currentPrice?}) adds a market comparison.
 *
 * The caller supplies estimate only after checking the series and weights
 * for the EXACT requested period. Its contract is
 *   {from, to, change, coverageComplete:true, weightsComplete:true}.
 * change is a weighted product cost change in the invoice currency. Weights
 * belong to the selected baseline. Currency must already have been applied
 * exactly once to each relevant component. Missing price or currency data,
 * absent weights, and an error from the upstream calculation block assessment.
 *
 * basis="last_agreed" requires resetConfirmed===true and from===previousDate.
 * The previous price adjustment has already established that agreed baseline.
 * The market change since that date is the additional cost estimate directly.
 *
 * basis="original" requires from<previousDate<=to. The estimate starts at the
 * price baseline BEFORE the already accepted adjustment. The residual is
 * (1 + estimated cost change) / (1 + previousPercent / 100) - 1.
 *
 * The comparison describes this cost model. It is not a profit calculation
 * and does not establish the supplier's actual costs or contractual rights.
 */
const RepeatMath=(()=>{
  const fail=(code,error,path=null)=>({code,error,path});
  const blank=x=>x==null||(typeof x==="string"&&x.trim()==="");
  const clean=x=>Math.abs(x)<1e-12?0:x;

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
    const {previousPercent,requestedPercent,currentPrice}=input;
    const p=number(previousPercent),q=blank(requestedPercent)?null:number(requestedPercent);
    if(blank(previousPercent)||!Number.isFinite(p)||!positive(factor(p)))
      return fail("previous_percent","הזן את אחוז השינוי הקודם במחיר. הערך צריך להיות גדול מ־100%−.");
    if(q!==null&&(!Number.isFinite(q)||!positive(factor(q))))
      return fail("requested_percent","הזן את אחוז השינוי החדש במחיר. הערך צריך להיות גדול מ־100%−.");
    const previousFactor=factor(p),requestedFactor=q===null?null:factor(q);
    const combinedFactor=q===null?null:previousFactor*requestedFactor;
    if(combinedFactor!==null&&!positive(combinedFactor))
      return fail("price_range","האחוזים שהוזנו גדולים או קטנים מכדי לחשב מחיר תקין.");
    let prices=null;
    if(!blank(currentPrice)){
      const current=number(currentPrice);
      if(!positive(current))return fail("current_price","הזן מחיר נוכחי חיובי ותקין.");
      const original=current/previousFactor,proposed=q===null?null:current*requestedFactor;
      if(!positive(original)||(proposed!==null&&!positive(proposed)))
        return fail("price_range","האחוזים והמחיר שהוזנו אינם מאפשרים לחשב מחיר תקין.");
      prices={original,current,proposed};
    }
    const current=100*previousFactor,proposed=combinedFactor===null?null:100*combinedFactor;
    if(!positive(current)||(proposed!==null&&!positive(proposed)))
      return fail("price_range","האחוזים שהוזנו גדולים מכדי לחשב שינוי תקין.");
    return {
      previousChange:clean(p/100),
      requestedChange:q===null?null:clean(q/100),
      cumulativeChange:combinedFactor===null?null:clean(combinedFactor-1),
      previousFactor,requestedFactor,combinedFactor,
      base100:{original:100,current,proposed},prices
    };
  }

  function assess(input={}){
    const path=pricePath(input);
    if(path.error)return path;
    const {basis,previousDate,from,to,resetConfirmed,estimate}=input;
    if(!["last_agreed","original"].includes(basis))
      return fail("basis","בחר אם בודקים מאז המחיר האחרון שסוכם או מבסיס המחיר המקורי.",path);
    if(!validDay(previousDate)||!validDay(from)||!validDay(to)||from>=to||previousDate>to)
      return fail("dates","יש לבחור תאריכים תקינים. תאריך ההתחלה והעדכון הקודם צריכים להיות עד מועד הבדיקה.",path);
    if(basis==="last_agreed"&&(from!==previousDate||resetConfirmed!==true))
      return fail("baseline_confirmation","יש לאשר שהמחיר האחרון שסוכם הוא בסיס ההשוואה מתאריך העדכון הקודם.",path);
    if(basis==="original"&&from>=previousDate)
      return fail("original_date","בסיס המחיר המקורי צריך להיות מוקדם מהעדכון שכבר אושר.",path);
    if(!estimate||estimate.error||estimate.coverageComplete!==true)
      return fail("coverage","חסרים נתוני מחיר או מטבע לתקופה שנבחרה. אין מסקנה לגבי הבקשה החדשה.",path);
    if(estimate.from!==from||estimate.to!==to)
      return fail("estimate_period","החישוב אינו מתייחס לתאריכי הבדיקה שנבחרו. יש לחשב שוב את אותה תקופה.",path);
    if(estimate.weightsComplete!==true)
      return fail("weights","יש להזין משקלות עלות תקינים לפני השוואת דרישת הספק לשינוי בעלות המוצר.",path);
    if(typeof estimate.change!=="number"||!Number.isFinite(estimate.change)||!positive(1+estimate.change))
      return fail("cost_change","אין שינוי עלות תקין לתקופה שנבחרה. אין מסקנה לגבי הבקשה החדשה.",path);
    const remainingFactor=basis==="last_agreed"?1+estimate.change:(1+estimate.change)/path.previousFactor;
    if(!positive(remainingFactor))return fail("cost_range","הערכים אינם מאפשרים להשוות את עלות המוצר למחיר שכבר סוכם.",path);
    const additionalChange=clean(remainingFactor-1);
    const gap=path.requestedChange===null?null:clean(path.requestedChange-additionalChange);
    if(gap!==null&&!Number.isFinite(gap))return fail("cost_range","הערכים אינם מאפשרים לחשב פער תקין.",path);
    return {
      basis,from,to,previousDate,path,
      costChange:clean(estimate.change),additionalChange,gap,
      status:gap===null?null:gap>0?"above":gap<0?"below":"equal"
    };
  }

  return {pricePath,assess,validDay};
})();
if(typeof module!=="undefined")module.exports=RepeatMath;
