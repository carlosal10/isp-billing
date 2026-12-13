import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import SupportOperations from "../../pages/SupportOperations";

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
let mockAuth = { status: "auth", role: "owner" };

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    put: (...args) => mockPut(...args),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

describe("SupportOperations page", () => {
  beforeEach(() => {
    mockAuth = { status: "auth", role: "owner" };
    mockGet.mockReset();
    mockGet.mockImplementation((url) => {
      if (url === "/support/summary") {
        return Promise.resolve({
          data: { openTickets: 4, overdueTickets: 1, activeWorkOrders: 2, completedWorkOrders: 3 },
        });
      }
      if (url === "/support/tickets") {
        return Promise.resolve({
          data: [
            {
              _id: "t1",
              ticketNumber: "TCK-101",
              title: "Link down at Westlands",
              priority: "high",
              status: "open",
              channel: "phone",
            },
          ],
        });
      }
      if (url === "/support/work-orders") {
        return Promise.resolve({
          data: [
            {
              _id: "wo1",
              orderNumber: "WO-55",
              summary: "Splice drop cable",
              type: "repair",
              priority: "high",
              status: "scheduled",
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
  });

  test("renders support tickets and work orders", async () => {
    render(<SupportOperations />);

    await waitFor(() => expect(screen.getByText("TCK-101")).toBeInTheDocument());
    expect(screen.getByText("Link down at Westlands")).toBeInTheDocument();
    expect(screen.getByText("WO-55")).toBeInTheDocument();
    expect(screen.getByText("Splice drop cable")).toBeInTheDocument();
  });

  test("restricts non-admin roles", () => {
    mockAuth = { status: "auth", role: "operator" };
    render(<SupportOperations />);
    expect(
      screen.getByText("Support operations are limited to tenant owners and admins.")
    ).toBeInTheDocument();
  });
});
