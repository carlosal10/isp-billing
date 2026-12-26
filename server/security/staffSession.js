'use strict';
const User=require('../models/User');
function versionOf(value) {
  const version=Number(value??0);
  return Number.isSafeInteger(version)&&version>=0?version:null;
}
function sessionsMatch(user,claims) {
  if(!user||user.isActive===false)return false;
  const actual=versionOf(user.sessionVersion),claimed=versionOf(claims?.sessionVersion);
  return actual!==null&&claimed!==null&&actual===claimed;
}
async function findActiveStaff(id) {
  return User.findById(id).select('isActive sessionVersion').lean();
}
module.exports={sessionsMatch,findActiveStaff,versionOf};
