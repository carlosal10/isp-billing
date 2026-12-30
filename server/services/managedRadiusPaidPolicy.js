'use strict';
// Internal compiler only. Do not publish this credential-bearing inventory
// through the legacy tenant rlm_rest API. Transport/activation/ack and CoA
// are separate acceptance gates before real accounts may be migrated.
const {isIPv4}=require('node:net');
const {LEGACY_PASSWORD,normalizeMac}=require('./managedRadiusLegacyReview');
const ID=/^[a-f0-9]{24}$/;
const USER=/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/;
const PASSWORD=/^[A-Za-z0-9!@#%&*+=_.?~-]{8,128}$/;
const PROFILE=/^[A-Za-z0-9][A-Za-z0-9_. -]{0,63}$/;
const MAC=/^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i;
const RATE=/^[1-9][0-9]{0,8}[kKMGT]?\/[1-9][0-9]{0,8}[kKMGT]?$/;
const id=v=>String(v||'');
const same=(a,b)=>id(a)===id(b);
const privateIPv4=v=>typeof v==='string'&&isIPv4(v)&&(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v));
function eligibleTerms({assignment:a,customer:c,plan:p,entitlements,binding,now=Date.now()}){
  if(!binding||binding.enabled!==true||![binding.tenantId,binding.routerId,binding.radiusServerId].every(v=>ID.test(id(v))))return null;
  if(!a||a.authenticationMode!=='radius'||a.accessType!=='pppoe'||!same(a.tenantId,binding.tenantId)||!same(a.routerId,binding.routerId)||!same(a.radiusServerId,binding.radiusServerId)||!['active','provisioning'].includes(a.status)||a.desiredState!=='present'||a.manualState==='suspended'||a.billingState!=='allowed'||(a.fup?.desired||'normal')!=='normal')return null;
  if(!c||!same(c._id,a.customerId)||!same(c.tenantId,binding.tenantId)||c.connectionType!=='pppoe'||c.status!=='active'||c.privacyProfile?.isAnonymized===true)return null;
  if(!p||!same(p.tenantId,binding.tenantId)||!same(p._id,c.plan)||(a.profileId&&!same(a.profileId,p._id)))return null;
  const paidExpiry=(Array.isArray(entitlements)?entitlements:[]).reduce((latest,e)=>{const t=+new Date(e.expiryDate);return Number.isFinite(t)?Math.max(latest,t):latest;},0);
  const end=Math.min(paidExpiry,+new Date(c.expiryDate),now+366*86400000);
  if(!Number.isFinite(end)||Math.floor(end/1000)<=Math.floor(now/1000))return null;
  if(a.macAddress&&!MAC.test(a.macAddress))return null;
  if(typeof a.username!=='string'||!USER.test(a.username)||typeof a.pppProfile!=='string'||!PROFILE.test(a.pppProfile)||typeof p.rateLimit!=='string'||!RATE.test(p.rateLimit)||a.ipAddress&&!privateIPv4(a.ipAddress))return null;
  return {tenantId:id(binding.tenantId),routerId:id(binding.routerId),username:a.username,profile:a.pppProfile,rateLimit:p.rateLimit,validUntil:Math.floor(end/1000),enabled:true,ipAddress:a.ipAddress||null,...(a.macAddress?{callerId:a.macAddress.toUpperCase()}: {})};
}
function eligibility(args){
  const terms=eligibleTerms(args);
  if(!terms)return null;
  const {assignment:a,decrypt}=args;
  // Never fall back to plaintext, a malformed encrypted credential, or the
  // legacy local-secret lookup. Only a reviewed, encrypted RADIUS assignment.
  if(typeof a.provisioningPassword!=='string'||!a.provisioningPassword.startsWith('enc:v1:'))return null;
  let password;
  try{password=decrypt(a.provisioningPassword);}catch{return null;}
  if(typeof password!=='string')return null;
  if(PASSWORD.test(password))return {...terms,password};
  // Existing, explicitly approved short credentials only; never use a short
  // password for new accounts, unbound assignments, or another NAS/MAC.
  const l=a.radiusMigration?.legacyCredential,b=args.binding,now=args.now??Date.now();
  const approvedAt=+new Date(l?.approvedAt),reviewDue=+new Date(l?.reviewDueAt);
  if(!LEGACY_PASSWORD.test(password)||!l||!ID.test(id(l.approvedBy))||!ID.test(id(l.bindingId))||!same(l.bindingId,b._id)||!Array.isArray(b.approvedAssignmentIds)||!b.approvedAssignmentIds.some(v=>same(v,a._id))||!l.approvedAt||!l.reviewDueAt||!Number.isFinite(approvedAt)||approvedAt>now||!Number.isFinite(reviewDue)||reviewDue<=approvedAt||!normalizeMac(l.callerId)||normalizeMac(l.callerId)!==terms.callerId||!a.radiusMigration?.backupName||!a.radiusMigration?.originalRouterObjectId)return null;
  // Review due is an operational cue, not a silent cutoff of paid service.
  return {...terms,password,legacyCredential:true};
}

