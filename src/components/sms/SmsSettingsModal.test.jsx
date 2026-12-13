import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import SmsSettingsModal from "../SmsSettingsModal";

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock("../../lib/apiClient", () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
  },
}));

describe("SmsSettingsModal", () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/sms/settings") {
        return Promise.resolve({
          data: { enabled: true, primaryProvider: "africastalking", senderId: "SWIFT" },
        });
      }
      if (url === "/sms/templates") {
        return Promise.resolve({ data: [] });
      }
      if (url === "/customers") {
        return Promise.resolve({
          data: [
            {
              _id: "cust-1",
              name: "Grace Wanjiku",
              accountNumber: "ACC-100",
              plan: { _id: "plan-1", name: "Home 10M", price: 2000 },
            },
          ],
        });
      }
      if (url === "/plans") {
        return Promise.resolve({
          data: [{ _id: "plan-1", name: "Home 10M", price: 2000 }],
        });
      }
      return Promise.resolve({ data: {} });
    });

    mockPost.mockImplementation((url) => {
      if (url === "/paylink/admin/create") {
        return Promise.resolve({ data: { shortUrl: "https://isp.example/pl/tok123" } });
      }
      return Promise.resolve({ data: { ok: true } });
    });
  });

  test("switches across settings, templates, and paylink tabs and creates a paylink", async () => {
    render(<SmsSettingsModal standalone />);

    await waitFor(() => expect(screen.getByDisplayValue("SWIFT")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    expect(screen.getByText("payment-link")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Paylink" }));
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Grace Wanjiku (ACC-100)" })).toBeInTheDocument()
    );

    fireEvent.change(screen.getByLabelText("Customer"), { target: { value: "cust-1" } });
    expect(screen.getByText("Home 10M (KES 2000)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create Paylink" }));
    await waitFor(() =>
      expect(screen.getByText("https://isp.example/pl/tok123")).toBeInTheDocument()
    );
  });
});
