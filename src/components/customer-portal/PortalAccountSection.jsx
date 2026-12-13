import React from "react";
import { Field } from "../ui/Field";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import { formatDateTime, formatToken } from "./portalUtils";

export function PortalAccountSection({
  overview,
  pinForm,
  onChangePinForm,
  onSubmitPin,
  busyAction,
}) {
  return (
    <>
      <SectionCard
        title="Account Snapshot"
        subtitle="Your current service, billing preferences, and connection details."
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16 }}>
          <div>
            <div style={{ color: "#64748b", fontSize: 13, fontWeight: 700 }}>Plan</div>
            <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>{overview?.customer?.plan?.name || "-"}</div>
            <div style={{ marginTop: 4, color: "#475569", fontSize: 14 }}>
              {overview?.customer?.plan?.speed ? `${overview.customer.plan.speed} Mbps` : "Speed not set"}
            </div>
          </div>
          <div>
            <div style={{ color: "#64748b", fontSize: 13, fontWeight: 700 }}>Next Expiry</div>
            <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>{formatDateTime(overview?.customer?.expiryDate)}</div>
            <div style={{ marginTop: 4, color: "#475569", fontSize: 14 }}>
              Status {formatToken(overview?.customer?.status || "unknown")}
            </div>
          </div>
          <div>
            <div style={{ color: "#64748b", fontSize: 13, fontWeight: 700 }}>Billing Preference</div>
            <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>
              {formatToken(overview?.customer?.billingProfile?.preferredPaymentMethod || "mpesa")}
            </div>
            <div style={{ marginTop: 4, color: "#475569", fontSize: 14 }}>
              Autopay {overview?.customer?.billingProfile?.autopayEnabled ? "enabled" : "disabled"}
            </div>
          </div>
          <div>
            <div style={{ color: "#64748b", fontSize: 13, fontWeight: 700 }}>Contact</div>
            <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>{overview?.customer?.phone || "-"}</div>
            <div style={{ marginTop: 4, color: "#475569", fontSize: 14 }}>{overview?.customer?.email || "No email on file"}</div>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Portal Security"
        subtitle="Manage the PIN you can use for future customer portal sign-ins."
      >
        <form onSubmit={onSubmitPin} className="stacked-form" style={{ padding: 0 }}>
          {overview?.customer?.portalProfile?.hasPin ? (
            <div className="field">
              <Field label="Current PIN">
                <input
                  value={pinForm.currentPin}
                  onChange={(event) =>
                    onChangePinForm((current) => ({ ...current, currentPin: event.target.value }))
                  }
                  placeholder="Current PIN"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  required
                />
              </Field>
            </div>
          ) : null}
          <div className="field">
            <Field label="New PIN (4 to 8 digits)">
              <input
                value={pinForm.newPin}
                onChange={(event) =>
                  onChangePinForm((current) => ({ ...current, newPin: event.target.value }))
                }
                placeholder="New PIN (4 to 8 digits)"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                required
              />
            </Field>
          </div>
          <button type="submit" className="primary" disabled={busyAction === "security:pin"}>
            {busyAction === "security:pin"
              ? "Updating..."
              : overview?.customer?.portalProfile?.hasPin
                ? "Change PIN"
                : "Set PIN"}
          </button>
        </form>
      </SectionCard>

      {overview?.fairUsage?.length > 0 && (
        <SectionCard
          title="Data usage and fair usage"
          subtitle="Your recorded usage and current speed policy."
        >
          <div>
            {overview.fairUsage.map((item) => (
              <p key={item.id}>
                <strong>{formatToken(item.state)}</strong> · {BigInt(item.consumedBytes).toLocaleString()} bytes used · Current policy: {formatToken(item.confirmed)}
                {item.periodEnd && <> · Next window boundary: {formatDateTime(item.periodEnd)}</>}
              </p>
            ))}
          </div>
        </SectionCard>
      )}
    </>
  );
}
