import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StaticIpSetupModal from "../StaticIpSetupModal";
import {
  SEED_OPTS_STORAGE_KEY,
  buildStaticIpIndex,
  firstIpFromTarget,
  flashMessageTone,
  getClientBadgesAndSegment,
  loadSeedOptions,
  saveSeedOptions,
} from "./staticIpUtils";

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => apiGet(...args),
    post: (...args) => apiPost(...args),
  },
}));

describe("staticIpUtils", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("parses queue targets and computes client badges and segments", () => {
    expect(firstIpFromTarget("10.10.0.5/32,10.10.0.6/32")).toBe("10.10.0.5");
    expect(firstIpFromTarget("")).toBeNull();

    const byIp = buildStaticIpIndex({
      lists: {
        STATIC_ALLOW: [{ address: "10.10.0.5" }],
        STATIC_BLOCK: [{ address: "10.10.0.9" }],
      },
      arpBindings: [{ address: "10.10.0.5", interface: "bridge-lan" }],
      simpleQueues: [{ target: "10.10.0.5/32" }],
    });

    expect(getClientBadgesAndSegment("10.10.0.5", byIp)).toEqual({
      badges: ["allow-list", "queue", "arp"],
      segment: "bridge-lan",
    });
    expect(getClientBadgesAndSegment("10.10.0.9", byIp)).toEqual({
      badges: ["block-list"],
      segment: "-",
    });
  });

  it("persists seed options and classifies flash message tones", () => {
    saveSeedOptions({ seedFromQueues: false, seedFromArp: true, seedLimitToDb: false });
    expect(localStorage.getItem(SEED_OPTS_STORAGE_KEY)).toBe(
      JSON.stringify({ q: false, a: true, limit: false })
    );
    expect(loadSeedOptions()).toEqual({
      seedFromQueues: false,
      seedFromArp: true,
      seedLimitToDb: false,
    });
    expect(flashMessageTone("Preview ready")).toBe("ok");
    expect(flashMessageTone("Seed failed")).toBe("err");
    expect(flashMessageTone("Seeded 3 IPs")).toBe("");
  });
});

describe("Static IP inspection", () => {
 beforeEach(()=>{apiGet.mockReset();apiPost.mockReset();});
 it("requires exact selected router and shows read-only inventory, no broad actions",async()=>{
   const routerId='a'.repeat(24);
   apiGet.mockImplementation(url=>Promise.resolve(url==='/mikrotik/servers'?{data:{servers:[{_id:routerId,name:'Lab router'}]}}:{data:{snapshot:{routerId,segments:[{name:'bridge-lab',lanCidr:'10.0.0.1/24'}],lists:{STATIC_ALLOW:[],STATIC_BLOCK:[],UNKNOWN_SOURCES:[]},arpBindings:[{address:'10.0.0.2',mac:'AA:BB:CC:DD:EE:02',interface:'bridge-lab',permanent:true}],simpleQueues:[{name:'EXISTING',target:'10.0.0.2/32',maxLimit:'7M/7M'}]}}}));
   render(<StaticIpSetupModal standalone/>);
   const inspect=screen.getByRole('button',{name:'Inspect selected router'});expect(inspect).toBeDisabled();
   await screen.findByRole('option',{name:'Lab router'});fireEvent.change(screen.getByLabelText('Router'),{target:{value:routerId}});
   fireEvent.click(inspect);expect(await screen.findByText(/EXISTING · 10.0.0.2\/32/)).toBeVisible();
   expect(apiGet).toHaveBeenCalledWith('/static/detect',{params:{routerId},timeout:90000});
   expect(screen.queryByRole('button',{name:/Bootstrap|Adopt|Clean|Enforce/i})).not.toBeInTheDocument();expect(apiPost).not.toHaveBeenCalled();
 });
});
