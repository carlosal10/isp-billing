# Managed multi-tenant WireGuard relay (experimental, read-only)

## Purpose and safety boundary

The existing static staging deployment is deliberately unchanged. This optional
mode removes its per-router Render deployment/SSH port configuration. One private
SSH forwarding destination serves many independent tenant/router pairs; a
platform-approved binding is looked up from MongoDB for every operation.

This branch includes database-backed authorization, globally allocated tenant
enrollment reservations, a platform approval UI, and an opt-in dedicated
gateway peer lifecycle agent. It is not yet production-approved: real peer
isolation and two-tenant validation are still required. It does not modify
firewall rules, migrate existing peers, import subscribers, or enable RouterOS writes. Never run the existing per-tenant
`sync-wireguard-gateway.js` against the live wg-easy interface: it can replace
other tenants' peers. No changes to any existing gateway are required to run the
tests.

## Architecture

1. Each tenant stores normal router settings scoped to its workspace. An
   independently verified, platform-owned WireGuard gateway provisions a unique
   tunnel address and peer public key. A tenant may not authorize its own route
   by supplying a host, a peer ID, or a hub setting.
2. A platform **super administrator** approves the saved
   `(tenantId, routerId, tunnelHost, peerPublicKey)` binding once. MongoDB unique
   indexes reserve each tunnel address and public key globally, even after
   revocation. Changes to the saved router host do not change its approved
   binding.
3. On every RouterOS operation, SwiftBridge validates the exact binding and
   issues a signed, single-use, 20-second grant to the fixed SSH tunnel
   destination when it opens a channel. Revoked, mismatched, missing or
   cross-tenant bindings fail closed. There is no direct connection fallback
   while managed mode is enabled. The same check is repeated before queued
   work is transmitted. The router account must also independently be read-only.
4. The VPS sidecar accepts grants from the VPS bridge source only. It verifies
   the HMAC and nonce, the managed subnet, and the actual peer key for the
   exact tunnel /32 observed on the isolated gateway. It connects only to
   that address on TCP 8728, then acknowledges the grant and relays the
   RouterOS protocol. Grants are not returned to browsers.
5. A root-owned, read-only local observer obtains `wg show <interface> allowed-ips`
   and atomically writes only the public key/IP map. The sidecar mounts this
   directory read-only; it rejects absent, ambiguous or stale (>15s) peer
   observations. Connections have a 60-second maximum lifetime. Observer
   failure immediately publishes an empty map when possible. It does not read
   WireGuard private keys or change the interface.

The platform-wide grant secret and SSH key are infrastructure secrets; never
share them with ISPs. The gateway is a privileged trust boundary: a compromised
platform signing key or super-admin is not a tenant. A single gateway is assumed
for this phase. For multiple gateway regions, reserve addresses and public keys
per gateway and include gateway identity in grants and authorization records.

## Before a separate staging deployment

- Do not deploy this branch to the current working Render service without a
  planned cutover. Use an isolated nonproduction gateway/DB and two synthetic
  ISP workspaces. Keep scheduled jobs off.
- A platform-managed hub must have a globally unique address per router, no
  tenant-selected overlapping management/LAN routes, and a verified default-deny
  peer-to-peer forwarding policy. Test that tenants cannot reach each other's
  WireGuard addresses or gateway management services even when a tenant sets
  arbitrary AllowedIPs locally. Gateway isolation is not provided by the relay
  itself. Keep tenant service credentials and SSH/cloud credentials separate.
- Secure the platform admin login, rotate the weak production JWT secret
  (coordinated maintenance: existing sessions will be invalidated), and retain
  the existing data-encryption key. Managed startup refuses a JWT secret shorter
  than 32 bytes, missing host/client SSH fingerprints, invalid tunnel settings,
  missing grant secret, missing encryption keyring or a jobs-enabled configuration.
- Use a dedicated SSH account allowed to forward only to the fixed private
  managed-relay endpoint, with no shell, password auth, agent/remote forwarding,
  or unrestricted forwarding. Do NOT repurpose the working static staging SSH
  account. Use the trusted VPS host fingerprint, a unique key and a unique
  random 32-byte grant secret stored as canonical Base64 in protected files.
- Provision the test WireGuard peers independently using a trusted gateway
  workflow. Verify ownership of both public keys and exact unique /32 addresses
  before approving either. Never recycle a reserved IP or key while old
  connections/grants could survive.

