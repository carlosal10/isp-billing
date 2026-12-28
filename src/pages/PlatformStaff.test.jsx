import React from "react";
import { render,screen,fireEvent,waitFor } from "@testing-library/react";
import { vi,it,expect,beforeEach } from "vitest";
import PlatformStaff from "./PlatformStaff";
const auth=vi.hoisted(()=>({status:"auth",authMode:"platform",user:{isSuper:true}}));
const get=vi.hoisted(()=>vi.fn()),post=vi.hoisted(()=>vi.fn()),patch=vi.hoisted(()=>vi.fn());
vi.mock("../context/AuthContext",()=>({useAuth:()=>auth}));
vi.mock("../lib/apiClient",()=>({platformApi:{get,post,patch}}));
beforeEach(()=>{auth.user={isSuper:true};auth.authMode="platform";get.mockReset();post.mockReset();patch.mockReset();});
it("protects super administrators and allows a deliberate support access update",async()=>{
  get.mockResolvedValue({data:{total:2,pageSize:25,items:[{id:"1",username:"Owner",email:"owner@example.test",isSuper:true,isActive:true},{id:"2",username:"Support",email:"support@example.test",isSuper:false,isActive:true}]}});
  patch.mockResolvedValue({data:{ok:true}});
  const confirm=vi.spyOn(window,"confirm").mockReturnValue(true);
  render(<PlatformStaff/>);
  expect(await screen.findByText("Protected")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Disable access"}));
  await waitFor(()=>expect(patch).toHaveBeenCalledWith("/control-center/staff/2/access",{isActive:false}));
  confirm.mockRestore();
});
it("does not load platform staff for tenant or non-super platform identity",()=>{
  auth.authMode="tenant";
  const {rerender}=render(<PlatformStaff/>);
  expect(get).not.toHaveBeenCalled();
  auth.authMode="platform";auth.user={isSuper:false};
  rerender(<PlatformStaff/>);
  expect(get).not.toHaveBeenCalled();
  expect(screen.getByText("Platform super administrator access required.")).toBeVisible();
});
