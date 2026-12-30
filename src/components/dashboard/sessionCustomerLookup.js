import {api} from "../../lib/apiClient";
const MAX_BATCH=50;
export function observedAccount(s){const account=s.username||s.name||s.user||s.account||s.login||"";return typeof account==="string"&&account.length<=128&&!/[\u0000-\u001f\u007f]/.test(account)?account:"";}
export async function lookupSessionCustomers({pppoe,hotspot,staticRows,options}){
 const groups=[pppoe,hotspot,staticRows].map(rows=>rows.map(row=>({...row,_dashboardCustomer:null}))),inputs=[];
 for(const [i,source] of ["PPPoE","Hotspot","Static"].entries())for(const row of groups[i]){
  const account=observedAccount(row),ip=source==="Static"?row.address||row.ip||row.ipAddress||null:null;
  if(account||ip)inputs.push({row,identity:{source,account,ip}});
 }
 let partial=false;
 for(let start=0;start<inputs.length;start+=MAX_BATCH){
  if(options.signal?.aborted)break;
  const batch=inputs.slice(start,start+MAX_BATCH);
  try{const {data}=await api.post("/stats/session-customers",{sessions:batch.map(x=>x.identity)},options);
   if(!Array.isArray(data?.items)||data.items.length!==batch.length)throw Error("Invalid session identity lookup");
   data.items.forEach((c,i)=>{batch[i].row._dashboardCustomer=c||null;});partial||=data.partial===true;
  }catch{partial=true;}
 }
 return {pppoe:groups[0],hotspot:groups[1],staticRows:groups[2],partial};
}
