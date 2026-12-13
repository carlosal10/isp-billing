import React from "react";
import { formatToken, statusTone } from "./communicationsUtils";

export function StatusBadge({ value }) {
  const tone = statusTone(value);
  return (
    <span
      style={{
        display: "inline-flex",
        borderRadius: 999,
        padding: "5px 10px",
        fontWeight: 800,
        background: tone.background,
        color: tone.color,
        whiteSpace: "nowrap",
      }}
    >
      {formatToken(value)}
    </span>
  );
}
