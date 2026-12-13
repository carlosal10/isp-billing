#!/usr/bin/env node
'use strict';

/**
 * SwiftBridge WireGuard Gateway Sync Agent
 *
 * Polls the billing API (using an API key with `network:wireguard` scope),
 * updates /etc/wireguard/<iface>.conf atomically with 0600 permissions,
 * reloads peers live with `wg syncconf` (zero tunnel drops), and pushes
 * live handshake + RX/TX counters back to the billing dashboard.
 *
 * Environment variables:
 *   ISP_API_URL           Base API URL, e.g. https://billing.yourisp.com/api
 *   ISP_WIREGUARD_API_KEY API key created with `network:wireguard` scope
 *   WG_CONFIG_DIR         Directory for WireGuard configs (default: /etc/wireguard)
 *   WG_SYNC_INTERVAL_SEC  Poll interval in seconds (default: 30)
 *   WG_AGENT_LABEL        Optional label reported in dashboard (default: hostname)
 *
 * Usage:
 *   node scripts/sync-wireguard-gateway.js --dry-run --once
 *   sudo ISP_API_URL=https://... ISP_WIREGUARD_API_KEY=sk_live_... node scripts/sync-wireguard-gateway.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseWgShowDump, sha256Hex } = require('../server/services/wireguardCryptoService');

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const RUN_ONCE = args.has('--once');

const API_URL = String(process.env.ISP_API_URL || '').trim().replace(/\/+$/, '');
const API_KEY = String(process.env.ISP_WIREGUARD_API_KEY || '').trim();
const CONFIG_DIR = path.resolve(process.env.WG_CONFIG_DIR || '/etc/wireguard');
const INTERVAL_SEC = Math.max(10, Number(process.env.WG_SYNC_INTERVAL_SEC) || 30);
const AGENT_LABEL = String(process.env.WG_AGENT_LABEL || os.hostname() || 'wg-gateway').trim();

if (!API_URL || !API_KEY) {
  console.error('[wg-sync] ISP_API_URL and ISP_WIREGUARD_API_KEY are required.');
  process.exit(1);
}

let lastAppliedHash = null;

function isSafeInterfaceName(name) {
  return /^[a-zA-Z0-9_-]{1,15}$/.test(String(name || ''));
}

function interfaceExists(iface) {
  try {
    execFileSync('ip', ['link', 'show', 'dev', iface], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function writeConfigAtomically(confPath, content) {
  fs.mkdirSync(path.dirname(confPath), { recursive: true, mode: 0o700 });
  const tempPath = `${confPath}.tmp.${process.pid}`;
  fs.writeFileSync(tempPath, content, { mode: 0o600, encoding: 'utf8' });
  fs.chmodSync(tempPath, 0o600);
  fs.renameSync(tempPath, confPath);
}

function applyWireGuardConfig(iface, confPath) {
  if (interfaceExists(iface)) {
    const stripped = execFileSync('wg-quick', ['strip', confPath], { encoding: 'utf8' });
    execFileSync('wg', ['syncconf', iface, '/dev/stdin'], {
      input: stripped,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    console.log(`[wg-sync] Live-synced ${iface} via wg syncconf`);
    return;
  }
  execFileSync('wg-quick', ['up', confPath], { stdio: 'inherit' });
  console.log(`[wg-sync] Brought up ${iface} via wg-quick up`);
}

function collectPeerStatus(iface) {
  try {
    const dump = execFileSync('wg', ['show', iface, 'dump'], { encoding: 'utf8' });
    return parseWgShowDump(dump);
  } catch (err) {
    console.warn(`[wg-sync] Could not read wg show ${iface} dump:`, err.message);
    return [];
  }
}

async function fetchGatewayConfig() {
  const response = await fetch(`${API_URL}/integration/v1/network/wireguard/config`, {
    method: 'GET',
    headers: {
      'X-API-KEY': API_KEY,
      'X-WireGuard-Agent': AGENT_LABEL,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(data.error || `Config fetch failed with HTTP ${response.status}`);
  }
  return data;
}

async function postGatewayStatus(peers) {
  const response = await fetch(`${API_URL}/integration/v1/network/wireguard/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': API_KEY,
      'X-WireGuard-Agent': AGENT_LABEL,
    },
    body: JSON.stringify({ peers }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Status push failed with HTTP ${response.status}`);
  }
}

async function syncOnce() {
  const payload = await fetchGatewayConfig();
  const iface = String(payload.interfaceName || 'wg0').trim();
  if (!isSafeInterfaceName(iface)) {
    throw new Error(`Unsafe WireGuard interface name received: ${iface}`);
  }
  const confPath = path.join(CONFIG_DIR, `${iface}.conf`);
  const content = String(payload.hubConfig || '');
  const hash = payload.configSha256 || sha256Hex(content);

  let diskHash = null;
  if (fs.existsSync(confPath)) {
    try {
      diskHash = sha256Hex(fs.readFileSync(confPath, 'utf8'));
    } catch {}
  }

  if (hash !== lastAppliedHash || hash !== diskHash) {
    if (DRY_RUN) {
      console.log(`[wg-sync] DRY RUN: would write ${confPath} (sha256=${hash.slice(0, 12)}, peers=${payload.enabledPeerCount})`);
    } else {
      writeConfigAtomically(confPath, content);
      applyWireGuardConfig(iface, confPath);
      lastAppliedHash = hash;
    }
  } else {
    console.log(`[wg-sync] ${iface} up to date (${payload.enabledPeerCount} enabled peers)`);
  }

  if (!DRY_RUN) {
    const peers = collectPeerStatus(iface);
    await postGatewayStatus(peers);
  }
}

async function main() {
  try {
    await syncOnce();
  } catch (err) {
    console.error('[wg-sync] Sync failed:', err.message);
    if (RUN_ONCE) process.exit(1);
  }

  if (RUN_ONCE) return;

  console.log(`[wg-sync] Watching WireGuard config every ${INTERVAL_SEC}s as "${AGENT_LABEL}"`);
  setInterval(async () => {
    try {
      await syncOnce();
    } catch (err) {
      console.error('[wg-sync] Sync error:', err.message);
    }
  }, INTERVAL_SEC * 1000);
}

main();
