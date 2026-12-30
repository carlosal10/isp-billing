# Customer portal PIN setup and recovery

A customer opens **Customer portal > Set up or reset your PIN**, enters their
ISP workspace name (or unique subdomain) and billing account number. An
eligible exact match receives a six-digit SMS at the registered phone, via
the tenant's existing configured provider. The generic acknowledgement never
returns the phone or account status; ambiguous identities are not selected.
A newer accepted challenge supersedes an older one. Codes expire in ten
minutes, permit five attempts, and the per-customer cooldown is two minutes.

The customer enters the code and chooses their private 6–8 digit PIN twice;
confirmation happens locally. Existing 4–8 digit login PINs remain valid.
Financial inactivity and archived history access maintain their existing
policy; anonymized or portal-disabled identities cannot use the portal.

Successful PIN changes invalidate earlier sessions and pending recovery
codes tied to an earlier credential epoch. Tenant administrators cannot
retrieve the customer's stored PIN/hash; authorized reset, clear and
disable workflows remain available. Never request the customer's code/PIN.

**Rollout gate:** OTPs issued before the added epoch field must be reissued
(after the usual cooldown). No existing customer PIN is automatically changed.
Generic response content/status is not a constant-time delivery guarantee.
Verify real provider delivery and costs only with an owner-approved test
account. No provider, database index, job or automatic SMS is added.
