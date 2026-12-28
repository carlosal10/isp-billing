import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import PlatformControlCenter from './PlatformControlCenter';
const get=vi.hoisted(()=>vi.fn());
const auth=vi.hoisted(()=>({status:'auth',user:{isSuper:true}}));
vi.mock('../context/AuthContext',()=>({useAuth:()=>auth}));
vi.mock('../lib/apiClient',()=>({platformApi:{get}}));
beforeEach(()=>{auth.status='auth';auth.user={isSuper:true};get.mockReset();});
it('shows genuine platform totals and workspace metrics without tenant customer details',async()=>{
  get.mockImplementation(path=>Promise.resolve({data:path.endsWith('/overview')?{counts:{tenants:2,customers:6},infrastructure:{jobsEnabled:false,managedRelayEnabled:false}}:{total:2,pageSize:25,items:[{id:'1',name:'Demo ISP',customers:4,activeEntitlements:3,routers:1,verifiedRouters:1,staff:2}]}}));
  render(<MemoryRouter><PlatformControlCenter/></MemoryRouter>);
  expect(await screen.findByText('Demo ISP')).toBeVisible();
  expect(screen.getAllByText('Disabled',{exact:true})).toHaveLength(2);
  expect(screen.getByRole('link',{name:'System jobs'})).toHaveAttribute('href','/platform/jobs');
});
it('does not fetch cross-tenant data without platform super authority',()=>{
  auth.user={isSuper:false};
  render(<MemoryRouter><PlatformControlCenter/></MemoryRouter>);
  expect(screen.getByText('Platform super administrator access required.')).toBeVisible();
  expect(get).not.toHaveBeenCalled();
});
