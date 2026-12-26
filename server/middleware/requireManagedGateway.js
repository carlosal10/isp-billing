'use strict';
const { timingSafeEqual }=require('node:crypto');
const { readFileSync }=require('node:fs');
const { key }=require('../services/managedWireGuardRelay');
function gatewayToken(env=process.env,read=readFileSync) {
  const token=String(read(env.WG_MANAGED_GATEWAY_TOKEN_FILE)).trim();
  if (!key(token)) throw new Error('Managed gateway token is invalid');
  return Buffer.from(token,'ascii');
}
function createRequireManagedGateway({env=process.env,read=readFileSync}={}) {
  return (req,res,next)=>{
    if(env.WG_RELAY_ENABLED!=='true'||env.WG_RELAY_MODE!=='managed'||env.WG_MANAGED_ENROLLMENT_ENABLED!=='true')return res.status(404).json({ok:false});
    try{
      const provided=req.headers.authorization;
      const match=typeof provided==='string'&&/^Bearer ([A-Za-z0-9+/]{43}=)$/.exec(provided);
      const expected=gatewayToken(env,read);
      if(!match||!timingSafeEqual(expected,Buffer.from(match[1],'ascii')))return res.status(401).json({ok:false});
      res.setHeader('Cache-Control','no-store');
      next();
    }catch{res.status(401).json({ok:false});}
  };
}
module.exports=createRequireManagedGateway();
module.exports.gatewayToken=gatewayToken;
module.exports.createRequireManagedGateway=createRequireManagedGateway;
