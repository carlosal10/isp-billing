import React from "react";

export function SectionCard({ title, subtitle, actions, children }) {
  return (
    <section
      style={{
        background: "#fff",
        border: "1px solid #e2e8f0",
        borderRadius: 18,
        padding: 20,
        boxShadow: "0 12px 30px rgba(15, 23, 42, 0.06)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 16,
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>{title}</h2>
          {subtitle ? (
            <p style={{ margin: "6px 0 0", color: "#64748b", fontSize: 14 }}>{subtitle}</p>
          ) : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function SummaryCard({ title, value, accent, hint }) {
  return (
    <div
      style={{
        background: "#fff",
        border: "1px solid #e2e8f0",
        borderRadius: 16,
        padding: 18,
        boxShadow: "0 12px 30px rgba(15, 23, 42, 0.05)",
      }}
    >
      <div style={{ color: "#64748b", fontSize: 13, fontWeight: 700 }}>{title}</div>
      <div style={{ marginTop: 8, fontSize: 30, fontWeight: 800, color: accent || "#0f172a" }}>
        {value}
      </div>
      {hint ? <div style={{ marginTop: 8, color: "#475569", fontSize: 13 }}>{hint}</div> : null}
    </div>
  );
}

export function CustomerSearchResults({ results, onSelect }) {
  if (!results.length) return null;
  return (
    <div
      style={{
        marginTop: 8,
        border: "1px solid #e2e8f0",
        borderRadius: 14,
        overflow: "hidden",
        background: "#fff",
        boxShadow: "0 10px 24px rgba(15, 23, 42, 0.08)",
      }}
    >
      {results.map((customer) => (
        <button
          key={customer._id}
          type="button"
          onClick={() => onSelect(customer)}
          style={{
            width: "100%",
            textAlign: "left",
            border: "none",
            borderBottom: "1px solid #f1f5f9",
            background: "#fff",
            padding: "12px 14px",
            cursor: "pointer",
          }}
        >
          <strong>{customer.name || "Unnamed customer"}</strong>
          <div style={{ marginTop: 4, color: "#64748b", fontSize: 13 }}>
            {customer.accountNumber || "No account"} | {customer.phone || customer.email || "No contact"}
          </div>
        </button>
      ))}
    </div>
  );
}
