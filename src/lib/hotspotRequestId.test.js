import {describe,it,expect,vi,beforeEach} from "vitest";
import {webcrypto} from "node:crypto";
import {pendingHotspotRequest,confirmHotspotRequest} from "./hotspotRequestId";
describe("Hotspot financial submission retry storage",()=>{
  beforeEach(()=>sessionStorage.clear());
  const options={tenantId:"tenant-a",storage:sessionStorage,cryptoApi:webcrypto};
  const terms={selectedId:"reseller-fixture",amount:"50",reference:"private-fixture-reference"};
  it("recovers exact opaque request after module reload and rejects changed terms",async()=>{
    const first=await pendingHotspotRequest("topup",terms,options);
    expect(sessionStorage.getItem(first.key)).not.toContain(terms.reference);
    // Simulate SPA reload: no function/component reference retained; storage survives.
    vi.resetModules();
    const {pendingHotspotRequest:afterReload}=await import("./hotspotRequestId");
    const retry=await afterReload("topup",terms,options);
    expect(retry.requestId).toBe(first.requestId);
    await expect(afterReload("topup",{...terms,amount:"51"},options)).rejects.toThrow("Previous submission is unconfirmed");
    confirmHotspotRequest(retry,sessionStorage);
    const next=await afterReload("topup",terms,options);
    expect(next.requestId).not.toBe(first.requestId);
  });
  it("keeps pending requests tenant- and operation-scoped and won't erase a newer request",async()=>{
    const a=await pendingHotspotRequest("topup",terms,options);
    const b=await pendingHotspotRequest("topup",terms,{...options,tenantId:"tenant-b"});
    const c=await pendingHotspotRequest("purchase",terms,options);
    expect(new Set([a.requestId,b.requestId,c.requestId]).size).toBe(3);
    confirmHotspotRequest(a,sessionStorage);
    const next=await pendingHotspotRequest("topup",terms,options);
    confirmHotspotRequest(a,sessionStorage);
    expect((await pendingHotspotRequest("topup",terms,options)).requestId).toBe(next.requestId);
  });
  it("fails without secure retry support",async()=>{
    await expect(pendingHotspotRequest("topup",terms,{...options,cryptoApi:{}})).rejects.toThrow("No operation was submitted");
  });
});
