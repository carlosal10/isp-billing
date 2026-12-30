# Managed RADIUS private-network foundation (candidate only)

**Status:** render-only candidate, default-deny RADIUS, not installed. The
actual code architecture was verified at deployed base
`bed06a94c2e168572c96e6e2a12f11b32d5c630b`. Nothing in the live VPS,
Docker, router, subscriber, or legacy WireGuard environment was accessed
or modified. Existing installers and services are unchanged.

## Why a separate network gate is required

The permanent managed WireGuard installer creates `sbwg-managed` at
`10.77.0.1/24` (outer UDP 51920) with an API-only nftables table. The
current controlled accounting/auth/agent compose files explicitly share
the separate `wg-easy` namespace carrying legacy `10.8.0.0/24`. Router
API enrollment must not automatically authorize RADIUS enrollment.
Managed access requires both approved RADIUS binding and exact independently
observed WireGuard peer ownership.

The candidate renders a full replacement of the **dedicated** isolation
table with individual UDP exceptions; no second conflicting table, no
public listener, no changes to the existing installer or legacy paths.
The disabled policy retains the exact API-only TCP 8728 flow.

| Direction (dedicated managed namespace only) | Required match |
|---|---|
| NAS to hub authentication/accounting | Approved exact peer IPv4 to `10.77.0.1`; UDP destination 1812/1813, original conntrack direction |
| Hub to NAS authentication/accounting reply | Exact hub and NAS destinations, source UDP 1812/1813, established reply direction |
| Hub to NAS disconnect | Exact hub source and approved NAS destination, that NAS's explicitly selected UDP 1700 **or** 3799, original conntrack direction |
| NAS to hub disconnect reply | Exact NAS source and hub destination, selected source port, established reply direction |
| All other managed-tunnel traffic | Drop, including IPv6 and forwarding |
| Non-overlay RADIUS/disconnect traffic | Drop service ports in both directions, retain separate encrypted WireGuard outer UDP 51920 including unusual NAT port mappings |

All actual managed peers must have one canonical `10.77.0.x/32`
AllowedIPs entry. Broad/overlapping prefixes, additional addresses, IPv6,
hub and broadcast addresses are rejected; this includes API-only peers.
WireGuard cryptokey routing refuses impersonating another peer's source;
the firewall independently accepts only the approved NAS address/port.

The firewall does **not** authenticate RADIUS payloads. FreeRADIUS must
independently verify the exact NAS source and unique shared secret. The
current disconnect reconciler uses an exact accounting session ID and
username, binds the local hub source, connects to the exact NAS/port and
verifies the RFC 5176 ACK/NAK. An authenticated ACK is not proof of actual
session absence: confirm accounting Stop or read-only router observation.

## Offline checks

```sh
python3 scripts/wg-relay/render_managed_radius_isolation.py
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/wg-relay -p 'test_managed_radius_network_policy.py' -v
bash -n scripts/wg-relay/managed_radius_network_lab.sh
```

Rendering prints policy text without invoking nft, creating sockets or
modifying interfaces. Omit inventory for default-deny. A reviewed,
nonsecret inventory is NOT proof of approval, so the candidate has no
production apply/reconciliation entrypoint. A future trusted exporter
must combine separately authorized binding data and fresh actual peer
observation.

Inventory format, disabled example:

```json
{"version":1,"enabled":false,"peers":[],"bindings":[]}
```

Each observed peer contains exactly `publicKey`, `allowedIps` (one
canonical IPv4 /32). Each enabled binding contains exactly `bindingId`,
`tenantId`, `routerId`, `sourceIp`, `peerPublicKey`, `disconnectPort`,
`enabled: true`, `revoked: false`, `retiring: false`. The renderer
rejects mismatched keys and addresses, duplicate identities, revoked or
retiring records, wrong ports and extra credential fields. Maximum 250
actual peers/bindings. No password, private key, secret, gateway token or
policy signing key is accepted. An inventory can intentionally deny all
RADIUS while preserving API traffic.

## Disposable real network lab (pending)

Requires privileged disposable Linux lab, iproute2, nftables, WireGuard
and the corresponding kernel support. The script is not an installer.
It generates synthetic keys, creates four isolated namespaces and three
veth underlays directly inside those namespaces, without host links, IPs/default routes, and never touches an
existing interface/table/Docker network or any application database.
Use a disposable lab machine, not the existing production VPS namespace.

