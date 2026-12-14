"use strict";
// Quick comparisons are independent of the user's saved supplier worksheets.
const Quick=(()=>{
  const types={
    copper:["נחושת",["lme_cu_close","lme_cu_3m","lme_cu_cash","comex_hg_t","comex_hg"]],
    zinc:["אבץ",["lme_zn_3m","lme_zn_cash"]],
    brass:["פליז",["brass_idx"]],
    pp:["פוליפרופילן",["dce_pp"]]
  };
  const labels={
    lme_cu_3m:"LME · ייחוס ל־3 חודשים",lme_cu_close:"MCU · מחיר אחרון",lme_cu_cash:"LME · מזומן",
    lme_zn_3m:"LME · ייחוס ל־3 חודשים",lme_zn_cash:"LME · מזומן",brass_idx:"פליז · הערכת 60/40",
    comex_hg:"COMEX · מחיר לליברה",comex_hg_t:"COMEX · מחיר לטון",dce_pp:"DCE · פוליפרופילן PP0"
  };
  const english={copper:"Copper",zinc:"Zinc",brass:"Brass",pp:"Polypropylene"};
  const fullNames={
    lme_cu_3m:"נחושת · LME Copper 3 Month (MCU3) · מחיר ייחוס",
    lme_cu_close:"נחושת · Copper (MCU) · מחיר אחרון",
    lme_cu_cash:"נחושת · LME Copper Cash · מחיר מזומן",
    lme_zn_3m:"אבץ · LME Zinc 3 Month · מחיר ייחוס",
    lme_zn_cash:"אבץ · LME Zinc Cash · מחיר מזומן",
    brass_idx:"פליז · Brass 60/40 · 60% נחושת ו־40% אבץ",
    comex_hg_t:"נחושת · COMEX Copper Futures (HG=F) · לטון",
    comex_hg:"נחושת · COMEX Copper Futures (HG=F) · לליברה",
    dce_pp:"פוליפרופילן · DCE Polypropylene (PP0) · חוזה ראשי רציף"
  };
  const unit=id=>id==="comex_hg"?"לליברה":"לטון";
  function latest(id){
    const series=DATA[id],s=BYID[id];
    if(!series)return "מחיר אינו זמין";
    return fmt(series.v.at(-1),s.dec)+" "+s.ccy+" "+unit(id)+" · "+dmy(series.d.at(-1));
  }
  function option(id){
    const s=BYID[id];
    return fullNames[id]?fullNames[id]+" · "+latest(id):s.name+" · "+s.sym;
  }
  function catalog(prefix){
    const el=k=>byId(k,prefix),id=state.basis;
    const line=(parent,k)=>{
      const name=document.createElement("b"),price=document.createElement("span");
      name.textContent=fullNames[k]||types[state.material][0];
      price.textContent=latest(k);
      parent.replaceChildren(name,price);
    };
    line(el("last"),id);
    const buttons=[];
    for(const [,ids] of Object.values(types))for(const k of ids){
      const s=BYID[k],series=DATA[k];
      const b=document.createElement("button");b.type="button";b.dataset.pick=k;
      b.disabled=!series;b.setAttribute("aria-pressed",String(k===id));
      line(b,k);
      const source=document.createElement("small");
      source.textContent=series?sourceAt(s,series,series.d.length-1):
        META.series[k]?.private&&!DATA.lme_cu_3m?"גישה אישית":"חסר נתון במקור";
      if(k==="brass_idx")source.textContent+=" · הערכה, ללא פרמיה ועיבוד";
      b.append(source);if(series)b.append(Freshness.node(META?.series[k]));buttons.push(b);
    }
    el("list").replaceChildren(...buttons);
    el("access").textContent="המחירים האחרונים במטבע המקור. בחירת הטווח משפיעה על ההשוואה בלבד."+
      (!DATA.lme_cu_3m?" לפתיחת מחירי LME ופליז יש להשתמש בקישור האישי.":"");
  }
  function pick(id,prefix){
    if(!DATA[id])return;
    const k=Object.keys(types).find(key=>types[key][1].includes(id));
    if(!k)return;
    if(k!==state.material){state.material=k;Offer.changed("material");}
    state.basis=id;explicitBasis=true;
    if(prefix==="home"){homeSelection=id;store.set("homeInstrument",id);}
    
    byId("catalog",prefix).open=false;
    if(prefix==="home")home();else render();
    save();
  }
  const money={USD:"דולר",CNY:"יואן",ILS:"שקל",EUR:"אירו",TWD:"דולר טייוואני",PLN:"זלוטי",CZK:"קורונה צ׳כית",
    DKK:"כתר דני",SEK:"כתר שוודי",RON:"לאו רומני",HUF:"פורינט"};
  const countries=Object.keys(Labor.countries).filter(k=>!["ea20","eu"].includes(k));
  const byId=(key,prefix="qc")=>document.getElementById(prefix+"-"+key);
  const symbols=["USD","EUR","ILS"];
  const state={material:"copper",country:"cn",pair:"USD",range:"3M",from:"",to:"",basis:""};
  const local=()=>Labor.currency(state.country);
  const idList=()=>types[state.material][1].filter(x=>DATA[x]);
  let daily={},explicitBasis=false,homeSelection="";
  function track(id){
    id=Instruments.canonicalId(id);
    if(!DATA[id])return;
    homeSelection=id;store.set("homeInstrument",id);
    const material=Object.keys(types).find(k=>types[k][1].includes(id));
    if(material){
      if(material!==state.material)Offer.changed("material");
      state.material=material;state.basis=id;explicitBasis=true;save();
    }
  }
  function example(){
    Object.assign(state,{material:"copper",country:"cn",pair:"USD",range:"3M",basis:"",from:"",to:""});
    explicitBasis=false;Offer.reset();
  }
  function save(){store.set("quick",{...state,basis:explicitBasis?state.basis:""});}
  async function load(){
    try{
      const r=await fetch("data/quick_fx.json",{mode:"same-origin",redirect:"error",cache:"no-store"});
      return r.ok?QuickMath.ecb(await r.json()):{};
    }catch{return {};}
  }
  function setRates(r){daily=r;}
  function restore(){
    const selected=store.get("homeInstrument","");
    if(typeof selected==="string"&&BYID[selected])homeSelection=Instruments.canonicalId(selected);
    const v=store.get("quick",null);
    if(!v)return;
    if(Object.hasOwn(types,v.material))state.material=v.material;
    if(countries.includes(v.country))state.country=v.country;
    if(symbols.includes(v.pair))state.pair=v.pair;
    if(RANGES.some(([k])=>v.range===k))state.range=v.range;
    if(QuickMath.validDay(v.from)&&QuickMath.validDay(v.to)){
      state.from=v.from;state.to=v.to;
    }
    if(types[state.material][1].includes(v.basis)){state.basis=v.basis;explicitBasis=true;}
  }
  function choices(el,values,current){
    el.replaceChildren(...values.map(([key,name,disabled])=>{
      const option=new Option(name,key);option.disabled=!!disabled;return option;
    }));
    el.value=current;
  }
  function fields(prefix){
    const cc=local();
    choices(byId("material",prefix),Object.entries(types).map(([k,[label,ids]])=>{
      const locked=!ids.some(x=>DATA[x]);
      return [k,label+" · "+english[k]+(locked?" · לא זמין כאן":""),locked];
    }),state.material);
    choices(byId("country",prefix),countries.map(k=>[k,Labor.countries[k]]),state.country);
    choices(byId("pair",prefix),symbols.map(k=>[k,money[cc]+" מול "+money[k]+"  ·  \u2066"+cc+"/"+k+"\u2069"]),state.pair);
    const ids=idList();
    if(!state.basis)state.basis=ids[0]||"";
    catalog(prefix);
    if(prefix==="qc"){
      const opts=ids.map(k=>[k,labels[k]]);
      if(!ids.includes(state.basis))opts.unshift([state.basis,(labels[state.basis]||"מדד")+" · לא זמין",true]);
      choices(byId("basis"),opts,state.basis);
      byId("basis").disabled=opts.length<2;
    }
  }
  function preview(){
    Home.sync();
    const [from,to]=Home.windowDates(),id=state.basis,s=BYID[id],cc=local(),quote=state.pair;
    const box=$("#home-preview-summary"),legend=$("#home-preview-legend"),plot=$("#home-preview-chart"),source=$("#home-preview-source");
    const fail=msg=>{
      $("#home-preview-ask").hidden=true;box.textContent=msg;legend.replaceChildren();source.textContent="";$("#home-period").textContent="";
      plot.hidden=true;charts["home-preview-chart"]?.clear();
    };
    if(!s||!DATA[id])return fail("יש לבחור מדד זמין.");
    if(!Home.valid())return fail("בחר תאריך התחלה מוקדם מתאריך הסיום.");
    const rates={...daily,CNY:DATA.cny_usd,TWD:DATA.twd_usd};
    const model=QuickMath.calculate({
      price:DATA[id],base:s.ccy,local:cc,quote,rates,country:state.country,from,to,all:Home.selection().range==="ALL"});
    if(model.error){
      const more=id==="lme_cu_close"&&from<DATA[id].d[0]?" מחירי הסגירה זמינים מ־"+dmy(DATA[id].d[0])+". נסה חודש או שבוע.":"";
      return fail(model.error+more);
    }
    const {start,end,changes}=model;
    const format=dmy;
    $("#home-period").textContent=format(start.date)+" עד "+format(end.date);
    const name=types[state.material][0];
    box.textContent="מחיר ה"+name+" ב"+money[cc]+" "+directions(changes.localCost)+".";
    const items=[
      ["quote","material",name+" ב"+money[quote],"#b5611b",id==="comex_hg"?4:2],
      ["fx","fx",cc+"/"+quote,"#275fbe",6],
      ["local","localCost",name+" ב"+money[cc],"#007c72",id==="comex_hg"?4:2]
    ];

    legend.innerHTML=items.map(([_,key,label,c])=>'<span><i class="dot" style="--c:'+c+'"></i><bdi>'+label+'</bdi> <bdi>'+pct(changes[key])+'</bdi></span>').join("");
    const notes=[labels[id],sourceAt(s,DATA[id],DATA[id].d.length-1)+" · "+dmy(DATA[id].d.at(-1)),Freshness.label(DATA[id])];
    for(const cur of new Set([cc,quote,s.ccy])){
      if(cur==="USD")continue;
      const f=rates[cur];
      notes.push(cur+"/USD · "+sourceAt({},f,f.d.length-1)+" · "+dmy(f.d.at(-1))+" · "+Freshness.label(f));
    }
    if(model.carries)notes.push("נתון קודם מסומן בגרף לפי תאריך המקור.");
    if(id==="brass_idx")notes.push("הערכה, ללא פרמיה ועיבוד.");
    source.textContent=notes.join(" · ");
    $("#home-preview-ask").hidden=true;
    plot.hidden=false;draw(model,items,plot,false);
  }
  function home(){
    if(state.basis==="lme_cu_3m"){state.basis="lme_cu_close";explicitBasis=true;save();}
    fields("home");Offer.home();
    // A material card follows its comparison. Stock and FX browsing stays independent.
    if(!homeSelection||Instruments.isMaterial(homeSelection)){
      homeSelection=Instruments.canonicalId(state.basis);store.set("homeInstrument",homeSelection);
    }
    const material=Instruments.isMaterial(homeSelection);
    byId("supplier-options","home").hidden=!material;
    $("#home-preview").hidden=!material;
    if(material)preview();
    Instruments.mount($("#home-instruments"),{selected:homeSelection,onChoose:id=>{
      track(id);
      if(Instruments.isMaterial(id))pick(id,"home");else {home();Home.open(id);}
    }});
    byId("price","home").disabled=!DATA[homeSelection];
  }
  function context(){return {...state,rates:{...daily,CNY:DATA.cny_usd,TWD:DATA.twd_usd}};}
  function adopt(value){
    const material=Object.keys(types).find(key=>types[key][1].includes(value.basis));
    if(material){state.material=material;state.basis=value.basis;explicitBasis=true;}
    if(countries.includes(value.country))state.country=value.country;
    if(symbols.includes(value.pair))state.pair=value.pair;
    if(QuickMath.validDay(value.from)&&QuickMath.validDay(value.to)){state.range="CUSTOM";state.from=value.from;state.to=value.to;}
    Offer.adopt({labor:value.labor===true});save();
  }
  function bind(){
    restore();
    Offer.bind(state,render);
    for(const prefix of ["home","qc"])byId("list",prefix).onclick=e=>{
      const button=e.target.closest("button[data-pick]");
      if(button&&!button.disabled)pick(button.dataset.pick,prefix);
    };
    for(const prefix of ["home","qc"])for(const k of ["material","country","pair"]){
      byId(k,prefix).onchange=e=>{
        state[k]=e.target.value;
        if(k==="country")state.pair="USD";
        if(k==="material"){state.basis="";explicitBasis=false;if(prefix==="home")homeSelection="";}
        Offer.changed(k);
        if(prefix==="qc")render();else home();
        save();
      };
    }
    byId("compare","home").onclick=()=>{
      Claim.useQuick();location.hash="supplier";
    };
    byId("price","home").onclick=()=>Home.open(homeSelection);
    byId("basis").onchange=e=>pick(e.target.value,"qc");
    for(const k of ["from","to"])byId(k).oninput=e=>{
      state[k]=e.target.value;
      paint();
    };
    segButtons(byId("ranges"),()=>state.range,range=>{
      if(range==="CUSTOM"&&!state.from)[state.from,state.to]=rangeDates(state.range==="CUSTOM"?"3M":state.range,state);
      state.range=range;render();
    });
  }
  function render(){
    fields("qc");
    for(const b of byId("ranges").querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.r===state.range));
    byId("custom").hidden=state.range!=="CUSTOM";
    for(const k of ["from","to"]){byId(k).max=lastDateAll();byId(k).value=state[k];}
    Offer.setup();
    paint();
  }
  const num=(v,places)=>fmt(v,places);
  const directions=x=>Math.abs(x)<0.00005?"כמעט לא השתנה":(x>0?"עלה":"ירד")+" ב־"+pctT(Math.abs(x));
  function paint(){
    if(state.range!=="CUSTOM"||(state.from<state.to&&state.from&&state.to<=lastDateAll()))save();
    const fail=message=>{
      Offer.invalidate();
      byId("result").hidden=true;
      byId("numbers").replaceChildren();
      byId("error").textContent=message;byId("error").hidden=false;
      byId("summary").textContent="";charts["qc-chart"]?.clear();
    };
    const {basis:id,pair:quote,country}=state,cc=local();
    const s=BYID[id];
    if(!s||!DATA[id])return fail("מדד המחיר אינו זמין כאן. בחר מדד זמין או פתח את הקישור האישי.");
    const [from,to]=rangeDates(state.range,state);
    if(!Offer.on()&&state.range==="CUSTOM"&&(!state.from||!state.to||to>lastDateAll()||from>=to))return fail("בחר תאריכים בסדר עולה עד "+dmy(lastDateAll())+".");
    const rates={...daily,CNY:DATA.cny_usd,TWD:DATA.twd_usd};
    const model=Offer.on()?Offer.compute(rates):QuickMath.calculate({price:DATA[id],base:s.ccy,local:cc,quote,rates,country,from,to,all:state.range==="ALL"});
    if(model.error)return fail(model.error);
    const {start,end,changes,carries,gaps}=model;
    byId("error").hidden=true;byId("result").hidden=false;
    const name=types[state.material][0],pair=cc+"/"+quote;
    const items=[
      ["quote","material",name+" ב"+money[quote],"#b5611b",id==="comex_hg"?4:2],
      ["fx","fx",pair,"#275fbe",6],
      ["local","localCost",name+" ב"+money[cc],"#007c72",id==="comex_hg"?4:2]
    ];
    byId("summary").textContent="מחיר ה"+name+" ב"+money[cc]+" "+directions(changes.localCost)+".";
    const fx=changes.fx;
    const first="ה"+money[cc]+(fx>0?" התחזק":" נחלש")+" מול ה"+money[quote]+" ב־"+pctT(Math.abs(fx));
    const explanation=s.ccy===cc?"מחיר המקור נקוב ב"+money[cc]+".":
      "המחיר ב"+money[quote]+" "+directions(changes.material)+".";
    byId("effect").textContent=explanation+" "+(Math.abs(fx)<0.00005?"שער המטבע כמעט לא השתנה.":first+".");
    byId("period").dir=Offer.on()?"rtl":"ltr";
    byId("period").textContent=Offer.on()?Offer.changeDate(start.date)+" עד "+Offer.changeDate(end.date):dmy(start.date)+" – "+dmy(end.date);
    Offer.result(model);
    byId("numbers").innerHTML=items.map(([key,attr,label,color,places])=>{
      const r=changes[attr];
      return '<div class="qc-stat" style="--qc-color:'+color+'"><span><i></i><bdi>'+label+'</bdi></span>'+
        '<strong id="qc-'+key+'" class="'+cls(r)+'" dir="ltr">'+pct(r)+'</strong>'+
        '<small dir="ltr">'+num(start[attr],places)+' → '+num(end[attr],places)+'</small></div>';
    }).join("");
    const m=DATA[id];
    const notes=[labels[id]+" · "+sourceAt(s,m,m.d.length-1)+" · "+dmy(m.d.at(-1))+" · "+Freshness.label(m)];
    const extra=[];
    if(Offer.on()){
      const cross=new Set([cc,s.ccy,quote]);cross.delete("USD");
      for(const code of cross){
        const f=rates[code];
        notes.push(code+"/USD · "+sourceAt({},f,f.d.length-1)+" · "+dmy(f.d.at(-1))+" · "+Freshness.label(f));
      }
      extra.push(...model.warnings);
      if(id==="brass_idx")extra.push("הערכה, ללא פרמיה ועיבוד.");
      byId("status").textContent=unit(id)+" · נתונים אחרונים במקור · "+notes.join(" | ")+" · "+extra.join(" ");
      const documentText=["הגרף משווה ממוצעים לתקופות שפורסמו. חומר הגלם מומר בכל יום מסחר לפני המיצוע. רכיב העבודה מומר פעם אחת לפי השער הממוצע באותה תקופה.",
        "החישוב משקלל את מחיר החומר במטבע ההשוואה ואת עלות העבודה באותו מטבע. יתר העלויות קבועות. המדדים אינם מעידים על רווחיות הספק."];
      byId("sources").replaceChildren(...documentText.map(t=>{const p=document.createElement("p");p.textContent=t;return p;}));
      items.push(["wage","labor","עבודה ב"+money[quote],"#7047b3",2]);
      draw(model,items);
      return;
    }
    for(const [key,a] of Object.entries(model.required)){
      if(key!=="material")notes.push(key+"/USD · "+sourceAt({source:null},a,a.d.length-1)+" · "+dmy(a.d.at(-1))+" · "+Freshness.label(a));
      for(const point of [start,end]){
        const obs=point.used[key];
        if(obs.day!==point.date)extra.push((key==="material"?name:key)+" ל־"+dmy(point.date)+" לפי "+dmy(obs.day));
      }
    }
    if(model.coverage)extra.push("ההשוואה מתחילה בתחילת הכיסוי המשותף.");
    if(carries)extra.push("ב־"+carries+" נקודות נעשה שימוש בנתון אחרון ידוע. התאריך המקורי מופיע בגרף.");
    if(gaps)extra.push("ימים עם פער של יותר משבוע הושארו ריקים.");
    if(id==="lme_cu_close")extra.push("היסטוריה מאותו מקור מ־"+dmy(m.d[0])+".");
    if(id==="brass_idx")extra.push("הערכה, ללא פרמיה ועיבוד.");
    if(country==="hr"||country==="bg")extra.push("לפני המעבר לאירו השער המקומי מוצג בשווה ערך לאירו לפי מקדם ההמרה הקבוע.");
    byId("status").textContent=unit(id)+" · "+notes.join("   |   ")+(extra.length?" · "+extra.join(" · "):"");
    const parent=byId("sources");
    parent.replaceChildren();
    const detail=t=>{const p=document.createElement("p");p.textContent=t;parent.append(p);};
    detail("מחיר החומר במטבע הספק מתקבל מחלוקת המחיר ב"+money[quote]+" בשער "+pair+". בחישוב עלות המוצר נלקח מחיר החומר במטבע ההשוואה כפול משקלו. יתרת העלויות נחשבת קבועה. לשילוב עבודה יש לסמן את התיבה.");
    for(const [key] of Object.entries(model.required)){
      const obs=p=>dmy(p.used[key].day)+" ("+p.used[key].source+")";
      detail((key==="material"?labels[id]:key+"/USD")+" · "+obs(start)+" עד "+obs(end));
    }
    if(id==="comex_hg_t")detail("מחיר חוזה COMEX הרציף הומר מדולר לליברה לדולר לטון לפי מקדם 2,204.62. מחירי LME זמינים בקישור האישי.");
    draw(model,items);
  }
  function draw({points,start},items,container=byId("chart"),isLabor=Offer.on()){
    const graph=chart(container),opt=baseOpt();
    graph.resize();
    opt.grid={top:14,left:10,right:20,bottom:12,containLabel:true};
    opt.dataZoom=[];
    opt.xAxis={type:"category",data:points.map(r=>r.date),boundaryGap:false,
      axisLabel:{hideOverlap:true,color:"#52617c",formatter:d=>isLabor?Offer.changeDate(d):points.length>260?d.slice(5,7)+"/"+d.slice(2,4):dmy(d).slice(0,5)}};
    opt.yAxis={...opt.yAxis,type:"value",scale:true,splitNumber:4,axisLabel:{color:"#52617c",hideOverlap:true}};
    opt.tooltip={trigger:"axis",confine:true,renderMode:"richText",textStyle:{fontFamily:"Tahoma,Arial",fontSize:12},
      formatter:args=>{
        const row=points[args[0]?.dataIndex];
        if(!row||row.gap)return "אין נתון";
        const lines=[isLabor?Offer.changeDate(row.date):dmy(row.date),...items.map(([_,key,label,,dec])=>label+"   "+(key==="labor"?"":num(row[key],dec)+"   ")+pct(row[key]/start[key]-1))];
        for(const [key,item] of Object.entries(row.used||{}))if(item.day!==row.date)
          lines.push((key==="material"?"חומר גלם":key)+" · נתון אחרון מ־"+dmy(item.day));
        return lines.join("\n");
      }};
    opt.series=items.map(([_,key,label,color],i)=>({
      type:"line",name:label,showSymbol:points.length<=12,symbol:"circle",symbolSize:5,connectNulls:false,
      lineStyle:{width:i===2?2.6:2,type:i===1?"dashed":"solid"},itemStyle:{color},
      data:points.map(r=>r.gap?null:100*(r[key]/start[key]))
    }));
    graph.setOption(opt,true);
  }
  return {bind,render,home,preview,load,setRates,example,option,context,adopt,track};
})();

