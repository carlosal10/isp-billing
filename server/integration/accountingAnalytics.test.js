'use strict';
const { before, after, test }=require('node:test');
const assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose');
const Router=require('../models/MikrotikConnection');
const Event=require('../models/UsageEvent');
const {ingestAccounting}=require('../services/radiusAccountingService');
const {readAccountingAnalytics,readAccountingForAccounts}=require('../services/accountingAnalyticsService');
const oid=()=>new mongoose.Types.ObjectId();
let db;
before(async()=>{db=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);for(const model of Object.values(mongoose.models))await model.init();},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(db)await db.stop();});
async function router(tenant,name,host){return Router.create({tenant,name,host,username:'test',password:'test-only'});}
test('RADIUS deltas survive reconnects, exclude pre-window traffic, ignore delayed duplicates, isolate routers and tenants',async()=>{
 const now=new Date(), t=oid(), other=oid(), r=await router(t,'a','10.9.0.2'), r2=await router(t,'b','10.9.0.3'), rOther=await router(other,'c','10.9.0.4'), key=oid();
 const send=(tenant,routerId,sessionKey,event,minutes,sessionSeconds,uploadBytes,downloadBytes,username='alice')=>ingestAccounting(tenant,{routerId:String(routerId),sessionKey,event,username,accessType:'pppoe',occurredAt:new Date(+now-minutes*60000).toISOString(),sessionSeconds,uploadBytes:String(uploadBytes),downloadBytes:String(downloadBytes)},key);
 // An old session's first interim includes traffic from outside 24h.
 await send(t,r._id,'old','interim',60,90000,9007199254740993n,800);
 await send(t,r._id,'old','stop',55,90300,9007199254741093n,900);
 await send(t,r._id,'new','start',50,0,0,0);
 await send(t,r._id,'new','interim',45,300,60,70);
 await send(t,r._id,'new','interim',40,600,60,70); // observed zero
 await send(t,r._id,'new','interim',45,300,60,70); // late duplicate
 await send(t,r._id,'new','stop',35,900,70,90);
 await send(t,r2._id,'another','interim',45,20,999,999);
 await send(other,rOther._id,'foreign','interim',45,20,500,600);
 const report=await readAccountingAnalytics({tenantId:t,routerId:r._id,days:7,now});
 assert.equal(report.totals24h.uploadBytes,'170');
 assert.equal(report.totals24h.downloadBytes,'190');
 assert.equal(report.totals24h.intervals,4);
 assert.equal(report.accounts.length,1);
 assert.equal(report.accounts[0].username,'alice');
 assert.equal(report.accounts[0].routerId,String(r._id));
 assert.equal(report.coverage.accountingSessions,2);
 assert.equal(report.hours.reduce((n,i)=>n+BigInt(i.uploadBytes),0n),170n);
 const all=await readAccountingAnalytics({tenantId:t,days:7,now});
 assert.equal(all.totals24h.uploadBytes,'1169');assert.equal(all.accounts.length,2);
 const per=await readAccountingForAccounts({tenantId:t,routerId:r._id,usernames:['alice','Bob'],now});
 assert.equal(per.get('alice').downloadBytes,'190'); assert.equal(per.get('alice').quality,'radius_recorded');
 assert.equal(per.has('Bob'),false);
 await assert.rejects(()=>readAccountingAnalytics({tenantId:other,routerId:r._id,days:7,now}),/Router not found/);
 assert.equal((await readAccountingAnalytics({tenantId:oid(),days:7,now})).totals24h,null);
 assert.equal((await Event.find({tenantId:t,routerId:r._id,sessionKey:'new'})).length,3);
});
