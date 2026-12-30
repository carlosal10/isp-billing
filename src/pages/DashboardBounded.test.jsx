import React from 'react';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import Dashboard from './Dashboard';
const state=vi.hoisted(()=>({tenant:'tenant-a',router:'router-a',get:vi.fn(),post:vi.fn(),responses:{}}));
vi.mock('../context/AuthContext',()=>({useAuth:()=>({isAuthenticated:true,token:'fixture',ispId:state.tenant,user:{displayName:state.tenant}})}));
vi.mock('../context/ServerContext',()=>({useServer:()=>({selected:state.router})}));
vi.mock('../lib/apiClient',()=>({api:{get:state.get,post:state.post}}));
vi.mock('../components/dashboard/usePageVisibility',()=>({usePageVisibility:()=>true}));
vi.mock('../components/StatsCards',()=>({default:({stats})=><span data-testid="tenant-stat">{stats.totalCustomers}</span>}));
vi.mock('../components/UsageModal',()=>({default:()=>null}));
vi.mock('../components/CustomerDetailsModal',()=>({default:()=>null}));
vi.mock('../components/CustomerDetailsPanel',()=>({default:({customer})=><span>Details: {customer.name}</span>}));
vi.mock('../components/CustomersBrowserModal',()=>({default:()=>null}));
vi.mock('../components/dashboard/CollectionsTrendCard',()=>({CollectionsTrendCard:()=>null}));
vi.mock('../components/dashboard/CustomerPortalAccess',()=>({CustomerPortalAccess:()=>null}));
const summary=name=>({accountNumber:'billing-account',name,phone:'fixture',status:'active'});
const billing=count=>({counts:{totalCustomers:count,dueCount:60,expiredCount:12,staticInactiveCount:3},dueSoon:{page:1,pages:3,total:60,pageSize:25,rows:[]},expired:{page:1,pages:1,total:12,pageSize:25,rows:[]},collections:{days:[]}});
beforeEach(()=>{
 state.tenant='tenant-a';state.router='router-a';state.responses={};state.get.mockReset();state.post.mockReset();
 state.get.mockImplementation((path,options)=>{
  const tenant=state.tenant;
  if(path==='/stats')return Promise.resolve({data:{totalCustomers:tenant==='tenant-a'?111:222,activePlans:0,pendingInvoices:0}});
  if(path==='/stats/billing-overview')return Promise.resolve({data:{...billing(tenant==='tenant-a'?111:222),dueSoon:{...billing(1).dueSoon,page:options.params.duePage}}});
  if(path==='/mikrotik/status')return Promise.resolve({data:{ok:true,connected:true,identity:tenant}});
  if(path==='/pppoe/active')return Promise.resolve({data:{users:[{username:'actual-router-name',address:'192.0.2.1'}]}});
  if(['/hotspot/active','/static/active'].includes(path))return Promise.resolve({data:{users:[]}});
  if(path==='/customers/search')return Promise.resolve({data:[{_id:'abc',name:'Search result'}]});
  if(path==='/customers/by-id/abc')return Promise.resolve({data:{_id:'abc',name:'Full selected customer'}});
  return Promise.reject(Error('Unexpected path '+path));
 });
 state.post.mockImplementation((path,body)=>path==='/stats/session-customers'?(state.responses[state.tenant]||Promise.resolve({data:{items:body.sessions.map(()=>summary('Matched '+state.tenant)),partial:false}})):Promise.resolve({data:{ok:true}}));
});
it('actual Dashboard keeps whole tenant counts, bounded paging, exact router action and selected detail',async()=>{
 render(<Dashboard/>);expect(await screen.findByText('Matched tenant-a')).toBeVisible();expect(await screen.findByTestId('tenant-stat')).toHaveTextContent('111');
 const nav=await screen.findByRole('navigation',{name:'Due account pages'});expect(within(nav).getByText('Page 1 of 3 · 60 accounts')).toBeVisible();
 fireEvent.click(within(nav).getByRole('button',{name:'Next'}));await waitFor(()=>expect(screen.getByRole('navigation',{name:'Due account pages'})).toHaveTextContent('Page 2 of 3'));
 expect(state.get.mock.calls.every(([p])=>p!=='/customers'&&p!=='/payments')).toBe(true);expect(state.post.mock.calls.find(([p])=>p==='/stats/session-customers')[1].sessions).toEqual([{source:'PPPoE',account:'actual-router-name',ip:null}]);
 fireEvent.click(screen.getByRole('button',{name:'Disable',exact:true}));await waitFor(()=>expect(state.post).toHaveBeenCalledWith('/pppoe/actual-router-name/disable',undefined,{headers:{'x-isp-server':'router-a'}}));
 fireEvent.change(screen.getByRole('textbox',{name:'Search customers'}),{target:{value:'Search'}});fireEvent.click(await screen.findByText('Search result'));expect(await screen.findByText('Details: Full selected customer')).toBeVisible();
});
it('late old tenant response cannot populate new tenant sessions',async()=>{
 let resolve;state.responses['tenant-a']=new Promise(r=>resolve=r);
 const page=render(<Dashboard/>);await waitFor(()=>expect(state.post.mock.calls.some(([p])=>p==='/stats/session-customers')).toBe(true));
 state.tenant='tenant-b';page.rerender(<Dashboard/>);expect(await screen.findByText('Matched tenant-b')).toBeVisible();expect(screen.getByTestId('tenant-stat')).toHaveTextContent('222');
 await act(async()=>resolve({data:{items:[summary('Old tenant name')],partial:false}}));expect(screen.queryByText('Old tenant name')).not.toBeInTheDocument();
});
