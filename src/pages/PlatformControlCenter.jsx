import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { platformApi } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
const n = value => typeof value === "number" ? value.toLocaleString() : "—";
export default function PlatformControlCenter({tenantsOnly = false}) {
  const {user, status} = useAuth();
  const allowed = status === "auth" && user?.isSuper === true;
  const [overview,setOverview] = useState(null);
  const [directory,setDirectory] = useState(null);
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [overviewError,setOverviewError] = useState("");
  const [directoryError,setDirectoryError] = useState("");
  useEffect(()=>{
    if(!allowed || tenantsOnly) return;
    const ac=new AbortController();
    setOverviewError("");
    platformApi.get("/control-center/overview",{signal:ac.signal}).then(({data})=>{if(!ac.signal.aborted)setOverview(data);})
      .catch(()=>{if(!ac.signal.aborted)setOverviewError("Platform overview unavailable. Refresh to retry.");});
    return ()=>ac.abort();
  },[allowed,tenantsOnly,revision]);
  useEffect(()=>{
    if(!allowed) return;
    const ac=new AbortController();
    setDirectory(null);setDirectoryError("");
    const timer=setTimeout(()=>{
      platformApi.get("/control-center/tenants",{params:{q:query,page,pageSize:25},signal:ac.signal})
        .then(({data})=>{if(!ac.signal.aborted)setDirectory(data);})
        .catch(()=>{if(!ac.signal.aborted)setDirectoryError("Tenant directory unavailable.");});
    },query?250:0);
    return ()=>{clearTimeout(timer);ac.abort();};
  },[allowed,query,page,revision]);
  if(!allowed) return <main className="workspace-page"><h1>Platform control center</h1><p>Platform super administrator access required.</p></main>;
  const counts=overview?.counts||{}, infra=overview?.infrastructure||{};
  const metrics=[
    ["ISP workspaces",counts.tenants,"Registered tenants"],
    ["Subscribers",counts.customers,"Non-archived records"],
    ["Active entitlements",counts.activeEntitlements,"Paid and not expired"],
    ["Registered routers",counts.routers,"Across all workspaces"],
    ["Router verification",counts.verifiedRouters,"Previously verified, not live online"],
    ["Pending enrollments",counts.pendingEnrollments,"Managed router requests"],
    ["Queued network updates",counts.pendingAccessUpdates,"Pending or processing"],
    ["Failed network updates",counts.failedAccessUpdates,"Require investigation"]
  ];
  return <main className="workspace-page">
    <header className="workspace-header">
      <div><span className="eyebrow">PLATFORM OWNER · GLOBAL OPERATIONS</span><h1>{tenantsOnly?"ISP workspaces":"Platform overview"}</h1>
      <p>{tenantsOnly?"Business identity and operational counts across ISP tenants.":"Manage the SwiftBridge platform, while each ISP's billing and network remain isolated."}</p></div>
      <button className="secondary" onClick={()=>setRevision(x=>x+1)}>Refresh</button>
    </header>
    {!tenantsOnly && <>
      {overviewError && <p role="alert" className="notice error">{overviewError}</p>}
      <section className="recovery-metrics" aria-label="Platform metrics">
        {metrics.map(([label,value,hint])=><article key={label}><span>{label}</span><strong>{n(value)}</strong><p>{hint}</p></article>)}
      </section>
      <section className="workspace-card">
        <h2>Shared infrastructure</h2>
        <div className="network-actions">
          <Link className="secondary" to="/platform/managed-routers">Managed router approvals</Link>
          <Link className="secondary" to="/platform/jobs">System jobs</Link>
          <Link className="secondary" to="/platform/staff">Platform staff</Link>
          <Link className="secondary" to="/platform/gateway-events">Payment gateway incidents</Link>
        </div>
        <p>Scheduler: <strong>{infra.jobsEnabled==null?"Unknown":infra.jobsEnabled?"Enabled":"Disabled"}</strong> · Managed relay: <strong>{infra.managedRelayEnabled==null?"Unknown":infra.managedRelayEnabled?"Enabled":"Disabled"}</strong></p>
        <p className="muted-inline">Platform subscription revenue is not calculated here because ISP membership billing has not been configured.</p>
      </section>
    </>}
    <section className="workspace-card" id="tenant-directory">
      <h2>Tenant directory</h2>
      <p>Only business identity and counts; individual subscriber details and provider credentials remain within each ISP.</p>
      <label>Search ISP name or subdomain <input value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="Search workspaces"/></label>
      {directoryError && <p role="alert">{directoryError}</p>}
      <div className="table-scroll" role="region" aria-label="ISP workspaces" tabIndex={0}>
        <table><thead><tr><th>ISP workspace</th><th>Created</th><th>Customers</th><th>Active entitlements</th><th>Routers</th><th>Verified routers</th><th>Team</th></tr></thead>
          <tbody>{(directory?.items||[]).map(row=><tr key={row.id}><td><strong>{row.name}</strong><small>{row.subdomain||"No subdomain"}</small><small><Link to={"/platform/managed-radius?tenantId="+row.id}>Managed RADIUS</Link></small></td>
            <td>{row.createdAt?new Date(row.createdAt).toLocaleDateString():"—"}</td><td>{n(row.customers)}</td><td>{n(row.activeEntitlements)}</td><td>{n(row.routers)}</td><td>{n(row.verifiedRouters)}</td><td>{n(row.staff)}</td></tr>)}
          {!directory?.items?.length && <tr><td colSpan={7}>{directoryError?"Unavailable":directory?"No matching workspaces":"Loading workspaces…"}</td></tr>}</tbody>
        </table>
      </div>
      <div className="form-actions">
        <span>{directory?.total==null?"—":`${directory.total} workspaces · Page ${page}`}</span>
        <button className="secondary" disabled={page===1} onClick={()=>setPage(x=>x-1)}>Previous</button>
        <button className="secondary" disabled={!directory||page*directory.pageSize>=directory.total} onClick={()=>setPage(x=>x+1)}>Next</button>
      </div>
    </section>
  </main>;
}
