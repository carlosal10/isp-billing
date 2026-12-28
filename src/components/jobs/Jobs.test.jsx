import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Jobs from "../../pages/Jobs";
import {
  actorLabel,
  canUseJob,
  computeJobsSummary,
  formatDuration,
} from "./jobsUtils";

const mockAuth = { status: "auth", role: "platform-admin", user: {isSuper:true} };
const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock("../../context/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

vi.mock("../../lib/apiClient", () => ({
  platformApi: {
    get: (...args) => apiGet(...args),
    post: (...args) => apiPost(...args),
  },
}));

describe("jobsUtils", () => {
  it("formats durations and actor labels cleanly", () => {
    expect(formatDuration("2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.450Z")).toBe("450 ms");
    expect(formatDuration("2026-12-01T10:00:00.000Z", "2026-12-01T10:00:03.250Z")).toBe("3.3 s");
    expect(formatDuration("2026-12-01T10:00:00.000Z", "2026-12-01T10:00:25.000Z")).toBe("25 s");
    expect(actorLabel("ops@isp.test", "owner")).toBe("ops@isp.test (owner)");
    expect(actorLabel("", "")).toBe("-");
  });

  it("evaluates role access and job summaries", () => {
    const job = { manualRoles: ["owner"], controlRoles: ["owner", "admin"] };
    expect(canUseJob("owner", true, job, "manual")).toBe(false);
    expect(canUseJob("admin", true, job, "manual")).toBe(false);
    expect(canUseJob("platform-admin", true, job, "manual")).toBe(true);

    expect(
      computeJobsSummary(
        [{ name: "a", paused: true }, { name: "b", paused: false }],
        [{ ok: true }, { ok: false }, { ok: true }]
      )
    ).toEqual({ definitions: 2, pausedCount: 1, successCount: 2, failedCount: 1 });
  });
});

describe("Jobs page", () => {
  beforeEach(() => {
    mockAuth.status = "auth";
    mockAuth.role = "platform-admin";
    mockAuth.user = { isSuper:true };
    vi.spyOn(window,"confirm").mockReturnValue(true);
    apiGet.mockReset();
    apiPost.mockReset();

    apiGet.mockImplementation((url) => {
      if (url === "/jobs/definitions") {
        return Promise.resolve({
          data: [
            {
              name: "billing-expiry",
              cronExpr: "*/15 * * * *",
              timezone: "Africa/Nairobi",
              status: "idle",
              paused: false,
              allowManualRun: true,
              allowPauseResume: true,
              manualRoles: ["owner", "admin"],
              controlRoles: ["owner", "admin"],
              lockTtlMs: 300000,
              lastRun: { startedAt: "2026-12-13T08:00:00.000Z", ok: true, trigger: "scheduled" },
            },
          ],
        });
      }
      if (url === "/jobs/runs") {
        return Promise.resolve({
          data: [
            {
              _id: "run-1",
              name: "billing-expiry",
              trigger: "scheduled",
              triggeredBy: "scheduler",
              triggeredRole: "system",
              startedAt: "2026-12-13T08:00:00.000Z",
              finishedAt: "2026-12-13T08:00:02.000Z",
              ok: true,
            },
          ],
        });
      }
      if (url === "/jobs/actions") {
        return Promise.resolve({
          data: [
            {
              _id: "act-1",
              createdAt: "2026-12-13T07:50:00.000Z",
              name: "billing-expiry",
              action: "run",
              actor: "owner@isp.test",
              role: "owner",
              ok: true,
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
    apiPost.mockResolvedValue({ data: { ok: true } });
  });

  it("restricts operator role from viewing scheduler controls", () => {
    mockAuth.role = "operator";
    render(<Jobs />);
    expect(screen.getByText(/limited to platform super administrators/i)).toBeInTheDocument();
    expect(apiGet).not.toHaveBeenCalled();
  });

  it("renders job definitions, runs, actions, and triggers manual run", async () => {
    render(<Jobs />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "billing-expiry" })).toBeInTheDocument();
    });
    expect(screen.getByText("scheduler (system)")).toBeInTheDocument();
    expect(screen.getByText("owner@isp.test (owner)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith("/jobs/billing-expiry/run", {}, { timeout: 120000 });
    });
  });
});
