import React from 'react';
import {render,screen,fireEvent,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach,expect,it,vi} from 'vitest';
import NetworkSubscribers from './NetworkSubscribers';
import PlatformManagedRouters from '../pages/PlatformManagedRouters';
const {get,post,platformGet,platformPost}=vi.hoisted(()=>({get:vi.fn(),post:vi.fn(),platformGet:vi.fn(),platformPost:vi.fn()}));
vi.mock('../lib/apiClient',()=>({api:{get,post},platformApi:{get:platformGet,post:platformPost}}));
const a={_id:'a'.repeat(24),routerId:'b'.repeat(24),customerId:'c'.repeat(24),username:'existing',pppProfile:'Basic',accessType:'pppoe',authenticationMode:'local',provisioningMode:'link',desiredState:'suspended',status:'provisioning'};
beforeEach(()=>{vi.resetAllMocks();get.mockImplementation(path=>Promise.resolve({data:path==='/customers'?[{_id:a.customerId,name:'Synthetic'}]:{items:[a],localReconciliationEnabled:true}}));});
it('uses actual subscriber entry point and requires exact confirmation before execute',async()=>{
 post.mockResolvedValueOnce({data:{reviewId:'review',username:'existing',profile:'Basic',rateLimit:'7M/7M',paidThrough:new Date().toISOString(),routerDisabled:false,ownershipMarked:true,desiredState:'present',expiresAt:new Date(Date.now()+120000).toISOString()}}).mockResolvedValueOnce({data:{status:'confirmed',observedState:'present'}});
 render(<MemoryRouter><NetworkSubscribers routers={[{_id:a.routerId,name:'Synthetic router'}]} canManage customerId={a.customerId}/></MemoryRouter>);
 fireEvent.click(await screen.findByRole('button',{name:'Review local reconciliation'}));
 fireEvent.click(screen.getByRole('button',{name:'Review exact account'}));
 const execute=await screen.findByRole('button',{name:'Execute reviewed reconciliation'});
 expect(execute).toBeDisabled();fireEvent.change(screen.getByLabelText('Confirm username'),{target:{value:'existing'}});
 expect(execute).not.toBeDisabled();fireEvent.click(execute);
 expect(await screen.findByText('Router confirmed reviewed local account access state.')).toBeVisible();
 expect(post).toHaveBeenCalledWith('/network/assignments/'+a._id+'/local-reconciliation/review',{});
 expect(post).toHaveBeenCalledWith('/network/assignments/'+a._id+'/local-reconciliation/execute',{reviewId:'review',confirmUsername:'existing'},{timeout:150000});
});
it('legacy feature off does not add a control button',async()=>{
 get.mockImplementation(path=>Promise.resolve({data:path==='/customers'?[]:{items:[a],localReconciliationEnabled:false}}));
 render(<MemoryRouter><NetworkSubscribers routers={[]} canManage/></MemoryRouter>);
 await screen.findByText('existing');expect(screen.queryByRole('button',{name:'Review local reconciliation'})).not.toBeInTheDocument();
});
it('platform grant requires explicit private transport and credential acknowledgement',async()=>{
 platformGet.mockImplementation(path=>Promise.resolve({data:path==='/managed-wireguard/routes/pending'?{bindings:[]}:{transport:{type:'legacy',tunnelHost:'10.8.0.2'},grant:null,current:false}}));
 platformPost.mockResolvedValue({data:{}});
 render(<PlatformManagedRouters/>);
 fireEvent.change(screen.getByLabelText('Workspace ID'),{target:{value:'1'.repeat(24)}});
 fireEvent.change(screen.getByLabelText('Router ID'),{target:{value:'2'.repeat(24)}});
 fireEvent.click(screen.getByRole('button',{name:'Review router control'}));
 const approve=await screen.findByRole('button',{name:'Approve exact router control'});expect(approve).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(approve);
 expect(platformPost).toHaveBeenCalledWith('/local-ppp-control/approve',{tenantId:'1'.repeat(24),routerId:'2'.repeat(24),confirmHost:'10.8.0.2',confirmTransport:'legacy',confirmCapability:true});
});
