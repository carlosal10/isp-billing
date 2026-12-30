'use strict';
const mongoose=require('mongoose');
const DAY=86400000,PAGE_SIZE=25,MAX_PAGE=10000,TREND_DAYS=14,QUERY_TIMEOUT_MS=5000;
const fail=message=>Object.assign(Error(message),{statusCode:400});
function pageNumber(value){
 if(value===undefined)return 1;
 if(!['string','number'].includes(typeof value)||!/^\d{1,5}$/.test(String(value)))throw fail('Invalid billing overview page');
 const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>MAX_PAGE)throw fail('Invalid billing overview page');return n;
}
const applied={isDeleted:{$ne:true},status:{$in:['Success','Validated']},isFinanciallyApplied:true,financialAppliedAt:{$type:'date'}};
function utcDays(now){
 const today=new Date(now);today.setUTCHours(0,0,0,0);const from=new Date(+today-(TREND_DAYS-1)*DAY);
 return {from,to:new Date(+today+DAY),labels:Array.from({length:TREND_DAYS},(_,i)=>new Date(+from+i*DAY).toISOString().slice(0,10))};
}
async function dashboardBillingOverview({tenantId,duePage,expiredPage},{Customer,Payment,now=Date.now}={}){
 if(!mongoose.isObjectIdOrHexString(tenantId))throw fail('Invalid tenant scope');
 const scope=new mongoose.Types.ObjectId(tenantId),requestedDue=pageNumber(duePage),requestedExpired=pageNumber(expiredPage);
 const asOf=new Date(now());if(!Number.isFinite(+asOf))throw fail('Invalid overview time');
 const horizon=new Date(+asOf+3*DAY),{from,to,labels}=utcDays(asOf);
 const C=Customer||require('../models/customers'),P=Payment||require('../models/Payment');
 const current={tenantId:scope,status:{$nin:['archived','anonymized']},'privacyProfile.isAnonymized':{$ne:true}};
 const due={...current,expiryDate:{$gte:asOf,$lte:horizon,$type:'date'}},expired={...current,expiryDate:{$lt:asOf,$type:'date'}};
 const count=filter=>C.countDocuments(filter).maxTimeMS(QUERY_TIMEOUT_MS),aggregate=pipeline=>P.aggregate(pipeline).option({maxTimeMS:QUERY_TIMEOUT_MS});
 const [totalCustomers,dueCount,expiredCount,staticInactiveCount,days]=await Promise.all([
  count({tenantId:scope}),count(due),count(expired),count({...current,connectionType:'static',status:{$nin:['active','archived','anonymized',null,'']}}),
  aggregate([{$match:{...applied,tenantId:scope,currency:'KES',amount:{$type:'number',$gte:0},financialAppliedAt:{$gte:from,$lt:to,$lte:asOf,$type:'date'}}},
   {$group:{_id:{$dateToString:{date:'$financialAppliedAt',format:'%Y-%m-%d',timezone:'UTC'}},amountMinor:{$sum:{$round:[{$multiply:['$amount',100]},0]}}}},{$sort:{_id:1}}])
 ]);
 async function getPage(filter,total,requested){
  const actualPages=Math.max(1,Math.ceil(total/PAGE_SIZE)),pages=Math.min(MAX_PAGE,actualPages),page=Math.min(requested,pages);
  const rows=await C.find(filter).select('name accountNumber phone connectionType expiryDate createdAt').sort({expiryDate:1,_id:1}).skip((page-1)*PAGE_SIZE).limit(PAGE_SIZE).maxTimeMS(QUERY_TIMEOUT_MS).lean();
  return {rows,page,pages,total,pageSize:PAGE_SIZE,moreBeyondPageLimit:actualPages>MAX_PAGE};
 }
 const [dueResult,expiredResult]=await Promise.all([getPage(due,dueCount,requestedDue),getPage(expired,expiredCount,requestedExpired)]);
 const ids=[...dueResult.rows,...expiredResult.rows].map(r=>r._id);
 const paymentDates=ids.length?await aggregate([{$match:{...applied,tenantId:scope,customer:{$in:ids},financialAppliedAt:{$type:'date',$lte:asOf}}},{$group:{_id:'$customer',lastPaymentAt:{$max:'$financialAppliedAt'}}}]):[];
 const dates=new Map(paymentDates.map(r=>[String(r._id),r.lastPaymentAt]));
 const decorate=(result,dayField)=>({...result,rows:result.rows.map(r=>({accountNumber:r.accountNumber||null,name:r.name||null,phone:r.phone||null,connectionType:r.connectionType||null,expiryDate:r.expiryDate,createdAt:r.createdAt||r._id.getTimestamp?.()||null,lastPaymentAt:dates.get(String(r._id))||null,[dayField]:Math.ceil((dayField==='daysLeft'?+r.expiryDate-+asOf:+asOf-+r.expiryDate)/DAY)}))});
 const daily=new Map(days.map(r=>[r._id,r.amountMinor]));
 return {asOf,counts:{totalCustomers,dueCount,expiredCount,staticInactiveCount},dueSoon:decorate(dueResult,'daysLeft'),expired:decorate(expiredResult,'daysAgo'),collections:{currency:'KES',timezone:'UTC',basis:'currently-financially-applied-receipts',days:labels.map(date=>({date,amountMinor:daily.get(date)||0}))}};
}
module.exports={dashboardBillingOverview,pageNumber,utcDays};
