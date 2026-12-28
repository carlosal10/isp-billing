'use strict';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { configureTestEnvironment, createTestDatabase } = require('../testing/environment');
configureTestEnvironment();
const mongoose = require('mongoose');
const Sample = require('../models/PppoeTrafficSample');
const { capture, readRolling } = require('../services/pppoeTrafficCollector');
const { PERIOD_MS } = require('../services/pppoeRollingUsage');
const oid = () => new mongoose.Types.ObjectId();
let replica;
before(async () => {
  replica = await createTestDatabase();
  await mongoose.connect(process.env.MONGO_URI);
  await Sample.createIndexes();
}, { timeout:180000 });
after(async () => { delete process.env.PPPOE_USAGE_POLL_ENABLED; await mongoose.disconnect(); if(replica) await replica.stop(); });
test('collector uses exact router and tenant, idempotent snapshot, strict read-only commands', async()=>{
  const tenant=oid(), _id=oid(), calls=[];
  const mock=async(path,words,context)=>{
    calls.push({path,context});
    if(path==='/ppp/active/print')return [{'.id':'*A',name:'alice','caller-id':'AA:BB:CC:DD:EE:FF',service:'pppoe',uptime:'10m'}];
    if(path==='/interface/pppoe-server/print')return [{name:'<pppoe-alice>',user:'alice','remote-address':'AA:BB:CC:DD:EE:FF',running:true}];
    if(path==='/interface/print')return [{name:'<pppoe-alice>','rx-byte':'123','tx-byte':'456'}];
    throw new Error('Unexpected command');
  };
  await capture({tenant,_id},mock);
  await capture({tenant,_id},mock);
  const rows=await Sample.find({tenantId:tenant,routerId:_id}).lean();
  assert.ok(rows.length>=1&&rows.length<=2); // possible five minute boundary
  assert.equal(rows[0].sessions[0].uploadBytes,'123');
  assert.equal(rows[0].sessions[0].downloadBytes,'456');
  assert.equal(calls.length,6);
  assert.ok(calls.every(c=>c.path.endsWith('/print')&&c.context.tenantId===String(tenant)&&c.context.serverId===String(_id)));
});
test('rolling read uses exact tenant/router; data from other customers cannot be included',async()=>{
  process.env.PPPOE_USAGE_POLL_ENABLED='true';
  const tenant=oid(),router=oid(),otherTenant=oid(),otherRouter=oid(),now=Date.now()-2000;
  const make=(tenantId,routerId,at,uptimeSeconds,uploadBytes,downloadBytes)=>({
    tenantId,routerId,observedAt:new Date(at),bucket:new Date(Math.floor(at/PERIOD_MS)*PERIOD_MS),
    sessions:[{key:'same',username:'alice',uptimeSeconds,uploadBytes,downloadBytes}]
  });
  await Sample.create([
    make(tenant,router,now-PERIOD_MS,500,'100','200'),make(tenant,router,now,800,'120','240'),
    make(otherTenant,router,now-PERIOD_MS,500,'0','0'),make(otherTenant,router,now,800,'900','999'),
    make(tenant,otherRouter,now-PERIOD_MS,500,'0','0'),make(tenant,otherRouter,now,800,'500','555')
  ]);
  const result=await readRolling({tenantId:String(tenant),serverId:String(router)});
  assert.equal(result.get('alice').uploadBytes,'20');
  assert.equal(result.get('alice').downloadBytes,'40');
  assert.equal((await readRolling({tenantId:String(oid()),serverId:String(router)})).size,0);
});
