# WireGuard VPN Gateway Setup for MikroTik Routers & Linux/RADIUS Servers

SwiftBridge includes built-in WireGuard hub and peer management under **Network → WireGuard VPN** so your billing server can manage MikroTik RouterOS 7+ routers and Linux/FreeRADIUS servers behind NAT or CGNAT without exposing RouterOS API ports to the public internet.

## Architecture Overview

```
[MikroTik RouterOS 7+] ──UDP 51820 (WireGuard)──┐
   (10.77.0.2/32)                               │
                                                ▼
[Linux / RADIUS Server] ──UDP 51820────────► [Linux VPS / Billing Host (wg0: 10.77.0.1/24)]
   (10.77.0.3/32)                               │
                                                ▼
                                     [SwiftBridge Billing API]
                               (connects to 10.77.0.2:8728/8729 & 10.77.0.3)
```

> **Note on Render / PaaS hosting:** Managed container platforms such as Render do not grant `CAP_NET_ADMIN` or `/dev/net/tun`, so a Render container cannot host `wg0` directly. Run the SwiftBridge API on any Linux VPS (Ubuntu/Debian) alongside WireGuard (via systemd or `docker-compose.wireguard.yml`), or route traffic from your billing host through your WireGuard gateway VPS.

---

## Step 1: Configure the WireGuard Hub in SwiftBridge

1. Sign in as an **Owner** or **Admin** and open **Network → WireGuard VPN**.
2. Fill in the **WireGuard Hub** form:
   - **Interface name**: `wg0`
   - **Public endpoint host**: Public IP or DNS name of your WireGuard Linux VPS (e.g. `vpn.yourisp.com`)
   - **Listen port**: `51820` (UDP)
   - **Tunnel subnet CIDR**: `10.77.0.0/24`
   - **Hub tunnel IP**: `10.77.0.1`
3. Click **Save hub configuration**. SwiftBridge generates an X25519 keypair and encrypts the hub private key at rest with `DATA_ENCRYPTION_KEY`.

---

## Step 2: Set Up the Linux WireGuard Hub (Ubuntu / Debian VPS)

### Option A: Automated sync with `sync-wireguard-gateway.js` (Recommended)

1. Install WireGuard tools on your VPS:
   ```bash
   sudo apt-get update && sudo apt-get install -y wireguard wireguard-tools iproute2
   sudo ufw allow 51820/udp
   ```
2. In SwiftBridge, open **API Keys** and create a key with the **`network:wireguard`** scope.
3. Test a dry run:
   ```bash
   ISP_API_URL=https://api.yourisp.com/api \
   ISP_WIREGUARD_API_KEY=sk_live_... \
   node scripts/sync-wireguard-gateway.js --dry-run --once
   ```
4. Create a systemd unit `/etc/systemd/system/swiftbridge-wg-sync.service`:
   ```ini
   [Unit]
   Description=SwiftBridge WireGuard Gateway Sync Agent
   After=network-online.target
   Wants=network-online.target

   [Service]
   Type=simple
   WorkingDirectory=/opt/isp-billing
   Environment=ISP_API_URL=https://api.yourisp.com/api
   Environment=ISP_WIREGUARD_API_KEY=sk_live_replace_me
   Environment=WG_CONFIG_DIR=/etc/wireguard
   Environment=WG_SYNC_INTERVAL_SEC=30
   ExecStart=/usr/bin/node /opt/isp-billing/scripts/sync-wireguard-gateway.js
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=multi-user.target
   ```
   Enable and start it:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now swiftbridge-wg-sync
   sudo wg show
   ```
   The agent updates `/etc/wireguard/wg0.conf` atomically (`chmod 0600`), applies peer changes live with `wg syncconf` (without dropping active tunnels), and reports live handshake timestamps and RX/TX byte counters back to the SwiftBridge UI.

### Option B: Docker Compose (API + WireGuard sync on one VPS)

```bash
export ISP_WIREGUARD_API_KEY=sk_live_...
docker compose -f docker-compose.wireguard.yml up -d
```

### Option C: Manual `wg0.conf` download

Click **View hub wg0.conf** in **Network → WireGuard VPN**, save to `/etc/wireguard/wg0.conf` (`chmod 600`), and run:
```bash
sudo systemctl enable --now wg-quick@wg0
```

---

## Step 3: Onboard a MikroTik Router (RouterOS 7+)

1. In **Network → WireGuard VPN**, click **Add WireGuard peer**:
   - **Peer type**: `MikroTik Router`
   - **Link to saved router** (optional): Select your existing router and keep **Update linked host to tunnel IP** checked—SwiftBridge automatically points that router's management address to its assigned WireGuard IP (e.g., `10.77.0.2`) and switches it to WireGuard mode.
   - **RouterOS API mode**: Plain API (`8728`) is safe inside an encrypted WireGuard tunnel, or choose API-SSL (`8729`) for defense-in-depth.
2. Copy the generated **RouterOS 7 CLI script** and paste it into WinBox Terminal or SSH on the MikroTik router.
3. Verify the handshake on MikroTik:
   ```routeros
   /interface/wireguard/peers/print detail where interface="wg-isp-billing"
   ```
4. Return to **Network → Routers** and click **Test** on the router. SwiftBridge connects over the WireGuard tunnel IP and confirms the router identity.

---

## Step 4: Onboard a Linux or FreeRADIUS Server

1. In **Network → WireGuard VPN**, click **Add WireGuard peer**:
   - **Peer type**: `RADIUS Server` or `Linux Server`
   - Optionally link it to a saved RADIUS server record so its host updates to the tunnel IP.
2. Copy or download the generated **`wg-isp.conf`** file onto the server:
   ```bash
   sudo install -m 600 wg-isp.conf /etc/wireguard/wg-isp.conf
   sudo systemctl enable --now wg-quick@wg-isp
   sudo wg show wg-isp
   ```
3. Configure FreeRADIUS `clients.conf` to accept requests from your MikroTik routers' WireGuard tunnel IPs (for example `10.77.0.0/24`) and restrict ports `1812/udp` and `1813/udp` to the WireGuard interface.

---

## Security Checklist

- Keep RouterOS `api` / `api-ssl` firewalled so only the WireGuard hub IP (`10.77.0.1/32`) can reach port `8728`/`8729` via `wg-isp-billing`.
- Enable preshared keys (enabled by default in SwiftBridge) for post-quantum defense-in-depth on every peer.
- Scope the gateway sync API key exclusively to `network:wireguard`.
- Rotate hub or peer keys anytime from **Network → WireGuard VPN**; the sync agent applies changes automatically on the next poll cycle.
