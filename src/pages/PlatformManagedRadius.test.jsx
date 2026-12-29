import React from 'react';
import {render,screen,fireEvent,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach,expect,it,vi} from 'vitest';
import PlatformManagedRadius from './PlatformManagedRadius';
const get=vi.hoisted(()=>vi.fn());
const post=vi.hoisted(()=>vi.fn());
vi.mock('../lib/apiClient',()=>({platformApi:{get,post}}));
const tenantId='a'.repeat(24),routerId='b'.repeat(24),radiusServerId='c'.repeat(24),assignmentId='d'.repeat(24);
beforeEach(()=>{get.mockReset();post.mockReset();});
function open(){return render(<MemoryRouter initialEntries={['/platform/managed-radius?tenantId='+tenantId]}><PlatformManagedRadius/></MemoryRouter>)}
it('reports disabled without an activation control',async()=>{
 get.mockRejectedValue({response:{status:404}});open();
 expect(await screen.findByRole('alert')).toHaveTextContent('Existing services are unchanged');
 expect(screen.queryByRole('button',{name:'Review activation'})).not.toBeInTheDocument();
});
it('stages one selected RADIUS assignment only after explicit review',async()=>{
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{
   routers:[{_id:routerId,name:'Router',host:'10.77.0.2'}],servers:[{_id:radiusServerId,name:'Private',host:'10.77.0.1'}],
   assignments:[{_id:assignmentId,routerId,radiusServerId,username:'fixture',authenticationMode:'radius',status:'provisioning'}]
 }:{items:[]}}));
 post.mockResolvedValue({data:{binding:{_id:'e'.repeat(24),tenantId,routerId,radiusServerId,sourceIp:'10.77.0.2',enabled:false},privateGatewayCredentials:{gatewayToken:'fixture-token',policyKey:'fixture-key'}}});
 open();
 fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});
 fireEvent.change(screen.getByLabelText('Private RADIUS server'),{target:{value:radiusServerId}});
 fireEvent.change(screen.getByLabelText('Subscriber'),{target:{value:assignmentId}});
 fireEvent.click(screen.getByRole('button',{name:'Review binding staging'}));
 expect(post).not.toHaveBeenCalled();
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Confirm staging'}));
 expect(await screen.findByText('Binding staged and disabled. Complete private gateway setup before activation.')).toBeVisible();
 expect(post).toHaveBeenCalledWith('/managed-radius/stage',{tenantId,routerId,radiusServerId,assignmentIds:[assignmentId]});
 expect(screen.queryByText('fixture-token')).not.toBeInTheDocument();
});
it('registers existing private RADIUS for selected router only after review, without returning a password',async()=>{
 const item={_id:radiusServerId,name:'Managed RADIUS',host:'10.8.0.1',managedRouterId:routerId};
 let registered=false;
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{
   routers:[{_id:routerId,name:'Router',host:'10.8.0.2'}],servers:registered?[item]:[],assignments:[],migrationEnabled:true
 }:{items:[]}}));
 post.mockImplementation(async()=>{registered=true;return {data:{item,authorizationEnabled:false}}});
 open();
 fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});
 fireEvent.click(screen.getByRole('button',{name:'Review RADIUS server registration'}));
 expect(post).not.toHaveBeenCalled();
 const dialog=screen.getByRole('dialog');
 fireEvent.change(within(dialog).getByLabelText('Existing RADIUS shared secret'),{target:{value:'a'.repeat(64)}});
 fireEvent.click(within(dialog).getByRole('button',{name:'Confirm registration'}));
 expect(await screen.findByText('Private RADIUS server registered. No router, subscriber or authorization state changed.')).toBeVisible();
 expect(post).toHaveBeenCalledWith('/managed-radius/register-server',{tenantId,routerId,confirmRouterId:routerId,sharedSecret:'a'.repeat(64)});
 expect(screen.getByLabelText('Private RADIUS server')).toHaveValue(radiusServerId);
 expect(screen.queryByLabelText('Existing RADIUS shared secret')).not.toBeInTheDocument();
});
