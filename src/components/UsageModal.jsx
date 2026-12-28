import React, { useState, useEffect, useCallback, useRef } from "react";
import { FaTimes } from "react-icons/fa";
import { api } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { useServer } from "../context/ServerContext";
import { normalizeByteCounter } from "./dashboard/dashboardUtils";
import { RecordedUsageCell } from "./dashboard/RecordedUsageCell";
import { exactTrafficBytes, formatTrafficBytes, sumKnownTrafficBytes } from "../lib/trafficFormat";
import { validateAnalytics } from "../lib/usageAnalytics";
import UsageAnalyticsPanel from "./UsageAnalyticsPanel";
import "./UsageModal.css";

export default function UsageModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const tenantId = useAuth()?.ispId || "";
  const { selected = "" } = useServer();
  const scopeKey = JSON.stringify([tenantId,selected]);
  const [period,setPeriod] = useState(14);
  const snapshotKey = JSON.stringify([scopeKey,period]);
  const [sessionsSnapshot,setSessionsSnapshot] = useState(null);
  const [analyticsSnapshot,setAnalyticsSnapshot] = useState(null);
  const [loadingKey,setLoadingKey] = useState(null);
  const requestRef = useRef(null);

  const fetchData = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const options = { signal:controller.signal, ...(selected?{headers:{"x-isp-server":selected}}:{}) };
    setLoadingKey(snapshotKey);
    setSessionsSnapshot(null);
    setAnalyticsSnapshot(null);
    const isCurrent = () => !controller.signal.aborted && requestRef.current === controller;
    const live = api.get("/pppoe/active",options).then(({data})=>{
      if (!isCurrent()) return;
      if (!Array.isArray(data?.users)) throw new Error("Invalid session response");
      const rows = data.users.map(row => ({
        username:row.username || row.name || "Unknown",
        address:row.address || "—",uptime:row.uptime || "—",
        bytesIn:normalizeByteCounter(row["bytes-in"],row.bytesIn),
        bytesOut:normalizeByteCounter(row["bytes-out"],row.bytesOut),
        rollingUsage:row.rollingUsage || null,
      }));
      setSessionsSnapshot({key:snapshotKey,rows,updatedAt:new Date()});
    }).catch(()=>{
      if (isCurrent()) setSessionsSnapshot({key:snapshotKey,error:"Live PPPoE statistics are unavailable. Refresh to retry."});
    });
    const recorded = api.get("/usageLogs/analytics",{...options,params:{days:period}}).then(({data})=>{
      if (!isCurrent()) return;
      const report=validateAnalytics(data,period);
      if ((selected&&report.scope!=="router")||(!selected&&report.scope!=="tenant")) throw new Error("Unexpected accounting scope");
      setAnalyticsSnapshot({key:snapshotKey,data:report});
    }).catch(()=>{
      if (isCurrent()) setAnalyticsSnapshot({key:snapshotKey,error:"Recorded accounting data is unavailable. Refresh to retry."});
    });
    await Promise.allSettled([live,recorded]);
    if (isCurrent()) setLoadingKey(null);
  },[snapshotKey,selected,period]);
  useEffect(() => {
    if (!visible) {
      setSessionsSnapshot(null);
      setAnalyticsSnapshot(null);
      return;
    }
    fetchData();
    return () => requestRef.current?.abort();
  }, [visible, fetchData]);

  // Do not render an earlier tenant/router/period's response while a new request is loading.
  const live = sessionsSnapshot?.key===snapshotKey?sessionsSnapshot:null;
  const report = analyticsSnapshot?.key===snapshotKey?analyticsSnapshot:null;
  const sessions = live?.rows || [];
  const updatedAt = live?.updatedAt;
  const sessionError = live?.error;
  const sessionLoading = !live;
  const loading = loadingKey===snapshotKey || !live || !report;
  const totalUpload = sumKnownTrafficBytes(sessions.map(row=>row.bytesIn));
  const totalDownload = sumKnownTrafficBytes(sessions.map(row=>row.bytesOut));
  const missing = sessions.filter(row=>row.bytesIn==null||row.bytesOut==null).length;
  if (!visible) return null;
  const content = (
    <div className={`usage-panel open ${standalone ? "tool-page-panel" : ""}`}>
      <header className="usage-panel-header">
        <h2>Usage Logs & Reports</h2>
        <div><button className="secondary" onClick={fetchData} disabled={loading}>{loading?"Refreshing…":"Refresh"}</button>
          {!standalone && <button onClick={onClose} aria-label="Close usage panel" className="icon-button"><FaTimes size={18}/></button>}</div>
      </header>
      <div className="usage-panel-body">
        <UsageAnalyticsPanel data={report?.data} period={period} onPeriod={setPeriod} loading={!report} error={report?.error}/>
        <section className="card workspace-card">
          <h3 className="section-title">Current PPPoE sessions</h3>
          <p>Upload and download are cumulative since each connection, and reset on reconnect. Last 24h is recorded account usage across sessions and may be partial. Hover for exact bytes.</p>
          {updatedAt && <small>Session snapshot: {updatedAt.toLocaleTimeString()}</small>}
          {sessionError && <p role="alert">{sessionError}</p>}
          <div className="recovery-metrics">
            <article><span>Online sessions</span><strong>{sessionError||sessionLoading?"—":sessions.length}</strong></article>
            <article><span>Known session upload</span><strong title={exactTrafficBytes(totalUpload)}>{formatTrafficBytes(totalUpload)}</strong></article>
            <article><span>Known session download</span><strong title={exactTrafficBytes(totalDownload)}>{formatTrafficBytes(totalDownload)}</strong></article>
          </div>
          {!!missing && <p role="status">{missing} session(s) have unavailable counters. Totals include only measured data.</p>}
          <div className="table-scroll" role="region" aria-label="Current session usage" tabIndex={0}>
            <table className="data-table">
              <thead><tr><th>Subscriber</th><th>IP</th><th>Uptime</th><th>Session upload</th><th>Session download</th><th>Last 24h recorded</th></tr></thead>
              <tbody>
                {sessions.map((row,index)=><tr key={`${row.username}-${row.address}-${index}`}><td>{row.username}</td><td>{row.address}</td><td>{row.uptime}</td><td title={exactTrafficBytes(row.bytesIn)}>{formatTrafficBytes(row.bytesIn)}</td><td title={exactTrafficBytes(row.bytesOut)}>{formatTrafficBytes(row.bytesOut)}</td><RecordedUsageCell usage={row.rollingUsage}/></tr>)}
                {!sessions.length && <tr><td colSpan={6}>{sessionLoading?"Loading sessions…":sessionError?"Statistics unavailable":"No active PPPoE sessions"}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
  return standalone ? <section className="tool-page-shell">{content}</section> : content;
}