## Configuration (examples, not live settings)

Render environment (existing staging static mode still works without any new
variables):

```text
WG_RELAY_ENABLED=true
WG_RELAY_MODE=managed
JOBS_ENABLED=false
WG_RELAY_SSH_HOST=<verified-VPS-host>
WG_RELAY_SSH_USER=<dedicated-forward-only-account>
WG_RELAY_SSH_KEY_FILE=/etc/secrets/managed-relay-ssh
WG_RELAY_HOST_KEY_SHA256=SHA256:<verified-VPS-fingerprint>
WG_RELAY_CLIENT_KEY_SHA256=SHA256:<verified-client-fingerprint>
WG_MANAGED_RELAY_HOST=<private-gateway-bridge-IP>
WG_MANAGED_RELAY_PORT=18730
WG_MANAGED_TUNNEL_CIDR=<isolated-private-management-CIDR>
WG_MANAGED_TUNNEL_HUB_IP=<hub-IP-in-that-CIDR>
WG_MANAGED_RELAY_SECRET_FILE=/etc/secrets/managed-relay-grant
```

The router API port remains 8728 for this read-only mode. The two outer
SSH/WireGuard transports are encrypted. No per-router environment JSON is
required in managed mode. Static mode continues using `WG_RELAY_ROUTES_JSON`.

On the test gateway, create a protected root-owned directory containing the
snapshot and a separate grant secret file readable by the sidecar UID (65532)
but not world-readable. Mount the directory and secret read-only via
`scripts/wg-relay/compose.managed.yml`, under a project name distinct from the
existing static relay. Set `WG_MANAGED_WG_CONTAINER` to the **isolated** gateway
container name, allowed bridge source IP, private bind IP, CIDR, hub IP, port,
secret path and snapshot directory. Do not publish any port.

The observer is a separate host-side process; manage it via a dedicated systemd
unit or equivalent, using the correct isolated interface/container and
`--watch`, which refreshes every five seconds:

```sh
python3 scripts/wg-relay/snapshot_peers.py \
  --container <isolated-test-gateway> --interface wg0 \
  --output <operator-owned-snapshot-directory>/peers.json --watch
```

The observer invokes only `wg show ... allowed-ips`; no `wg set`, syncconf,
docker restart, configuration rewrite or peer mutation. Validate the Compose
configuration before starting any new service. Never modify firewall rules or
restart the known-working gateway for this experiment.

## Approve, test, revoke

1. Save a read-only router in each tenant workspace using its individually
   provisioned management address, `connectionMode=wireguard`, port 8728 and
   TLS false. Missing approval is expected to produce a configuration failure.
2. Use the existing platform admin auth realm (not the tenant login) and a
   current super-admin bearer token to call:

   ```http
   POST /platform-api/managed-wireguard/routes
   Content-Type: application/json

   {"tenantId":"<tenant-object-id>","routerId":"<saved-router-object-id>","peerPublicKey":"<independently-confirmed-WireGuard-public-key>"}
   ```

   The server derives the tunnel address from the saved router, never from the
   request body. It records the approving actor and rejects duplicate keys,
   addresses or bindings. New approved routers need no Render redeploy, secret
   changes, SSH PermitOpen changes or sidecar restart.

3. Test the exact saved router through the tenant's authenticated
   `POST /api/mikrotik/servers/<router-id>/test`. Verify the identity and
   dashboard read data for both tenants. Verify a tenant cannot list or invoke
   the other tenant's router, that an altered address/key, revoked binding,
   wrong SSH pin, expired/replayed grant and write operation are all rejected.
   Never exercise a real modifying command on a customer's router.
4. List operator-approved entries for a specific tenant with
   `GET /platform-api/managed-wireguard/routes?tenantId=<object-id>`.
   Revoke using `POST /platform-api/managed-wireguard/routes/<binding-id>/revoke`.
   Revocation records the actor/time, keeps its address/key reserved, and
   closes the local manager cache. Already-open gateway streams expire within
   60 seconds; remove the actual peer using the separately authorized gateway
   lifecycle for immediate network revocation.
5. Test fallback by returning staging to its static mode with its original
   JSON and credentials. Stop only the managed test relay and observer. Do not
   stop or restart the existing working wg-easy or static relay.

## Optional tenant enrollment and incremental provisioning

