# SwiftBridge engineering review — 27 December 2026 (EAT)

## Scope and deployment boundary

Reviewed the existing application, market-readiness roadmap, billing and security
checkpoints, deployment/network runbooks, server and client test suites, route
contracts, dependency lockfile and core authentication/network workflows.
Changes are on a separate feature branch; **no live deployment, real router
mutation, gateway restart, production database edit, billing job, provider call
or credential rotation was performed.** The known-working static staging
deployment remains the rollback/reference point. This is a bounded engineering
review, not proof of complete market readiness.

## Delivered

- Database-backed multi-tenant management relay: globally unique per-router
  binding, fixed SSH forwarding destination, signed short-lived grants,
  gateway-side exact peer verification, tenant-scoped read-only RouterOS
  operations, safe revocation and preserved static staging mode.
- Managed onboarding: tenant reserves a unique address without choosing a
  destination; platform super-admin approves the verified router and public key;
  dedicated gateway agent incrementally adds or removes its own approved /32
  peers and refuses conflicts/unknown peers. Tenant onboarding/approval UI,
  dedicated agent credential, read-only peer observation and runbook included.
  New approved routers need no per-router environment change/redeploy. The
  deployment and actual two-tenant peer-isolation tests are pending.
- Updated targeted dependencies: Axios 1.20.0 → 1.22.0 (GHSA-6746-99mh-37fc,
  GHSA-26pv-57r2-4g6r), transitive semver 7.8.5 → 7.8.6
  (GHSA-rfgr-cjwv-66j6), and dev jsdom 26.1.0 → 27.4.0 with parse5 8.1.1
  (GHSA-wp8c-jm64-5g84). The versions were checked against the registry and
  installed with targeted lockfile updates rather than a blanket force upgrade.
- Hardened the browser API client against external destination/base URL
  overrides before attaching access tokens. Fixed router edit forms with
  missing legacy optional values; leave saved credentials unchanged unless
  explicitly supplied. Corrected misleading success on failed password
  recovery requests and malformed password placeholder.
- Removed tracked private server environment configuration in this feature
  branch, supplied a blank local template, and strengthened the repository
  credential gate against reintroducing private environment files or remote
  credential-bearing database URIs. Removing a file from one branch does not
  remove historical copies or rotate credentials; operational follow-up is
  mandatory. No credential values appear in this report.

## Local verification (latest checkpoint)

| Check | Result |
| --- | --- |
| Frontend production build | Passed |
| Frontend unit suites | 63 passed across 26 files after dependency upgrades and recovery honesty fixes |
| Focused backend network/relay suite | 25 passed, including actual local SSH, Python relay and RouterOS client against a simulated RouterOS server |
| Python relay, peer verification, incremental gateway planning | 11 passed |
| Full backend suite | 241 of 261 passed; 20 blocked by disposable MongoDB failing to start in this execution environment. MongoDB 8.3.16 exits SIGABRT; a 7.0.24 retry also fails startup (local OS operation not permitted). Do not relabel these as passes. |
| API contract / route classification | 190 documented paths, 76 mounted routes; both audits pass |
| Privacy retention policy | Passed with default-retention warnings |
| npm audit (including dev) | Zero findings after targeted updates |
| Secret pattern / env file gate | Passed on cleaned feature checkout |

The branch CI is configured to reproduce server/database checks, backup/restore,
client build, security advisory gate and browser accessibility on the isolated
GitHub Actions runner. It does not trigger Render or static deployments on this
branch. Read its actual result before claiming the full suite passed.

## Gap register and remaining acceptance gates

Priority: P0 = release-blocking safety or data integrity; P1 = primary workflow
or support-readiness blocker; P2 = polish/adoption.

