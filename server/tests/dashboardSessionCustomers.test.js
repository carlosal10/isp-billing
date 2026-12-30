'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {dashboardSessionCustomers,parseSessions}=require('../services/dashboardSessionCustomers');
const tenant='a'.repeat(24),identity=(account,source='PPPoE',ip=null)=>({account,source,ip});
test('minimal exact metadata and no ambiguity or cross-service guesses',async()=>{
 const row=(id,accountNumber,connectionType,extra={})=>({_id:id,accountNumber,connectionType,name:id,phone:'fixture',...extra});
 const records={accountNumber:[row('first','account','pppoe'),row('wrong','wrong-type','hotspot')],accountAliases:[row('second','new','pppoe',{accountAliases:['old']}),row('collision1','c1','pppoe',{accountAliases:['ambiguous']}),row('collision2','c2','pppoe',{accountAliases:['ambiguous']})],'staticConfig.ip':[row('static','static-account','static',{staticConfig:{ip:'192.0.2.1'}})]};
 const C={find(filter){assert.equal(filter.tenantId,tenant);const chain={select(s){assert.equal(s.includes('portalProfile'),false);return chain;},limit(n){assert.ok(n<=101);return chain;},maxTimeMS(n){assert.equal(n,5000);return chain;},populate(o){assert.deepEqual(o.match,{tenantId:tenant});return chain;},lean:async()=>records[Object.keys(filter).find(k=>filter[k]?.$in)]||[]};return chain;}};
 const r=await dashboardSessionCustomers(tenant,[identity('account'),identity('old'),identity('ambiguous'),identity('unknown'),identity('queue','Static','192.0.2.1'),identity('wrong-type')],{Customer:C});
 assert.deepEqual(r.items.map(c=>c?.accountNumber||null),['account','new',null,null,'static-account',null]);assert.equal(r.partial,true);assert.equal(r.items[1].accountAliases,undefined);
});
test('reject invalid scope and oversized or malformed identity batches',async()=>{
 for(const input of [null,{},Array.from({length:51},()=>identity('x')),[identity('x'.repeat(129))],[identity({$ne:''})],[identity('x','Static','invalid')],[identity('x\n')],[identity('x','unknown')]])assert.throws(()=>parseSessions(input),{statusCode:400});
 await assert.rejects(dashboardSessionCustomers(null,[]),{statusCode:403});assert.deepEqual(await dashboardSessionCustomers(tenant,[]),{items:[],partial:false});
});
