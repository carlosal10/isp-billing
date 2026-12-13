import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import NocOperations from "../../pages/NocOperations";
import { EMPTY_INCIDENT_FORM, incidentPayloadFromForm, statusBadge } from "./nocUtils";

const mockGet = vi.fn();
let mockAuth = { status: "auth", role: "owner" };

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: vi.fn(),
    put: vi.fn(),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

describe("NocOperations", () => {
  beforeEach(() => {
    mockAuth = { status: "auth", role: "owner" };
    mockGet.mockReset();
    mockGet.mockImplementation((url) => {
      if (url === "/noc/summary") {
        return Promise.resolve({
          data: { activeIncidents: 1, criticalIncidents: 1, scheduledMaintenance: 0, resolvedThisWeek: 2 },
        });
      }
      if (url === "/noc/incidents") {
        return Promise.resolve({
          data: [
            {
              _id: "inc-1",
              incidentNumber: "INC-2026-07",
              title: "Backhaul flap on Kilimani tower",
              kind: "outage",
              severity: "critical",
              status: "investigating",
              site: "Kilimani POP",
              affectedCustomerCount: 18,
              affectedAssetCount: 2,
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
  });

  test("builds normalized incident payload and badge colors", () => {
    const payload = incidentPayloadFromForm({
      ...EMPTY_INCIDENT_FORM,
      title: "Core maintenance",
      kind: "maintenance",
      affectedCustomers: [{ _id: "c1" }],
      affectedAssetIds: ["a1"],
      tags: "backbone, planned",
    });
    expect(payload.affectedCustomerIds).toEqual(["c1"]);
    expect(payload.tags).toEqual(["backbone", "planned"]);
    expect(statusBadge("critical").color).toBe("#991b1b");
    expect(statusBadge("resolved").color).toBe("#166534");
  });

  test("renders incident summary and timeline", async () => {
    render(<NocOperations />);
    await waitFor(() => expect(screen.getByText("INC-2026-07")).toBeInTheDocument());
    expect(screen.getByText("Backhaul flap on Kilimani tower")).toBeInTheDocument();
  });

  test("restricts access for non-admin roles", () => {
    mockAuth = { status: "auth", role: "support" };
    render(<NocOperations />);
    expect(
      screen.getByText("NOC operations are limited to tenant owners and admins.")
    ).toBeInTheDocument();
  });
});
