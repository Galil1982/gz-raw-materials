"use strict";
// A complete copy is validated before the previous offline version is retired.
const ROOT=self.registration.scope;
const PREFIX="gz-materials:"+ROOT+":";
const POINTER=PREFIX+"current";
const SHELL=["./","index.html","app/freshness.js?v=5.12","app/style.css?v=5.12","app/months.js?v=5.12","app/labor.js?v=5.12",
  "app/labor-summary.js?v=5.12","app/combined-price.js?v=5.12",
  "app/labor-form.js?v=5.12","app/quick-math.js?v=5.12","app/supplier-math.js?v=5.12",
  "app/offer.js?v=5.12","app/quick.js?v=5.12","app/home.js?v=5.12","app/compare.js?v=5.12",
  "app/refresh.js?v=5.12","app/app.js?v=5.12","app/overview.js?v=1","app/overview.css?v=1","app/market.js?v=5.12",
  "app/instruments.js?v=5.12","app/instruments.css?v=5.12","app/repeat-math.js?v=5.12","app/claim.js?v=5.12","app/claim.css?v=5.12",
  "app/vendor/echarts.min.js","manifest.webmanifest","app/icon-192.png","app/apple-touch-icon.png"];
const url=path=>new URL(path,ROOT).href;
let refreshing=null,pinnedUntil=0;
async function activeName(){
  const entry=await (await caches.open(POINTER)).match(ROOT);
  return entry?entry.text():null;
}
async function prune(current){
  for(const name of await caches.keys()){
    if(name===current||name===POINTER)continue;
    if(name.startsWith(PREFIX))await caches.delete(name);
    // Older releases lacked a scope prefix. Only remove entries belonging to this site.
    if(/^gz-v\d/.test(name)){
      const legacy=await caches.open(name);
      for(const item of await legacy.keys())if(item.url.startsWith(ROOT))await legacy.delete(item);
      if(!(await legacy.keys()).length)await caches.delete(name);
    }
  }
}
async function download(){
  const signal=new AbortController(),timer=setTimeout(()=>signal.abort(),35000);
  const files=new Map();
  const id=Date.now().toString(36);
  async function read(path,expected){
    const target=new URL(path,ROOT);
    target.searchParams.set("gz_refresh",id);
    const response=await fetch(target,{cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",
      redirect:"error",mode:"same-origin",signal:signal.signal});
    if(!response.ok)throw Error("download");
    const bytes=await response.clone().arrayBuffer();
    if(!bytes.byteLength)throw Error("empty asset");
    if(expected){
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        b=>b.toString(16).padStart(2,"0")).join("");
      if(expected!==digest)throw Error("inconsistent data");
    }
    files.set(url(path),response);
    if(path.endsWith(".json"))return JSON.parse(new TextDecoder().decode(bytes));
    if(path==="./"||path==="index.html")return new TextDecoder().decode(bytes);
  }
  try{
    const [meta,labor,fx,html,index]=await Promise.all([
      read("data/latest.json"),read("data/labor.json"),read("data/quick_fx.json"),...SHELL.map(path=>read(path))
    ]);
    if(!meta.series||!meta.updated_at||!labor.series||!fx.rates||html!==index||
      SHELL.some(name=>name.includes("?v=")&&!html.includes(name)))throw Error("release mismatch");
    const series=Object.entries(meta.series).filter(([,entry])=>!entry.internal);
    if(!series.length)throw Error("missing data");
    await Promise.all(series.map(async([name,entry])=>{
      if(!/^[a-z0-9_]+$/.test(name)||!/^\w{64}$/.test(entry.sha256)||entry.status!=="OK")throw Error("bad manifest");
      const path="data/"+name+".json?v="+entry.sha256.slice(0,16);
      await read(path,entry.sha256);
      JSON.parse(await files.get(url(path)).clone().text());
    }));
    const name=PREFIX+"snapshot:"+id;
    try{
      const next=await caches.open(name);
      for(const [key,response] of files)await next.put(key,response);
      const pointer=await caches.open(POINTER);
      await pointer.put(ROOT,new Response(name));
    }catch(error){await caches.delete(name);throw error;}
    return name;
  }finally{clearTimeout(timer);signal.abort();}
}
async function replace(){
  if(!refreshing)refreshing=download().finally(()=>{refreshing=null;});
  return refreshing;
}
self.addEventListener("install",e=>e.waitUntil((async()=>{
  await replace();
  await self.skipWaiting();
})()));
self.addEventListener("activate",e=>e.waitUntil((async()=>{
  const name=await activeName();
  if(name)await prune(name).catch(()=>{});
  await self.clients.claim();
})()));
self.addEventListener("message",e=>{
  if(e.data!=="refresh-materials"||!e.ports[0]||!e.source?.url.startsWith(ROOT))return;
  e.waitUntil((async()=>{
    try{
      const current=await replace();
      await prune(current).catch(()=>{});
      // Serve this exact set for the immediate reload, even if the network drops.
      pinnedUntil=Date.now()+20000;
      e.ports[0].postMessage("ready");
    }catch{e.ports[0].postMessage("error");}
  })());
});
self.addEventListener("fetch",e=>{
  const req=e.request;
  if(req.method!=="GET"||!req.url.startsWith(ROOT))return;
  e.respondWith((async()=>{
    const name=await activeName().catch(()=>null);
    if(!name)return fetch(req,{cache:"no-store"});
    const cache=await caches.open(name);
    const key=req.mode==="navigate"?ROOT:req.url;
    if(Date.now()<pinnedUntil){
      const saved=await cache.match(key);
      if(saved)return saved;
    }
    try{
      const response=await fetch(req,{cache:"no-cache"});
      if(response.ok){
        // A normal online read may see only part of a new release. Never patch
        // individual entries into the verified copy used for offline launches.
        if(key===url("data/latest.json")){
          const fresh=response.clone();
          e.waitUntil((async()=>{
            const saved=await cache.match(key);
            if(saved&&await saved.text()===await fresh.text())return;
            if(await activeName()!==name)return;
            const current=await replace();
            await prune(current);
          })().catch(()=>{}));
        }
        return response;
      }
      return await cache.match(key)||response;
    }catch{return await cache.match(key)||Response.error();}
  })());
});


