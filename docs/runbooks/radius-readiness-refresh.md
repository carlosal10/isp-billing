# Pre-activation RADIUS readiness refresh

The platform accepts a disabled binding readiness receipt only for ten minutes.
The staged gateway may sit safely overnight, but its previous receipt cannot be
used to activate the binding the following morning.

- Before switching authorization, repeat `probe-billing-gateway.sh` while the
  original lab listener is still running. The candidate switch script refuses a
  local receipt marker older than eight minutes, reserving at least two minutes
  for the switch and operator review.
- If the owner separately approved the listener switch but the readiness receipt
  became stale before platform activation, the candidate probe script can prove
  readiness again. It verifies that the original listener is stopped, both new
  controlled services are running, the local policy directory exists and
  contains no imported policy. The probe invokes only the temporary
  `--probe-only` agent. The platform endpoint still refuses an already active,
  revoked, or unapproved binding; the proof never enables authorization.
- Imported policy means this is no longer pre-activation recovery. Do not
  recreate state, restart the old lab listener, enable local backup credentials,
  or overwrite secrets; request a separate live recovery review.
- This code-only change does not automatically update existing installed VPS
  scripts. Apply a reviewed pinned update only with owner approval, or follow
  the existing pre-switch probe and immediate review sequence. The original
  staged image and any accounting queue remain untouched.

Tests execute the shell scripts with temporary fixture paths and a fake Docker
command: original listener probe, post-switch empty-cache probe, refusal after
policy import or unhealthy service, and stale receipt rejection before Docker.
No live service is started or altered by these tests.
