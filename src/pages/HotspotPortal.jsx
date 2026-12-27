import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/apiClient";
import "./HotspotPortal.css";

function safeCaptiveLogin(value){
  try{
    const u=new URL(value),h=u.hostname;
    const privateIp=/^10\.\d+\.\d+\.\d+$/.test(h)||/^192\.168\.\d+\.\d+$/.test(h)||/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
    if(privateIp&&["http:","https:"].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/login\/?$/.test(u.pathname))return u.href;
  }catch{}
  return "";
}
function safeRedirect(value){
  try{const u=new URL(value);if(["http:","https:"].includes(u.protocol)&&!u.username&&!u.password)return u.href;}catch{}
  return "";
}
export default function HotspotPortal() {
  const { tenantSlug: paramSlug } = useParams();
  const [searchParams] = useSearchParams();
  const tenantSlug = paramSlug || searchParams.get("tenant") || "default";

  const mikrotikContext = useMemo(
    () => ({
      mac: searchParams.get("mac") || "",
      ip: searchParams.get("ip") || "",
      linkLoginOnly: safeCaptiveLogin(searchParams.get("link-login-only") || ""),
      dst: safeRedirect(searchParams.get("dst") || ""),
      routerError: searchParams.get("error") || "",
    }),
    [searchParams]
  );

  const [tab, setTab] = useState("buy");
  const [checkoutEnabled,setCheckoutEnabled]=useState(false);
  const [voucherEnabled,setVoucherEnabled]=useState(true);
  const [loading, setLoading] = useState(true);
  const [tenant, setTenant] = useState(null);
  const [plans, setPlans] = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [phone, setPhone] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [promoPreview, setPromoPreview] = useState(null);
  const [voucherCode, setVoucherCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(mikrotikContext.routerError || "");
  const [statusMsg, setStatusMsg] = useState("");
  const [pendingAccessId, setPendingAccessId] = useState("");
  const [credentials, setCredentials] = useState(null);
  const loginFormRef = useRef(null);

  useEffect(() => {
    let active = true;
    async function loadPortal() {
      setLoading(true);
      setError(mikrotikContext.routerError || "");
      try {
        const { data } = await api.get(
          `/public/hotspot/${encodeURIComponent(tenantSlug)}/portal`
        );
        if (!active) return;
        setTenant(data?.tenant || null);
        const enabled=data?.checkoutEnabled!==false;setCheckoutEnabled(enabled);setVoucherEnabled(data?.voucherEnabled!==false);if(!enabled)setTab("voucher");
        const list = Array.isArray(data?.plans) ? data.plans : [];
        setPlans(list);
        if (list.length) setSelectedPlanId(String(list[0]._id));
      } catch (err) {
        if (!active) return;
        setError(err?.response?.data?.error || "Hotspot portal could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }
    loadPortal();
    return () => {
      active = false;
    };
  }, [tenantSlug, mikrotikContext.routerError]);

  useEffect(() => {
    if (!pendingAccessId) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const { data } = await api.get(
          `/public/hotspot/${encodeURIComponent(tenantSlug)}/checkout/${encodeURIComponent(
            pendingAccessId
          )}/status`
        );
        if (cancelled) return;
        if (data?.status === "active") {
          setPendingAccessId("");
          if(data.username&&data.password){setCredentials(data);setStatusMsg("Payment confirmed! You are ready to connect.");}
          else setStatusMsg("Access is active. Contact your ISP for your credentials.");
        } else if (data?.status === "failed") {
          setPendingAccessId("");
          setError("Payment was cancelled or failed. Please try again.");
        }
      } catch {
        // keep polling silently
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingAccessId, tenantSlug]);

  const selectedPlan = useMemo(
    () => plans.find((p) => String(p._id) === String(selectedPlanId)) || null,
    [plans, selectedPlanId]
  );

  async function handleApplyPromo() {
    if (!promoCode.trim() || !selectedPlanId) return;
    setError("");
    setPromoPreview(null);
    try {
      const { data } = await api.post(
        `/public/hotspot/${encodeURIComponent(tenantSlug)}/promo/validate`,
        { code: promoCode.trim(), planId: selectedPlanId }
      );
      setPromoPreview(data);
      setStatusMsg(
        `Promo ${data.code} applied: save KES ${data.discountAmount}. Payable: KES ${data.finalAmount}.`
      );
    } catch (err) {
      setError(err?.response?.data?.error || "Promo code is not valid.");
    }
  }

  async function handleBuyPlan(e) {
    e.preventDefault();
    if (!selectedPlanId || !checkoutEnabled) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const { data } = await api.post(
        `/public/hotspot/${encodeURIComponent(tenantSlug)}/checkout/stk`,
        {
          planId: selectedPlanId,
          phone: phone.trim(),
          mac: mikrotikContext.mac,
          promoCode: promoPreview?.code || promoCode.trim() || undefined,
        }
      );
      if (data?.status === "active") {
        setCredentials(data);
        setStatusMsg("Access activated! Click Connect Now below.");
      } else {
        setPendingAccessId(String(data?.accessId || ""));
        setStatusMsg(
          data?.message || "M-Pesa prompt sent to your phone. Waiting for confirmation..."
        );
      }
    } catch (err) {
      setError(err?.response?.data?.error || "Failed to start M-Pesa payment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRedeemVoucher(e) {
    e.preventDefault();
    if (!voucherEnabled||!voucherCode.trim()) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const { data } = await api.post(
        `/public/hotspot/${encodeURIComponent(tenantSlug)}/redeem`,
        {
          code: voucherCode.trim(),
          mac: mikrotikContext.mac,
          phone: phone.trim(),
        }
      );
      if(data?.provisioned!==true||!data.username||!data.password){setError('Voucher provisioning has not been confirmed. Contact your ISP.');return;}
      setCredentials(data);
      setStatusMsg("Voucher redeemed successfully! You can connect now.");
    } catch (err) {
      setError(err?.response?.data?.error || "Failed to redeem voucher.");
    } finally {
      setBusy(false);
    }
  }

  const themeStyle = {
    "--hs-primary": tenant?.primaryColor || "#0f766e",
  };

  return (
    <div className="hs-portal-shell" style={themeStyle}>
      <div className="hs-portal-card">
        <header className="hs-portal-header">
          {tenant?.logoUrl ? (
            <img
              src={tenant.logoUrl}
              alt={`${tenant.name} logo`}
              className="hs-portal-logo"
            />
          ) : null}
          <h1>{tenant?.name || "Wi-Fi Hotspot Portal"}</h1>
          <p>{tenant?.portalWelcome || "Select a package or redeem a voucher to get online."}</p>
        </header>

        <div className="hs-portal-tabs" role="tablist" aria-label="Hotspot access method">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "buy"}
            disabled={!checkoutEnabled}
            className={`hs-portal-tab ${tab === "buy" ? "active" : ""}`}
            onClick={() => {
              setTab("buy");
              setError("");
            }}
          >
            Buy with M-Pesa
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "voucher"}
            disabled={!voucherEnabled}
            className={`hs-portal-tab ${tab === "voucher" ? "active" : ""}`}
            onClick={() => {
              setTab("voucher");
              setError("");
            }}
          >
            Redeem Voucher
          </button>
        </div>

        <main className="hs-portal-body">
          {!loading&&!checkoutEnabled&&<p role="status">Payment checkout is unavailable. {voucherEnabled?"Please redeem a voucher or contact your ISP.":"Voucher activation is also unavailable. Contact your ISP."}</p>}
          {loading ? <p role="status">Loading Wi-Fi plans…</p> : null}
          {error ? (
            <div className="hs-alert hs-alert-error" role="alert">
              {error}
            </div>
          ) : null}
          {statusMsg ? (
            <div className="hs-alert hs-alert-success" role="status">
              {statusMsg}
            </div>
          ) : null}

          {credentials ? (
            <section className="hs-credentials-box" aria-label="Wi-Fi Credentials">
              <h3>Your Wi-Fi Access is Ready</h3>
              <div className="hs-cred-row">
                <span>Plan</span>
                <strong>{credentials.plan?.name || selectedPlan?.name || "Wi-Fi Pass"}</strong>
              </div>
              <div className="hs-cred-row">
                <span>Username</span>
                <code>{credentials.username}</code>
              </div>
              <div className="hs-cred-row">
                <span>Password</span>
                <code>{credentials.password}</code>
              </div>
              {credentials.expiresAt ? (
                <div className="hs-cred-row">
                  <span>Expires</span>
                  <span>{new Date(credentials.expiresAt).toLocaleString()}</span>
                </div>
              ) : null}

              {mikrotikContext.linkLoginOnly ? (
                <form
                  ref={loginFormRef}
                  method="post"
                  action={mikrotikContext.linkLoginOnly}
                  style={{ marginTop: 14 }}
                >
                  <input type="hidden" name="username" value={credentials.username || ""} />
                  <input type="hidden" name="password" value={credentials.password || ""} />
                  <input type="hidden" name="dst" value={mikrotikContext.dst || ""} />
                  <button type="submit" className="hs-btn-primary">
                    Connect to Internet Now
                  </button>
                </form>
              ) : (
                <div className="hs-alert hs-alert-info" style={{ marginTop: 12 }}>
                  Enter the username and password above on the Wi-Fi sign-in screen if you are not
                  redirected automatically.
                </div>
              )}
            </section>
          ) : null}

          {!loading && !credentials && tab === "buy" ? (
            <form onSubmit={handleBuyPlan}>
              {plans.length === 0 ? (
                <p>No active hotspot plans are published yet.</p>
              ) : (
                <>
                  <div className="hs-plan-grid">
                    {plans.map((p) => {
                      const isSelected = String(p._id) === String(selectedPlanId);
                      return (
                        <button
                          key={p._id}
                          type="button"
                          className={`hs-plan-card ${isSelected ? "selected" : ""}`}
                          onClick={() => {
                            setSelectedPlanId(String(p._id));
                            setPromoPreview(null);
                          }}
                        >
                          <div className="hs-plan-name">{p.name}</div>
                          <div className="hs-plan-price">KES {p.price}</div>
                          <div className="hs-plan-meta">
                            {p.duration} &bull; {p.speed}
                          </div>
                          <div className="hs-plan-meta">
                            {p.deviceLimit || 1} device{(p.deviceLimit || 1) > 1 ? "s" : ""}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="hs-field">
                    <label htmlFor="hs-phone">M-Pesa Phone Number</label>
                    <input
                      id="hs-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="07XXXXXXXX or 2547XXXXXXXX"
                      required
                    />
                  </div>

                  <div className="hs-field">
                    <label htmlFor="hs-promo">Promo Code (optional)</label>
                    <div className="hs-promo-row">
                      <input
                        id="hs-promo"
                        type="text"
                        value={promoCode}
                        onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                        placeholder="e.g. WELCOME20"
                      />
                      <button
                        type="button"
                        className="hs-btn-secondary"
                        onClick={handleApplyPromo}
                      >
                        Apply
                      </button>
                    </div>
                  </div>

                  <button type="submit" className="hs-btn-primary" disabled={busy || !selectedPlan}>
                    {busy
                      ? "Sending M-Pesa Prompt…"
                      : `Pay KES ${
                          promoPreview ? promoPreview.finalAmount : selectedPlan?.price ?? 0
                        } via M-Pesa`}
                  </button>
                </>
              )}
            </form>
          ) : null}

          {!loading && !credentials && tab === "voucher" && voucherEnabled ? (
            <form onSubmit={handleRedeemVoucher}>
              <div className="hs-field">
                <label htmlFor="hs-voucher-code">Voucher Code</label>
                <input
                  id="hs-voucher-code"
                  type="text"
                  value={voucherCode}
                  onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                  placeholder="e.g. SB-4K9M-7P2Q"
                  required
                />
              </div>

              <div className="hs-field">
                <label htmlFor="hs-voucher-phone">Phone Number (optional)</label>
                <input
                  id="hs-voucher-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="07XXXXXXXX"
                />
              </div>

              <button type="submit" className="hs-btn-primary" disabled={busy}>
                {busy ? "Redeeming Voucher…" : "Redeem Voucher & Connect"}
              </button>
            </form>
          ) : null}
        </main>

        <footer className="hs-portal-footer">
          {mikrotikContext.mac ? <div>Device MAC: {mikrotikContext.mac}</div> : null}
          {tenant?.supportPhone ? <div>Need help? Call {tenant.supportPhone}</div> : null}
        </footer>
      </div>
    </div>
  );
}
