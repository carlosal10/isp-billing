'use strict';
// Kenyan mobile numbering: 07xx and 01xx, represented in E.164 digits.
function normalizeKenyanMobile(input){
  if(typeof input!=='string'&&typeof input!=='number')return null;
  if(typeof input==='number'&&!Number.isSafeInteger(input))return null;
  const raw=String(input).trim();
  if(!/^\+?[\d -]+$/.test(raw))return null;
  let digits=raw.replace(/[ +\-]/g,'');
  if(/^0?[17]\d{8}$/.test(digits))digits='254'+digits.slice(-9);
  return /^254[17]\d{8}$/.test(digits)?digits:null;
}
module.exports={normalizeKenyanMobile};
