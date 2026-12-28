import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi, beforeEach } from 'vitest';
import UsageModal from './UsageModal';
const get = vi.hoisted(() => vi.fn());
const selected = vi.hoisted(() => ({id:""}));
vi.mock('../lib/apiClient', () => ({ api: {get} }));
vi.mock('../context/AuthContext', () => ({useAuth:()=>({ispId:"test-tenant"})}));
vi.mock('../context/ServerContext', () => ({useServer:()=>({selected:selected.id})}));
vi.mock('react-chartjs-2', () => ({
  Line: ({data,...props}) => <div role="img" aria-label={props["aria-label"]} data-testid="daily-chart">{JSON.stringify(data.datasets.map(d=>d.data))}</div>,
  Bar: ({data,...props}) => <div role="img" aria-label={props["aria-label"]}>{JSON.stringify(data.datasets.map(d=>d.data))}</div>,
}));
const report=(overrides={})=>({ok:true,from:"2026-12-14T00:00:00Z",to:"2026-12-28T20:15:00Z",timezone:"UTC",scope:"tenant",days:[],hours:[],accounts:[],totals24h:null,totalsPeriod:null,coverage:{earliestRecordedAt:null,latestRecordedAt:null,accountingSessions:0},...overrides});
const usage={quality:"radius_recorded",uploadBytes:"2000000000",downloadBytes:"3000000000",intervals:2,observedFrom:"2026-12-28T18:00:00Z",observedTo:"2026-12-28T18:05:00Z"};
beforeEach(() => {get.mockReset();selected.id="";});
it('displays actual current session bytes and clearly separates missing history', async () => {
  get.mockImplementation(path => Promise.resolve({data: path === '/pppoe/active'
    ? {users:[{username:'known', 'bytes-in':0,'bytes-out':987654321},{username:'unknown','bytes-in':null,'bytes-out':null}]}
    : report()}));
  render(<UsageModal standalone/>);
  const known = await screen.findByRole('row', {name:/known.*987\.65 MB/});
  expect(within(known).getByText('0 B')).toBeVisible();
  expect(within(known).getByText('987.65 MB')).toHaveAttribute('title','987,654,321 bytes');
  const unknown = screen.getByRole('row',{name:/^unknown/});
  expect(within(unknown).getAllByText('—')).toHaveLength(4);
  expect(within(unknown).getByText('Not recorded')).toBeVisible();
  expect(await screen.findByText(/No historical accounting events recorded/)).toBeVisible();
  expect(screen.queryByTestId('daily-chart')).not.toBeInTheDocument();
});
it('charts observed hourly and daily bandwidth, account rankings, and leaves gaps null', async () => {
  const measured={uploadBytes:"1000000000",downloadBytes:"2000000000",intervals:2};
  get.mockImplementation(path=>Promise.resolve({data:path==='/pppoe/active'?{users:[{username:'active',rollingUsage:usage,'bytes-in':123,'bytes-out':456}]}:report({
    hours:[{date:"2026-12-28T18:00:00Z",...measured},{date:"2026-12-28T20:00:00Z",...measured}],
    days:[{date:"2026-12-28T00:00:00Z",...measured}],
    totals24h:measured,totalsPeriod:measured,
    accounts:[{username:"alice",routerId:"router-a",...measured,lastRecordedAt:"2026-12-28T20:04:00Z"}],
    coverage:{earliestRecordedAt:"2026-12-28T18:00:00Z",latestRecordedAt:"2026-12-28T20:04:00Z",accountingSessions:1},
  })}));
  render(<UsageModal standalone/>);
  const hourly=await screen.findByRole('img',{name:/Hourly traffic/});
  const hourData=JSON.parse(hourly.textContent);
  expect(hourData[0].slice(-3)).toEqual([1,null,1]);
  expect(hourData[1].slice(-3)).toEqual([2,null,2]);
  const daily=await screen.findByTestId('daily-chart');
  expect(JSON.parse(daily.textContent)[0].slice(-2)).toEqual([null,1]);
  expect(screen.getByRole('img',{name:/Top accounts/})).toBeVisible();
  expect(screen.getByText(/Collection may not cover the entire window/)).toBeVisible();
  const session=screen.getByRole('row',{name:/^active/});
  expect(within(session).getByText('5 GB')).toBeVisible();
  expect(within(session).getByText('↑ 2 GB · ↓ 3 GB')).toBeVisible();
});
it('changes daily range without reusing stale responses from earlier selection', async () => {
  let resolveOld;
  get.mockImplementation((path,options)=> {
    if(path==='/pppoe/active')return Promise.resolve({data:{users:[]}});
    if(options.params.days===14)return new Promise(resolve=>{resolveOld=resolve;});
    return Promise.resolve({data:report({from:'2026-12-21T00:00:00Z'})});
  });
  render(<UsageModal standalone/>);
  fireEvent.click(screen.getByRole('button',{name:'7 days'}));
  expect(await screen.findByRole('heading',{name:'Daily traffic · last 7 days'})).toBeVisible();
  expect(get.mock.calls.some(([path,opts])=>path==='/usageLogs/analytics'&&opts.params.days===7)).toBe(true);
  await act(async()=>resolveOld({data:report()}));
  expect(screen.queryByRole('heading',{name:'Daily traffic · last 14 days'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'7 days'})).toHaveAttribute('aria-pressed','true');
});
it('clears previous router analytics and uses an explicit server selector', async () => {
  get.mockImplementation((path,opts)=>Promise.resolve({data:path==='/pppoe/active'
    ? {users:[{username:opts.headers?.['x-isp-server'] || 'tenant-old'}]}
    : report({scope:opts.headers?'router':'tenant'})}));
  const {rerender}=render(<UsageModal standalone/>);
  expect(await screen.findByRole('row',{name:/tenant-old/})).toBeVisible();
  selected.id="router-new";
  rerender(<UsageModal standalone/>);
  expect(screen.queryByRole('row',{name:/tenant-old/})).not.toBeInTheDocument();
  expect(await screen.findByRole('row',{name:/router-new/})).toBeVisible();
  expect(screen.getByText(/Selected router · recorded only/)).toBeVisible();
});
it('reports accounting failure without claiming no traffic or losing live sessions',async()=>{
  get.mockImplementation(path=>path==='/pppoe/active'?Promise.resolve({data:{users:[{username:"online"}]}}):Promise.reject(new Error("offline")));
  render(<UsageModal standalone/>);
  expect(await screen.findByText(/Recorded accounting data is unavailable/)).toBeVisible();
  expect(await screen.findByRole('row',{name:/online/})).toBeVisible();
  expect(screen.queryByText(/No historical accounting events recorded/)).not.toBeInTheDocument();
});