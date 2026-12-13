import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import Communications from "../../pages/Communications";
import {
  EMPTY_CAMPAIGN_FORM,
  buildCampaignPayload,
  collectTemplateOptions,
} from "./communicationsUtils";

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

describe("Communications page", () => {
  beforeEach(() => {
    mockAuth = { status: "auth", role: "owner" };
    mockGet.mockReset();
    mockPost.mockReset();

    mockGet.mockImplementation((url) => {
      if (url === "/sms/settings") {
        return Promise.resolve({ data: { enabled: true, primaryProvider: "africastalking" } });
      }
      if (url === "/sms/summary") {
        return Promise.resolve({
          data: { total: 42, sent: 40, delivered: 39, failed: 1, skipped: 1, byProvider: [], recentFailures: [] },
        });
      }
      if (url === "/sms/deliveries") {
        return Promise.resolve({
          data: [
            {
              id: "del-1",
              status: "delivered",
              templateType: "reminder-3",
              provider: "africastalking",
              bodyPreview: "Your plan renews in 3 days",
              customer: { name: "Grace", accountNumber: "ACC-12" },
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    mockPost.mockResolvedValue({
      data: {
        counts: { total: 5, sendable: 4, skipped: 1, missingPhone: 0 },
        sample: [{ customerId: "c1", name: "Grace", allowed: true, messagePreview: "Hi Grace" }],
      },
    });
  });

  test("collects template options and coerces campaign audience limits", () => {
    expect(collectTemplateOptions([{ type: "reminder-5" }], [{ templateType: "broadcast" }])).toEqual([
      "broadcast",
      "reminder-5",
    ]);
    const payload = buildCampaignPayload({
      ...EMPTY_CAMPAIGN_FORM,
      audience: { ...EMPTY_CAMPAIGN_FORM.audience, limit: "150" },
    });
    expect(payload.audience.limit).toBe(150);
  });

  test("renders notification center and previews a campaign", async () => {
    render(<Communications />);

    await waitFor(() => expect(screen.getByText("Your plan renews in 3 days")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    await waitFor(() =>
      expect(screen.getByText("Preview ready: 4 sendable of 5.")).toBeInTheDocument()
    );
  });

  test("restricts access for non-admin roles", () => {
    mockAuth = { status: "auth", role: "operator" };
    render(<Communications />);
    expect(
      screen.getByText("Communications governance is limited to tenant owners and admins.")
    ).toBeInTheDocument();
  });
});
