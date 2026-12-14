"use strict";
// Market prices in a selected currency. No product weights or supplier costs are inferred.
const CombinedPrice=(()=>{
  const checks=typeof module!=="undefined"&&module.exports?require("./freshness.js"):Freshness;
  const materials={lme_cu_close:"USD",lme_cu_cash:"USD",lme_zn_3m:"USD",lme_zn_cash:"USD",
    comex_hg_t:"USD",brass_idx:"USD",dce_pp:"CNY"};
  const currencies={cny_usd:"CNY",twd_usd:"TWD"};
  const rateId={CNY:"cny_usd",TWD:"twd_usd"};
  const canonical=id=>id==="lme_cu_3m"?"lme_cu_close":id==="comex_hg"?"comex_hg_t":id;
  const positive=v=>typeof v==="number"&&Number.isFinite(v)&&v>0;
  const validDay=s=>typeof s==="string"&&/^20\d\d-\d\d-\d\d$/.test(s)&&s>="2019-01-01"&&
    Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const validMonth=s=>typeof s==="string"&&/^20\d\d-(?:0[1-9]|1[012])$/.test(s)&&s>="2019-01";
  const fail=(code,message,extra={})=>({ok:false,code,message,...extra});
  const choose="לחישוב משולב בחר חומר גלם אחד ומטבע אחד.";
  function indexAt(series,day){
    let low=0,high=series.d.length;
    while(low<high){const mid=(low+high)>>1;if(series.d[mid]<=day)low=mid+1;else high=mid;}
    return low-1;
  }
  function validSeries(s){
    return !!s&&Array.isArray(s.d)&&Array.isArray(s.v)&&s.d.length>=2&&s.v.length===s.d.length&&
      s.d.every((day,i)=>validDay(day)&&(!i||day>s.d[i-1])&&positive(s.v[i]));
  }
  function calculate({ids,from,to,data={},byId={},metadata={},monthly=false,aligned,months}={}){
    const selected=[...new Set((Array.isArray(ids)?ids:[]).map(canonical))];
    const materialIds=selected.filter(id=>Object.hasOwn(materials,id));
    const fxIds=selected.filter(id=>Object.hasOwn(currencies,id));
    if(materialIds.length!==1||fxIds.length>1||selected.length!==materialIds.length+fxIds.length)
      return fail("selection",choose);
    const materialId=materialIds[0],base=materials[materialId],currency=fxIds.length?currencies[fxIds[0]]:base;
    if((byId[materialId]?.ccy&&byId[materialId].ccy!==base)||
       (metadata[materialId]?.unit&&metadata[materialId].unit!==base+"/t"))
      return fail("unit","יחידת המחיר אינה מתאימה לחישוב לטון.");
    const needed=[materialId];
    if(base!==currency){if(base!=="USD")needed.push(rateId[base]);if(currency!=="USD")needed.push(rateId[currency]);}
    const required=[...new Set(needed)];
    for(const id of required){
      if(!validSeries(data[id]))return fail("missing","חסר מחיר או שער מטבע לחישוב המשולב.");
      if(id!==materialId&&metadata[id]?.unit&&metadata[id].unit!=="USD per "+currencies[id])
        return fail("unit","כיוון שער המטבע אינו מתאים לחישוב.");
    }
    const usage=Object.fromEntries(required.map(id=>[id,{first:null,last:null,labels:new Set()}]));
    function quote(id,i,day,exact){
      const s=data[id],date=s.d[i],value=s.v[i];
      if(i<0||!positive(value)||!validDay(date)||date>day||
         (exact?date!==day:Date.parse(day)-Date.parse(date)>7*86400000))return null;
      return {day:date,index:i,value,source:s.src?.[i]||byId[id]?.source||"מקור לא נמסר"};
    }
    function point(day,observations){
      const usd=code=>code==="USD"?1:observations[rateId[code]].value;
      const value=observations[materialId].value*(base===currency?1:usd(base)/usd(currency));
      if(!positive(value))return null;
      for(const id of required){
        const row=usage[id],obs=observations[id];
        if(!row.first||obs.day<row.first)row.first=obs.day;
        if(!row.last||obs.day>row.last)row.last=obs.day;
        row.labels.add(obs.source);
      }
      return {date:day,value,used:observations};
    }
    const points=[];
    let carried=0;
    if(monthly){
      if(!validMonth(from)||!validMonth(to)||from>=to)return fail("period","בחר שני חודשים שונים שהסתיימו.");
      if(!months?.buckets)return fail("monthly_coverage","חסרה בדיקת שלמות לחודשים שנבחרו.");
      const keys=[];
      for(let ym=from;ym<=to;){
        keys.push(ym);const [y,m]=ym.split("-").map(Number);
        ym=new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);
      }
      const buckets=Object.fromEntries(required.map(id=>[id,months.buckets(id)]));
      for(const ym of keys)for(const id of required)if(!buckets[id]?.get(ym)?.ok)
        return fail("monthly_coverage","אין נתונים חודשיים מלאים לחישוב המשולב בתקופה הזאת.",{issueMonth:ym});
      const maps=Object.fromEntries(required.map(id=>[id,new Map(data[id].d.map((day,i)=>[day,i]))]));
      for(const ym of keys){
        const converted=[];
        for(let i=0;i<data[materialId].d.length;i++){
          const day=data[materialId].d[i];if(day.slice(0,7)!==ym)continue;
          const observations={};
          for(const id of required){
            observations[id]=quote(id,maps[id].get(day)??-1,day,true);
            if(!observations[id])return fail("unmatched_day","אין שער מטבע תואם לכל ימי החומר בחודש שנבחר.",{issueDate:day});
          }
          const row=point(day,observations);
          if(!row)return fail("value","אין מחיר תקין לחישוב המשולב.");
          converted.push(row);
        }
        if(converted.length<2)return fail("monthly_coverage","אין מספיק מחירים לחישוב הממוצע החודשי.",{issueMonth:ym});
        const value=converted.reduce((sum,row)=>sum+row.value,0)/converted.length;
        if(!positive(value))return fail("value","אין מחיר תקין לחישוב המשולב.");
        points.push({date:ym,value,count:converted.length,first:converted[0].date,last:converted.at(-1).date});
      }
    }else{
      if(!validDay(from)||!validDay(to)||from>=to)return fail("period","בחר תאריך התחלה מוקדם מתאריך הסיום.");
      if(!aligned?.keys?.length||aligned.keys.length<2)return fail("coverage","אין שני מחירים מתאימים לתקופה הזאת.");
      const rows=new Map((aligned.ranked||[]).map(row=>[canonical(row.id),row]));
      if(!rows.has(materialId)||fxIds.some(id=>required.includes(id)&&!rows.has(id)))
        return fail("coverage","חסר מחיר או שער מתאים בתחילת התקופה או בסופה.");
      if(aligned.keys.at(-1)!==to||aligned.keys[0]<from||
         (aligned.keys[0]>from&&!(from<="2019-01-07"&&aligned.keys[0]<="2019-01-07")))
        return fail("coverage","אין נתונים מתחילת התקופה שנבחרה.");
      for(let n=0;n<aligned.keys.length;n++){
        const day=aligned.keys[n],observations={};
        if(!validDay(day)||(n&&day<=aligned.keys[n-1]))return fail("period","תאריכי ההשוואה אינם תקינים.");
        for(const id of required){
          const row=rows.get(id),source=row?row.points[n]:null;
          if(row&&!source)return fail("coverage","יש פערי נתונים בתקופה הזאת. בחר תקופה עם כיסוי מלא.");
          const i=row?source.i:indexAt(data[id],day);
          const obs=quote(id,i,day,false);
          if(!obs||(row&&(source.date!==obs.day||source.value!==obs.value)))
            return fail("coverage","חסר מחיר או שער עדכני לאחד ממועדי ההשוואה.");
          observations[id]=obs;
        }
        if(required.some(id=>observations[id].day!==day))carried++;
        const row=point(day,observations);
        if(!row)return fail("value","אין מחיר תקין לחישוב המשולב.");
        points.push(row);
      }
      if(required.some(id=>points[0].used[id].day===points.at(-1).used[id].day))
        return fail("coverage","אין שתי תצפיות שונות בכל רכיבי החישוב.");
    }
    const start=points[0],end=points.at(-1),delta=end.value-start.value;
    const rawChange=end.value/start.value-1,change=Math.abs(rawChange)<1e-12?0:rawChange;
    if(!Number.isFinite(delta)||!Number.isFinite(change))return fail("value","הערכים אינם מאפשרים לחשב שינוי תקין.");
    const sources=required.map(id=>({id,...usage[id],labels:[...usage[id].labels],collected_at:data[id].collected_at}));
    const times=sources.map(source=>checks.instant(source.collected_at));
    const collected_at=times.every(Boolean)?new Date(Math.min(...times.map(t=>t.getTime()))).toISOString():undefined;
    return {ok:true,materialId,base,currency,unit:"ton",converted:base!==currency,
      sameCurrency:!!fxIds.length&&base===currency,monthly,start,end,delta,change,points,sources,collected_at,carried};
  }
  function asUnit(result,unit="ton"){
    if(!result?.ok||!["ton","kg"].includes(unit))return null;
    const factor=unit==="kg"?1000:1;
    return {unit,start:result.start.value/factor,end:result.end.value/factor,delta:result.delta/factor,change:result.change};
  }
  return {calculate,asUnit,canonical};
})();
if(typeof module!=="undefined")module.exports=CombinedPrice;
