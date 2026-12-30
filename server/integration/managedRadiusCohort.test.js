'use strict';
const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {configureTestEnvironment,createTestDatabase}=require('../testing/environment');
configureTestEnvironment();
const mongoose=require('mongoose'),{randomBytes}=require('node:crypto');
const A=require('../models/NetworkAssignment'),B=require('../models/ManagedRadiusBinding'),C=require('../models/customers'),Payment=require('../models/Payment');
const Router=require('../models/MikrotikConnection'),Radius=require('../models/RadiusServer'),Audit=require('../models/AuditLog');
const finance=require('../services/billingFinanceService'),{extensionPlan,extend}=require('../services/managedRadiusCohortService');
const {tokenDigest}=require('../services/managedRadiusSnapshotService'),{loadPaidRouterPolicy}=require('../services/managedRadiusPaidPolicy');
const {encryptField,decryptField}=require('../security/fieldEncryption');
const {backupName}=require('../services/managedRadiusMigrationService');
let replica,seed;
before(async()=>{
 replica=await createTestDatabase();await mongoose.connect(process.env.MONGO_URI);
 seed=await require('../testing/seed').seedTestData();
 for(const model of Object.values(mongoose.models))await model.init();
},{timeout:180000});
after(async()=>{await mongoose.disconnect();if(replica)await replica.stop()});
test('replica-set transaction extends existing binding and verified settlement, rolls back failed audit, then compiles both paid subscribers',async()=>{
 const tenantId=seed.tenants[0]._id,plan=seed.plans[0],adminId=new mongoose.Types.ObjectId();
 const env={MANAGED_RADIUS_SYNC_ENABLED:'true',MANAGED_RADIUS_MIGRATION_ENABLED:'true',MANAGED_RADIUS_COHORT_EXTENSION_ENABLED:'true',WG_MANAGED_TUNNEL_HUB_IP:'10.77.0.1',MANAGED_RADIUS_WAKE_ENABLED:'false'};
 const now=Date.now();
 async function subscriber(account,amount){
  const customer=await C.create({tenantId,plan:plan._id,name:'Synthetic '+account,accountNumber:account,connectionType:'pppoe',networkWorkflowVersion:2});
  const invoice=await finance.issueInvoiceForPlan({tenantId,customerId:customer._id,planId:plan._id});
  const payment=await Payment.create({tenantId,customer:customer._id,plan:plan._id,invoice:invoice._id,accountNumber:account,amount,method:'manual',status:'Success',validatedAt:new Date()});
  await finance.syncPaymentFinancials({paymentId:payment._id});
  return customer;
 }
 const first=await subscriber('COHORT-FIRST',2500),second=await subscriber('COHORT-SECOND',2500),unpaid=await subscriber('COHORT-PARTIAL',1000);
 const router=await Router.create({tenant:tenantId,name:'Synthetic cohort NAS',host:'10.77.0.9',port:8728,username:'api',password:'SyntheticRouter123',connectionMode:'wireguard'});
 const radius=await Radius.create({tenantId,name:'Synthetic cohort radius',host:'10.77.0.1',connectionMode:'wireguard',sharedSecret:randomBytes(32).toString('hex'),managedRouterId:router._id});
 async function assignment(c,mode){
  return A.create({tenantId,customerId:c._id,routerId:router._id,accessType:'pppoe',authenticationMode:mode,username:c.accountNumber,pppProfile:'Basic',manualState:'present',billingState:'allowed',desiredState:'present',status:'active',provisioningMode:'link',linkedAccount:{routerId:'*14'},...(mode==='radius'?{radiusServerId:radius._id,provisioningPassword:encryptField('SyntheticFirst123')}: {})});
 }
 const prior=await assignment(first,'radius'),candidate=await assignment(second,'local'),partial=await assignment(unpaid,'local');
 const binding=await B.create({tenantId,routerId:router._id,radiusServerId:radius._id,sourceIp:router.host,approvedBy:adminId,approvedAssignmentIds:[prior._id],enabled:true,revision:3,desiredGeneration:2,issuedGeneration:2,acknowledgedRevision:3,acknowledgedGeneration:2,lastCacheAckAt:new Date(now),issuedExpiresAt:Math.floor(now/1000)+600,gatewayTokenDigest:tokenDigest(randomBytes(32).toString('base64')),policyKey:randomBytes(32).toString('base64')});
 const args={tenantId:String(tenantId),bindingId:String(binding._id),radiusServerId:String(radius._id),assignmentId:String(candidate._id)};
 const backup={'.id':'*14',name:backupName(args.assignmentId),profile:'Standard',service:'pppoe',disabled:'yes',comment:'billing-assignment:'+args.assignmentId};
 let local=[{...backup,name:candidate.username,disabled:'no'}];
 const wakes=[];
 const deps={env,sourceCheck:async()=>true,send:async(path,words)=>path==='/ppp/profile/print'?[{name:'Standard','rate-limit':plan.rateLimit}]:words.includes('?name='+backup.name)?[backup]:words.includes('?name='+candidate.username)?local:[],notify:async key=>wakes.push(key)};
 await assert.rejects(extensionPlan({...args,assignmentId:String(partial._id)},deps),e=>e.statusCode===409);
 const review=await extensionPlan(args,deps);assert.equal(review.storedProfile,'Basic');assert.equal(review.profile,'Standard');local=[];
 const input={...args,adminId:String(adminId),password:'SyntheticSecond123',confirmExistingPassword:true,confirmBindingId:args.bindingId,confirmAssignmentId:args.assignmentId,revision:review.revision,desiredGeneration:review.desiredGeneration,accessRevision:review.accessRevision,credentialVersion:review.credentialVersion,confirmUsername:review.username,confirmStoredProfile:review.storedProfile,confirmProfile:review.profile,confirmRouterObjectId:review.routerObjectId,confirmRateLimit:review.rateLimit,confirmValidUntil:review.validUntil,confirmPlanId:review.planId};
 await assert.rejects(extend(input,{...deps,audit:async()=>{throw Error('synthetic audit failure')}}),/synthetic audit failure/);
 assert.equal((await A.findById(candidate._id)).authenticationMode,'local');
 assert.deepEqual((await B.findById(binding._id)).approvedAssignmentIds.map(String),[String(prior._id)]);
 assert.deepEqual(wakes,[]);
 const result=await extend(input,deps);
 const updated=await B.findById(binding._id).lean(),changed=await A.findById(candidate._id).select('+provisioningPassword').lean();
 assert.equal(result.authorizationConfirmed,false);
 assert.equal(changed.authenticationMode,'radius');assert.equal(changed.username,candidate.username);assert.equal(changed.pppProfile,'Standard');assert.equal(changed.radiusMigration.originalProfile,'Standard');
 assert.equal(decryptField(changed.provisioningPassword),input.password);
 assert.equal(updated.desiredGeneration,3);assert.equal(updated.acknowledgedGeneration,2);
 assert.deepEqual(updated.approvedAssignmentIds.map(String),[String(prior._id),String(candidate._id)]);
 assert.equal(await Audit.countDocuments({tenantId,action:'managed-radius.cohort.extend'}),1);
 assert.deepEqual(wakes,[args.bindingId]);
 const compiled=await loadPaidRouterPolicy(updated);
 assert.deepEqual(compiled.accounts.map(a=>a.username).sort(),[prior.username,candidate.username].sort());
 // Synthetic gateway acknowledgement permits a separately reviewed third
 // paid local identity. Its unbound original local caller stays unchanged.
 const third=await subscriber('COHORT-LEGACY',2500),old=await assignment(third,'local');
 await A.updateOne({_id:old._id},{$set:{'linkedAccount.routerId':'*15'}});
 await B.updateOne({_id:binding._id},{$set:{revision:4,issuedGeneration:3,acknowledgedRevision:4,acknowledgedGeneration:3,lastCacheAckAt:new Date(),legacyCapabilityAt:new Date(),legacyCapabilityRevision:4,legacyCapabilityGeneration:3,issuedExpiresAt:Math.floor(Date.now()/1000)+600}});
 const oldArgs={...args,assignmentId:String(old._id)},marker='billing-assignment:'+oldArgs.assignmentId,mac='AA:BB:CC:DD:EE:FF';
 const oldBackup={'.id':'*15',name:backupName(oldArgs.assignmentId),profile:'Basic',service:'pppoe',disabled:'yes',comment:marker};
 let oldLocal=[{...oldBackup,name:old.username,disabled:'no'}],oldActive=[{name:old.username,service:'pppoe','caller-id':mac}];
 const legacyDeps={...deps,env:{...env,MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED:'true',JWT_SECRET:'synthetic-legacy-review-signing-secret-long'},send:async(path,words)=>path==='/ppp/profile/print'?[{name:'Basic','rate-limit':plan.rateLimit}]:path==='/ppp/active/print'?oldActive:words.includes('?name='+oldBackup.name)?[oldBackup]:words.includes('?name='+old.username)?oldLocal:[]};
 const oldReview=await extensionPlan(oldArgs,legacyDeps);assert.equal(oldReview.legacyReview.callerId,mac);
 oldLocal=[];oldActive=[];
 const oldInput={...oldArgs,adminId:String(adminId),password:'Ab123',confirmExistingPassword:true,confirmLegacyCompatibility:true,legacyReviewProof:oldReview.legacyReview.proof,confirmBindingId:oldArgs.bindingId,confirmAssignmentId:oldArgs.assignmentId,revision:oldReview.revision,desiredGeneration:oldReview.desiredGeneration,accessRevision:oldReview.accessRevision,credentialVersion:oldReview.credentialVersion,confirmUsername:oldReview.username,confirmStoredProfile:oldReview.storedProfile,confirmProfile:oldReview.profile,confirmRouterObjectId:oldReview.routerObjectId,confirmRateLimit:oldReview.rateLimit,confirmValidUntil:oldReview.validUntil,confirmPlanId:oldReview.planId};
 await assert.rejects(extend({...oldInput,legacyReviewProof:'forged.invalid'},legacyDeps));
 assert.equal((await A.findById(old._id)).authenticationMode,'local');
 await extend(oldInput,legacyDeps);
 const legacyAssignment=await A.findById(old._id).select('+provisioningPassword').lean(),finalBinding=await B.findById(binding._id).lean();
 assert.equal(legacyAssignment.radiusMigration.originalCallerId,'');assert.equal(legacyAssignment.radiusMigration.legacyCredential.callerId,mac);assert.equal(legacyAssignment.macAddress,mac);assert.equal(decryptField(legacyAssignment.provisioningPassword),'Ab123');
 const finalPolicy=await loadPaidRouterPolicy(finalBinding);assert.equal(finalPolicy.accounts.length,3);const legacyRow=finalPolicy.accounts.find(a=>a.username===old.username);assert.equal(legacyRow.legacyCredential,true);assert.equal(legacyRow.callerId,mac);assert.equal(finalPolicy.accounts.filter(a=>a.legacyCredential).length,1);
});
