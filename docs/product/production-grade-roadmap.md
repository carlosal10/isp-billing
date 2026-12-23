# Production readiness and competitive delivery roadmap

Created 20 December 2026 (Africa/Nairobi). This is an implementation backlog,
not production approval. The market-readiness roadmap remains the product strategy;
this document tracks executable batches and their acceptance evidence.

## Delivery rules

- Deliver complete frontend/backend workflows in small commits and push each batch.
- Record current test results rather than relying on historical passing counts.
- Keep implementation, automated verification, and live acceptance separate.
- Do not change production data, provider accounts, or routers as part of local checks.
- Each batch needs observable acceptance criteria, recovery behaviour, and rollback notes.
- Require the full release pipeline before production promotion. Pushing a branch
  does not authorize changing the production deployment.

## Ordered backlog

| ID | Priority | Work | Acceptance / exit evidence | Status |
| --- | --- | --- | --- | --- |
| F01 | P0 | Restore reproducible local verification | Clean lockfile install; current server/client/build and applicable contract gates recorded | Complete locally; evidence below |
| F02 | P0 | Separate public hotspot and staff administration routes | Direct loads and client-side navigation preserve public links and reach staff setup; payment routes remain isolated | Implemented; 5 routing regressions pass |
| F03 | P0 | Reject unverified tax acknowledgements | Missing live endpoint, rejected result, missing receipt/signature cannot report submission; simulations explicitly identified and excluded from verified counts | Implemented; 7 database-backed tests pass |
| F03b | P0 | Complete tax submission lifecycle | Durable claims, adapter idempotency/status recovery, invoice/ledger and discount/exclusive-price consistency; provider acceptance | Planned; required before live enablement |
| F01a | P0 | Repair blockers exposed by restored checks | API mounts all routes; explicit invoice tax is added unless inclusive pricing is selected | Implemented; 40 integration tests and 250 server tests pass |
| F04 | P0 | Enforce release promotion gates | Full CI required by hosting configuration; failed check blocks release; exact deployed revision verified | Repository gates implemented; live hosting settings/revision acceptance outstanding |
| F05 | P0 | Accept deployed payment-to-access journey | Dedicated subscriber completes payment, activation, expiry, suspension and renewal; interruption/recovery and cleanup verified on supported router/provider | Live acceptance required |
| F06 | P0 | Rehearse production recovery | Off-host backups and separate key recovery; production-sized restore timed; ledger/provider events reconciled; agreed RPO/RTO met | Live acceptance required |
| R01 | P1 | Paginate lists and aggregate dashboard summaries | Bounded customer/payment responses; complete totals independent of list pages; measured query/browser performance at agreed tenant sizes | Planned |
| R02 | P1 | Define API and worker deployment model | Independent worker shutdown/restart; router command ownership, lease recovery, tenant fairness and multi-instance events tested | Planned |
| R03 | P1 | Monitor business outcomes | Alerts for unapplied payments, paid-but-offline customers, stale accounting, old queued work, failed backups and reconciliation exceptions; owners/runbooks assigned | Planned |
| R04 | P1 | Strengthen privileged access and permissions | Staff/platform MFA; finance/support/technician/read-only capability matrix enforced by API and reflected in navigation | Planned |
| R05 | P1 | Complete provider support contracts | Per-provider initiation/callback/settlement/reconciliation/recovery evidence; partial/full refund boundaries published | Planned |
| R06 | P1 | Strengthen API contracts | Operation-level request/response validation; exemptions reviewed; version/deprecation and integration recovery guidance documented | Planned |
| U01 | P1 | Complete customer workspace and activation timeline | Search to diagnosis to recovery without module hunting; timestamps and confirmed vs requested state visible | Planned |
| U02 | P1 | Complete UI recovery and accessibility | Page error recovery, stale/offline state, form preservation, keyboard/mobile/slow-network acceptance across critical journeys | Planned |
| P01 | P1 | Introduce independently billable services | Customer owns multiple service/location subscriptions; plan, expiry, invoice and assignment policies scoped per service; backward-compatible migration | Design required |
| P02 | P1 | Define billing policy | Fixed-duration vs calendar cycles, plan versions, proration, scheduled changes, pauses and charges specified and tested | Design required |
| P03 | P1 | Complete external RADIUS lifecycle | Authorization helpers connected to lifecycle adapter; suspend/resume, CoA, accounting and interruption accepted in lab | Planned |
| P04 | P2 | Expand customer self-service | Statements/receipts, service usage, plan-change requests, ticket replies and outage/activation status | Planned |
| P05 | P2 | Deepen field service and inventory | Technician identity/calendar/checklists/evidence, asset custody and stock movements, offline synchronization | Planned |
| P06 | P2 | Add actionable management reporting | Defined recurring revenue/churn/collections/site metrics; correct period/currency handling; export permissions and reconciliation | Planned |
| P07 | P2 | Improve onboarding and public buying journey | Migration preview/reconciliation, guided setup, supported integrations, trial/pricing/support terms, documentation/status/legal links | Planned |
| P08 | P2 | Expand hotspot and platform operations | Location-specific portal/settings; captive-browser acceptance; tenant lifecycle/quotas/support history | Planned |

