# Deployment Runbook

This repository is now structured for a two-service production topology:

- `isp-billing-api`: Node/Express API, Socket.IO terminal namespace, schedulers, jobs, payment callbacks, and MongoDB access.
- `isp-billing-client`: static React client built from `src/` and served from `build/`.

## Required Checks Before Deploy

Run these locally or in CI before promoting a build:

```powershell
npm ci
npm run env:check
npm run verify:startup
npm run api:contract:audit
npm run security:routes:audit
npm run privacy:policy:audit
npm run test:server
npm test
npm run build
```

For database-affecting releases, also run:

```powershell
npm run backup:mongo:plan -- --label pre-release
npm run privacy:retention:plan
npm run migrate:status
npm run db:indexes:audit
npm run secrets:encrypt:plan
```

## Health Endpoints

- `/health`: liveness check. Use this for basic platform health checks.
- `/ready`: readiness check. This returns `503` until MongoDB is connected and while the process is draining after `SIGTERM`.
- `/api/health`: public API liveness alias.
- `/metrics`: Prometheus-style process-local HTTP metrics. In production, set `METRICS_TOKEN` and scrape with `Authorization: Bearer <token>` or `X-Metrics-Token`.

## Render Blueprint

The root `render.yaml` defines both the API and static client. Configure secrets in Render rather than committing them:

- `MONGO_URI`
- `JWT_SECRET`
- `DATA_ENCRYPTION_KEY`: a base64-encoded 32-byte AES key used to protect router, payment-provider, and SMS credentials at rest.
- `DATA_ENCRYPTION_ACTIVE_KEY_ID`: key identifier written into new ciphertext; defaults to `primary`.
- `JWT_ISSUER` if the default `swiftbridge-api` issuer is not suitable. Keep it stable across API instances.
- `PLATFORM_BOOTSTRAP_TOKEN` during first-time platform setup. Use at least 32 random characters and remove it after creating the first platform administrator.
- M-Pesa, Stripe, PayPal, and SMS provider secrets as needed
- `CLIENT_URL` and `CLIENT_ORIGINS`
- `REACT_APP_API_URL` for the static client build
- `METRICS_TOKEN` if external monitoring scrapes `/metrics`
- `SHUTDOWN_TIMEOUT_MS` to tune graceful drain timeout, default `10000`

Keep `SERVE_CLIENT=false` when the frontend is deployed as a separate static service.

## Recovery from the 21 December startup failure

The `requireRole is not a function` stack in `subscriberImport.js` is caused by
destructuring a module that exports a function. Commit `68687af` fixes all nine
affected route imports. Deploy a revision containing that fix; rebuilding the
older `main` revision repeats the crash. Confirm the service's linked branch and
full deployment commit instead of treating a successful build as a working API.

The reported Yarn 1.22 installation also differs from this repository's npm
lockfile and Blueprint. Keep `package-lock.json`; do not remove it to suppress
Yarn's warning. The repository declares npm and rejects other package managers
at install time. Yarn without its own lock resolved newer dependencies than the
tested lock, including jest-dom 6.10.0 rather than the locked 6.8.0. Deprecation
and peer warnings are maintenance work; they did not cause this import exception.

For an existing manually configured Render service, verify settings in the
dashboard even after editing `render.yaml`: a repository file does not itself
prove that the service is Blueprint-managed or that its settings were synced.

| Setting | API | Static client |
| --- | --- | --- |
| Root directory | Repository root | Repository root |
| Build command | `npm ci --omit=dev && npm run verify:startup` | `npm ci && npm run build` |
| Start / publish | `npm run start:server` | `build` |
| Runtime | Node 22 (reference CI runtime) | Node 22 |
| Auto deploy | After CI Checks Pass | After CI Checks Pass |
| Revision | Approved commit containing the startup fixes | Matching approved client revision |

The API build intentionally omits test/build development packages. The startup
check imports the actual application and every mounted route without connecting
MongoDB, listening on a port or executing jobs. It validates configuration before
imports. Keep full dependency installation in CI and client builds.

