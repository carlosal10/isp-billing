# SwiftBridge: permanent RADIUS authorization and controlled local fallback

## Scope of this release candidate

This is the production authorization **foundation**, not production subscriber
migration. The initial installer and service explicitly permit only a single
Tenda lab account on the existing WireGuard hub. Neither the existing pilot
RADIUS accounting receiver/worker, MikroTik PPP secrets, billing records nor
the managed routing gateway are changed. No new tenant, fake payment or invoice
is required. The billing policy compiler is internal and has **no credential-
bearing HTTP endpoint** until an approved synchronization transport exists.

The implementation separates three jobs:
- FreeRADIUS validates the exact source NAS and signed requests on WireGuard UDP
  1812; native PAP/CHAP/MS-CHAP performs credential authentication.
- A local encrypted policy provides an authorized account by tenant + exact
  router + username, expiry, profile and rate. Each new authentication uses
  the current local policy without a Render request. It fails closed when
  expired, suspended, ambiguous, malformed, or missing. The two-hour lab
  lease cannot be extended by a deny/restore operation.
- The separate existing UDP 1813 accounting receiver accepts usage and retains
  it in the durable spool when Render cannot accept updates. No auth request
  is blocked merely because the accounting worker or Render is unavailable.

The credentials needed for CHAP are recoverable only in the dedicated
authorization process. The cache is AES-256-GCM encrypted using a locally
generated key, with root/freerad-only filesystem access. The key and encrypted
state must be protected together; do not expose debug logs, copy them to chat,
or commit them to Git. No new externally published port.

## Install only with explicit VPS approval and green CI

The installer reads the existing accounting receiver's NAS registration,
checks that wg-easy and both accounting services are healthy, UDP 1812 is
empty and UDP 1813 stays bound, requires adequate available RAM, builds one
dedicated auth container and generates precisely one expiring lab identity.
It mounts the original receiver configuration read-only rather than copying
or replacing shared secrets. Run from the pinned reviewed Git revision:

    bash -n scripts/radius-accounting/install-production-auth-lab.sh
    sudo bash scripts/radius-accounting/install-production-auth-lab.sh <exact-tenant-id> <exact-router-id>

A failed startup stops/removes only the new auth project; encrypted state
remains for inspection. Do not rerun blindly. The original wg-easy service
and accounting containers are never restarted by this installer.

Retrieve lab credentials privately only when ready to configure the Tenda:

    docker run --rm --network none -v /opt/swiftbridge-production-radius/state:/config/auth-state:ro swiftbridge-production-radius-auth:controlled show-lab /config/auth-state

Do not paste that output into chat. The Tenda WAN uses this distinct new
username/password and the existing isolated billing-lab-tenda-profile (2M/2M).
Keep the existing local Tenda credentials unchanged. No real customer
should be moved before live validation and owner approval.

## Acceptance sequence

1. Confirm the service listens on private 10.8.0.1:1812, original accounting
   10.8.0.1:1813 persists, no published port, healthy legacy and managed hubs.
2. Connect only the Tenda using the new lab account. Check the RADIUS flag
   in /ppp active and the exact profile/2M/2M policy. Confirm normal internet.
3. Generate modest traffic, wait at least one 5-minute interim interval, then
   reconnect. Confirm accounting receiver and worker delivered Start, Interim
   and Stop updates for the expected router and account. Check dashboard
   recorded usage (the portal may require a real assignment; do not fabricate
   a payment or claim complete 24-hour coverage).
4. Test the local authorization negative/positive transition without a fake
   invoice and without restarting FreeRADIUS:

       docker run --rm --network none -v /opt/swiftbridge-production-radius/state:/config/auth-state swiftbridge-production-radius-auth:controlled disable-lab /config/auth-state
       # Reconnect the Tenda only; authentication must be refused.
       docker run --rm --network none -v /opt/swiftbridge-production-radius/state:/config/auth-state swiftbridge-production-radius-auth:controlled enable-lab /config/auth-state
       # Reconnect the Tenda again; it should be accepted while its lease is valid.

   This validates authorization on **fresh logins**, not immediate live
   session termination. A separate authenticated CoA/disconnect adapter and
   actual full-settlement synchronization are required for live billing.
