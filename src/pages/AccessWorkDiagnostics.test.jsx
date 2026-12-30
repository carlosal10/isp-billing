import React from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import OperationsHealth from './OperationsHealth';
const get=vi.hoisted(()=>vi.fn());
const post=vi.hoisted(()=>vi.fn());
const auth=vi.hoisted(()=>({role:'owner',status:'auth',ispId:'tenant-a'}));
vi.mock('../lib/apiClient',()=>({api:{get,post}}));
vi.mock('../context/AuthContext',()=>({useAuth:()=>auth}));
const cid='a'.repeat(24), wid='b'.repeat(24), cursor='c'.repeat(24);
const snapshot={score:70,label:'watch',modules:[{key:'service_delivery',label:'Service delivery',status:'watch',metrics:{overdueAccessSync:1}}],issues:[],severityCounts:{}};
function response(params,items,nextCursor=null){return {data:{queue:params.queue,view:params.view,generatedAt:'2026-12-30T12:00:00Z',items,nextCursor}};}
const row={id:wid,kind:'access-sync',classification:'overdue',status:'pending',attempts:1,customer:{id:cid,status:'active'},nextAttemptAt:'2026-12-30T11:40:00Z'};
beforeEach(()=>{auth.role='owner';auth.ispId='tenant-a';post.mockReset();get.mockReset().mockImplementation((path,options)=>{
 if(path==='/ops-health/summary')return Promise.resolve({data:snapshot});
 if(path==='/ops-health/access-work') return Promise.resolve(response(options.params,options.params.cursor?[]:[row],options.params.cursor?null:cursor));
 return Promise.reject(Error('unexpected'));
});});
it('actual Operations Health entry opens review only on demand, follows exact customer link and pages without writing',async()=>{
 render(<MemoryRouter><OperationsHealth/></MemoryRouter>);
 await screen.findByText('Service delivery');
 expect(get.mock.calls.filter(c=>c[0]==='/ops-health/access-work')).toHaveLength(0);
 fireEvent.click(screen.getByRole('button',{name:'Review access work'}));
 const region=screen.getByRole('region',{name:'Access work diagnostics'});
 expect(await within(region).findByText('access sync · overdue')).toBeVisible();
 expect(within(region).getByRole('link',{name:/Review customer/})).toHaveAttribute('href','/customers?customerId='+cid);
 expect(within(region).getByText(/not distinct customers/)).toBeVisible();
 fireEvent.click(within(region).getByRole('button',{name:'Next work page'}));
 expect(await within(region).findByText(/No matching records on this page/)).toBeVisible();
 expect(get).toHaveBeenLastCalledWith('/ops-health/access-work',expect.objectContaining({params:{queue:'access',view:'overdue',limit:25,cursor}}));
 fireEvent.change(within(region).getByLabelText('Work queue'),{target:{value:'network'}});
 await waitFor(()=>expect(get).toHaveBeenLastCalledWith('/ops-health/access-work',expect.objectContaining({params:{queue:'network',view:'overdue',limit:25}})));
 expect(post).not.toHaveBeenCalled();
});
it('tenant switch hides old rows immediately; failed refresh is unavailable rather than zero',async()=>{
 const {rerender}=render(<MemoryRouter><OperationsHealth/></MemoryRouter>);
 fireEvent.click(screen.getByRole('button',{name:'Review access work'}));
 expect(await screen.findByText('access sync · overdue')).toBeVisible();
 auth.ispId='tenant-b';
 rerender(<MemoryRouter><OperationsHealth/></MemoryRouter>);
 expect(screen.queryByText('access sync · overdue')).not.toBeInTheDocument();
 get.mockImplementation((path)=>path==='/ops-health/summary'?Promise.resolve({data:snapshot}):Promise.reject(Error('raw error')));
 fireEvent.click(screen.getByRole('button',{name:'Review access work'}));
 expect(await screen.findByText(/Access work could not be verified/)).toBeVisible();
 expect(screen.queryByText(/No matching records/)).not.toBeInTheDocument();
 expect(screen.queryByText('raw error')).not.toBeInTheDocument();
});
it('operator role has no review control and no queue request',()=>{
 auth.role='operator';render(<MemoryRouter><OperationsHealth/></MemoryRouter>);
 expect(screen.queryByRole('button',{name:'Review access work'})).not.toBeInTheDocument();
 expect(get).not.toHaveBeenCalled();
});
