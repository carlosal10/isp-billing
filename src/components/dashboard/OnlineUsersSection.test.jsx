import React from "react";
import { render, screen, within } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { OnlineUsersSection } from "./OnlineUsersSection";

it("formats each subscriber and known page totals without hiding exact bytes", () => {
  render(<OnlineUsersSection enrichedOnline={[
    { source:"PPPoE", accountNumber:"sample", bytesIn:2577165289, bytesOut:31517518848 },
    { source:"Static", accountNumber:"unknown", bytesIn:null, bytesOut:null },
  ]} isAuthedContext acting={{}} showStatic onToggleStatic={vi.fn()} onToggleHotspot={vi.fn()} />);
  const known=screen.getByRole("row",{name:/sample/});
  expect(within(known).getByText("2.58 GB")).toHaveAttribute("title","2,577,165,289 bytes");
  expect(within(known).getByText("31.52 GB")).toHaveAttribute("title","31,517,518,848 bytes");
  expect(within(screen.getByRole("row",{name:/unknown/})).getAllByText("—")).toHaveLength(2);
  const total=screen.getByRole("row",{name:/Known page totals/});
  expect(within(total).getByText("2.58 GB")).toBeVisible();
  expect(within(total).getByText("31.52 GB")).toBeVisible();
});

it("displays account-level recorded usage separately from session counters",()=>{
  render(<OnlineUsersSection enrichedOnline={[
    {source:"PPPoE",accountNumber:"active",bytesIn:42,bytesOut:56,rollingUsage:{quality:"radius_recorded",uploadBytes:"2000000000",downloadBytes:"3000000000",intervals:2,observedFrom:"2026-12-28T10:00:00Z",observedTo:"2026-12-28T10:05:00Z"}},
    {source:"PPPoE",accountNumber:"missing",bytesIn:0,bytesOut:0},
    {source:"Static",accountNumber:"static",rollingUsage:{quality:"radius_recorded",uploadBytes:"9",downloadBytes:"9",intervals:1}},
  ]} isAuthedContext acting={{}} showStatic onToggleStatic={vi.fn()} onToggleHotspot={vi.fn()}/>);
  const row=screen.getByRole("row",{name:/^PPPoE active/});
  expect(within(row).getByText("42 B")).toBeVisible();
  expect(within(row).getByText("56 B")).toBeVisible();
  expect(within(row).getByText("5 GB")).toBeVisible();
  expect(within(row).getByText("↑ 2 GB · ↓ 3 GB")).toBeVisible();
  expect(within(screen.getByRole("row",{name:/PPPoE missing/})).getByText("Not recorded")).toBeVisible();
  expect(within(screen.getByRole("row",{name:/Static static/})).getByText("Not applicable")).toBeVisible();
});