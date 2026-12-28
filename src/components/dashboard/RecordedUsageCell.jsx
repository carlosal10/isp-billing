import React from "react";
import { rollingUsage, timestampLabel } from "../../lib/usageAnalytics";
import { exactTrafficBytes, formatTrafficBytes } from "../../lib/trafficFormat";

export function RecordedUsageCell({ usage, applicable = true }) {
  if (!applicable) return <td className="recorded-usage-cell"><span>Not applicable</span></td>;
  const value = rollingUsage(usage);
  if (!value) return <td className="recorded-usage-cell"><span title="No RADIUS accounting interval has been recorded for this account in the rolling window.">Not recorded</span></td>;
  const title = `Recorded upload: ${exactTrafficBytes(value.upload)}; recorded download: ${exactTrafficBytes(value.download)}; from ${timestampLabel(value.from)} to ${timestampLabel(value.to)}. May not cover the full 24 hours.`;
  return <td className="recorded-usage-cell num traffic-counter" title={title}>
    <strong>{formatTrafficBytes(value.total)}</strong>
    <small>↑ {formatTrafficBytes(value.upload)} · ↓ {formatTrafficBytes(value.download)}</small>
    <small>Through {timestampLabel(value.to)}</small>
  </td>;
}
