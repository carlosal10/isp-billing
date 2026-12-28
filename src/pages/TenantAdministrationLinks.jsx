import React from "react";
import { Link } from "react-router-dom";
export default function TenantAdministrationLinks({role}) {
  if (!["owner","admin"].includes(role)) return null;
  return <section className="workspace-card" aria-label="Workspace administration">
    <h3>Workspace administration</h3>
    <div className="network-actions">
      <Link className="secondary" to="/settings/staff">Staff &amp; team access</Link>
      <Link className="secondary" to="/settings/integrations">Advanced integrations &amp; API keys</Link>
    </div>
    <p>Invite staff to your own ISP and grant only the access they need. API keys are optional, for connecting external tools to this ISP's data and network. Platform system jobs and shared infrastructure are managed separately.</p>
  </section>;
}
