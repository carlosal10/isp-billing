'use strict';
const axios=require('axios');
const {getAccessToken,generateTimestampEAT,generatePassword}=require('../utils/stkPush');
const {resolveTenantMpesa}=require('./paymentProviderIsolation');
const {getMpesaConfig}=require('./mpesaConfigurationService');
const {decryptPaymentConfig}=require('../security/fieldEncryption');
function exactResult(response,{checkoutRequestId,merchantRequestId,resultCode}){
  return !!checkoutRequestId && !!merchantRequestId && resultCode!==null && resultCode!==undefined && String(resultCode).trim()!=='' && !!response && String(response.ResponseCode)==='0' &&
    String(response.CheckoutRequestID||'')===String(checkoutRequestId) &&
    String(response.MerchantRequestID||'')===String(merchantRequestId) &&
    response.ResultCode!==null && response.ResultCode!==undefined && String(response.ResultCode).trim()!=='' &&
    Number.isFinite(Number(response.ResultCode)) && Number(response.ResultCode)===Number(resultCode);
}
async function verifyStkResult({tenantId,checkoutRequestId,merchantRequestId,resultCode},{load=getMpesaConfig,token=getAccessToken,http=axios}={}){
  if(!checkoutRequestId||!merchantRequestId||resultCode==null||String(resultCode).trim()===''||!Number.isFinite(Number(resultCode)))return false;
  const stored=await load(tenantId);
  const raw=stored?.toObject?stored.toObject():stored;
  const config=decryptPaymentConfig(raw);
  const c=resolveTenantMpesa(config);
  const timestamp=generateTimestampEAT();
  const auth=await token(c);
  const host=c.environment==='production'?'https://api.safaricom.co.ke':'https://sandbox.safaricom.co.ke';
  const {data}=await http.post(host+'/mpesa/stkpushquery/v1/query',{
    BusinessShortCode:c.shortcode,
    Password:generatePassword(c.shortcode,c.passkey,timestamp),
    Timestamp:timestamp,
    CheckoutRequestID:String(checkoutRequestId)
  },{headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},timeout:10000,maxRedirects:0});
  return exactResult(data,{checkoutRequestId,merchantRequestId,resultCode});
}
module.exports={exactResult,verifyStkResult};
