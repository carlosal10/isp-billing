'use strict';
const {createHmac} = require('node:crypto');
const capabilities = new WeakMap();
const enabled = (env=process.env) => env.LOCAL_PPPOE_RECONCILIATION_ENABLED === 'true' &&
  env.WG_RELAY_ENABLED === 'true' && env.JOBS_ENABLED === 'false';
function fingerprint(cfg, route, env=process.env) {
  if (!cfg || !route || Buffer.byteLength(env.JWT_SECRET || '') < 32) return null;
  // Bind approval to transport, saved credential and destination. The HMAC
  // is private, never serialized to users or audit. A secret rotation also
  // conservatively invalidates approvals.
  const ssh=route.managed?require('./managedWireGuardRelay').managedSshEnv(env):env;
  const identity = [ssh.WG_RELAY_SSH_HOST||null,ssh.WG_RELAY_SSH_PORT||22,ssh.WG_RELAY_SSH_USER||null,ssh.WG_RELAY_HOST_KEY_SHA256||null,ssh.WG_RELAY_CLIENT_KEY_SHA256||null,cfg.id,cfg.host,Number(cfg.port),cfg.user,cfg.password,!!cfg.tls,cfg.connectionMode,
    String(route.tenantId).toLowerCase(),String(route.routerId).toLowerCase(),route.tunnelHost,
    route.relayHost,route.relayPort,route.managed===true,route.peerPublicKey||null];
  return createHmac('sha256',env.JWT_SECRET).update('local-ppp-control-v1:').update(JSON.stringify(identity)).digest('hex');
}
function transportAllowed(route,env=process.env){
  return enabled(env) && !!route && (!route.managed || env.LOCAL_PPPOE_MANAGED_WRITES_ENABLED === 'true');
}
function issue({cfg,route,guard,path,words,verifyRouter},env=process.env){
  if(!transportAllowed(route,env) || !fingerprint(cfg,route,env)) throw Error('Local PPPoE control not enabled');
  const token={};
  capabilities.set(token,{fingerprint:fingerprint(cfg,route,env),guard,path,words:[...words],verifyRouter});
  return token;
}
function issueCutover({cfg,route,guard,path,words,verifyRouter,assignmentId,username,backupName},env=process.env){
  if(env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED!=='true'||!/^([a-f0-9]{24})$/.test(assignmentId)||backupName!=='sb-recovery-'+assignmentId||!(/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/).test(username)||route?.managed)throw Error('Coordinated local cutover not enabled');
  const token=issue({cfg,route,guard,path,words,verifyRouter},env);
  Object.assign(capabilities.get(token),{cutover:{username,backupName}});
  return token;
}
function permitted(token,cfg,route,path,words,env=process.env){
  const c=capabilities.get(token);
  if(!c || !transportAllowed(route,env) || c.fingerprint!==fingerprint(cfg,route,env) || c.path!==path ||
     JSON.stringify(c.words)!==JSON.stringify(words) || !/^=\.id=\*[0-9a-f]+$/i.test(words[0]||'')) return false;
  if(c.cutover){
    if(env.MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED!=='true'||route.managed)return false;
    return path==='/ppp/active/remove'?words.length===1:path==='/ppp/secret/set'&&words.length===3&&((words[1]==='=name='+c.cutover.backupName&&words[2]==='=disabled=yes')||(words[1]==='=name='+c.cutover.username&&words[2]==='=disabled=no'));
  }
  return path==='/ppp/active/remove' ? words.length===1 :
    path==='/ppp/secret/set' && words.length===2 && (/^=disabled=(yes|no)$/.test(words[1]) || /^=comment=billing-assignment:[a-f0-9]{24}$/i.test(words[1]));
}
async function beforeSend(token,cfg,route,path,words,client,env=process.env) {
  if(!permitted(token,cfg,route,path,words,env)) throw Error('Local PPPoE capability changed');
  const c=capabilities.get(token);
  capabilities.delete(token); // one use, even if verification fails
  await c.guard();
  await c.verifyRouter(client);
  await c.guard(); // payment, lease, identity and revocation rechecked AFTER router read
}
module.exports={enabled,fingerprint,transportAllowed,issue,issueCutover,permitted,beforeSend};
