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
  function bind(){
    const button=document.getElementById("refresh"),status=document.getElementById("refresh-state");
    let hideTimer;
    const message=s=>{clearTimeout(hideTimer);status.textContent=s;status.hidden=false;};
    button.title="טעינה מחדש של האפליקציה והנתונים";
    button.onclick=async()=>{
      if(button.disabled)return;
      button.disabled=true;
      button.classList.add("busy");
      message("העיצוב והנתונים נטענים מחדש…");
      try{
        await timeout(update(),80000);
        location.reload();
      }catch{
        message("הרענון לא הושלם. הנתונים הקיימים נשמרו. בדוק את החיבור ונסה שוב.");
        hideTimer=setTimeout(()=>{status.hidden=true;},12000);
        button.disabled=false;button.classList.remove("busy");
      }
    };
  }
  return {bind};
})();
