import React, { useEffect, useState } from 'react';
import { Field } from '../ui/Field';

const DEFAULT_HUB_FORM = {
  interfaceName: 'wg0',
  endpointHost: '',
  listenPort: 51820,
  subnetCidr: '10.77.0.0/24',
  hubAddress: '10.77.0.1',
  mtu: 1420,
  defaultKeepaliveSeconds: 25,
  dns: '',
};

export default function WireGuardHubCard({
  hub,
  busy,
  onSaveHub,
  onViewHubConfig,
  onRotateHubKeys,
}) {
  const [form, setForm] = useState(DEFAULT_HUB_FORM);

  useEffect(() => {
    if (!hub) return;
    setForm({
      interfaceName: hub.interfaceName || 'wg0',
      endpointHost: hub.endpointHost || '',
      listenPort: hub.listenPort || 51820,
      subnetCidr: hub.subnetCidr || '10.77.0.0/24',
      hubAddress: hub.hubAddress || '10.77.0.1',
      mtu: hub.mtu || 1420,
      defaultKeepaliveSeconds: hub.defaultKeepaliveSeconds ?? 25,
      dns: hub.dns || '',
    });
  }, [hub]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    onSaveHub({
      interfaceName: form.interfaceName.trim(),
      endpointHost: form.endpointHost.trim(),
      listenPort: Number(form.listenPort),
      subnetCidr: form.subnetCidr.trim(),
      hubAddress: form.hubAddress.trim(),
      mtu: Number(form.mtu),
      defaultKeepaliveSeconds: Number(form.defaultKeepaliveSeconds),
      dns: form.dns.trim(),
    });
  };

  return (
    <section className="workspace-card">
      <div className="workspace-header" style={{ marginBottom: 14 }}>
        <div>
          <h2>WireGuard Hub</h2>
          <p>
            Configure your Linux VPS or self-hosted WireGuard hub endpoint. MikroTik routers and
            Linux/RADIUS servers dial out to this endpoint over UDP to establish encrypted tunnels.
          </p>
        </div>
        {hub && (
          <div className="network-actions">
            <button type="button" className="secondary" disabled={busy} onClick={onViewHubConfig}>
              View hub wg0.conf
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Rotate the WireGuard hub keypair? All routers and servers will need the new hub public key.')) {
                  onRotateHubKeys(form);
                }
              }}
            >
              Rotate hub keys
            </button>
          </div>
        )}
      </div>

      {hub && (
        <div className="network-metrics" aria-label="WireGuard hub summary">
          <article>
            <strong>{hub.stats?.totalPeers ?? 0}</strong>
            <small>Registered peers ({hub.stats?.enabledPeers ?? 0} enabled)</small>
          </article>
          <article>
            <strong>{hub.stats?.connectedPeers ?? 0}</strong>
            <small>Active handshakes (&lt; 3 min)</small>
          </article>
          <article>
            <strong>{hub.hubAddress}</strong>
            <small>Hub tunnel IP ({hub.subnetCidr})</small>
          </article>
          <article>
            <strong>{hub.lastSyncedAt ? new Date(hub.lastSyncedAt).toLocaleString() : 'Manual'}</strong>
            <small>{hub.lastSyncAgent ? `Gateway: ${hub.lastSyncAgent}` : 'Awaiting gateway sync agent'}</small>
          </article>
        </div>
      )}

      {hub?.publicKey && (
        <p className="network-note" style={{ marginBottom: 14 }}>
          Hub Public Key: <code className="wireguard-key">{hub.publicKey}</code>
        </p>
      )}

      <form className="network-form" onSubmit={handleSubmit}>
        <div className="network-form-grid">
          <Field label="Public endpoint host" hint="Public IP or FQDN of your WireGuard Linux VPS.">
            <input
              name="endpointHost"
              value={form.endpointHost}
              onChange={handleChange}
              required
              placeholder="vpn.yourisp.com or 203.0.113.10"
            />
          </Field>
          <Field label="UDP listen port">
            <input
              name="listenPort"
              type="number"
              min={1}
              max={65535}
              value={form.listenPort}
              onChange={handleChange}
              required
            />
          </Field>
          <Field label="Tunnel subnet CIDR" hint="Private IPv4 CIDR (/16 to /30) for WireGuard tunnels.">
            <input
              name="subnetCidr"
              value={form.subnetCidr}
              onChange={handleChange}
              required
              placeholder="10.77.0.0/24"
            />
          </Field>
          <Field label="Hub tunnel IP" hint="IP assigned to the hub interface inside the tunnel subnet.">
            <input
              name="hubAddress"
              value={form.hubAddress}
              onChange={handleChange}
              required
              placeholder="10.77.0.1"
            />
          </Field>
          <Field label="Interface name">
            <input
              name="interfaceName"
              value={form.interfaceName}
              onChange={handleChange}
              required
              maxLength={15}
              placeholder="wg0"
            />
          </Field>
          <Field label="MTU">
            <input
              name="mtu"
              type="number"
              min={1280}
              max={1500}
              value={form.mtu}
              onChange={handleChange}
              required
            />
          </Field>
          <Field label="Default keepalive (seconds)" hint="25s keeps NAT/CGNAT pinholes open.">
            <input
              name="defaultKeepaliveSeconds"
              type="number"
              min={0}
              max={300}
              value={form.defaultKeepaliveSeconds}
              onChange={handleChange}
              required
            />
          </Field>
          <Field label="Optional tunnel DNS">
            <input
              name="dns"
              value={form.dns}
              onChange={handleChange}
              placeholder="Optional (e.g. 1.1.1.1)"
            />
          </Field>
        </div>

        <div className="form-actions">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : hub ? 'Save hub configuration' : 'Create WireGuard hub'}
          </button>
        </div>
      </form>
    </section>
  );
}
