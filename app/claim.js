"use strict";
// Supplier inputs stay in a separate local record. No input enters a URL or a request.
const Claim=(()=>{
  const fieldMap={
    "previous-date":"previousDate","previous-percent":"previousPercent",
    "requested-percent":"requestedPercent","current-price":"currentPrice","weight":"weight"
  };
  const money={USD:"דולר",EUR:"אירו",ILS:"שקל",CNY:"יואן",TWD:"דולר טייוואני",
    PLN:"זלוטי",CZK:"קורונה צ׳כית",HUF:"פורינט",RON:"לאו רומני",SEK:"כתר שוודי",DKK:"כתר דני"};
  let state=null,picker=null,bound=false;
  const el=k=>document.getElementById("claim-"+k);
  const text=(key,value)=>{el(key).textContent=value;};
  const blank=v=>v==null||String(v).trim()==="";
  const save=()=>store.set("claim",{...state});
  const percentValue=v=>typeof v==="string"&&/^\s*(?:\d+(?:[.,]\d*)?|[.,]\d+)\s*$/.test(v)?Number(v.replace(",",".")):NaN;
  const move=v=>Math.abs(v)<0.00005?"כמעט ללא שינוי":(v>0?"עלה ב־":"ירד ב־")+pctT(Math.abs(v));
  const bdi=value=>{const e=document.createElement("bdi");e.dir="ltr";e.textContent=value;return e;};
  const day=()=>lastDateAll();

  function initial(){
    const q=Quick.context(),id=Instruments.canonicalId(q.basis);
    return {id:Instruments.isMaterial(id)?id:"",country:q.country||"cn",pair:q.pair||"USD",
      previousDate:"",previousPercent:"",requestedPercent:"",currentPrice:"",weight:""};
  }
  function restore(){
    state=initial();
    const prior=store.get("claim",null);
    if(!prior||typeof prior!=="object")return;
    const id=Instruments.canonicalId(prior.id),migrated=Instruments.isMaterial(id)&&id!==prior.id;
    if(Instruments.isMaterial(id))state.id=id;
    if(Object.hasOwn(Labor.countries,prior.country)&&!["eu","ea20"].includes(prior.country))state.country=prior.country;
    if(Object.hasOwn(money,prior.pair)&&["USD","EUR","ILS"].includes(prior.pair))state.pair=prior.pair;
    for(const key of Object.values(fieldMap))if(typeof prior[key]==="string")state[key]=prior[key].slice(0,80);
    // An old original-basis weight belongs to an earlier date; do not reuse it.
    // The historical increase is retained for reference only, never for arithmetic.
    if(migrated||prior.basis==="original")state.weight="";
    save();
  }
  function bind(){
    if(bound)return;
    bound=true;restore();
    const countries=Object.entries(Labor.countries).filter(([id])=>!["ea20","eu"].includes(id));
    el("country").replaceChildren(...countries.map(([id,name])=>new Option(name,id)));
    el("country").onchange=e=>{state.country=e.target.value;save();render();};
    el("currency").onchange=e=>{state.pair=e.target.value;state.currentPrice="";save();render();};
    for(const [suffix,key] of Object.entries(fieldMap)){
      const input=el(suffix);
      const changed=()=>{
        state[key]=input.value;save();update();
      };
      input.oninput=changed;input.onchange=changed;
    }
    el("details-link").onclick=()=>{Quick.adopt?.(context());};
    el("labor-link").onclick=()=>{Quick.adopt?.({...context(),labor:true});};
    el("show-result").setAttribute("aria-controls",el("answer").id);
    el("show-result").onclick=()=>{
      update();
      el("answer").scrollIntoView({block:"start"});
      el("answer").focus({preventScroll:true});
    };
  }
  function render(){
    if(!bound)bind();
    el("country").value=state.country;el("currency").value=state.pair;
    for(const [suffix,key] of Object.entries(fieldMap))el(suffix).value=state[key];
    el("previous-date").max=day()||"";
    picker=Instruments.mount(el("instrument"),{selected:state.id,onChoose:select,supplierOnly:true});
    update();
  }
  function select(id){
    id=Instruments.canonicalId(id);
    if(!Instruments.isMaterial(id))return false;
    if(!state)restore();
    if(id!==state.id)state.weight="";
    state.id=id;save();render();return true;
  }
  function useQuick(){
    if(!state)restore();
    const q=Quick.context(),id=Instruments.canonicalId(q.basis);
    const idChanged=Instruments.isMaterial(id)&&id!==state.id;
    const currencyChanged=["USD","EUR","ILS"].includes(q.pair)&&q.pair!==state.pair;
    if(idChanged)state.weight="";
    if(currencyChanged)state.currentPrice="";
    if(Instruments.isMaterial(id))state.id=id;
    if(q.country)state.country=q.country;
    if(["USD","EUR","ILS"].includes(q.pair))state.pair=q.pair;
    save();render();
  }
  function context(){
    if(!state)restore();
    return {basis:state.id,country:state.country,pair:state.pair,from:state.previousDate,to:day(),demand:state.requestedPercent};
  }
  function market(from){
    const to=day(),s=BYID[state.id],p=Instruments.describe(state.id),price=DATA[state.id];
    if(!p||!p.material)return {error:"בחר חומר גלם לפי שמו או הסימול שלו."};
    if(!price?.d?.length)return {error:p.lock+". להשוואה דרושים נתוני המחיר של החומר."};
    if(!QuickMath.validDay(from)||!to||from>=to)
      return {error:"הזן תאריך תקין של העלייה הקודמת, לפני "+dmy(to)+"."};
    if(from<price.d[0])return {error:"למחיר הזה יש נתונים רק מ־"+dmy(price.d[0])+". התאריך שבחרת נשמר. אפשר לבחור מדד אחר שיש לו היסטוריה מתאימה."};
    const model=QuickMath.calculate({price,base:s.ccy,local:Labor.currency(state.country),quote:state.pair,
      rates:Quick.context().rates,country:state.country,from,to});
    if(!model.error&&(model.start.date!==from||model.end.date!==to||model.coverage))
      return {error:"חסר מחיר או שער לתאריך הבסיס המדויק שבחרת. אין מסקנה לתקופה הזאת."};
    return model;
  }
  function pricePath(){
    const input={requestedPercent:state.requestedPercent};
    const invalid=el("requested-percent").validity.badInput||
      (!blank(state.requestedPercent)&&!(percentValue(state.requestedPercent)>=0));
    const path=invalid?{error:"הזן אחוז תקין של אפס ומעלה לבקשה החדשה."}:RepeatMath.pricePath(input);
    el("price-path").hidden=true;el("price-path-note").hidden=true;
    el("price-path").replaceChildren();
    const requested=percentValue(state.requestedPercent);
    text("requested",Number.isFinite(requested)&&requested>=0?pct(requested/100):"—");
    if(path.error)return path;
    const actual=blank(state.currentPrice)?path:RepeatMath.pricePath({...input,currentPrice:state.currentPrice});
    if(el("current-price").validity.badInput||actual.error){
      el("price-path-note").hidden=false;
      text("price-path-note","המחיר הנוכחי אינו תקין. השוואת האחוזים אינה תלויה בו.");
      return path;
    }
    // Show product prices only when the user supplied an actual price.
    if(!actual.prices)return path;
    const prices=actual.prices,box=el("price-path");
    box.replaceChildren();
    for(const [key,label] of [["current","משלמים היום"],["proposed","לפי הבקשה החדשה"]]){
      const item=document.createElement("div"),title=document.createElement("span"),value=document.createElement("strong");
      title.textContent=label;value.append(bdi(prices[key]===null?"—":fmt(prices[key],2)));item.append(title,value);box.append(item);
    }
    box.hidden=false;el("price-path-note").hidden=false;
    text("price-path-note","המחירים ב־"+state.pair+" לפי מחיר המוצר שהזנת.");
    return path;
  }
  function sources(model,from){
    const table=el("source-table");table.replaceChildren();
    const heading=table.createTHead().insertRow();
    for(const value of ["הנתון","בתאריך הבסיס","בנתון האחרון"]){const th=document.createElement("th");th.scope="col";th.textContent=value;heading.append(th);}
    const body=table.createTBody();
    for(const [key,series] of Object.entries(model.required)){
      const row=body.insertRow(),name=row.insertCell();
      const s=BYID[state.id];
      name.textContent=key==="material"?"חומר הגלם · "+s.unit:key+"/USD · דולר ליחידת מטבע";
      name.append(Freshness.node(series));
      for(const point of [model.start,model.end]){
        const obs=point.used[key],i=series.d.indexOf(obs.day),cell=row.insertCell(),value=document.createElement("strong"),meta=document.createElement("small");
        value.append(bdi(fmt(series.v[i],key==="material"?s.dec:6)));
        meta.textContent=dmy(obs.day)+" · "+String(obs.source||"").replace(/^1 \/ /,"");
        cell.append(value,meta);
      }
    }
    const notes=["תאריכי הבדיקה שנבחרו הם "+dmy(from)+" עד "+dmy(day())+". התאריך שמוצג ליד כל ערך הוא תאריך הפרסום שלו."];
    const carries=[];
    for(const [key] of Object.entries(model.required))for(const point of [model.start,model.end]){
      const used=point.used[key];
      if(used.day!==point.date)carries.push((key==="material"?"חומר הגלם":key)+" ל־"+dmy(point.date)+" לפי הנתון מ־"+dmy(used.day));
    }
    if(carries.length)notes.push(carries.join(". ")+".");
    if(model.carries)notes.push("בימים ללא תצפית נעשה שימוש בערך האחרון הידוע, עד שבעה ימים אחורה.");
    if(model.gaps)notes.push("יש "+model.gaps+" נקודות ללא כיסוי בתוך התקופה. החישוב של מחיר המוצר חסום.");
    if(state.country==="hr"||state.country==="bg")notes.push("לפני המעבר לאירו מוצג שער שווה ערך לפי מקדם ההמרה הקבוע.");
    text("carry-note",notes.join(" "));el("sources-detail").hidden=false;
  }
  function cost(model,path){
    text("cost-message","");
    if(el("weight").validity.badInput){
      text("cost-message","יש להזין חלק חומר מעל 0% ועד 100%.");return null;
    }
    if(blank(state.weight))return null;
    const weight=percentValue(state.weight);
    if(el("weight").validity.badInput||!Number.isFinite(weight)||weight<=0||weight>100){
      text("cost-message","יש להזין חלק חומר מעל 0% ועד 100%.");return null;
    }
    if(path.error){text("cost-message",path.error);return null;}
    const from=state.previousDate;
    if(model.error){text("cost-message",model.error);return null;}
    const estimate={from,to:day(),change:model.changes.material*(weight/100),
      coverageComplete:!model.gaps&&!model.coverage&&model.start.date===from&&model.end.date===day(),weightsComplete:true};
    const result=RepeatMath.assess({requestedPercent:state.requestedPercent,previousDate:from,from,to:day(),estimate});
    if(result.error){text("cost-message",result.error);return null;}
    text("cost-message","האומדן משתמש בחלק חומר של "+fmt(weight,2)+"% בעלות בתחילת התקופה.");
    return result;
  }
  function labor(){
    const info=Offer.laborSummary(state.country,state.previousDate,day());
    text("labor-title","כוח אדם · "+Labor.countries[state.country]);
    text("labor-period",info.latestPeriod?"נתון ל־"+Offer.changeDate(info.latestPeriod):"אין נתון זמין");
    const interval=info.latestPeriod?info.intervalReason.replace(info.latestPeriod,Offer.changeDate(info.latestPeriod)):info.intervalReason;
    text("labor-status",info.status==="unavailable"?info.reason:
      interval||"המדד מוצג כרקע לפי תקופות הפרסום שלו.");
    const latest=el("labor-latest"),source=el("labor-source");
    latest.replaceChildren();source.replaceChildren();
    if(info.change!==null&&Number.isFinite(info.change)){
      latest.append("פרסום אחרון: "+Offer.changeDate(info.latestPeriod)+" לעומת "+Offer.changeDate(info.previousPeriod)+" · ",bdi(pct(info.change)),".");
    }else if(info.latestPeriod){
      latest.textContent="נתון אחרון: "+Offer.changeDate(info.latestPeriod)+". "+(info.reason||"אין תקופת בסיס מתאימה להשוואה.");
    }
    if(info.source){
      if(info.sourceUrl){
        const link=document.createElement("a");link.href=info.sourceUrl;link.target="_blank";link.rel="noopener noreferrer";link.textContent=info.source;source.append(link);
      }else source.append(info.source);
      source.append(" · "+info.metric+". מוצג כרקע ואינו נכלל באומדן חומר הגלם.");
      if(info.flags.provisional)source.append(" נתון זמני.");
      if(info.flags.estimated)source.append(" כולל אומדן של המקור.");
    }
  }
  function update(){
    const local=Labor.currency(state.country),quote=state.pair;
    text("currency-note","ההשוואה ב"+(money[quote]||quote)+". מטבע הספק: "+(money[local]||local)+".");
    text("current-unit","מחיר ליחידת מוצר ב־"+quote+".");
    labor();
    text("market-label","חומר הגלם ב"+(money[quote]||quote));
    const path=pricePath(),model=market(state.previousDate),answer=el("answer");
    answer.dataset.state="waiting";el("market-error").hidden=true;el("sources-detail").hidden=true;el("fx").hidden=true;
    text("market","—");text("market-period",state.previousDate?"מאז "+dmy(state.previousDate):"מאז העלייה הקודמת");
    text("result-note","");text("scope","");
    const missingDate=!QuickMath.validDay(state.previousDate),missingRequest=blank(state.requestedPercent);
    if(!model.error){
      text("market",pct(model.changes.material));
      text("market-period",dmy(state.previousDate)+" עד "+dmy(day())+" · מחיר חומר אחרון מ־"+dmy(model.end.used.material.day));
      sources(model,state.previousDate);
      const texts=[];
      if(local!==quote)texts.push("שער "+local+"/"+quote+" "+move(model.changes.fx)+". מחיר החומר במטבע הספק "+move(model.changes.localCost)+".");
      texts.push("המחיר במטבע התשלום כבר כולל את ההמרה הנדרשת.");
      text("fx",texts.join(" "));el("fx").hidden=false;
    }else if(!blank(state.previousDate)){
      text("market-error",model.error);el("market-error").hidden=false;
    }
    const result=cost(model,path);
    if(result){
      text("market-label","אומדן השינוי בעלות");
      text("market",pct(result.additionalChange));
      text("market-period","לפי "+fmt(percentValue(state.weight),2)+"% חומר בעלות בתחילת התקופה");
    }
    if(path.error){
      text("outcome",path.error);
    }else if(missingRequest){
      text("outcome","הזן את אחוז ההעלאה החדשה כדי להשלים את הבדיקה.");
    }else if(missingDate){
      text("outcome","הזן את תאריך העלייה הקודמת כדי לבדוק מה השתנה.");
    }else if(model.error){
      text("outcome","חסרים נתונים לתקופת הבדיקה שבחרת.");
      text("result-note","אין מסקנה עד שיהיו נתונים מתאימים לתאריך ולחומר שבחרת.");
    }else if(model.gaps){
      text("outcome","יש פערי נתונים. אין מספיק מידע למסקנה אמינה.");
      text("result-note","מוצג השינוי בין הקצוות בלבד. חסר כיסוי בתוך התקופה שבחרת.");
    }else if((el("weight").validity.badInput||!blank(state.weight))&&!result){
      text("outcome","צריך לתקן את חלק חומר הגלם בעלות.");
      text("result-note",el("cost-message").textContent);
    }else{
      const request=path.requestedChange,change=result?result.additionalChange:model.changes.material;
      const requested=pctT(request),since="מאז "+dmy(state.previousDate)+" מחיר חומר הגלם "+move(model.changes.material)+".";
      answer.dataset.state=result?.status||((change<request)?"above":"partial");
      text("result-note",since);
      if(request===0){
        text("outcome","לא מבוקשת עלייה חדשה במחיר.");
      }else if(change<=0){
        text("outcome","השינוי בחומר הגלם לא תומך בבקשה לעלייה של "+requested+".");
      }else if(result){
        text("outcome",result.gap>0?
          "הבקשה גבוהה מהאומדן ב־"+fmt(result.gap*100,2)+" נקודות אחוז.":
          result.status==="equal"?"הבקשה תואמת את השינוי שחושב לפי חומר הגלם.":
          "הבקשה אינה גבוהה מהשינוי שחושב לפי חומר הגלם.");
      }else if(change<request){
        text("outcome","העלייה בחומר הגלם אינה מסבירה את מלוא הבקשה לתוספת של "+requested+".");
      }else{
        text("outcome","חומר הגלם עלה, אך גובה העלייה במוצר עדיין לא מאומת.");
        text("result-note",since+" הזן את חלק החומר בעלות ב״פרטי מוצר״ כדי לקבל אומדן לפי חלקו בעלות.");
      }
      text("scope",result?
        "זהו אומדן חלקי. כוח אדם ויתר העלויות נחשבו קבועים במטבע התשלום.":
        "המסקנה מתייחסת לחומר הגלם במטבע התשלום. כוח אדם ויתר העלויות אינם כלולים.");
    }
  }
  return {bind,render,select,useQuick,context};
})();
