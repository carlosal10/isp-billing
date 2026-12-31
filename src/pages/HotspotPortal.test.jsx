import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import HotspotPortal from "./HotspotPortal";
import { api } from "../lib/apiClient";

vi.mock("../lib/apiClient", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe("HotspotPortal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      data: {
        tenant: {
          name: "SwiftFiber Wi-Fi",
          slug: "swiftfiber",
          primaryColor: "#0f766e",
          supportPhone: "0700123456",
          portalWelcome: "Instant Wi-Fi access",
        },
        checkoutEnabled: true, voucherEnabled: true,
        plans: [
          {
            _id: "plan-1",
            name: "2 Hours Express",
            price: 50,
            duration: "2h",
            speed: "5M/2M",
            deviceLimit: 2,
          },
        ],
      },
    });
  });

  it("renders tenant branding, plans, and redeems a voucher without submitting credentials to user-provided login destination", async () => {
    api.post.mockResolvedValueOnce({
      data: {
        ok: true,
        provisioned:true,
        voucherCode: "SF-ABCD-1234",
        username: "VCH998877",
        password: "PASS1234",
        plan: { name: "2 Hours Express", duration: "2h", speed: "5M/2M" },
        expiresAt: new Date(Date.now() + 7200000).toISOString(),
      },
    });

    render(
      <MemoryRouter
        initialEntries={[
          "/hotspot/swiftfiber?mac=AA:BB:CC:DD:EE:FF&link-login-only=http://10.5.50.1/login&dst=https://example.com",
        ]}
      >
        <Routes>
          <Route path="/hotspot/:tenantSlug" element={<HotspotPortal />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText("SwiftFiber Wi-Fi")).toBeTruthy();
    expect(screen.getByText("2 Hours Express")).toBeTruthy();
    expect(screen.getByText(/AA:BB:CC:DD:EE:FF/)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Redeem Voucher" }));
    fireEvent.change(screen.getByLabelText("Voucher Code"), {
      target: { value: "SF-ABCD-1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Redeem Voucher/i }));

    await waitFor(() => {
      expect(screen.getByText("VCH998877")).toBeTruthy();
    });
    expect(screen.getByText("PASS1234")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect to Internet Now" })).not.toBeInTheDocument();
    expect(document.querySelector('form[action*="10.5.50.1"]')).toBeNull();
    expect(screen.getByText(/Automatic sign-in is disabled/)).toBeTruthy();
  });
});

it('disables unverified checkout when backend reports it unavailable',async()=>{
 api.get.mockResolvedValue({data:{tenant:{name:'Fixture Wi-Fi'},checkoutEnabled:false,voucherEnabled:true,plans:[]}});
 render(<MemoryRouter initialEntries={['/hotspot/fixture']}><Routes><Route path="/hotspot/:tenantSlug" element={<HotspotPortal/>}/></Routes></MemoryRouter>);
 await screen.findByText(/Payment checkout is unavailable/);
 expect(screen.getByRole('tab',{name:'Buy with M-Pesa'})).toBeDisabled();
 expect(screen.getByRole('tab',{name:'Redeem Voucher'})).toHaveAttribute('aria-selected','true');
 expect(api.post).not.toHaveBeenCalled();
});

it('never exposes credentials when the voucher provider reports unconfirmed provisioning',async()=>{
 api.get.mockResolvedValue({data:{tenant:{name:'Fixture Wi-Fi'},checkoutEnabled:false,voucherEnabled:true,plans:[]}});
 api.post.mockResolvedValueOnce({data:{ok:true,provisioned:false,username:'UNCONFIRMED-USER',password:'UNCONFIRMED-PASS'}});
 render(<MemoryRouter initialEntries={['/hotspot/fixture']}><Routes><Route path="/hotspot/:tenantSlug" element={<HotspotPortal/>}/></Routes></MemoryRouter>);
 await screen.findByText(/Payment checkout is unavailable/);
 fireEvent.change(screen.getByLabelText("Voucher Code"),{target:{value:"FIXTURE-1234"}});
 fireEvent.click(screen.getByRole("button",{name:/Redeem Voucher/i}));
 await screen.findByText(/Voucher provisioning has not been confirmed/);
 expect(screen.queryByText("UNCONFIRMED-PASS")).not.toBeInTheDocument();
});

it('sends exact claimed site context and keeps paid and voucher activation gated', async () => {
  const routerId = '111111111111111111111111';
  api.get.mockResolvedValue({data:{tenant:{name:'Fixture Wi-Fi'},checkoutEnabled:false,voucherEnabled:false,plans:[]}});
  render(<MemoryRouter initialEntries={[`/hotspot/fixture?router=${routerId}&site=demo-site`]}><Routes><Route path="/hotspot/:tenantSlug" element={<HotspotPortal/>}/></Routes></MemoryRouter>);
  await screen.findByRole('heading',{name:'Fixture Wi-Fi'});
  expect(api.get).toHaveBeenCalledWith('/public/hotspot/fixture/portal',{params:{routerId,hotspotServer:'demo-site'}});
  expect(screen.getByRole('tab',{name:'Buy with M-Pesa'})).toBeDisabled();
  expect(screen.getByRole('tab',{name:'Redeem Voucher'})).toBeDisabled();
  expect(api.post).not.toHaveBeenCalled();
});
