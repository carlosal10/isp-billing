// Verifies tenant-staff tokens and checks current account/session state.
const { readBearerToken } = require("./bearerToken");
const { verifyTenantAccessToken } = require("../utils/jwt");
const { findActiveStaff,sessionsMatch } = require("../security/staffSession");
function createRequireAuth({userLookup=findActiveStaff}={}) {
  return async function requireAuth(req,res,next) {
    if (req.method === "OPTIONS") return res.sendStatus(204);
    const token=readBearerToken(req);
    if (!token) return res.status(401).json({ok:false,error:"Missing token"});
    let claims;
    try{claims=verifyTenantAccessToken(token);}
    catch{return res.status(401).json({ok:false,error:"Invalid tenant access token"});}
    let user;
    try{user=await userLookup(claims.sub);}
    catch{return res.status(503).json({ok:false,error:"Account verification unavailable"});}
    if(!sessionsMatch(user,claims))return res.status(401).json({ok:false,error:"Invalid tenant access token"});
    req.user=claims;
    req.authRealm = "tenant-staff";
    req.authToken=token;
    return next();
  };
}
module.exports=createRequireAuth();
module.exports.createRequireAuth=createRequireAuth;
