# Existing wg-easy hub + Render: read-only staging relay

This path leaves the existing wg-easy tunnel and keys in place. **Do not run the billing app's WireGuard configuration sync against an existing wg-easy-managed interface.** No public RouterOS port or host route is needed.

Render staging API → host-key-pinned SSH (TCP 22) → restricted VPS account → private relay sidecar (one assigned port per router) → existing WireGuard tunnel → RouterOS TCP 8728.

The relay is opt-in (`WG_RELAY_ENABLED=true`). In this staging mode the connection manager rejects all unlisted routers and all commands except its read classification (`print`, `getall`, `count-only`). Use a dedicated read-only RouterOS user as a second independent control. Direct connection behavior is unchanged when the relay is disabled. Do not enable this on production. The following values are **examples**, not actual customer infrastructure. Substitute values observed on your own VPS, tunnel and test tenant before running anything.

## 1. Separate, private VPS relay service

1. Check the existing tunnel without changing it:
   ```sh
   docker exec wg-easy wg show
   docker inspect wg-easy --format '{{range $name, $net := .NetworkSettings.Networks}}{{println $name $net.IPAddress}}{{end}}'
   ```
2. Pick wg-easy's dedicated WireGuard Docker network IP, not the public interface or Caddy network. Check the VPS's source address for that IP using `ip -4 route get <container-IP>`. Confirm the Docker network membership with `docker network inspect <network-name>`. The source must be the host-side bridge IP. Check that the target router responds from wg-easy (`docker exec wg-easy ping -c 2 <router-tunnel-IP>`). Stop any previous temporary port-forward listener.
3. Clone the **staging branch** into a new directory (do not replace the existing wg-easy compose project):
   ```sh
   git clone --branch staging/wireguard-ssh-relay --single-branch https://github.com/carlosal10/isp-billing.git /opt/swiftbridge-relay-staging
   cd /opt/swiftbridge-relay-staging/scripts/wg-relay
   ```
4. Create a local `.env` with observed addresses. Example:
   ```dotenv
   WG_RELAY_BIND=10.40.0.20
   WG_RELAY_ALLOWED_SOURCE=10.40.0.1
   WG_RELAY_MAP_JSON='{"18728":"10.77.0.2"}'
   ```
   The sidecar joins the existing wg-easy network namespace but has no Docker socket, published ports, capabilities or root user. It accepts only the specified host bridge source and forwards only to configured private router IPs on port 8728. Port 18728 is just an example; reserve a unique private port for each router. Never bind to `0.0.0.0` or add a `ports:` block.
5. Validate and start this **separate project only**:
   ```sh
   docker compose -p swiftbridge-relay-staging -f compose.yml config --quiet
   docker compose -p swiftbridge-relay-staging -f compose.yml up -d
   docker compose -p swiftbridge-relay-staging -f compose.yml logs --tail 20
   docker compose -p swiftbridge-relay-staging -f compose.yml ps
   ```
   Verify `docker inspect` of the sidecar shows no published ports. From the VPS host, test a TCP connection to the actual container IP and private relay port. The existing wg-easy handshake and ping should still pass. If the wg-easy container is recreated later, recreate this sidecar separately to attach to its new namespace. Do not change WireGuard to make this sidecar work.

## 2. Dedicated SSH forwarding key (not root)

Generate a new Ed25519 key on a trusted administrative machine (`ssh-keygen -t ed25519 -f wg-relay-staging`, blank passphrase for this service key only). Protect the private file; do not share it in chat, logs, repository or screenshots. Store it only as the staging Render secret file in step 3. Copy **only the public** `.pub` file to the VPS. Verify the VPS host key fingerprint over the existing trusted VPS console/SSH connection:

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

As administrator on the VPS, create a dedicated `swiftbridge-relay-staging` account with a home directory and `/usr/sbin/nologin` shell, without a usable password. For its `~/.ssh/authorized_keys` (directory mode 700 and file mode 600, owned by the account), prepend restrictions to the actual public key, using the actual private relay endpoint:

