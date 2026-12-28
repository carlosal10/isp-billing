import React,{useEffect,useState} from "react";
import { platformApi } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
const initial={username:"",email:"",password:""};
export default function PlatformStaff(){
  const {user,status,authMode}=useAuth();
  const allowed=status==="auth"&&authMode==="platform"&&user?.isSuper===true;
  const [data,setData]=useState(null),[page,setPage]=useState(1),[version,setVersion]=useState(0);
  const [form,setForm]=useState(initial),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  useEffect(()=>{
    if(!allowed)return;
    const ac=new AbortController();
    setData(null);
    platformApi.get("/control-center/staff",{params:{page,pageSize:25},signal:ac.signal})
      .then(({data})=>{if(!ac.signal.aborted)setData(data);})
      .catch(()=>{if(!ac.signal.aborted)setError("Unable to load platform staff. Refresh to retry.");});
    return ()=>ac.abort();
  },[allowed,page,version]);
  const refresh=()=>{setError("");setVersion(x=>x+1);};
  async function create(e){
    e.preventDefault();if(busy)return;
    setBusy(true);setError("");setMessage("");
    try{
      await platformApi.post("/control-center/staff",form);
      setForm(initial);setMessage("Support account created. It has no super-administrator privileges.");
      setPage(1);refresh();
    }catch(e){setError(e?.response?.data?.error||"Could not create support account.");}
    finally{setBusy(false);}
  }
  async function change(row){
    if(busy||row.isSuper)return;
    const next=!row.isActive;
    if(!window.confirm((next?"Restore":"Disable")+" platform access for "+row.username+"? Existing sessions will be invalidated."))return;
    setBusy(true);setError("");setMessage("");
    try{
      await platformApi.patch("/control-center/staff/"+encodeURIComponent(row.id)+"/access",{isActive:next});
      setMessage(next?"Access restored. A fresh sign-in is required.":"Support access disabled and sessions revoked.");
      refresh();
    }catch(e){setError(e?.response?.data?.error||"Could not change support access.");}
    finally{setBusy(false);}
  }
  if(!allowed)return <main className="workspace-page"><h1>Platform staff</h1><p>Platform super administrator access required.</p></main>;
  return <main className="workspace-page">
    <header className="workspace-header"><div><span className="eyebrow">PLATFORM OWNER · ACCESS CONTROL</span><h1>Platform staff</h1><p>Manage SwiftBridge support accounts, separate from ISP employee accounts. Support staff handle gateway incidents; only super administrators manage tenants, infrastructure and system jobs.</p></div><button className="secondary" onClick={refresh}>Refresh</button></header>
    {error&&<p role="alert" className="notice error">{error}</p>}{message&&<p role="status">{message}</p>}
    <section className="workspace-card"><h2>Create support account</h2><p>Use a unique strong password and deliver it privately. This form cannot create another super administrator. Automated support invites and password recovery are not yet available.</p>
      <form onSubmit={create} className="form-grid">
        <label>Staff name<input autoComplete="off" required minLength={2} maxLength={100} value={form.username} onChange={e=>setForm({...form,username:e.target.value})}/></label>
        <label>Staff email<input autoComplete="off" type="email" required value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label>
        <label>Initial password<input autoComplete="new-password" type="password" minLength={16} maxLength={72} required value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
        <button type="submit" disabled={busy}>{busy?"Working…":"Create support account"}</button>
      </form>
    </section>
    <section className="workspace-card"><h2>Platform staff directory</h2>
      <div className="table-scroll" role="region" aria-label="Platform staff directory" tabIndex={0}><table><thead><tr><th>Staff</th><th>Role</th><th>Status</th><th>Last access change</th><th>Action</th></tr></thead><tbody>
        {(data?.items||[]).map(row=><tr key={row.id}><td><strong>{row.username}</strong><small>{row.email}</small></td><td>{row.isSuper?"Super administrator":"Platform support"}</td><td>{row.isActive?"Active":"Disabled"}</td><td>{row.accessChangedAt?new Date(row.accessChangedAt).toLocaleString():"—"}</td><td>{row.isSuper?<span>Protected</span>:<button className="secondary" disabled={busy} onClick={()=>change(row)}>{row.isActive?"Disable access":"Restore access"}</button>}</td></tr>)}
        {!data?.items?.length&&<tr><td colSpan={5}>{data?"No platform staff":"Loading staff…"}</td></tr>}
      </tbody></table></div>
      <div className="form-actions"><span>{data?.total==null?"—":data.total+" accounts · Page "+page}</span><button className="secondary" disabled={page===1} onClick={()=>setPage(x=>x-1)}>Previous</button><button className="secondary" disabled={!data||page*data.pageSize>=data.total} onClick={()=>setPage(x=>x+1)}>Next</button></div>
    </section>
  </main>;
}
