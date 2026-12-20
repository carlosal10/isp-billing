'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assertNpm } = require('../../scripts/require-npm.cjs');
const { buildDeployUrl, deploy } = require('../../scripts/trigger-render-deploy.cjs');

test('package-manager guard accepts npm and rejects unlocked Yarn/pnpm installations', () => {
  assert.doesNotThrow(() => assertNpm('npm/10.9.2 node/v22.14.0 win32 x64'));
  for (const agent of ['yarn/1.22.22 npm/?', 'pnpm/10.0.0', '', undefined]) {
    assert.throws(() => assertNpm(agent || ''), /npm ci/);
  }
});

test('production startup imports every mounted route without connecting to a database', () => {
  const result = spawnSync(process.execPath, ['server/scripts/verify-startup.js'], {
    cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', timeout: 15000,
    env: { ...process.env, NODE_ENV: 'production',
      MONGO_URI: 'mongodb://127.0.0.1:1/startup_test_never_connect',
      JWT_SECRET: 'startup-fixture-secret-with-at-least-32-characters',
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), DATA_ENCRYPTION_KEYS: '',
      DATA_ENCRYPTION_ACTIVE_KEY_ID: 'primary', PLATFORM_BOOTSTRAP_TOKEN: '',
      MPESA_ENV: 'sandbox', CLIENT_URL: 'https://client.example.test',
      PUBLIC_BASE_URL: 'https://client.example.test', MPESA_CALLBACK_URL: '',
    },
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /configuration and API route imports passed/);
});

test('deploy hook pins the verified commit and preserves the secret query parameter', () => {
  const revision = 'a'.repeat(40);
  const result = new URL(buildDeployUrl('https://api.render.com/deploy/srv-test?key=fixture&ref=old', revision));
  assert.equal(result.searchParams.get('ref'), revision);
  assert.equal(result.searchParams.get('key'), 'fixture');
  assert.equal(result.searchParams.getAll('ref').length, 1);
  assert.throws(() => buildDeployUrl('https://api.render.com/deploy/srv-test?key=fixture', 'main'), /full verified/);
});

test('invalid hook settings fail before sending a deployment request', async () => {
  for (const hook of ['', 'http://api.render.com/deploy/srv-test?key=fixture', 'https://example.test/deploy/srv-test?key=fixture', 'https://api.render.com/deploy/srv-test']) {
    let calls = 0;
    await assert.rejects(deploy({ RENDER_DEPLOY_HOOK_URL: hook, GITHUB_SHA: 'a'.repeat(40) }, async () => { calls++; }));
    assert.equal(calls, 0);
  }
});

test('failed deploy requests do not leak hook secrets or silently succeed', async () => {
  const env = { RENDER_DEPLOY_HOOK_URL: 'https://api.render.com/deploy/srv-test?key=fixture-private', GITHUB_SHA: 'a'.repeat(40) };
  await assert.rejects(deploy(env, async () => { throw new Error(env.RENDER_DEPLOY_HOOK_URL); }), (error) => {
    assert.equal(error.message.includes('fixture-private'), false);
    assert.match(error.message, /Check deployment status/);
    return true;
  });
  await assert.rejects(deploy(env, async () => ({ ok: false, status: 401 })), /HTTP 401/);
});
