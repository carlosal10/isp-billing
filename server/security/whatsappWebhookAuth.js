'use strict';
const crypto=require('crypto');
function equalToken(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
}
function verifySignature(raw,signature,secret){
  return Buffer.isBuffer(raw)&&typeof signature==='string'&&/^sha256=[a-f0-9]{64}$/i.test(signature)&&typeof secret==='string'&&secret.length>=16&&equalToken(signature.toLowerCase(),'sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex'));
}
function authorizedMessages(body,settings,now=Date.now()){
  if(body?.object!=='whatsapp_business_account'||!settings?.businessAccountId||!settings?.phoneNumberId)return [];
  const result=[];
  for(const entry of Array.isArray(body.entry)?body.entry:[]){
    if(String(entry.id)!==String(settings.businessAccountId))continue;
    for(const change of Array.isArray(entry.changes)?entry.changes:[]){
      if(change.field!=='messages'||change.value?.messaging_product!=='whatsapp'||String(change.value?.metadata?.phone_number_id)!==String(settings.phoneNumberId))continue;
      for(const msg of Array.isArray(change.value.messages)?change.value.messages:[]){
        const time=Number(msg.timestamp)*1000;
        if(msg.type==='text'&&typeof msg.id==='string'&&msg.id.length<=512&&msg.id&&/^\d{7,15}$/.test(String(msg.from))&&typeof msg.text?.body==='string'&&Number.isFinite(time)&&time>=now-36*3600000&&time<=now+300000)result.push(msg);
      }
    }
  }
  return result.slice(0,100);
}
module.exports={equalToken,verifySignature,authorizedMessages};
