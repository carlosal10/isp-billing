import React from "react";
import { MdDone } from "react-icons/md";
import { getClientBadgesAndSegment } from "./staticIpUtils";

export default function StaticIpTablesSection({ unknown, customers, byIp, onAdopt }) {
  return (
    <>
      <div>
        <div className="ps-subtitle">Unknown Sources</div>
        <div
          className="table-responsive"
          style={{ maxHeight: 260, overflow: "auto", border: "1px solid #e6e9f1", borderRadius: 12, background: "#fff" }}
        >
          <table className="w-full" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: 10 }}>IP</th>
                <th style={{ textAlign: "left", padding: 10 }}>Segment</th>
                <th style={{ textAlign: "left", padding: 10 }}>Queue?</th>
                <th style={{ textAlign: "left", padding: 10 }}>ARP Perm?</th>
                <th style={{ textAlign: "left", padding: 10 }}>DHCP Lease?</th>
                <th style={{ textAlign: "right", padding: 10 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {unknown.map((u) => (
                <tr key={u.address} style={{ borderTop: "1px solid #eef1f6" }}>
                  <td style={{ padding: 10 }}>{u.address}</td>
                  <td style={{ padding: 10 }}>{u.segment || "-"}</td>
                  <td style={{ padding: 10 }}>{u.hasQueue ? "Yes" : "No"}</td>
                  <td style={{ padding: 10 }}>{u.inArpPermanent ? "Yes" : "No"}</td>
                  <td style={{ padding: 10 }}>{u.hasDhcpLease ? "Yes" : "No"}</td>
                  <td style={{ padding: 10, textAlign: "right" }}>
                    <button onClick={() => onAdopt(u.address, false)} className="ps-tab">
                      <MdDone className="inline-icon" /> Adopt
                    </button>
                  </td>
                </tr>
              ))}
              {unknown.length === 0 && (
                <tr>
                  <td colSpan="6" style={{ padding: 10, opacity: 0.7 }}>
                    No unknown sources yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <div className="ps-subtitle">Static Clients</div>
        <div
          className="table-responsive"
          style={{ maxHeight: 260, overflow: "auto", border: "1px solid #e6e9f1", borderRadius: 12, background: "#fff" }}
        >
          <table className="w-full" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: 10 }}>Name</th>
                <th style={{ textAlign: "left", padding: 10 }}>Account</th>
                <th style={{ textAlign: "left", padding: 10 }}>IP</th>
                <th style={{ textAlign: "left", padding: 10 }}>Badges</th>
                <th style={{ textAlign: "left", padding: 10 }}>Segment</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => {
                const ip = c?.staticConfig?.ip || "";
                const { badges, segment } = getClientBadgesAndSegment(ip, byIp);
                return (
                  <tr key={c._id} style={{ borderTop: "1px solid #eef1f6" }}>
                    <td style={{ padding: 10 }}>{c.name || "-"}</td>
                    <td style={{ padding: 10 }}>{c.accountNumber || "-"}</td>
                    <td style={{ padding: 10 }}>{ip || "-"}</td>
                    <td style={{ padding: 10 }}>
                      {badges.length ? (
                        badges.map((b, i) => (
                          <span
                            key={i}
                            style={{
                              display: "inline-block",
                              padding: "2px 8px",
                              borderRadius: 999,
                              border: "1px solid #e6eaf2",
                              background: "#f1f5f9",
                              marginRight: 6,
                              fontSize: 12,
                            }}
                          >
                            {b}
                          </span>
                        ))
                      ) : (
                        <span style={{ opacity: 0.6 }}>none</span>
                      )}
                    </td>
                    <td style={{ padding: 10 }}>{segment}</td>
                  </tr>
                );
              })}
              {customers.length === 0 && (
                <tr>
                  <td colSpan="5" style={{ padding: 10, opacity: 0.7 }}>
                    No static customers yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
