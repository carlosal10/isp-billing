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
it('reviews one paid subscriber in the current binding and submits only explicitly reviewed revisions and existing password',async()=>{
 const bindingId='e'.repeat(24),priorId='f'.repeat(24);
 const plan={bindingId,assignmentId,username:'paid-existing',storedProfile:'Basic',profile:'Standard',routerObjectId:'*14',rateLimit:'10M/10M',validUntil:1800000000,planId:'1'.repeat(24),paidThrough:'2027-01-28T12:00:00Z',backupName:'sb-recovery-'+assignmentId,revision:7,desiredGeneration:4,accessRevision:2,credentialVersion:1};
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{
  migrationEnabled:true,extensionEnabled:true,routers:[{_id:routerId,name:'Router',host:'10.77.0.2'}],servers:[{_id:radiusServerId,name:'Private',host:'10.77.0.1'}],
  assignments:[{_id:assignmentId,routerId,username:'paid-existing',authenticationMode:'local',status:'active'}]
 }:url.endsWith('/extension-plan')?plan:{items:[{_id:bindingId,tenantId,routerId,radiusServerId,enabled:true,approvedAssignmentIds:[priorId]}]}}));
 post.mockResolvedValue({data:{ok:true}});
 open();
 fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});
 fireEvent.change(screen.getByLabelText('Private RADIUS server'),{target:{value:radiusServerId}});
 fireEvent.change(screen.getByLabelText('Subscriber'),{target:{value:assignmentId}});
 expect(screen.queryByRole('button',{name:'Review migration preparation'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Review paid cohort extension'}));
 expect(post).not.toHaveBeenCalled();
 expect(get).toHaveBeenCalledWith('/managed-radius/'+bindingId+'/extension-plan',{params:{tenantId,assignmentId,radiusServerId}});
 const dialog=await screen.findByRole('dialog');
 expect(within(dialog).getByText(plan.backupName)).toBeVisible();
 expect(within(dialog).getByText(/Stored linked profile:/)).toBeVisible();
 expect(within(dialog).getByText(plan.routerObjectId)).toBeVisible();
 expect(within(dialog).getByText(/verified live profile: Standard; plan rate: 10M\/10M/)).toBeVisible();
 expect(within(dialog).getByRole('button',{name:'Confirm single paid extension'})).toBeDisabled();
 fireEvent.change(within(dialog).getByLabelText('Existing PPPoE password'),{target:{value:'ExistingPass123'}});
 fireEvent.click(within(dialog).getByRole('button',{name:'Confirm single paid extension'}));
 expect(await screen.findByText(/Single confirmed assignment added/)).toBeVisible();
 expect(post).toHaveBeenCalledWith('/managed-radius/'+bindingId+'/extend',{tenantId,assignmentId,radiusServerId,password:'ExistingPass123',confirmBindingId:bindingId,confirmAssignmentId:assignmentId,confirmExistingPassword:true,revision:7,desiredGeneration:4,accessRevision:2,credentialVersion:1,confirmUsername:plan.username,confirmStoredProfile:plan.storedProfile,confirmProfile:plan.profile,confirmRouterObjectId:plan.routerObjectId,confirmRateLimit:plan.rateLimit,confirmValidUntil:plan.validUntil,confirmPlanId:plan.planId});
 expect(screen.queryByLabelText('Existing PPPoE password')).not.toBeInTheDocument();
});
it('blocks extension when the independently gated feature is disabled',async()=>{
 const bindingId='e'.repeat(24);
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{
 migrationEnabled:true,extensionEnabled:false,routers:[{_id:routerId,name:'Router',host:'10.77.0.2'}],servers:[{_id:radiusServerId,name:'Private',host:'10.77.0.1'}],
 assignments:[{_id:assignmentId,routerId,username:'paid-existing',authenticationMode:'local',status:'active'}]
 }:{items:[{_id:bindingId,tenantId,routerId,radiusServerId,enabled:true}]}}));
 open();
 fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});
 fireEvent.change(screen.getByLabelText('Private RADIUS server'),{target:{value:radiusServerId}});
 fireEvent.change(screen.getByLabelText('Subscriber'),{target:{value:assignmentId}});
 expect(screen.getByRole('button',{name:'Review paid cohort extension'})).toBeDisabled();
 expect(post).not.toHaveBeenCalled();
});

