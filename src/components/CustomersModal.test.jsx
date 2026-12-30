import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CustomersModal from './CustomersModal';

const get = vi.hoisted(() => vi.fn());
vi.mock('../lib/apiClient', () => ({ api: { get } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'owner', ispId: 'tenant-fixture' }) }));
vi.mock('../context/ServerContext', () => ({ useServer: () => ({ servers: [], selected: null }) }));
vi.mock('./CustomerDetailsPanel', () => ({ default: ({ customer }) => <div>Details: {customer.name}, billing lead {customer.billingProfile?.invoiceLeadDays}</div> }));
vi.mock('./NetworkSubscribers', () => ({ default: ({ customerId }) => <div>Subscriber controls for {customerId}</div> }));

const first = { _id: 'f'.repeat(24), name: 'Directory customer', accountNumber: 'A', status: 'active' };
const other = { _id: 'e'.repeat(24), name: 'Deep linked customer', accountNumber: 'B', status: 'active' };
beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (path) => {
    if (path === '/plans') return { data: [] };
    if (path === '/customers/browser') return { data: { items: [first], nextCursor: null } };
    if (path.endsWith(other._id)) return { data: { ...other, billingProfile: { invoiceLeadDays: 11 } } };
    if (path.endsWith(first._id)) return { data: { ...first, billingProfile: { invoiceLeadDays: 17 } } };
    throw new Error('Unexpected path: ' + path);
  });
});

it('loads a deep-linked customer independently of directory page and preserves edit details', async () => {
  render(<MemoryRouter initialEntries={['/customers?customerId=' + other._id]}><CustomersModal standalone/></MemoryRouter>);
  expect(await screen.findByText('Details: Deep linked customer, billing lead 11')).toBeVisible();
  expect(screen.getByText('Subscriber controls for ' + other._id)).toBeVisible();
  expect(await screen.findByText('Directory customer')).toBeVisible();
  expect(get.mock.calls.every(([path]) => path !== '/customers')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Edit billing details' }));
  expect(await screen.findByRole('dialog', { name: 'Edit customer billing details' })).toBeVisible();
  expect(screen.getByLabelText(/Invoice lead days/)).toHaveValue(17);
  expect(screen.getByLabelText(/Full name/)).toHaveValue(first.name);
});

it('loads selected row details only on demand', async () => {
  render(<MemoryRouter><CustomersModal standalone/></MemoryRouter>);
  expect(await screen.findByText(first.name)).toBeVisible();
  expect(get.mock.calls.some(([path]) => path.includes('/by-id/'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'View customer' }));
  expect(await screen.findByText('Details: Directory customer, billing lead 17')).toBeVisible();
  await waitFor(() => expect(get.mock.calls.some(([path]) => path === '/customers/by-id/' + first._id)).toBe(true));
});
