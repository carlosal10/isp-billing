'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const {financialTransaction,afterCommit}=require('../services/financialTransaction');
test('hooks run only once after successful transaction retry and nested work',async()=>{
 const original=mongoose.connection.transaction;const seen=[];
 try{
  mongoose.connection.transaction=async work=>{
   await work(); // simulate driver retry (first attempt did not commit)
   const result=await work();seen.push('committed');return result;
  };
  const value=await financialTransaction(async()=>{
   assert.equal(afterCommit(()=>seen.push('wake')),true);
   await financialTransaction(async()=>{assert.equal(afterCommit(()=>seen.push('nested')),true)});
   return 42;
  });
  assert.equal(value,42);assert.deepEqual(seen,['committed','wake','nested']);
 }finally{mongoose.connection.transaction=original}
});
test('failed transaction never sends and callback failure cannot roll back committed result',async()=>{
 const original=mongoose.connection.transaction;let notified=0;
 try{
  mongoose.connection.transaction=async work=>{await work();throw Error('aborted')};
  await assert.rejects(financialTransaction(async()=>{afterCommit(()=>notified++)}));
  assert.equal(notified,0);
  mongoose.connection.transaction=async work=>work();
  assert.equal(await financialTransaction(async()=>{afterCommit(()=>{throw Error('wake failed')});return 'committed'}),'committed');
  assert.equal(afterCommit(()=>notified++),false);
 }finally{mongoose.connection.transaction=original}
});
