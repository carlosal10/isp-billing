import React from "react";
import { formatTrafficBytes, exactTrafficBytes } from "../../lib/trafficFormat";
const bytes = v => typeof v === 'string' && /^\d{1,30}$/.test(v) ? BigInt(v) : null;
export function RollingUsageCell({usage}) {
  const up = bytes(usage?.uploadBytes), down = bytes(usage?.downloadBytes);
  if (up === null || down === null || usage?.quality !== 'observed_minimum') return <td>Not measured</td>;
  const total = up + down;
  const title = `Measured upload: ${exactTrafficBytes(up)}; download: ${exactTrafficBytes(down)}. Observation: ${new Date(usage.observedFrom).toLocaleString()} to ${new Date(usage.observedTo).toLocaleString()}. May miss disconnected sessions or gaps.`;
  return <td className="num traffic-counter" title={title}><strong>≥ {formatTrafficBytes(total)}</strong><br/><small>↑ {formatTrafficBytes(up)} · ↓ {formatTrafficBytes(down)}</small><br/><small>Measured to {new Date(usage.observedTo).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small></td>;
}
