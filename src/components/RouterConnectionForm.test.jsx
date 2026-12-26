import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import RouterConnectionForm from './RouterConnectionForm';
const put=vi.fn();
vi.mock('../lib/apiClient',()=>({api:{put:(...args)=>put(...args)}}));
describe('saved router editing',()=>{
 it('normalizes old missing optional fields and does not overwrite stored credentials',async()=>{
  put.mockResolvedValue({data:{ok:true}});
  const onSaved=vi.fn();
  render(<RouterConnectionForm initial={{id:'row-1',name:'Existing',site:null,host:'10.8.0.2',port:8728,tls:false,username:null,password:null,primary:false,connectionMode:'wireguard'}} onSaved={onSaved}/>);
  fireEvent.click(screen.getByRole('button',{name:'Save router settings'}));
  await waitFor(()=>expect(put).toHaveBeenCalledWith('/mikrotik/servers/row-1',{name:'Existing',site:'',host:'10.8.0.2',port:8728,tls:false,primary:false,connectionMode:'wireguard'}));
  expect(onSaved).toHaveBeenCalled();
 });
});
