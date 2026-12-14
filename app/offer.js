"use strict";
/* Demand and weights always remain on the device. No supplier data in URLs. */
const Offer=(()=>{
  const el=k=>document.getElementById("qc-"+k);
  const blank=()=>({on:false,demand:"",mw:"",lw:"",from:"",to:""});
  let state,pkg,current=null,val=blank();
  const data=d=>{pkg=d;};
  const on=()=>val.on;
  const changeDate=p=>p.length===4?p:p.includes("-Q")?"רבעון "+p.slice(-1)+" · "+p.slice(0,4):Months.label(p);
  const save=()=>store.set("quickOffer",{...val,country:state.country,material:state.material,pair:state.pair});
  const info=country=>({
    cn:["שכר שנתי בתעשייה הפרטית","NBS","אומדן לפי שכר שנתי בסין, בהנחת תפוקה קבועה."],
    tw:["עלות עבודה ליחידת תפוקה","NDC","מדד חודשי בתעשייה הכולל את השינוי בפריון."],
    il:["שכר חודשי בתעשייה","למ״ס","שכר ברוטו למשרת שכיר ישראלי. אומדן חלקי לעלות המעסיק, בהנחת תפוקה קבועה."]
  })[country]||["מדד עלות העבודה לשעה (LCI)","Eurostat","עלות המעסיק לשעת עבודה בתעשייה, כולל עלויות נלוות. התפוקה לשעה נחשבת קבועה."];
  function adopt({labor=false}={}){val=blank();val.on=labor;current=null;save();}
  const laborSummary=(country,from,to)=>LaborSummary.describe(pkg,country,from,to);
  function reset(){val=blank();current=null;}
  function changed(key){
    current=null;
    if(key==="country")val.from=val.to=val.lw="";
    if(key==="material")val.mw="";
    save();
  }
  function bind(s,render){
    state=s;
    const prev=store.get("quickOffer",null);
    if(prev&&prev.country===s.country&&prev.material===s.material&&prev.pair===s.pair){
      val.on=prev.on===true;
      for(const key of ["demand","mw","lw","from","to"])if(typeof prev[key]==="string")val[key]=prev[key];
    }
    el("lci").onchange=e=>{val.on=e.target.checked;save();render();};
    $("#home-lci").onchange=e=>{val.on=e.target.checked;save();Quick.preview();};
    $("#q-demand").oninput=e=>{val.demand=e.target.value;save();Quick.preview();};
    for(const k of ["from","to"])el("l"+k).onchange=e=>{val[k]=e.target.value;save();render();};
    for(const k of ["demand","mw","lw"])el(k).oninput=e=>{
      val[k]=e.target.value;save();weights();summary();
    };
  }
  function home(){
    $("#q-demand").value=val.demand;$("#home-lci").checked=on();
  }
  const editing=()=>val.demand!==""||el("demand").validity.badInput||on();
  function weights(){
    el("weights").hidden=!editing();
    el("lw-field").hidden=!on();
    el("weight-note").textContent="לפי עלות המוצר בתחילת התקופה. היתרה נחשבת קבועה ב־"+state.pair+".";
  }
  function setup(){
    current=null;
    const country=state.country,[title,source,description]=info(country);
    for(const k of ["demand","mw","lw"])el(k).value=val[k];
    el("lci").checked=on();
    el("lci-tag").textContent=title.includes("LCI")?"(LCI)":"";
    el("kind").textContent=Labor.countries[country]+" · "+(title.includes("LCI")?"עלות מעסיק לשעה":title);
    el("labor-settings").hidden=!on();
    el("ranges").hidden=on();el("custom").hidden=on()||state.range!=="CUSTOM";
    el("labor-line").hidden=!on();
    el("offer").hidden=true;
    weights();
    if(!on())return;
    const periods=SupplierMath.periods(pkg,country).reverse();
    if(periods.length&&!val.from&&!val.to){
      val.to=periods[0];
      const prev=String(Number(val.to.slice(0,4))-1)+val.to.slice(4);
      val.from=periods.includes(prev)?prev:periods[1];
    }
    for(const key of ["from","to"]){
      const select=el("l"+key);
      select.replaceChildren(...periods.map(p=>new Option(changeDate(p),p)));
      select.value=val[key];
    }
    const last=periods.length?"עד "+changeDate(periods[0]):"אין נתון זמין";
    el("labor-source").textContent=title+" · "+source+" · "+last+". "+description+" כל הרכיבים מושווים באותן תקופות.";
    save();
  }
  function compute(rates){
    return SupplierMath.compare({pkg,country:state.country,quote:state.pair,id:state.basis,
      data:DATA,rates,months:monthly,from:val.from,to:val.to});
  }
  function invalidate(){
    current=null;
    for(const k of ["total","gap","ask","parts","outcome","labor-change","labor-value"])el(k).textContent="";
    el("offer").hidden=true;el("breakdown").hidden=true;
  }
  function result(model){
    current=model;
    if(on()){
      el("labor-txt").textContent=info(state.country)[0]+" במטבע המקומי";
      el("labor-change").textContent=pct(model.changes.localLabor);
      el("labor-value").textContent=" · אחרי המרה ל־"+state.pair+" "+pct(model.changes.labor);
    }
    summary();
  }
  const points=x=>Math.abs(x)<0.00005?"0.00":(x>0?"+":"−")+fmt(Math.abs(100*x),2);
  function summary(){
    const box=el("offer"),out=el("outcome");
    box.hidden=true;el("breakdown").hidden=true;
    for(const k of ["total","gap","ask","parts","outcome"])el(k).textContent="";
    if(!editing()||!current)return;
    box.hidden=false;
    const invalid=["demand","mw",...(on()?["lw"]:[])].some(k=>el(k).validity.badInput);
    const x=SupplierMath.weighted({material:current.changes.material,labor:on()?current.changes.labor:null,
      materialWeight:val.mw,laborWeight:val.lw,demand:val.demand});
    if(invalid||x.error){
      out.textContent=invalid?"יש להזין אחוז תקין.":x.error;
      box.dataset.state="waiting";return;
    }
    const {total,gap,fixed,materialPart,laborPart}=x;
    el("breakdown").hidden=false;el("asked").hidden=el("dif").hidden=gap===null;
    const amount=fmt(Math.abs(gap||0)*100,2);
    box.dataset.state=gap!==null&&gap>=.00005?"above":"within";
    if(gap===null)out.textContent="אומדן השינוי בעלות המוצר ב־"+state.pair;
    else if(Math.abs(gap)<.00005)out.textContent="דרישת הספק תואמת את השינוי המחושב בעלות.";
    else out.textContent="דרישת הספק "+(gap>0?"גבוהה":"נמוכה")+" ב־"+amount+" נקודות אחוז מהשינוי המחושב בעלות.";
    el("total").textContent=pct(total);
    if(gap!==null){
      el("ask").textContent=pct(Number(val.demand)/100);
      el("gap").textContent=points(gap);
    }
    const contribution="חומר "+points(materialPart)+(on()?" · עבודה "+points(laborPart):"");
    const certainty=on()&&(["cn","il"].includes(state.country)||current.warnings?.some(t=>/זמניים|אומדן|עונתיות/.test(t)))?"נמוכה":"בינונית";
    el("parts").textContent="תרומה בנקודות אחוז ב־"+state.pair+" · "+contribution+" · יתרה קבועה "+pctT(fixed)+" · ודאות "+certainty+" בכפוף למשקלות שהוזנו.";
  }
  return {data,on,reset,changed,bind,home,setup,compute,result,invalidate,changeDate,adopt,laborSummary};
})();

