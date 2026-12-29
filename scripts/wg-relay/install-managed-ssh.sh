#!/usr/bin/env bash
# Create a dedicated SSH principal, with only one local TCP forwarding target.
set -euo pipefail
umask 077
user=swiftbridge-managed-forward
base=/opt/swiftbridge-managed-gateway/relay
key="$base/secrets/render-ssh"
authkeys=/etc/ssh/swiftbridge-managed-forward.authorized_keys
conf=/etc/ssh/sshd_config.d/91-swiftbridge-managed-forward.conf
sshd -t
systemctl is-active --quiet ssh
[ "$(id -u)" = 0 ] && [ -f "$base/secrets/relay-grant" ]
[ ! -e "$key" ] && [ ! -e "$key.pub" ] && [ ! -e "$authkeys" ] && [ ! -e "$conf" ]
if getent passwd "$user" >/dev/null || getent group "$user" >/dev/null; then
  echo "SSH principal already exists; stop"; exit 1
fi
[ -r /etc/ssh/ssh_host_ed25519_key.pub ]
work=$(mktemp -d /tmp/swiftbridge-ssh-check.XXXXXX)
success=0
made_user=0
cleanup() {
  rc=$?
  trap - EXIT
  set +e
  if [ "$success" = 0 ]; then
    echo "SSH setup incomplete; reverting only the new managed identity"
    rm -f -- "$conf" "$authkeys" "$key" "$key.pub"
    if [ "$made_user" = 1 ]; then userdel "$user"; fi
    if sshd -t; then systemctl reload ssh; fi
  fi
  rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT
sshd -T -C user=root,host=localhost,addr=127.0.0.1 > "$work/root.before"
sshd -T -C user=swiftbridge-relay-staging,host=localhost,addr=127.0.0.1 > "$work/legacy.before"
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$user"
made_user=1
ssh-keygen -q -t ed25519 -N '' -C swiftbridge-managed-render -f "$key"
chmod 0600 "$key"
printf 'restrict,port-forwarding,permitopen="10.42.43.42:18730" %s\n' "$(cat "$key.pub")" > "$authkeys"
chmod 0644 "$authkeys"
cat > "$conf" <<'CONF'
Match User swiftbridge-managed-forward
    PubkeyAuthentication yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AuthenticationMethods publickey
    AuthorizedKeysFile /etc/ssh/swiftbridge-managed-forward.authorized_keys
    AllowTcpForwarding local
    PermitOpen 10.42.43.42:18730
    PermitListen none
    AllowStreamLocalForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTTY no
    PermitTunnel no
    MaxSessions 0
    ForceCommand /usr/sbin/nologin
Match all
CONF
chmod 0644 "$conf"
sshd -t
sshd -T -C user=root,host=localhost,addr=127.0.0.1 > "$work/root.after"
sshd -T -C user=swiftbridge-relay-staging,host=localhost,addr=127.0.0.1 > "$work/legacy.after"
cmp "$work/root.before" "$work/root.after"
cmp "$work/legacy.before" "$work/legacy.after"
sshd -T -C user="$user",host=localhost,addr=127.0.0.1 > "$work/managed"
for expected in 'pubkeyauthentication yes' 'passwordauthentication no' 'kbdinteractiveauthentication no' 'authenticationmethods publickey' 'allowtcpforwarding local' 'permitopen 10.42.43.42:18730' 'permitlisten none' 'allowstreamlocalforwarding no' 'allowagentforwarding no' 'x11forwarding no' 'permittty no' 'permittunnel no' 'maxsessions 0' 'forcecommand /usr/sbin/nologin' 'authorizedkeysfile /etc/ssh/swiftbridge-managed-forward.authorized_keys'; do
  grep -Fxq "$expected" "$work/managed" || { echo "Effective SSH restriction missing: $expected"; exit 1; }
done
echo "PASS: effective root and legacy SSH policy unchanged; new account restricted"
systemctl reload ssh
systemctl is-active --quiet ssh
printf '127.0.0.1 %s\n' "$(cat /etc/ssh/ssh_host_ed25519_key.pub)" > "$work/known_hosts"
sshcmd=(ssh -vv -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$work/known_hosts" -o GlobalKnownHostsFile=/dev/null -o HostKeyAlgorithms=ssh-ed25519 -o LogLevel=DEBUG2 -p 22 -l "$user")
# The intended relay should accept the SSH channel, but reject the invalid app grant.
printf 'invalid-grant\n' | timeout 10 "${sshcmd[@]}" -W 10.42.43.42:18730 127.0.0.1 > "$work/allowed.out" 2> "$work/allowed.log" || true
if ! grep -Eq 'channel [0-9]+: open confirm' "$work/allowed.log" || [ -s "$work/allowed.out" ]; then
  tail -n 12 "$work/allowed.log"; echo "Allowed forwarding did not verify"; exit 1
fi
echo "PASS: dedicated SSH key can open its authorized relay channel; invalid relay grant denied"
# An unrelated destination should fail at sshd, before any connection.
if timeout 10 "${sshcmd[@]}" -W 127.0.0.1:22 127.0.0.1 </dev/null > "$work/denied.out" 2> "$work/denied.log"; then
  echo "Unauthorized forwarding unexpectedly succeeded"; exit 1
fi
grep -qi 'administratively prohibited' "$work/denied.log" || { tail -n 10 "$work/denied.log"; exit 1; }
[ ! -s "$work/denied.out" ]
echo "PASS: unrelated SSH forwarding destination denied"
if timeout 10 "${sshcmd[@]}" 127.0.0.1 true </dev/null > "$work/session.out" 2> "$work/session.log"; then
  echo "SSH session unexpectedly succeeded"; exit 1
fi
grep -Eqi 'administratively prohibited|session open refused|open failed' "$work/session.log" || { tail -n 10 "$work/session.log"; exit 1; }
echo "PASS: shell/session access denied"
success=1
echo "DEDICATED MANAGED SSH READY"
printf 'SSH host fingerprint: '; ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256 | awk '{print $2}'
printf 'Managed client fingerprint: '; ssh-keygen -lf "$key.pub" -E sha256 | awk '{print $2}'
echo "The private client key stays in the protected local secrets directory."
