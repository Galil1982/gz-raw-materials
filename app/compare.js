// Copper (MCU) always uses its closing series for the entire comparison.
"use strict";
const SimpleCompare=(()=>{
  // Retain the saved selection key. Its displayed data always comes from CLOSE.
  const CU="lme_cu_3m",CLOSE="lme_cu_close",TON="comex_hg_t";
  const canonical=id=>id===CLOSE?CU:id==="comex_hg"?TON:id;
  const titles={
    lme_cu_3m:"נחושת · Copper (MCU)",lme_cu_cash:"נחושת LME במזומן",
    lme_zn_3m:"אבץ LME ל־3 חודשים",lme_zn_cash:"אבץ LME במזומן",
    comex_hg_t:"נחושת COMEX לטון",brass_idx:"פליז 60/40 · הערכה",
    dce_pp:"פוליפרופילן DCE",jtgroup:"מניית Jintian",
    cny_usd:"יואן מול דולר",twd_usd:"דולר טייוואני מול דולר"
  };
  let combinedUnit="ton",combinedUnitLoaded=false;
  function normalize(ids,data=DATA){
    return [...new Set((Array.isArray(ids)?ids:[]).map(canonical))].filter(id=>
      Object.hasOwn(titles,id)&&(id===CU?data[CLOSE]?.d?.length:data[id]));
  }
  function last(s,day){
    let a=0,b=s.d.length;
    while(a<b){
      const i=(a+b)>>1;
      if(s.d[i]<=day)a=i+1;else b=i;
    }
    return a-1;
  }
  const validDay=d=>/^20\d\d-\d\d-\d\d$/.test(d)&&d>="2019-01-01"&&
    Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const timely=(day,obs)=>obs<=day&&Date.parse(day)-Date.parse(obs)<=7*86400000;
  // At the 2019 archive boundary there is no earlier quote to carry.
  function span(s,from,to){
    if(!s?.d?.length||from>=to)return null;
    let a=last(s,from);
    if(a<0&&from<="2019-01-07"&&s.d[0]<="2019-01-07"){a=0;from=s.d[0];}
    const b=last(s,to);
    if(a<0||a>=b||!timely(from,s.d[a])||!timely(to,s.d[b]))return null;
    return {a,b,first:from,latest:s.d[b]};
  }
  function preferred(from,to,data=DATA){
    return span(data[CLOSE],from,to)?CLOSE:null;
  }
  function preferredMonth(keys,monthlyData=monthly){
    const buckets=monthlyData.buckets(CLOSE),rows=keys.map(key=>buckets?.get(key));
    return rows.length&&rows.every(r=>r?.ok)?CLOSE:null;
  }
  function daily(ids,from,to,data=DATA){
    const rows=[],excluded=[],days=new Set([to]);
    let start=from;
    for(const key of ids){
      const id=key===CU?preferred(from,to,data):key,s=data[id];
      const covered=span(s,from,to);
      if(!covered){
        excluded.push({key,id:id||(key===CU?CLOSE:key),reason:"אין שתי תצפיות מתאימות לאורך התקופה."});
        continue;
      }
      if(covered.first>start)start=covered.first;
      for(let i=covered.a;i<=covered.b;i++)if(s.d[i]>=from)days.add(s.d[i]);
      rows.push({key,id});
    }
    days.add(start);
    const keys=[...days].filter(day=>day>=start).sort();
    const ranked=[];
    for(const row of rows){
      const s=data[row.id];
      let carry=0,missing=0;
      const points=keys.map(day=>{
        const i=last(s,day);
        if(i<0||!timely(day,s.d[i])){missing++;return null;}
        if(day!==s.d[i])carry++;
        return {i,value:s.v[i],date:s.d[i]};
      });
      if(!points[0]||!points.at(-1)||points[0].i===points.at(-1).i)
        excluded.push({...row,reason:"אין שתי תצפיות במועדי ההשוואה."});
      else ranked.push({...row,points,carry,missing});
    }
    return {keys,ranked,excluded};
  }
  function monthlyRows(ids,keys,source=monthly,data=DATA){
    const ranked=[],excluded=[];
    for(const key of ids){
      const id=key===CU?preferredMonth(keys,source):key;
      const use=id||(key===CU?CLOSE:key);
      const buckets=source.buckets(use),rows=keys.map(day=>buckets.get(day));
      const gap=rows.findIndex(r=>!r?.ok);
      if(!id||gap!==-1){
        excluded.push({id:use,key,reason:"אין ממוצע מלא לחודש "+Months.label(keys[Math.max(0,gap)])+"."});
      }else{
        ranked.push({id,key,points:rows.map(r=>({i:r.stop,value:r.mean,date:r.last}))});
      }
    }
    return {keys,ranked,excluded};
  }
  function rank(rows){
    for(const row of rows){
      const base=row.points[0].value;
      row.change=row.points.at(-1).value/base-1;
      row.values=row.points.map(p=>p?100*(p.value/base):null);
    }
    rows.sort((x,y)=>y.change-x.change);
    return rows;
  }
  function add(parent,tag,txt,cls=""){
    const e=document.createElement(tag);e.textContent=txt;e.className=cls;parent.append(e);return e;
  }
  function controls(){
    cmpSel=normalize(cmpSel);
    store.set("cmpSel",cmpSel);
    const holder=$("#cmp-select");
    holder.replaceChildren();
    for(const id of normalize(SERIES.map(s=>s.id))){
      const chip=add(holder,"button","","chip");
      chip.dataset.id=id;
      chip.style.setProperty("--c",BYID[id].color);
      chip.setAttribute("aria-pressed",String(cmpSel.includes(id)));
      add(chip,"i","");
      add(chip,"span",titles[id]);
      if(BYID[id].ccy==="FX")add(chip,"small",BYID[id].sym,"ltr");
    }
    setMode("cmp",cmpMonthly?"monthly":"daily");
    $("#cmp-custom").classList.toggle("hidden",cmpRange!=="CUSTOM");
  }
  function describe(ranked,excluded,keys){
    let text=cmpMonthly?Months.label(keys[0])+" עד "+Months.label(keys.at(-1)):
      dmy(keys[0])+" עד "+dmy(keys.at(-1));
    if(!ranked.length)return "אין די נתונים לתקופה הזאת. נסה תקופה קצרה יותר.";
    const first=ranked[0],end=ranked.at(-1);
    const movement=r=>titles[r.key]+" "+(Math.abs(r.change)<.00005?"כמעט ללא שינוי":
      (r.change>0?"בעלייה של ":"בירידה של ")+pctT(Math.abs(r.change)));
    text+=" · "+movement(first)+(first===end?"":" · "+movement(end))+".";
    if(ranked.some(r=>r.carry))text+=" בימים ללא מסחר מוצג הערך האחרון הידוע. התאריך המקורי מופיע בגרף.";
    if(ranked.some(r=>r.missing))text+=" פערים של יותר משבוע נשארו ריקים.";
    if(excluded.length)text+=" מדדים ללא כיסוי מספיק מוצגים בנפרד בטבלה.";
    return text;
  }
  function table(rows,keys,note){
    const t=$("#cmp-table");t.replaceChildren();
    const head=t.createTHead().insertRow(),body=t.createTBody();
    for(const label of ["#",cmpMonthly?"מדד וממוצעים חודשיים":"מדד ומחירים","שינוי"])add(head,"th",label);
    if(!rows.length){
      const cell=add(body.insertRow(),"td",note,"muted");
      cell.colSpan=3;cell.style.whiteSpace="normal";return;
    }
    rows.forEach(({id,key,reason,points,change},idx)=>{
      const s=BYID[id],d=DATA[id],tr=body.insertRow();
      add(tr,"td",reason?"—":String(idx+1));
      const desc=add(tr,"td","");
      desc.style.whiteSpace="normal";desc.style.overflowWrap="anywhere";
      add(desc,"span","","dot").style.setProperty("--c",BYID[key].color);
      add(desc,"strong",titles[key]);
      if(reason)add(desc,"div",reason,"small");
      else{
        const first=points[0],end=points.at(-1);
        const prices=add(desc,"div","","small");
        const label=(p,k)=>cmpMonthly?Months.label(k):dmy(p.date)+(k!==p.date?" (אחרון ידוע)":"");
        prices.append(label(first,keys[0])+" ");
        add(prices,"bdi",fmt(first.value,Math.max(2,s.dec)),"ltr");
        prices.append(" · "+label(end,keys.at(-1))+" ");
        add(prices,"bdi",fmt(end.value,Math.max(2,s.dec)),"ltr");
        prices.append(" "+s.unit);
      }
      const source=sourceAt(s,d,d.d.length-1);
      if(points){
        const during=[...new Set(points.filter(Boolean).map(p=>sourceAt(s,d,p.i)))];
        if(during.length!==1||during[0]!==source||points.at(-1).date!==d.d.at(-1))
          add(desc,"div",during.join(" / ")+" · בטווח עד "+dmy(points.at(-1).date),"small muted");
      }
      add(desc,"div",source+" · נתון אחרון "+dmy(d.d.at(-1)),"small muted");
      desc.append(Freshness.node(META?.series[id]));
      if(key==="brass_idx")add(desc,"div","הערכה, ללא פרמיה ועיבוד","small muted");
      const value=add(tr,"td","","n");
      if(reason)value.textContent="—";
      else add(value,"span",pct(change),"pill "+(change>0?"green":change<0?"red":"gray"));
    });
  }
  function combined(result){
    const box=$("#cmp-combined");if(!box)return;
    box.replaceChildren();box.hidden=false;
    if(!result?.ok){box.dataset.state="waiting";add(box,"p",result?.message||"בחר חומר גלם ומטבע לחישוב משולב.","combined-note");return;}
    if(!combinedUnitLoaded){combinedUnit=store.get("cmpCostUnit","ton")==="kg"?"kg":"ton";combinedUnitLoaded=true;}
    const view=CombinedPrice.asUnit(result,combinedUnit),money={USD:"דולר",CNY:"יואן",TWD:"דולר טייוואני"};
    const names={lme_cu_close:"הנחושת",lme_cu_cash:"הנחושת",comex_hg_t:"הנחושת",
      lme_zn_cash:"האבץ",lme_zn_3m:"האבץ",brass_idx:"הפליז המחושב",dce_pp:"הפוליפרופילן"};
    const currency=money[result.currency]||result.currency,unit=combinedUnit==="kg"?"לק״ג":"לטון",dec=combinedUnit==="kg"?4:2;
    box.dataset.state=result.change>0?"up":result.change<0?"down":"equal";
    const header=add(box,"div","","combined-heading");
    const change=result.change===0?"לא השתנתה":(result.change>0?"עלתה ב־":"ירדה ב־")+pctT(Math.abs(result.change));
    add(header,"strong","עלות "+names[result.materialId]+" ב"+currency+" "+change);
    const units=add(header,"div","","combined-units");units.setAttribute("role","group");units.setAttribute("aria-label","יחידת מחיר החומר");
    for(const [key,label] of [["ton","לטון"],["kg","לק״ג"]]){
      const button=add(units,"button",label);button.type="button";button.dataset.unit=key;
      button.setAttribute("aria-pressed",String(combinedUnit===key));
      button.onclick=()=>{combinedUnit=key;store.set("cmpCostUnit",key);combined(result);box.querySelector('[data-unit="'+key+'"]').focus({preventScroll:true});};
    }
    add(box,"p",result.change===0?"ללא הפרש במחיר בין תחילת התקופה לסופה.":
      (result.delta>0?"התייקרות של ":"הוזלה של ")+fmt(Math.abs(view.delta),dec)+" "+currency+" "+unit+" בתקופה שנבחרה.","combined-note");
    const values=add(box,"div","","combined-values");
    for(const [label,point,value] of [["בתחילת התקופה",result.start,view.start],["בסוף התקופה",result.end,view.end]]){
      const item=add(values,"div","");
      add(item,"span",label+" · "+(result.monthly?Months.label(point.date):dmy(point.date)));
      const amount=add(item,"strong","");const number=add(amount,"bdi",fmt(value,dec));number.dir="ltr";
      amount.append(" "+currency+" "+unit);
    }
    const details=add(box,"details","","combined-detail");
    add(details,"summary","איך חושב המחיר ומתי נבדקו הנתונים?");
    add(details,"p",result.sameCurrency?"המחיר כבר נקוב ב"+currency+", ולכן אין המרה נוספת.":
      result.converted?"מחיר החומר מומר דרך השערים בדולר לכל יחידת מטבע. האחוזים אינם מחוברים זה לזה.":"מוצג המחיר במטבע המקור.");
    if(result.monthly)add(details,"p",result.converted?"כל מחיר יומי הומר בשער מאותו יום, ואז חושב ממוצע החודש. לא חולקו ממוצעים חודשיים זה בזה.":"מוצג ממוצע המחירים היומיים בכל חודש.");
    else if(result.carried)add(details,"p","במועד ללא תצפית נלקח הנתון האחרון שפורסם עד אותו מועד, עד שבעה ימים אחורה. תאריכי המקור מפורטים כאן.");
    for(const source of result.sources){
      const line=add(details,"p",(BYID[source.id]?.name||source.id)+" · "+dmy(source.first)+" עד "+dmy(source.last)+" · ");
      line.append(source.labels.join(" / "));
      line.append(Freshness.node(source));
    }
    if(result.materialId==="brass_idx")add(details,"p","הפליז הוא אומדן 60% נחושת ו־40% אבץ, ללא פרמיה ועיבוד.");
    add(details,"p","החישוב מתייחס למחיר חומר הגלם במטבע שנבחר. הוא אינו חישוב מחיר המוצר המוגמר.");
  }
  function draw(el,rows,keys){
    if(!rows.length){echarts.getInstanceByDom(el)?.clear();el.hidden=true;return;}
    el.hidden=false;
    const o=baseOpt();
    o.grid={left:8,right:20,top:42,bottom:48,containLabel:true};
    o.legend={top:0,type:"scroll",icon:"roundRect",selectedMode:false};
    o.xAxis={type:"category",data:keys,boundaryGap:false,axisLabel:{hideOverlap:true,
      formatter:k=>cmpMonthly||keys.length>270?k.slice(5,7)+"/"+k.slice(2,4):dmy(k).slice(0,5)}};
    o.yAxis={type:"value",scale:true,splitNumber:4,...axisStyle};
    delete o.dataZoom[1].labelFormatter;
    o.tooltip.confine=true;o.tooltip.renderMode="richText";
    o.tooltip.formatter=args=>{
      const i=args[0]?.dataIndex;
      if(i==null)return "";
      return [cmpMonthly?Months.label(keys[i]):dmy(keys[i]),...rows.map(r=>{
        const p=r.points[i];
        return titles[r.key]+"  "+(p?fmt(r.values[i],2)+
          (!cmpMonthly&&p.date!==keys[i]?" (מ־"+dmy(p.date)+")":""):"—");
      })].join("\n");
    };
    o.series=rows.map(({key,values},i)=>({name:titles[key],type:"line",data:values,
      showSymbol:keys.length<=12,symbol:"circle",symbolSize:5,connectNulls:false,
      itemStyle:{color:BYID[key].color},lineStyle:{width:2.2,color:BYID[key].color},
      markLine:i?undefined:{silent:true,symbol:"none",label:{show:false},lineStyle:{type:"dashed",color:"#AFC0DB"},data:[{yAxis:100}]}
    }));
    const g=chart(el);g.resize();g.setOption(o,true);
  }
  function render(){
    controls();
    const note=$("#cmp-note"),el=$("#cmp-chart");
    note.hidden=false;note.setAttribute("role","status");
    const stop=t=>{note.textContent=t;combined({ok:false,message:t});table([],[],t);draw(el,[],[]);};
    const [from,to]=cmpMonthly?monthBounds("cmp"):cmpRange==="CUSTOM"?
      [cmpCustom.from,cmpCustom.to]:rangeDates(cmpRange,cmpCustom);
    if(!cmpSel.length)return stop("בחר מדדים להשוואה.");
    if(cmpMonthly){
      if(!validYM(from)||!validYM(to)||from>=to)return stop("בחר שני חודשים שונים שהסתיימו, מהמוקדם למאוחר.");
    }else if(!validDay(from)||!validDay(to)||from>=to||to>lastDateAll())
      return stop("בחר תאריכים בסדר עולה עד "+dmy(lastDateAll())+".");
    const aligned=cmpMonthly?monthlyRows(cmpSel,Months.list(from,to)):daily(cmpSel,from,to);
    const {ranked,keys,excluded}=aligned;
    combined(CombinedPrice.calculate({ids:cmpSel,from,to,data:DATA,byId:BYID,metadata:META?.series,
      monthly:cmpMonthly,aligned,months:monthly}));
    rank(ranked);
    note.textContent=describe(ranked,excluded,keys);
    table([...ranked,...excluded],keys,note.textContent);draw(el,ranked,keys);
  }
  return {render,preferred,preferredMonth,normalize,daily,rank};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=SimpleCompare;

