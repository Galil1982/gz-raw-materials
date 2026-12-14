"use strict";
// Supplier inputs stay in a separate local record. No input enters a URL or a request.
const Claim=(()=>{
  const fieldMap={
    "previous-date":"previousDate","previous-percent":"previousPercent",
    "requested-percent":"requestedPercent","current-price":"currentPrice",
    "weight":"weight","original-date":"originalDate"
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
      previousDate:"",previousPercent:"",requestedPercent:"",currentPrice:"",weight:"",
      basis:"last_agreed",originalDate:"",settled:false};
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
    if(prior.basis==="original")state.basis="original";
    state.settled=prior.settled===true;
    // A different source needs a fresh cost assumption, but keeps the user's price history.
    if(migrated){state.weight="";state.settled=false;save();}
  }
  function bind(){
    if(bound)return;
    bound=true;restore();
    const countries=Object.entries(Labor.countries).filter(([id])=>!["ea20","eu"].includes(id));
    el("country").replaceChildren(...countries.map(([id,name])=>new Option(name,id)));
    el("country").onchange=e=>{state.country=e.target.value;state.settled=false;save();render();};
    el("currency").onchange=e=>{state.pair=e.target.value;state.currentPrice="";state.settled=false;save();render();};
    for(const [suffix,key] of Object.entries(fieldMap)){
      const input=el(suffix);
      const changed=()=>{
        if(key==="previousDate"&&input.value!==state.previousDate)state.settled=false;
        state[key]=input.value;save();update();
      };
      input.oninput=changed;input.onchange=changed;
    }
    el("basis").onchange=e=>{state.basis=e.target.value;save();update();};
    el("settled").onchange=e=>{state.settled=e.target.checked;save();update();};
    el("details-link").onclick=()=>{Quick.adopt?.(context());};
    el("show-result").setAttribute("aria-controls",el("answer").id);
    el("show-result").onclick=()=>{
      update();
      el("answer").scrollIntoView({block:"start"});
      el("answer").focus({preventScroll:true});
    };
    const costDetail=el("cost-detail"),costAction=el("open-cost");
    costAction.setAttribute("aria-controls",costDetail.id);
    const reflectCost=()=>costAction.setAttribute("aria-expanded",String(costDetail.open));
    costDetail.addEventListener("toggle",reflectCost);reflectCost();
    costAction.onclick=()=>{
      costDetail.open=true;reflectCost();
      el("weight").focus({preventScroll:true});
      el("weight").scrollIntoView({block:"center"});
    };
  }
  function render(){
    if(!bound)bind();
    el("country").value=state.country;el("currency").value=state.pair;
    for(const [suffix,key] of Object.entries(fieldMap))el(suffix).value=state[key];
    el("basis").value=state.basis;el("settled").checked=state.settled;
    el("previous-date").max=day()||"";el("original-date").max=day()||"";
    picker=Instruments.mount(el("instrument"),{selected:state.id,onChoose:select,supplierOnly:true});
    update();
  }
  function select(id){
    id=Instruments.canonicalId(id);
    if(!Instruments.isMaterial(id))return false;
    if(!state)restore();
    if(id!==state.id){state.weight="";state.settled=false;}
    state.id=id;save();render();return true;
  }
  function useQuick(){
    if(!state)restore();
    const q=Quick.context(),id=Instruments.canonicalId(q.basis);
    const idChanged=Instruments.isMaterial(id)&&id!==state.id;
    const countryChanged=!!q.country&&q.country!==state.country;
    const currencyChanged=["USD","EUR","ILS"].includes(q.pair)&&q.pair!==state.pair;
    if(idChanged)state.weight="";
    if(currencyChanged)state.currentPrice="";
    if(idChanged||countryChanged||currencyChanged)state.settled=false;
    if(Instruments.isMaterial(id))state.id=id;
    if(q.country)state.country=q.country;
    if(["USD","EUR","ILS"].includes(q.pair))state.pair=q.pair;
    save();render();
  }
  function context(){
    if(!state)restore();
    const from=state.basis==="original"&&QuickMath.validDay(state.originalDate)?state.originalDate:state.previousDate;
    return {basis:state.id,country:state.country,pair:state.pair,from,to:day(),demand:state.requestedPercent};
  }
  function market(from){
    const to=day(),s=BYID[state.id],p=Instruments.describe(state.id),price=DATA[state.id];
    if(!p||!p.material)return {error:"בחר חומר גלם לפי שמו או הסימול שלו."};
    if(!price?.d?.length)return {error:p.lock+". אפשר לחשב את סך ההעלאות גם בלי נתוני שוק."};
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
    const input={previousPercent:state.previousPercent,requestedPercent:state.requestedPercent};
    const invalid=["previous-percent","requested-percent"].some(k=>el(k).validity.badInput||
      (!blank(el(k).value)&&!(percentValue(el(k).value)>=0)));
    const path=invalid?{error:"הזן אחוז תקין של אפס ומעלה."}:RepeatMath.pricePath(input);
    el("price-path").hidden=true;el("price-path-note").hidden=true;
    text("total","—");text("total-note","העלייה שכבר אושרה והבקשה החדשה יחד");
    if(path.error)return path;
    text("total",path.cumulativeChange===null?"—":pct(path.cumulativeChange));
    if(path.cumulativeChange===null)text("total-note","יש להזין גם את אחוז הבקשה החדשה.");
    const actual=blank(state.currentPrice)?path:RepeatMath.pricePath({...input,currentPrice:state.currentPrice});
    if(el("current-price").validity.badInput||actual.error){
      el("price-path-note").hidden=false;
      text("price-path-note","המחיר שהוזן אינו תקין. סך האחוזים מחושב בנפרד.");
      return path;
    }
    const prices=actual.prices||path.base100,box=el("price-path");
    box.replaceChildren();
    for(const [key,label] of [["original","לפני העלייה הקודמת"],["current","המחיר שכבר אושר"],["proposed","אם הבקשה תאושר"]]){
      const item=document.createElement("div"),title=document.createElement("span"),value=document.createElement("strong");
      title.textContent=label;value.append(bdi(prices[key]===null?"—":fmt(prices[key],2)));item.append(title,value);box.append(item);
    }
    box.hidden=false;el("price-path-note").hidden=false;
    text("price-path-note",actual.prices?"המחירים ב־"+state.pair+" לפי מחיר המוצר שהזנת.":
      "המחשה על בסיס מחיר התחלתי של 100. כל העלאה חלה על המחיר שכבר עודכן.");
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
    el("weighted-result").hidden=true;
    text("expected","");text("gap","");text("cost-message","");
    const original=state.basis==="original";
    el("settled-wrap").hidden=original;el("original-wrap").hidden=!original;
    el("settled").checked=state.settled;
    text("basis-note",original?
      "חלק החומר מתייחס לעלות בבסיס המקורי. החישוב יביא בחשבון גם את העלייה שכבר אושרה.":
      "חלק החומר מתייחס לעלות אחרי ההעלאה הקודמת. אם המחיר החדש כבר סגר את הפער עד אז, בודקים רק את השינוי מאז.");
    if(blank(state.weight)){
      text("cost-message","בלי חלק החומר בעלות אפשר להשוות את המדד, אך עדיין אי אפשר לחשב כמה מחיר המוצר אמור להשתנות.");return null;
    }
    const weight=percentValue(state.weight);
    if(el("weight").validity.badInput||!Number.isFinite(weight)||weight<=0||weight>100){
      text("cost-message","יש להזין חלק חומר מעל 0% ועד 100%.");return null;
    }
    if(path.error){text("cost-message",path.error);return null;}
    const from=original?state.originalDate:state.previousDate;
    if(original&&(!QuickMath.validDay(from)||from>=state.previousDate)){
      text("cost-message","בחר תאריך בסיס מקורי שקדם להעלאה שכבר אושרה.");return null;
    }
    if(!original&&!state.settled){
      text("cost-message","כדי להשוות למחיר המעודכן, יש לאשר שהוא כבר כיסה את העלויות עד מועד העלייה הקודמת. אם לא ידוע, אפשר לבחור בבסיס המקורי כשיש את תאריכו.");return null;
    }
    const weightedModel=original?market(from):model;
    if(weightedModel.error){text("cost-message",weightedModel.error);return null;}
    const estimate={from,to:day(),change:weightedModel.changes.material*(weight/100),
      coverageComplete:!weightedModel.gaps&&!weightedModel.coverage&&weightedModel.start.date===from&&weightedModel.end.date===day(),weightsComplete:true};
    const result=RepeatMath.assess({basis:state.basis,previousPercent:state.previousPercent,
      requestedPercent:state.requestedPercent,previousDate:state.previousDate,from,to:day(),
      resetConfirmed:state.settled,estimate});
    if(result.error){text("cost-message",result.error);return null;}
    el("weighted-result").hidden=false;
    text("expected",pct(result.additionalChange));text("gap",result.gap===null?"—":(result.gap>0?"+":"")+fmt(result.gap*100,2));
    text("cost-message","מבוסס על חומר במשקל "+fmt(weight,2)+"% והמרתו ל־"+state.pair+". השוואת העלות היא מ־"+dmy(from)+" עד "+dmy(day())+". רמת הוודאות חלקית ותלויה במשקל ובבסיס שנבחרו.");
    if(original)sources(weightedModel,from);
    return result;
  }
  function update(){
    const local=Labor.currency(state.country),quote=state.pair;
    text("currency-note","מטבע הספק הוא "+(money[local]||local)+" · "+local+". מחיר החומר נבדק גם במטבע התשלום שבחרת.");
    text("current-unit","מחיר ליחידת מוצר ב־"+quote+".");
    text("market-label","חומר הגלם ב"+(money[quote]||quote));
    const path=pricePath(),model=market(state.previousDate),answer=el("answer");
    answer.dataset.state="waiting";el("market-error").hidden=true;el("sources-detail").hidden=true;el("fx").hidden=true;
    text("market","—");text("market-period",state.previousDate?"מאז "+dmy(state.previousDate):"מאז העלייה הקודמת");
    text("result-note","");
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
    el("open-cost").hidden=!!model.error||!!model.gaps||!!path.error||missingRequest;
    el("open-cost").textContent=result?"עדכון פרטי העלות":"חישוב ההשפעה על מחיר המוצר";
    if(result&&!missingRequest){
      answer.dataset.state=result.status||"waiting";
      const gap=fmt(Math.abs(result.gap)*100,2);
      text("outcome",result.status==="equal"?"הבקשה החדשה תואמת את השינוי המחושב ברכיבים שנבדקו.":
        "הבקשה החדשה "+(result.gap>0?"גבוהה":"נמוכה")+" מהשינוי המחושב ב־"+gap+" נקודות אחוז.");
      text("result-note","הספק מבקש עוד "+pctT(result.path.requestedChange)+". השינוי המחושב מהמחיר שאתה משלם עכשיו הוא "+pct(result.additionalChange)+". יתר העלויות נחשבו קבועות.");
    }else if(path.error){
      text("outcome",blank(state.previousPercent)?"הזן את האחוז שכבר אושר ואת הבקשה החדשה.":path.error);
    }else if(missingRequest){
      text("outcome","הזן את אחוז ההעלאה החדשה כדי להשלים את הבדיקה.");
    }else if(missingDate){
      text("outcome","שתי העלאות יחד מסתכמות ב־"+pctT(path.cumulativeChange)+".");
      text("result-note","לבדיקת השינוי בשוק יש להזין את תאריך העלייה הקודמת.");
    }else if(model.error){
      text("outcome","סך ההעלאות הוא "+pctT(path.cumulativeChange)+". חסרים נתוני שוק מתאימים לבדיקת הבקשה.");
      text("result-note","תאריך הבסיס והמדד שבחרת נשמרו. אין מסקנה על הצדקת ההעלאה.");
    }else{
      answer.dataset.state="partial";
      text("outcome","הספק מבקש עוד "+pctT(path.requestedChange)+". מחיר החומר ב"+(money[quote]||quote)+" "+move(model.changes.material)+" מאז העלייה הקודמת.");
      text("result-note",model.gaps?
        "יש פערי נתונים בתוך התקופה. אפשר לראות את השינוי בין הקצוות, אך אין מסקנה לגבי עלות המוצר.":
        !blank(state.weight)?el("cost-message").textContent:
        "בחר „חישוב ההשפעה על מחיר המוצר” כדי להוסיף את חלקו של החומר בעלות.");
    }
  }
  return {bind,render,select,useQuick,context};
})();
