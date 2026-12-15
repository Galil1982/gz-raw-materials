"use strict";
// Simple search uses one latest MCU series. Its other price definition stays in the data.
// Only commodities enter a cost model.
const Instruments=(()=>{
  const descriptions={
    lme_cu_close:{name:"נחושת · Copper (MCU)",english:"LME Copper 3 Month",kind:"מחיר אחרון",symbol:"MCU",aliases:"MCU MCU3 COPPER COOPER LME",material:true},
    lme_cu_3m:{name:"נחושת LME לשלושה חודשים",english:"LME Copper 3 Month",kind:"מחיר ייחוס בצהריים",symbol:"LME 3M",aliases:"MCU MCU3 Copper",material:true},
    lme_cu_cash:{name:"נחושת LME במזומן",english:"LME Copper Cash",kind:"מחיר מזומן",symbol:"LME Cash",aliases:"Copper Cu",material:true},
    lme_zn_3m:{name:"אבץ LME לשלושה חודשים",english:"LME Zinc 3 Month",kind:"מחיר ייחוס",symbol:"LME 3M",aliases:"Zinc Zn",material:true},
    lme_zn_cash:{name:"אבץ LME במזומן",english:"LME Zinc Cash",kind:"מחיר מזומן",symbol:"LME Cash",aliases:"Zinc Zn",material:true},
    comex_hg:{name:"נחושת COMEX",english:"COMEX Copper Futures",kind:"חוזה רציף · מחיר לליברה",symbol:"HG=F",aliases:"HG Copper",material:true},
    comex_hg_t:{name:"נחושת COMEX",english:"COMEX Copper Futures",kind:"מחיר מומר לטון",symbol:"HG=F",aliases:"HG Copper",material:true},
    dce_pp:{name:"פוליפרופילן DCE",english:"DCE Polypropylene",kind:"חוזה ראשי רציף",symbol:"PP0",aliases:"PP DCCPc1 polypropylene פלסטיק",material:true},
    brass_idx:{name:"פליז · מדד מחושב",english:"Brass 60/40",kind:"60% נחושת ו־40% אבץ",symbol:"60/40",aliases:"Brass brass_idx פליז",material:true},
    jtgroup:{name:"מניית Ningbo Jintian",english:"Ningbo Jintian Copper",kind:"מניה · מדד משלים",symbol:"601609.SS",aliases:"JTGROUP Jintian 601609 נינגבו גינטיאן ג׳ינטיאן",material:false},
    cny_usd:{name:"יואן סיני מול דולר",english:"Chinese Yuan / US Dollar",kind:"שער מטבע",symbol:"CNY/USD",aliases:"CNY RMB יואן דולר",material:false},
    twd_usd:{name:"דולר טייוואני מול דולר",english:"Taiwan Dollar / US Dollar",kind:"שער מטבע",symbol:"TWD/USD",aliases:"TWD NTD טאיוואן טייוואן",material:false}
  };
  const canonicalId=id=>id==="lme_cu_3m"?"lme_cu_close":id;
  const clean=s=>String(s||"").toLocaleLowerCase().replace(/[\u0591-\u05c7]/g,"").replace(/[^a-z0-9\u05d0-\u05ea]+/g," ").trim();
  function describe(id){
    const p=descriptions[id],s=BYID[id];
    if(!p||!s)return null;
    const d=DATA[id],meta=META?.series?.[id],count=Array.isArray(d?.d)?d.d.length:0;
    const date=count?d.d[count-1]:null,price=count?d.v?.[count-1]:null;
    const stamp=typeof date==="string"&&/^\d{4}-\d\d-\d\d$/.test(date)?Date.parse(date+"T00:00:00Z"):NaN;
    // Use an actual loaded quote. A failed refresh does not invalidate retained data,
    // and an absent quote never falls back to another price definition or source.
    const available=count>0&&Array.isArray(d?.v)&&d.v.length===count&&
      Number.isFinite(price)&&price>0&&Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date&&
      !!(s.source||(typeof d.src?.[count-1]==="string"&&d.src[count-1].trim()));
    return {...p,id,available,unit:s.unit,first:available?d.d[0]:meta?.first,
      date:available?date:null,price:available?price:null,
      priceText:available?fmt(price,s.dec)+" "+s.unit:"המחיר אינו פתוח בדפדפן הזה",
      source:available?sourceAt(s,d,count-1):(s.source||""),
      collected_at:d?.collected_at??meta?.collected_at,
      lock:!available&&meta?.private?"נדרשת פתיחת הקישור האישי בדפדפן הזה":"הנתון אינו זמין כעת",
      note:id==="brass_idx"?"הערכה, ללא פרמיה ועיבוד":id==="comex_hg_t"?"מחיר לליברה כפול 2,204.62":
        id==="dce_pp"?"חוזה PP0 הראשי הרציף. סימול DCCPc1 מסייע בחיפוש, אך עשוי להתייחס לחוזה אחר ובמחיר שונה.":
        id==="jtgroup"?"מחיר מניה. אינו מייצג את מחיר הנחושת או את עלות המוצר.":""};
  }
  function matches(id,query){
    const p=descriptions[id],s=BYID[id];
    const hay=clean([p.name,p.english,p.kind,p.symbol,p.aliases,s.unit].join(" "));
    return clean(query).split(" ").every(word=>hay.includes(word));
  }
  function node(tag,text,cls){
    const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;
  }
  function mount(container,{selected="",onChoose=()=>{},supplierOnly=false}={}){
    if(typeof container==="string")container=document.querySelector(container);
    selected=canonicalId(selected);
    const old=container._instrumentPicker;
    if(old){old.callback=onChoose;old.setSelected(selected);return old;}
    container.classList.add("instrument-picker");
    const uid=(container.id||"instrument")+"-search";
    const label=node("label",supplierOnly?"חומר הגלם והמחיר לבדיקה":"חפש חומר גלם, מטבע או מניה");label.htmlFor=uid;
    const input=node("input");input.type="search";input.id=uid;input.autocomplete="off";
    input.placeholder=supplierOnly?"שם או סימול, למשל נחושת או PP0":"שם או סימול, למשל נחושת, CNY או 601609";
    const selectedCard=node("div",undefined,"instrument-selected");
    const hint=node("p",supplierOnly?"בחר חומר גלם זמין מתוך החיפוש.":"בחר מדד זמין מתוך החיפוש.","instrument-status instrument-selection-hint");
    hint.id=uid+"-hint";hint.hidden=true;
    const results=node("div",undefined,"instrument-results");results.id=uid+"-results";results.hidden=true;
    input.setAttribute("aria-controls",results.id);input.setAttribute("aria-expanded","false");
    const status=node("p","","instrument-status");status.id=uid+"-status";status.setAttribute("role","status");status.hidden=true;
    const state={callback:onChoose,selected,open:false};
    const usable=p=>!!p?.available&&(!supplierOnly||p.material);
    const close=()=>{state.open=false;results.hidden=true;status.hidden=true;input.setAttribute("aria-expanded","false");};
    const choose=id=>{id=canonicalId(id);if(!usable(describe(id)))return;state.selected=id;input.value="";close();selection();state.callback(id);};
    function selection(){
      selectedCard.replaceChildren();
      const p=describe(state.selected);
      if(!usable(p)){
        selectedCard.hidden=true;hint.hidden=false;input.setAttribute("aria-describedby",hint.id);return;
      }
      selectedCard.hidden=false;hint.hidden=true;input.removeAttribute("aria-describedby");
      const title=node("b",p.name+" · "+p.kind),english=node("span",p.english+" · "+p.symbol,"instrument-english");
      const price=node("strong",p.priceText,"instrument-price");
      price.dir="auto";
      const source=node("small","נתון מ־"+dmy(p.date)+" · "+p.source);
      const change=node("button","החלפת מדד","instrument-change");change.type="button";
      change.onclick=()=>{open();input.focus();};
      selectedCard.append(title,english,price,source);
      selectedCard.append(Freshness.node(p));
      selectedCard.append(change);
      if(p.note)selectedCard.append(node("small",p.note,"instrument-note"));
    }
    function renderResults(){
      const items=CATALOG.filter(s=>s.id!=="lme_cu_3m").map(s=>describe(s.id))
        .filter(p=>usable(p)&&matches(p.id,input.value));
      results.replaceChildren();
      for(const p of items){
        const id=p.id;
        const row=node("button",undefined,"instrument-row");row.type="button";row.dataset.instrument=id;
        row.setAttribute("aria-pressed",String(id===state.selected));
        const main=node("span",undefined,"instrument-main");
        main.append(node("b",p.name),node("span",p.english+" · "+p.symbol,"instrument-english"),node("small",p.kind));
        const value=node("span",undefined,"instrument-value");
        value.append(node("strong",p.priceText),node("small",dmy(p.date)+" · "+p.source));
        value.append(Freshness.node(p));
        row.append(main,value);
        row.onclick=()=>choose(id);results.append(row);
      }
      status.hidden=false;
      status.textContent=!items.length?(supplierOnly?
        "לא נמצא חומר גלם זמין לחיפוש הזה. נסה שם או סימול אחר.":
        "לא נמצא מדד זמין לחיפוש הזה. נסה שם או סימול אחר."):
        items.length===1?"נמצא מדד אחד.":items.length+" מדדים נמצאו.";
    }
    function open(){state.open=true;results.hidden=false;input.setAttribute("aria-expanded","true");renderResults();}
    input.onfocus=open;input.oninput=open;
    input.onkeydown=e=>{
      if(e.key==="Escape"){close();input.blur();}
      if(e.key==="ArrowDown"){e.preventDefault();open();results.querySelector("button:not(:disabled)")?.focus();}
      if(e.key==="Enter"){e.preventDefault();const rows=results.querySelectorAll("button:not(:disabled)");if(rows.length===1)choose(rows[0].dataset.instrument);}
    };
    container.addEventListener("focusout",()=>{setTimeout(()=>{if(!container.contains(document.activeElement))close();},0);});
    document.addEventListener("click",e=>{if(!container.contains(e.target))close();});
    container.replaceChildren(label,input,hint,status,results,selectedCard);selection();
    state.setSelected=id=>{state.selected=canonicalId(id);selection();if(state.open)renderResults();};
    container._instrumentPicker=state;return state;
  }
  return {mount,describe,canonicalId,isMaterial:id=>!!descriptions[id]?.material};
})();
