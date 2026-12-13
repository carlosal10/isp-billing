import {
  ageLabel,
  formatJsonBlock,
  formatTokenLabel,
  getResolutionTargetType,
  queueOwnerLabel,
  statusTone,
} from "./platformGatewayUtils";

describe("platformGatewayUtils", () => {
  test("formats age labels across minutes, hours, and days", () => {
    expect(ageLabel({ queueAgeHours: 0.5 })).toBe("30m old");
    expect(ageLabel({ queueAgeHours: 4.5 })).toBe("4.5h old");
    expect(ageLabel({ queueAgeHours: 14 })).toBe("14h old");
    expect(ageLabel({ queueAgeHours: 48 })).toBe("2.0d old");
    expect(ageLabel({})).toBe("-");
  });

  test("resolves owner labels, target types, token labels, and tones", () => {
    expect(queueOwnerLabel({ queueOwnerDisplay: "Ops Lead" })).toBe("Ops Lead");
    expect(queueOwnerLabel({ queueOwner: "ops@example.com" })).toBe("ops@example.com");
    expect(queueOwnerLabel({})).toBe("Unclaimed");

    expect(getResolutionTargetType({ provider: "stripe", kind: "webhook" })).toBe("payment");
    expect(getResolutionTargetType({ provider: "mpesa", kind: "c2b-confirmation" })).toBe("customer");
    expect(getResolutionTargetType({ provider: "other", kind: "unknown" })).toBeNull();

    expect(formatTokenLabel("c2b-confirmation")).toBe("C2b Confirmation");
    expect(statusTone("processed").color).toBe("#166534");
    expect(statusTone("failed").color).toBe("#991b1b");
    expect(formatJsonBlock({ event: 1 })).toContain('"event": 1');
  });
});
