'use strict';
// Payment changes must update approved RADIUS assignments even when the
// general network job worker is disabled. No RouterOS or gateway calls run
// inside the financial transaction.
const id=v=>String(v||'');
function enabled(env=process.env){return env.MANAGED_RADIUS_SYNC_ENABLED==='true';}
function desired(assignment,allowed){
  if(assignment.desiredState==='absent'||assignment.status==='released')return 'absent';
  return assignment.manualState==='suspended'||!allowed?'suspended':'present';
}
async function findApproved(a,{env=process.env,Binding}={}){
  if(!enabled(env)||a.authenticationMode!=='radius'||a.accessType!=='pppoe')return null;
  const B=Binding||require('../models/ManagedRadiusBinding');
  return B.findOne({tenantId:a.tenantId,routerId:a.routerId,radiusServerId:a.radiusServerId,enabled:true,revokedAt:null,approvedAssignmentIds:a._id});
}
async function markDirty(a,{env=process.env,Binding,wake,afterCommit}={}){
  if(!enabled(env)||a.authenticationMode!=='radius'||a.accessType!=='pppoe')return false;
  const B=Binding||require('../models/ManagedRadiusBinding');
  const binding=await findApproved(a,{env,Binding:B});
  if(!binding||!id(binding.approvedBy))return false;
  const result=await B.updateOne({_id:binding._id,enabled:true,revokedAt:null,approvedAssignmentIds:a._id},{$inc:{desiredGeneration:1}});
  if(result.modifiedCount!==1)throw Error('Managed RADIUS binding changed');
  const notify=wake||require('./managedRadiusWake').notify;
  const register=afterCommit||require('./financialTransaction').afterCommit;
  if(!register(()=>notify(id(binding._id))))throw Error('Managed RADIUS mutation requires a transaction');
  return true;
}
async function synchronize(customer,{env=process.env,Binding,Assignment,now=Date.now}={}){
  if(!enabled(env)||!customer)return [];
  const B=Binding||require('../models/ManagedRadiusBinding');
  const A=Assignment||require('../models/NetworkAssignment');
  const assignments=await A.find({tenantId:customer.tenantId,customerId:customer._id,authenticationMode:'radius',accessType:'pppoe',status:{$ne:'released'},desiredState:{$ne:'absent'}});
  const dirty=[];
  for(const a of assignments){
    const binding=await B.findOne({tenantId:customer.tenantId,routerId:a.routerId,radiusServerId:a.radiusServerId,enabled:true,revokedAt:null,approvedAssignmentIds:a._id});
    if(!binding||!id(binding.approvedBy))continue;
    const allowed=customer.status==='active'&&+new Date(customer.expiryDate)>now();
    const next=desired(a,allowed);
    if(a.billingState!==(allowed?'allowed':'blocked')||a.desiredState!==next){
      // Manual suspension remains independently authoritative. An approved
      // renewal cannot undo a technician's explicit suspension.
      a.manualState=a.manualState||'present';a.billingState=allowed?'allowed':'blocked';
      a.desiredState=next;a.accessRevision=(a.accessRevision||0)+1;
      a.status='provisioning';await a.save();
    }
    // Even unchanged desired state can carry a new, paid service expiry.
    // Persist that intent before commit; do not acknowledge it until the
    // gateway has imported the matching generation.
    const changed=await B.updateOne({_id:binding._id,enabled:true,revokedAt:null,approvedAssignmentIds:a._id},{$inc:{desiredGeneration:1}});
    if(changed.modifiedCount!==1)throw Error('Managed RADIUS binding changed during payment synchronization');
    dirty.push(id(binding._id));
  }
  return [...new Set(dirty)];
}
async function expireApproved(binding,now,{Assignment,Customer}={}){
 const A=Assignment||require('../models/NetworkAssignment'),C=Customer||require('../models/customers');
 const rows=await A.find({_id:{$in:binding.approvedAssignmentIds},tenantId:binding.tenantId,routerId:binding.routerId,radiusServerId:binding.radiusServerId,authenticationMode:'radius',accessType:'pppoe',billingState:'allowed',status:{$ne:'released'},desiredState:{$ne:'absent'}});
 let changed=false;
 for(const a of rows){
   const customer=await C.findOneAndUpdate({_id:a.customerId,tenantId:binding.tenantId,status:'active',expiryDate:{$lte:new Date(now)}},{$set:{status:'inactive'}},{new:true});
   if(!customer)continue;
   a.billingState='blocked';a.desiredState='suspended';a.status='provisioning';a.accessRevision=(a.accessRevision||0)+1;await a.save();changed=true;
 }
 return changed;
}
module.exports={enabled,desired,synchronize,findApproved,markDirty,expireApproved};
