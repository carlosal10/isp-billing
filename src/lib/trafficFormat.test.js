import { describe, expect, it } from "vitest";
import { exactTrafficBytes, formatTrafficBytes, sumKnownTrafficBytes } from "./trafficFormat";

describe("human-readable decimal traffic", () => {
  it("displays measured zero and byte counts", () => {
    expect(formatTrafficBytes(0)).toBe("0 B");
    expect(formatTrafficBytes(711)).toBe("711 B");
  });
  it("automatically selects KB, MB, GB and TB", () => {
    expect(formatTrafficBytes(1024)).toBe("1.02 KB");
    expect(formatTrafficBytes(113830896)).toBe("113.83 MB");
    expect(formatTrafficBytes(185198426201)).toBe("185.2 GB");
    expect(formatTrafficBytes(1234567890000)).toBe("1.23 TB");
  });
  it("preserves exact decimal integer strings for recorded accounting", () => {
    expect(exactTrafficBytes("9007199254740993")).toBe("9,007,199,254,740,993 bytes");
    expect(formatTrafficBytes("0")).toBe("0 B");
    expect(formatTrafficBytes("2500000000")).toBe("2.5 GB");
    expect(formatTrafficBytes("broken")).toBe("—");
  });
  it("preserves exact values in tooltips", () => {
    expect(exactTrafficBytes(185198426201)).toBe("185,198,426,201 bytes");
    expect(exactTrafficBytes(1)).toBe("1 byte");
  });
  it("never treats missing, invalid or unsafe numeric measurements as zero", () => {
    for (const value of [null, undefined, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, ""]) {
      expect(formatTrafficBytes(value)).toBe("—");
      expect(exactTrafficBytes(value)).toBe("Counter unavailable");
    }
  });
  it("promotes a unit instead of showing 1000 MB after rounding", () => {
    expect(formatTrafficBytes(999999999)).toBe("1 GB");
  });
  it("sums known integer values without losing precision", () => {
    expect(sumKnownTrafficBytes([null, 0])).toBe(0n);
    expect(sumKnownTrafficBytes([null, undefined])).toBeNull();
    const total=sumKnownTrafficBytes([Number.MAX_SAFE_INTEGER, 99]);
    expect(total).toBe(9007199254741090n);
    expect(exactTrafficBytes(total)).toBe("9,007,199,254,741,090 bytes");
  });
});
