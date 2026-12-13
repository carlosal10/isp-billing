import React, { useState } from 'react';
import { Modal } from '../ui/Modal';
import { downloadTextFile } from './wireguardUiUtils';

export default function WireGuardConfigModal({ configState, onClose }) {
  const [format, setFormat] = useState('mikrotik');
  const [copied, setCopied] = useState(false);

  if (!configState) return null;

  const isHub = configState.mode === 'hub';
  const activeFormat = isHub
    ? 'hub'
    : configState.defaultFormat === 'linux' && format === 'mikrotik' && !configState.userSelectedFormat
      ? 'linux'
      : format;

  const content = isHub
    ? configState.hubConfig
    : activeFormat === 'mikrotik'
      ? configState.mikrotikScript
      : configState.linuxConfig;

  const filename = isHub
    ? `${configState.interfaceName || 'wg0'}.conf`
    : activeFormat === 'mikrotik'
      ? `${(configState.peer?.name || 'router').replace(/[^a-zA-Z0-9_-]/g, '_')}-wireguard.rsc`
      : `${(configState.peer?.name || 'server').replace(/[^a-zA-Z0-9_-]/g, '_')}-wg.conf`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(content || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Modal
      open={!!configState}
      onClose={onClose}
      title={isHub ? `WireGuard Hub Config (${configState.interfaceName || 'wg0'}.conf)` : `WireGuard Setup · ${configState.peer?.name || 'Peer'}`}
    >
      {!isHub && (
        <div className="network-tabs" role="group" aria-label="Configuration format">
          <button
            type="button"
            className="secondary"
            aria-pressed={activeFormat === 'mikrotik'}
            onClick={() => {
              configState.userSelectedFormat = true;
              setFormat('mikrotik');
              setCopied(false);
            }}
          >
            MikroTik RouterOS 7 script
          </button>
          <button
            type="button"
            className="secondary"
            aria-pressed={activeFormat === 'linux'}
            onClick={() => {
              configState.userSelectedFormat = true;
              setFormat('linux');
              setCopied(false);
            }}
          >
            Linux / RADIUS wg0.conf
          </button>
        </div>
      )}

      <p className="network-note" style={{ marginBottom: 12 }}>
        {isHub
          ? 'Save on your Linux WireGuard VPS with chmod 600, or use scripts/sync-wireguard-gateway.js with a network:wireguard API key for live zero-downtime syncing.'
          : activeFormat === 'mikrotik'
            ? 'Paste this script into MikroTik WinBox Terminal or SSH (RouterOS 7+). It creates the WireGuard interface, adds the hub peer, and restricts RouterOS API access to the WireGuard hub IP.'
            : 'Save as /etc/wireguard/wg-isp.conf (chmod 600) on your Linux or FreeRADIUS server and start with sudo systemctl enable --now wg-quick@wg-isp.'}
      </p>

      <pre className="wireguard-code">{content}</pre>

      <div className="form-actions" style={{ marginTop: 14 }}>
        <button type="button" onClick={handleCopy}>
          {copied ? 'Copied!' : 'Copy config'}
        </button>
        <button type="button" className="secondary" onClick={() => downloadTextFile(filename, content)}>
          Download {filename}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
