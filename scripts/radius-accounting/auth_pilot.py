#!/usr/bin/env python3
"""One isolated PPPoE authentication canary. Never reads tenant API keys."""
import json
import os
import pwd
import re
import secrets
import sys
from pathlib import Path
from spool import receiver_config, read_json

USER = re.compile(r"(?:swiftbridge-pilot-[a-f0-9]{12}|sb-pilot-[a-f0-9]{4})")
PASSWORD = re.compile(r"(?:[a-f0-9]{48}|[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16})")
EASY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
PROFILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_. -]{0,63}")

def validate(receiver, pilot):
    bind, peers, _ = receiver_config(receiver)
    if set(pilot) != {"routerId","username","password","profile"}:
        raise ValueError("Unexpected pilot configuration fields")
    matching = [r for r in receiver["routers"] if r["routerId"] == pilot["routerId"]]
    if len(matching) != 1:
        raise ValueError("Pilot router must match exactly one configured NAS")
    row = matching[0]
    ip = row["sourceIp"]
    if ip not in peers or peers[ip] != pilot["routerId"]:
        raise ValueError("NAS mismatch")
    if not USER.fullmatch(pilot["username"]) or not PASSWORD.fullmatch(pilot["password"]) or not PROFILE.fullmatch(pilot["profile"]):
        raise ValueError("Invalid pilot account or profile")
    return bind, row

def create(receiver_path, pilot_path):
    receiver = read_json(receiver_path)
    receiver_config(receiver)
    if Path(pilot_path).exists():
        raise ValueError("Refusing to overwrite existing pilot credentials")
    for row in receiver["routers"]:
        print("Router ID:",row["routerId"],"tunnel:",row["sourceIp"])
    pilot = {"routerId": input("Exact registered router ID: ").strip(),
             "username": "sb-pilot-"+secrets.token_hex(2),
             "password": "".join(secrets.choice(EASY_ALPHABET) for _ in range(16)),
             "profile": input("Existing test PPP profile: ").strip()}
    validate(receiver,pilot)
    fd = os.open(pilot_path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,"w",encoding="utf-8") as f:
        json.dump(pilot,f,indent=2);f.write("\n")
    print("Pilot credentials saved privately. Do not share this output.")
    print("Username:",pilot["username"])
    print("Password:",pilot["password"])

def configuration(receiver,pilot):
    bind,row=validate(receiver,pilot)
    clients = f"""client swiftbridge_pilot_nas {{
 ipaddr = {row['sourceIp']}
 secret = "{row['radiusSecret']}"
 require_message_authenticator = yes
}}
"""
    accounts = f"""{pilot['username']} Cleartext-Password := "{pilot['password']}"
    Service-Type := Framed-User,
    Framed-Protocol := PPP,
    Mikrotik-Group := "{pilot['profile']}",
    Mikrotik-Rate-Limit := "1M/1M",
    Session-Timeout := 1800,
    Acct-Interim-Interval := 300,
    Port-Limit := 1
"""
    site = f"""server swiftbridge_pilot_auth {{
 listen {{
  type = auth
  ipaddr = {bind}
  port = 1812
 }}
 authorize {{
  if (!&User-Name || &User-Name != "{pilot['username']}" || !&Service-Type || &Service-Type != Framed-User || !&Framed-Protocol || &Framed-Protocol != PPP) {{
   reject
  }}
  chap
  mschap
  files
  pap
 }}
 authenticate {{
  Auth-Type PAP {{
   pap
  }}
  Auth-Type CHAP {{
   chap
  }}
  Auth-Type MS-CHAP {{
   mschap
  }}
 }}
 # RouterOS rejects unsigned auth replies. Ensure both Accept and Reject
 # carry Message-Authenticator; FreeRADIUS computes the HMAC on the wire.
 post-auth {{
  update reply {{
   Message-Authenticator := 0x00000000000000000000000000000000
  }}
  Post-Auth-Type REJECT {{
   update reply {{
    Message-Authenticator := 0x00000000000000000000000000000000
   }}
  }}
 }}
}}
"""
    return clients,accounts,site

def serve(receiver_path,pilot_path):
    clients,accounts,site=configuration(read_json(receiver_path),read_json(pilot_path))
    base=Path("/etc/freeradius/3.0")
    group=pwd.getpwnam("freerad").pw_gid
    def private(path,data):
        with open(path,"w",encoding="utf-8") as f:f.write(data)
        os.chown(path,0,group);os.chmod(path,0o640)
    private(base/"clients.conf",clients)
    private(base/"mods-config/files/authorize",accounts)
    for path in (base/"sites-enabled").iterdir():path.unlink()
    # Avoid unrelated eap/internal default virtual servers; only the pilot listener.
    eap=base/"mods-enabled/eap"
    if eap.is_symlink() or eap.exists():eap.unlink()
    private(base/"sites-enabled/swiftbridge-pilot",site)
    os.execv("/usr/sbin/freeradius",["freeradius","-f","-l","stdout"])

if __name__=="__main__":
    os.umask(0o077)
    try:
        mode,receiver,pilot=sys.argv[1:]
        if mode=="create":create(receiver,pilot)
        elif mode=="serve":serve(receiver,pilot)
        else:raise ValueError("Unknown pilot mode")
    except Exception as exc:
        print("Pilot operation failed: "+type(exc).__name__,file=sys.stderr)
        sys.exit(2)
