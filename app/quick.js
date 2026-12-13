"use strict";
// Quick comparisons are independent of the user's saved supplier worksheets.
const Quick=(()=>{
  const types={
    copper:["נחושת",["lme_cu_3m","lme_cu_close","lme_cu_cash","comex_hg_t"]],
    zinc:["אבץ",["lme_zn_3m","lme_zn_cash"]],
    brass:["פליז",["brass_idx"]],
    pp:["פוליפרופילן",["dce_pp"]]
  };
  const labels={
    lme_cu_3m:"LME · ייחוס ל־3 חודשים",lme_cu_close:"LME · סגירה ל־3 חודשים",lme_cu_cash:"LME · מזומן",
    lme_zn_3m:"LME · ייחוס ל־3 חודשים",lme_zn_cash:"LME · מזומן",brass_idx:"פליז · הערכת 60/40",
    comex_hg_t:"COMEX · מחיר לטון",dce_pp:"DCE · פוליפרופילן PP0"
  };
  const money={USD:"דולר",CNY:"יואן",ILS:"שקל",EUR:"אירו",TWD:"דולר טייוואני",PLN:"זלוטי",CZK:"קורונה צ׳כית",
    DKK:"כתר דני",SEK:"כתר שוודי",RON:"לאו רומני",HUF:"פורינט"};
  const countries=Object.keys(Labor.countries).filter(k=>!["ea20","eu"].includes(k));
  const byId=(key,prefix="qc")=>document.getElementById(prefix+"-"+key);
  const symbols=["USD","EUR","ILS"];
  const state={material:"copper",country:"cn",pair:"USD",range:"3M",from:"",to:"",basis:""};
  const local=()=>Labor.currency(state.country);
  const idList=()=>types[state.material][1].filter(x=>DATA[x]);
  let daily={},explicitBasis=false;
  function example(){
    Object.assign(state,{material:"copper",country:"cn",pair:"USD",range:"3M",basis:"",from:"",to:""});
    explicitBasis=false;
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
    const v=store.get("quick",null);
    if(!v)return;
    if(Object.hasOwn(types,v.material))state.material=v.material;
    if(countries.includes(v.country))state.country=v.country;
    if(symbols.includes(v.pair)&&v.pair!==local())state.pair=v.pair;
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
      return [k,label+(locked?" · לא זמין כאן":""),locked];
    }),state.material);
    choices(byId("country",prefix),countries.map(k=>[k,Labor.countries[k]]),state.country);
    choices(byId("pair",prefix),symbols.filter(k=>k!==cc).map(k=>[k,money[cc]+" מול "+money[k]+"  ·  \u2066"+cc+"/"+k+"\u2069"]),state.pair);
    const ids=idList();
    if(!state.basis)state.basis=ids[0]||"";
    if(prefix==="qc"){
      const opts=ids.map(k=>[k,labels[k]]);
      if(!ids.includes(state.basis))opts.unshift([state.basis,(labels[state.basis]||"מדד")+" · לא זמין",true]);
      choices(byId("basis"),opts,state.basis);
      byId("basis").disabled=opts.length<2;
    }
  }
  function home(){fields("home");}
  function bind(){
    restore();
    for(const prefix of ["home","qc"])for(const k of ["material","country","pair"]){
      byId(k,prefix).onchange=e=>{
        state[k]=e.target.value;
        if(k==="country")state.pair="USD";
        if(k==="material"){state.basis="";explicitBasis=false;}
        if(prefix==="qc")render();else home();
        save();
      };
    }
    byId("compare","home").onclick=()=>{location.hash="supplier";};
    byId("basis").onchange=e=>{
      state.basis=e.target.value;explicitBasis=true;
      if(state.basis==="lme_cu_close"&&state.range!=="CUSTOM"&&state.range!=="1W")state.range="1M";
      render();
    };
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
    paint();
  }
  const num=(v,places)=>fmt(v,places);
  const directions=x=>Math.abs(x)<0.00005?"כמעט לא השתנה":(x>0?"עלה":"ירד")+" ב־"+pctT(Math.abs(x));
  function paint(){
    if(state.range!=="CUSTOM"||(state.from<state.to&&state.from&&state.to<=lastDateAll()))save();
    const fail=message=>{
      byId("result").hidden=true;
      byId("numbers").replaceChildren();
      byId("error").textContent=message;byId("error").hidden=false;
      byId("summary").textContent="";charts["qc-chart"]?.clear();
    };
    const {basis:id,pair:quote,country}=state,cc=local();
    const s=BYID[id];
    if(!s||!DATA[id])return fail("מדד המחיר אינו זמין כאן. בחר מדד זמין או פתח את הקישור האישי.");
    const [from,to]=rangeDates(state.range,state);
    if(state.range==="CUSTOM"&&(!state.from||!state.to||to>lastDateAll()||from>=to))return fail("בחר תאריכים בסדר עולה עד "+dmy(lastDateAll())+".");
    const rates={...daily,CNY:DATA.cny_usd,TWD:DATA.twd_usd};
    const model=QuickMath.calculate({price:DATA[id],base:s.ccy,local:cc,quote,rates,country,from,to,all:state.range==="ALL"});
    if(model.error)return fail(model.error);
    const {start,end,changes,carries,gaps}=model;
    byId("error").hidden=true;byId("result").hidden=false;
    const name=types[state.material][0],pair=cc+"/"+quote;
    const items=[
      ["quote","material",name+" ב"+money[quote],"#b5611b",2],
      ["fx","fx",pair,"#275fbe",6],
      ["local","localCost",name+" ב"+money[cc],"#007c72",2]
    ];
    byId("summary").textContent="מחיר ה"+name+" ב"+money[cc]+" "+directions(changes.localCost)+".";
    const fx=changes.fx;
    const first="ה"+money[cc]+(fx>0?" התחזק":" נחלש")+" מול ה"+money[quote]+" ב־"+pctT(Math.abs(fx));
    const explanation=s.ccy===cc?"מחיר המקור נקוב ב"+money[cc]+".":
      "המחיר ב"+money[quote]+" "+directions(changes.material)+".";
    byId("effect").textContent=explanation+" "+(Math.abs(fx)<0.00005?"שער המטבע כמעט לא השתנה.":first+".");
    byId("period").textContent=dmy(start.date)+" – "+dmy(end.date);
    byId("numbers").innerHTML=items.map(([key,attr,label,color,places])=>{
      const r=changes[attr];
      return '<div class="qc-stat" style="--qc-color:'+color+'"><span><i></i><bdi>'+label+'</bdi></span>'+
        '<strong id="qc-'+key+'" class="'+cls(r)+'" dir="ltr">'+pct(r)+'</strong>'+
        '<small dir="ltr">'+num(start[attr],places)+' → '+num(end[attr],places)+'</small></div>';
    }).join("");
    const m=model.required.material;
    const notes=[labels[id]+" · "+sourceAt(s,m,m.d.length-1)+" · "+dmy(m.d.at(-1))];
    const extra=[];
    for(const [key,a] of Object.entries(model.required)){
      if(key!=="material")notes.push(key+"/USD · "+sourceAt({source:null},a,a.d.length-1)+" · "+dmy(a.d.at(-1)));
      for(const point of [start,end]){
        const obs=point.used[key];
        if(obs.day!==point.date)extra.push((key==="material"?name:key)+" ל־"+dmy(point.date)+" לפי "+dmy(obs.day));
      }
    }
    if(model.coverage)extra.push("ההשוואה מתחילה בתחילת הכיסוי המשותף.");
    if(carries)extra.push("ב־"+carries+" נקודות נעשה שימוש בנתון אחרון ידוע. התאריך המקורי מופיע בגרף.");
    if(gaps)extra.push("ימים עם פער של יותר משבוע הושארו ריקים.");
    if(id==="lme_cu_close")extra.push("מחירי הסגירה זמינים מ־"+dmy(m.d[0])+". להיסטוריה ארוכה יותר אפשר לבחור במחיר הייחוס.");
    if(id==="brass_idx")extra.push("הערכה, ללא פרמיה ועיבוד.");
    if(country==="hr"||country==="bg")extra.push("לפני המעבר לאירו השער המקומי מוצג בשווה ערך לאירו לפי מקדם ההמרה הקבוע.");
    byId("status").textContent="לטון · "+notes.join("   |   ")+(extra.length?" · "+extra.join(" · "):"");
    const parent=byId("sources");
    parent.replaceChildren();
    const detail=t=>{const p=document.createElement("p");p.textContent=t;parent.append(p);};
    detail("מחיר החומר במטבע הספק מתקבל מחלוקת המחיר ב"+money[quote]+" בשער "+pair+". התוצאה מתייחסת לחומר הגלם בלבד. כדי לבדוק את מחיר המוצר כולו דרושים גם משקלות העלות.");
    for(const [key] of Object.entries(model.required)){
      const obs=p=>dmy(p.used[key].day)+" ("+p.used[key].source+")";
      detail((key==="material"?labels[id]:key+"/USD")+" · "+obs(start)+" עד "+obs(end));
    }
    if(id==="comex_hg_t")detail("מחיר חוזה COMEX הרציף הומר מדולר לליברה לדולר לטון לפי מקדם 2,204.62. מחירי LME זמינים בקישור האישי.");
    draw(model,items);
  }
  function draw({points,start},items){
    const graph=chart(byId("chart")),opt=baseOpt();
    graph.resize();
    opt.grid={top:14,left:10,right:20,bottom:12,containLabel:true};
    opt.dataZoom=[];
    opt.xAxis={type:"category",data:points.map(r=>r.date),boundaryGap:false,
      axisLabel:{hideOverlap:true,color:"#52617c",formatter:d=>points.length>260?d.slice(5,7)+"/"+d.slice(2,4):dmy(d).slice(0,5)}};
    opt.yAxis={...opt.yAxis,type:"value",scale:true,splitNumber:4,axisLabel:{color:"#52617c",hideOverlap:true}};
    opt.tooltip={trigger:"axis",confine:true,renderMode:"richText",textStyle:{fontFamily:"Tahoma,Arial",fontSize:12},
      formatter:args=>{
        const row=points[args[0]?.dataIndex];
        if(!row||row.gap)return "אין נתון";
        const lines=[dmy(row.date),...items.map(([_,key,label,,dec])=>label+"   "+num(row[key],dec)+"   "+pct(row[key]/start[key]-1))];
        for(const [key,item] of Object.entries(row.used))if(item.day!==row.date)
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
  return {bind,render,home,load,setRates,example};
})();
