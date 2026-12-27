'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {acceptedIdentifiers,startCorrelatedStk}=require('../services/stkInitiationService');
const payment={_id:'fixture-payment',tenantId:'fixture-tenant',customer:'fixture-customer',plan:'fixture-plan',amount:1000,phoneNumber:'254112345678'};
const response={ResponseCode:'0',CheckoutRequestID:'ws_CO_fixture',MerchantRequestID:'merchant-fixture'};
test('STK acknowledgement requires explicit accepted code and both identifiers',()=>{
 assert.deepEqual(acceptedIdentifiers(response),{checkoutRequestId:'ws_CO_fixture',merchantRequestId:'merchant-fixture'});
 for(const value of [{...response,ResponseCode:1},{...response,MerchantRequestID:null},{...response,CheckoutRequestID:'bad\nkey'},null])assert.equal(acceptedIdentifiers(value),null);
});
test('provider dispatch occurs once; uncertain acknowledgement or correlation is marked for review',async()=>{
 let calls=0,updates=[];
 const PaymentModel={updateOne:async(q,u)=>{updates.push(u.$set);return {matchedCount:1};}};
 const args={payment,source:'test',callbackUrl:'https://example.test/api/payment/callback',dispatch:async()=>{calls++;return response;}};
 const base={PaymentModel,transaction:async fn=>fn(),correlate:async()=>({id:'fixture'})};
 const result=await startCorrelatedStk(args,base);
 assert.equal(result.accepted,true);assert.equal(calls,1);assert.equal(updates[0].gatewayInitiationState,'accepted');
 updates=[];calls=0;
 const failed=await startCorrelatedStk(args,{...base,correlate:async()=>{throw Error('DB unavailable');}});
 assert.equal(failed.pendingReview,true);assert.equal(calls,1);assert.equal(updates.at(-1).gatewayInitiationState,'pending-review');
 calls=0;const timeout=await startCorrelatedStk({...args,dispatch:async()=>{calls++;throw Error('unknown outcome');}},base);
 assert.equal(timeout.pendingReview,true);assert.equal(calls,1);
});
