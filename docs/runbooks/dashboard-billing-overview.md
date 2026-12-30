# Tenant dashboard bounded reads (R01)

Candidate reconstructed on bed06a94; no production access or mutations.

The dashboard no longer downloads full /customers and /payments lists. GET /stats/billing-overview supplies complete tenant counts, stored expiry dates (25-row pages, expiry then ObjectId), last financially applied payment dates only for page rows, and 14 UTC calendar days of currently financially applied KES receipts. Excludes pending, reversed, refunded, chargeback, deleted, non-KES and undated payments. This is not a net ledger statement. Archived/anonymized records are excluded from operational expiry lists. Missing values are unknown.

POST /stats/session-customers is read-only, up to 50 observed identities per batch. Exact account number, historical alias and static IP only; ambiguous matches are unknown rather than guessed. Minimal metadata, current actions use raw observed account and selected router, live sessions remain visible if enrichment fails. Existing directory pagination unchanged. Tenant and router changes remount dashboard state and abort outstanding work. Billing page cap 10,000 with truthful total and query timeout five seconds.

Release gates: four additive indexes, customers tenantId_1_expiryDate_1__id_1 and tenantId_1_accountAliases_1; payments tenantId_1_customer_1_financialAppliedAt_-1 and tenantId_1_currency_1_financialAppliedAt_1. Mongoose may build on startup. Verify index availability, query plans, database resource headroom and representative tenant size before rollout. Backend first, confirm reads and tenant isolation, then frontend. No billing migration. Roll back code if needed; do not drop additive indexes merely to roll back UI. Synthetic tests only before explicit owner deployment approval.