```text
restrict,port-forwarding,permitopen="10.40.0.20:18728" ssh-ed25519 <public-key-data> staging-relay
```

Use a dedicated `/etc/ssh/sshd_config.d/90-swiftbridge-relay-staging.conf` file. Substitute the actual endpoint. Do not alter root or other users' SSH settings.

```text
Match User swiftbridge-relay-staging
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AllowTcpForwarding local
    AllowStreamLocalForwarding no
    PermitOpen 10.40.0.20:18728
    PermitListen none
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    PermitTTY no
    MaxSessions 0
Match all
```

Keep the current administrator SSH session open. Run `sshd -t`, inspect effective settings with `sshd -T -C user=swiftbridge-relay-staging,host=localhost,addr=127.0.0.1`, then reload SSH (`systemctl reload ssh`). Do not reload after a config validation failure. Verify a client with the staging private key and trusted VPS fingerprint can forward only to the permitted private relay endpoint; shell login and other destinations must fail. Do not weaken SSH authentication to get the test working. If multiple sites are eventually staged, add explicit `PermitOpen` endpoints and corresponding key restrictions; do not allow arbitrary targets.

## 3a. Optional lightweight Render smoke test (no database)

If the immediate goal is to prove Render can reach the router, skip the separate Atlas/full app setup. The standalone script imports the actual RouterOS connection manager and SSH relay, but no application startup, database or billing jobs. It runs exactly one authenticated identity query and closes the SSH session.

Create a temporary Render Node web service on this staging branch **only if workspace usage and plan cost permit**. Keep the existing production service unchanged. Use build `npm ci --omit=dev --ignore-scripts`, start `node scripts/test-wireguard-relay.js --serve`, health check `/health`, auto-deploy off. No `MONGO_URI`, JWT, encryption key, payment config or other production secrets are required. Add only the following environment variables and replace the example values with the verified staging settings:

```text
WG_RELAY_SSH_HOST=<VPS-public-hostname-or-IP>
WG_RELAY_SSH_USER=swiftbridge-relay-staging
WG_RELAY_SSH_KEY_FILE=/etc/secrets/wg-relay-staging
WG_RELAY_HOST_KEY_SHA256=SHA256:<verified-fingerprint>
SMOKE_ROUTER_HOST=10.77.0.2
SMOKE_RELAY_HOST=10.40.0.20
SMOKE_RELAY_PORT=18728
SMOKE_ROUTER_USERNAME=<read-only-API-user>
SMOKE_ROUTER_PASSWORD=<read-only-API-password>
SMOKE_EXPECTED_IDENTITY=<expected-router-identity>
```

The SSH port defaults to 22 (`WG_RELAY_SSH_PORT` can override it). Optionally set `WG_RELAY_CLIENT_KEY_SHA256` to the fingerprint of the intended staging public key from `ssh-keygen -lf <public-key-file> -E sha256`; this verifies the uploaded private key matches that public key before connecting. Add the dedicated staging private key to Render as secret file `wg-relay-staging`. If the multiline secret is rejected despite a valid local key, use a single-line envelope instead: in Windows PowerShell, run `Set-Clipboard -Value ('base64:' + [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.ssh\swiftbridge-relay-staging")))` and paste the clipboard into the same Render secret file. The envelope is still a private key, not encryption; keep it secret. Pin the intended client fingerprint with `WG_RELAY_CLIENT_KEY_SHA256`. **Never commit or send the real private key or password.** The public `/health` endpoint returns only `pending`, `failed` or `passed`; it does not execute any new commands or expose identity, credentials or error details. Render logs `RELAY SMOKE PASSED: expected RouterOS identity verified` after a successful check. A mismatched identity or any authentication/reachability failure yields a failed health check. Diagnostic codes distinguish an unreadable secret file, invalid or mismatched client key, host-key mismatch, SSH network/authentication/handshake failure, and denied or timed-out port forwarding; raw SSH errors and credentials are never logged. If using an authorized shell in a separate isolated runtime instead, omit `--serve` for the one-shot command.

