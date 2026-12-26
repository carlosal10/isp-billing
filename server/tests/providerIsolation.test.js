'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {smsEndpoint}=require('../security/providerDestinations');
const {tenantCredentials,sendConfiguredSms,sendViaTextSms}=require('../utils/sms');
const {resolveTenantMpesa,configuredMpesaCallback,singleAccountStripeAllowed}=require('../services/paymentProviderIsolation');
const {exactResult,verifyStkResult}=require('../services/mpesaProviderVerification');
const {checkRadius,checkAcs}=require('../security/directNetworkPolicy');
const {generateOltOnuProvisioningScript}=require('../services/acsOltService');
const tenant='aaaaaaaaaaaaaaaaaaaaaaaa',other='bbbbbbbbbbbbbbbbbbbbbbbb';
test('provider URL overrides never permit alternate origins, credentials or paths',()=>{
  const endpoint=smsEndpoint('textsms');
  assert.equal(smsEndpoint('textsms',endpoint),endpoint);
  for(const url of ['http://sms.textsms.co.ke/api/services/sendsms/','https://sms.textsms.co.ke@localhost/api/services/sendsms/','https://sms.textsms.co.ke/api/services/sendsms/?x=1','https://sms.textsms.co.ke/other'])assert.throws(()=>smsEndpoint('textsms',url));
});
test('global SMS account is explicit single tenant and never mixes partial credentials',()=>{
  const env={SMS_ENV_FALLBACK_TENANT_ID:tenant,TWILIO_ACCOUNT_SID:'sid',TWILIO_AUTH_TOKEN:'test-token',TWILIO_FROM:'sender'};
  assert.equal(tenantCredentials('twilio',{},other,env),null);
  assert.equal(tenantCredentials('twilio',{twilio:{accountSid:'tenant-sid'}},tenant,env),null);
  assert.equal(tenantCredentials('twilio',{},tenant,env).accountSid,'sid');
  for(const p of ['textsms','advanta','celcom'])assert.ok(tenantCredentials(p,{senderId:'sender',[p]:{apiKey:'dummy',partnerId:'123'}},other,{}));
  assert.ok(tenantCredentials('hostpinnacle',{hostpinnacle:{apiKey:'dummy',senderId:'sender'}},other,{}));
  assert.ok(tenantCredentials('africastalking',{africastalking:{apiKey:'dummy',username:'sandbox'}},other,{}));
});
test('SMS fallback only occurs before dispatch, never after uncertain delivery',async()=>{
  let secondary=0;
  const settings={enabled:true,primaryProvider:'twilio',fallbackEnabled:true,twilio:{accountSid:'sid',authToken:'dummy',from:'sender'},textsms:{apiKey:'dummy',partnerId:'123',sender:'sender'}};
  const send={twilio:async()=>{throw new Error('timeout')},textsms:async()=>{secondary++;return {id:'ok'}}};
  await assert.rejects(sendConfiguredSms(tenant,settings,'0700000000','test',{env:{},send}),/not confirmed/);
  assert.equal(secondary,0);
  delete settings.twilio;
  assert.equal((await sendConfiguredSms(tenant,settings,'0700000000','test',{env:{},send})).id,'ok');
  assert.equal(secondary,1);
});
test('TextSMS confirms recipient acceptance rather than HTTP 200',async()=>{
  const c={apiKey:'dummy',partnerId:'123',sender:'sender'};
  await assert.rejects(sendViaTextSms(c,'+254700000000','test',{post:async()=>({data:{responses:[{'respose-code':401}]}})}),/not confirm/);
  const accepted=await sendViaTextSms(c,'+254700000000','test',{post:async(url,body,options)=>{
    assert.equal(url,smsEndpoint('textsms'));assert.equal(body.mobile,'254700000000');assert.equal(options.maxRedirects,0);
    return {data:{responses:[{'respose-code':200,messageid:'dummy-id'}]}};
  }});
  assert.equal(accepted.id,'dummy-id');
});
const cfg={provider:'mpesa',consumerKey:'dummy-key',consumerSecret:'dummy-secret',paybillShortcode:'123456',paybillPasskey:'dummy-passkey',environment:'sandbox'};
test('financial configuration never falls back to another merchant',()=>{
  assert.throws(()=>resolveTenantMpesa(null));assert.throws(()=>resolveTenantMpesa({...cfg,paybillPasskey:''}));
  assert.equal(resolveTenantMpesa(cfg).shortcode,'123456');
  assert.throws(()=>configuredMpesaCallback({MPESA_CALLBACK_URL:'http://local/api/payment/callback'}));
  assert.equal(configuredMpesaCallback({MPESA_CALLBACK_URL:'https://example.com/api/payment/callback/callback'}),'https://example.com/api/payment/callback/callback');
  assert.equal(singleAccountStripeAllowed(other,{STRIPE_PLATFORM_TENANT_ID:tenant}),false);
  assert.equal(singleAccountStripeAllowed(tenant,{STRIPE_PLATFORM_TENANT_ID:tenant}),true);
});
test('STK confirmation requires exact trusted identifiers and provider result',async()=>{
  const expected={tenantId:tenant,checkoutRequestId:'checkout',merchantRequestId:'merchant',resultCode:0};
  const response={ResponseCode:'0',CheckoutRequestID:'checkout',MerchantRequestID:'merchant',ResultCode:'0'};
  assert.equal(exactResult(response,expected),true);
  for(const changed of [{CheckoutRequestID:'wrong'},{MerchantRequestID:'wrong'},{ResultCode:null},{ResultCode:'1'},{ResponseCode:'1'}])assert.equal(exactResult({...response,...changed},expected),false);
  assert.equal(exactResult(response,{...expected,merchantRequestId:''}),false);
  assert.equal(await verifyStkResult(expected,{load:async(t)=>{assert.equal(t,tenant);return cfg},token:async()=> 'mock-token',http:{post:async(url,body,opts)=>{
    assert.equal(url,'https://sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query');
    assert.equal(body.CheckoutRequestID,'checkout');assert.equal(opts.maxRedirects,0);
    return {data:response};
  }}}),true);
  assert.equal(await verifyStkResult({...expected,merchantRequestId:''},{load:()=>{throw new Error('must not load')}}),false);
});
test('direct network controls fail closed in relay mode and for wrong tenant',()=>{
  const env={DIRECT_NETWORK_CONTROL_ENABLED:'true',DIRECT_NETWORK_TENANT_ID:tenant,DIRECT_RADIUS_HOST:'radius.example.com',DIRECT_ACS_BASE_URL:'https://acs.example.com'};
  const row={tenantId:tenant,host:'radius.example.com',enabled:true};
  assert.deepEqual(checkRadius(tenant,row,env),{host:row.host,port:3799});
  assert.throws(()=>checkRadius(other,row,env));
  assert.throws(()=>checkRadius(tenant,row,{...env,WG_RELAY_ENABLED:'true'}));
  assert.throws(()=>checkAcs(tenant,'https://other.example.com',env));
  assert.equal(checkAcs(tenant,'https://acs.example.com/',env),'https://acs.example.com');
});
test('ONU scripts validate fields before rendering commands',()=>{
  assert.throws(()=>generateOltOnuProvisioningScript({serialNumber:'ABCD1234',description:'a\nquit'}));
  assert.throws(()=>generateOltOnuProvisioningScript({serialNumber:'ABCD1234',vlanId:4095}));
  assert.match(generateOltOnuProvisioningScript({serialNumber:'ABCD1234',vlanId:'0100'}).script,/vlan 100/);
});
