import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import CustomersBrowserModal from "./CustomersBrowserModal";

const { get, exportRows, scope } = vi.hoisted(() => ({ get: vi.fn(), exportRows: vi.fn(), scope: { current: "fixture-tenant" } }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ ispId: scope.current }) }));
vi.mock("../lib/apiClient", () => ({ api: { get } }));
vi.mock("../lib/exporters", () => ({ exportRows }));
const first = { _id: "f".repeat(24), name: "First", accountNumber: "A" };
const second = { _id: "e".repeat(24), name: "Second", accountNumber: "B" };
beforeEach(() => { get.mockReset(); exportRows.mockReset(); scope.current = "fixture-tenant"; });

it("requests bounded pages, goes back, exports the current page, and loads only selected full details", async () => {
  get.mockImplementation(async (path, options) => {
    if (path.endsWith('/' + second._id)) return { data: { ...second, billingProfile: { invoiceLeadDays: 7 } } };
    return { data: options.params.cursor ? { items: [second], nextCursor: null } : { items: [first], nextCursor: first._id } };
  });
  const select = vi.fn();
  render(<CustomersBrowserModal open onClose={() => {}} onSelect={select}/>);
  expect(await screen.findByText("First")).toBeVisible();
  expect(get.mock.calls[0][0]).toBe("/customers/browser");
  expect(get.mock.calls[0][1].params).toEqual({ limit: 25, query: "" });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Second")).toBeVisible();
  expect(screen.queryByText("First")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Export this page" }));
  expect(exportRows.mock.calls[0][0].rows).toHaveLength(1);
  expect(exportRows.mock.calls[0][0].rows[0].Name).toBe("Second");
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  await waitFor(() => expect(select).toHaveBeenCalledWith({ ...second, billingProfile: { invoiceLeadDays: 7 } }));
  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(await screen.findByText("First")).toBeVisible();
  expect(get.mock.calls.every(c => c[0] !== "/customers")).toBe(true);
});

it("clears a stale search, ignores the old response, and retries error states", async () => {
  let resolveOld;
  let calls = 0;
  get.mockImplementation((path, options) => {
    if (!options.params.query) return new Promise(resolve => { resolveOld = resolve; });
    if (++calls === 1) return Promise.reject(new Error("Service unavailable"));
    return Promise.resolve({ data: { items: [second], nextCursor: null } });
  });
  render(<CustomersBrowserModal open onClose={() => {}}/>);
  await waitFor(() => expect(resolveOld).toBeTypeOf("function"));
  fireEvent.change(screen.getByLabelText("Filter"), { target: { value: "Second" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable");
  expect(screen.getByRole("button", { name: "Export this page" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Second")).toBeVisible();
  await act(async () => resolveOld({ data: { items: [first], nextCursor: null } }));
  expect(screen.queryByText("First")).not.toBeInTheDocument();
  expect(get.mock.calls.at(-1)[1].params).toEqual({ limit: 25, query: "Second" });
});

it("discards rows, cursors and late detail responses when tenant scope changes", async () => {
  let resolveDetail;
  get.mockImplementation((path, options) => {
    if (path.includes("/by-id/")) return new Promise(resolve => { resolveDetail = resolve; });
    return Promise.resolve({ data: scope.current === "fixture-tenant"
      ? { items: [first], nextCursor: first._id }
      : { items: [second], nextCursor: null } });
  });
  const select = vi.fn();
  const { rerender } = render(<CustomersBrowserModal open onClose={() => {}} onSelect={select}/>);
  expect(await screen.findByText("First")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  await waitFor(() => expect(resolveDetail).toBeTypeOf("function"));
  scope.current = "different-fixture-tenant";
  rerender(<CustomersBrowserModal open onClose={() => {}} onSelect={select}/>);
  expect(screen.queryByText("First")).not.toBeInTheDocument();
  expect(await screen.findByText("Second")).toBeVisible();
  expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  expect(get.mock.calls.at(-1)[1].params).toEqual({ limit: 25, query: "" });
  await act(async () => resolveDetail({ data: first }));
  expect(select).not.toHaveBeenCalled();
});