function compilePaidPolicy({fixtures,now=Date.now(),leaseSeconds=21600,decrypt}){
  if(!Number.isFinite(now)||!Number.isInteger(leaseSeconds)||leaseSeconds<60||leaseSeconds>86400||!Array.isArray(fixtures)||fixtures.length>4096||typeof decrypt!=='function')throw new Error('Invalid policy compilation request');
  const accounts=[],identities=new Set();
  for(const f of fixtures){
    const a=f.assignment,b=f.binding;
    // Duplicate usernames on the same authorized router are ambiguous, even
    // when one record is currently inactive. A snapshot must not pick a winner.
    if(a&&b&&b.enabled===true&&same(a.tenantId,b.tenantId)&&same(a.routerId,b.routerId)&&same(a.radiusServerId,b.radiusServerId)&&a.authenticationMode==='radius'&&a.accessType==='pppoe'&&a.status!=='released'){
      const key=id(b.tenantId)+':'+id(b.routerId)+':'+a.username;
      if(identities.has(key))throw new Error('Ambiguous RADIUS account on router');
      identities.add(key);
    }
    const account=eligibility({...f,now,decrypt});
    if(account)accounts.push(account);
  }
  return {version:1,mode:'billing',issuedAt:Math.floor(now/1000),expiresAt:Math.floor(now/1000)+leaseSeconds,accounts};
}

// Only an internal caller holding a separately verified and platform-approved
// binding may request the inventory. This function does not open an HTTP route,
// does not mutate an assignment or issue a RADIUS accept/CoA itself.
async function loadPaidRouterPolicy(binding,{now=Date.now(),leaseSeconds=21600}={},deps={}){
  if(!binding||binding.enabled!==true||![binding.tenantId,binding.routerId,binding.radiusServerId].every(v=>ID.test(id(v))))throw new Error('Invalid approved NAS binding');
  const A=deps.Assignment||require('../models/NetworkAssignment');
  const C=deps.Customer||require('../models/customers');
  const P=deps.Plan||require('../models/plan');
  const R=deps.Router||require('../models/MikrotikConnection');
  const S=deps.RadiusServer||require('../models/RadiusServer');
  const verified=deps.entitlements||require('./settledInvoiceEntitlementService').settledInvoiceEntitlements;
  const decrypt=deps.decrypt||require('../security/fieldEncryption').decryptField;
  const {tenantId,routerId,radiusServerId}=binding;
  if(!await R.exists({_id:routerId,tenant:tenantId})||!await S.exists({_id:radiusServerId,tenantId,enabled:true}))throw new Error('Approved NAS or RADIUS server no longer exists');
  const scope=Array.isArray(binding.approvedAssignmentIds)?{_id:{$in:binding.approvedAssignmentIds}}:{};
  const rows=await A.find({tenantId,routerId,radiusServerId,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'},...scope}).select('+provisioningPassword').limit(4097).lean();
  if(rows.length>4096)throw new Error('Authorization capacity exceeded');
  const fixtures=[];
  for(const assignment of rows){
    const customer=await C.findOne({_id:assignment.customerId,tenantId}).lean();
    const plan=customer?.plan?await P.findOne({_id:customer.plan,tenantId}).lean():null;
    const entitlements=customer?await verified({tenantId,customerId:customer._id}):[];
    fixtures.push({assignment,customer,plan,entitlements,binding});
  }
  return compilePaidPolicy({fixtures,now,leaseSeconds,decrypt});
}
module.exports={eligibleTerms,eligibility,compilePaidPolicy,loadPaidRouterPolicy};
