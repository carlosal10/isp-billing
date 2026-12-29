'use strict';
const mongoose = require('mongoose');
const { AsyncLocalStorage } = require('node:async_hooks');
// Propagate the session to every query, save, aggregate, and insertMany in the unit of work.
mongoose.set('transactionAsyncLocalStorage', true);
const scope = new AsyncLocalStorage();
async function financialTransaction(work) {
  if (scope.getStore()) return work();
  const committed=await mongoose.connection.transaction(async () => {
    // A fresh callback list is allocated on every transaction retry. Only
    // the successful commit's callbacks will execute; external side effects
    // must never execute within the database transaction.
    const callbacks=[];
    const result=await scope.run({callbacks},work);
    return {result,callbacks};
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  for(const callback of committed.callbacks){
    try{await callback();}catch{console.warn('Post-commit notification remains unconfirmed');}
  }
  return committed.result;
}
function afterCommit(callback){
  const active=scope.getStore();
  if(!active||typeof callback!=='function')return false;
  active.callbacks.push(callback);return true;
}
const transactional = (work) => (...args) => financialTransaction(() => work(...args));
module.exports = { financialTransaction, transactional, afterCommit };
