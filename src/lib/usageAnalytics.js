import { integerBytes } from "./trafficFormat";

const HOUR = 3600000;
const DAY = 24 * HOUR;
const positiveInt = v => Number.isSafeInteger(v) && v > 0;
export const usageDate = v => {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
export function usageTotals(row) {
  if (!row || !positiveInt(row.intervals)) return null;
  const upload = integerBytes(row.uploadBytes), download = integerBytes(row.downloadBytes);
  if (upload === null || download === null) return null;
  return { upload, download, total: upload + download, intervals: row.intervals };
}
export function rollingUsage(row) {
  if (row?.quality !== "radius_recorded") return null;
  const totals = usageTotals(row);
  const from = usageDate(row.observedFrom), to = usageDate(row.observedTo);
  if (!totals || from === null || to === null || to < from) return null;
  return { ...totals, from, to };
}
export function validateAnalytics(data, period) {
  const from = usageDate(data?.from), to = usageDate(data?.to);
  if (data?.ok !== true || data.timezone !== "UTC" || !["tenant","router"].includes(data.scope) ||
    from === null || to === null || to <= from ||
    !Array.isArray(data.hours) || !Array.isArray(data.days) || !Array.isArray(data.accounts) ||
    ![7,14,30].includes(period)) throw new Error("Invalid usage analytics response");
  return data;
}
// Missing hours/days are explicitly null, not zero. Only an actual recorded interval
// can contribute a measured zero. The API's UTC bucket endpoints are canonical.
export function usageBuckets(rows, {from, to, step}) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || ![HOUR,DAY].includes(step)) return [];
  const start = Math.floor(from / step) * step, end = Math.floor((to - 1) / step) * step;
  if (end - start > 32 * DAY) return [];
  const byDate = new Map();
  for (const row of rows || []) {
    const time = usageDate(row?.date), total = usageTotals(row);
    if (time === null || !total) continue;
    const bucket = Math.floor(time / step) * step;
    if (bucket < start || bucket > end) continue;
    // One grouped entry per bucket is expected. Never add a duplicate API row.
    if (!byDate.has(bucket)) byDate.set(bucket,total);
  }
  const result = [];
  for (let time = start; time <= end; time += step) result.push({time, totals:byDate.get(time) || null});
  return result;
}
export function topRecordedAccounts(rows, limit = 10) {
  const unique = new Map();
  for (const row of rows || []) {
    const totals = usageTotals(row);
    if (!totals || typeof row.username !== "string" || !row.username || typeof row.routerId !== "string" || !row.routerId) continue;
    const key = JSON.stringify([row.routerId,row.username]);
    if (!unique.has(key)) unique.set(key,{...totals, username:row.username,routerId:row.routerId,lastRecordedAt:usageDate(row.lastRecordedAt),key});
  }
  return [...unique.values()].sort((a,b)=>a.total === b.total ? a.key.localeCompare(b.key) : a.total > b.total ? -1 : 1).slice(0,limit);
}
export const hourLabel = time => new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(time);
export const dayLabel = time => new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",month:"short",day:"numeric"}).format(time);
export const timestampLabel = time => Number.isFinite(time) ? new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",dateStyle:"medium",timeStyle:"short"}).format(time) + " UTC" : "Not recorded";
export const decimalGb = bytes => bytes === null || bytes === undefined ? null : Number(bytes) / 1e9;
export const hourlyUsage = data => usageBuckets(data.hours,{from:usageDate(data.to)-DAY,to:usageDate(data.to),step:HOUR});
export const dailyUsage = (data,period) => usageBuckets(data.days,{from:Math.max(usageDate(data.from),usageDate(data.to)-period*DAY),to:usageDate(data.to),step:DAY});
