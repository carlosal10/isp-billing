'use strict';
// A controlled preparation operation for precisely one existing assignment.
// Never rename, enable, delete, or disconnect any RouterOS object here; the
// operator performs and verifies the reversible local backup under a separate
// cutover approval. This endpoint refuses a still-online/local username.
const {isIPv4}=require('node:net');
const {createManagedRadiusReader}=require('./managedRadiusRouterReads');
const ID=/^[a-f0-9]{24}$/;
const USER=/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/;
const PASS=/^[A-Za-z0-9!@#%&*+=_.?~-]{8,128}$/;
const MAC=/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i;
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const yes=v=>v===true||['yes','true'].includes(v);
const id=v=>String(v||'');
const backupName=assignmentId=>'sb-recovery-'+assignmentId;
async function verifyRecovery({a,assignmentId,tenantId,command,strict=false}){
 const read=createManagedRadiusReader(command,{tenantId,routerId:a.routerId});
 const props='=.proplist=.id,name,disabled,service,profile,comment,caller-id,local-address,remote-address';
 const original=await read('the original local account','/ppp/secret/print',[props,'?name='+a.username]);
 const backup=await read('the disabled recovery account','/ppp/secret/print',[props,'?name='+backupName(assignmentId)]);
 const active=await read('the current session','/ppp/active/print',['=.proplist=name,service','?name='+a.username]);
 if(![original,backup,active].every(Array.isArray)||original.some(r=>r.name===a.username)||active.some(r=>r.name===a.username)||backup.length!==1||(strict&&(original.length!==0||active.length!==0)))throw fail(409,'Exact suspended recovery account and absent original/session must be verified');
 const row=backup[0];
 const owned=a.provisioningMode==='link'?row['.id']===a.linkedAccount?.routerId:row.comment==='billing-assignment:'+assignmentId;
 if(!owned||row.name!==backupName(assignmentId)||!yes(row.disabled)||row.profile!==a.pppProfile||row.service!=='pppoe')throw fail(409,'Recovery account ownership, profile or disabled state differs');
 const caller=String(row['caller-id']||''),remote=String(row['remote-address']||''),local=String(row['local-address']||'');
 if((caller&&!MAC.test(caller))||(remote&&!isIPv4(remote))||local)throw fail(409,'Custom PPP addressing or caller ID needs separate compatibility review');
 if(a.macAddress&&a.macAddress.toUpperCase()!==caller.toUpperCase()||a.ipAddress&&a.ipAddress!==remote)throw fail(409,'Assignment and backup addressing do not match');
 return {row,caller,remote};
}
async function prepare({tenantId,assignmentId,radiusServerId,password,confirmAssignmentId,adminId},{env=process.env,Assignment,Customer,RadiusServer,Binding,Operation,Router:RouterModel,sourceCheck,send,transaction,encrypt,audit}={}){
 if(env.MANAGED_RADIUS_SYNC_ENABLED!=='true'||env.MANAGED_RADIUS_MIGRATION_ENABLED!=='true')throw fail(404,'Controlled RADIUS migration disabled');
 if(![tenantId,assignmentId,radiusServerId,adminId].every(v=>typeof v==='string'&&ID.test(v))||confirmAssignmentId!==assignmentId||typeof password!=='string'||!PASS.test(password))throw fail(400,'Confirm exact assignment and provide its supported existing PPPoE password');
 const A=Assignment||require('../models/NetworkAssignment'),C=Customer||require('../models/customers'),S=RadiusServer||require('../models/RadiusServer'),B=Binding||require('../models/ManagedRadiusBinding');
 const transact=transaction||require('./financialTransaction').financialTransaction,seal=encrypt||require('../security/fieldEncryption').encryptField;
 const check=sourceCheck||require('./managedRadiusSnapshotService').approvedSource;
 const command=send||require('../utils/mikrotikConnectionManager').sendCommand;
 const log=audit||((doc)=>require('../models/AuditLog').create(doc));
 const O=Operation||require('../models/NetworkOperation');
 const a=await A.findOne({_id:assignmentId,tenantId,accessType:'pppoe',authenticationMode:'local',status:{$ne:'released'},desiredState:{$ne:'absent'}}).lean();
 if(!a||!USER.test(a.username||'')||!a.pppProfile||a.fupPolicyId)throw fail(409,'Existing PPPoE identity, profile or FUP policy needs compatibility review');
 if(await O.exists({tenantId,assignmentId,status:{$in:['pending','processing']}}))throw fail(409,'Existing local network operation must be resolved before migration');
 if(await B.exists({tenantId,routerId:a.routerId,revokedAt:null}))throw fail(409,'An existing gateway binding requires a separately approved cohort extension');
 const radius=await S.findOne({_id:radiusServerId,tenantId,enabled:true,protocol:'udp',connectionMode:'wireguard',authenticationPort:1812,accountingPort:1813}).lean();
 if(!radius)throw fail(409,'Approved private RADIUS server required');
 const legacy=require('./managedWireGuardRelay').staticBinding(tenantId,a.routerId,env);
 const hub=legacy?env.MANAGED_RADIUS_LEGACY_HUB_IP:env.WG_MANAGED_TUNNEL_HUB_IP;
 if(!hub||radius.host!==hub||(radius.managedRouterId&&String(radius.managedRouterId)!==String(a.routerId)))throw fail(409,'RADIUS server must use the exact approved private gateway address');
 const Router=RouterModel||require('../models/MikrotikConnection');
 const router=await Router.findOne({_id:a.routerId,tenant:tenantId}).select('host').lean();
 if(!router||!await check({tenantId,routerId:a.routerId,sourceIp:router.host},{env}))throw fail(409,'Router must have an approved private gateway binding');
 const {row,caller,remote}=await verifyRecovery({a,assignmentId,tenantId,command});
 return transact(async()=>{
  const customer=await C.findOneAndUpdate({_id:a.customerId,tenantId,status:{$ne:'archived'}},{$inc:{__v:1}});
  if(!customer)throw fail(409,'Customer no longer available');
  const changed=await A.findOneAndUpdate({_id:assignmentId,tenantId,routerId:a.routerId,authenticationMode:'local',accessRevision:a.accessRevision,credentialVersion:a.credentialVersion,username:a.username},{$set:{
   authenticationMode:'radius',radiusServerId,provisioningPassword:seal(password),pppProfile:row.profile,
   macAddress:caller?caller.toUpperCase():null,ipAddress:remote||null,
   // Leave billing/manual state exactly as requested. No synthetic payment or
   // enabled local fallback is created by the migration preparation.
   observedState:'unknown',status:'provisioning',lastSynchronizedAt:null,
   radiusMigration:{backupName:row.name,originalRouterObjectId:row['.id'],originalProfile:row.profile,originalCallerId:caller,originalRemoteAddress:remote,preparedAt:new Date(),preparedBy:adminId},
  },$inc:{accessRevision:1,credentialVersion:1}},{new:true});
  if(!changed)throw fail(409,'Assignment changed; no conversion committed');
  await log({tenantId,actor:adminId,action:'managed-radius.migration.prepare',payload:{assignmentId,routerId:a.routerId,radiusServerId,recoveryBackup:row.name}});
  return {assignmentId,routerId:id(a.routerId),backupName:row.name,authorizationEnabled:false};
 });
}
module.exports={prepare,backupName,verifyRecovery};

// Read-only emergency recovery plan. Accounting forwarding failure alone is
// not a reason to restore local authentication. This never modifies a router,
// changes billing, releases a RADIUS binding or reveals stored passwords.
async function recoveryPlan({tenantId,assignmentId},{Assignment,Customer,entitlements,now=Date.now}={}){
 if(![tenantId,assignmentId].every(v=>typeof v==='string'&&ID.test(v)))throw fail(400,'Select exact assignment');
 const A=Assignment||require('../models/NetworkAssignment');
 const C=Customer||require('../models/customers');
 const paid=entitlements||require('./settledInvoiceEntitlementService').settledInvoiceEntitlements;
 const a=await A.findOne({_id:assignmentId,tenantId,accessType:'pppoe',authenticationMode:'radius',status:{$ne:'released'}}).select('username customerId manualState billingState fup radiusMigration desiredState').lean();
 if(!a?.radiusMigration?.backupName||a.radiusMigration.backupName!==backupName(assignmentId))throw fail(409,'No exact recoverable local backup recorded');
 const c=await C.findOne({_id:a.customerId,tenantId}).select('status expiryDate').lean();
 const rows=c?await paid({tenantId,customerId:c._id}):[];
 const until=Math.min(+new Date(c?.expiryDate),Math.max(0,...rows.map(r=>+new Date(r.expiryDate))));
 const eligible=c?.status==='active'&&Number.isFinite(until)&&until>now()&&a.manualState==='present'&&a.desiredState==='present'&&a.billingState==='allowed'&&(a.fup?.desired||'normal')==='normal';
 return {assignmentId,username:a.username,backupName:a.radiusMigration.backupName,profile:a.radiusMigration.originalProfile,
  eligibleForManualRecovery:Boolean(eligible),paidThrough:eligible?new Date(until):null,
  status:eligible?'approval-and-router-verification-required':'leave-recovery-account-disabled',
  notice:'Manual recovery requires explicit approval and exact router verification; never automatically enable a local account when accounting or RADIUS is unavailable.'};
}
module.exports.recoveryPlan=recoveryPlan;
