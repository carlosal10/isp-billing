# S01a: controlled existing static IPv4 service reconciliation

## Safety boundary

The default application release disables the unsafe bulk legacy static mutation
endpoints (bootstrap, seed, enforce, adopt, rollback, clean and name-only queue
controls), including direct transport. Static discovery is now exact-router,
owner/admin-only, read-only and unavailable on incomplete reads. Existing
static imports remain preview-only; no imported expiry or router status is
treated as paid or confirmed. Existing legacy static workers do not mutate
queues or infer billing from latest-payment expiry. Static FUP operations
remain pending; existing configured restrictions are not silently removed.
This is an intentional compatibility change: assess direct-write tenants and
existing FUP users before deploying. No global worker is enabled.

S01a changes only an existing queue's ownership comment and the reviewed
assignment's particular IPv4 drop rules. It never creates a queue or assigns,
changes or withdraws any IP, ARP, DHCP, interface, route, profile, global
firewall, FastTrack or subscriber credentials. Still-addressed release is
refused. IPv6/dual-stack, dynamic allocation, hierarchical or overlapping
queues, active FastTrack, legacy allow/block or FUP rules, complex
firewall/topology and accounting/FUP migration require S01b, not automatic
fallback.

## Deployment / platform approval (separate owner gates)

1. Keep STATIC_RECONCILIATION_ENABLED unset/false; verified legacy relay,
   WG_RELAY_ENABLED=true and JOBS_ENABLED=false required. Managed route
   writes need the separate STATIC_MANAGED_WRITES_ENABLED gate, off until
   separate physical acceptance. These gates are independent from PPPoE.
2. Confirm additive models/indexes: `staticcontrolgrants` unique
   (tenantId,routerId); `staticreconciliations` (tenantId,assignmentId,createdAt
   descending), TTL expiresAt+604800 seconds. Disabled normal application import
   does not register these models; enabled startup explicitly initializes
   indexes. Audit and approve schema readiness first. No live index operations
   were performed during development.
3. Use Platform Console > Managed router approvals > Static IPv4 router
   control. Enter exact tenant and saved router ID. Verify private route and
   dedicated API credential separately. RouterOS group write rights are coarse;
   the app capability restricts commands, not arbitrary external credentials.
   Verify routed IPv4-only subscriber interface, no L2/L3 offload bypass,
   effective source anti-spoof access controls and no alternate route with an
   isolated traffic test. The app checks exact ARP/lease/pool/interface/queue
   evidence, but does not claim permanent ARP alone proves anti-spoofing.
   Approve the exact static grant. Credential, route, signing key or transport
   change invalidates the grant. A revoked grant cannot authorize a queued
   mutation, although it cannot recall a command already received.
4. Inspect the chosen router in Static IP inspection. No write occurs. Record
   the exact existing queue, /32, routed interface, MAC and plan rate privately.
   Never enable broad firewall rules or change a live client's IP to test.

## One subscriber

Create or select the billing customer and reserve their IPv4 in Subscriber
connectivity (pending only). The router must already have an enabled unparented
exact /32 simple queue, no overlapping or interface-target queues, exact
current tenant plan rate, running routed interface with one usable subnet
address and permanent exact ARP MAC on that interface. S01a rejects legacy
allow/block memberships, active FastTrack, obvious global IPv6 address on
the segment, DHCP leases, dynamic address pools and active PPP/Hotspot
session conflicts. A legacy queue name must match the exact customer account
or recorded alias, or its own assignment marker; no fuzzy adoption.
Conflicting IPAM or billing assignments refuse review.

Choose **Review static reconciliation** and enter the existing queue name,
routed interface and MAC. The exact ledger's cumulative full-payment
entitlement, caller role, assignment revision, operation identity, IP and
router topology are digested in a five-minute single-use review. Type the
exact IPv4 address to confirm. No new queue or rate edits are made: a mismatched
rate requires separately verified remediation. The approval uses only
the saved route, independent static grant and exact assignment lease.

Unpaid or manually suspended means a targeted pair of forward-chain IPv4 drops
(src+in-interface and dst+out-interface) immediately before other forward
rules, with one exact ownership marker each. Paid intent removes only those
exact validated rules. The existing queue remains enabled for shaping.
No connection-table removal is needed because S01a refuses active FastTrack;
static rule readback is not evidence of actual traffic control. The
connection manager rechecks DB and exact router evidence immediately before
each serialized write; no blind retries on uncertain results.

A single exact matching pending provision/reconcile record, and exact
customer AccessOutbox generation when no other unresolved work or nonreleased
assignment exists, may be acknowledged in the same fenced transaction after
readback. Legacy mismatched/duplicate/leased/failed records remain unresolved.
The review displays whether precise work is eligible; the final record stores
which was actually confirmed. Confirmation means verified configuration, not
live connectivity. Any uncertain write leaves the assignment unknown if still
at the reviewed revision. Never retry without fresh inspection and review.

## Separate physical acceptance and S01b

On an independently approved dedicated IPv4-only Tenda/test subscriber,
preserve a reversible router configuration snapshot and verify no live clients
use the selected IP/queue/segment. Test full payment, unpaid/partial payment
blocking (both directions and ongoing traffic), verified restoration, exact
throughput cap, device/IP spoof conflict refusal, no effect on unrelated
clients, stale/revoked grant, transient API loss and safe cleanup. Do not
manufacture a payment in the live tenant. Verify traffic using the actual
device; router state and synthetic CI cannot prove physical behavior.

S01b must add safe address retirement/release (verified de-address first),
new queue/address provisioning via explicit IPAM and topology, dual-stack and
complex topology support, complete continuous observed accounting and FUP
coverage with no zero-from-unknown, plus controlled payment-driven wakeups.
No global jobs, mass migration, static import commits or real subscriber
enforcement are authorized by S01a.

Rollback: revoke the exact grant before gate shutdown, disable both static
gates, inspect the exact scoped queue/drop rules, and reconcile the actual
subscriber state against verified billing. Reverting application code does not
undo previous router commands. Never remove an unpaid subscriber's block or
a queue/address that still belongs to a subscriber without separate verified
recovery approval.