Suspend/remove just the temporary smoke service after verifying the result to conserve allowance. The actual production app is not integrated by this test; do not switch production until full application testing and approval. The following section describes full staging only if needed.

## 3. Isolated Render service

Use a **new** staging web service linked to `staging/wireguard-ssh-relay`, not the production service or the existing blueprint. Check the plan/cost before creating it. Build `npm ci`; start `npm run start:server`; health check `/health`; disable automatic deploys. Use an empty staging Atlas database with a dedicated database user restricted to that database, unique JWT/encryption secrets, a staging-only client URL and no production payment or messaging credentials. Set `NODE_ENV=production`, `MPESA_ENV=sandbox`, `JOBS_ENABLED=false` and `SERVE_CLIENT=false`. Startup rejects relay mode if jobs are enabled and skips all worker registration when jobs are off, including the access recovery timer. A staging UI is optional; the authenticated API is sufficient. Never reuse production database/user/secrets.

From Render's Environment page, create a secret file named `wg-relay-staging` containing the new SSH private key. The runtime path is `/etc/secrets/wg-relay-staging` ([Render secret files](https://render.com/docs/configure-environment-variables)). Set:

```text
WG_RELAY_ENABLED=true
WG_RELAY_SSH_HOST=<VPS-public-hostname-or-IP>
WG_RELAY_SSH_PORT=22
WG_RELAY_SSH_USER=swiftbridge-relay-staging
WG_RELAY_SSH_KEY_FILE=/etc/secrets/wg-relay-staging
WG_RELAY_HOST_KEY_SHA256=SHA256:<verified-fingerprint-without-padding>
WG_RELAY_ROUTES_JSON=[{"tenantId":"000000000000000000000000","routerId":"000000000000000000000000","tunnelHost":"10.77.0.2","relayHost":"10.40.0.20","relayPort":18728}]
```

Use the actual private target addresses from step 1. Initially, the all-zero IDs intentionally fail closed. With the stage database only, sign up/log in to a dedicated test workspace. Save a router via `POST /api/mikrotik/servers` (or the equivalent staging UI), using the actual WireGuard tunnel IP, port 8728, TLS disabled (the SSH/WireGuard hops encrypt transport), and a dedicated RouterOS API account limited to `read,api`; never use a full admin account for this stage. The create route saves the record even when verification fails, which is expected until the allowlist contains the exact staging tenant ID and saved router ID. Obtain those IDs from the authenticated staging session and the create response or router list. Update `WG_RELAY_ROUTES_JSON` to those exact IDs, and deploy the staging service again. Keep this mapping in Render settings, not Git.

## 4. Acceptance and rollback

- Authenticated staging request `POST /api/mikrotik/servers/<saved-router-id>/test`, with the staging tenant and bearer token, returns `{"ok":true,"verified":true,"identity":"<expected router identity>"}`.
- An incorrect SSH host-key pin or unlisted router fails closed. A write via the connection manager fails before transport creation; do not send actual mutation commands to the live router even to test this. The read-only account prevents writes independently.
- Verify production remains healthy with its original deployment and database; verify wg-easy peers still handshake. Check CPU and memory before adding more sites. This branch is deliberately not a full fleet load test or a production write-enabled solution.
- Rollback: shut down/delete only the staging Render service (or redeploy it with the relay off); revoke the staging SSH key/account, remove only its Match block after validating/reloading SSH, and stop only the separate `swiftbridge-relay-staging` compose project with `docker compose -p swiftbridge-relay-staging -f compose.yml down`. Do not stop or restart wg-easy. Retire the staging router account and database after verification if no longer needed.

## Local verification

```sh
node --test server/tests/wireguardSshRelay.test.js server/tests/wireguard.test.js server/tests/routerOsClient.test.js server/tests/stagingJobsDisabled.test.js
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/wg-relay -p 'test_*.py' -v
```

The Node relay test runs the actual RouterOS client and a real local SSH server through a mocked RouterOS protocol endpoint. The Python tests confirm private allowlist validation, forwarding and source rejection. A live staged Render identity response is still required before calling the deployment verified.
