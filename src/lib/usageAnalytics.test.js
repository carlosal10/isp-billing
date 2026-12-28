import { describe, it, expect } from "vitest";
import { usageBuckets, usageTotals, rollingUsage, topRecordedAccounts, hourlyUsage, dailyUsage, validateAnalytics } from "./usageAnalytics";
const HOUR=3600000;
const end=Date.parse("2026-12-28T20:15:00Z");
const row=(date, uploadBytes, downloadBytes, intervals=1)=>({date,uploadBytes,downloadBytes,intervals});
describe("recorded usage analytics",()=>{
  it("keeps exact strings beyond IEEE-754 and distinguishes measured zero from missing",()=>{
    const totals=usageTotals({uploadBytes:"9007199254740993",downloadBytes:"1",intervals:1});
    expect(totals.total).toBe(9007199254740994n);
    expect(usageTotals({uploadBytes:"0",downloadBytes:"0",intervals:1}).total).toBe(0n);
    expect(usageTotals({uploadBytes:"0",downloadBytes:"0",intervals:0})).toBeNull();
    expect(usageTotals({uploadBytes:null,downloadBytes:"0",intervals:1})).toBeNull();
  });
  it("inserts null gaps and does not add duplicate rows or out-of-window data",()=>{
    const rows=usageBuckets([
      row("2026-12-28T17:00:00Z","100","200"),
      row("2026-12-28T18:00:00Z","0","0"),
      row("2026-12-28T18:00:00Z","900","900"),
      row("2026-12-28T20:00:00Z","5","10"),
      row("2026-12-28T21:00:00Z","5","10"),
    ],{from:end-2*HOUR,to:end,step:HOUR});
    expect(rows.map(r=>r.totals?.total??null)).toEqual([0n,null,15n]);
  });
  it("anchors rolling hours and daily trend to snapshot end rather than local time",()=>{
    const data={from:"2026-12-14T00:00:00Z",to:new Date(end).toISOString(),hours:[],days:[]};
    expect(hourlyUsage(data)).toHaveLength(25);
    expect(dailyUsage(data,14)).toHaveLength(15);
    expect(hourlyUsage(data).at(-1).time).toBe(Date.parse("2026-12-28T20:00:00Z"));
  });
  it("sorts account totals exactly and never merges usernames across routers",()=>{
    const accounts=[
      {username:"same",routerId:"router-a",uploadBytes:"9007199254740993",downloadBytes:"0",intervals:1},
      {username:"same",routerId:"router-b",uploadBytes:"9007199254740992",downloadBytes:"0",intervals:1},
      {username:"missing",routerId:"router-a",uploadBytes:"10000000000000000",downloadBytes:"0",intervals:0},
    ];
    expect(topRecordedAccounts(accounts).map(row=>row.routerId)).toEqual(["router-a","router-b"]);
  });
  it("rejects unrecognized or unmeasured account records",()=>{
    const v={quality:"radius_recorded",uploadBytes:"0",downloadBytes:"0",intervals:1,observedFrom:"2026-12-28T10:00:00Z",observedTo:"2026-12-28T10:05:00Z"};
    expect(rollingUsage(v).total).toBe(0n);
    expect(rollingUsage({...v,quality:"observed_minimum"})).toBeNull();
    expect(rollingUsage({...v,observedTo:null})).toBeNull();
  });
  it("rejects a malformed response instead of displaying fake missing history",()=>{
    expect(()=>validateAnalytics({ok:true,items:[]},14)).toThrow();
  });
});