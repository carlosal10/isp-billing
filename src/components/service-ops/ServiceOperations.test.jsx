import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import ServiceOperations from "../../pages/ServiceOperations";

const mockGet = vi.fn();
const mockPost = vi.fn();
let mockAuth = { status: "auth", role: "owner" };

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

describe("ServiceOperations page", () => {
  beforeEach(() => {
    mockAuth = { status: "auth", role: "owner" };
    mockGet.mockReset();
    mockPost.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/service-ops/summary") {
        return Promise.resolve({
          data: {
            totalAssets: 12,
            assignedAssets: 7,
            activePools: 2,
            totalPools: 2,
            freeHosts: 240,
            allocatedHosts: 14,
            activeAssignments: 14,
            reservedHosts: 2,
          },
        });
      }
      if (url === "/service-ops/assets") {
        return Promise.resolve({
          data: [
            {
              _id: "asset-1",
              assetTag: "CPE-001",
              name: "MikroTik SXTsq",
              kind: "cpe",
              status: "in_stock",
              site: "Nairobi POP",
            },
          ],
        });
      }
      if (url === "/service-ops/ip-pools") {
        return Promise.resolve({
          data: [
            {
              _id: "pool-1",
              name: "Static WAN Pool",
              cidr: "10.254.251.0/24",
              kind: "static",
              status: "active",
              usage: { allocatedCount: 2, reservedCount: 0, usableHostCount: 254, freeCount: 252 },
            },
          ],
        });
      }
      if (url === "/service-ops/ip-assignments") {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: [] });
    });
  });

  test("renders inventory assets, IP pools, and summary cards", async () => {
    render(<ServiceOperations />);

    await waitFor(() => expect(screen.getByText("CPE-001")).toBeInTheDocument());
    expect(screen.getByText("Static WAN Pool")).toBeInTheDocument();
    expect(screen.getByText("10.254.251.0/24")).toBeInTheDocument();
    expect(screen.getByText("240")).toBeInTheDocument();
  });

  test("restricts access for non-admin roles", () => {
    mockAuth = { status: "auth", role: "support" };
    render(<ServiceOperations />);
    expect(
      screen.getByText("Service operations are limited to tenant owners and admins.")
    ).toBeInTheDocument();
  });
});
