"use strict";
// A source observation date is not the time we collected it. Never infer a quote time.
const Freshness=(()=>{
  const zone="Asia/Jerusalem";
  const note="שעת הבדיקה מציינת מתי הנתון נבדק במקור. המחירים כאן יומיים, ללא שעת עסקה.";
  function instant(value){
    if(typeof value!=="string")return null;
    const legacy=/^(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC$/.exec(value);
    if(legacy)value=legacy[1]+"T"+legacy[2]+":00Z";
    const match=/^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if(!match)return null;
    const day=new Date(match[1]+"T00:00:00Z"),time=new Date(value);
    if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==match[1]||!Number.isFinite(time.getTime()))return null;
    return time;
  }
  function format(value){
    const time=instant(value);if(!time)return null;
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{
      timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
    }).formatToParts(time).map(p=>[p.type,p.value]));
    return parts.day+"."+parts.month+"."+parts.year+", "+parts.hour+":"+parts.minute;
  }
  function label(record){
    const time=format(record?.collected_at);
    return time?"נבדק: "+time+" · שעון ישראל":"שעת הבדיקה אינה זמינה";
  }
  function node(record){
    const el=document.createElement("span");el.className="quote-checked";
    el.textContent=label(record);el.title=note;
    const time=instant(record?.collected_at);
    if(time)el.dataset.checkedAt=time.toISOString();
    return el;
  }
  return {instant,format,label,node,note,zone};
})();
if(typeof module!=="undefined")module.exports=Freshness;