| Priority | Area | Status / next verification |
| --- | --- | --- |
| P0 | Deployment credentials | Historical environment file requires owner-led credential rotation and audit; do not publish, test or reuse unknown existing values |
| P0 | Tenant isolation | Managed application grant/approval checks and agent safety are tested; require a dedicated verified gateway with real peer-to-peer isolation, two independent tenants, revoke/reconnect and concurrent DB allocation tests before any external ISP |
| P0 | Network write correctness | Existing live cloud path has only read-only acceptance; keep jobs disabled; preview import and test one synthetic PPPoE/static/hotspot lifecycle, shaping, FUP, retries and rollback before real subscribers |
| P0 | Billing correctness | Existing finance contracts and fault coverage are present; actual Mongo transaction/restore evidence and provider sandbox settlement/replay/statement reconciliation remain required |
| P0 | Recovery and availability | No verified deployment-specific backup/restore drill; choose a backup strategy, rehearse restoration and confirm always-on processing for production jobs |
| P1 | Staff password recovery | Frontend previously claimed success while no matching backend routes existed. False success fixed; securely implement provider-backed single-use reset, session revocation and verify real email delivery before enabling |
| P1 | Messaging | SMTP delivery requires a package that is not currently included and an accessible relay; use a tested HTTPS transactional email option or supported provider, with credentials configured privately; real tenant provider acceptance remains |
| P1 | RouterOS dependency | routeros-client/node-routeros are discontinued. Keep validated current transport until a supported replacement can pass real RouterOS protocol and compatibility tests |
| P1 | Custom-domain access | Production frontend must have verified DNS/TLS and the exact custom origin must be included in backend CLIENT_ORIGINS; test browser login and websocket from the custom URL |
| P1 | Operability | Durable jobs/metrics/outbox and recovery paths exist, but production alert routing, support ownership, resource/load testing and deployment rollback rehearsal are not verified |
| P1 | UI/client workflows | Frontend unit/build passed; normal runner browser walk-through and accessibility evidence still needed for five critical market-readiness journeys |
| P2 | Expanded providers, RADIUS/OLT and wholesale workflows | Local implementations exist for several integrations; distinguish mock coverage from live provider acceptance and defer expansion behind the core safe pilot |

## Owner-only decisions/actions

Do not ask the owner to perform steps that can be tested in code. For go-live,
request only these dependencies, in order:

1. Rotate/revoke potentially exposed database, JWT, payment and messaging
   credentials through their respective provider dashboards; update secrets
   privately, never in chat or Git. Review provider access/activity logs.
   Password/session invalidation and deployment changes require a coordinated
   window. Verify the correct database, create a secure backup, and do not
   remove historical Git commits or invalidate credentials before the plan is
   authorized.
2. Approve a dedicated or demonstrably isolated platform-managed gateway and
   synthetic test workspaces/routers, with a maintenance window for controlled
   integration. Supply secure credentials only through provider secret managers.
3. Verify deployment-specific backups, choose reliable job hosting and approve
   test payment/messaging/transactional email providers or configure existing
   ones. No new paid service has been ordered.
4. Approve staged real-device and provider acceptance before any automated
   traffic control, customer provisioning, billing or write-enabled launch.

Continue fixing reproducible issues in separate branches; update this report
with actual commits, tests and genuinely unresolved decisions. Do not claim that
all roadmap gates are satisfied merely because local build/test checks pass.

## Second-pass hardening (stacked feature branch)

The separate `feature/swiftbridge-overnight-hardening` branch builds on the
managed relay work. It is not a deployment branch.

- Staff recovery now has provider-backed, hashed, expiring, single-use reset
  tokens, session-version revocation, atomic registration/invite acceptance,
  current-password verification for email changes and an honest recovery UI.
  See [staff recovery setup](staff-account-recovery.md). Delivery requires
  operator-configured HTTPS email credentials and a verified sender; no email
  has been sent during development.
- Tenant M-Pesa and SMS credentials no longer silently borrow platform
  credentials. The legacy shared Stripe account and SMS fallback require
  explicit single-workspace designation. SMS adapters use known provider
  destinations, no redirects, and stop on ambiguous delivery to prevent
  duplicate sends. The six SMS provider choices now match backend dispatch.
