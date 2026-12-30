import React, { useEffect, useMemo, useState } from "react";
import { PAGE_SIZE, exportOnlineUsersCsv } from "./dashboardUtils";
import { exactTrafficBytes, formatTrafficBytes, sumKnownTrafficBytes } from "../../lib/trafficFormat";
import { RecordedUsageCell } from "./RecordedUsageCell";

export function OnlineUsersSection({
  enrichedOnline,
  loadingSessions,
  sessionError,
  isAuthedContext,
  showHotspot,
  onToggleHotspot,
  showStatic,
  onToggleStatic,
  acting,
  onOpenUsage,
  onRefreshSessions,
  onDisableAccount,
  onEnableAccount,
  onDisableStaticQueue,
  onEnableStaticQueue,
}) {
  const [onlinePage, setOnlinePage] = useState(1);

  const onlineTotalPages = useMemo(
    () => Math.max(1, Math.ceil(enrichedOnline.length / PAGE_SIZE)),
    [enrichedOnline.length]
  );

  useEffect(() => {
    setOnlinePage((p) => Math.min(Math.max(1, p), onlineTotalPages));
  }, [onlineTotalPages]);

  const onlinePageItems = useMemo(() => {
    const start = (onlinePage - 1) * PAGE_SIZE;
    return enrichedOnline.slice(start, start + PAGE_SIZE);
  }, [enrichedOnline, onlinePage]);

  const pageBytesIn = useMemo(
    () => sumKnownTrafficBytes(onlinePageItems.map(u => u.bytesIn)),
    [onlinePageItems]
  );

  const pageBytesOut = useMemo(
    () => sumKnownTrafficBytes(onlinePageItems.map(u => u.bytesOut)),
    [onlinePageItems]
  );

  return (
    <section className="pppoe-status-section">
      <div className="section-head">
        <h2>
          Online Users {loadingSessions && <small>(loading…)</small>}
        </h2>
        <label className="toggle">
          <input
            type="checkbox"
            checked={showHotspot}
            onChange={onToggleHotspot}
          />
          Include Hotspot
        </label>
        <label className="toggle" style={{ marginLeft: 12 }}>
          <input
            type="checkbox"
            checked={showStatic}
            onChange={onToggleStatic}
          />
          Include Static
        </label>
        <div className="section-actions">
          <button className="btn" onClick={onOpenUsage}>
            Usage
          </button>
          <button className="btn" onClick={() => exportOnlineUsersCsv(enrichedOnline)}>
            Export CSV
          </button>
        </div>
      </div>

      <p className="traffic-counter-hint">Upload and download are current-session totals. Last 24h is recorded account usage across sessions; it can be partial. Hover for exact bytes.</p>

      {!loadingSessions && enrichedOnline.length === 0 && !sessionError && (
        <div
          style={{
            marginTop: 10,
            padding: "12px 14px",
            border: "1px solid #e8ecf4",
            borderRadius: 10,
            background: "#fff",
          }}
        >
          <strong>No users online.</strong>{" "}
          Tip: check <em>MikroTik Connected</em> status, confirm PPPoE secrets, or{" "}
          <button className="btn" onClick={onRefreshSessions}>
            Refresh
          </button>
          .
        </div>
      )}

      <div className="table-wrapper" style={{ marginTop: 10 }}>
        <table>
          <thead>
            <tr>
              <th>Source</th>
              <th>Account #</th>
              <th>Name</th>
              <th>Phone</th>
              <th>IP</th>
              <th>Uptime</th>
              <th title="Bytes in from subscriber">Upload</th>
              <th title="Bytes out to subscriber">Download</th>
              <th title="Recorded RADIUS traffic for the account across sessions, not an estimate">Last 24h recorded</th>
              <th>Plan</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {onlinePageItems.map((u, i) => {
              const actionAccount=u.actionAccount??u.accountNumber;
              return (
              <tr key={`${u.accountNumber}-${i}`}>
                <td>{u.source}</td>
                <td>{u.accountNumber}</td>
                <td>{u.name}</td>
                <td>{u.phone}</td>
                <td>{u.ip}</td>
                <td>{u.uptime}</td>
                <td className="num traffic-counter" title={exactTrafficBytes(u.bytesIn)}>{formatTrafficBytes(u.bytesIn)}</td>
                <td className="num traffic-counter" title={exactTrafficBytes(u.bytesOut)}>{formatTrafficBytes(u.bytesOut)}</td>
                <RecordedUsageCell usage={u.rollingUsage} applicable={u.source === "PPPoE"}/>
                <td>{u.planName}</td>
                <td>
                  {u.source === "Static" && actionAccount && (
                    <div className="static-actions" style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                      <button
                        className="btn"
                        style={{ display: u.isDisabled ? "none" : undefined }}
                        onClick={() => onDisableStaticQueue(actionAccount)}
                        disabled={!!acting[actionAccount]}
                      >
                        {acting[actionAccount] ? "Working…" : "Disable Queue"}
                      </button>
                      <button
                        className="btn"
                        style={{ display: u.isDisabled ? undefined : "none" }}
                        onClick={() => onEnableStaticQueue(actionAccount)}
                        disabled={!!acting[actionAccount]}
                      >
                        {acting[actionAccount] ? "…" : "Enable Queue"}
                      </button>
                    </div>
                  )}
                  {u.source === "PPPoE" && actionAccount ? (
                    <div
                      className="ppp-actions"
                      data-disabled={u.isDisabled ? "1" : "0"}
                      style={{ display: "flex", gap: 6 }}
                    >
                      <button
                        className="btn"
                        onClick={() => onDisableAccount(actionAccount)}
                        disabled={!!acting[actionAccount]}
                      >
                        {acting[actionAccount] ? "Working…" : "Disable"}
                      </button>
                      <button
                        className="btn"
                        onClick={() => onEnableAccount(actionAccount)}
                        disabled={!!acting[actionAccount]}
                      >
                        {acting[actionAccount] ? "…" : "Enable"}
                      </button>
                    </div>
                  ) : u.source === "Static" ? null : (
                    <span style={{ opacity: 0.5 }}>-</span>
                  )}
                </td>
              </tr>
            ); })}
            {enrichedOnline.length === 0 && (
              <tr>
                <td colSpan={11} style={{ textAlign: "center" }}>
                  {sessionError
                    ? `Failed to load sessions: ${sessionError}`
                    : isAuthedContext
                      ? "No users online"
                      : "Signing you in…"}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6} style={{ textAlign: "right", fontWeight: 600 }}>
                Known page totals
              </td>
              <td className="num traffic-counter" title={exactTrafficBytes(pageBytesIn)}>{formatTrafficBytes(pageBytesIn)}</td>
              <td className="num traffic-counter" title={exactTrafficBytes(pageBytesOut)}>{formatTrafficBytes(pageBytesOut)}</td>
              <td />
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {enrichedOnline.length > PAGE_SIZE && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: 8,
          }}
        >
          <button
            className="btn"
            onClick={() => setOnlinePage((p) => Math.max(1, p - 1))}
            disabled={onlinePage === 1}
          >
            Previous
          </button>
          <div style={{ color: "#000" }}>
            Page {onlinePage} of {onlineTotalPages} • Showing {onlinePageItems.length} of{" "}
            {enrichedOnline.length}
          </div>
          <button
            className="btn"
            onClick={() => setOnlinePage((p) => Math.min(onlineTotalPages, p + 1))}
            disabled={onlinePage === onlineTotalPages}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
