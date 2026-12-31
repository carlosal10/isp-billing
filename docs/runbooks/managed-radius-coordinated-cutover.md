# Individually reviewed coordinated RADIUS cohort extension (candidate)

The earlier manual rename/disconnect/confirm sequence left a paid PPPoE
subscriber without its original local credential when the browser review was
reopened or expired. The original recovery object was restored and the
subscriber reconnected locally. A fresh review is **not** a reason to
disconnect a paid subscriber until all necessary preconditions are met.

## Release and activation

This candidate adds no collection, index, worker, payment or new router API
credential. An embedded, non-secret cutover journal on the existing
NetworkAssignment records a durable operation and exact assignment lease
before any external router mutation. The internal token is excluded from
tenant-facing assignment data.

Keep MANAGED_RADIUS_COORDINATED_CUTOVER_ENABLED unset/false on deployment.
Activation requires a separate owner decision after CI, isolated hardware
acceptance and verified local PPPoE control grant. The existing irreversible
boundary is one explicitly approved brief subscriber interruption, not a
blanket router or cohort approval. The following gates must all remain true:
MANAGED_RADIUS_SYNC_ENABLED, MANAGED_RADIUS_MIGRATION_ENABLED,
MANAGED_RADIUS_COHORT_EXTENSION_ENABLED, LOCAL_PPPOE_RECONCILIATION_ENABLED,
WG_RELAY_ENABLED. JOBS_ENABLED must be false. The initial candidate supports
only the saved, approved legacy private WireGuard relay (static/hybrid mode,
not managed transport); the grant is bound to the exact route and saved
credential fingerprint. Legacy credentials still require the separate
legacy gate and an exact signed verified CPE review.

Do not change the existing recovery or paid RADIUS accounts to test. Do not
manufacture payment records for a production workspace. Use an isolated lab
and genuine disposable test ledger in a nonproduction tenant.

## User flow

1. Leave the original enabled account and active session untouched. In
   Managed RADIUS choose the existing binding and the one eligible paid
   local account. Review current plan, exact router object and active
   CPE. The platform issues a signed ten-minute proof tied to the exact
   platform admin, tenant, router, binding, session and reviewed revisions.
   A legacy short password still requires explicit compatibility approval.
2. Enter the existing password privately (never reset it), type the exact
   username and approve the brief cutover. The operator must know the
   actual existing password: this workflow deliberately does not read
   subscriber passwords through RouterOS or log/return them. The server
   verifies stored encrypted credentials when available and compiles the
   prospective paid authorization before attempting a router mutation.
3. Click Confirm coordinated cutover once. The server checks the grant,
   rechecks the exact existing local secret, rate, CPE and active session,
   claims the existing assignment lease using a majority durable journal,
   then issues only exact one-use scoped RouterOS rename/disable and
   optional active-session removal. The original password, profile and
   comment are preserved in the same disabled recovery object.
4. The original must be absent, the exact recovery object disabled and
   the original session absent before the existing fenced cohort
   transaction can add one assignment and advance its desired generation.
   The same Mongo transaction commits the journal and releases the lease.
   Cache acknowledgement and an actual fresh RADIUS session remain required
   before claiming the subscriber is online. No other accounts or billing
   records are changed.

## Failure and recovery

- Refusal before mutation: original local account unchanged.
- Router or explicitly refused transaction before a confirmed commit:
  the server attempts exact local recovery only when fresh paid local
  eligibility, absent approved scope, unchanged assignment, live router
  ownership and current grant are verifiable. It may only restore the
  same disabled recovery object; no new account or password is created.
- A lost or uncertain commit acknowledgement is not proof of abortion.
  Do not automatically enable local service in this case. Check exact
  recorded cutover status; a committed journal can only remain RADIUS
  pending gateway/router confirmation. A committed but unacknowledged
  policy is not license to bypass billing with local authentication.
- Browser timeout/reload or process crash: use Check exact cutover status.
  If the durable journal is unresolved and its lease has expired, an
  explicit Review exact local recovery is available only for a local
  assignment not in the approved scope. The server atomically fences the
  abandoned operation before any recovery write, and verifies current
  payment, grant, account, profile, and caller. If a concurrent commit
  succeeded, CAS or preflight refuses recovery. A changed payment/grant,
  unknown router condition or active cohort blocks local recovery.
  No blind retry, queue replay or automatic restore after commit.
- Report local recovery as verified configuration, not live connectivity;
  check the subscriber's actual PPP session separately.

Acceptance: prove correct credentials, preserved original secret, exact active
CPE, unaffected unrelated local and RADIUS accounts, abort before any router
write on expired review/payment changes/revoked grant, verified compensation
on isolated failure, process restart with journal recovery, duplicate requests,
unknown database commit, delayed cache ack, and fresh RADIUS accounting after
successful conversion. Explicitly review the behavior of the real RouterOS
API and its permissions on isolated hardware before any new live cutover.
