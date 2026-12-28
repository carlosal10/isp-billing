import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi, beforeEach } from 'vitest';
import UsageModal from './UsageModal';
const get = vi.hoisted(() => vi.fn());
vi.mock('../lib/apiClient', () => ({ api: {get} }));
vi.mock('react-chartjs-2', () => ({ Line: ({data}) => <div data-testid="recorded-chart">{JSON.stringify(data.datasets.map(d => d.data))}</div> }));
beforeEach(() => get.mockReset());
it('displays actual current session bytes and clearly separates missing history', async () => {
  get.mockImplementation(path => Promise.resolve({data: path === '/pppoe/active'
    ? {users:[{username:'known', 'bytes-in':0,'bytes-out':987654321},{username:'unknown','bytes-in':null,'bytes-out':null}]}
    : {items:[{activeUsersCount:99}], bandwidthItems: []}}));
  render(<UsageModal standalone/>);
  const known = await screen.findByRole('row', {name:/known.*987\.65 MB/});
  expect(within(known).getByText('0 B')).toBeVisible();
  expect(within(known).getByText('987.65 MB')).toHaveAttribute('title', '987,654,321 bytes');
  const unknown = screen.getByRole('row',{name:/^unknown/});
  expect(within(unknown).getAllByText('—')).toHaveLength(4);
  expect(screen.getByText(/No historical accounting events recorded/)).toBeVisible();
  expect(screen.queryByTestId('recorded-chart')).not.toBeInTheDocument();
});
it('charts recorded bytes rather than the active-user count', async () => {
  get.mockImplementation(path => Promise.resolve({data: path === '/pppoe/active'
    ? {users: []}
    : {items:[{activeUsersCount:99}], bandwidthItems:[{date:'2026-12-28',bytesIn:'1000000000',bytesOut:'2000000000'}]}}));
  render(<UsageModal standalone/>);
  expect(await screen.findByTestId('recorded-chart')).toHaveTextContent('[[1],[2]]');
});
