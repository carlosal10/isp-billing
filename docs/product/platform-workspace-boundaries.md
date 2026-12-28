# SwiftBridge workspace boundaries

## Platform owner (separate super-administrator identity)

The owner console is separate from ISP accounts. It owns platform-wide tenant directory and health, managed WireGuard enrollment approval/revocation, global scheduler operations, cross-tenant gateway incidents and platform staff governance. Only a database-verified super-administrator may access cross-tenant aggregate metrics, tenant inventory and shared scheduler controls. A tenant owner cannot run, pause or resume any global job by calling an old endpoint directly. Regular platform support staff retain only their gateway incident workflow, not the super-admin console.

The initial directory exposes tenant business names, subdomains, creation dates and operational counts; it never returns subscriber records, tenant provider keys, tax profile details, or password/PIN hashes. “Previously verified routers” is not a live connectivity claim. Shared scheduler run/pause/resume requires a deliberate platform action; jobs disabled at deployment remain disabled.

### Pending platform product policy (do not simulate or enable live transactions)
- Tenant registration approval versus self-service onboarding; platform plan/pricing, trial terms, subscriber/router limits and platform subscription billing. These are not ISP retail internet plans.
- Tenant status lifecycle, notice, read-only grace period, appeals and audit. Suspending a software workspace must not automatically disconnect an ISP's internet subscribers.
- Multi-admin role delegation, secure bootstrap, recovery and access audit; first super-admin created only using the one-time deployment bootstrap credential if no platform admin exists, then remove the bootstrap token.
- Managed network enrollment: platform-controlled shared hub, tenant-scoped router enrollment. No tenant should possess platform hub private keys.
- Provider accounts: each tenant owns its retail payment/SMS/tax configuration; shared platform infrastructure and platform-subscription payments have distinct keys, contracts and ledgers.

## ISP workspace

Own customer records, internet plans, invoices, cash/electronic payment reconciliation, router and subscriber administration, tenant-scoped network observation, messaging/support, branding, staff roles, API keys, tax profile, and local audit. Tenant owners can view the tenant-facing operational health page; they cannot control global jobs or other ISPs.

## Customer portal

Own account, invoices/payments/receipts, service status, recorded usage and support. Open /login?mode=customer, use the workspace name, account number and private PIN. Tenant owner can administer portal access for their own customers via Customers → View customer → Portal Access; customers establish their PIN by SMS verification. Do not test with another person's account or share PINs in chat. The current separate release has a known enrollment UI issue; the candidate corrects it.

No live deployment or production data change is authorized by this document.