Enable this only after preparing an isolated platform-owned gateway with
peer-to-peer forwarding denied; the working wg-easy is **not** the deployment
target. Set the following additional Render environment variables once:

```text
WG_MANAGED_ENROLLMENT_ENABLED=true
WG_MANAGED_PUBLIC_HOST=<public-test-gateway-host>
WG_MANAGED_HUB_PUBLIC_KEY=<actual-dedicated-hub-public-key>
WG_MANAGED_UDP_PORT=<dedicated-hub-UDP-port>
WG_MANAGED_GATEWAY_TOKEN_FILE=/etc/secrets/managed-gateway-token
WG_MANAGED_RESERVED_IPS=<optional-comma-separated-existing-reservations>
```

Generate a second, independent random 32-byte canonical Base64 credential for
the gateway inventory API (not the SSH key or grant secret). Save it on Render
and on the operator-owned gateway host as protected files. The endpoint
`/gateway-api/managed-wireguard/peers` accepts only that credential over HTTPS;
it returns approved enrollment public keys and tunnel addresses, not tenant
credentials, private keys or existing externally provisioned peers.

Tenant owner/admins can open Network → WireGuard and reserve a unique tunnel
address using the public key generated locally on their MikroTik. The database
allocates the next unused address and a unique workspace slot (50 enrollment
reservations per workspace, including revoked records until a separately
reviewed recycle process is built). Public keys and tunnel addresses are
reserved globally; concurrent conflicts retry without handing out the same
address. The new entry remains pending and cannot use the relay.

Set the saved router management address to its allocated address using the
explicit UI action. Configure the router's own dedicated WireGuard interface
locally. The platform super-admin can review and approve pending enrollments in
Platform → Managed routers; the backend checks that the exact tenant-owned
router has the allocated address, WireGuard mode and port 8728 before enabling
the binding. Approval retains an audit actor; self-revocation by the owning
workspace and operator revocation retain the IP/key reservation and remove the
desired peer from the gateway inventory.

On a **dedicated** gateway interface whose name starts with `sbwg-`, and with
the expected hub public key pinned, run the incremental lifecycle agent. Start
in dry-run mode (it does not change even a dedicated interface), inspect its
plan, then enable its explicit apply/watch flags only in an isolated test.
Examples use placeholders, not active deployment values:

```sh
python3 scripts/wg-relay/enrollment_agent.py \
 --api https://<test-api-host> --token-file <protected-gateway-token-file> \
 --interface sbwg-test --hub-key <verified-hub-public-key> \
 --subnet <isolated-private-cidr> --hub-address <hub-tunnel-ip> \
 --state <operator-private-directory>/owned-peers.json
```

The agent uses a one-way read-only HTTPS inventory credential and validates
the gateway identity, subnet and all desired/actual peers. Its optional
`--apply --watch` mode adds only missing approved /32 peers and removes only
keys previously recorded as agent-owned; unexpected routes, conflicting
addresses, unowned existing keys, changed interface public key and unknown
ownership state fail closed. It never calls `wg syncconf`, modifies unrelated
peers or automatically adopts an existing peer with the same key. A crash
between adding a peer and recording ownership requires operator review; never
silently adopt it. Existing externally provisioned router bindings are never
mutated by the lifecycle agent. Keep the peer observation watcher running on
the same verified dedicated interface; its snapshot is required for actual
RouterOS grants.

A platform admin still approves enrollments during staged rollout; no per-router
environment changes, SSH permit changes, redeploy or manual gateway commands
are needed after the dedicated infrastructure is initialized. End-to-end
multi-tenant network isolation, actual peer creation/removal, and entitlement
policy must pass before allowing external ISPs to self-approve.

## Next release gates

- Verify the implemented tenant enrollment/approval workflow with two real test
  routers and a dedicated gateway. Automated approval is intentionally deferred
  until platform entitlement, ownership verification and isolation are proven.
  Requested keys do not confer access before approval; tenant-entered addresses
  are never used for allocation. Add agent health/error reporting to operations
  monitoring and real cross-tenant traffic acceptance evidence.
- Production write modes and background jobs need a separate authorization
  design plus per-tenant action audit, explicit least-privilege RouterOS
  policies, test subscriber data, rollback and real-device verification.
- Test two genuine isolated gateways/routers, DB index enforcement under
  concurrency, denial/revocation, gateway cross-tenant traffic isolation,
  restart behavior and resource use before launching to outside ISPs.

## Verification

