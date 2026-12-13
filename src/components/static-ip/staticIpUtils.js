export const SEED_OPTS_STORAGE_KEY = "static.seed.opts";

export function loadSeedOptions() {
  const defaults = { seedFromQueues: true, seedFromArp: false, seedLimitToDb: true };
  try {
    const raw = localStorage.getItem(SEED_OPTS_STORAGE_KEY);
    if (!raw) return defaults;
    const opts = JSON.parse(raw);
    return {
      seedFromQueues: typeof opts.q === "boolean" ? opts.q : defaults.seedFromQueues,
      seedFromArp: typeof opts.a === "boolean" ? opts.a : defaults.seedFromArp,
      seedLimitToDb: typeof opts.limit === "boolean" ? opts.limit : defaults.seedLimitToDb,
    };
  } catch {
    return defaults;
  }
}

export function saveSeedOptions({ seedFromQueues, seedFromArp, seedLimitToDb }) {
  try {
    const data = JSON.stringify({
      q: !!seedFromQueues,
      a: !!seedFromArp,
      limit: !!seedLimitToDb,
    });
    localStorage.setItem(SEED_OPTS_STORAGE_KEY, data);
  } catch {}
}

export function firstIpFromTarget(target) {
  if (!target) return null;
  const first = String(target).split(",")[0].trim();
  const ip = first.split("/")[0].trim();
  return ip || null;
}

export function buildStaticIpIndex(snapshot) {
  const lists = snapshot?.lists || {};
  const allow = new Set((lists.STATIC_ALLOW || []).map((x) => x.address));
  const block = new Set((lists.STATIC_BLOCK || []).map((x) => x.address));
  const arpMap = new Map((snapshot?.arpBindings || []).map((a) => [a.address, a]));
  const qSet = new Set(
    (snapshot?.simpleQueues || []).map((q) => firstIpFromTarget(q.target)).filter(Boolean)
  );
  return { allow, block, arpMap, qSet };
}

export function getClientBadgesAndSegment(ip, byIp) {
  const badges = [];
  if (byIp.allow.has(ip)) badges.push("allow-list");
  if (byIp.block.has(ip)) badges.push("block-list");
  if (byIp.qSet.has(ip)) badges.push("queue");
  if (byIp.arpMap.has(ip)) badges.push("arp");
  const segment = byIp.arpMap.get(ip)?.interface || "-";
  return { badges, segment };
}

export function flashMessageTone(msg) {
  if (/complete|enabled|ready/i.test(msg)) return "ok";
  if (/failed|error/i.test(msg)) return "err";
  return "";
}
