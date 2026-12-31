'use strict';
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode});}
function requestIdentity(tenantId,operation,requestId,terms){
  if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{20,100}$/.test(requestId))fail(400,'A valid requestId is required; reuse it for retries.');
  return {id:hash(['hotspot-v1',String(tenantId),operation,requestId]).slice(0,24),fingerprint:hash(terms)};
}
function checkReplay(record,identity){
  if(record.requestFingerprint!==identity.fingerprint)fail(409,'Request identifier was already used with different terms.');
}
module.exports={requestIdentity,checkReplay};
