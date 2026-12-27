// Never cache authenticated API data or substitute HTML for module/CSS requests.
const CACHE_NAME = 'swiftbridge-pwa-v2';
const OFFLINE = '/offline.html';
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.add(OFFLINE)));
  self.skipWaiting();
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('swiftbridge-pwa-')&&k!==CACHE_NAME).map(k=>caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch',event=>{
  const {request}=event;
  if(request.method!=='GET'||request.mode!=='navigate')return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin||/^\/(?:api|portal-api|platform-api|gateway-api)(?:\/|$)/.test(url.pathname))return;
  event.respondWith(fetch(request).catch(async()=>await caches.match(OFFLINE)||new Response('Offline. Reconnect and reload.',{
    status:503,headers:{'Content-Type':'text/plain;charset=utf-8','Cache-Control':'no-store'}
  })));
});
