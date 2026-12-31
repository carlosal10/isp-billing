'use strict';
// Old latest-payment expiry and name-based queue mutation are unsafe.
// Canonical entitlement remains in the billing ledger; static router changes
// require the separately reviewed exact-assignment workflow.
const {scheduleJob}=require('../utils/scheduler');
scheduleJob({name:'expireStatic',cronExpr:'*/10 * * * *',lockTtlMs:20*60*1000,allowManualRun:true,task:async()=>({deferred:true,reason:'Static access requires verified per-assignment reconciliation; no router or billing mutation.'})});