it('short legacy credential stays blocked without the explicit verified CPE review checkbox',async()=>{
 const bindingId='e'.repeat(24),priorId='f'.repeat(24);
 const plan={bindingId,assignmentId,username:'paid-existing',storedProfile:'Basic',profile:'Standard',routerObjectId:'*14',rateLimit:'10M/10M',validUntil:1800000000,planId:'1'.repeat(24),paidThrough:'2027-01-28T12:00:00Z',backupName:'sb-recovery-'+assignmentId,revision:7,desiredGeneration:4,accessRevision:2,credentialVersion:1,legacyReview:{callerId:'AA:BB:CC:DD:EE:FF',expiresAt:'2027-01-28T12:00:00Z',proof:'synthetic.signed'}};
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{migrationEnabled:true,extensionEnabled:true,routers:[{_id:routerId,name:'Router',host:'10.77.0.2'}],servers:[{_id:radiusServerId,name:'Private',host:'10.77.0.1'}],assignments:[{_id:assignmentId,routerId,username:'paid-existing',authenticationMode:'local',status:'active'}]}:url.endsWith('/extension-plan')?plan:{items:[{_id:bindingId,tenantId,routerId,radiusServerId,enabled:true,approvedAssignmentIds:[priorId]}]}}));
 post.mockResolvedValue({data:{ok:true}});open();
 fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});fireEvent.change(screen.getByLabelText('Private RADIUS server'),{target:{value:radiusServerId}});fireEvent.change(screen.getByLabelText('Subscriber'),{target:{value:assignmentId}});fireEvent.click(screen.getByRole('button',{name:'Review paid cohort extension'}));
 const dialog=await screen.findByRole('dialog');expect(within(dialog).getByText(plan.legacyReview.callerId)).toBeVisible();
 fireEvent.change(within(dialog).getByLabelText('Existing PPPoE password'),{target:{value:'Ab123'}});const submit=within(dialog).getByRole('button',{name:'Confirm single paid extension'});expect(submit).toBeDisabled();expect(post).not.toHaveBeenCalled();
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Approve existing legacy password/}));expect(submit).toBeEnabled();fireEvent.click(submit);
 await screen.findByText(/Single confirmed assignment added/);expect(post.mock.calls[0][1]).toMatchObject({confirmLegacyCompatibility:true,legacyReviewProof:plan.legacyReview.proof,password:'Ab123'});
});

