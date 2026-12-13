import {
  formatToken,
  parseDnsServers,
  poolDescriptor,
  statusBadge,
} from "./serviceOpsUtils";

describe("serviceOpsUtils", () => {
  test("describes CIDR and list-based pools cleanly", () => {
    expect(poolDescriptor({ cidr: "10.20.0.0/24" })).toBe("10.20.0.0/24");
    expect(poolDescriptor({ allocationStrategy: "list", addressList: ["10.0.0.2"] })).toBe("1 listed IP");
    expect(poolDescriptor({ allocationStrategy: "list", addressList: ["10.0.0.2", "10.0.0.3"] })).toBe("2 listed IPs");
    expect(poolDescriptor(null)).toBe("-");
  });

  test("parses DNS servers, formats tokens, and resolves status badges", () => {
    expect(parseDnsServers("1.1.1.1, 8.8.8.8 ,")).toEqual(["1.1.1.1", "8.8.8.8"]);
    expect(parseDnsServers("")).toEqual([]);
    expect(formatToken("in_stock")).toBe("In Stock");
    expect(statusBadge("active").color).toBe("#166534");
    expect(statusBadge("maintenance").color).toBe("#92400e");
    expect(statusBadge("faulty").color).toBe("#991b1b");
    expect(statusBadge("in_stock").color).toBe("#475569");
  });
});
