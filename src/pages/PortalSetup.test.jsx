import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {it,expect,vi} from 'vitest';
import PortalSetup from './PortalSetup';
const post=vi.fn();
vi.mock('../lib/apiClient',()=>({portalApi:{post:(...args)=>post(...args)}}));
function fill(){
 render(<MemoryRouter><PortalSetup/></MemoryRouter>);
 fireEvent.change(screen.getByLabelText(/ISP workspace/),{target:{value:'Example ISP'}});
 fireEvent.change(screen.getByLabelText(/Account number/),{target:{value:'EXAMPLE-001'}});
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
