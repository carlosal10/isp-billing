export function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = bytes / 1024;
  let idx = 0;
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024;
    idx += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function peerTypeLabel(peerType) {
  if (peerType === 'mikrotik') return 'MikroTik Router';
  if (peerType === 'radius') return 'RADIUS Server';
  return 'Linux Server';
}

export function tunnelStateMeta(state) {
  if (state === 'connected') return { label: 'Connected', className: 'network-health-ok' };
  if (state === 'stale') return { label: 'Stale handshake', className: 'network-health-bad' };
  if (state === 'disabled') return { label: 'Disabled', className: 'network-health-bad' };
  return { label: 'Awaiting handshake', className: '' };
}

export function downloadTextFile(filename, content) {
  const blob = new Blob([String(content || '')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
