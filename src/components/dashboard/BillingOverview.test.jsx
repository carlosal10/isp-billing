import React from 'react';
import {render,screen,fireEvent,within} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {ExpiryTablesSection} from './ExpiryTablesSection';
import {CollectionsTrendCard} from './CollectionsTrendCard';
vi.mock('react-chartjs-2',()=>({Chart:({data})=><output aria-label="Chart values">{JSON.stringify(data.datasets[0].data)}</output>}));
vi.mock('chart.js/auto',()=>({}));
it('unavailable is not reported as zero',()=>{
 render(<><ExpiryTablesSection loading={false}/><CollectionsTrendCard loading={false}/></>);
 expect(screen.getAllByText('Billing dates unavailable.')).toHaveLength(2);expect(screen.getByText('Collection totals unavailable.')).toBeInTheDocument();expect(screen.queryByLabelText('Chart values')).not.toBeInTheDocument();
});
it('whole counts and preview page controls; receipt cents conversion',()=>{
 const onPage=vi.fn(),dueSoon={rows:[],total:51,page:2,pages:3,pageSize:25},expired={rows:[],total:0,page:1,pages:1,pageSize:25};
 render(<><ExpiryTablesSection dueSoon={dueSoon} expired={expired} onPage={onPage}/><CollectionsTrendCard collections={{days:[{date:'2026-12-28',amountMinor:12345},{date:'2026-12-29',amountMinor:0}]}}/></>);
 const nav=screen.getByRole('navigation',{name:'Due account pages'});expect(within(nav).getByText('Page 2 of 3 · 51 accounts')).toBeVisible();
 fireEvent.click(within(nav).getByRole('button',{name:'Next'}));expect(onPage).toHaveBeenCalledWith('due',3);expect(screen.getByLabelText('Chart values')).toHaveTextContent('[123.45,0]');
});
