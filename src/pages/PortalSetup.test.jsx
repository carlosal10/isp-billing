import React from 'react';
import {act,render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach,it,expect,vi} from 'vitest';
import PortalSetup from './PortalSetup';
const post=vi.fn();
vi.mock('../lib/apiClient',()=>({portalApi:{post:(...args)=>post(...args)}}));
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
  fireEvent.change(screen.getByLabelText(/New PIN/),{target:{value:'654321'}});
 });
 expect(screen.getByLabelText(/Verification code/)).toHaveValue('123456');
 expect(screen.getByLabelText(/New PIN/)).toHaveValue('654321');
 fireEvent.click(screen.getByRole('button',{name:'Verify and save PIN'}));
 expect(await screen.findByRole('heading',{name:'Your PIN is ready'})).toBeVisible();
 expect(post).toHaveBeenLastCalledWith('/auth/challenge/complete',{challengeId:'b'.repeat(48),code:'123456',newPin:'654321'});
});
