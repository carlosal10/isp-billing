import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import PortalSetup from './PortalSetup';
import { portalApi } from '../lib/apiClient';

const controls = vi.hoisted(() => ({}));
vi.mock('../lib/apiClient', () => ({ portalApi: { post: vi.fn() } }));
vi.mock('../components/ui/Field', async (loadOriginal) => {
  const original = await loadOriginal();
  return { Field: (props) => {
    controls[props.label] = props.children.props.onChange;
    return <original.Field {...props} />;
  } };
});
beforeEach(() => { vi.clearAllMocks(); });

it('preserves both enrollment fields when input changes are batched', async () => {
  portalApi.post.mockResolvedValue({ data: { challengeId: 'challenge-fixture', message: 'If this account can receive messages, a code has been sent.' } });
  render(<MemoryRouter><PortalSetup /></MemoryRouter>);
  const changeWorkspace = controls['ISP workspace'];
  const changeAccount = controls['Account number'];
  act(() => {
    changeWorkspace({ target: { value: 'Unknown Fiber' } });
    changeAccount({ target: { value: 'UNKNOWN' } });
  });
  expect(screen.getByLabelText(/ISP workspace/)).toHaveValue('Unknown Fiber');
  expect(screen.getByLabelText(/Account number/)).toHaveValue('UNKNOWN');
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  expect(await screen.findByLabelText(/Verification code/)).toBeVisible();
  expect(portalApi.post).toHaveBeenCalledWith('/auth/challenge', { tenantName: 'Unknown Fiber', accountNumber: 'UNKNOWN' });
  portalApi.post.mockResolvedValue({ data: { ok: true, message: 'PIN saved.' } });
  const changeCode = controls['Verification code'];
  const changePin = controls['New PIN'];
  act(() => {
    changeCode({ target: { value: '123456' } });
    changePin({ target: { value: '654321' } });
  });
  expect(screen.getByLabelText(/Verification code/)).toHaveValue('123456');
  expect(screen.getByLabelText(/New PIN/)).toHaveValue('654321');
  fireEvent.click(screen.getByRole('button', { name: 'Verify and save PIN' }));
  expect(await screen.findByRole('heading', { name: 'Your PIN is ready' })).toBeVisible();
  expect(portalApi.post).toHaveBeenLastCalledWith('/auth/challenge/complete', {
    challengeId: 'challenge-fixture', code: '123456', newPin: '654321',
  });
});
