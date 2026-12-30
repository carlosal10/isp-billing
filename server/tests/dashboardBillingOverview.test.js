'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),mongoose=require('mongoose');
const {dashboardBillingOverview,pageNumber,utcDays}=require('../services/dashboardBillingOverview');
test('tenant scope and whole counts independent of bounded pages and applied receipts',async()=>{
 const tenantId=new mongoose.Types.ObjectId(),id=new mongoose.Types.ObjectId(),now=()=>Date.parse('2026-12-29T12:00:00Z'),queries=[],aggregates=[];
 const C={countDocuments:filter=>({maxTimeMS:async n=>{assert.equal(n,5000);assert.equal(String(filter.tenantId),String(tenantId));return filter.connectionType?4:filter.expiryDate?.$lt?72:filter.expiryDate?.$gte?123:200;}}),
 find:filter=>{assert.equal(String(filter.tenantId),String(tenantId));const q={};queries.push(q);const chain={select:s=>{q.select=s;return chain;},sort:s=>{q.sort=s;return chain;},skip:n=>{q.skip=n;return chain;},limit:n=>{q.limit=n;return chain;},maxTimeMS:n=>{assert.equal(n,5000);return chain;},lean:async()=>filter.expiryDate.$gte?[{_id:id,expiryDate:new Date(now()+1000),accountNumber:'A'}]:[]};return chain;}};
 const P={aggregate:pipeline=>({option:async opts=>{assert.equal(opts.maxTimeMS,5000);assert.equal(String(pipeline[0].$match.tenantId),String(tenantId));aggregates.push(pipeline);return pipeline[0].$match.customer?[{_id:id,lastPaymentAt:new Date(now()-1000)}]:[{_id:'2026-12-29',amountMinor:2100}];}})};
 const result=await dashboardBillingOverview({tenantId,duePage:'2',expiredPage:'99'},{Customer:C,Payment:P,now});
 assert.deepEqual(result.counts,{totalCustomers:200,dueCount:123,expiredCount:72,staticInactiveCount:4});
 assert.equal(queries[0].skip,25);assert.equal(queries[1].skip,50);assert.ok(queries.every(q=>q.limit===25&&!q.select.includes('portalProfile')));
 assert.equal(result.dueSoon.rows[0].daysLeft,1);assert.equal(+result.dueSoon.rows[0].lastPaymentAt,now()-1000);assert.equal(result.expired.page,3);
 const m=aggregates[0][0].$match;assert.deepEqual(m.status,{$in:['Success','Validated']});assert.equal(m.isFinanciallyApplied,true);assert.equal(m.currency,'KES');
 assert.deepEqual(result.collections.days.at(-1),{date:'2026-12-29',amountMinor:2100});assert.equal(result.collections.days.length,14);
 await assert.rejects(dashboardBillingOverview({tenantId:'bad'}),{statusCode:400});
});
test('strict page validation and UTC day boundary',()=>{
 for(const v of [0,-1,1.5,{},['2'],'1e2','10001'])assert.throws(()=>pageNumber(v),{statusCode:400});
 assert.equal(pageNumber('12'),12);assert.equal(utcDays('2026-12-30T01:00:00+03:00').labels.at(-1),'2026-12-29');
});
