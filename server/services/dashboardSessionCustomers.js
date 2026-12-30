'use strict';
const mongoose=require('mongoose');
const {isIP}=require('node:net');
const MAX_SESSIONS=50,SOURCES=new Set(['PPPoE','Hotspot','Static']);
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
function parseSessions(sessions){
 if(!Array.isArray(sessions)||sessions.length>MAX_SESSIONS)throw fail('Supply at most 50 session identities.');
 return sessions.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||!SOURCES.has(item.source)||typeof item.account!=='string'||item.account.length>128||/[\u0000-\u001f\u007f]/.test(item.account)||(item.ip!=null&&(typeof item.ip!=='string'||!isIP(item.ip))))throw fail('Invalid session identity.');
  return {source:item.source,account:item.account,ip:item.source==='Static'?item.ip||null:null};
 });
}
async function dashboardSessionCustomers(tenantId,input,{Customer}={}){
 if(!mongoose.isObjectIdOrHexString(tenantId))throw fail('Tenant scope required.',403);
 const sessions=parseSessions(input);if(!sessions.length)return {items:[],partial:false};
 const C=Customer||require('../models/customers'),names=[...new Set(sessions.map(s=>s.account).filter(Boolean))],ips=[...new Set(sessions.map(s=>s.ip).filter(Boolean))];
 const scope={tenantId,status:{$nin:['archived','anonymized']},'privacyProfile.isAnonymized':{$ne:true}};
 async function find(field,values,cap){if(!values.length)return [];return C.find({...scope,[field]:{$in:values}}).select('_id accountNumber accountAliases name phone status plan connectionType staticConfig.ip').limit(cap).maxTimeMS(5000).populate({path:'plan',select:'name',match:{tenantId}}).lean();}
 const [accounts,aliases,staticRows]=await Promise.all([find('accountNumber',names,MAX_SESSIONS),find('accountAliases',names,MAX_SESSIONS*2+1),find('staticConfig.ip',ips,MAX_SESSIONS)]);
 const canonical=new Map(accounts.map(row=>[row.accountNumber,row])),byIp=new Map(staticRows.map(row=>[row.staticConfig?.ip,row])),byAlias=new Map();
 const aliasOverflow=aliases.length>MAX_SESSIONS*2;let partial=aliasOverflow;
 if(!aliasOverflow)for(const row of aliases)for(const alias of row.accountAliases||[]){
  if(!names.includes(alias))continue;
  if(byAlias.has(alias)&&String(byAlias.get(alias)?._id)!==String(row._id)){byAlias.set(alias,null);partial=true;}else if(!byAlias.has(alias))byAlias.set(alias,row);
 }
 const items=sessions.map(session=>{
  if(session.account&&(aliasOverflow||(byAlias.has(session.account)&&byAlias.get(session.account)===null)))return null;
  const matches=[canonical.get(session.account),byAlias.get(session.account),byIp.get(session.ip)].filter(row=>row?.connectionType===session.source.toLowerCase());
  const distinct=new Set(matches.map(row=>String(row._id))).size;if(distinct!==1){if(distinct>1)partial=true;return null;}
  const c=matches[0];return {accountNumber:c.accountNumber,name:c.name,phone:c.phone,status:c.status,plan:c.plan||null};
 });
 return {items,partial};
}
module.exports={dashboardSessionCustomers,parseSessions,MAX_SESSIONS};
