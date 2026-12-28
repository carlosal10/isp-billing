# Tax submission acknowledgement boundary

## Supported adapter response

Non-sandbox submissions require a configured endpoint and an acknowledgement with
`resultCd: "000"`, a nonempty receipt number (`data.rcptNo` or
`cuInvoiceNumber`), and a nonempty signature (`data.rcptSign` or
`receiptSignature`). Receipt numbers may be strings or positive safe integers.
An HTTP success response alone is insufficient. An adapter using another response
format must normalize to this contract before enabling live submissions.

This validation is not tax-provider certification. Validate the intended adapter
and its business acceptance semantics with the provider before production use.

## Sandbox and historical records

Sandbox mode performs a local simulation, returns `simulated: true`, and persists
`etims.status = simulated` with an `SBX-` identifier. It creates no provider receipt,
QR verification URL or submission timestamp. Simulations still exercise the
existing invoice tax calculations; use sandbox tenants and disposable invoices.

VAT summaries expose `etimsSimulatedCount` separately. Simulated invoices are not
counted in `etimsSubmittedCount`; they remain in the not-verified/pending count.
Historical `submitted` records with `SBX-` identifiers are also excluded without
rewriting historical data. Historical generated `CU-` receipts and all older live
submissions require provider reconciliation; this change does not certify them.

## Failure and recovery

A missing live endpoint fails before a request is sent. Business rejection,
malformed response, missing receipt/signature or transport failure does not save
new submission state or tax values. No fake live receipt is generated.

After a timeout or incomplete acknowledgement, check the provider's records using
the invoice reference before attempting another submission. The provider may have
accepted the request even if the local response was lost. Confirmed submissions
reject sequential resubmission with HTTP 409.

Concurrent requests and accepted-but-not-persisted responses still require durable
submission claims, adapter idempotency and a status-reconciliation workflow before
the full submission lifecycle can be considered production accepted. Invoice tax
and ledger consistency, discounts, exclusive pricing, and repeated simulation are
separate release gates. Do not enable live submission on the basis of this patch.

## Deployment and rollback

Deploy the schema that accepts `simulated` before enabling the changed service.
There is no automatic database backfill. Retain the additive enum value when
rolling back service code so new records remain readable/saveable. Never convert
simulations to `submitted` to satisfy an older schema. Reconcile external receipts
before any rollback/retry that could repeat a provider operation.

## Local verification

`node --test server/tests/kraTaxCompliance.test.js` covers sandbox separation,
missing endpoints, rejection/malformed acknowledgements, absent receipt evidence,
transport failure, valid acknowledgement, sequential replay and historical sandbox
counts. Tests use disposable MongoDB and injected HTTP responses, never a live
provider account.
