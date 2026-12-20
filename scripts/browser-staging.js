'use strict';
// Browser acceptance always tests the current source against disposable local APIs.
const { spawnSync } = require('node:child_process');
const result = spawnSync('npm', ['run', 'build'], {
  cwd: require('node:path').resolve(__dirname, '..'),
  shell: process.platform === 'win32',
  stdio: 'inherit',
  env: { ...process.env, REACT_APP_API_URL: '/api', REQUIRE_PUBLIC_API_URL: 'false' },
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
require('./local-staging');
