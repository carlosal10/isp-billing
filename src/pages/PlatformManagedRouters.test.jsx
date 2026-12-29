import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import PlatformManagedRouters from './PlatformManagedRouters';
const get=vi.hoisted(()=>vi.fn());
const post=vi.hoisted(()=>vi.fn());
vi.mock('../lib/apiClient',()=>({platformApi:{get,post}}));
beforeEach(()=>{get.mockReset();post.mockReset();});
it('offers a platform gateway retry only when enabled and accurately labels queued status',async()=>{
 get.mockResolvedValue({data:{bindings:[],onDemandEnabled:true}});
 post.mockResolvedValue({data:{ok:true,reconciliation:'queued'}});
 render(<PlatformManagedRouters/>);
 const retry=await screen.findByRole('button',{name:'Retry gateway reconciliation'});
 fireEvent.click(retry);
 expect(await screen.findByText('Gateway reconciliation queued. This does not confirm a router is connected.')).toBeVisible();
 expect(post).toHaveBeenCalledWith('/managed-wireguard/routes/reconcile',{});
});
it('hides the retry for the existing bounded mode',async()=>{
 get.mockResolvedValue({data:{bindings:[],onDemandEnabled:false}});
 render(<PlatformManagedRouters/>);
 expect(await screen.findByText('No pending requests.')).toBeVisible();
 expect(screen.queryByRole('button',{name:'Retry gateway reconciliation'})).not.toBeInTheDocument();
});
