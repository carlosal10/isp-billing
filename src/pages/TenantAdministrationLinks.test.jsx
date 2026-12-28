import React from "react";
import { render,screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it,expect } from "vitest";
import TenantAdministrationLinks from "./TenantAdministrationLinks";
it("puts tenant staff and scoped integrations in settings",()=>{
  render(<MemoryRouter><TenantAdministrationLinks role="owner"/></MemoryRouter>);
  expect(screen.getByRole("link",{name:"Staff & team access"})).toHaveAttribute("href","/settings/staff");
  expect(screen.getByRole("link",{name:"Advanced integrations & API keys"})).toHaveAttribute("href","/settings/integrations");
});
it("does not expose staff and integration administration to operators",()=>{
  render(<MemoryRouter><TenantAdministrationLinks role="operator"/></MemoryRouter>);
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
