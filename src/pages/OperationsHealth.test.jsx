import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import OperationsHealth from './OperationsHealth';

const get = vi.hoisted(() => vi.fn());
vi.mock('../lib/apiClient', () => ({ api: { get } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'owner', status: 'auth' }) }));
beforeEach(() => get.mockReset());

it('shows observation coverage notes and readable metrics without pretending unverified coverage is healthy', async () => {
  get.mockResolvedValue({ data: { score: 90, label: 'healthy', severityCounts: {}, issues: [], modules: [{
    key: 'radius_accounting', label: 'RADIUS accounting', status: 'unverified',
    metrics: { retainedSessions: 0, staleActiveSnapshots: 0 },
    note: 'No retained RADIUS session records. Usage and live connectivity are unknown, not zero.',
  }] } });
  render(<OperationsHealth />);
  expect(await screen.findByText('RADIUS accounting')).toBeVisible();
  expect(screen.getByText('Unverified')).toBeVisible();
  expect(screen.getByText('Retained Sessions: 0 | Stale Active Snapshots: 0')).toBeVisible();
  expect(screen.getByText(/Usage and live connectivity are unknown, not zero/)).toBeVisible();
  expect(screen.getByText(/Unverified modules still require attention/)).toBeVisible();
  expect(get).toHaveBeenCalledWith('/ops-health/summary');
});

it('does not report zero issues after the health request fails, including after a previously successful refresh', async () => {
  get.mockResolvedValueOnce({ data: { score: 100, label: 'healthy', severityCounts: {}, modules: [], issues: [] } })
    .mockRejectedValueOnce(new Error('Health unavailable'));
  render(<OperationsHealth />);
  expect(await screen.findByText(/No issues detected/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('Health unavailable')).toBeVisible();
  expect(screen.getByText('Operational issues could not be verified.')).toBeVisible();
  expect(screen.queryByText(/No issues detected/)).not.toBeInTheDocument();
});