5. The lab lease expires at two hours even if an owner forgets to clean up.
   Reconnect the Tenda using its prior authorized local credentials or leave
   it offline if the prior account was suspended. Do not restore an unpaid
   or intentionally suspended account. Do not create new test workspaces.

## Recovery/fallback for eventual real subscribers

RouterOS consults the local PPP database before RADIUS. Do not leave a
matching enabled local account with the same name as a RADIUS account; this
short-circuits central authorization and may bypass accounting.
https://help.mikrotik.com/docs/spaces/ROS/pages/328097/RADIUS

For each individually approved paid subscriber, before migrating:
- Take a protected RouterOS config backup and record the exact PPP secret
  object ID, original username, profile, IP/address pool, caller ID, and
  prior enabled/disabled state. Preserve credentials locally, never export
  passwords to a chat or log. Use an unambiguous reserved backup name,
  disabled, and verify original username no longer exists before expecting
  RADIUS. A disabled matching name is not assumed to fall through.
- Activate the original username and currently valid credential in the
  approved RADIUS policy first. Verify the correct current paid period
  and speed plan. Only then switch that subscriber at an agreed quiet time.
- If RADIUS authentication works but accounting is temporarily unavailable,
  leave authentication in place; the separate spool can retry events
  received by the VPS. Router-to-VPS packet loss can cause gaps; do not
  invent usage or enforce FUP on missing data.
- If the entire authorization server/hub becomes unavailable, existing
  connected sessions may continue until they reconnect or their session
  timer expires. Do not promise uninterrupted reconnects with one VPS.
  The operator may restore the exact original local account **only for a
  confirmed currently paid subscriber**, with the original username,
  credentials, profile, addressing, and caller ID. Mark fallback usage as
  unrecorded and restore centralized authentication only after verified
  recovery. Never batch-enable expired or manually suspended subscribers.
- Mass-migration and unattended fail-open are not authorized. A redundant
  RADIUS node with independently verified leases and failover behavior is
  the longer-term production solution.

## Remaining release gates before paying customers

The internal managedRadiusPaidPolicy compiler scopes by exact approved NAS,
tenant, router and RADIUS assignment; requires a fully settled invoice,
active customer, allowed manual/billing state, encrypted password and
valid plan; rejects duplicate usernames and blocked/throttled policies.
Its credentials must never be sent through the old legacy tenant-only
rlm_rest endpoint. Before enabling billing mode, implement and verify:
- approved platform-owned NAS authorization bindings and one dedicated,
  least-privilege policy sync credential; encrypted, atomic snapshots,
  monotonic revision/freshness, secure event-driven refresh/ack for
  payment, suspension, renewal, and credential changes;
- paid entitlement sync, bounded stale-policy outage behavior and authenticated
  CoA/disconnect or reconnection; exact router and subscriber ownership
  evidence and confirmed application before marking service active;
- tenant enrollment and accounting on the new isolated managed WireGuard
  network. The existing managed firewall permits RouterOS API traffic only;
  separately approve private UDP 1812/1813 for exact enrolled NAS peers.
  Never widen peer-to-peer access or expose RADIUS on the public VPS;
- correct FUP overlay and acknowledgment, authenticated interim accounting
  across reconnects, and measured coverage; preserve the current local PPPoE
  services and test one opted-in subscriber before any batch.

During the lab, the existing live KT-SwiftBridge router retains original
local credentials. This candidate deliberately cannot run billing mode:
setting a binding to billing will refuse startup, rather than silently
accept stale or unapproved production accounts.

## Payment-policy synchronization candidate (not activated)

The experimentally verified lab account is not a payment authorization. This
candidate leaves the existing lab-only authorization server configuration
unchanged; the new HTTP route is deliberately unmounted, the new snapshot
client has no timer or CLI, and no real subscriber is migrated.

The intended lifecycle is:

1. A platform-approved NAS binding has an exact tenant, router, RADIUS server,
   WireGuard address, and explicitly approved subscriber assignment IDs.
   Separate per-binding credentials are needed for snapshot requests and
   snapshot encryption. A tenant JWT or accounting API key cannot export
   subscriber credentials.
