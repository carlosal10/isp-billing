import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/apiClient';
import { Modal } from '../ui/Modal';
import WireGuardHubCard from './WireGuardHubCard';
import ManagedWireGuardPanel from './ManagedWireGuardPanel';
import WireGuardPeerForm from './WireGuardPeerForm';
import WireGuardConfigModal from './WireGuardConfigModal';
import { formatBytes, peerTypeLabel, tunnelStateMeta } from './wireguardUiUtils';

export default function WireGuardPanel({ routers = [], onRoutersChanged }) {
  const [hub, setHub] = useState(null);
  const [managed, setManaged] = useState(null);
  const [peers, setPeers] = useState([]);
  const [radiusServers, setRadiusServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [addingPeer, setAddingPeer] = useState(false);
  const [configModal, setConfigModal] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const managedRes = await api.get('/network/wireguard/managed/enrollments').catch(err => {
        if (err?.response?.status === 404) return {data:{managed:false}};
        throw err;
      });
      const managedState=managedRes.data || {};
      setManaged(managedState);
      if (managedState.managed) return;
      const [hubRes, peersRes, radiusRes] = await Promise.all([
        api.get('/network/wireguard/hub'),
        api.get('/network/wireguard/peers'),
        api.get('/network/radius-servers').catch(() => ({ data: { items: [] } })),
      ]);
      setHub(hubRes.data?.hub || null);
      setPeers(Array.isArray(peersRes.data?.peers) ? peersRes.data.peers : []);
      setRadiusServers(Array.isArray(radiusRes.data?.items) ? radiusRes.data.items : []);
    } catch (err) {
      setError(err?.response?.data?.error || 'Unable to load WireGuard VPN settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function saveHub(payload) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await api.put('/network/wireguard/hub', payload);
      setHub(data.hub || null);
      setMessage(payload.rotateKeys ? 'WireGuard hub keys rotated.' : 'WireGuard hub configuration saved.');
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save WireGuard hub configuration.');
    } finally {
      setBusy(false);
    }
  }

  async function viewHubConfig() {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.get('/network/wireguard/hub/config');
      setConfigModal({
        mode: 'hub',
        interfaceName: data.interfaceName,
        hubConfig: data.hubConfig,
      });
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to load hub wg0.conf.');
    } finally {
      setBusy(false);
    }
  }

  async function createPeer(payload) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await api.post('/network/wireguard/peers', payload);
      setAddingPeer(false);
      setMessage(`WireGuard peer "${data.peer?.name}" created (${data.peer?.tunnelIp}).`);
      setConfigModal({
        mode: 'peer',
        peer: data.peer,
        defaultFormat: data.peer?.peerType === 'mikrotik' ? 'mikrotik' : 'linux',
        mikrotikScript: data.provisioning?.mikrotikScript || '',
        linuxConfig: data.provisioning?.linuxConfig || '',
      });
      await loadAll();
      await onRoutersChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to create WireGuard peer.');
    } finally {
      setBusy(false);
    }
  }

  async function viewPeerConfig(peer) {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.get(`/network/wireguard/peers/${peer.id}/config`);
      setConfigModal({
        mode: 'peer',
        peer: data.peer || peer,
        defaultFormat: peer.peerType === 'mikrotik' ? 'mikrotik' : 'linux',
        mikrotikScript: data.mikrotikScript || '',
        linuxConfig: data.linuxConfig || '',
      });
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to load peer configuration.');
    } finally {
      setBusy(false);
    }
  }

  async function togglePeer(peer) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.patch(`/network/wireguard/peers/${peer.id}`, { enabled: !peer.enabled });
      setMessage(`Peer "${peer.name}" ${peer.enabled ? 'disabled' : 'enabled'}.`);
      await loadAll();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to update peer.');
    } finally {
      setBusy(false);
    }
  }

  async function removePeer(peer) {
    if (!window.confirm(`Delete WireGuard peer "${peer.name}" (${peer.tunnelIp})?`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.delete(`/network/wireguard/peers/${peer.id}`);
      setMessage(`WireGuard peer "${peer.name}" removed.`);
      await loadAll();
      await onRoutersChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to remove peer.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="workspace-card">
        <p role="status">Loading WireGuard VPN configuration…</p>
      </section>
    );
  }

  if (error && managed===null) return <section className="workspace-card"><p role="alert">{error}</p><button className="secondary" onClick={loadAll}>Retry</button></section>;
  if (managed?.managed) return <div>{error&&<p role="alert">{error}</p>}<ManagedWireGuardPanel managed={managed} routers={routers} onRefresh={loadAll} onRoutersChanged={onRoutersChanged}/></div>;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {error && <div role="alert" className="notice error">{error}</div>}
      {message && <div role="status" className="notice">{message}</div>}

      <WireGuardHubCard
        hub={hub}
        busy={busy}
        onSaveHub={saveHub}
        onViewHubConfig={viewHubConfig}
        onRotateHubKeys={(currentForm) =>
          saveHub({
            interfaceName: currentForm.interfaceName.trim(),
            endpointHost: currentForm.endpointHost.trim(),
            listenPort: Number(currentForm.listenPort),
            subnetCidr: currentForm.subnetCidr.trim(),
            hubAddress: currentForm.hubAddress.trim(),
            mtu: Number(currentForm.mtu),
            defaultKeepaliveSeconds: Number(currentForm.defaultKeepaliveSeconds),
            dns: currentForm.dns.trim(),
            rotateKeys: true,
          })
        }
      />

      <section className="workspace-card">
        <div className="workspace-header" style={{ marginBottom: 14 }}>
          <div>
            <h2>WireGuard Peers (MikroTik Routers &amp; Servers)</h2>
            <p>
              Each peer receives a dedicated tunnel IP and ready-to-paste RouterOS 7 script or
              Linux/RADIUS <code>wg-isp.conf</code>.
            </p>
          </div>
          <div className="network-actions">
            <button type="button" className="secondary" disabled={busy} onClick={loadAll}>
              Refresh
            </button>
            <button type="button" disabled={busy || !hub} onClick={() => setAddingPeer(true)}>
              Add WireGuard peer
            </button>
          </div>
        </div>

        {!hub ? (
          <p className="empty-state">
            Save your WireGuard Hub endpoint above before adding MikroTik router or Linux server peers.
          </p>
        ) : peers.length ? (
          <div className="table-scroll" role="region" aria-label="WireGuard peers" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Peer</th>
                  <th>Tunnel IP</th>
                  <th>Linked target</th>
                  <th>Handshake &amp; transfer</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {peers.map((peer) => {
                  const state = tunnelStateMeta(peer.tunnelState);
                  return (
                    <tr key={peer.id}>
                      <td>
                        <strong>{peer.name}</strong>
                        <small>
                          {peerTypeLabel(peer.peerType)}
                          {peer.hasPresharedKey ? ' · PSK' : ''}
                        </small>
                      </td>
                      <td>
                        <strong>{peer.tunnelIp}/32</strong>
                        {peer.extraAllowedCidrs?.length ? (
                          <small>Routes: {peer.extraAllowedCidrs.join(', ')}</small>
                        ) : (
                          <small>Keepalive {peer.persistentKeepalive}s</small>
                        )}
                      </td>
                      <td>
                        {peer.routerName ? (
                          <>
                            <strong>{peer.routerName}</strong>
                            <small>Router ({peer.routerHost})</small>
                          </>
                        ) : peer.radiusServerName ? (
                          <>
                            <strong>{peer.radiusServerName}</strong>
                            <small>RADIUS ({peer.radiusServerHost})</small>
                          </>
                        ) : (
                          <small>Unlinked standalone peer</small>
                        )}
                      </td>
                      <td>
                        <strong className={state.className}>{state.label}</strong>
                        <small>
                          {peer.lastHandshakeAt
                            ? `Last: ${new Date(peer.lastHandshakeAt).toLocaleString()}`
                            : 'No handshake reported yet'}
                        </small>
                        {(peer.rxBytes > 0 || peer.txBytes > 0) && (
                          <small>
                            RX {formatBytes(peer.rxBytes)} · TX {formatBytes(peer.txBytes)}
                          </small>
                        )}
                      </td>
                      <td>
                        <div className="network-actions">
                          <button type="button" className="secondary" disabled={busy} onClick={() => viewPeerConfig(peer)}>
                            Setup script
                          </button>
                          <button type="button" className="secondary" disabled={busy} onClick={() => togglePeer(peer)}>
                            {peer.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button type="button" className="secondary" disabled={busy} onClick={() => removePeer(peer)}>
                            Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">
            No WireGuard peers yet. Click <strong>Add WireGuard peer</strong> to generate a MikroTik RouterOS 7 script or Linux/RADIUS server config.
          </p>
        )}
      </section>

      <Modal open={addingPeer} onClose={() => !busy && setAddingPeer(false)} title="Add WireGuard peer">
        <WireGuardPeerForm
          routers={routers}
          radiusServers={radiusServers}
          busy={busy}
          onSubmit={createPeer}
          onCancel={() => setAddingPeer(false)}
        />
      </Modal>

      <WireGuardConfigModal configState={configModal} onClose={() => setConfigModal(null)} />
    </div>
  );
}
