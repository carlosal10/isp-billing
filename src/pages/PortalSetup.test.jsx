import React from 'react';
import {act,render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import Login from './Login';
import {beforeEach,it,expect,vi} from 'vitest';
import PortalSetup from './PortalSetup';
const post=vi.fn();
vi.mock('../lib/apiClient',()=>({api:{get:async()=>({data:{ok:true}})},portalApi:{post:(...args)=>post(...args)}}));
vi.mock('../context/AuthContext',()=>({useAuth:()=>({login:vi.fn(),loginCustomer:vi.fn(),loginPlatform:vi.fn()})}));
beforeEach(()=>post.mockReset());
function fill(){
 render(<MemoryRouter><PortalSetup/></MemoryRouter>);
 act(()=>{
  fireEvent.change(screen.getByLabelText(/ISP workspace/),{target:{value:'Example ISP'}});
  fireEvent.change(screen.getByLabelText(/Account number/),{target:{value:'EXAMPLE-001'}});
 });
 expect(screen.getByLabelText(/ISP workspace/)).toHaveValue('Example ISP');
 expect(screen.getByLabelText(/Account number/)).toHaveValue('EXAMPLE-001');
 fireEvent.click(screen.getByRole('button',{name:'Send verification code'}));
}
it('submits both fields then displays verification for a valid challenge',async()=>{
 post.mockResolvedValueOnce({data:{ok:true,challengeId:'a'.repeat(48),message:'If this account can receive messages, a code has been sent.'}});
 fill();
 await waitFor(()=>expect(screen.getByLabelText(/Verification code/)).toBeVisible());
 expect(post).toHaveBeenCalledWith('/auth/challenge',{tenantName:'Example ISP',accountNumber:'EXAMPLE-001'});
 expect(screen.getByRole('status')).toHaveTextContent('If this account');
});
it('does not advance when response has no valid challenge identifier',async()=>{
 post.mockResolvedValueOnce({data:{ok:true,message:'unexpected response'}});
 fill();
 await waitFor(()=>expect(screen.getByRole('alert')).toBeVisible());
 expect(screen.queryByLabelText(/Verification code/)).not.toBeInTheDocument();
 expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('preserves both verification fields and completes a valid challenge',async()=>{
 post.mockResolvedValueOnce({data:{ok:true,challengeId:'b'.repeat(48),message:'Code sent'}})
     .mockResolvedValueOnce({data:{ok:true,message:'PIN saved.'}});
 fill();
 await waitFor(()=>expect(screen.getByLabelText(/Verification code/)).toBeVisible());
 act(()=>{
  fireEvent.change(screen.getByLabelText(/Verification code/),{target:{value:'123456'}});
  fireEvent.change(screen.getByLabelText(/^New PIN/),{target:{value:'654321'}});
  fireEvent.change(screen.getByLabelText(/^Confirm new PIN/),{target:{value:'654321'}});
 });
 expect(screen.getByLabelText(/Verification code/)).toHaveValue('123456');
 expect(screen.getByLabelText(/^New PIN/)).toHaveValue('654321');
 fireEvent.click(screen.getByRole('button',{name:'Verify and save PIN'}));
 expect(await screen.findByRole('heading',{name:'Your PIN is ready'})).toBeVisible();
 expect(post).toHaveBeenLastCalledWith('/auth/challenge/complete',{challengeId:'b'.repeat(48),code:'123456',newPin:'654321'});
});

it('mismatched PINs never submit and can be corrected',async()=>{
 post.mockResolvedValueOnce({data:{ok:true,challengeId:'c'.repeat(48),message:'If this account can receive messages, a code has been sent.'}})
   .mockResolvedValueOnce({data:{ok:true,message:'PIN saved.'}});
 fill(); await waitFor(()=>expect(screen.getByLabelText(/Verification code/)).toBeVisible());
 fireEvent.change(screen.getByLabelText(/Verification code/),{target:{value:'123456'}});
 fireEvent.change(screen.getByLabelText(/^New PIN/),{target:{value:'654321'}});
 fireEvent.change(screen.getByLabelText(/^Confirm new PIN/),{target:{value:'654320'}});
 fireEvent.click(screen.getByRole('button',{name:'Verify and save PIN'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('The PINs do not match');
 expect(post).toHaveBeenCalledTimes(1);
 fireEvent.change(screen.getByLabelText(/^Confirm new PIN/),{target:{value:'654321'}});
 fireEvent.click(screen.getByRole('button',{name:'Verify and save PIN'}));
 expect(await screen.findByRole('heading',{name:'Your PIN is ready'})).toBeVisible();
 expect(post.mock.calls[1][1]).not.toHaveProperty('confirmPin');
});
it('customer login entry opens recovery and returns to sign in after setup',async()=>{
 post.mockResolvedValueOnce({data:{ok:true,challengeId:'d'.repeat(48),message:'If this account can receive messages, a code has been sent.'}})
   .mockResolvedValueOnce({data:{ok:true,message:'PIN saved.'}});
 render(<MemoryRouter initialEntries={['/portal/login']}><Routes>
   <Route path="/portal/login" element={<Login mode="customer"/>}/>
   <Route path="/portal/setup" element={<PortalSetup/>}/>
 </Routes></MemoryRouter>);
 fireEvent.click(await screen.findByRole('link',{name:'Set up or reset your PIN'}));
 expect(await screen.findByRole('heading',{name:'Set up your portal PIN'})).toBeVisible();
 fireEvent.change(screen.getByLabelText(/ISP workspace/),{target:{value:' Fixture ISP '}});
 fireEvent.change(screen.getByLabelText(/Account number/),{target:{value:' FIXTURE-01 '}});
 fireEvent.click(screen.getByRole('button',{name:'Send verification code'}));
 await waitFor(()=>expect(screen.getByLabelText(/Verification code/)).toBeVisible());
 expect(post).toHaveBeenCalledWith('/auth/challenge',{tenantName:'Fixture ISP',accountNumber:'FIXTURE-01'});
 fireEvent.change(screen.getByLabelText(/Verification code/),{target:{value:'123456'}});
 fireEvent.change(screen.getByLabelText(/^New PIN/),{target:{value:'654321'}});
 fireEvent.change(screen.getByLabelText(/^Confirm new PIN/),{target:{value:'654321'}});
 fireEvent.click(screen.getByRole('button',{name:'Verify and save PIN'}));
 fireEvent.click(await screen.findByRole('link',{name:'Sign in to your account'}));
 expect(await screen.findByRole('heading',{name:'Customer Portal'})).toBeVisible();
 expect(post).toHaveBeenCalledTimes(2);
});