2. The server issues a fresh, monotonic, AES-GCM-protected snapshot within a
   database transaction. A full settled invoice grants the existing service
   period, and unpaid, expired or manually blocked credentials are excluded.
   Excluded or unsupported credentials must be investigated before migration;
   never change production PPPoE credentials solely to make an import pass.
3. The gateway fetches from an exact HTTPS origin without redirects or proxy
   credential forwarding. The snapshot is scoped to the current request nonce,
   exact binding and strictly increasing revision. The previous encrypted
   policy remains if fetch, validation or decryption fails. The authorization
   cache stores the revision, policy and pending denial identities atomically.
4. When an existing permitted username disappears from a newer authorized
   policy, the gateway records a pending disconnect. A subsequent valid
   renewal cancels an outstanding denial. The local accounting spool records
   exact raw session identifiers (private DB, 24-hour retention after last
   observation); cloud accounting payloads keep only the established hash.
   The disconnect helper targets the exact source router and username/session
   pair with an authenticated RFC 5176 request. Unknown/stale session rows do
   not cause wildcard disconnects. A verified ACK is not equivalent to
   router-observed absence.
5. Reconciliation must confirm the correct session is gone before updating
   SwiftBridge's observed service status. A failed gateway must never silently
   mark customers disconnected or automatically re-enable an unpaid local
   account.

Before *any* production activation:

- Bind the HTTP route with dedicated per-binding verification, rate limiting,
  route-security and API-contract audit; implement platform-only creation,
  approval and revocation with encrypted key handoff.
- Implement persistent event-driven wake/periodic recovery (including expiries
  without Render availability), policy refresh, token rotation and bounded
  lease behavior. An offline cache authorizes only while both the entitlement
  and its policy lease remain valid.
- Implement exact RADIUS session observation/ACK feedback, safe retry and
  signed disconnect persistence with an isolated RouterOS test.
- Integrate the cache into FreeRADIUS's billing-mode lookup only after this
  end-to-end flow passes. Keep the current lab mode unchanged until then.
- Review existing subscriber identity, secret format, caller-ID, IP assignment,
  PPP profile and rate limits. Retain encrypted local originals for a controlled
  emergency restoration; no duplicate enabled local secret may shadow RADIUS.
- Validate managed gateway UDP paths and per-NAS isolation, including 1812/1813
  and the approved private disconnect port. Do not change the currently working
  legacy gateway or existing accounting receiver without a pinned release,
  spool-preserving rollback and separate owner approval.
- Test full payment, partial payment, renewal, expiry, unlink/release, manual
  suspension, authorization outage, lost accounting and a single paid subscriber's
  recovery before any broader migration/FUP enforcement.

Local checks: `node --test server/tests/managedRadius{PaidPolicy,PolicyEnvelope,SnapshotService}.test.js`
and `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/radius-accounting -p 'test_*.py'`.
The Python suite exercises actual Node-produced encrypted policies and exact
session-only disconnect packet validation with synthetic fixtures. RFC 5176
section 3.4 describes request/response Message-Authenticator calculation:
https://www.rfc-editor.org/rfc/rfc5176.html#section-3.4

## Lifecycle candidate (subsequent, code-only)

This follow-up candidate now connects the former unmounted snapshot module to
feature-gated routes, transactionally records payment intent and signals the
VPS only after financial commit. The signed RADIUS wake is a separate domain
and per-binding coalescing marker on the existing private managed relay, not
a general command channel. The gateway agent consumes only configured binding
IDs and uses bounded recovery/expiry checks; it does not make a cloud request
for each RADIUS authentication attempt.

The platform-owner workspace includes a Managed RADIUS page for existing
assignments. Stage one exact subscriber, transfer the one-time per-binding
credential file privately, confirm gateway readiness, and activate only after
the independent read-only RouterOS preflight confirms the matching local
username and original active session are absent. A cache receipt and a
router-observed access state are separate. Router confirmation checks the
same policy revision, paid generation, exact router and username; it cannot
clear a newer payment's pending state.

All feature switches remain off by default:
- MANAGED_RADIUS_SYNC_ENABLED
- MANAGED_RADIUS_WAKE_ENABLED
- MANAGED_RADIUS_MIGRATION_ENABLED
- MANAGED_RADIUS_COHORT_EXTENSION_ENABLED (separate owner approval after first-binding acceptance)
- SWIFTBRIDGE_RADIUS_BILLING_MODE=controlled (local container only)

