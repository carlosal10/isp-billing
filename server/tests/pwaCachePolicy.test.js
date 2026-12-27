'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('service worker handles only same-origin page navigations; never API, scripts or cross-origin requests',async()=>{
 const handlers={},deleted=[];
 const origin='https://app.example.test';
 const cached=new Response('explicit offline page',{headers:{'Content-Type':'text/html'}});
 const sandbox={URL,Response,self:{location:{origin},addEventListener:(n,f)=>handlers[n]=f,skipWaiting(){},clients:{claim(){}}},
   fetch:async()=>{throw Error('offline')},caches:{match:async()=>cached,keys:async()=>['swiftbridge-pwa-v1','swiftbridge-pwa-v2','unrelated'],delete:async k=>{deleted.push(k)}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../public/sw.js'),'utf8'),sandbox);
 let handled;
 function request(url,mode='navigate',method='GET'){
   handled=null;handlers.fetch({request:{url,mode,method},respondWith:p=>{handled=p}});return handled;
 }
 for(const [url,mode,method] of [[origin+'/api/payments','navigate','GET'],[origin+'/gateway-api/managed-wireguard/peers','navigate','GET'],[origin+'/assets/chunk.js','cors','GET'],['https://other.example.test/','navigate','GET'],[origin+'/portal/setup','navigate','POST']])assert.equal(request(url,mode,method),null);
 assert.equal(await (await request(origin+'/portal/setup')).text(),'explicit offline page');
 let active;handlers.activate({waitUntil:p=>active=p});await active;assert.deepEqual(deleted,['swiftbridge-pwa-v1']);
});
