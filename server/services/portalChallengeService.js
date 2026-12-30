'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const PortalChallenge = require('../models/PortalChallenge');
const Customer = require('../models/customers');
const PortalChallengeSlot=require('../models/PortalChallengeSlot');
const { sendSms } = require('../utils/sms');
const { portalIdentityAvailable, portalSessionVersion, portalVersionFilter } = require('./customerPortalIdentity');

function phoneDigest(phone){return crypto.createHmac('sha256',process.env.JWT_SECRET).update('portal-phone:'+String(phone)).digest('hex');}
function digest(id, code) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${id}:${code}`).digest('hex');
}

async function issuePortalChallenge({ tenant, customer }, { deliver = sendSms } = {}) {
  const challengeId = crypto.randomBytes(24).toString('hex');
  // Unknown, disabled, cooldown-limited and undeliverable accounts receive
  // the same response shape. The account-level slot prevents multi-IP abuse
  // and a newly issued challenge supersedes all older challenges.
  if (tenant && customer?.phone && portalIdentityAvailable(customer) && portalSessionVersion(customer) !== null && String(customer.tenantId)===String(tenant._id)) {
    const now=new Date();
    let claimed=false;
    try {
      const slot=await PortalChallengeSlot.findOneAndUpdate(
        {_id:customer._id,tenantId:tenant._id,nextAllowedAt:{$lte:now}},
        {$set:{challengeId,nextAllowedAt:new Date(now.getTime()+120000),expiresAt:new Date(now.getTime()+86400000)}},
        {upsert:true,returnDocument:'after'}).lean();
      claimed=slot?.challengeId===challengeId;
    }catch(err){if(err?.code!==11000)throw err;}
    if(claimed){
      const code=String(crypto.randomInt(100000,1000000));
      await PortalChallenge.create({_id:challengeId,tenantId:tenant._id,customerId:customer._id,digest:digest(challengeId,code),
        phoneDigest:phoneDigest(customer.phone),sessionVersion:portalSessionVersion(customer),expiresAt:new Date(now.getTime()+10*60000)});
      try{await deliver(String(tenant._id),customer.phone,`Your portal verification code is ${code}. It expires in 10 minutes. Do not share it.`);}
      catch{await PortalChallenge.deleteOne({_id:challengeId});}
    }
  }
  return { ok: true, challengeId, message: 'If this account can receive messages, a code has been sent to its registered phone.' };
}

async function completePortalChallenge({ challengeId, code, newPin }) {
  const invalid = () => Object.assign(new Error('Invalid or expired verification code'), { statusCode: 400 });
  if (typeof challengeId !== 'string' || typeof code !== 'string' || typeof newPin !== 'string' || !/^[a-f0-9]{48}$/.test(challengeId) || !/^\d{6}$/.test(code) || !/^\d{6,8}$/.test(newPin)) throw invalid();
  const challenge = await PortalChallenge.findOneAndUpdate({
    _id: challengeId, consumedAt: null, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 },
  }, { $inc: { attempts: 1 } }, { new: true }).lean();
  if (!challenge || !Number.isSafeInteger(challenge.sessionVersion) || challenge.sessionVersion < 0 ||
      typeof challenge.digest !== 'string' || !/^[a-f0-9]{64}$/.test(challenge.digest) ||
      !crypto.timingSafeEqual(Buffer.from(challenge.digest, 'hex'), Buffer.from(digest(challengeId, code), 'hex'))) throw invalid();
  const pinHash = await bcrypt.hash(String(newPin), 12);
  await mongoose.connection.transaction(async (session) => {
    const slot=await PortalChallengeSlot.updateOne({_id:challenge.customerId,tenantId:challenge.tenantId,challengeId},
      {$set:{challengeId:null}},{session});
    if(!slot.modifiedCount)throw invalid();
    const consumed = await PortalChallenge.updateOne({ _id: challengeId, consumedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { consumedAt: new Date() } }, { session });
    if (!consumed.modifiedCount) throw invalid();
    const scope={_id:challenge.customerId,tenantId:challenge.tenantId,status:{$ne:'anonymized'},
      'portalProfile.isEnabled':{$ne:false},'privacyProfile.isAnonymized':{$ne:true},...portalVersionFilter(challenge.sessionVersion)};
    const customer=await Customer.findOne(scope).select('phone').session(session).lean();
    if(!customer?.phone||!challenge.phoneDigest||phoneDigest(customer.phone)!==challenge.phoneDigest)throw invalid();
    const updated = await Customer.updateOne({ ...scope, phone:customer.phone },
      { $set: { 'portalProfile.pinHash': pinHash }, $inc: { 'portalProfile.sessionVersion': 1 } }, { session });
    if (!updated.modifiedCount) throw invalid();
  });
  return { ok: true, message: 'PIN saved. Sign in with your new PIN.' };
}
module.exports = { issuePortalChallenge, completePortalChallenge };
