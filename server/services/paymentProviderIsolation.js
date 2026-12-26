'use strict';
function failure(message){return Object.assign(new Error(message),{statusCode:400});}
function resolveTenantMpesa(config){
  if(!config||config.provider!=='mpesa')throw failure('M-Pesa is not configured for this workspace');
  const payMethod=config.payMethod==='buygoods'?'buygoods':'paybill';
  const fields={consumerKey:config.consumerKey,consumerSecret:config.consumerSecret,
    shortcode:payMethod==='buygoods'?config.buyGoodsTill:config.paybillShortcode,
    passkey:payMethod==='buygoods'?config.buyGoodsPasskey:config.paybillPasskey};
  if(Object.values(fields).some(v=>typeof v!=='string'||!v.trim()))throw failure('M-Pesa credentials not configured for this workspace');
  return {...fields,payMethod,environment:config.environment==='production'?'production':'sandbox'};
}
function configuredMpesaCallback(env=process.env){
  const supplied=String(env.MPESA_CALLBACK_URL||'').trim();
  const base=String(env.VITE_API_URL||'').trim().replace(/\/?api\/?$/,'').replace(/\/+$/,'');
  try{
    const url=new URL(supplied||(base?base+'/api/payment/callback/callback':''));
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&/^\/api\/payments?\/callback(?:\/callback)?\/?$/.test(url.pathname))return url.href;
  }catch{}
  throw failure('Platform M-Pesa callback is not configured');
}
function singleAccountStripeAllowed(tenantId,env=process.env){
  return /^[a-f\d]{24}$/i.test(String(env.STRIPE_PLATFORM_TENANT_ID||''))&&String(tenantId)===env.STRIPE_PLATFORM_TENANT_ID;
}
module.exports={resolveTenantMpesa,configuredMpesaCallback,singleAccountStripeAllowed};
