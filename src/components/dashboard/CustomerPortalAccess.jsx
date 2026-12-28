import React, { useState } from "react";
import { Link } from "react-router-dom";

export function CustomerPortalAccess() {
  const [feedback, setFeedback] = useState("");
  const portalUrl = new URL("/portal/login", window.location.origin).href;
  async function copyPortalLink() {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setFeedback("Customer portal link copied.");
    } catch {
      setFeedback("Select and copy the portal address below.");
    }
  }
  return (
    <section className="dashboard-portal-access" aria-labelledby="dashboard-portal-title">
      <div>
        <h2 id="dashboard-portal-title">Customer portal</h2>
        <p>Share this sign-in link with your subscribers. Manage their portal PINs in <Link to="/customers">Customers</Link>.</p>
      </div>
      <div className="dashboard-portal-link">
        <a href={portalUrl} target="_blank" rel="noopener noreferrer">{portalUrl}</a>
        <button type="button" className="btn" onClick={copyPortalLink}>Copy portal link</button>
        <small>Use a private window to test a customer sign-in.</small>
        <span role="status" aria-live="polite">{feedback}</span>
      </div>
    </section>
  );
}