The proposed compose file is not a production installer. Before applying it,
a separate operator-reviewed installer must preserve the existing encrypted
lab state, accounting queue, exact NAS credentials, legacy and managed tunnel
services, and provide a pinned rollback. The private per-router authorized
UDP path and disconnect listener must first be checked in isolation; do not
open a public RADIUS or disconnect listener.

For existing PPPoE subscribers:
- A local recovery backup must retain the original RouterOS object, disabled
  and renamed to the exact reserved backup name. Keep the existing username,
  password, profile, supported caller-ID and fixed remote IPv4 in the RADIUS
  assignment. No new username/password should be forced on an existing
  customer. Unsupported legacy credentials or addressing remain local for
  separate review. Do not disconnect real customers simply to prepare a
  migration.
- Accounting delivery failure is not authorization failure: keep RADIUS
  authentication running and allow the durable accounting spool to retry.
  A missing accounting interval is unknown, never invented for FUP.
- If RADIUS authentication itself fails, the platform recovery-plan endpoint
  first rechecks settled entitlement, paid-through date, manual suspension
  and FUP state for the exact assignment. A positive result is only
  eligibility for an explicitly approved emergency manual recovery, not an
  instruction to enable an account automatically. The paid local backup can
  be restored during controlled operator recovery; unpaid or manually
  suspended backups remain disabled. While using local fallback, recorded
  RADIUS usage may be incomplete. Complete and verify the full rollback
  protocol before live migration.
- Use isolated synthetic invoices for the billing lifecycle automated tests.
  Never create a fake payment in a real ISP. The existing physical Tenda
  lab can verify the private NAS authentication/observed disconnect path;
  then a single genuinely paid subscriber can be approved for controlled
  migration. A full live migration and multi-NAS rollout still require
  explicit owner approval, backup/rollback validation, and measured
  gateway availability.

The new CI gate exercises real offline FreeRADIUS with an encrypted paid
policy, removes authorization after an unsettled policy, then restores it
on renewal. The isolated MongoDB replica-set integration test creates
partial and fully paid synthetic invoices, reverses a payment and verifies
the same identity's exact policy revision. No real billing record or router
is used by either test. The real RouterOS disconnect check must still be
verified physically before enabling the production flags.

## Controlled legacy VPS pilot installer (stage and apply separately)

These scripts are for the already accepted **10.8.0.1 / 10.8.0.2 legacy NAS**
and the currently empty dedicated managed WireGuard hub only. They do not
open any public port or migrate the live router into the 10.77 overlay.
Managed-hub RADIUS UDP isolation for additional NASes remains a separate
acceptance gate. Do not use the scripts if another managed peer is present.

1. `prepare-billing-lifecycle.sh TENANT_ID ROUTER_ID` is stage-only. It
   verifies the exact existing services, healthy WireGuard containers,
   existing private RADIUS listener addresses, disabled/expired lab credential,
   root-owned configs, named SQLite spool, Compose topology, RAM and disk.
   It uses the SQLite online backup API and integrity check without deleting
   or replacing the live queue. It copies original Compose metadata and relay
   source into a **root-only VPS directory**, pins original image IDs with
   local rollback tags and builds separate candidate images. It does not
   stop, replace, start, enable, or reconfigure a live service. Keep the
   private snapshot local; do not paste its contents into chat.
2. `apply-billing-infrastructure.sh APPLY-STAGED-INFRASTRUCTURE` is a separate
   operator decision. It refuses if the live service identity or staged image
   changed. It recreates only the exact existing accounting receiver/worker,
   retaining the named spool, bind mounts and memory limits, then installs the
   separate domain-specific RADIUS wake marker on the already accepted managed
   relay. The old lab authentication listener, both WireGuard hubs, router
   settings, Caddy, SSH and enrollment/observer services remain unchanged.
   It checks that a signed local wake works and forged/replayed tickets fail.
   On failure it restores prior accounting images and relay source and uses the
   **current** spool volume. Never restore the older SQLite copy automatically:
   newer accounting packets may have arrived since the snapshot.
