import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Login from './Login';

const health = vi.hoisted(() => vi.fn());
const login = vi.hoisted(() => vi.fn());
vi.mock('../lib/apiClient', () => ({ api: { get: health } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({
  login, loginCustomer: vi.fn(), loginPlatform: vi.fn(),
}) }));
beforeEach(() => { health.mockReset(); login.mockReset(); });

function open() { render(<MemoryRouter><Login /></MemoryRouter>); }

it('shows a useful retry on a failed connection without submitting credentials', async () => {
  health.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ data: { ok: true } });
  open();
  expect(await screen.findByText(/Could not reach the service/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry connection' }));
  expect(await screen.findByText('Service online')).toBeVisible();
  expect(login).not.toHaveBeenCalled();
});

it('does not report healthy when the API reports not ready', async () => {
  health.mockResolvedValueOnce({ data: { ok: false } });
  open();
  expect(await screen.findByText(/The service is not ready yet/)).toBeVisible();
  expect(screen.queryByText('Service online')).not.toBeInTheDocument();
});

it('shows only the ISP Workspace entry point on default login', async () => {
  health.mockResolvedValue({ data: { ok: true } });
  open();
  expect(await screen.findByRole('heading', { name: 'ISP Workspace' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /platform admin|customer portal|tenant workspace/i })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
});

it('renders a dedicated platform form, not a realm switch', async () => {
  health.mockResolvedValue({ data: { ok: true } });
  render(<MemoryRouter><Login mode="platform" /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Platform Console' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign In To Platform' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'ISP Workspace' })).not.toBeInTheDocument();
});

it('renders a dedicated customer form with PIN setup', async () => {
  health.mockResolvedValue({ data: { ok: true } });
  render(<MemoryRouter><Login mode="customer" /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Customer Portal' })).toBeVisible();
  expect(screen.getByLabelText('Account Number')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Set up or reset your PIN' })).toHaveAttribute('href', '/portal/setup');
});
