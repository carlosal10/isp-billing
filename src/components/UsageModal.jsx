import React, { useState, useEffect, useCallback, useRef } from "react";
import { Line } from "react-chartjs-2";
import { FaTimes } from "react-icons/fa";
import { api } from "../lib/apiClient";
import { normalizeByteCounter } from "./dashboard/dashboardUtils";
import { RollingUsageCell } from "./dashboard/RollingUsageCell";
import { exactTrafficBytes, formatTrafficBytes, sumKnownTrafficBytes } from "../lib/trafficFormat";
import 'chart.js/auto';
import "./UsageModal.css";

export default function UsageModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const [sessions, setSessions] = useState([]);
  const [history, setHistory] = useState([]);
  const [scope, setScope] = useState("tenant");
  const [sessionError, setSessionError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(null);

  const fetchData = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setSessionError("");
    setHistoryError("");
    const [live, recorded] = await Promise.allSettled([
      api.get("/pppoe/active", { signal: controller.signal }),
      api.get("/usageLogs/daily", { params: { days: 14 }, signal: controller.signal }),
    ]);
    if (controller.signal.aborted) return;
    if (live.status === "fulfilled") {
      const rows = Array.isArray(live.value.data?.users) ? live.value.data.users : [];
      setSessions(rows.map(row => ({
        username: row.username || row.name || "Unknown",
        address: row.address || "—", uptime: row.uptime || "—",
        bytesIn: normalizeByteCounter(row["bytes-in"], row.bytesIn),
        bytesOut: normalizeByteCounter(row["bytes-out"], row.bytesOut),
        rollingUsage: row.rollingUsage || null,
      })));
      setUpdatedAt(new Date());
    } else {
      setSessionError("Live PPPoE statistics are unavailable. Refresh to retry.");
      setSessions([]);
      setUpdatedAt(null);
    }
    if (recorded.status === "fulfilled") {
      setHistory(Array.isArray(recorded.value.data?.bandwidthItems) ? recorded.value.data.bandwidthItems : []);
      setScope(recorded.value.data?.bandwidthScope === "router" ? "router" : "tenant");
    } else {
      setHistoryError("Recorded accounting data is unavailable.");
      setHistory([]);
    }
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!visible) return;
    fetchData();
    return () => requestRef.current?.abort();
  }, [visible, fetchData]);

  const totalUpload = sumKnownTrafficBytes(sessions.map(row => row.bytesIn));
  const totalDownload = sumKnownTrafficBytes(sessions.map(row => row.bytesOut));
  const missing = sessions.filter(row => row.bytesIn == null || row.bytesOut == null).length;
  const chart = {
    labels: history.map(row => new Date(row.date).toLocaleDateString(undefined,{timeZone:"UTC"})),
    datasets: [
      {label:"Upload (GB)",data:history.map(row=>Number(row.bytesIn)/1_000_000_000),borderColor:"#2563eb",spanGaps:false},
      {label:"Download (GB)",data:history.map(row=>Number(row.bytesOut)/1_000_000_000),borderColor:"#0d9488",spanGaps:false},
    ]
  };
  if (!visible) return null;
  const content = (
    <div className={`usage-panel open ${standalone ? "tool-page-panel" : ""}`}>
      <header className="usage-panel-header">
        <h2>Usage Logs & Reports</h2>
        <div><button className="secondary" onClick={fetchData} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        {!standalone && <button onClick={onClose} aria-label="Close usage panel" className="icon-button"><FaTimes size={18}/></button>}</div>
      </header>
      <div className="usage-panel-body">
        <section className="card workspace-card">
          <h3 className="section-title">Current PPPoE sessions</h3>
          <p>Session totals since connection. Upload is customer traffic sent; download is traffic received. Hover for exact bytes. Counters reset when a session reconnects. Last 24h shows the observed minimum per account. It builds from the first valid measurement and may miss traffic during gaps or reconnects.</p>
          {updatedAt && <small>Snapshot: {updatedAt.toLocaleTimeString()}</small>}
          {sessionError && <p role="alert">{sessionError}</p>}
          <div className="recovery-metrics">
            <article><span>Online sessions</span><strong>{sessionError || (!updatedAt && loading) ? "—" : sessions.length}</strong></article>
            <article><span>Known upload</span><strong title={exactTrafficBytes(totalUpload)}>{formatTrafficBytes(totalUpload)}</strong></article>
            <article><span>Known download</span><strong title={exactTrafficBytes(totalDownload)}>{formatTrafficBytes(totalDownload)}</strong></article>
          </div>
          {!!missing && <p role="status">{missing} session(s) have unavailable counters. Totals include only measured data.</p>}
          <div className="table-scroll" role="region" aria-label="Current session usage" tabIndex={0}>
            <table className="data-table">
              <thead><tr><th>Subscriber</th><th>IP</th><th>Uptime</th><th>Upload</th><th>Download</th><th>Last 24h (observed)</th></tr></thead>
              <tbody>
                {sessions.map((row,index)=><tr key={`${row.username}-${row.address}-${index}`}><td>{row.username}</td><td>{row.address}</td><td>{row.uptime}</td><td title={exactTrafficBytes(row.bytesIn)}>{formatTrafficBytes(row.bytesIn)}</td><td title={exactTrafficBytes(row.bytesOut)}>{formatTrafficBytes(row.bytesOut)}</td><RollingUsageCell usage={row.rollingUsage}/></tr>)}
                {!sessions.length && <tr><td colSpan={6}>{loading ? "Loading sessions…" : sessionError ? "Statistics unavailable" : "No active PPPoE sessions"}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card workspace-card">
          <h3 className="section-title">Recorded bandwidth (last 14 days)</h3>
          <p>{scope === "router" ? "Selected router" : "Workspace"} accounting events, grouped by UTC day. Unobserved traffic isn't estimated.</p>
          {historyError ? <p role="alert">{historyError}</p> : history.length ? <Line data={chart}/> : <p className="empty-state">{loading ? "Loading accounting data…" : "No historical accounting events recorded yet. Current session totals are shown above; historical data requires an active accounting collector."}</p>}
        </section>
      </div>
    </div>
  );
  return standalone ? <section className="tool-page-shell">{content}</section> : content;
}