## Competitive outcomes

Benchmark workflow outcomes against Splynx, Sonar, VISP and Powerlynx rather than
counting modules. Current vendor capability research is not independent reliability
evidence. Target Kenya/East Africa MikroTik operators first; broaden only after
the supported core is accepted.

Measure payment-confirmation-to-access time, paid-but-offline exceptions, diagnosis
time, onboarding time, migration discrepancies, repeat faults and task completion
on ordinary phones. Establish pilot baselines before publishing numerical promises.

## Verification and rollout

Local: clean install, server/client tests, build, API/role/privacy audits, database
integration, browser journeys and restore checks as applicable. Staging: realistic
data volume, provider sandbox and dedicated router with interruption/recovery.
Production: approved configuration, backups/keys, gated promotion, exact revision
verification, dedicated smoke-test tenant and observed pilot.

Roll back code batches by reverting their commits. Schema changes require a
backward-compatible deployment plan; external submissions require provider status
reconciliation, not blind retries. Preserve financial evidence during recovery.

## Batch evidence

- Initial inspection: branch starts from `102ad50`, matching `origin/main`.
- Initial local checks were blocked by missing installed dependencies; this is an
  environment limitation, not evidence that application assertions fail.
- API mount audit passed with 183 documented paths, 74 mounts and 26 exemptions;
  it does not establish operation/schema correctness.
- No production account, database or router has been exercised for this roadmap.
- F02: `/network/hotspot` is the staff route; existing public URLs are preserved.
  One BrowserRouter and reactive location selection cover direct entry and
  client-side transitions. `npm test -- src/App.test.jsx`: 5 tests passed.
- F03: simulations use their own status and summary count; live acknowledgements
  require explicit success, receipt and signature. Missing endpoints cannot fall
  back to sandbox. Sequential confirmed replay is rejected. Seven tests passed
  with cached MongoDB 8.2.6. See `docs/runbooks/tax-submission.md` for the adapter
  contract, historical records, rollback and remaining lifecycle gates.
- F01a: corrected nine route imports of the function-exported role middleware;
  the mounted API previously failed at startup. Invoice pricing now defaults to
  additive explicit tax; inclusive prices require their existing explicit mode.
  Three model regressions cover repeated validation, balances and untaxed totals.
  Current full server suite: 250 passed; database integration suite: 40 passed.
- Browser acceptance now builds current source against local `/api` before
  disposable staging, avoiding stale builds and developer API URL overrides.
- Clean install: `MONGOMS_DISABLE_POSTINSTALL=1 npm ci --offline` with the existing
  npm cache installed 350 packages. Cached MongoDB 8.2.6 avoids downloading an
  unrelated default version. Process-scoped binary/TEMP overrides stay local.
- Repeated verification after installation: `npm run ci:server` passed (250
  tests plus environment/API/role/privacy gates); frontend 63 tests passed;
  disposable restore passed for 15 collections with KES debit/credit 5000/5000.
- Browser suite includes a real staff hotspot navigation/reload/public-portal
  regression in addition to the five component-level routing regressions.
- Final browser acceptance: 16 tests passed in installed Edge against disposable
  local staging, including responsive/accessibility workflows at 360, 768, 1024,
  1440 and 1920px. The launcher rebuilt the current frontend with `/api`.
