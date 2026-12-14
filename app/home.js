"use strict";
// The home preview and the cards share a window. Rankings are independently selectable.
const Home=(()=>{
  let period="3M",dates={},rank="3M";
  const windowDates=()=>rangeDates(period,dates);
  const valid=()=>period!=="CUSTOM"||(QuickMath.validDay(dates.from)&&QuickMath.validDay(dates.to)&&dates.from<dates.to&&dates.to<=lastDateAll());
  function pick(r){
    period=r;store.set("homeRange",r);
    redraw();
  }
  function bind(){
    const ranges=RANGES.map(r=>r[0]);
    period=store.get("homeRange","3M");dates=store.get("homeDates",{});rank=store.get("rankRange","3M");
    if(!ranges.includes(period))period="3M";
    if(!["1M","3M","6M"].includes(rank))rank="3M";
    const end=lastDateAll();
    if(!dates?.from||!dates?.to)dates={from:addPeriod(end,"3M"),to:end};
    for(const k of ["home","preview"]){
      segButtons($("#"+k+"-ranges"),()=>period,pick);
      for(const field of ["from","to"]){
        const t=$("#"+k+"-"+field);
        t.min="2019-01-01";t.max=end;t.value=dates[field];
        t.onchange=()=>{dates[field]=t.value;if(valid())store.set("homeDates",dates);redraw();};
      }
    }
    $("#rank-ranges").innerHTML=RANGES.filter(([r])=>["1M","3M","6M"].includes(r)).map(([r,name])=>
      '<button class="btn ghost" data-r="'+r+'">'+name+'</button>').join("");
    $("#rank-ranges").onclick=e=>{
      const b=e.target.closest("button");if(!b)return;
      rank=b.dataset.r;store.set("rankRange",rank);movers();
    };
  }
  function sync(){
    for(const k of ["home","preview"]){
      const linked=false;
      $("#"+k+"-ranges").hidden=linked;
      $("#"+k+"-custom").hidden=period!=="CUSTOM"||linked;
      $("#"+k+"-ranges").querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(period===b.dataset.r)));
      for(const field of ["from","to"])$("#"+k+"-"+field).value=dates[field];
    }
  }
  function redraw(){
    sync();tiles();Quick.preview();
  }
  function tiles(){
    const [from,to]=windowDates(),ok=valid();
    $("#home-asof").textContent=ok?dmy(from)+" עד "+dmy(to)+" · לחיצה על מדד תפתח את הגרף המלא":"בחר תאריכים תקינים, מהמוקדם למאוחר.";
    for(const k of Object.keys(charts).filter(id=>id.startsWith("hd_"))){charts[k].dispose();delete charts[k];}
    $("#home-tiles").innerHTML=ok?SERIES.filter(s=>s.id!=="lme_cu_3m").map(s=>{
      const d=DATA[s.id],c=change(d,from,to),n=idxLE(d,to);
      const clipped=c&&Date.parse(c.d0)-Date.parse(from)>3*864e5;
      return tileHtml(s,d,!c?"אין השוואה":clipped?"מ־"+dmy(c.d0):"שינוי בתקופה",c?.r,"hd",null,n>=0&&d.d[n]>=from?n:-1);
    }).join(""):"";
    if(ok)for(const s of SERIES){
      const el=document.getElementById("hd_"+s.id);
      if(el&&el.offsetParent)spark(el,DATA[s.id],from,to,s.color);
    }
    if(!$("#prices").hidden&&ok)open(prSel,false,true);
  }
  function open(id,isRank=false,stay=false){
    if(!isRank&&!valid())return;
    prRange=isRank?rank:period;
    store.set("ovRange",prRange);
    if(prRange==="CUSTOM"){
      Object.assign(prCustom,dates);store.set("ovCustom",prCustom);
      for(const k of ["from","to"])$("#pr-"+k).value=dates[k];
    }
    $("#pr-ranges").querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.r===prRange)));
    if(stay){prMonthly=false;renderPrices();return;}
    Quick.track(id);
    if(location.hash==="#prices")Quick.home();
    selectPrice(id);
    if(location.hash==="#prices"&&!$("#prices").hidden)$("#prices").scrollIntoView({block:"start"});
  }
  function movers(){
    const end=lastDateAll(),from=addPeriod(end,rank),cu=SimpleCompare.preferred(from,end);
    for(const b of $("#rank-ranges").querySelectorAll("button"))b.setAttribute("aria-pressed",String(rank===b.dataset.r));
    const rows=SERIES.filter(s=>s.id!=="comex_hg"&&(!copper(s.id)||s.id===cu)&&
      (Date.parse(DATA[s.id].d[0])-Date.parse(from))<=3*864e5).map(s=>({s,c:change(DATA[s.id],from,end)}))
      .filter(x=>x.c&&Date.parse(end)-Date.parse(x.c.d1)<=7*864e5);
    const max=Math.max(.0001,...rows.map(x=>Math.abs(x.c.r)));
    for(const k of ["up","down"]){
      const sign=k==="up"?1:-1;
      const set=rows.filter(x=>sign*x.c.r>0).sort((a,b)=>sign*(b.c.r-a.c.r));
      $("#home-"+k).innerHTML=set.map(({s,c})=>'<button class="drow" data-id="'+s.id+'">'+
        '<span><span class="dot" style="--c:'+s.color+'"></span><b>'+s.name+'</b> <bdi class="muted small">'+s.sym+'</bdi></span>'+
        '<span class="v '+cls(c.r)+'">'+pct(c.r)+'</span><div class="bar"><i style="width:'+(Math.abs(c.r)/max*100)+'%;--bc:var(--'+(sign>0?"green":"red")+')"></i></div>'+
        '<span class="sub">'+dmy(c.d0)+' · '+fmt(c.v0,s.dec)+' עד '+dmy(c.d1)+' · '+fmt(c.v1,s.dec)+' · '+sourceAt(s,DATA[s.id],c.b)+'</span></button>').join("")||
        '<p class="muted">אין מדדים ש'+(sign>0?"עלו":"ירדו")+' בתקופה הזו.</p>';
    }
  }
  function render(){
    const end=lastDateAll();
    $("#home-facts").innerHTML=[[SERIES.filter(s=>s.id!=="lme_cu_3m").length,"מדדים במעקב"],["2019","תחילת המעקב"],["×2","בדיקות ביום"],[dmy(end),"נתון אחרון"]]
      .map(([n,label])=>'<li><b class="ltr">'+n+'</b><span>'+label+'</span></li>').join("");
    if(!$("#q-base").value)$("#q-base").value=addPeriod(end,"1Y");
    Quick.home();$("#monthly-link").hidden=true;tiles();movers();
  }
  return {render,open,bind,sync,valid,windowDates,selection:()=>({range:period,...dates})};
})();

