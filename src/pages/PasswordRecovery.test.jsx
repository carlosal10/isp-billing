import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {it,expect,vi} from 'vitest';
import ForgotPassword from './ForgotPassword';
import ResetPassword from './ResetPassword';
const post=vi.fn();
vi.mock('../lib/apiClient',()=>({api:{post:(...args)=>post(...args)}}));
it('does not falsely confirm email delivery when password recovery endpoint is unavailable',async()=>{
 post.mockRejectedValue({response:{status:404}});
 render(<MemoryRouter><ForgotPassword/></MemoryRouter>);
 fireEvent.change(screen.getByLabelText(/^Email/),{target:{value:'person@example.test'}});
 fireEvent.click(screen.getByRole('button',{name:'Send reset link'}));
 await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('currently unavailable'));
 expect(screen.queryByText(/reset link has been sent/)).not.toBeInTheDocument();
});
it('does not claim password reset succeeded when the endpoint rejected the token',async()=>{
 post.mockRejectedValue({response:{status:400}});
 render(<MemoryRouter initialEntries={['/reset-password?token=fixture']}><ResetPassword/></MemoryRouter>);
 fireEvent.change(screen.getByLabelText('New password (min 8 chars)'),{target:{value:'new-password'}});
 fireEvent.change(screen.getByLabelText('Confirm new password'),{target:{value:'new-password'}});
 fireEvent.click(screen.getByRole('button',{name:'Reset password'}));
 await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('invalid or expired'));
 expect(screen.queryByText(/Password has been reset/)).not.toBeInTheDocument();
});
