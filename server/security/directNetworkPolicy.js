'use strict';
function denied(){return Object.assign(new Error('Direct device control is not authorized for this workspace'),{statusCode:403});}
function requireDirectControl(tenantId,env=process.env){
  // In cloud relay mode there is no approved CoA/ACS transport. Direct requests
  // must not bypass the read-only relay or accept arbitrary network targets.
  if(env.WG_RELAY_ENABLED==='true'||env.DIRECT_NETWORK_CONTROL_ENABLED!=='true'||
    !/^[a-f\d]{24}$/i.test(env.DIRECT_NETWORK_TENANT_ID||'')||String(tenantId)!==env.DIRECT_NETWORK_TENANT_ID)throw denied();
}
function checkRadius(tenantId,record,env=process.env){
  requireDirectControl(tenantId,env);
  const port=Number(env.DIRECT_RADIUS_COA_PORT||3799);
  if(!record||record.enabled===false||record.protocol==='radsec'||String(record.tenantId)!==String(tenantId)||record.host!==env.DIRECT_RADIUS_HOST||!Number.isInteger(port)||port<1||port>65535)throw denied();
  return {host:record.host,port};
}
function checkAcs(tenantId,requested,env=process.env){
  requireDirectControl(tenantId,env);
  try{
    const expected=new URL(env.DIRECT_ACS_BASE_URL),actual=new URL(requested);
    if(expected.protocol==='https:'&&!expected.username&&!expected.password&&!expected.search&&!expected.hash&&expected.href.replace(/\/$/,'')===actual.href.replace(/\/$/,''))return expected.href.replace(/\/$/,'');
  }catch{}
  throw denied();
}
module.exports={requireDirectControl,checkRadius,checkAcs};
