import React from "react";
import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { RollingUsageCell } from "./RollingUsageCell";
it("labels measured 24-hour minimum and precise directions",()=>{
  render(<table><tbody><tr><RollingUsageCell usage={{quality:'observed_minimum',uploadBytes:'2000000000',downloadBytes:'3000000000',observedFrom:'2026-12-28T00:00:00Z',observedTo:'2026-12-28T01:00:00Z'}}/></tr></tbody></table>);
  expect(screen.getByText("≥ 5 GB")).toBeVisible();
  expect(screen.getByText("↑ 2 GB · ↓ 3 GB")).toBeVisible();
});
it("does not invent a zero for missing measurements",()=>{
  render(<table><tbody><tr><RollingUsageCell usage={null}/></tr></tbody></table>);
  expect(screen.getByText("Not measured")).toBeVisible();
});
