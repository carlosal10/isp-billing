import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import CustomerActivationTimeline from './CustomerActivationTimeline';

const get = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ role: 'owner', status: 'auth', ispId: 'tenant-a' }));
vi.mock('../lib/apiClient', () => ({ api: { get } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
const customerId = 'a'.repeat(24), otherId = 'b'.repeat(24);
const customer = { _id: customerId, status: 'inactive' };
function response(id = customerId, overrides = {}) {
  return { data: {
    customerId: id, generatedAt: '2026-12-30T00:00:00Z',
    billing: { storedStatus: 'inactive', settlement: 'current', storedExpiry: null, verifiedEntitlementThrough: '2027-01-29T00:00:00Z', billingMismatch: true },
    recentInvoices: [{ id: 'fixture-invoice', status: 'paid', balanceDue: 0, total: 1000, currency: 'KES' }],
    currentAssignments: [{ id: 'fixture-service', accessType: 'pppoe', authenticationMode: 'radius', requested: 'present', confirmed: 'unknown', confirmation: 'unverified', lastRecordedObservation: 'present' }],
    recentOperations: [{ id: 'fixture-operation', assignmentId: 'fixture-service', kind: 'assignment.reconcile', status: 'pending' }],
    accessSync: null, limits: { recent: 10, moreOperations: true }, ...overrides,
  } };
}
beforeEach(() => { get.mockReset(); auth.role = 'owner'; auth.ispId = 'tenant-a'; });
it('shows verified settlement and unverified provisioning distinctly, with bounded-history cue', async () => {
  get.mockResolvedValue(response());
  render(<CustomerActivationTimeline customer={customer} />);
  expect(await screen.findByText(/Stored billing access differs from verified settlement/)).toBeVisible();
  expect(screen.getByText('Last confirmed provisioning')).toBeVisible();
  expect(screen.getByText('unverified', { exact: true })).toBeVisible();
  expect(screen.getByText(/This is not a live internet connectivity check/)).toBeVisible();
  expect(screen.getByText(/Latest 10 by update time shown; older network work is omitted/)).toBeVisible();
  expect(get).toHaveBeenCalledWith('/customers/' + customerId + '/activation-timeline');
});
it('clears old customer details immediately on switching IDs and rejects a mismatched response', async () => {
  let resolveNext;
  get.mockResolvedValueOnce(response()).mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }));
  const { rerender } = render(<CustomerActivationTimeline customer={customer} />);
  expect(await screen.findByText('Service ID fixture-service')).toBeVisible();
  rerender(<CustomerActivationTimeline customer={{ _id: otherId, status: 'inactive' }} />);
  expect(screen.queryByText('Service ID fixture-service')).not.toBeInTheDocument();
  resolveNext(response(customerId));
  expect(await screen.findByRole('alert')).toHaveTextContent('Activation timeline unavailable');
  expect(screen.queryByText('Service ID fixture-service')).not.toBeInTheDocument();
});
it('does not show or fetch financial history for unauthorized or anonymized customers', () => {
  auth.role = 'operator';
  const { rerender } = render(<CustomerActivationTimeline customer={customer} />);
  expect(screen.queryByRole('region', { name: 'Activation timeline' })).not.toBeInTheDocument();
  auth.role = 'admin';
  rerender(<CustomerActivationTimeline customer={{ ...customer, privacyProfile: { isAnonymized: true } }} />);
  expect(get).not.toHaveBeenCalled();
});
it('failed refresh clears previous evidence and provides a retry', async () => {
  get.mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response());
  render(<CustomerActivationTimeline customer={customer} />);
  expect(await screen.findByText('Service ID fixture-service')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh timeline' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Service ID fixture-service')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh timeline' }));
  expect(await screen.findByText('Service ID fixture-service')).toBeVisible();
});

it('hides old evidence immediately on workspace change even if the selected ID is unchanged', async () => {
  get.mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('different tenant'));
  const { rerender } = render(<CustomerActivationTimeline customer={customer} />);
  expect(await screen.findByText('Service ID fixture-service')).toBeVisible();
  auth.ispId = 'tenant-b';
  rerender(<CustomerActivationTimeline customer={customer} />);
  expect(screen.queryByText('Service ID fixture-service')).not.toBeInTheDocument();
  expect(await screen.findByRole('alert')).toBeVisible();
});
