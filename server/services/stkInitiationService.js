'use strict';
const Payment=require('../models/Payment');
const Slot=require('../models/StkAttemptSlot');
const {upsertStkCorrelation}=require('./paymentGatewayCorrelationService');
const {financialTransaction}=require('./financialTransaction');
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(v);
function acceptedIdentifiers(response){
  if(String(response?.ResponseCode)!=='0'||!identifier(response?.CheckoutRequestID)||!identifier(response?.MerchantRequestID))return null;
  return {checkoutRequestId:response.CheckoutRequestID,merchantRequestId:response.MerchantRequestID};
}
const warning='Payment request outcome is not confirmed. Do not pay again until you check the payment status or contact support.';
async function createStkAttempt(fields){
  if(!fields.tenantId||!fields.customer||!fields.plan||!fields.invoice)throw Object.assign(new Error('A valid invoice is required before payment'),{statusCode:409});
  const scope={tenantId:fields.tenantId,customer:fields.customer,plan:fields.plan,method:'mpesa',status:'Pending',isDeleted:{$ne:true}};
  const id=[scope.tenantId,scope.customer,scope.plan].map(String).join(':');
  for(let retry=0;retry<3;retry++){
    try{return await financialTransaction(async()=>{
      // A write to the same slot is the serialization point, even when the
      // two requests are for different draft invoices.
      await Slot.findOneAndUpdate({_id:id},{$inc:{revision:1}},{upsert:true,returnDocument:'after'});
      const existing=await Payment.findOne(scope).sort({createdAt:-1});
      if(existing)return {payment:existing,created:false};
      const payment=await Payment.create({...fields,method:'mpesa',status:'Pending'});
      await Slot.updateOne({_id:id},{$set:{paymentId:payment._id}});
      return {payment,created:true};
    });}catch(err){if(err?.code!==11000||retry===2)throw err;}
  }
}
async function startCorrelatedStk({payment,dispatch,source,callbackUrl},{transaction=financialTransaction,PaymentModel=Payment,correlate=upsertStkCorrelation}={}){
  // External dispatch is outside the transaction: it must never be retried
  // automatically if the provider accepted but persistence or transport failed.
  try{
    const response=await dispatch();
    const ids=acceptedIdentifiers(response);
    if(!ids)throw new Error('Unconfirmed provider response');
    await transaction(async()=>{
      const filter={_id:payment._id,tenantId:payment.tenantId,status:'Pending',
        $and:[
          {$or:[{checkoutRequestId:null},{checkoutRequestId:ids.checkoutRequestId}]},
          {$or:[{merchantRequestId:null},{merchantRequestId:ids.merchantRequestId}]}
        ]};
      const result=await PaymentModel.updateOne(filter,{$set:{...ids,gatewayInitiationState:'accepted'}});
      if(!result.matchedCount)throw new Error('Payment changed before acceptance');
      const row=await correlate({tenantId:payment.tenantId,paymentId:payment._id,customerId:payment.customer,planId:payment.plan,
        accountNumber:payment.accountNumber,phoneNumber:payment.phoneNumber,amount:payment.amount,...ids,source,callbackUrl});
      if(!row)throw new Error('Correlation not saved');
    });
    return {accepted:true,...ids,customerMessage:'Payment request sent. Check your phone to approve.'};
  }catch{
    // A successful external charge can outlive an ambiguous acknowledgement.
    // Keep it Pending, make the recovery state inspectable, and never reissue.
    await PaymentModel.updateOne({_id:payment._id,tenantId:payment.tenantId,status:'Pending',gatewayInitiationState:{$ne:'accepted'}},{$set:{gatewayInitiationState:'pending-review'}}).catch(()=>null);
    return {accepted:false,pendingReview:true,customerMessage:warning};
  }
}
module.exports={acceptedIdentifiers,createStkAttempt,startCorrelatedStk,warning};