```sh
bash scripts/wg-relay/managed_radius_network_lab.sh --execute-disposable-lab
```

Expected evidence:

1. Disabled policy blocks even a would-be approved NAS. Check and atomically
   replace only the temporary lab table.
2. Two real WireGuard peers receive UDP echoes on 1812/1813. API-only
   third peer and direct underlay source cannot reach the hub fixture.
   Wildcard echo exists only inside this synthetic lab to check accidental
   listener leakage; it is not a real production RADIUS listener.
3. Two synthetic NAS fixtures on different approved ports authenticate
   exact RFC 5176 Disconnect requests and return verified ACKs. Wrong
   ports, unapproved NAS, forged secrets, cross-tenant forwarding, and
   public-path egress fail. Fixture receive logs detect delivery even if
   a blocked reply could otherwise mask leakage.
4. Peer attempts to use another peer's address; WireGuard refuses it.
   Read-only handshake/drop counters verify actual packets traversed
   the tested path.
5. Trap cleanup removes only recorded fixture processes, temporary keys,
   namespaces and links; cleanup failure is surfaced.

The fixture CLI checks the exact named namespace inode and expected
isolated interfaces before socket creation; it refuses to run outside them. No fixture secrets or packets are for real routers.
The present cloud host has no root/nft/wg; the namespace script must fail
before creating any objects. Python tests and shell syntax checks do not
prove actual kernel policy. Physical/multi-NAS acceptance remains pending.

The dedicated CI job is restricted to a push of the exact feature candidate
`feature/swiftbridge-release-candidate-managed-radius-network-20261230`
on the standard GitHub-hosted Ubuntu 24.04 disposable VM. It checks out
the event SHA with credentials not retained, read-only content access,
no production environment, and an eight-minute timeout. It installs only
the required public distribution packages, then runs the lab under a
scrubbed root environment. No external endpoint, app database, real
router, Docker service, Render hook, or deployment variable is used by
the lab. No self-hosted or pull-request-target trigger is permitted.
Missing kernel capabilities or any test/cleanup failure fail the job;
they are never converted into a skipped or successful test. A successful
CI result proves only this synthetic packet path, not physical acceptance.

## Remaining architecture and owner-controlled implementation

- Decide whether to deploy separate managed auth/accounting/agent services
  sharing the dedicated managed namespace. Current control-plane model has
  exact binding/revision/generation; current compose topology explicitly
  shares legacy `wg-easy`. Do not modify that legacy listener.
- Persist approved disconnect port per NAS, without inferring it. Current
  billing agent has a root-only per-binding disconnectPort field, but the
  platform ManagedRadiusBinding model has no such manifest field; the
  existing initialization script hardcodes 1700 for its legacy setup.
- Build a trusted nonsecret inventory exporter and guarded atomic policy
  reconciliation serialized with enrollment/revocation and binding/route
  generation checks. Verify complete current actual peer AllowedIPs, not
  merely a manually assembled subset. On stale approval or drift, keep
  managed RADIUS fail-closed without changing legacy/API availability.
- Bind managed FreeRADIUS auth/accounting listeners only at `10.77.0.1`.
  Publish no public/Docker ports 1812/1813/1700/3799; outer WireGuard UDP
  51920 remains separate. Verify exact NAS/source/secret and tenant policy
  scopes, durable accounting, and RouterOS firewall restrictions for the
  exact approved private hub/interface and selected incoming UDP port.
- Run kernel lab, then actual isolated FreeRADIUS and RouterOS/NAS
  acceptance: exact/incorrect NAS secrets, genuine payment eligibility,
  activation/disconnect/restore, Start/Interim/Stop, expiry, revocation
  and two-tenant separation. No synthetic payments in a live ISP.
- Only with explicit owner approval prepare backed-up dedicated gateway
  policy, check actual namespace syntax, replace only its one table
  atomically and confirm API remains available. Rollback restores the
  original API-only table and disables managed RADIUS services. No changes
  to legacy 10.8 listener, credentials, peers or customers.

No code here applies firewall rules or creates a managed RADIUS listener.
