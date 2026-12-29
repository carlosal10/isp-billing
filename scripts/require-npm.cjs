'use strict';

function assertNpm(userAgent = process.env.npm_config_user_agent) {
  if (!String(userAgent || '').startsWith('npm/')) {
    throw new Error('This repository uses npm and package-lock.json. Install with npm ci; do not generate yarn.lock or resolve dependencies with Yarn.');
  }
}

if (require.main === module) {
  try { assertNpm(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { assertNpm };
