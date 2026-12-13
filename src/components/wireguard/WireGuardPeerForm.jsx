import React, { useState } from 'react';
import { Field } from '../ui/Field';

export default function WireGuardPeerForm({
  routers,
  radiusServers,
  busy,
  onSubmit,
  onCancel,
}) {
  const [form, setForm] = useState({
    name: '',
    peerType: 'mikrotik',
    routerId: '',
    radiusServerId: '',
    tunnelIp: '',
    extraAllowedCidrs: '',
    publicKey: '',
    persistentKeepalive: 25,
    routerApiPort: 8728,
    routerApiTls: false,
    usePresharedKey: true,
    applyTunnelAddress: true,
    notes: '',
  });

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target;
    setForm((prev) => {
      const next = { ...prev, [name]: type === 'checkbox' ? checked : value };
      if (name === 'routerApiTls' && [8728, 8729].includes(Number(prev.routerApiPort))) {
        next.routerApiPort = checked ? 8729 : 8728;
      }
      if (name === 'routerId' && value) {
        const match = routers.find((r) => String(r.id || r._id) === value);
        if (match) {
          if (!prev.name) next.name = `${match.name}-wg`;
          next.routerApiTls = Boolean(match.tls);
          next.routerApiPort = Number(match.port) || (match.tls ? 8729 : 8728);
        }
      }
      if (name === 'radiusServerId' && value) {
        const match = radiusServers.find((r) => String(r._id || r.id) === value);
        if (match && !prev.name) {
          next.name = `${match.name}-wg`;
        }
      }
      return next;
    });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    const payload = {
      name: form.name.trim(),
      peerType: form.peerType,
      persistentKeepalive: Number(form.persistentKeepalive),
      usePresharedKey: form.usePresharedKey,
      applyTunnelAddress: form.applyTunnelAddress,
      notes: form.notes.trim(),
    };
    if (form.tunnelIp.trim()) payload.tunnelIp = form.tunnelIp.trim();
    if (form.extraAllowedCidrs.trim()) payload.extraAllowedCidrs = form.extraAllowedCidrs.trim();
    if (form.publicKey.trim()) payload.publicKey = form.publicKey.trim();
    if (form.peerType === 'mikrotik') {
      if (form.routerId) payload.routerId = form.routerId;
      payload.routerApiPort = Number(form.routerApiPort);
      payload.routerApiTls = form.routerApiTls;
    }
    if (form.peerType === 'radius' && form.radiusServerId) {
      payload.radiusServerId = form.radiusServerId;
    }
    onSubmit(payload);
  };

  return (
    <form className="network-form" onSubmit={handleSubmit}>
      <div className="network-form-grid">
        <Field label="Peer name">
          <input
            name="name"
            value={form.name}
            onChange={handleChange}
            required
            maxLength={80}
            placeholder="Nairobi-Core-RB5009"
          />
        </Field>
        <Field label="Peer type">
          <select name="peerType" value={form.peerType} onChange={handleChange}>
            <option value="mikrotik">MikroTik Router (RouterOS 7+)</option>
            <option value="radius">RADIUS Server (Linux / FreeRADIUS)</option>
            <option value="server">Linux Management Server</option>
          </select>
        </Field>

        {form.peerType === 'mikrotik' && (
          <Field label="Link to saved MikroTik router" hint="Optional: updates router management host to the WireGuard IP.">
            <select name="routerId" value={form.routerId} onChange={handleChange}>
              <option value="">Standalone MikroTik peer</option>
              {routers.map((router) => (
                <option key={router.id || router._id} value={router.id || router._id}>
                  {router.name} ({router.host}:{router.port})
                </option>
              ))}
            </select>
          </Field>
        )}

        {form.peerType === 'radius' && (
          <Field label="Link to saved RADIUS server" hint="Optional: updates RADIUS server host to the WireGuard IP.">
            <select name="radiusServerId" value={form.radiusServerId} onChange={handleChange}>
              <option value="">Standalone RADIUS peer</option>
              {radiusServers.map((server) => (
                <option key={server._id || server.id} value={server._id || server.id}>
                  {server.name} ({server.host})
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Tunnel IP" hint="Leave blank to auto-assign the next free IP in the hub subnet.">
          <input
            name="tunnelIp"
            value={form.tunnelIp}
            onChange={handleChange}
            placeholder="Auto-assign (e.g. 10.77.0.2)"
          />
        </Field>

        {form.peerType === 'mikrotik' && (
          <Field label="RouterOS API port" hint="8728 (plain API inside WireGuard) or 8729 (API-SSL).">
            <input
              name="routerApiPort"
              type="number"
              min={1}
              max={65535}
              value={form.routerApiPort}
              onChange={handleChange}
            />
          </Field>
        )}

        <Field label="Extra routed subnets (optional)" hint="Comma-separated LAN CIDRs behind this peer (e.g. 192.168.88.0/24).">
          <input
            name="extraAllowedCidrs"
            value={form.extraAllowedCidrs}
            onChange={handleChange}
            placeholder="Optional"
          />
        </Field>

        <Field label="Persistent keepalive (seconds)">
          <input
            name="persistentKeepalive"
            type="number"
            min={0}
            max={300}
            value={form.persistentKeepalive}
            onChange={handleChange}
          />
        </Field>

        <Field label="Existing public key (optional)" hint="Leave blank to generate an X25519 keypair automatically.">
          <input
            name="publicKey"
            value={form.publicKey}
            onChange={handleChange}
            placeholder="Auto-generate keypair"
          />
        </Field>

        <Field label="Notes">
          <input
            name="notes"
            value={form.notes}
            onChange={handleChange}
            maxLength={500}
            placeholder="Site, tower, or uplink notes"
          />
        </Field>
      </div>

      <div className="network-options">
        <label>
          <input
            name="usePresharedKey"
            type="checkbox"
            checked={form.usePresharedKey}
            onChange={handleChange}
          />
          Generate preshared key (recommended)
        </label>
        {form.peerType === 'mikrotik' && (
          <label>
            <input
              name="routerApiTls"
              type="checkbox"
              checked={form.routerApiTls}
              onChange={handleChange}
            />
            Use RouterOS API-SSL (port 8729)
          </label>
        )}
        {(form.routerId || form.radiusServerId) && (
          <label>
            <input
              name="applyTunnelAddress"
              type="checkbox"
              checked={form.applyTunnelAddress}
              onChange={handleChange}
            />
            Update linked router/server host to WireGuard tunnel IP
          </label>
        )}
      </div>

      <div className="form-actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create peer & generate config'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
