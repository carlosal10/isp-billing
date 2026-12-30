# Controlled database-driven local PPPoE reconciliation

This is an opt-in, one-account-at-a-time workflow. It does not enable global
jobs, replay old queue records, start recurring processing, change payments,
provision VPN peers or install router credentials. Existing static pilot
allowlists keep their original behavior. A subscriber already controlled by the
legacy pilot must exit that pilot separately before using this workflow.

## Prerequisites / first activation (separate owner approval)

- Verified private WireGuard relay to the exact router. No direct/public API
  fallback. Existing legacy routes (e.g. 10.8.x) remain configured at their
  existing scope; new managed routes (e.g. 10.77.x) require an approved peer.
- Independently provision a dedicated router API login on that router, limited
  to the private relay source, with required reads and PPPoE write permission.
  RouterOS group permissions are coarse: application command restrictions
  do **not** prove that the router credential itself is command-limited. Do not
  change a production login, firewall or existing RouterOS group using this
  workflow. A real isolated router bench must verify appropriate permissions.
- Set LOCAL_PPPOE_RECONCILIATION_ENABLED=true only after approving the release,
  indexes, and physical tests; WG_RELAY_ENABLED=true and JOBS_ENABLED=false
  are required. LOCAL_PPPOE_MANAGED_WRITES_ENABLED remains false/unset until
  independently verifying the managed relay write path. These are environment
  gates, not subscriber allowlists. The legacy static transport uses its
  already-approved route; creating another legacy transport may still require
  infrastructure approval. The managed transport selection is database-driven.
- Verify additive indexes: localpppcontrolgrants unique (tenantId, routerId);
  localpppreconciliations (tenantId, assignmentId, createdAt desc) and TTL on
  expiresAt (7 days after review expiry). The gate's startup explicitly creates
  indexes; normal disabled-gate App import/start does not register either new
  Mongoose model, so default autoIndex cannot create these collections/indexes
  through that path. The separate index-audit CLI intentionally loads models
  with autoIndex disabled. Audit and
  separately approve DB changes before enabling. Work records store keyed
  digests, not raw router comments or credentials; audit retains outcome IDs.
- Platform Console > Managed router approvals > Local PPPoE router control:
  enter exact ISP workspace ID and saved router ID; review transport, verify
  router identity and credential outside the form, then approve. Control
  approval binds the resolved private route and saved credential via a private
  keyed fingerprint. Credential, identity, peer, relay or signing-key changes
  invalidate the grant. Revoke first to replace approval. No per-subscriber
  Render edits or releases are required after this one-time setup.

## Each existing subscriber

In ISP workspace > Customers > customer details > Subscriber connectivity,
link the existing PPPoE account if not linked; verify customer billing
account/alias and exact router identity. Existing account passwords stay
unchanged. Under the linked local PPPoE assignment choose **Review local
reconciliation**. The review compares the exact object ID, username,
ownership, PPP profile and exact rate to the tenant's plan and current
full-payment entitlement (including any current manual suspension). No write
occurs. A profile mismatch, duplicate, changed or unowned router object,
released/anonymized account, pending credential or FUP change stops review.
Use existing payment and manual-access workflows to resolve inconsistencies;
never manufacture a payment. The form requires typing the exact username for
one-use execution before the two-minute review expires.

Execution claims the existing assignment lease, rechecks grant, actor role,
payment, profile and revision before each write, and re-reads exact router
objects inside the serialized connection queue immediately before mutation.
Only ownership marker, disabled state, and specifically verified active PPPoE
session removal for suspension are permitted. No profile/password/account
creation/deletion. Already matching paid accounts need only a marker if absent;
existing paid sessions are not removed or toggled unnecessarily.
Confirmation is stored only after exact readback and fenced DB update.
No old pending work is replayed. A paid, already requested-present assignment may close only the single exact reviewed pending network provision/reconcile record matching present intent, under ID, timestamp, attempts, type, assignment revision and absent-lease CAS. The customer-wide AccessOutbox generation may close only if no other nonreleased assignment or unresolved competing network work exists, via generation, ID, timestamp, attempts and absent-lease CAS in the same transaction. A legacy record does not store its originating assignment revision; therefore a mismatched, extra, failed or competing record cannot be assumed fulfilled and remains pending for separate review. The modal explicitly shows eligible work before execution and which was actually confirmed afterwards. This is on-demand reconciliation, not automatic payment-driven
suspension/restoration; global jobs remain disabled.

A timeout, partial write, changed payment, role, grant, or router state after a
mutation attempt leaves the outcome unconfirmed. The account may have changed;
check exact router state first and create a fresh review, not a blind replay.
Revocation invalidates cached connections and future commands but cannot recall
a command that the router already received. RouterOS lacks atomic conditional
writes; the application serializes its own commands and verifies immediately
before/after each, but manual concurrent router edits must be avoided during
review/execution. Do not infer online/offline internet service from confirmed
secret state. A crash may leave an executing work record: latest status becomes
unconfirmed after expiry, and its assignment lease expires without retry.

Rollback: turn both gates off, revoke the grant while the feature is enabled
(before gate shutdown), and verify actual account state separately. Reverting
the app does not change any RouterOS action already applied. Never re-enable
an unpaid account to undo a report.
