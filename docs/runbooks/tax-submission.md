# Tax submission acknowledgement and reconciliation boundary

The public submission route remains deliberately **disabled (HTTP 503)**. No
production HTTP adapter is wired. This candidate is an internal lifecycle
safeguard, not provider certification or authorization to submit financial records.

## Normalized adapter response

Live configuration requires explicit OSCU/VSCU HTTPS endpoint and injected adapter.
A successful response requires `resultCd: "000"`, a nonempty bounded receipt
number (`data.rcptNo` or `cuInvoiceNumber`, never SBX) and signature
(`data.rcptSign` or `receiptSignature`). HTTP success alone is insufficient.
No QR URL is generated or trusted without a verified adapter contract.

The adapter receives a deterministic per-tenant/invoice `Idempotency-Key` and
abort signal. The provider must independently confirm how it honors the key,
how status lookup works, and how to distinguish failed requests from previously
accepted submissions. A real adapter must honor the timeout and restrict egress,
block redirects and enforce trusted endpoint policies. This candidate includes
no implicit network transport and makes no upstream deduplication claim.

## Financial snapshot and simulation

Only a reconciled issued, undiscounted KES invoice with a positive VAT rate,
matching supplier PIN, exact line arithmetic and stored subtotal/tax/total is
eligible. Inclusive and exclusive line prices must sum exactly to stored net,
tax and gross figures. Unsupported categories, discounts, rounding differences,
drafts and voids fail closed rather than guessing tax mappings. The current
tenant rate must never change the historic invoice. Supplier and buyer PINs
come from the invoice snapshot; buyer name and branch identity remain
issuance-evidence gates.

Simulation writes only explicit local SBX metadata, no provider signature,
timestamp or receipt URL. Neither simulation nor live acknowledgement rewrites
financial fields, or updates balances, payment allocations or ledger entries.
Historical real receipts, failed attempts and durable claims cannot be
overwritten by simulation or another live attempt.

## Durable claim and failure recovery

Before an adapter call, an atomic per-invoice claim with majority/journal write
concern records claim identity, timestamp, deterministic idempotency key and
payload digest. It never stores credentials or raw provider responses. A
concurrent claimant loses the compare-and-set; exact issued snapshot and
timestamp are rechecked when persisting acknowledgement.

Transport failure, malformed acknowledgement, business rejection or uncertain
persistence leaves `reconciliation_required` or the durable `submitting` claim;
neither may be retried automatically, regardless of age. If the invoice changes
during the call, retain valid acknowledgement evidence for reconciliation rather
than certifying the altered invoice. If persistence fails, do not retry the
provider; verify receipt status and ledger first.

The VAT summary distinguishes simulated, in-flight, reconciliation-required and
legacy unverified records. Only new claimed submissions with persisted
acknowledgement evidence count as submitted under this adapter boundary; this is
not legal receipt certification. Historical records remain unchanged; drafts and
voids are omitted from current issued-invoice totals.

## Outstanding release gates

- Verify tax-at-issuance ledger reconciliation and immutable tax/supplier/buyer
  identity through issuance, payment, adjustment, credit and void paths.
- Obtain genuine sandbox acceptance for the actual provider and agree tax
  category, rounding, discount, payment code, item classification, branch and
  receipt/QR mappings.
- Verify upstream idempotency, status lookup, cancellation and controlled manual
  reconciliation/audit workflow. Never attempt a real submission as a test.
- Establish trusted endpoint/private egress policy and credential controls.
- Keep the HTTP route disabled until these gates, recovery and release checks
  are independently verified and explicitly approved.
- Keep additive claim states/fields readable on rollback. Never revert to a
  service which bypasses claims or manually reset a claim without verifying
  acceptance with the provider.

## Verification

The following tests are code-only, synthetic and no provider is contacted:

- `node --test server/tests/etimsClaimService.test.js server/tests/etimsPayload.test.js server/tests/etimsRouteGate.test.js server/tests/invoiceTax.test.js server/tests/deploymentStartup.test.js`
  covers immutable issued payload, mocked claim/persistence failure and actual
  application HTTP route with fixture staff identity, role and scope enforcement.
- `node --test server/tests/kraTaxCompliance.test.js` uses disposable MongoDB and
  injected fixture responses for the actual database compare-and-set,
  concurrency, replay, failure and summary regression. Require this test and
  full CI before promotion.
