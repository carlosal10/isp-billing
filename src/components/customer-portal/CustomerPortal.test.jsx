import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import CustomerPortal from "../../pages/CustomerPortal";

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockLogout = vi.fn();
let mockAuth = {
  status: "auth",
  logout: mockLogout,
  user: { displayName: "Jane Subscriber", accountNumber: "ACC-9", tenantName: "Swift Fiber" },
};

vi.mock("../../lib/apiClient", () => ({
  portalApi: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

describe("CustomerPortal page", () => {
  beforeEach(() => {
    mockAuth = {
      status: "auth",
      logout: mockLogout,
      user: { displayName: "Jane Subscriber", accountNumber: "ACC-9", tenantName: "Swift Fiber" },
    };
    mockGet.mockReset();
    mockPost.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/overview") {
        return Promise.resolve({
          data: {
            tenant: { name: "Swift Fiber" },
            customer: {
              name: "Jane Subscriber",
              accountNumber: "ACC-9",
              phone: "254700000001",
              status: "active",
              plan: { name: "Fiber 20M", speed: 20 },
              portalProfile: { hasPin: true },
            },
            balances: { outstandingBalance: 2500, openInvoiceCount: 1 },
            support: { openTickets: 0 },
            network: { activeIncidents: 0, assignedAssets: 1, assets: [] },
          },
        });
      }
      if (url === "/invoices") {
        return Promise.resolve({
          data: [
            {
              _id: "inv-1",
              invoiceNumber: "INV-2026-01",
              status: "issued",
              total: 2500,
              balanceDue: 2500,
              currency: "KES",
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    mockPost.mockResolvedValue({
      data: { paymentId: "pay-9", invoiceId: "inv-1", amount: 2500, customerMessage: "STK push sent." },
    });
  });

  test("renders customer overview, invoices, and initiates M-Pesa STK payment", async () => {
    render(
      <MemoryRouter>
        <CustomerPortal />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText("INV-2026-01")).toBeInTheDocument());
    expect(screen.getByText("Fiber 20M")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pay With M-Pesa" }));
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith("/payments/mpesa/stk", {
        invoiceId: "inv-1",
        phone: "254700000001",
      })
    );
    expect(screen.getByText("STK push sent.")).toBeInTheDocument();
  });

  test("shows sign-in message for unauthenticated visitors", () => {
    mockAuth = { status: "guest", logout: mockLogout, user: null };
    render(
      <MemoryRouter>
        <CustomerPortal />
      </MemoryRouter>
    );
    expect(screen.getByText("Please sign in to access the customer portal.")).toBeInTheDocument();
  });
});
