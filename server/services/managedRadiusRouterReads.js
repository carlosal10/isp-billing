'use strict';
// RouterOS commands run serially per saved router. Give each exact read its
// own bounded budget rather than queueing multiple commands on one deadline.
// A failed read never stands in for an empty result or confirmed router state.
const {connectionDiagnostic}=require('./routerConnectionDiagnostics');
function createManagedRadiusReader(call,{tenantId,routerId},{now=Date.now}={}){
 const deadline=now()+45000;
 return async function read(label,path,words){
  const remaining=deadline-now();
  const failure=(reason,message)=>Object.assign(Error('Router verification '+reason+' while checking '+label+'. '+message),{statusCode:503});
  if(remaining<500)throw failure('timed out','The verification budget expired; retry when the router is responsive.');
  try{
   return await call(path,words,{tenantId:String(tenantId),serverId:String(routerId),timeoutMs:Math.min(15000,remaining),retryCount:1});
  }catch(error){
   const diagnostic=connectionDiagnostic(error);
   if(['ROUTER_TIMEOUT','QUEUE_TIMEOUT','ETIMEDOUT'].includes(error?.code))throw failure('timed out','Wait for existing router operations to finish and retry.');
   throw failure('failed',diagnostic.message);
  }
 };
}
module.exports={createManagedRadiusReader};
