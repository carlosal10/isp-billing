# Customer activation timeline (U01)

Open Customers > View customer as a tenant owner or admin, or open a customer
from the dashboard. The activation timeline is a read-only diagnostic view;
Refresh timeline re-reads the selected customer's records by immutable customer
ID under the authorized tenant, not an account-number or router alias search.

1. **Billing and entitlement.** Stored billing status and expiry are distinct
   from verified financial coverage. The same settled-invoice entitlement
   calculation that powers billing activation is used without writing billing
   data: a positive invoice must be fully covered by valid applied allocations.
   Credits can contribute. A paid invoice flag alone is insufficient. If
   verified coverage and stored billing access disagree, review Finance >
   Reconciliation and the referenced entitled invoice before any recovery.
2. **Current managed services.** Compare manual intent, billing policy, fair
   usage, requested provisioning and last recorded/confirmed state. A missing
   valid confirmation timestamp is unverified even if the observation says
   present. A present confirmation records provisioning, not a live connection.
   If there are no managed assignments, unlinked service remains unverified.
3. **Access synchronization and recent network work.** Inspect status, last
   update, completion, next attempt and assignment ID. Completion of older
   work does not establish present access. Latest 10 invoices and operations
   are shown, with an overflow note; no history is fabricated. Raw provider
   errors, payment instrument details, credentials and desired-state payloads
   are omitted.
4. Correct the real problem using authorized billing or subscriber workflows,
   then refresh and confirm the service. Do not create duplicate payments,
   blindly replay old work, or enable global background jobs just to restore
   one customer.

The endpoint is owner/admin-only and refuses anonymized records. These
observations are separate database reads (not a transactionally consistent
snapshot or an immutable audit history). An intervening payment or network
event can change the results; refresh before acting. This does not add
notifications, check live connectivity, migrate accounts, or mutate any record.

### Performance and rollout gate

Recent invoice/assignment/operation queries return no more than 11 records each
(10 plus overflow detection) and use a five-second database execution limit.
Canonical entitlement verification intentionally considers all eligible settled
history for that one customer; truncation could wrongly classify a paid
subscription. Its diagnostic reads use the same per-query limit, including plan
population, without changing the normal billing mutation path. A timeout yields
an unavailable diagnostic, not a false inactive or unpaid state. Check index
coverage and query duration against representative approved staging data,
especially assignment/operation histories and long-lived billing accounts.
