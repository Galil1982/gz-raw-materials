const CACHE="gz-v5.3-offer";
const SHELL=["./","index.html","app/style.css?v=5.3","app/months.js?v=5.3","app/labor.js?v=5.3","app/labor-form.js?v=5.3","app/quick-math.js?v=5.3","app/supplier-math.js?v=5.3","app/offer.js?v=5.3","app/quick.js?v=5.3","app/app.js?v=5.3","app/market.js?v=5.3",
  "app/vendor/echarts.min.js","manifest.webmanifest","app/icon-192.png","app/apple-touch-icon.png"];
self.addEventListener("install", e=>e.waitUntil((async()=>{
  const cache=await caches.open(CACHE); await cache.addAll(SHELL); await self.skipWaiting();
})()));
self.addEventListener("activate", e=>e.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>/^gz-v/.test(k) && k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener("fetch", e=>{
  const req=e.request, url=new URL(req.url);
  if(req.method!=="GET" || url.origin!==location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const key=req.mode==="navigate"?self.registration.scope:url.origin+url.pathname;
    try {
      const r=await fetch(req,{cache:"no-cache"});
      if(r.ok) await cache.put(key,r.clone()).catch(()=>{});
      return r;
    } catch {
      return (await cache.match(key)) || (await cache.match(req)) || Response.error();
    }
  })());
});
