'use strict';
const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose');
const Receipt=require('../models/InboundMessageReceipt');
let db;
before(async()=>{db=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);await Receipt.init();},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(db)await db.stop();});
test('duplicate concurrent inbound messaging claims are rejected atomically',async()=>{
  const row={_id:'fixture-digest-not-a-real-message',expiresAt:new Date(Date.now()+86400000)};
  const results=await Promise.allSettled([Receipt.create(row),Receipt.create(row),Receipt.create(row)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code===11000).length,2);
  assert.equal(await Receipt.countDocuments({_id:row._id}),1);
});
