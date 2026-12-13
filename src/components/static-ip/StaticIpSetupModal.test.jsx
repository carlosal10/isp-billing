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

describe("StaticIpSetupModal", () => {
  beforeEach(() => {
    localStorage.clear();
    apiGet.mockReset();
    apiPost.mockReset();

    apiGet.mockImplementation((url) => {
      if (url === "/static/detect") {
        return Promise.resolve({
          data: {
            ok: true,
            snapshot: {
              segments: [{ name: "bridge-lan", lanCidr: "10.10.0.0/24" }],
              lists: { STATIC_ALLOW: [{ address: "10.10.0.5" }], STATIC_BLOCK: [] },
              arpBindings: [{ address: "10.10.0.5", interface: "bridge-lan" }],
              simpleQueues: [{ target: "10.10.0.5/32" }],
            },
          },
        });
      }
      if (url === "/static/unknown-sources") {
        return Promise.resolve({
          data: {
            items: [{ address: "10.10.0.88", segment: "bridge-lan", hasQueue: false, inArpPermanent: true, hasDhcpLease: false }],
          },
        });
      }
      if (url === "/customers") {
        return Promise.resolve({
          data: [
            { _id: "c1", name: "Alice Static", accountNumber: "ACC-100", connectionType: "static", staticConfig: { ip: "10.10.0.5" } },
            { _id: "c2", name: "Bob PPPoE", accountNumber: "ACC-101", connectionType: "pppoe" },
          ],
        });
      }
      return Promise.resolve({ data: {} });
    });

    apiPost.mockImplementation((url) => {
      if (url === "/static/bootstrap") {
        return Promise.resolve({
          data: { ok: true, toCreate: { lists: ["STATIC_ALLOW"], rules: ["drop-unlisted"] } },
        });
      }
      if (url === "/static/adopt") {
        return Promise.resolve({ data: { ok: true } });
      }
      if (url === "/static/clean-lists") {
        return Promise.resolve({ data: { ok: true, removeAllow: 2, removeBlock: 1, removed: 3 } });
      }
      return Promise.resolve({ data: { ok: true } });
    });
  });

  it("renders detected static clients, unknown sources, and runs preview/adopt/clean flows", async () => {
    render(<StaticIpSetupModal standalone />);

    await waitFor(() => {
      expect(screen.getByText("Alice Static")).toBeInTheDocument();
    });
    expect(screen.queryByText("Bob PPPoE")).not.toBeInTheDocument();
    expect(screen.getByText("10.10.0.88")).toBeInTheDocument();
    expect(screen.getByText("allow-list")).toBeInTheDocument();
    expect(screen.getByText("1 unknown sources observed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Preview Bootstrap/i }));
    await waitFor(() => {
      expect(screen.getByText("Bootstrap Preview")).toBeInTheDocument();
      expect(screen.getByText("drop-unlisted")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Adopt/i }));
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith("/static/adopt", {
        ip: "10.10.0.88",
        comment: "adopted-via-ui",
        createQueue: false,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Preview Clean/i }));
    await waitFor(() => {
      expect(screen.getByText(/removeAllow 2, removeBlock 1/i)).toBeInTheDocument();
    });
  });
});
