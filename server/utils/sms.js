'use strict';
const axios=require('axios');
const qs=require('querystring');
const SmsSettings=require('../models/SmsSettings');
const {decryptSmsSettings}=require('../security/fieldEncryption');
const {smsEndpoint}=require('../security/providerDestinations');
const {sendAdvantaSms,sendCelcomSms,sendHostPinnacleSms}=require('../services/omnichannelMessagingService');
const PROVIDERS=['twilio','africastalking','textsms','advanta','celcom','hostpinnacle'];
const has=(...values)=>values.every(v=>typeof v==='string'&&v.trim());

function tenantCredentials(provider,settings,tenantId,env=process.env){
  const row=settings?.[provider]||{},sender=settings?.senderId;
  if(provider==='twilio'&&has(row.accountSid,row.authToken,row.from||sender))return {...row,from:row.from||sender};
  if(provider==='africastalking'&&has(row.apiKey,row.username))return {...row,from:row.from||sender,sandbox:row.useSandbox===true||row.username.toLowerCase()==='sandbox'};
  if(provider==='textsms'&&has(row.apiKey,row.partnerId,row.sender||sender))return {...row,sender:row.sender||sender,baseUrl:smsEndpoint(provider,row.baseUrl)};
  if(['advanta','celcom'].includes(provider)&&has(row.apiKey,row.partnerId,row.shortcode||sender))return {...row,shortcode:row.shortcode||sender,baseUrl:smsEndpoint(provider,row.baseUrl)};
  if(provider==='hostpinnacle'&&has(row.senderId||sender)&&(has(row.apiKey)||has(row.userId,row.password)))return {...row,senderId:row.senderId||sender,baseUrl:smsEndpoint(provider,row.baseUrl)};
  // Legacy deployment defaults belong to one explicitly designated workspace.
  // Never combine a tenant credential with a platform secret.
  if(!/^[a-f\d]{24}$/i.test(env.SMS_ENV_FALLBACK_TENANT_ID||'')||String(tenantId)!==env.SMS_ENV_FALLBACK_TENANT_ID)return null;
  if(Object.entries(row).some(([k,v])=>typeof v==='string'&&v.trim()&&['accountSid','authToken','apiKey','partnerId','username','userId','password'].includes(k)))return null;
  if(provider==='twilio'&&has(env.TWILIO_ACCOUNT_SID,env.TWILIO_AUTH_TOKEN,env.TWILIO_FROM))return {accountSid:env.TWILIO_ACCOUNT_SID,authToken:env.TWILIO_AUTH_TOKEN,from:env.TWILIO_FROM};
  const atKey=env.AFRICASTALKING_API_KEY||env.AFRICA_TALKING_API_KEY,atUser=env.AFRICASTALKING_USERNAME||env.AFRICA_TALKING_USERNAME;
  if(provider==='africastalking'&&has(atKey,atUser))return {apiKey:atKey,username:atUser,from:env.AFRICASTALKING_FROM||env.AFRICA_TALKING_FROM,sandbox:String(env.AFRICASTALKING_ENV||env.AFRICA_TALKING_ENV||'').toLowerCase()==='sandbox'||atUser.toLowerCase()==='sandbox'};
  if(provider==='textsms'&&has(env.TEXTSMS_API_KEY,env.TEXTSMS_PARTNER_ID,env.TEXTSMS_SENDER))return {apiKey:env.TEXTSMS_API_KEY,partnerId:env.TEXTSMS_PARTNER_ID,sender:env.TEXTSMS_SENDER,baseUrl:smsEndpoint(provider,env.TEXTSMS_BASE_URL)};
  return null;
}
const HTTP={timeout:15000,maxRedirects:0};
async function sendViaTwilio(creds,to,body,http=axios){
  const url='https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(creds.accountSid)+'/Messages.json';
  const auth=Buffer.from(creds.accountSid+':'+creds.authToken).toString('base64');
  const res=await http.post(url,qs.stringify({From:creds.from,To:to,Body:body}),{...HTTP,headers:{Authorization:'Basic '+auth,'Content-Type':'application/x-www-form-urlencoded'}});
  if(!res.data?.sid)throw new Error('Twilio acceptance not confirmed');
  return {id:res.data.sid,provider:'twilio',status:res.data.status||'accepted'};
}
async function sendViaAfricasTalking(creds,to,body,http=axios){
  const base=creds.sandbox?'https://api.sandbox.africastalking.com':'https://api.africastalking.com';
  const payload={username:creds.username,to,message:body,bulkSMSMode:1,enqueue:1};
  if(creds.from)payload.from=creds.from;
  const res=await http.post(base+'/version1/messaging',qs.stringify(payload),{...HTTP,headers:{apiKey:creds.apiKey,'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'}});
  const rec=res.data?.SMSMessageData?.Recipients?.[0];
  if(!rec||String(rec.status||'').toLowerCase()!=='success')throw new Error('Africa’s Talking did not confirm acceptance');
  return {id:rec.messageId,provider:'africastalking',status:rec.status,cost:rec.cost};
}
async function sendViaTextSms(creds,to,body,http=axios){
  // Provider's documented POST format and per-recipient status, not HTTP 200 alone.
  const res=await http.post(smsEndpoint('textsms',creds.baseUrl),{partnerID:creds.partnerId,apikey:creds.apiKey,mobile:String(to).replace(/^\+/,''),message:body,shortcode:creds.sender},{...HTTP,headers:{'Content-Type':'application/json'}});
  const rec=res.data?.responses?.[0],code=Number(rec?.['response-code']??rec?.['respose-code']);
  if(code!==200||!rec?.messageid)throw new Error('TextSMS did not confirm acceptance');
  return {id:String(rec.messageid),provider:'textsms',status:'accepted'};
}
function normalizePhone(phone){
  if(!phone)return phone;
  const p=String(phone).trim();
  if(p.startsWith('+'))return p;
  if(p.startsWith('0'))return '+254'+p.slice(1);
  if(/^\d{12}$/.test(p)&&p.startsWith('254'))return '+'+p;
  return p;
}
const dispatchers={twilio:sendViaTwilio,africastalking:sendViaAfricasTalking,textsms:sendViaTextSms,
 advanta:(c,to,body)=>sendAdvantaSms({...c,to,body}),celcom:(c,to,body)=>sendCelcomSms({...c,to,body}),hostpinnacle:(c,to,body)=>sendHostPinnacleSms({...c,to,body})};
async function sendConfiguredSms(tenantId,settings,to,body,{env=process.env,send=dispatchers}={}){
  if(!settings?.enabled)throw new Error('SMS disabled');
  const primary=settings.primaryProvider||'twilio';
  if(!PROVIDERS.includes(primary))throw new Error('Unsupported SMS provider');
  const order=settings.fallbackEnabled?[primary,...PROVIDERS.filter(p=>p!==primary)]:[primary];
  for(const p of order){
    const creds=tenantCredentials(p,settings,tenantId,env);
    if(!creds)continue;
    // A timeout/provider error can occur after acceptance. Do not send a second
    // charged SMS via another vendor on an uncertain delivery outcome.
    try{return await send[p](creds,normalizePhone(to),body);}
    catch{throw new Error('SMS delivery not confirmed by '+p);}
  }
  throw new Error('No SMS provider configured for this workspace');
}
async function sendSms(tenantId,to,body){
  const stored=await SmsSettings.findOne({tenantId}).lean();
  return sendConfiguredSms(tenantId,decryptSmsSettings(stored),to,body);
}
module.exports={sendSms,normalizePhone,tenantCredentials,sendConfiguredSms,sendViaTextSms};