```sh
node --test server/tests/managedWireGuardRelay.test.js server/tests/wireguardSshRelay.test.js server/tests/wireguardRelaySmoke.test.js server/tests/wireguard.test.js server/tests/stagingJobsDisabled.test.js
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/wg-relay -p 'test_*.py' -v
node server/scripts/audit-api-contract.js
node server/scripts/audit-route-security.js
node scripts/check-secrets.js
```

The tests exercise mocked database approvals and exactly scoped router settings,
real local SSH with the actual RouterOS client and Python managed sidecar, and
a simulated RouterOS API server. They are not a substitute for production peer
isolation or a live Atlas/VPS two-tenant trial.

### Dedicated gateway firewall policy (offline rendering)

The optional `scripts/wg-relay/render_isolation_policy.py` renders a scoped
nftables policy to stdout. It cannot apply rules or touch a network namespace.
It rejects non-dedicated interface names and non-private/canonical CIDRs.

```sh
python3 scripts/wg-relay/render_isolation_policy.py \
  --interface sbwg-lab --subnet 10.77.0.0/24 > managed-isolation.nft
```

This is an illustrative lab address, not the current gateway's subnet.
An authorized operator must inspect and syntax-check the generated file in
the isolated lab namespace and confirm existing firewall compatibility.
The rules deny peer↔peer/peer↔other network forwarding, deny new connections
from peers to gateway services, and limit namespace-originated tunnel TCP to
RouterOS port 8728. They intentionally provide no general internet egress,
LAN access, or ICMP exception. WireGuard's external UDP listener is separate.
The policy is **not applied** and is not a substitute for the real two-device
acceptance test: prove each authorized router answers its own identity query,
cannot reach another peer, cannot connect to gateway/other network services,
and is no longer reachable after revocation. Do not apply it to wg-easy or
the existing production VPS namespace.

## Controlled coexistence (hybrid mode, candidate only)

The platform must not switch the existing working service from static to
managed routing in one step. Use opt-in `WG_RELAY_MODE=hybrid` only after
the dedicated gateway's peer isolation, two-tenant reads, and rollback
have been tested. Do not deploy this mode merely because CI passed.

Hybrid mode keeps the exact legacy tenant/router routes in
`WG_RELAY_ROUTES_JSON` and their existing `WG_RELAY_*` SSH identity.
All other routes require a centrally approved managed database binding;
there is no direct fallback and a mismatched legacy address/port does
not fall through to managed mode. Existing scoped linked-PPPoE control
can continue on the legacy routes with `JOBS_ENABLED=false`. Managed
routes remain **read-only**, including router operations submitted with
a legacy PPPoE capability. Platform approval and enrollment reject a
legacy router until a separately controlled migration.

For hybrid mode, set separate managed SSH credentials once:
```text
WG_RELAY_MODE=hybrid
WG_MANAGED_SSH_HOST=<dedicated-managed-SSH-endpoint>
WG_MANAGED_SSH_PORT=22
WG_MANAGED_SSH_USER=<dedicated-forward-only-managed-account>
WG_MANAGED_SSH_KEY_FILE=/etc/secrets/managed-relay-ssh
WG_MANAGED_HOST_KEY_SHA256=SHA256:<verified-host-fingerprint>
WG_MANAGED_CLIENT_KEY_SHA256=SHA256:<unique-managed-client-fingerprint>
```

Retain the existing legacy SSH variables unchanged. Startup rejects
shared SSH usernames, key files/client fingerprints, an overlapping
managed tunnel subnet with existing static tunnel or relay IPs, or a
shared forwarding target. The VPS may be the same physical VPS, but
the managed gateway uses its own interface, subnet, UDP listener,
SSH principal, grant secret and inventory credential. Choose a subnet
disjoint from every existing LAN and WireGuard subnet (not merely the
currently registered router IPs). Set up the default-deny peer forwarding
policy on the dedicated interface only. No gateway port, firewall, or
peer change is performed by switching the application routing mode.

Pilot acceptance:
- Confirm all legacy routes retain their exact old connection, read
  behavior and permitted operations. Keep existing approved customer
  service states untouched.
- Use two independent test workspaces and fresh test peer identities.
  Verify each management route and prove cross-tenant and peer-forwarding
  attempts fail closed. Verify wrong/revoked bindings cannot reach any
  router, managed mutations are denied, and separate SSH credentials
  cannot forward to the other's destination.