function coordinatedFixture({expiresAt=new Date(Date.now()+600000).toISOString(),status=null}={}){
 const bindingId='e'.repeat(24),plan={bindingId,assignmentId,username:'paid-existing',storedProfile:'Basic',profile:'Standard',routerObjectId:'*14',rateLimit:'10M/10M',validUntil:1800000000,planId:'1'.repeat(24),paidThrough:'2027-01-28T12:00:00Z',backupName:'sb-recovery-'+assignmentId,revision:7,desiredGeneration:4,accessRevision:2,credentialVersion:1,legacyReview:{callerId:'AA:BB:CC:DD:EE:FF',expiresAt,proof:'synthetic.signed'},coordinatedReview:{callerId:'AA:BB:CC:DD:EE:FF',expiresAt,proof:'synthetic.cutover'}};
 get.mockImplementation(url=>Promise.resolve({data:url.endsWith('/candidates')?{
  migrationEnabled:true,extensionEnabled:true,coordinatedCutoverEnabled:true,routers:[{_id:routerId,name:'Router',host:'10.8.0.2'}],servers:[{_id:radiusServerId,name:'Private',host:'10.8.0.1'}],assignments:[{_id:assignmentId,routerId,username:plan.username,authenticationMode:'local',status:'active',...(status?{radiusCutover:{status:status.cutover.status}}:{})}]
 }:url.endsWith('/extension-plan')?plan:url.endsWith('/cutover-status')?status:{items:[{_id:bindingId,tenantId,routerId,radiusServerId,enabled:true}]}}));
 return {bindingId,plan};
}
async function selectCoordinated(){
 open();fireEvent.change(await screen.findByLabelText('Router'),{target:{value:routerId}});
 fireEvent.change(screen.getByLabelText('Private RADIUS server'),{target:{value:radiusServerId}});
 fireEvent.change(screen.getByLabelText('Subscriber'),{target:{value:assignmentId}});
}
it('coordinated review keeps local enabled until one exact typed and checked server-side cutover',async()=>{
 const {bindingId,plan}=coordinatedFixture();
 post.mockResolvedValue({data:{status:'committed',authorizationConfirmed:false}});
 await selectCoordinated();
 fireEvent.click(screen.getByRole('button',{name:'Review paid cohort extension'}));
 const dialog=await screen.findByRole('dialog');
 expect(within(dialog).getByText(/Keep the local account enabled/)).toBeVisible();
 expect(within(dialog).queryByText(/Keep this exact review open/)).not.toBeInTheDocument();
 fireEvent.change(within(dialog).getByLabelText('Existing PPPoE password'),{target:{value:'Ab123'}});
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Approve existing legacy password/}));
 const submit=within(dialog).getByRole('button',{name:'Confirm coordinated cutover'});
 expect(submit).toBeDisabled();
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Approve this subscriber/}));
 fireEvent.change(within(dialog).getByLabelText('Confirm exact username'),{target:{value:'other'}});
 expect(submit).toBeDisabled();
 fireEvent.change(within(dialog).getByLabelText('Confirm exact username'),{target:{value:plan.username}});
 expect(submit).toBeEnabled();fireEvent.click(submit);
 expect(await screen.findByText(/Single assignment committed to RADIUS/)).toBeVisible();
 expect(post).toHaveBeenCalledTimes(1);
 expect(post).toHaveBeenCalledWith('/managed-radius/'+bindingId+'/extend',expect.objectContaining({confirmCutover:true,confirmCutoverUsername:plan.username,password:'Ab123',legacyReviewProof:plan.legacyReview.proof}),{timeout:260000});
});
it('expiring legacy review refuses coordinated cutover while original remains local',async()=>{
 coordinatedFixture({expiresAt:new Date(Date.now()+60000).toISOString()});await selectCoordinated();
 fireEvent.click(screen.getByRole('button',{name:'Review paid cohort extension'}));const dialog=await screen.findByRole('dialog');
 fireEvent.change(within(dialog).getByLabelText('Existing PPPoE password'),{target:{value:'Ab123'}});
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Approve existing legacy password/}));
 fireEvent.click(within(dialog).getByRole('checkbox',{name:/Approve this subscriber/}));
 fireEvent.change(within(dialog).getByLabelText('Confirm exact username'),{target:{value:'paid-existing'}});
 expect(within(dialog).getByRole('alert')).toHaveTextContent('too little time');
 expect(within(dialog).getByRole('button',{name:'Confirm coordinated cutover'})).toBeDisabled();
 expect(post).not.toHaveBeenCalled();
});
it('unresolved cutover blocks another review and requires exact explicit recovery approval',async()=>{
 const status={assignmentId,username:'paid-existing',authenticationMode:'local',approved:false,cutover:{status:'uncertain',recoveryReviewAvailable:true}};
 const {bindingId}=coordinatedFixture({status});
 post.mockResolvedValue({data:{status:'restored',localRecoveryConfirmed:true}});
 await selectCoordinated();
 expect(screen.getByRole('button',{name:'Review paid cohort extension'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Check exact cutover status'}));
 fireEvent.click(await screen.findByRole('button',{name:'Review exact local recovery'}));
 const dialog=await screen.findByRole('dialog'),submit=within(dialog).getByRole('button',{name:'Confirm exact local recovery'});
 expect(submit).toBeDisabled();
 fireEvent.click(within(dialog).getByRole('checkbox',{name:'Approve exact local recovery'}));
 fireEvent.change(within(dialog).getByLabelText('Confirm exact username'),{target:{value:'paid-existing'}});
 fireEvent.click(submit);
 expect(await screen.findByText(/Exact local recovery configuration confirmed/)).toBeVisible();
 expect(post).toHaveBeenCalledWith('/managed-radius/'+bindingId+'/cutover-recover',{tenantId,assignmentId,confirmUsername:'paid-existing',confirmRecovery:true},{timeout:140000});
});