- STK callback settlement requires independently matched checkout and merchant
  identifiers and provider query confirmation. Unverified C2B receipts are
  held for reconciliation instead of being credited on callback alone. Paid
  and free direct hotspot checkout remains gated until entitlement issuance
  and settlement are integrated and acceptance tested; existing voucher
  workflow is separate. These are deliberate fail-closed controls, not claims
  of completed payment or hotspot provisioning.
- Direct RADIUS/ACS controls are gated in shared cloud/relay deployments;
  an explicitly approved single-workspace self-hosted transport is required.
  Generated ONU command fields are validated. Real device acceptance remains
  outstanding.

### Second-pass verification

| Check | Result |
| --- | --- |
| Frontend unit suites | 64 passed, 26 files |
| Frontend production build | Passed |
| Full backend unit suite | 253 of 273 passed; the same 20 blocked by local disposable MongoDB SIGABRT |
| Provider isolation/verification tests | 8 passed (mocked providers, no live transactions/messages) |
| Python relay/gateway tests | 11 passed |
| API-contract / route classification | 193 paths, 76 mounts, passed |
| Privacy / credential pattern gates | Passed (retention defaults warned) |

Database integration/restore/browser and real provider/device tests are still
release gates. The new recovery integration suite includes registration
rollback, concurrent invite and single-use reset/session revocation scenarios;
run it on the normal runner before deployment. Keep live jobs off until actual
network writes are accepted.

Deployment decisions: configure `PASSWORD_RESET_RESEND_API_KEY`,
`PASSWORD_RESET_FROM_EMAIL`, `PASSWORD_RESET_PUBLIC_BASE_URL` through secure
provider settings only after approval; configure `MPESA_CALLBACK_URL` to the
actual supported HTTPS API callback; use `STRIPE_PLATFORM_TENANT_ID` or
`SMS_ENV_FALLBACK_TENANT_ID` only for intentional single-account legacy
operation. True per-tenant Stripe merchant routing, verified C2B reconciliation,
paid-hotspot entitlement orchestration, and tenant transactional email remain
follow-up work. No changes to live Render, VPS, router, or database were made.

## Third pass: communications and release-gate verification

