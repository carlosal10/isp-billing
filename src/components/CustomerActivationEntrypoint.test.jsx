import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import CustomersModal from './CustomersModal';
import CustomerDetailsModal from './CustomerDetailsModal';

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ role: 'owner', status: 'auth', ispId: 'fixture-tenant' }));
vi.mock('../lib/apiClient', () => ({ api: { get, post } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../context/ServerContext', () => ({ useServer: () => ({ servers: [], selected: null }) }));
const customerId = 'a'.repeat(24);
const customer = { _id: customerId, name: 'Migrated subscriber fixture', accountNumber: 'MIGRATED-ACCOUNT', status: 'active', connectionType: 'pppoe' };
const timeline = {
  customerId, generatedAt: '2026-12-30T00:00:00Z',
  billing: { storedStatus: 'active', storedAccessAllowed: true, settlement: 'current', verifiedEntitlementThrough: '2027-01-28T00:00:00Z' },
  currentAssignments: [{ id: 'migrated-assignment', accessType: 'pppoe', authenticationMode: 'radius', requested: 'present', confirmed: 'present', confirmation: 'matches-request', lastRecordedObservation: 'present', confirmedAt: '2026-12-30T00:00:00Z' }],
  recentInvoices: [], recentOperations: [], accessSync: null, limits: { recent: 10 },
};
beforeEach(() => {
  auth.role = 'owner';
  post.mockReset();
  get.mockReset().mockImplementation(path => {
    if (path === '/customers/browser') return Promise.resolve({ data: { items: [customer], nextCursor: null } });
    if (path === '/customers/by-id/' + customerId) return Promise.resolve({ data: customer });
    if (path === '/customers') return Promise.resolve({ data: [customer] });
    if (path === '/plans') return Promise.resolve({ data: [] });
    if (path === '/network/assignments') return Promise.resolve({ data: { items: [], nextCursor: null } });
    if (path === '/customers/' + customerId + '/activation-timeline') return Promise.resolve({ data: timeline });
    if (path.endsWith('/portal-access')) return Promise.resolve({ data: { portalProfile: {} } });
    if (path.endsWith('/communication-preferences')) return Promise.resolve({ data: {} });
    if (path.startsWith('/customers/health/')) return Promise.resolve({ data: { source: 'assignments', disabled: false, online: null, status: 'active' } });
    return Promise.reject(Error('Unexpected request: ' + path));
  });
});
it('Customers workspace uses View customer and shows the migrated RADIUS confirmation read only', async () => {
  render(<MemoryRouter initialEntries={['/customers']}><CustomersModal standalone /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'View customer' }));
  const card = await screen.findByRole('region', { name: 'Activation timeline' });
  expect(await within(card).findByText('matches request')).toBeVisible();
  expect(within(card).getByText('pppoe · radius')).toBeVisible();
  expect(within(card).getByText(/not a live internet connectivity check/)).toBeVisible();
  expect(get).toHaveBeenCalledWith('/customers/browser', expect.objectContaining({ params: expect.objectContaining({ limit: 25 }) }));
  expect(get).toHaveBeenCalledWith('/customers/by-id/' + customerId, expect.objectContaining({ signal: expect.anything() }));
  expect(get).toHaveBeenCalledWith('/customers/' + customerId + '/activation-timeline');
  expect(screen.queryByText('Router enabled')).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
it('Dashboard customer details modal also mounts the actual timeline card', async () => {
  render(<MemoryRouter><CustomerDetailsModal open customer={customer} onClose={() => {}} /></MemoryRouter>);
  const card = await screen.findByRole('region', { name: 'Activation timeline' });
  expect(await within(card).findByText('matches request')).toBeVisible();
  expect(await screen.findByText(/Legacy account controls are not supported for managed assignments/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Enable Account|Disable Account/ })).not.toBeInTheDocument();
  expect(screen.queryByText('Router enabled')).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it('does not alter the existing local customer account control path', async () => {
  const original = get.getMockImplementation();
  get.mockImplementation(path => path.startsWith('/customers/health/')
    ? Promise.resolve({ data: { disabled: false, online: true, status: 'active' } })
    : original(path));
  render(<MemoryRouter><CustomerDetailsModal open customer={customer} onClose={() => {}} /></MemoryRouter>);
  expect(await screen.findByRole('button', { name: 'Disable Account' })).toBeEnabled();
  expect(screen.queryByText(/Legacy account controls are not supported for managed assignments/)).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
