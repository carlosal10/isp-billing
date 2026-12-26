# Staff account recovery and session safety

This code-only feature is disabled until a trusted, platform-owned transactional mail
configuration has been provided. Do not use a tenant's editable SMTP or
messaging credentials to send staff reset links. Staff identities can belong to
more than one workspace.

## Operational requirements

1. Rotate any historically exposed app/provider credentials before activation
   (including the JWT signing secret). Use a strong random signing secret; old
   sessions will need to sign in after a key rotation. Do not change the existing
   database encryption key without its coordinated rotation/backup procedure.
2. If approved, configure a verified sender and send-only API key for the
   transactional email provider, for example Resend's HTTPS email API. Do not
   send any real email from development/test fixtures. Use a restricted key and
   disable click/link tracking on reset emails if supported. The application's
   reset-page origin must be explicit and trusted, never derived from request
   headers.
3. Set private deployment variables, not Git: `PASSWORD_RESET_RESEND_API_KEY`,
   `PASSWORD_RESET_FROM_EMAIL` (plain verified sender address), and
   `PASSWORD_RESET_PUBLIC_BASE_URL` (exact HTTPS frontend origin).
4. Apply DB schema/indexes in staging with backup. Verify unknown email and known
   email return the same generic response, duplicate requests are bounded,
   expired/replayed links fail, actual test email arrives and both old access
   and refresh tokens are rejected after reset. Verify an old websocket command
   cannot continue. No payment or router activity is required.
5. Verify profile email changes need the current password and revoke previous
   sessions. A separate verified-new-email confirmation flow is still a launch
   improvement; do not treat unverified addresses as proof of identity.

Security design: random 32-byte one-time token, only a SHA-256 digest in the
User record, twenty-minute expiration, 2-minute per-account cooldown, distributed
request limits, atomic conditional consumption, no token in API responses,
URL fragments rather than query strings, no tenant-supplied delivery endpoint,
and staff session generation compared to the current account in both HTTP and
websocket authentication. Old refresh records also carry the generation; legacy
records default to generation zero. A password reset or password/identity change
increments the generation atomically. When configured, the provider call is
bounded and error responses never expose provider payloads or account existence.
Recovery remains off until configured, and the client reports real failures
rather than falsely claiming success.

Registration and invite acceptance now use a MongoDB transaction around
workspace/user/membership/refresh-token writes. Invite claim is conditional and
single-use. A replica set is required; verify the added integration tests on an
isolated MongoDB replica set before deployment.
