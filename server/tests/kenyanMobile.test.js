'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeKenyanMobile}=require('../utils/kenyanMobile');
test('Kenyan 01 and 07 mobile formats normalize consistently; malformed input is rejected',()=>{
  for(const input of ['0712345678','712345678','+254 712 345 678',254712345678])assert.equal(normalizeKenyanMobile(input),'254712345678');
  for(const input of ['0112345678','112345678','+254-112-345-678',254112345678])assert.equal(normalizeKenyanMobile(input),'254112345678');
  for(const input of [null,{},'abc0712345678','+447123456789','07123','254212345678','+254+712345678',1.5])assert.equal(normalizeKenyanMobile(input),null);
});
