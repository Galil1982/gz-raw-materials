"use strict";
const Refresh=(()=>{
  const timeout=(promise,ms)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("timeout")),ms);
    promise.then(resolve,reject).finally(()=>clearTimeout(timer));
  });
  async function update(){
    if(!navigator.onLine)throw Error("offline");
    const reg=await navigator.serviceWorker?.getRegistration().catch(()=>null);
    if(reg&&reg.scope===new URL("./",location.href).href){
      await reg.update();
      const next=reg.installing||reg.waiting||reg.active;
      if(!next)throw Error("worker");
      await new Promise((resolve,reject)=>{
        const check=()=>{
          if(next.state==="activated")resolve();
          else if(next.state==="redundant")reject(Error("update"));
          else return;
          next.removeEventListener("statechange",check);
        };
        next.addEventListener("statechange",check);check();
      });
      await new Promise((resolve,reject)=>{
        const channel=new MessageChannel();
        channel.port1.onmessage=e=>{
          channel.port1.close();
          if(e.data==="ready")resolve();else reject(Error("incomplete"));
        };
        next.postMessage("refresh-materials",[channel.port2]);
      });
    }else{
      // Regular browser with workers disabled, e.g. a restricted browsing profile.
      const shell=["./","data/latest.json",...Array.from(document.querySelectorAll("script[src],link[rel=stylesheet]"),
        node=>node.src||node.href)];
      await Promise.all(shell.map(async path=>{
        const target=new URL(path,location.href);
        if(target.origin!==location.origin)throw Error("origin");
        const res=await fetch(target,{cache:"reload",redirect:"error",mode:"same-origin"});
        if(!res.ok||!(await res.arrayBuffer()).byteLength)throw Error("download");
      }));
    }
  }
  const bridgeOrigin="https://gz-raw-materials.galil694907.chatgpt.site";
  const progress={
    queued:"בקשת העדכון ממתינה בתור…",
    running:"בודק את ריצת העדכון…",
    collecting:"אוסף נתונים מהמקורות…",
    publishing:"מפרסם את הנתונים שנאספו…"
  };
  const runId=value=>{
    if(typeof value==="number")return Number.isSafeInteger(value)&&value>0?String(value):null;
    return typeof value==="string"&&/^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value))?value:null;
  };
  const safeMessage=value=>typeof value==="string"?
    value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"").trim().slice(0,300):"";
  function requestId(){
    if(typeof crypto.randomUUID==="function")return crypto.randomUUID();
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const hex=Array.from(bytes,value=>value.toString(16).padStart(2,"0")).join("");
    return hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
  }
  async function verifyPublication(attempt,expected){
    const target=new URL("data/latest.json",location.href);
    if(target.origin!==location.origin)throw Error("origin");
    // A unique URL has no offline-cache entry. Never accept a cached old manifest
    // as evidence that this request's collection has actually been published.
    target.searchParams.set("gz_verify",attempt.id);
    const abort=new AbortController();attempt.abort=abort;
    try{
      await timeout((async()=>{
        const response=await fetch(target,{cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",
          redirect:"error",mode:"same-origin",signal:abort.signal});
        if(!response.ok)throw Error("download");
        const manifest=await response.json();
        if(runId(manifest?.collection_run_id)!==expected)throw Error("unconfirmed");
      })(),15000);
    }finally{
      abort.abort();if(attempt.abort===abort)attempt.abort=null;
    }
  }
  let bound=false;
  function bind(){
    if(bound)return;
    const button=document.getElementById("refresh"),status=document.getElementById("refresh-state");
    if(!button||!status)return;
    bound=true;
    let active=null;
    const message=text=>{status.textContent=text;status.hidden=false;};
    const busy=value=>{
      button.disabled=value;button.classList.toggle("busy",value);button.setAttribute("aria-busy",String(value));
    };
    const closed=attempt=>{try{return !attempt.popup||attempt.popup.closed===true;}catch{return true;}};
    const stopTimers=attempt=>{
      clearInterval(attempt.closeTimer);clearTimeout(attempt.deadline);
      attempt.closeTimer=attempt.deadline=null;
    };
    function finish(attempt,text){
      if(active!==attempt)return;
      active=null;stopTimers(attempt);attempt.abort?.abort();busy(false);message(text);
    }
    function watchClose(attempt){
      if(attempt.closeTimer)return;
      attempt.closeTimer=setInterval(()=>{
        if(active!==attempt||!closed(attempt))return;
        finish(attempt,"חלון הרענון נסגר. הפסקנו להמתין; הנתונים שעל המסך נשמרו."+
          (attempt.started?" איסוף שכבר התחיל עשוי להמשיך ברקע.":""));
      },1000);
    }
    function unconfirmed(attempt,text){
      if(active!==attempt)return;
      attempt.phase="unconfirmed";clearTimeout(attempt.deadline);attempt.deadline=null;
      attempt.abort?.abort();busy(false);watchClose(attempt);
      message(text+" הנתונים שעל המסך נשמרו. אפשר לבדוק את מצב הבקשה בחלון שנפתח.");
    }
    function waitForOutcome(attempt){
      watchClose(attempt);
      if(!attempt.deadline)attempt.deadline=setTimeout(()=>{
        unconfirmed(attempt,"לא התקבל אישור שהעדכון פורסם.");
      },20*60*1000);
    }
    async function published(attempt,id){
      attempt.phase="verifying";stopTimers(attempt);busy(true);
      message("בודק שהנתונים החדשים פורסמו…");
      let verified=false;
      try{
        await verifyPublication(attempt,id);
        if(active!==attempt||attempt.phase!=="verifying")return;
        verified=true;message("טוען את הנתונים החדשים לאפליקציה…");
        await timeout(update(),80000);
        if(active!==attempt||attempt.phase!=="verifying")return;
        attempt.phase="complete";message("הנתונים החדשים מוכנים. האפליקציה נטענת מחדש…");
        try{attempt.popup.close();}catch{}
        try{window.focus();}catch{}
        location.reload();active=null;
      }catch{
        if(active!==attempt)return;
        unconfirmed(attempt,verified?"הנתונים פורסמו, אך טעינתם לאפליקציה לא הושלמה.":
          "לא ניתן לאמת שהנתונים של הבקשה הזו פורסמו.");
      }
    }
    window.addEventListener("message",event=>{
      const attempt=active,data=event.data;
      if(!attempt||!attempt.popup||event.origin!==bridgeOrigin||event.source!==attempt.popup||
        !data||typeof data!=="object"||Array.isArray(data)||data.request_id!==attempt.id||
        attempt.phase==="verifying"||attempt.phase==="complete")return;
      if(closed(attempt)){
        finish(attempt,"חלון הרענון נסגר. הפסקנו להמתין; הנתונים שעל המסך נשמרו."+
          (attempt.started?" איסוף שכבר התחיל עשוי להמשיך ברקע.":""));return;
      }
      if(data.type==="gz-refresh-ready"){
        if(attempt.started)return;
        // The first valid handshake is the only permission to start this request.
        // Repeated handshakes, status checks and page loads never dispatch again.
        attempt.started=true;attempt.phase="waiting";busy(true);waitForOutcome(attempt);
        message("ממתין לאישור בקשת העדכון…");
        try{attempt.popup.postMessage({type:"gz-refresh-start",request_id:attempt.id},bridgeOrigin);}
        catch{unconfirmed(attempt,"לא התקבל אישור שהבקשה נשלחה.");}
        return;
      }
      if(data.type!=="gz-refresh-state"||!attempt.started)return;
      const state=data.state,detail=safeMessage(data.message);
      if(typeof state!=="string")return;
      if(state==="failed"||state==="not_configured"){
        const text=state==="not_configured"?"רענון מהמקור עדיין לא הוגדר.":"לא התקבל עדכון חדש.";
        finish(attempt,text+(detail?" "+detail:"")+" הנתונים שעל המסך נשמרו.");return;
      }
      if(!Object.hasOwn(progress,state)&&state!=="published"&&state!=="unconfirmed")return;
      const id=data.run_id==null?null:runId(data.run_id);
      if((data.run_id!=null&&!id)||(id&&attempt.runId&&id!==attempt.runId)){
        unconfirmed(attempt,"לא ניתן לאמת את ריצת העדכון של הבקשה הזו.");return;
      }
      if(id)attempt.runId=id;
      if(state==="unconfirmed"){
        unconfirmed(attempt,detail||"לא התקבל אישור שהעדכון פורסם.");return;
      }
      if(state==="published"){
        if(!id){unconfirmed(attempt,"לא ניתן לאמת את ריצת העדכון של הבקשה הזו.");return;}
        void published(attempt,id);return;
      }
      attempt.phase="waiting";busy(true);waitForOutcome(attempt);message(detail||progress[state]);
    });
    button.title="בקשת עדכון נתונים מהמקור";
    button.onclick=()=>{
      if(button.disabled)return;
      if(navigator.onLine===false){message("אין חיבור לרשת. הנתונים שעל המסך נשמרו.");return;}
      if(active&&!closed(active)){
        // An uncertain request may still be running. Bring its status-only check
        // forward; a second click must not create another collection request.
        try{active.popup.focus();}catch{}
        message("אפשר לבדוק את מצב הבקשה בחלון הרענון. לא נשלחה בקשה חדשה.");return;
      }
      if(active){stopTimers(active);active.abort?.abort();active=null;}
      busy(true);
      let attempt;
      try{
        const id=requestId(),target=new URL("/refresh",bridgeOrigin);target.hash="request="+id;
        attempt={id,popup:null,started:false,runId:null,phase:"opening",closeTimer:null,deadline:null,abort:null};
        active=attempt;
        // Keep this synchronous inside the user click. Only the random request ID
        // crosses to the owner-private bridge; supplier inputs and credentials do not.
        attempt.popup=window.open(target.href,"_blank","popup,width=480,height=640");
        if(closed(attempt)){
          finish(attempt,"חלון הרענון לא נפתח. אפשר פתיחת חלונות קופצים ונסה שוב. הנתונים שעל המסך נשמרו.");return;
        }
        message("נפתח חלון לבקשת עדכון מהמקור…");waitForOutcome(attempt);
      }catch{
        const text="לא ניתן לפתוח בקשת עדכון בדפדפן הזה. הנתונים שעל המסך נשמרו.";
        if(attempt)finish(attempt,text);else{busy(false);message(text);}
      }
    };
  }
  return {bind};
})();