- API contract audit: 183 paths / 74 mounts / 26 exemptions; route policy audit:
  all 74 mounts classified and 47 module policies checked. These are baseline
  gates, not complete operation-contract or production-security certification.
- Secret-pattern check passed after refreshing tracked build assets (709 files;
  high-confidence patterns only). Git whitespace checks passed.
- Implementation and generated assets are committed on
  `timon/production-readiness-foundation`. GitHub DNS failures interrupted early
  pushes; connectivity recovered and the remote branch was verified through
  `6eb4fc9` before this final evidence update. No merge or production rollout was
  performed. Next work: F03b tax lifecycle and F04 release promotion, followed by
  R01 bounded list/dashboard APIs; F05/F06 require deployment-specific acceptance.

## 21 December 2026: deployment and release gate batch

- The supplied Render log matches the function-import defect still present on
  `origin/main` at `102ad50`. Foundation commit `68687af` already fixes all nine
  imports on the published working branch. Successful builds did not prove API
  startup, and the logged Yarn install did not follow the committed npm lock.
- npm is declared in package metadata and enforced by a preinstall guard. Keep
  `package-lock.json`. No dependency versions were upgraded in this batch.
- `verify:startup` imports the actual API without listening, connecting MongoDB
  or running jobs. The Blueprint's API build uses a production-only install and
  this check. Invalid required configuration now throws before route imports;
  production JWT secrets shorter than 32 characters are rejected.
- Both Blueprint services request Node 22 and CI-gated deployment. The manual
  workflow reuses the full CI workflow, restricts deployment to main and a
  production environment, and pins its request to the verified commit. Actual
  hosting synchronization and environment protections require separate acceptance.
- CI now runs on working branches too and pins disposable MongoDB to 8.2.6,
  skipping the unrelated install-time binary download.
- Local verification: server CI passed with 257 tests. Fourteen focused tests
  cover environment policy, real production imports, npm enforcement and pinned
  deploy requests. An isolated `npm ci --omit=dev` installed 202 packages and
  successfully imported the production API without Vitest or MongoMemoryServer.
- Production secret values were not read, generated, replaced or published.
  The deployment runbook describes restoring existing encryption keys, JWT
  session invalidation and correcting manually configured Render settings.

## 23 December 2026: CI recovery and dependency maintenance

- The first Linux client run passed 15 browser journeys and exposed a portal
  enrollment failure. Its saved snapshot showed the workspace field empty after
  account entry. PortalSetup now uses functional state updates so batched edits
  preserve workspace/account and code/PIN values. A regression fails on the old
  updater and passes on the replacement. The browser scenario also asserts the
  challenge HTTP status and response shape for actionable failure evidence.
- Dependency advisories updated since the prior baseline blocked the next CI
  audit. Maintained fixes were selected without `npm audit fix --force` or a
  cross-major transitive override:

| Dependency | Previous resolved copy | Replacement | Scope |
| --- | --- | --- | --- |
| axios | 1.20.0 | 1.21.0 | Browser API client and backend provider requests |
| jsdom / parse5 | 26.1.0 / 7.3.0 | 27.4.0 / 8.1.1 | Frontend test environment; omitted from production API install |
| semver | 6.3.1 and 7.8.5 | 6.3.2 and 7.8.6 | Babel tooling and runtime/test transitive dependencies; existing major lines retained |

Advisory sources: [Axios GHSA-6746-99mh-37fc](https://github.com/advisories/GHSA-6746-99mh-37fc),
[parse5 GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84),
and [semver GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).

- A clean disposable checkout passed the dependency audit with zero reported
  vulnerabilities, 257 server tests, 40 integration tests, 64 frontend tests and
  the production build. Focused isolated before/after probes exercised the
  affected Axios cleanup and HTML parsing boundaries alongside ordinary inputs;
  these establish library behaviour, not production attack-path reachability.
- The DOM upgrade required a focused async test lookup for the platform queue's
  claim button; visibility, action and API assertions remain in place.
- All resolved dependency downloads remain on the npm registry. Package and
  lockfile changes stay together; CI's dependency gate remains enabled.
- PR #19 contains the branch work and its current remote CI evidence. This is a
  checkout repair; production acceptance still requires the corrected revision,
  Render settings and original encryption keyring described in the runbook.
