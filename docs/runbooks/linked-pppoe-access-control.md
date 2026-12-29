# Controlled linked PPPoE billing enforcement

Default: **off**. Static SSH relay and global jobs remain read-only/disabled. The accounting gateway is independent.

Set `WG_LINKED_PPP_CONTROL_ROUTES_JSON` only after a hardware acceptance test and explicit operator approval. Its entries are exact tenant/router IDs already present in the static relay mapping; optional `existingAssignmentIds` must be reviewed individually (never bulk approve). Example schema: array of objects with tenantId, routerId and optional existingAssignmentIds (24-character database IDs). Keep `WG_RELAY_ENABLED=true`, static mode and `JOBS_ENABLED=false`.

Only new explicitly linked local PPPoE accounts on approved routes and explicitly approved older assignments are eligible. The existing account's exact saved RouterOS ID, ownership comment and PPPoE service type must match. The capability permits only restricted secret comment/disabled updates and exact active-session removal. No add/remove secret, password changes, terminal commands, cross-router processing, FUP or other scheduled jobs. RouterOS must permit those writes through the private API; do not expose the API publicly.

After link commit the service tries the exact queued operation immediately and reports whether RouterOS confirmed it. If the router is unreachable, the link remains saved/pending with an explicit warning. The scoped recovery loop retries due changes while the backend runs. Financial settlement recomputes entitlement and queues the latest state within the transaction. Manual suspension remains independent. An API service that sleeps cannot guarantee expiry enforcement while asleep; use always-on execution before production-wide activation.

Acceptance: on the isolated Tenda local PPPoE account, verify initial connectivity, link without payment, confirm secret disabled and PPPoE session absent, record a legitimate test payment in an isolated tenant/database, verify secret enabled and reconnect. Verify other PPPoE sessions unaffected, then test failed transport and retry. Do not test by disconnecting a paying customer. Do not activate before assessing existing queue, router API permissions, and user approval.

Emergency stop: remove the opt-in variable and redeploy current code (all broad jobs remain disabled). This stops new writes; it does not reverse already confirmed router changes. Reconcile affected test accounts individually using WinBox and verified billing status.
