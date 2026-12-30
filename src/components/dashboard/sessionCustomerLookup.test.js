import {beforeEach,expect,it,vi} from 'vitest';
import {lookupSessionCustomers} from './sessionCustomerLookup';
const {post}=vi.hoisted(()=>({post:vi.fn()}));vi.mock('../../lib/apiClient',()=>({api:{post}}));beforeEach(()=>{post.mockReset();});
it('121 live rows chunk into 50/50/21 with failed metadata batch preserved',async()=>{
 const pppoe=Array.from({length:121},(_,i)=>({username:'fixture-'+i}));
 post.mockImplementation(async(_,{sessions})=>{if(sessions[0].account==='fixture-50')throw Error('lookup unavailable');return {data:{items:sessions.map(x=>({name:x.account})),partial:false}};});
 const r=await lookupSessionCustomers({pppoe,hotspot:[],staticRows:[],options:{}});
 expect(post.mock.calls.map(([p,b])=>[p,b.sessions.length])).toEqual([['/stats/session-customers',50],['/stats/session-customers',50],['/stats/session-customers',21]]);
 expect(r.pppoe).toHaveLength(121);expect(r.pppoe[50]._dashboardCustomer).toBeNull();expect(r.pppoe[120]._dashboardCustomer.name).toBe('fixture-120');expect(r.partial).toBe(true);
});
