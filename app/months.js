// Calendar-month buckets are computed from dated, unrounded observations in memory.
"use strict";
const Months = (() => {
  const key = day => day.slice(0,7);
  const shift = (ym, n) => {
    const [y, m] = ym.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0,7);
  };
  const monthNames = "ינואר פברואר מרץ אפריל מאי יוני יולי אוגוסט ספטמבר אוקטובר נובמבר דצמבר".split(" ");
  const label = ym => monthNames[Number(ym.slice(5,7))-1] + " " + ym.slice(0,4);
  const list = (a, b) => {
    const keys=[];
    for (let k=a; k<=b; k=shift(k,1)) keys.push(k);
    return keys;
  };
  function build(data, asOf) {
    const today=asOf.slice(0,10);
    const current = key(today), end = shift(current,-1);
    const lastMonth = id => key(data[id]?.d.findLast(day=>day<=today) || "");
    const cache = new Map();
    const days = Object.fromEntries(Object.entries(data).map(([id, s])=>[id,new Set(s.d.filter(d=>d<=today))]));
    const lme = ["lme_cu_3m","lme_cu_cash","lme_zn_3m","lme_zn_cash"];
    const fx = ["cny_usd","twd_usd"];
    const cny = new Map(data.cny_usd?.d.map((day,i)=>[day,data.cny_usd.v[i]]));
    function buckets(id, convert=false) {
      const tag = id + (convert ? ":USD" : "");
      if (cache.has(tag)) return cache.get(tag);
      const series=data[id], result=new Map();
      if (!series) return result;
      const metal=lme.includes(id) || id==="lme_cu_close" || id==="brass_idx";
      const peers=metal ? lme : fx.includes(id) ? fx : [];
      for (let i=0; i<series.d.length; i++) {
        const date=series.d[i], ym=key(date);
        if (date>asOf.slice(0,10)) continue;
        if (!result.has(ym)) result.set(ym,{ym,first:date,start:i,count:0,sum:0,sources:new Set(),reason:""});
        const row=result.get(ym);
        row.last=date; row.stop=i;
        if(id==="lme_cu_close" && !days.lme_cu_3m?.has(date)) row.reason="אין תאריך ייחוס תואם לבדיקת הסגירה";
        row.sources.add(series.src[i]);
        const factor=convert ? cny.get(date) : 1;
        if (!Number.isFinite(factor)) row.reason="חסר שער יואן ביום מסחר בחודש הזה";
        else { row.sum+=series.v[i]*factor; row.count++; }
      }
      // Compare calendar coverage only. A peer's value never enters the average.
      for(const peer of peers) {
        if(!days[peer]) continue;
        for (const date of days[peer]) {
          const row=result.get(key(date));
          if(row && !days[id].has(date)) row.reason="חסרים ימי מסחר בסדרה";
        }
      }
      for(const row of result.values()) {
        if(id==="lme_cu_close" && !days.lme_cu_3m) row.reason="אין לוח תאריכי ייחוס לבדיקת הסגירות";
        if(id==="jtgroup" && row.ym==="2020-04") row.reason="חודש ההנפקה חלקי";
        if(row.ym===current) row.reason="חודש חלקי";
        else if(row.ym>=lastMonth(id)) row.reason="טרם התקבל נתון מהחודש הבא";
        else if(row.count<2) row.reason="אין מספיק תצפיות";
        if((fx.includes(id) && [...row.sources].some(s=>s.includes("Yahoo"))) ||
           (convert && (!data.cny_usd || lastMonth("cny_usd")<=row.ym ||
             data.cny_usd.d.some((day,i)=>key(day)===row.ym && data.cny_usd.src[i].includes("Yahoo")))))
          row.reason="נתוני המטבע החודשיים עדיין חלקיים";
        row.mean=row.count ? row.sum/row.count : null;
        row.ok=!row.reason && Number.isFinite(row.mean) && row.mean>0;
      }
      cache.set(tag,result);
      return result;
    }
    return {current,end,buckets};
  }
  return {build,key,shift,label,list};
})();
if (typeof module!=="undefined") module.exports=Months;
