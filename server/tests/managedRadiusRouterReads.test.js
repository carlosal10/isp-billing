'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createManagedRadiusReader}=require('../services/managedRadiusRouterReads');
test('shared verification budget cannot be exceeded across a cohort',async()=>{
 let time=0;const called=[];
 const reader=createManagedRadiusReader(async(path,words,options)=>{called.push(options.timeoutMs);time+=options.timeoutMs;return []},{tenantId:'tenant',routerId:'router'},{now:()=>time});
 for(let i=0;i<3;i++)await reader('session','/ppp/active/print',['?name=x']);
 await assert.rejects(reader('session','/ppp/active/print',['?name=x']),e=>e.statusCode===503&&/budget expired/.test(e.message));
 assert.deepEqual(called,[15000,15000,15000]);
});
