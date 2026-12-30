# Service delivery and accounting health (R03/U01)

Operations > Operations Health is a tenant owner/admin, request-time read-only
briefing. It does not activate any job, send notifications, alter entitlement,
kick a connection, or retry a payment. Platform job configuration remains
platform-owner controlled. No subscriber details are returned by the new blocks.

## Interpret the two new blocks

**Service delivery** considers unreleased managed assignments where billing
allows access and neither manual suspension nor FUP blocking is requested, and
desired state is present. Billing allowed is a stored access-policy state, not
evidence of full verified payment. Last confirmed present/restricted is the
last provisioning observation with a recorded non-future timestamp. It is not
a live session or internet reachability test and may be stale. Missing or
erroneous observation is unconfirmed, not disconnected. Unlinked accounts do
not contribute to these counts. A zero count is not a clean bill of health for
all subscribers.

**Access/network queue** counts pending/processing records due strictly more
than ten minutes ago without a current lease; a future retry or current lease
is not overdue. Failed access sync and failed/dead-letter network work are
separate counts of retained records, not distinct customers; old errors may be
superseded. These observations are evaluated on request, not continuous alerts.

**RADIUS accounting** counts retained session snapshots across this ISP:
an active snapshot is fresh when its latest event was received for an event
timestamp within the last 15 minutes (inclusive), stale when older, and unknown
when missing, invalid, or future-dated. No records or no fresh active snapshots
does not establish an outage. Locally authenticated accounts may lack accounting
coverage entirely. No inference of zero usage or full service coverage is made.

## Triage

| Signal | Owner | Safe next check |
| --- | --- | --- |
| Allowed but last confirmed restricted, or unconfirmed | ISP owner/admin | Customers > Subscriber connectivity. Compare desired and last observed states; confirm invoice settlement/entitlement in Finance > Reconciliation and check for intentional manual/FUP restriction. Only then use an approved, assignment-scoped reconciliation. |
| Old access/network work or failures | ISP owner plus platform operator | Check the affected assignment's current state and latest operation; inspect authorized scheduler readiness, router management reachability, and scoped worker logs. Do not enable all workers or blindly replay historical work. |
| Stale/unknown active accounting | ISP owner plus platform gateway operator | Compare RouterOS active session list, interim interval, private receiver/worker health and spool pending/blocked counts; follow [always-on RADIUS accounting](always-on-radius-accounting.md). Never disconnect all customers or enforce FUP based on incomplete coverage. |

Refresh after the approved recovery operation and confirm both the current
assignment state and actual customer service where appropriate. Never invent a
payment record to restore access. For a production incident preserve logs and
evidence; prefer a targeted recovery and existing documented rollback.

Out of scope: verified paid-customer live-connectivity reconciliation, migration
of existing customers to RADIUS, full accounting coverage, notification delivery,
backup alerts, auto-remediation or new background scheduling.

### Performance and rollout gate

The new aggregations first match the tenant, then return counts only. Existing
tenant-leading indexes cover assignments and outbox records, and RADIUS session
records have a tenant-leading session index. Counting a sufficiently large
tenant still scans matching records; the new queries have a five-second
server-side database execution limit per aggregation. A timeout makes the
briefing unavailable, not zero or healthy. Verify index presence and query
latency in a representative approved staging database before release; do not
create or alter indexes on the live database merely to diagnose this screen.

## Access work diagnostics

An owner or admin can open **Review access work** on Operations Health only
when needed. Choose access synchronization or network operations, then
overdue (>10 minutes), failed or all unresolved. Each page contains at most
25 work records in the UI (50 maximum API); ID-keyset pages are ordered by
record insertion ID rather than due time. Counts are work records, never
distinct customers. Observe the generated timestamp and refresh before acting;
pages are not a transactional snapshot.

An expired lease is different from a valid active lease, missing lease or
invalid timestamp. The overview and overdue filter share the same threshold:
pending/processing, due strictly earlier than ten minutes, no current lease.
An unknown schedule must be checked rather than assumed ready, and a scheduled
retry is not evidence that a worker is running. A failed row may be historical
or superseded. No names, phone numbers, raw errors, lease tokens, credentials,
idempotency keys, or operation payloads are returned. An exact non-anonymized
customer link permits reviewing the existing activation timeline. Network
assignment confirmation is shown only with an exact tenant/customer/router
match and non-future timestamp; this is not a live connection test.

There is no retry, queue replay, payment mutation, job enabling, or router
command in this view. Review current billing/assignment state and consult
the authorized platform operator before separately approving any recovery.
Do not treat missing records, timeouts, or unavailable references as healthy.

**Required index rollout gate:** the new keyset query explicitly hints
`{ tenantId: 1, _id: 1 }` on both AccessOutbox and NetworkOperation.
The source declares these additive non-unique indexes; they must exist on
the approved database before the review becomes available. Check index
readiness and representative latency in staging. App startup may create
declared indexes automatically, so obtain explicit owner approval before
production deployment/index creation. A missing index or a five-second
database timeout fails closed (unavailable) rather than scanning across
tenants or fabricating a zero result. Related rows are fetched only by
the bounded page's exact reference IDs and tenant.
