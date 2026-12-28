'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listPppoeWithTraffic, mergePppoeCounters } = require('../services/pppoeTrafficReadService');
test('PPP active interface counters are matched by username and caller ID with router context preserved', async () => {
  const row = { name: 'test', service: 'pppoe', 'caller-id': 'AA:BB:CC:DD:EE:01', uptime: '1m' };
  const calls = [];
  const print = async (tenant, path, words, timeout, options) => {
    calls.push({ tenant, path, words, options });
    if (path === '/ppp/active/print') return [row];
    if (path === '/interface/pppoe-server/print') return [{ name: 'custom-link', user: 'test', running: 'true', 'remote-address': 'AA:BB:CC:DD:EE:01' }];
    return [{ name: 'unrelated', 'rx-byte': '999', 'tx-byte': '999' }, { name: 'custom-link', 'rx-byte': '0', 'tx-byte': '123456789' }];
  };
  const [user] = await listPppoeWithTraffic({ tenantId: 'tenant-a', serverId: 'router-a', print });
  assert.equal(user['bytes-in'], 0);
  assert.equal(user['bytes-out'], 123456789);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(c => c.tenant === 'tenant-a' && c.options.serverId === 'router-a'));
  assert.ok(calls[2].words.includes('=stats='));
});
test('missing counters are unknown, direct zero is measured, and shared usernames cannot misattribute traffic', async () => {
  const rows = [{name:'same', 'caller-id':'AA:BB:CC:DD:EE:01'}, {name:'same', 'caller-id':'AA:BB:CC:DD:EE:02'}, {name:'unmapped'}, {name:'direct', 'bytes-in':'0','bytes-out':'5'}];
  const links = [{name:'a', user:'same','remote-address':'AA:BB:CC:DD:EE:01'}, {name:'b', user:'same','remote-address':'AA:BB:CC:DD:EE:02'}];
  const stats = [{name:'a','rx-byte':'9','tx-byte':'10'}, {name:'b','rx-byte':'11','tx-byte':'bad'}];
  const out = mergePppoeCounters(rows,links,stats);
  assert.deepEqual(out.map(x => [x['bytes-in'],x['bytes-out']]), [[9,10],[11,null],[null,null],[0,5]]);
  const [ambiguous] = mergePppoeCounters([{name:'same'}], links, stats);
  assert.equal(ambiguous['bytes-in'], null);
  const [unknown] = await listPppoeWithTraffic({ tenantId:'tenant-a',serverId:'router-a',print: async (_,path) => {
    if (path === '/ppp/active/print') return [{name:'unmapped'}];
    throw Error('stats unavailable');
  }});
  assert.equal(unknown['bytes-in'], null);
});