3. Deploy the gated application candidate only after its separate release
   approval. Keep the migration/authorization flags disabled until the owner
   authorizes the exact controlled pilot. Do not create a fictitious payment.
   Prepare the exact existing offline lab assignment or separately approved
   paid subscriber through the platform owner interface, preserving the
   original disabled, renamed local recovery secret. Stage one exact
   gateway binding and transfer its one-time private gateway credential
   file to the VPS; do not send credentials in chat.
4. `init-billing-gateway-state.sh /root/private-credential.json` accepts a
   root-owned mode-600 file, validates the exact tenant/router/NAS, creates
   a separate local encryption key and private per-binding manifest, and
   probes the disabled binding. It does not switch the existing auth listener.
   If the probe fails, resolve configuration/API readiness and use
   `probe-billing-gateway.sh` to repeat; do not overwrite the private state.
5. `switch-controlled-billing-auth.sh SWITCH-CONTROLLED-AUTH` is a separate
   approval. It stops but does not delete the old lab auth container, then
   starts the controlled auth listener (with empty cache, deny-by-default) and
   the private agent. It verifies the listener and checks the old accounting
   listener remains running. It does not enable any platform binding or change
   any PPPoE secret. A failed switch restores the original lab auth container.
   If the switch succeeds but no policy has ever been imported,
   `rollback-controlled-auth.sh PRE-ACTIVATION-ROLLBACK` is available.
   It refuses after any billing snapshot is imported; live recovery requires
   a separately approved per-subscriber rollback, not an automatic fail-open.
6. Only after the switch is verified, approve the exact staged binding in the
   Platform Console and verify the signed policy receipt and read-only
   RouterOS observation. The application must never report a paid customer's
   router-confirmed status unless the actual router confirms it. Confirm the
   private RouterOS disconnect receiver port and source-only firewall before
   any real subscriber access mutation; the gateway candidate defaults to
   private UDP 1700, never a public listener.

CI exercises the isolated billing and RADIUS lifecycle, preflight fixture
checks and shell syntax. Actual Docker Compose paths, resource usage,
accounting continuity and rollback must still be verified on the VPS during
an approved staged rollout. No installer may be applied merely because the
source branch passed CI.

### Existing binding: a single paid subscriber at a time

After the first binding's Tenda authentication, accounting, billing-driven
disconnect/restore and rollback have been accepted, a platform super
administrator may separately approve enabling the cohort-extension feature.
This does not authorize any subscriber automatically. Keep the feature off
until that acceptance; the regular migration flow still refuses any existing
binding.

1. In Platform Console → Managed RADIUS, select the exact existing workspace,
   router, private RADIUS server and one local subscriber. Choose **Review paid
   cohort extension**. This read-only operation checks the active binding's
   current acknowledged policy generation/revision and lease, a genuine
   fully settled subscription entitlement, exact owned enabled original local secret, its real profile rate matching the verified plan, and
   absence of conflicting operations. It returns the exact recovery name,
   reviewed revisions, stored and live profile names, exact router object ID and paid-through time, not credentials. A stale linked profile may be reconciled only on confirmed extension when the original and backup carry the exact assignment marker and the live rate exactly matches billing. A current
   cache acknowledgement must be no older than 30 minutes.
2. Arrange an explicit cutover window for the chosen subscriber. Preserve
   the local secret's identity, original password, profile and supported
   addressing. Disable and rename that exact secret to the reviewed recovery
   name; remove only the original active session. No production operation is
   performed by the review or extension API. Do not proceed if the existing
   password is unavailable, unsupported (including short legacy credentials),
   the plan rate differs from the intended service, or custom policy/FUP
   requires separate review. No password can be independently read from
   RouterOS by this API; the operator must affirm that the supplied
   password is the original one, not a reset. Any known encrypted stored
   original is also checked and retained without changing its value.
3. Confirm the exact reviewed binding and assignment with the preserved
   password privately. The API verifies the disabled owned backup and
   absence of the original secret/session; it rechecks financial state and
   atomically converts the existing assignment, appends **one** approved
   assignment ID, increments the policy generation and writes a credential-free
   audit event. It preserves the exact username, verified live PPP profile and entitlement (correcting stale stored profile metadata only),
   create invoices/payments, rotate gateway keys, or enable local recovery.
   Existing scope is preserved, and the binding cannot exceed 50 explicitly
   approved assignments. Changes since review fail closed and require another
   review. No bulk endpoint exists.