The [first normal-runner CI result](https://github.com/carlosal10/isp-billing/actions/runs/52012723373)
confirmed **273/273 server unit tests passed** on the second-pass commit.
Database integration passed 42/43 (including staff recovery). The remaining
assertion used a VAT-exclusive expected amount on an invoice defaulting to
VAT-inclusive pricing. The test fixture now explicitly tests both documented
pricing modes without changing the invoice calculation to satisfy a stale
assertion; a new no-database test independently confirms both amounts. Run
the full CI again against this commit.

- Staff compose form now calls the actual email and WhatsApp routes.
  Tenant transactional email uses a fixed HTTPS Resend endpoint with a
  tenant-specific encrypted API key and verified sender. Acceptance (not
  delivery) is shown only after the provider returns a message ID. Arbitrary
  tenant-provided SMTP host connections are not enabled in shared cloud.
- WhatsApp webhook verifies the untouched request bytes and metadata using
  per-workspace configuration, uses atomic expiring message claims to avoid
  duplicate replies, and returns no customer details. Provider setup is in
  the messaging settings UI. See [Meta webhook validation](https://developers.facebook.com/docs/graph-api/webhooks/getting-started).
- Test SMS uses sample data rather than a real subscriber or live payment
  link. Scheduled, campaign and composed SMS template payment references
  no longer fall back to a platform merchant.
- Additional payment rail checkout is sandbox-only with explicit
  `PAYMENT_RAILS_SANDBOX_ENABLED=true`; provider reversal and eTIMS
  submission remain fail-closed until verified reconciliation and
  tax-at-invoice-issuance preserve ledger and provider totals. Calculation
  and existing adapter tests remain available, not a production certification.

Third pass locally: frontend 64/64 and build passed; backend 257/277 passed,
20 blocked by local MongoDB startup, 4 new messaging/rounding tests passed.
The normal runner will exercise the new database duplicate-claim test.
Contract, route classification and credential-pattern audits also passed.
No real payment, email, SMS, webhook, router or tax submission was performed.

## 03:24 EAT continuation: tenant isolation and portal recovery

[Normal-runner CI run 84](https://github.com/carlosal10/isp-billing/actions/runs/52013185682)
on commit `819a2a4` completed successfully: 277/277 backend unit tests,
44/44 database integration tests, 11 Python tests, isolated database
backup/restore verification, 64 frontend unit tests, build and dependency
gate passed. Browser suite completed with 14 clean passes and one portal
enrollment test passing on retry #2; the same flake occurred on run 83.
That is not a clean browser acceptance result.

This continuation separates portal login/setup/verification rate-limit
buckets from staff login; adds an atomic per-subscriber cooldown and active
challenge slot; invalidates superseded codes and rejects PIN reset after the
registered phone changes. It also makes portal UI form updates functional,
validates the returned challenge, and has the browser verify the actual
challenge response rather than merely waiting for the next screen.
The new Mongo integration fixture tests concurrent requests, superseded
codes and phone changes; two new local UI tests pass.

The managed relay SSH test now exercises two independent simulated RouterOS
listeners via the same real SSH/Python gateway and refuses a cross-tenant
selection. A new real-Mongo enrollment fixture tests concurrent unique
address/slot allocation, same-router idempotency, duplicate keys,
cross-tenant rejection, approval and revocation. A gateway hub key or
all-zero public key cannot be used as a new enrollment peer.
The scoped offline nftables policy renderer and tests add a candidate
default-deny isolation policy for a dedicated managed gateway, not the
live wg-easy namespace; users must verify it in an authorized lab before
production. All eight focused managed-relay tests and 13 Python tests pass.
The new database and browser checks will be verified by CI, not claimed
from static inspection. Existing working service remains untouched.

## 03:30 EAT continuation: payment initiation and callback safety

[CI run 85](https://github.com/carlosal10/isp-billing/actions/runs/52031566297)
on commit `a5902a1` passed 277/277 backend unit tests, 46/46 database
integration tests (including the real Mongo concurrent two-tenant allocation
and portal cooldown/phone-change tests), 13 Python tests, and isolated
backup/restore. Frontend 66 unit tests and build passed. Browser run again
had 14 clean passes plus one retry; the new diagnostic located the failure
before submission: the workspace input became empty. Portal setup now
uses native form values, stable keyed fields and an explicit ready state,
instead of controlled state that can overwrite early input.

M-Pesa hardening in this continuation:
- All STK paths normalize both 01xx and 07xx Kenyan mobile numbers. An
  immutable provider-correlation pair cannot be reassigned to another
  tenant/payment. Successful STK query results are accepted only for both
  matching stored provider IDs; callback amount/currency/phone and receipt
  consistency are checked. A claimed callback timestamp cannot extend
  service; the first independently confirmed processing time is preserved.
- A Mongo transaction serializes new STK preparation by workspace,
  customer and plan. Concurrent requests reuse an existing Pending payment
  instead of sending multiple payment prompts. Both provider request IDs
  are persisted with the immutable correlation in a second transaction.
  Provider timeout/ambiguous response or persistence failure returns a
  pending-review warning, not a false success or an automatic retry. A
  pending attempt requires reconciliation; legacy pending attempts may
  need review before the next launch. The accepted query proves checkout
  success, not the claimed receipt identity; provider receipt/statement
  verification and production sandbox acceptance remain release gates.
- No actual payment was made. New focused tests validate provider response
  handling, Kenyan mobile normalization and previously tested isolation
  (14 passed locally); real Mongo CI covers concurrent preparation,
  immutable cross-workspace correlation, amount/phone mismatch, forged
  time and conflicting receipt. Frontend 66 tests and production build
  passed locally. Full normal-runner CI is required before deployment.

No credentials, money movements, live jobs or real router configuration
were touched. These are code-only changes on the overnight feature branch.

## 03:38 EAT continuation: hotspot voucher safety, editing, and offline UI

[CI run 86](https://github.com/carlosal10/isp-billing/actions/runs/52032258755)
on commit `69d1ac4` passed **280/280 backend**, **48/48 database integration**
tests, including immutable STK correlation and atomic concurrent payment
preparation, Python and isolated restore. Frontend 66 unit tests and build
passed. Browser run passed 14 clean tests with one portal enrollment retry;
the input reset remained reproducible. The app shell now waits for auth
bootstrap before rendering routes and the browser waits for the destination
route; the PWA worker never returns cached HTML for failed JavaScript, CSS,
API or cross-origin fetches, and provides an explicit offline page instead
of an old authenticated shell.

- Hotspot plan editor now selects a saved tenant router, supports editing,
  hides shared secrets, validates plan fields, restricts mutations to
  owner/admin, and forbids destructive changes to issued terms or deletion
  of referenced plans. Newly issued vouchers snapshot purchased terms.
- Voucher redemption reserves the voucher and writes a pending access
  record transactionally before external provisioning. It uses an exact
  saved router selector, secure random credentials, RouterOS uptime limit,
  and read-back verification. Only confirmed provisioning and DB
  finalization release the password and mark the voucher/access active.
  Uncertain results are held for operator reconciliation, never auto-retried
  or advertised as connected. Existing vouchers with no router assignment
  need a supervised mapping/migration; no credentials or vouchers were
  changed on real routers. Public redemption/issuance and reseller voucher
  purchases are gated behind `HOTSPOT_VOUCHER_PROVISIONING_ENABLED=true`
  and cannot be enabled in read-only relay mode. Legacy unverified
  confirm/connect endpoints remain disabled.
- The previous successful provider receipt query does not prove receipt
  identity, and the actual customer provisioning/paid hotspot lifecycle
  requires real lab verification. New tests cover uncertain provisioning,
  duplicate claim, purchased term snapshot, mock success and the offline
  cache policies. No actual external writes, messages, charge or router
  session occurred. 67 frontend tests and build passed locally during this
  pass, normal-runner results will determine final acceptance.

Owner acceptance: do not enable the hotspot flag until two isolated test
routers and a synthetic voucher can prove correct router selection, expiry,
revocation and ambiguous-write reconciliation. Do not issue/sell trial
vouchers to real customers beforehand. The current read-only deployment
remains unchanged.

[CI run 87](https://github.com/carlosal10/isp-billing/actions/runs/52032885191) on `64346be` completed: 283/283 backend, 48/48 database integration, 13 Python, isolated restore, 67 frontend tests and build passed. Voucher uncertain-provisioning and frozen-terms regression tests passed on the normal runner. Browser suite still had 14 clean passes and a portal enrollment retry: the workspace value was present after the first fill but disappeared when the account field was filled. The setup form disables autofill on these initial non-credential identity fields and uses distinct native field names; the browser's test logs whether the original input node remains connected if the problem recurs. No test was deleted or weakened. Await the next CI result before claiming a clean browser pass.

[CI run 88](https://github.com/carlosal10/isp-billing/actions/runs/52033312364) on `db739a5` remained green, but the same single browser retry persisted. Root cause investigation found that the **previous customer login route exposes the same visible labels** ('ISP Workspace' and 'Account Number') while the lazy enrollment page loads; the test could fill the previous route and then observe the new page's empty field. Enrollment is now eagerly loaded so that navigation does not keep the previous form behind a lazy suspension. The browser test waits for the exact enrollment heading and new field names before typing, still asserts both entered values and actual HTTP response. Await the next normal-runner result to establish whether the flake is gone.
