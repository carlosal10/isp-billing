// Decimal data units are consistent with ISP plans and the historical GB chart.
// Keep integer byte values intact; only the presentation is rounded.
const UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
const base = 1000n;

export function integerBytes(value) {
  if (typeof value === "string" && /^\d{1,80}$/.test(value)) return BigInt(value);
  if (typeof value === "bigint") return value >= 0n ? value : null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
}

export function formatTrafficBytes(value) {
  const bytes = integerBytes(value);
  if (bytes === null) return "—";
  let unit = 0, divisor = 1n;
  while (unit < UNITS.length - 1 && bytes >= divisor * base) {
    divisor *= base;
    unit++;
  }
  if (unit === 0) return `${bytes} B`;
  let rounded = (bytes * 100n + divisor / 2n) / divisor;
  if (rounded >= 100000n && unit < UNITS.length - 1) {
    divisor *= base;
    unit++;
    rounded = (bytes * 100n + divisor / 2n) / divisor;
  }
  const fraction = (rounded % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${(rounded / 100n).toLocaleString("en-US")}${fraction ? "." + fraction : ""} ${UNITS[unit]}`;
}

export function exactTrafficBytes(value) {
  const bytes = integerBytes(value);
  return bytes === null ? "Counter unavailable" : `${bytes.toLocaleString("en-US")} ${bytes === 1n ? "byte" : "bytes"}`;
}

export function sumKnownTrafficBytes(values) {
  let total = null;
  for (const value of values) {
    const bytes = integerBytes(value);
    if (bytes !== null) total = (total ?? 0n) + bytes;
  }
  return total;
}
