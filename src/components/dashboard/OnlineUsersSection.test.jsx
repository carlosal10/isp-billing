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
