import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import PlatformGatewayEvents from "../../pages/PlatformGatewayEvents";

const mockGet = vi.fn();
const mockPost = vi.fn();
let mockAuth = {
  isPlatformAdmin: true,
  status: "auth",
  user: { email: "ops@platform.example" },
};

vi.mock("../../lib/apiClient", () => ({
  platformApi: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

describe("PlatformGatewayEvents page", () => {
  beforeEach(() => {
    mockAuth = {
      isPlatformAdmin: true,
      status: "auth",
      user: { email: "ops@platform.example" },
    };
    mockGet.mockReset();
    mockPost.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/gateway-events/orphans/summary") {
        return Promise.resolve({
          data: {
            total: 1,
            claimed: 0,
            unclaimed: 1,
            stale24h: 1,
            stale72h: 0,
            byProvider: { mpesa: 1 },
            byStatus: { unmatched: 1 },
          },
        });
      }
      if (url === "/gateway-events/orphans") {
        return Promise.resolve({
          data: [
            {
              _id: "evt-1",
              provider: "mpesa",
              kind: "c2b-confirmation",
              eventStatus: "unmatched",
              accountNumber: "ACC-404",
              externalId: "MPESA-99",
              queueAgeHours: 30,
              amount: 1500,
              payload: { TransID: "MPESA-99" },
              headers: {},
            },
          ],
        });
      }
      if (url === "/gateway-events/orphans/evt-1") {
        return Promise.resolve({
          data: {
            _id: "evt-1",
            provider: "mpesa",
            kind: "c2b-confirmation",
            eventStatus: "unmatched",
            accountNumber: "ACC-404",
            externalId: "MPESA-99",
            queueAgeHours: 30,
            amount: 1500,
            payload: { TransID: "MPESA-99" },
            headers: {},
          },
        });
      }
      if (url === "/gateway-events/orphans/evt-1/actions") {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: [] });
    });
    mockPost.mockResolvedValue({ data: { ok: true } });
  });

  test("renders orphan queue summary, event workspace, and allows claiming ownership", async () => {
    render(<PlatformGatewayEvents />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Claim Queue Ownership" })).toBeInTheDocument()
    );
    expect(screen.getByText("Mpesa: 1")).toBeInTheDocument();
    expect(screen.getAllByText("ACC-404").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Claim Queue Ownership" }));
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith(
        "/gateway-events/orphans/evt-1/claim",
        { note: undefined }
      )
    );
  });

  test("blocks non-platform-admin sessions", () => {
    mockAuth = { isPlatformAdmin: false, status: "auth", user: { email: "staff@isp.example" } };
    render(<PlatformGatewayEvents />);
    expect(
      screen.getByText("Platform orphan queue access is limited to platform-admin sessions.")
    ).toBeInTheDocument();
  });
});