Production now refuses invalid required configuration instead of printing errors
as warnings and continuing. Set `NODE_ENV=production`, the replica-set database
URI, a JWT secret of at least 32 characters, and a valid data-encryption keyring.
Use independent randomly generated secrets. For a new installation only, generate
each secret locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`
and store it in the service's secret settings, never Git or chat.

If encrypted records already exist, restore the original key and key ID from the
secret manager/backup. A replacement key cannot decrypt those records. Rotate
only with both keys present and the documented migration. Replacing the JWT
secret invalidates existing JWTs and requires users to sign in again. Never
relax production validation to mask missing secrets.

After applying the correct revision, npm settings and secrets, deploy and check
`/health`, `/ready` and `npm run verify:deployment` against the expected full SHA.
Only then exercise a dedicated test tenant. No live deployment is implied by the
local startup smoke check.

Tenant, platform-admin, and customer-portal access tokens use distinct JWT audiences. Deploying the strict-realm release invalidates older access tokens that did not carry an audience and issuer; active staff can recover through refresh, while platform and portal users must sign in again.

Tenant refresh tokens are single-use. New tokens are stored as one-way SHA-256 digests, and each successful refresh atomically revokes the presented token before issuing its replacement. Clients must persist the rotated `refreshToken` returned by `/api/auth/refresh`. A replayed, expired, logged-out, or already rotated token receives `401 Invalid refresh`. Legacy plaintext refresh-token records remain readable only until their first rotation, logout, or expiry.

Customer portal sign-in requires a PIN. A bounded one-time SMS challenge establishes or resets a PIN; contact details alone do not authenticate a customer.

The first platform administrator can be created only while no platform administrator exists and must send `X-Platform-Bootstrap-Token` matching `PLATFORM_BOOTSTRAP_TOKEN`. The first account is always a super administrator. After bootstrap, only an authenticated super administrator can create another platform administrator.

For key rotation, set `DATA_ENCRYPTION_KEYS` to a JSON object that contains both the old and new base64 keys, set `DATA_ENCRYPTION_ACTIVE_KEY_ID` to the new key ID, deploy, and run the credential-encryption migration with `--rotate`. Keep the old key available until the migration and a full credential verification pass have completed.

After first configuring `DATA_ENCRYPTION_KEY`, run `npm run secrets:encrypt:plan`, create a database backup, and run `npm run secrets:encrypt`. The migration encrypts existing payment-provider, SMS-provider, and MikroTik passwords in place. It is idempotent: already encrypted values are skipped unless the rotation command is used.

## GitHub Actions

Platform administrator authorization now reads the current account on every request. Set `isActive: false` or `revokedAt` to disable access; increment `sessionVersion` to invalidate existing tokens while retaining the account. Newly issued tokens carry that version. Super-administrator demotion takes effect immediately.

Integration clients must send `x-api-key`; query-string API keys are no longer accepted. Paylink status polling must include the original valid paylink token along with `paymentId`. The bundled client does so automatically.

Uncorrelated M-Pesa STK callbacks remain unmatched until an operator resolves them within the correct tenant. C2B accounts must belong to the configured shortcode tenant. Verify existing shortcode mappings and STK correlation persistence in staging before deployment.

- `CI`: validates env, API, route-security, and privacy-policy contracts; imports the real API; runs server/database integration/client/browser and restore checks; builds the client; and checks dependencies/secrets. It runs on main, timon branches and pull requests, and is reusable by manual deployment.
- `CodeQL Advanced`: scans JavaScript and GitHub Actions.
- `Deploy Client To GitHub Pages`: publishes the built `build/` directory only.
- `Render Deploy Hook`: manually dispatched, reuses the complete CI workflow, and can request deployment only from main with `RENDER_DEPLOY_ENABLED=true`. Configure protection for the GitHub `production` environment. A missing/invalid hook fails rather than silently succeeding; the request pins the exact verified `GITHUB_SHA`.

The Blueprint uses `autoDeployTrigger: checksPass`; sync it or select **After CI
Checks Pass** on existing services. Verify actual hosting settings and repository
branch protections before marking the release gate operational. Render deploy
hooks with an explicit `ref` disable automatic deployments; after a deliberate
pinned/manual release, review the service's automatic deployment setting before
expecting subsequent CI-gated releases.

References: [Render Blueprint deploy triggers](https://render.com/docs/blueprint-spec),
[deploy hooks and pinned commits](https://render.com/docs/deploy-hooks), and
[Node version precedence](https://render.com/docs/node-version).

## API Contract Gate

`npm run api:contract:audit` compares mounted Express API surfaces against `docs/openapi.yaml`. A route is release-safe only when it is documented or explicitly exempted with a reason in `server/services/apiContractService.js`. This keeps new routes from slipping into production without either customer-facing documentation or an intentional internal/legacy classification.

## Route Security Gate

`npm run security:routes:audit` classifies every literal Express mount in `server/App.js` as public, tenant-authenticated, user-authenticated, platform-admin, metrics-token, provider-callback, API-key, or route-managed auth. It also checks sensitive route modules for expected role/API-key/portal guard snippets. New public or route-managed surfaces should be added deliberately to `server/services/routeSecurityAuditService.js` with a reason.

## Privacy Policy Gate

`npm run privacy:policy:audit` validates retention controls for audit logs, message deliveries, gateway events, platform gateway-event actions, and scheduler history. Missing values use safe defaults and emit warnings; invalid or out-of-bounds values fail the release gate. `npm run privacy:retention:plan` previews cleanup eligibility before any write-mode retention run.

## Release Sequence

1. Run CI and confirm all checks pass.
2. Create a fresh MongoDB backup.
3. Deploy the API.
4. Confirm `/health` and `/ready`.
5. Run `npm run migrate:status` and any required migration with explicit `--write`.
6. Deploy the client.
7. Smoke-test login, tenant selection, invoices, payments, jobs, and customer portal pay flow.

## Runtime Shutdown

The API installs `SIGTERM` and `SIGINT` handlers. On shutdown it stops accepting HTTP/WebSocket traffic, closes the MikroTik connection pool, disconnects MongoDB, and then exits. This gives deployment platforms time to drain traffic cleanly instead of terminating the process mid-request.
