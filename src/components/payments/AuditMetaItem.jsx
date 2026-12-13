import React from "react";

export function AuditMetaItem({ label, value, mono = false }) {
  return (
    <div className="gateway-detail-item">
      <span className="gateway-detail-label">{label}</span>
      <span className={`gateway-detail-value${mono ? " mono-text" : ""}`}>
        {value !== undefined && value !== null && value !== "" ? value : "-"}
      </span>
    </div>
  );
}
