/* Optional inputs. Only the public, same-origin JSON is read over the network. */
"use strict";
const LaborForm=(()=>{
  let pkg=null, saved=[];
  const el=name=>document.getElementById("lb-"+name);
  const active=()=>!!sp?.labor?.on;
  const period=p=>p.length===4?p:p.includes("-Q")?"רבעון "+p.slice(-1)+" · "+p.slice(0,4):Months.label(p);
  const label=id=>Labor.areas[id]||Labor.countries[id];
  const idOf=l=>l.country==="cn"?l.area:l.country;
  const choose=(select,values,display,current)=>{
    const choices=document.createDocumentFragment();
    for(const key of values) choices.append(new Option(display(key),key));
    select.replaceChildren(choices); select.value=current;
  };
  async function load(){
    try{
      const response=await fetch("data/labor.json",{cache:"no-store",redirect:"error",mode:"same-origin"});
      if(!response.ok) throw Error();
      const data=await response.json();
      return data.version===1 && data.series?data:null;
    }catch{return null;}
  }
  function setData(value){pkg=value;}
  function defaults(){return {on:true, country:"cn",area:"cn",weight:"",claim:"",productivity:"",confirm:false};}
  function resetFields(l,clearDates=true) {
    l.confirm=false;l.claim="";l.productivity="";
    if(clearDates){l.from="";l.to="";}
  }
  const isolate=()=>active()&&sp.labor.only===true;
  const currencyRows=()=>isolate()?[]:sp.rows.filter(r=>+r.w>0 && ["cny_usd","twd_usd"].includes(r.id));
  function configure(){
    const on=active(),l=sp.labor;
    el("panel").hidden=!on; el("store").hidden=!on;
    $("#sp-rest").hidden=isolate();
    $("#sp-regular").hidden=on;$("#sp-hint").hidden=on;
    el("toggle").setAttribute("aria-expanded",String(on));
    el("toggle").textContent=on?"− הסר כוח אדם":"+ הוסף כוח אדם";
    if(!on)return;
    const id=idOf(l),s=Labor.series(pkg,id);
    const list=s?.rows.map(r=>r.period).reverse()||[];
    if(list.length && !l.to && !l.from) {
      l.to=list[0];
      const match=String(+l.to.slice(0,4)-1)+l.to.slice(4);
      l.from=list.includes(match)?match:list[1];
    }
    el("country").value=l.country;
    el("region").hidden=l.country!=="cn";
    el("area").value=l.area;
    for(const key of ["from","to"]) choose(el(key),list,period,l[key]||"");
    el("weight").value=l.weight;el("claim").value=l.claim;el("prod").value=l.productivity;
    el("only").checked=isolate();
    el("confirm").checked=l.confirm;
    const unit=id==="tw",hour=s?.kind==="hourly",aggregate=id==="eu";
    el("productivity").hidden=unit;
    el("extra").hidden=aggregate;el("weight").disabled=aggregate;
    el("claim-label").textContent=unit?"שינוי בעלות ליחידה לפי הספק (%)":hour?"שינוי בעלות לשעה לפי הספק (%)":"שינוי בשכר לפי הספק (%)";
    el("prod-label").textContent=hour?"שינוי בתפוקה לשעה (%)":id==="il"?"שינוי בתפוקה למשרה (%)":"שינוי בתפוקה לעובד (%)";
    el("explain").textContent=unit?"המדד כבר משקלל תפוקה. יש להזין שינוי בעלות העבודה ליחידה במטבע מקומי.":"הזן שינוי בין התקופות במטבע המקומי. אם השדה של התפוקה ריק, החישוב מניח תפוקה קבועה. טענת הספק מוצגת בנפרד מהאומדן.";
    el("extra").open=el("extra").open||l.claim!==""||l.productivity!=="";
    el("trend").hidden=!s;
    if(el("trend").open&&s)historyTable();
  }
  function info(id){
    if(id==="il") return ["שכר חודשי למשרת שכיר","למ״ס · תעשייה · לוח 1.6","שכר ברוטו למשרת שכיר ישראלי בתעשייה במחירים שוטפים. עלויות מעסיק נוספות אינן נמדדות כאן.","₪",0];
    if(id==="tw") return ["עלות עבודה ליחידה","NDC · תעשייה · 2021=100","מדד חודשי שכולל את השפעת הפריון. בונוסים עלולים להשפיע על חודש בודד.","נק׳",2];
    if(Object.hasOwn(Labor.areas,id)) return ["שכר שנתי ממוצע",id==="zj"?"לשכת הסטטיסטיקה של ג׳ג׳יאנג · עותקי פרסום":"NBS · סין",Labor.areasHint[id]+(["cn","zj"].includes(id)?"":" מדד אזורי לכל הענפים הפרטיים העירוניים, ברמת ודאות נמוכה למפעל מסוים."),"יואן",0];
    return ["עלות מעסיק לשעה","Eurostat · תעשייה · 2020=100","מדד רבעוני כולל עלויות נלוות. מותאם לימי עבודה, ללא ניכוי עונתיות.","נק׳",2];
  }
  function historyTable(){
    if(!active()||!el("trend").open)return;
    const id=idOf(sp.labor),s=Labor.series(pkg,id);if(!s)return;
    const rows=s.rows,places=info(id)[4];
    const graph=chart(el("chart"));
    graph.setOption({animation:false,grid:{top:16,bottom:28,left:60,right:30},textStyle:{fontFamily:"Tahoma,Arial"},
      tooltip:{trigger:"axis",confine:true,valueFormatter:v=>fmt(v,places)},
      xAxis:{type:"category",data:rows.map(r=>period(r.period)),axisLabel:{hideOverlap:true}},
      yAxis:{type:"value",scale:true,splitNumber:3,axisLabel:{formatter:v=>fmt(v,0)}},
      series:[{type:"line",data:rows.map(r=>r.value),showSymbol:rows.length<12,itemStyle:{color:"#2055b5"},areaStyle:{color:"#edf5ff"}}]},true);
    graph.resize();
    const table=document.createElement("table");
    const header=table.createTHead().insertRow();
    for (const title of ["תקופה","ערך","מקור"]) {
      const th=document.createElement("th");th.textContent=title;header.append(th);
    }
    const body=table.createTBody();
    for(const r of [...rows].reverse()){
      const tr=body.insertRow();
      tr.insertCell().textContent=period(r.period);
      tr.insertCell().textContent=fmt(r.value,places)+(r.status?" ("+r.status+")":"");
      try{tr.insertCell().textContent=new URL(r.source).hostname;}catch{tr.insertCell().textContent="—";}
    }
    el("history").replaceChildren(table);
  }
  function read(){
    const l=sp.labor,id=idOf(l),s=Labor.series(pkg,id),[metric,source,note,unit,dec]=info(id);
    const typed=id==="tw";
    const rows=currencyRows(),check=rows.length>0;
    const currencies=Array.from(new Set(rows.map(r=>r.id==="cny_usd"?"יואן":"דולר טייוואני"))).join(" ו");
    el("overlap").hidden=!check;
    el("overlap-label").textContent="וידאתי שלמוצר יש הוצאות נוספות במטבע שנבחר ("+currencies+") ומשקלן אינו כולל את העבודה.";
    el("metric").textContent=metric;el("local").textContent="—";el("figures").textContent="";
    el("fx").textContent="";el("note").textContent=note;el("source").textContent=source;
    if(!s) return {error:"המדד לא זמין או שבדיקת המקור נכשלה. אין מסקנה."};
    const first=s.rows.find(r=>r.period===l.from),last=s.rows.find(r=>r.period===l.to);
    el("source").textContent=source+" · נתון אחרון "+period(s.rows.at(-1).period);
    if(!first||!last||l.from>=l.to)return {error:"בחר תקופות זמינות מהתקופה המוקדמת למאוחרת."};
    const ratio=last.value/first.value, country=l.country;
    el("local").textContent=pct(ratio-1);
    el("figures").textContent=fmt(first.value,dec)+" "+unit+" בתחילת ההשוואה לעומת "+fmt(last.value,dec)+" "+unit+" בסופה";
    const flags=[first.status,last.status].filter(Boolean).join("");
    if(flags.includes("p"))el("note").textContent+=" אחד הנתונים זמני.";
    const broken=s.rows.some(r=>r.period>l.from && r.period<=l.to && r.status?.includes("b"));
    if(broken){
      el("local").textContent="—";
      el("note").textContent+=" שיטת המדידה השתנתה בטווח הנבחר.";
    }
    if(flags.includes("e"))el("note").textContent+=" כולל אומדן של המקור.";
    if(l.from.slice(4)!==l.to.slice(4))el("note").textContent+=" מומלץ לבדוק גם את התקופה המקבילה בגלל עונתיות.";
    if(id==="eu")return {error:"האיחוד כולל מדינות עם מטבעות שונים. לחישוב בדולר בחר את מדינת המפעל."};
    const a=Labor.rate(country,l.from,pkg.fx_status==="ok"?pkg.fx:null,monthly);
    const b=Labor.rate(country,l.to,pkg.fx_status==="ok"?pkg.fx:null,monthly);
    if(!a||!b)return {error:"חסרים שערי מטבע לחישוב באותה תקופה. אין מסקנה."};
    const fx=b.mean/a.mean,fxName=Labor.currency(country);
    el("fx").innerHTML=`שינוי בשער <bdi>${fxName}/USD</bdi> · <bdi>${pct(fx-1)}</bdi> · ${["cn","tw"].includes(country)?"FRED":"ECB"}`;
    if(broken)return {error:"המקור מסמן שינוי בשיטת המדידה. בחר תקופות אחרות."};
    const weight=Number(l.weight)/100;
    if(!Number.isFinite(weight)||weight<=0||weight>1)return {error:"הזן את משקל העבודה בעלות המוצר באחוזים."};
    if(check&&!l.confirm)return {error:"יש לוודא שרכיב המטבע הנפרד אינו כולל את שכר העובדים."};
    const productivity=typed?0:Number(l.productivity)/100, claim=l.claim===""?null:Number(l.claim)/100;
    if(!Number.isFinite(productivity)||productivity<=-1||(claim!==null&&(!Number.isFinite(claim)||claim<=-1))||el("claim").validity.badInput||(!typed&&el("prod").validity.badInput))return {error:"הזן אחוז שינוי תקין, גדול ממינוס 100%."};
    return {input:{weight,fx,ratio,unit:typed,productivity,claim},id,source,metric,
      quality:s.kind==="all_private"||flags||id==="zj"||l.from.slice(4)!==l.to.slice(4)?"נמוכה":"בינונית",
      range:period(l.from)+" עד "+period(l.to), basis:label(id),fxName};
  }
  function result(ctx,other,demand){
    const x=Labor.estimate({...ctx.input,demand,others:other});
    if(!x)return null;
    const term=ctx.id==="tw"?"עלות העבודה ליחידה":ctx.metric;
    const num=v=>`<bdi>${pct(v)}</bdi>`;
    const lines=[`<b>כוח אדם · ${ctx.basis}</b>`,
      `<p>עלות העבודה ליחידה בדולר השתנתה ב־${num(x.usd)}. השפעתה על העלות הכוללת היא <bdi>${(x.contribution*100).toFixed(2)}</bdi> נקודות אחוז.</p>`];
    if(x.claimGap!==null) {
      const diff=Math.abs(x.claimGap*100);
      const cmp=diff<0.005?"תואם למדד":`${x.claimGap>0?"גבוה":"נמוך"} מהמדד ב־${fmt(diff,2)} נקודות אחוז`;
      lines.push(`<p id="lb-gap">השינוי ב${term} לפי הספק ${num(ctx.input.claim)} · ${cmp}. לפי טענתו השינוי בעלות הכוללת היה ${num(x.scenario)}.</p>`);
    }
    if(isolate())lines.push("<p>בבדיקה זו רק עלות העבודה משתנה. יתר העלויות הוחזקו קבועות.</p>");
    if(x.threshold!==null) {
      const explanation=x.threshold<=0?"לפי החישוב, אין צורך בעלייה במדד העבודה המקומי כדי להסביר את הדרישה.":
        `כדי להסביר את דרישת הספק, נדרשת עלייה של <bdi>${pctT(x.threshold)}</bdi> במדד המקומי (${term}), בהנחה שכל היתר נשאר כפי שחושב.`;
      lines.push(`<p id="lb-reverse">${explanation}</p>`);
    }
    const productivity=ctx.input.unit?"הפריון כבר כלול במדד.":sp.labor.productivity===""?"החישוב מניח תפוקה קבועה.":"השינוי בתפוקה שהוזן "+num(ctx.input.productivity)+".";
    lines.push(`<span class="small">${ctx.source} · ${ctx.range} · ${productivity}</span>`);
    return {x,html:'<div class="lb-output">'+lines.join("")+'</div>'};
  }
  function menu(){
    saved=store.get("laborProfiles",[]);
    if(!Array.isArray(saved))saved=[];
    const box=el("saved");
    box.replaceChildren(new Option("בדיקות שמורות",""));
    saved.forEach((row,i)=>box.append(new Option(row.name,String(i))));
    box.hidden=saved.length===0;
    el("remove").hidden=!saved.some(row=>row.name===el("name").value.trim());
  }
  function save(list,message){
    store.set("laborProfiles",list);menu();
    el("msg").textContent=JSON.stringify(saved)===JSON.stringify(list)?message:"השמירה לא הצליחה. בדוק את הגדרות האחסון בדפדפן.";
  }
  function bind(){
    choose(el("country"),Object.keys(Labor.countries),k=>Labor.countries[k],"cn");
    choose(el("area"),Object.keys(Labor.areas),label,"cn");
    menu();
    el("toggle").onclick=()=>{
      if(!sp.labor)sp.labor=defaults();
      else {sp.labor.on=!sp.labor.on;sp.labor.confirm=false;}
      renderSupplier();
    };
    for(const key of ["country","area","from","to"])el(key).onchange=e=>{
      const l=sp.labor;
      if(l[key]===e.target.value)return;
      l[key]=e.target.value;
      if(key==="country")l.area="cn";
      resetFields(l,key==="country"||key==="area");renderSupplier();
    };
    el("trend").ontoggle=historyTable;
    for(const key of ["weight","claim","prod"])el(key).oninput=e=>{
      sp.labor[key==="prod"?"productivity":key]=e.target.value;calcSupplier();
    };
    el("only").onchange=e=>{sp.labor.only=e.target.checked;sp.labor.confirm=false;renderSupplier();};
    el("confirm").onchange=e=>{sp.labor.confirm=e.target.checked;calcSupplier();};
    el("saved").onchange=e=>{
      if(e.target.value==="")return;
      const item=saved[Number(e.target.value)];
      if(!item)return;
      sp=JSON.parse(JSON.stringify(item.model));
      if(sp.labor)sp.labor.confirm=false;
      el("name").value=item.name;el("msg").textContent="הבדיקה נטענה. החישוב משתמש בנתונים העדכניים לתקופות שנשמרו.";
      menu();renderSupplier();
    };
    el("name").oninput=menu;
    el("save").onclick=()=>{
      const name=el("name").value.trim();
      if(!name){el("msg").textContent="הזן שם לספק או למוצר.";return;}
      if(saved.some(s=>s.name===name)&&!window.confirm("להחליף את הבדיקה השמורה בשם הזה?"))return;
      save([...saved.filter(s=>s.name!==name),{name,model:sp}],"נשמר בדפדפן הזה.");
    };
    el("remove").onclick=()=>{
      const name=el("name").value.trim();
      if(!name||!window.confirm("למחוק את הבדיקה השמורה?"))return;
      save(saved.filter(s=>s.name!==name),"הבדיקה הוסרה מהרשימה.");
    };
  }
  function clear(){el("name").value="";el("msg").textContent="";menu();}
  return {load,setData,active,isolate,bind,configure,read,result,clear};
})();
