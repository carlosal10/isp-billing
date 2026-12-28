'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PERIOD_MS, WINDOW_MS, uptimeSeconds, snapshotRows, summarizeSamples } = require('../services/pppoeRollingUsage');
const now = Date.UTC(2026,11,28,20);
const row = (key,username,uptimeSeconds,uploadBytes,downloadBytes) => ({key,username,uptimeSeconds,uploadBytes:String(uploadBytes),downloadBytes:String(downloadBytes)});
const sample = (offset,sessions) => ({ observedAt:new Date(now-offset),sessions });
test('rolling usage excludes historic baseline, totals exact deltas for matching sessions',()=>{
  const samples=[sample(2*PERIOD_MS,[row('a','Alice',1000,9000000000000n,100)]),
    sample(PERIOD_MS,[row('a','Alice',1300,9000000000010n,120),row('b','Bob',20,1,2)]),
    sample(0,[row('a','Alice',1600,9000000000030n,150),row('b','Bob',320,6,7)])];
  const result=summarizeSamples(samples,now);
  assert.equal(result.get('Alice').uploadBytes,'30');
  assert.equal(result.get('Alice').downloadBytes,'50');
  assert.equal(result.get('Bob').uploadBytes,'5');
  assert.equal(result.get('Alice').quality,'observed_minimum');
});
test('no interpolation at the rolling cutoff, no result for a baseline alone',()=>{
  const result=summarizeSamples([sample(WINDOW_MS+PERIOD_MS,[row('a','A',100,10,20)]),sample(WINDOW_MS-PERIOD_MS,[row('a','A',700,90,100)])],now);
  assert.equal(result.size,0);
});
test('reconnect, counter reset, long gaps and missed measurements cannot inflate usage',()=>{
  const result=summarizeSamples([sample(5*PERIOD_MS,[row('a','A',100,500,600)]),
    sample(4*PERIOD_MS,[row('a','A',1,900,999),row('b','B',50,100,100)]),
    sample(3*PERIOD_MS,[row('a','A',301,10,20),row('b','B',350,1,1)]),
    sample(0,[row('a','A',1201,1000000,10000000)])],now);
  assert.equal(result.size,0);
});
test('valid zero usage is distinct from missing and names are case sensitive',()=>{
  const a=row('a','A',100,0,0), b=row('b','a',100,1,2);
  const result=summarizeSamples([sample(PERIOD_MS,[a,b]),sample(0,[row('a','A',400,0,0),row('b','a',400,4,7)])],now);
  assert.equal(result.get('A').uploadBytes,'0');
  assert.equal(result.get('a').downloadBytes,'5');
});
test('uptime parser and sanitized samples never persist caller MAC or IP',()=>{
  assert.equal(uptimeSeconds('1w2d3h4m5s'),788645);
  assert.equal(uptimeSeconds('01:02:03'),3723);
  assert.equal(uptimeSeconds('unknown'),null);
  const [r]=snapshotRows([{username:'test',uptime:'2m','bytes-in':42,'bytes-out':0,_raw:{'.id':'*1','caller-id':'aa:bb:cc:dd:ee:ff',service:'pppoe',address:'192.0.2.2'}}]);
  assert.equal(r.uptimeSeconds,120);
  assert.equal(r.uploadBytes,'42');
  assert.equal(r.key.length,64);
  assert.ok(!JSON.stringify(r).includes('aa:bb'));
  assert.ok(!JSON.stringify(r).includes('192.0.2.2'));
});
