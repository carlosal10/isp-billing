'use strict';
const smsEndpoints=Object.freeze({
 textsms:'https://sms.textsms.co.ke/api/services/sendsms/',
 advanta:'https://quicksms.advantasms.com/api/services/sendsms/',
 celcom:'https://isms.celcomafrica.com/api/services/sendsms/',
 hostpinnacle:'https://smsportal.hostpinnacle.co.ke/SMSApi/send'
});
function smsEndpoint(provider,override){
 const expected=smsEndpoints[provider];
 if(!expected)throw Object.assign(new Error('Unsupported SMS provider endpoint'),{statusCode:400});
 if(override!=null&&String(override).trim()){
  try{
   const given=new URL(String(override).trim()),canonical=new URL(expected);
   if(given.origin===canonical.origin&&!given.username&&!given.password&&!given.search&&!given.hash&&given.pathname.replace(/\/$/,'')===canonical.pathname.replace(/\/$/,''))return expected;
  }catch{}
  throw Object.assign(new Error('Use the supported HTTPS provider endpoint'),{statusCode:400});
 }
 return expected;
}
module.exports={smsEndpoint,smsEndpoints};
