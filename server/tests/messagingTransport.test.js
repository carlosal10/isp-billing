'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('crypto');
const {verifySignature,authorizedMessages}=require('../security/whatsappWebhookAuth');
const {sendTenantEmail,sendWhatsAppMessage}=require('../services/omnichannelMessagingService');
const {sanitizeSmsSettingsInput,serializeSmsSettings}=require('../services/configurationSanitizer');
test('WhatsApp webhook accepts only exact signed bytes and registered account/phone metadata',()=>{
 const now=Date.now(),secret='local-fixture-secret-not-real';
 const msg={type:'text',id:'msg-test',from:'254700000000',timestamp:Math.floor(now/1000),text:{body:'BALANCE'}};
 const row={object:'whatsapp_business_account',entry:[{id:'100',changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:'200'},messages:[msg]}}]}]};
 const raw=Buffer.from(JSON.stringify(row)),sig='sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex');
 assert.equal(verifySignature(raw,sig,secret),true);
 assert.equal(verifySignature(Buffer.concat([raw,Buffer.from(' ')]),sig,secret),false);
 assert.equal(verifySignature(raw,sig,'wrong-secret-not-real'),false);
 assert.equal(verifySignature(null,sig,secret),false);
 assert.deepEqual(authorizedMessages(row,{businessAccountId:'100',phoneNumberId:'200'},now),[msg]);
 assert.deepEqual(authorizedMessages(row,{businessAccountId:'100',phoneNumberId:'201'},now),[]);
 assert.deepEqual(authorizedMessages(row,{businessAccountId:'101',phoneNumberId:'200'},now),[]);
 assert.deepEqual(authorizedMessages(row,{businessAccountId:'100',phoneNumberId:'200'},now+40*3600000),[]);
});
test('email dispatch uses fixed HTTPS provider and verifies acceptance',async()=>{
 const settings={enabled:true,transport:'resend',apiKey:'dummy',fromEmail:'sender@example.com',fromName:'Sample ISP'};
 const request={settings,to:'test@example.com',subject:'Test message',text:'Sample only'};
 const accepted=await sendTenantEmail({...request,httpPost:async(url,opts)=>{
  assert.equal(url,'https://api.resend.com/emails');assert.equal(opts.body.from,'Sample ISP <sender@example.com>');assert.deepEqual(opts.body.to,['test@example.com']);return {id:'local-fixture-id'};
 }});
 assert.equal(accepted.status,'accepted');
 const mustNotSend=()=>{throw new Error('unexpected dispatch')};
 await assert.rejects(sendTenantEmail({...request,to:'test@example.com,other@example.com',httpPost:mustNotSend}),/Valid recipient/);
 await assert.rejects(sendTenantEmail({...request,settings:{...settings,transport:'smtp'},httpPost:mustNotSend}),/verified HTTPS/);
 await assert.rejects(sendTenantEmail({...request,httpPost:async()=>({})}),/not confirm/);
 await assert.rejects(sendWhatsAppMessage({phoneNumberId:'1234',accessToken:'dummy',to:'254700000000',body:'test',httpPost:async()=>({})}),/not confirm/);
});
test('new provider secrets are write-only and blank values preserve existing credentials',()=>{
 const input=sanitizeSmsSettingsInput({email:{transport:'resend',apiKey:'fixture-email-key'},whatsapp:{appSecret:'fixture-app-secret'}});
 assert.equal(input['email.apiKey'],'fixture-email-key');assert.equal(input['whatsapp.appSecret'],'fixture-app-secret');
 const serialized=serializeSmsSettings({email:{apiKey:'fixture-email-key',transport:'resend'},whatsapp:{appSecret:'fixture-app-secret'}});
 assert.equal(serialized.email.apiKeyConfigured,true);assert.equal(serialized.whatsapp.appSecretConfigured,true);
 assert.doesNotMatch(JSON.stringify(serialized),/fixture-email-key|fixture-app-secret/);
 assert.equal(Object.hasOwn(sanitizeSmsSettingsInput({email:{apiKey:''}}),'email.apiKey'),false);
});
test('invoice rounding explicitly distinguishes exclusive and inclusive tax',async()=>{
 const Invoice=require('../models/Invoice');
 const id='aaaaaaaaaaaaaaaaaaaaaaaa';
 const invoice=new Invoice({tenantId:id,customer:id,plan:id,dueDate:new Date(),lineItems:[{description:'Sample',quantity:3,unitPrice:33.335}],discountTotal:10,taxTotal:14.4,taxBreakdown:{pricingMode:'exclusive'}});
 await invoice.validate();assert.equal(invoice.total,104.41);
 invoice.taxBreakdown.pricingMode='inclusive';await invoice.validate();assert.equal(invoice.total,90.01);
});