4. An accepted extension is **not** evidence of a successful connection.
   Wait for the new policy acknowledgement and exact subscriber/router
   observation, check the existing CPE reconnects without a credential change
   and accounting arrives, then verify the previous cohort remains healthy.
   If the transaction fails after the operator's local cutover step, do not
   create a second assignment or retry blindly; verify current binding and
   assignment state and use the separately approved manual rollback plan.
   If committed but wake fails, the incremented generation persists for
   recovery reconciliation; never activate a local fallback automatically.

### Existing short PPPoE credentials (controlled compatibility candidate)

New passwords and ordinary migrations still require the normal password policy.
Only an existing, supported 5–7 character PPPoE password can use the legacy path.
It requires a fully paid existing account, platform owner confirmation, exact
owned local secret, and a single live PPPoE session with a verified unicast
CPE MAC. It does not allow a password reset or an unlinked customer. The owner
must independently preserve the exact existing password; never paste it into
chat, logs or a command transcript. A short-lived (10 minute) signed review
binds the subscriber, current router object, billing, MAC, and policy revisions.
The original local secret is preserved as a disabled recovery account before
confirmation. No local secret is automatically enabled, including during an
outage. A 30-day review date is recorded; it does not itself cut off paid access.

Two independent controls default off:
- Application: `MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED=true`
  permits reviewing and approving an exact existing short-password migration.
- Gateway auth **and** billing agent: `SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY=approved`
  permits importing/using marked credentials. A purpose-separated signed agent
  capability receipt for the current binding revision and generation must be
  fresh (within 30 minutes), and is not proof of an actual RADIUS login.

The gateway verifies the exact private NAS and normalized caller MAC as well as
the PPPoE password and paid policy. MAC addresses can be spoofed; this is
defense-in-depth, not a replacement for strong credentials. The gateway permits
at most eight attempts (including valid reconnects) per minute per exact
legacy identity, with a bounded local SQLite limiter. Container restart resets
the volatile limiter. Excess attempts, wrong MAC or missing identity are denied;
ordinary strong credentials do not use this limiter. Policy encryption and
existing session-disconnect/expiry handling remain unchanged. The app requires
exact router-observed RADIUS session and MAC before confirming a migrated legacy
subscriber online.

Before live rollout: run normal-host CI (including disposable Mongo replica-set
transaction tests and real isolated FreeRADIUS smoke). Obtain separate approval
for a staged, rollback-verified upgrade of both existing auth and billing-agent
images; do not rerun the initial lifecycle installer against an active gateway.
Keep application gate off until the upgraded auth listener, agent, ordinary
paid/unpaid decisions and signed capability receipt are verified. Enable app
gate only with owner approval. Review one paid subscriber while connected,
confirm compatibility without printing credentials, preserve local recovery,
and obtain explicit cutover approval. Verify exact RADIUS session, recorded
accounting and billing denial/reconnect in isolated tests before extending to
another subscriber. Do not create a fake live payment. If migration fails,
coordinate explicit rollback of only that subscriber and restore the original
local secret only after verified billing entitlement. Once any short credential
is migrated, disabling the gateway flag or rolling back to older gateway
images would deny that identity on reconnect; plan subscriber recovery before
such a rollback. Do not change any other local PPPoE account.

#### Upgrade of the already-running controlled billing listener (legacy pilot)

This guarded upgrade is intentionally limited to the existing 10.8.0.2 NAS
and the two running `swiftbridge-radius-billing` containers. Do **not** reuse
the initial lifecycle installer or the pre-activation lab rollback. Those were
for a different state. This upgrade refuses a nonempty authorization cache,
a pending disconnect, changed policy generation, expired cache lease on apply,
unexpected containers, new topology, non-private listeners, changed private
inputs or unrecognized image IDs. It does not cover a later cohort with
existing paid RADIUS users: that needs a separate migration-window plan.

1. On an isolated checkout at the approved exact commit, run full CI,
   including `python3 -m unittest discover -s scripts/radius-accounting` and
   real isolated FreeRADIUS lifecycle smoke. Do not deploy from a moving branch.
