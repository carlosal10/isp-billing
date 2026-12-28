# SwiftBridge combined release candidate — 2026-12-28

## Scope

This isolated branch reconciles the tested overnight hardening branch
(`f27708da`, based on the live staging revision `d2b519a9`) with draft PR #19
(`b8db55d`, based on main). Do not merge or deploy automatically.

- Keep the database-scoped managed relay, read-only staging guard, background
  job isolation, secret checks, and overnight security changes.
- Incorporate explicit production configuration validation, startup import
  checks, CI-gated deploy hooks, public/staff hotspot route separation and
  reliable browser acceptance flows. Keep the stronger challenge-response
  validation and independently test both enrollment and verification fields.
- Preserve the disabled live eTIMS route pending provider and ledger acceptance.
  Audit older taxable invoices with absent or ambiguous pricing mode before
  enabling billing writes; the candidate changes the default for new invoices.
- The login status now distinguishes an unavailable API from an unhealthy
  response and offers a retry without resubmitting credentials.

## Live fallback baseline

As observed following the database-user and JWT-secret rotations:
- Render backend service: `srv-d466joripnbc73bikam0`.
- Healthy deploy: `dep-dcp5vqui0phs73bv5rt0`, commit
  `d2b519a9b1d5bbaf885ec380dfb51d25b064bbf5`.
- `/ready`: database connected, jobs disabled. Preserve current encrypted
  configuration keyring, scoped Mongo login, JWT signing secret, CORS origins,
  and restricted SSH relay settings.

Use the post-rotation deploy as a rollback candidate only if Render still
lists it as eligible. Render rollback can restore the target deploy's
service-local environment variables and secret files; rolling back to an
older deploy can reinstate retired credentials. Rebuild the pinned known-good
revision with today's saved security configuration if the safe artifact has
expired. See https://render.com/docs/rollbacks. Do not reapply a blueprint or
enable background jobs as part of a code-only rollback.

## Release gates

1. Both full CI jobs pass on the exact combined commit (including disposable
   Mongo integration, backup/restore, browser accessibility, and dependency
   audit). Local sandbox MongoDB process aborts are not a substitute for
   passing CI.
2. Verify the hosted service and custom domain, preserve the safe rollback
   baseline, and obtain owner approval for a staging-only cutover. Existing
   gateway remains isolated; never overwrite wg-easy peers.
3. A separate two-router/tenant pilot must verify identity, tenant isolation,
   router writes, rollback, and enforcement before jobs are enabled.
4. Real payment, messaging and eTIMS provider acceptance remain explicit
   gates. No production provider calls or billing jobs run during CI.
5. The Atlas open-IP setting is intentionally unchanged by owner decision.
   Do not tighten it without approval and verified dependent application and
   workstation access requirements.
