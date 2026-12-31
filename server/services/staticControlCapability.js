'use strict';
const {createHmac} = require('node:crypto');
const capabilities = new WeakMap();
const enabled = (env=process.env) => env.STATIC_RECONCILIATION_ENABLED === 'true' &&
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
  return createHmac('sha256',env.JWT_SECRET).update('static-control-v1:').update(JSON.stringify(identity)).digest('hex');
}
function transportAllowed(route,env=process.env){
  return enabled(env) && !!route && (!route.managed || env.STATIC_MANAGED_WRITES_ENABLED === 'true');
}
function issue({cfg,route,guard,path,words,verifyRouter},env=process.env){
  if(!transportAllowed(route,env) || !fingerprint(cfg,route,env)) throw Error('Static IPv4 control not enabled');
  const token={};
  capabilities.set(token,{fingerprint:fingerprint(cfg,route,env),guard,path,words:[...words],verifyRouter});
  return token;
}
function permitted(token,cfg,route,path,words,env=process.env){
  const c=capabilities.get(token);
  if(!c || !transportAllowed(route,env) || c.fingerprint!==fingerprint(cfg,route,env) || c.path!==path ||
     JSON.stringify(c.words)!==JSON.stringify(words)) return false;
  // No queue creation/enable/disable/rate edits, no network-wide firewall,
  // no ARP/DHCP/routing or PPPoE/hotspot commands.
  if(path==='/queue/simple/set')return words.length===2&&/^=\.id=\*[0-9a-f]+$/i.test(words[0])&&/^=comment=sb-static-assignment:[a-f0-9]{24}$/.test(words[1]);
  if(path==='/ip/firewall/filter/remove')return words.length===1&&/^=\.id=\*[0-9a-f]+$/i.test(words[0]);
  if(path==='/ip/firewall/filter/add'){
    if(words.length!==6&&words.length!==7)return false;
    const [chain,action,address,iface,marker,disabled,before]=words;
    const direction=address.startsWith('=src-address=')?'src':address.startsWith('=dst-address=')?'dst':null;
    const ip=address.split('=')[2];
    return chain==='=chain=forward'&&action==='=action=drop'&&direction&&require('node:net').isIPv4(ip?.replace('/32',''))&&ip.endsWith('/32')&&
      new RegExp('^='+ (direction==='src'?'in':'out') + '-interface=[A-Za-z0-9_.:-]{1,64}$').test(iface)&&
      new RegExp('^=comment=sb-static-access:[a-f0-9]{24}:'+direction+'$').test(marker)&&disabled==='=disabled=no'&&(!before||/^=place-before=\*[0-9a-f]+$/i.test(before));
  }
  return false;
}

async function beforeSend(token,cfg,route,path,words,client,env=process.env) {
  if(!permitted(token,cfg,route,path,words,env)) throw Error('Static IPv4 capability changed');
  const c=capabilities.get(token);
  capabilities.delete(token); // one use, even if verification fails
  await c.guard();
  await c.verifyRouter(client);
  await c.guard(); // payment, lease, identity and revocation rechecked AFTER router read
}
module.exports={enabled,fingerprint,transportAllowed,issue,permitted,beforeSend};