- Roll back by restoring `WG_RELAY_MODE=static` and leaving all legacy
  route and SSH settings untouched. Stop only the new dedicated test
  gateway services if needed; never restart wg-easy as part of rollback.
- Promote managed writes, customer migration, and full scheduler control
  as separate releases only after the live isolation pilot passes.

### Self-cleaning real-host isolation preflight

Before creating the permanent managed gateway, run the optional smoke test
on the actual VPS only when the operator approves it:

```sh
bash -n scripts/wg-relay/isolation_lab.sh
sudo bash scripts/wg-relay/isolation_lab.sh
```

It creates three temporary Linux network namespaces, two veth underlay links,
a hub and two actual WireGuard peer interfaces. The operator-approved
`render_isolation_policy.py` output is syntax-checked and applied only within
the temporary hub namespace. No existing Docker or WireGuard configuration,
host firewall, host IP, public port, Render settings or tenant record is
modified. It verifies real handshakes, independent simulated RouterOS TCP
identities, cross-peer denial, hub management denial, and blocked expanded
AllowedIPs through the hub; drop counters must increase. It cleans up the
temporary namespaces, veth endpoints, listener processes, and private key
files on success or error. A failed test or incomplete cleanup is a blocker,
not permission to start a production gateway. Passing this verifies the VPS
kernel/network isolation behavior, **not yet** the actual production
managed sidecar or platform-approved database bindings.


### Event-driven permanent enrollment (after successful two-tenant acceptance)

Keep the existing legacy route, SSH credentials, hub key, firewall, observer,
and accounting services. The dedicated managed gateway must have no enrolled
peers for this initial upgrade. Do not approve new enrollments during the
upgrade. Run the guarded installer on the VPS from a pinned reviewed commit:

    bash -n scripts/wg-relay/install-managed-enrollment-on-demand.sh
    sudo bash scripts/wg-relay/install-managed-enrollment-on-demand.sh

It backs up the existing relay source, enrollment agent and inactive bounded
service, checks the authoritative inventory is empty, upgrades only the
managed relay sidecar, and tests forged, valid and replayed wake requests.
The relay can write only a coalescing marker into a dedicated local directory;
it receives no Docker socket or privileged commands. The agent uses the same
read-only gateway token, validates the full approved inventory independently,
and modifies only the agent-owned peers on the dedicated interface. Ownership
is persisted before adding a peer so a crash cannot strand it as unowned.

After the VPS installer and full release CI pass, deploy the application with
the non-secret flag `WG_MANAGED_WAKE_ENABLED=true` (both existing managed relay
and enrollment flags must remain enabled). The API sends a short-lived,
domain-separated HMAC wake on the **already authorized** private SSH
forwarding channel after approval/revocation or relevant router changes.
It sends no router identity, IP, peer public key, shell command or secret.
The actual inventory still comes only from the existing authenticated
gateway API. An acknowledgement means a durable wake marker, not a successful
peer change or router connection. Platform Console → Managed routers exposes
a super-admin-only retry; tenants cannot trigger an arbitrary peer change.

The enabled service runs on boot and checks the local marker every two seconds.
It makes no idle network requests except a recovery check every 12 hours
(configured minimum six hours) and at most two bounded retries after failure.
A cold Render startup also signals once, rather than continuously polling.
With no activity, two recovery windows a day are approximately 15–17 hours
per 30 days on a 15-minute idle service, not a guarantee of cost or uptime.
The shared free plan is still inappropriate for reliable production billing.

Validate: `systemctl is-enabled swiftbridge-managed-enrollment.service`,
`systemctl is-active swiftbridge-managed-enrollment.service`, and
`journalctl -u swiftbridge-managed-enrollment.service --since '5 min ago'`.
Verify the empty hub remains empty, the legacy router responds, and the
platform retry returns queued without creating any new tenant. A revoked
binding denies new app traffic immediately; physical peer removal can be
delayed by delivery failure, so retry and verify removal when urgent.

Rollback **before any live peer is enrolled**: disable the Render wake flag
and redeploy the previous revision if needed; stop and disable only
`swiftbridge-managed-enrollment.service`, restore the installer-printed
rollback snapshot into the original paths, reload systemd, and recreate only
the managed relay with its original compose file (omit the wake override).
Never stop wg-easy or delete live peers. If any live managed peer exists,
do not revert to the bounded pilot; plan a controlled migration/rollback.
