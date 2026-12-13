import React from "react";
import { MdRefresh } from "react-icons/md";

export default function StaticIpBootstrapAndSeed({
  preview,
  unknownCount,
  onRefreshUnknown,
  seedFromQueues,
  setSeedFromQueues,
  seedFromArp,
  setSeedFromArp,
  seedLimitToDb,
  setSeedLimitToDb,
  seeding,
  onSeed,
}) {
  return (
    <>
      {preview && (
        <div style={{ border: "1px solid #e6eaf2", borderRadius: 12, padding: 12, background: "#fff" }}>
          <div className="ps-subtitle" style={{ marginBottom: 6 }}>
            Bootstrap Preview
          </div>
          <div className="ps-grid">
            <div>
              <div style={{ fontWeight: 800, marginBottom: 6 }}>Lists to create</div>
              {preview.lists.length ? (
                <ul>
                  {preview.lists.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              ) : (
                <div style={{ opacity: 0.7 }}>No lists need creation</div>
              )}
            </div>
            <div>
              <div style={{ fontWeight: 800, marginBottom: 6 }}>Rules to add</div>
              {preview.rules.length ? (
                <ul>
                  {preview.rules.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : (
                <div style={{ opacity: 0.7 }}>No rules need creation</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        className="stack-sm"
        style={{
          marginTop: 6,
          padding: 12,
          borderRadius: 12,
          border: "1px solid #e6eaf2",
          background: "#f8fafc",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
        }}
      >
        <div>
          <div style={{ fontWeight: 800, color: "#0f172a" }}>Monitor mode</div>
          <div style={{ color: "#334155" }}>{unknownCount} unknown sources observed</div>
        </div>
        <div>
          <button onClick={onRefreshUnknown} className="ps-tab">
            <MdRefresh className="inline-icon" /> Refresh
          </button>
        </div>
      </div>

      <div style={{ padding: 12, borderRadius: 12, border: "1px solid #e6eaf2", background: "#fff" }}>
        <div className="ps-subtitle" style={{ marginBottom: 6 }}>
          Seed Options
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={seedFromQueues} onChange={() => setSeedFromQueues((v) => !v)} /> From Queues
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={seedFromArp} onChange={() => setSeedFromArp((v) => !v)} /> From ARP (LAN only)
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={seedLimitToDb} onChange={() => setSeedLimitToDb((v) => !v)} /> Limit to DB accounts only
          </label>
          <div style={{ marginLeft: "auto" }}>
            <button onClick={onSeed} disabled={seeding} className="ps-submit">
              {seeding ? "Seeding…" : "Seed Allowed IPs"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
