import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import PaymentsModal from "../PaymentsModal";

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
const mockDelete = vi.fn();
let mockRole = "owner";

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    put: (...args) => mockPut(...args),
    delete: (...args) => mockDelete(...args),
  },
}));

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => ({ role: mockRole }),
}));

describe("PaymentsModal billing workspace", () => {
  beforeEach(() => {
    mockRole = "owner";
    mockGet.mockReset();
    mockPost.mockReset();
    mockPut.mockReset();
    mockDelete.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/payments") {
        return Promise.resolve({
          data: [
            {
              _id: "pay-1",
              customerName: "Jane Subscriber",
              invoiceNumber: "INV-001",
              amount: 2500,
              currency: "KES",
              method: "mpesa",
              status: "Validated",
              createdAt: "2026-10-01T10:00:00Z",
            },
          ],
        });
      }
      if (url === "/invoices") {
        return Promise.resolve({
          data: [
            {
              _id: "inv-1",
              invoiceNumber: "INV-001",
              customerName: "Jane Subscriber",
              total: 2500,
              amountPaid: 0,
              amountCredited: 0,
              balanceDue: 2500,
              status: "issued",
              dueDate: "2026-10-15T00:00:00Z",
            },
          ],
        });
      }
      if (url === "/plans") return Promise.resolve({ data: [] });
      if (url === "/finance/summary") return Promise.resolve({ data: { totalInvoiced: 2500 } });
      if (url === "/finance/invoice-aging") return Promise.resolve({ data: { buckets: {}, rows: [] } });
      if (url === "/finance/credits") return Promise.resolve({ data: [] });
      if (url === "/finance/ledger") return Promise.resolve({ data: [] });
      if (url === "/payments/events") return Promise.resolve({ data: [] });
      return Promise.resolve({ data: {} });
    });
  });

  test("renders billing workspace tabs and opens payment adjustment dialog", async () => {
    render(<PaymentsModal standalone />);

    expect(screen.getByRole("heading", { name: "Billing workspace" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Jane Subscriber")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Refund" }));
    expect(screen.getByRole("dialog", { name: "Record payment adjustment" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Adjustment reason/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Record payment adjustment" })).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Invoices" }));
    expect(screen.getByRole("heading", { name: "Invoices" })).toBeInTheDocument();
    expect(screen.getByText("INV-001")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Finance" }));
    await waitFor(() => expect(screen.getByText("KES 2500.00")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Reconciliation" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Payment Reconciliation" })).toBeInTheDocument()
    );
  });

  test("restricts Finance tab for non-admin roles", async () => {
    mockRole = "operator";
    render(<PaymentsModal standalone />);

    await waitFor(() => expect(screen.getByText("Jane Subscriber")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Finance" }));
    expect(
      screen.getByText("Finance reporting is restricted to owner and admin roles.")
    ).toBeInTheDocument();
  });
});
