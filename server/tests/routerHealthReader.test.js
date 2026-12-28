'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouterHealthReader } = require('../services/routerHealthReader');
const { summarizeRouters } = require('../services/opsHealthService');

const now = () => 100000;
const router = id => ({ _id: id, name: id, host: '10.8.0.2', port: 8728, updatedAt: new Date(1000) });
const pool = (id, fields = {}) => ({ key: 'tenant:' + id, tenantId: 'tenant', connected: false, lastOkAt: 99000, fails: 0, ...fields });
const identity = [{ name: 'Example' }];

test('a closed idle socket with a fresh successful response does not mean outage', async () => {
  const read = createRouterHealthReader({ listRouters: async () => [router('r1')], getPool: () => [pool('r1')], now,
    command: async () => { throw Error('must not probe fresh evidence'); } });
  const issues = [];
  const module = await summarizeRouters('tenant', issues, read);
  assert.equal(module.status, 'healthy');
  assert.deepEqual(module.metrics, { totalRouters: 1, connected: 1, unreachable: 0, unverified: 0, highQueue: 0 });
  assert.deepEqual(issues, []);
});

test('saved router without a pool entry is verified through an explicit, read-only probe', async () => {
  const calls = [];
  const read = createRouterHealthReader({ listRouters: async tenant => { assert.equal(tenant, 'tenant'); return [router('r1')]; },
    getPool: () => [pool('removed'), {...pool('r1'), tenantId: 'other', key: 'other:r1'}], now,
    command: async (...args) => { calls.push(args); return identity; } });
  const result = await read('tenant');
  assert.equal(result.length, 1);
  assert.equal(result[0].status, 'connected');
  assert.deepEqual(calls, [['/system/identity/print', ['=.proplist=name'], { tenantId: 'tenant', serverId: 'r1', timeoutMs: 8000, retryCount: 1 }]]);
});

test('old or failed socket observations trigger a current probe; actual refusal becomes API unreachable', async () => {
  const read = createRouterHealthReader({ listRouters: async () => [router('r1')], getPool: () => [pool('r1',{ connected: true, lastOkAt: 10 })], now,
    command: async () => { throw Object.assign(Error('connection refused'), { code: 'ECONNREFUSED' }); } });
  const issues = [];
  const result = await summarizeRouters('tenant', issues, read);
  assert.equal(result.status, 'critical');
  assert.equal(result.metrics.unreachable, 1);
  assert.equal(issues[0].code, 'router.unreachable');
});

test('authentication, missing relay and busy queues are unverified, not a fabricated outage', async () => {
  const read = createRouterHealthReader({ listRouters: async () => [router('r1'),router('r2'),router('r3')],
    getPool: () => [pool('r3', { lastOkAt: null, queueLength: 55 })], now,
    command: async (path, words, options) => { throw Error(options.serverId==='r1' ? 'authentication failed' : 'WG_RELAY_NOT_ALLOWED'); } });
  const issues=[];
  const result=await summarizeRouters('tenant',issues,read);
  assert.equal(result.status,'watch');
  assert.equal(result.metrics.unverified,3);
  assert.equal(result.metrics.unreachable,0);
  assert.equal(result.metrics.highQueue,1);
  assert.ok(issues.every(i=>i.severity==='warning'));
});

test('bounded probes advance to remaining saved routers on refresh, excluding unrelated pool entries', async () => {
  const calls=[];
  const read=createRouterHealthReader({ listRouters: async()=>[router('a'),router('b'),router('c')], getPool:()=>[pool('removed')], now,
    maxProbes:2, maxParallel:1, command:async(p,w,o)=>{calls.push(o.serverId); return identity;} });
  const first=await read('tenant');
  assert.equal(first.filter(r=>r.status==='connected').length,2);
  const second=await read('tenant');
  assert.equal(second.filter(r=>r.status==='connected').length,3);
  assert.deepEqual(calls,['a','b','c']);
});

test('a configuration change invalidates a cached successful observation', async () => {
  let currentTime=100000;
  let updatedAt=1000;
  let calls=0;
  const read=createRouterHealthReader({listRouters:async()=>[{...router('r1'),updatedAt:new Date(updatedAt)}],getPool:()=>[],now:()=>currentTime,
    command:async()=>{calls++; if(calls>1)throw Error('WG_RELAY_NOT_ALLOWED'); return identity;}});
  assert.equal((await read('tenant'))[0].status,'connected');
  updatedAt=100500;currentTime=101000;
  assert.equal((await read('tenant'))[0].status,'unverified');
  assert.equal(calls,2);
});

test('concurrent reports for a tenant share one probe and empty identity is not connected', async () => {
  let calls=0;
  const read=createRouterHealthReader({listRouters:async()=>[router('r1')],getPool:()=>[],now,
    command:async()=>{calls++; return [];}});
  const [a,b]=await Promise.all([read('tenant'),read('tenant')]);
  assert.equal(calls,1);
  assert.deepEqual(a,b);
  assert.equal(a[0].status,'unverified');
  assert.equal(a[0].reason,'empty_identity');
});