2. Verify the current production backend / frontend versions and preserve
   rollback IDs. Separately deploy the approved application revision **with
   `MANAGED_RADIUS_LEGACY_PASSWORD_MIGRATION_ENABLED` unset or false**. Keep the
   existing cohort gate and normal accounting settings unchanged. Confirm
   the backend is healthy; this backend accepts the new signed receipt without
   permitting a legacy migration. Keep the application legacy gate off through
   the entire gateway upgrade and possible automatic rollback.
3. Under separate stage-only approval, on the **root VPS shell**, use an exact
   detached, clean checkout of this upgrade commit:

   ```bash
   python3 /path/to/checkout/scripts/radius-accounting/legacy_gateway_upgrade.py stage /path/to/checkout APPROVED_COMMIT_SHA
   ```

   Substitute the actual 40-character reviewed commit; do not run the literal
   placeholder. This checks 300 MiB available RAM/3 GiB disk, the exact active
   Compose mounts and resources, stopped original lab auth, private UDP
   1812/1813, WireGuard health, the current encrypted policy (zero accounts
   and pending disconnects), and unchanged NAS/gateway config. Builds only two
   images, under unique tags, saves exact original image IDs and rollback
   Compose, verifies the new images read the cache offline and share the
   FreeRADIUS group. Temporary verification containers are network-disabled
   and automatically removed. The stage produces a root-private permanent
   directory under `/opt/swiftbridge-radius-legacy-upgrades/`, including a copy
   of the installer and encrypted cache **evidence only**. It does not stop,
   start or recreate any existing container. A failed stage is not reusable.
   Never print or upload the manifest, config files, key, or encrypted backup.

   Expect `LEGACY GATEWAY UPGRADE STAGED ONLY`. Save only the printed stage
   path, not the private contents. Confirm from the router that no active
   RADIUS PPPoE session exists and that local subscribers remain online before
   approving the cutover. Do not disconnect real subscribers to make this pass.
4. Separately approve the listener cutover only while the application legacy
   gate is off, no migration has been performed, and the exact stage is valid.
   The command must use the exact printed path in both places:

   ```bash
   python3 /opt/swiftbridge-radius-legacy-upgrades/STAGE/legacy_gateway_upgrade.py apply /opt/swiftbridge-radius-legacy-upgrades/STAGE APPLY-GATED-LEGACY-UPGRADE
   ```

   The script stops only the billing agent, checks the policy again, then
   recreates auth and agent with the approved compatibility setting. There
   is a brief RADIUS-authentication interruption; current local PPPoE sessions,
   WireGuard, relay and accounting receiver/worker are not restarted. It
   verifies new immutable images, private listeners, unchanged existing
   services, root-written auth runtime flag and a fresh signed cache receipt.
   If the gate cannot be verified, do not enable application migration.
   The script attempts rollback on failure when the exact generation remains
   empty. An unverified rollback or interruption is a stop condition.
   Expect `LEGACY GATEWAY UPGRADE VERIFIED`; verify the platform binding
   capability/receipt in the application independently. Only then seek
   explicit permission to enable the application legacy migration flag.
5. While the application gate is OFF and **no subscriber has been migrated
   since staging**, separately approved manual rollback uses:

   ```bash
   python3 /opt/swiftbridge-radius-legacy-upgrades/STAGE/legacy_gateway_upgrade.py rollback /opt/swiftbridge-radius-legacy-upgrades/STAGE ROLLBACK-NO-LEGACY-MIGRATIONS
   ```

   It restores only the two previous image/config combinations using the same
   live mounts and policy; it does not reset, delete or restore any cache or
   accounting spool. The old agent must confirm a fresh receipt and the
   private listener must return. A different binding/policy generation,
   nonempty cache, pending disconnect or unexpected topology/image refuses
   rollback. A migrated or previously migrated short credential needs an
   explicitly reviewed subscriber recovery plan, not this rollback. Never
   restart the obsolete lab-only service.
6. After success the new stage directory is permanent Compose control
   configuration; retain it and the immutable tagged rollback images. Do not
   invoke older activation scripts or use the original Compose pair to recreate
   the upgraded containers. Their original files are retained unchanged for
   provenance. Docker restart policies preserve the active containers at boot.
   Do not prune the retained images until a separately approved retirement.
