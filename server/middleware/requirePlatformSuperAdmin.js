'use strict';
// Must follow requirePlatformAdmin, which reloads current privileges from MongoDB.
// No tenant role or token claim alone grants control of shared infrastructure.
module.exports = function requirePlatformSuperAdmin(req, res, next) {
  if (req.authRealm !== 'platform-admin' || req.user?.isSuper !== true) {
    return res.status(403).json({ ok: false, error: 'Platform super administrator required' });
  }
  return next();
};
