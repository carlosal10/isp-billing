#!/usr/bin/env python3
"""Local-only RADIUS authorization cache. Accounting and router writes stay separate.

Canary installer creates lab-only NAS configuration and an encrypted short-lived
policy. Billing mode requires an explicitly authorized binding and a verified
policy export; never contacts a cloud API in the Access-Request path.
"""
import base64
import binascii
import hashlib
import sqlite3
import ipaddress
import json
import os
import pwd
import re
import secrets
import sys
import tempfile
import time
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag
from spool import receiver_config, read_json, unquote

MAX_BYTES = 2 * 1024 * 1024
MAX_ACCOUNTS = 4096
MAX_LEASE = 24 * 3600
AAD = b"swiftbridge-local-radius-policy-v1"
OID = re.compile(r"[0-9a-f]{24}\Z")
USER = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}\Z")
LAB_USER = re.compile(r"sb-radlab-[a-f0-9]{8}\Z")
# Deliberately conservative for a FreeRADIUS exec pair; unsupported legacy
# credentials stay local until an explicitly reviewed conversion.
PASSWORD = re.compile(r"[A-Za-z0-9!@#%&*+=_.?~-]{8,128}\Z")
LEGACY_PASSWORD = re.compile(r"[A-Za-z0-9!@#%&*+=_.?~-]{5,7}\Z")
LEGACY_ATTEMPTS = 8
LEGACY_WINDOW = 60

def legacy_enabled():
    return os.environ.get("SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY")=="approved"

PROFILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_. -]{0,63}\Z")
MAC = re.compile(r"(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\Z")
RATE = re.compile(r"[1-9][0-9]{0,8}[kKMGT]?/[1-9][0-9]{0,8}[kKMGT]?\Z")
ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
STATE = Path("/config/auth-state")
RUNTIME = Path("/run/swiftbridge-radius-auth")


def exact(row, fields):
    if type(row) is not dict or set(row) != set(fields):
        raise ValueError("Unexpected policy fields")


def oid(value):
    return isinstance(value, str) and OID.fullmatch(value) is not None


def checked_ip(value):
    if not isinstance(value, str):
        raise ValueError("Invalid IP")
    address = ipaddress.IPv4Address(value)
    if address.is_unspecified or address.is_multicast or address.is_reserved or not (address.is_private or address.is_loopback):
        raise ValueError("Invalid private address")
    return str(address)


def validate_bindings(receiver, bindings):
    bind, peers, _ = receiver_config(receiver)
    exact(bindings, ("version", "mode", "routers"))
    if type(bindings["version"]) is not int or bindings["version"] != 1 or bindings["mode"] not in ("lab-only", "billing") or not isinstance(bindings["routers"], list):
        raise ValueError("Invalid authorization bindings")
    by_ip = {}
    secrets_seen = set()
    for row in bindings["routers"]:
        exact(row, ("tenantId", "routerId"))
        if not oid(row["tenantId"]) or not oid(row["routerId"]):
            raise ValueError("Invalid NAS binding")
        match = [r for r in receiver["routers"] if r["routerId"] == row["routerId"]]
        if len(match) != 1:
            raise ValueError("NAS not registered")
        item = match[0]
        ip = checked_ip(item["sourceIp"])
        if peers.get(ip) != row["routerId"] or ip in by_ip or item["radiusSecret"] in secrets_seen:
            raise ValueError("Ambiguous NAS or reused shared secret")
        secrets_seen.add(item["radiusSecret"])
        by_ip[ip] = {**row, "radiusSecret": item["radiusSecret"]}
    if not by_ip or len(by_ip) > 250 or bindings["mode"] == "lab-only" and len(by_ip) != 1:
        raise ValueError("Invalid NAS count")
    return bind, by_ip


def validate_policy(policy, nas, mode, now=None):
    now = int(time.time()) if now is None else int(now)
    exact(policy, ("version", "mode", "issuedAt", "expiresAt", "accounts"))
    if type(policy["version"]) is not int or policy["version"] != 1 or policy["mode"] != mode:
        raise ValueError("Policy mode mismatch")
    issued, expires = policy["issuedAt"], policy["expiresAt"]
    if type(issued) is not int or type(expires) is not int or issued > now + 30 or not issued < expires <= issued + MAX_LEASE:
        raise ValueError("Invalid policy lease")
    if not isinstance(policy["accounts"], list) or len(policy["accounts"]) > MAX_ACCOUNTS or mode == "lab-only" and len(policy["accounts"]) > 1:
        raise ValueError("Invalid account count")
    approved = {(r["tenantId"],r["routerId"]) for r in nas.values()}
    records = {}
    for row in policy["accounts"]:
        fields=("tenantId","routerId","username","password","profile","rateLimit","validUntil","enabled","ipAddress")
        extra = tuple(k for k in ("callerId", "legacyCredential") if k in row)
        exact(row, fields + extra)
        legacy = row.get("legacyCredential") is True
        if "legacyCredential" in row and (not legacy or mode != "billing" or "callerId" not in row):
            raise ValueError("Invalid legacy authorization marker")
        if "callerId" in row and (not isinstance(row["callerId"],str) or not MAC.fullmatch(row["callerId"])):
            raise ValueError("Invalid caller ID")
        if legacy and (row["callerId"].upper()=="00:00:00:00:00:00" or int(row["callerId"][:2],16)&1):
            raise ValueError("Legacy caller must be an exact unicast MAC")
        pair = (row["tenantId"],row["routerId"])
        key = (*pair,row["username"])
        if pair not in approved or key in records or not isinstance(row["username"],str) or not USER.fullmatch(row["username"]):
            raise ValueError("Unbound or duplicate account")
        if mode == "lab-only" and not LAB_USER.fullmatch(row["username"]):
            raise ValueError("Only lab credentials allowed")
        password_pattern = LEGACY_PASSWORD if legacy else PASSWORD
        if not isinstance(row["password"],str) or not password_pattern.fullmatch(row["password"]) or not isinstance(row["profile"],str) or not PROFILE.fullmatch(row["profile"]) or not isinstance(row["rateLimit"],str) or not RATE.fullmatch(row["rateLimit"]):
            raise ValueError("Unsupported credential or profile")
        if type(row["enabled"]) is not bool or type(row["validUntil"]) is not int or not issued < row["validUntil"] <= issued + 366*86400:
            raise ValueError("Invalid entitlement")
        if row["ipAddress"] is not None:
            checked_ip(row["ipAddress"])
        records[key] = row
    return records


def decide(policy, nas, mode, source, username, now=None, caller_id=None, allow_legacy=False):
    now = int(time.time()) if now is None else int(now)
    records = validate_policy(policy,nas,mode,now)
    if source not in nas or not isinstance(username,str) or not USER.fullmatch(username) or now >= policy["expiresAt"]:
        return None
    owner = nas[source]
    row = records.get((owner["tenantId"],owner["routerId"],username))
    if not row or not row["enabled"] or now >= row["validUntil"] or row.get("legacyCredential") and not allow_legacy:
        return None
    if row.get("callerId") and (not isinstance(caller_id,str) or caller_id.replace("-",":").upper()!=row["callerId"].upper()):return None
    # A new login never outlives a paid entitlement or an authorization lease.
    timeout = min(row["validUntil"], policy["expiresAt"]) - now
    if timeout < 1:
        return None
    return {**row,"timeout":min(timeout,86400)}


def legacy_attempt_allowed(directory, row, source, now=None):
    """Bound short-credential admission attempts including failures. No raw
    passwords, usernames or MACs stored; scope is exact NAS + account + caller.
    Unknown/wrong callers never reach this limiter. Only legacy requests are
    denied if the local limiter fails. Fixed windows begin at the first attempt.
    Runtime state resets on auth container restart (explicit operational limit).
    """
    if row.get("legacyCredential") is not True or not row.get("callerId"):
        return False
    now=int(time.monotonic()) if now is None else int(now)
    identity=hashlib.sha256(json.dumps([source,row["tenantId"],row["routerId"],row["username"],row["callerId"].upper()],separators=(",",":")).encode()).hexdigest()
    db=None
    try:
        db=sqlite3.connect(str(Path(directory)/"attempts.sqlite"),timeout=0.2,isolation_level=None)
        db.execute("CREATE TABLE IF NOT EXISTS attempts (identity TEXT PRIMARY KEY, started INTEGER NOT NULL, count INTEGER NOT NULL)")
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM attempts WHERE started <= ? OR started > ?", (now-LEGACY_WINDOW,now))
        old=db.execute("SELECT count FROM attempts WHERE identity=?",(identity,)).fetchone()
        if old is None:
            if db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]>=MAX_ACCOUNTS:
                db.execute("ROLLBACK");return False
            db.execute("INSERT INTO attempts VALUES (?, ?, 1)",(identity,now))
        elif old[0]>=LEGACY_ATTEMPTS:
            db.execute("ROLLBACK");return False
        else:
            db.execute("UPDATE attempts SET count=count+1 WHERE identity=?",(identity,))
        db.execute("COMMIT");return True
    except (sqlite3.Error,OSError,ValueError):
        return False
    finally:
        if db is not None:db.close()


def pair_output(row):
    # All interpolated strings have already passed strict, no-quotes/no-control
    # validators; FreeRADIUS authenticates the supplied protocol/password itself.
    result = [
        'Cleartext-Password := "'+row["password"]+'"',
        'Tmp-String-1 := "'+row["profile"]+'"',
        'Tmp-String-2 := "'+row["rateLimit"]+'"',
        'Tmp-Integer-0 := '+str(row["timeout"]),
    ]
    if row["ipAddress"] is not None:
        result.append('Framed-IP-Address := '+row["ipAddress"])
    return ", ".join(result)


def limited(path):
    with Path(path).open("rb") as f:
        raw=f.read(MAX_BYTES+1)
    if len(raw)>MAX_BYTES:raise ValueError("Policy too large")
    return raw


def encode(raw):
    return base64.b64encode(raw).decode("ascii")


def seal(policy, key):
    if len(key)!=32:raise ValueError("Invalid local key")
    nonce=secrets.token_bytes(12)
    clear=json.dumps(policy,separators=(",",":"),ensure_ascii=True).encode()
    if len(clear)>MAX_BYTES//2:raise ValueError("Policy too large")
    return json.dumps({"version":1,"nonce":encode(nonce),"sealed":encode(AESGCM(key).encrypt(nonce,clear,AAD))},separators=(",",":")).encode()


def unseal(raw, key):
    if len(key)!=32:raise ValueError("Invalid local key")
    value=json.loads(raw)
    exact(value, ("version","nonce","sealed"))
    if type(value["version"]) is not int or value["version"]!=1:raise ValueError("Invalid encrypted policy")
    nonce=base64.b64decode(value["nonce"],validate=True)
    ciphertext=base64.b64decode(value["sealed"],validate=True)
    if len(nonce)!=12:raise ValueError("Invalid nonce")
    return json.loads(AESGCM(key).decrypt(nonce,ciphertext,AAD))


def write_private(path, data, group, mode=0o640):
    path=Path(path)
    fd,tmp=tempfile.mkstemp(prefix=".radius-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),0,group);os.fchmod(f.fileno(),mode)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
        dirfd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(dirfd)
        finally:os.close(dirfd)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)


def setup_lab(receiver_path, state_path, tenant_id, router_id, profile):
    if os.geteuid()!=0:raise ValueError("Root required")
    state=Path(state_path)
    if not state.is_dir() or any(state.iterdir()):raise ValueError("Refusing to overwrite auth state")
    if not oid(tenant_id) or not oid(router_id) or profile!="billing-lab-tenda-profile":
        raise ValueError("Only exact Tenda lab profile permitted")
    bindings={"version":1,"mode":"lab-only","routers":[{"tenantId":tenant_id,"routerId":router_id}]}
    _,nas=validate_bindings(read_json(receiver_path),bindings)
    now=int(time.time())
    username="sb-radlab-"+secrets.token_hex(4)
    password="".join(secrets.choice(ALPHABET) for _ in range(12))
    policy={"version":1,"mode":"lab-only","issuedAt":now,"expiresAt":now+7200,
        "accounts":[{"tenantId":tenant_id,"routerId":router_id,"username":username,"password":password,
                     "profile":profile,"rateLimit":"2M/2M","validUntil":now+7200,"enabled":True,"ipAddress":None}]}
    validate_policy(policy,nas,"lab-only",now)
    group=pwd.getpwnam("freerad").pw_gid
    os.chown(state,0,group);os.chmod(state,0o750)
    key=secrets.token_bytes(32)
    write_private(state/"key",key,group)
    write_private(state/"bindings.json",json.dumps(bindings).encode(),group)
    write_private(state/"policy.enc",seal(policy,key),group)
    print("Encrypted Tenda-only authorization saved; use show-lab locally for credentials.")
    print("Authorization expires after two hours. No customer or router changed.")


def show_lab(state_path):
    if os.geteuid()!=0:raise ValueError("Root required")
    state=Path(state_path);bindings=read_json(state/"bindings.json")
    if bindings.get("mode")!="lab-only" or len(bindings.get("routers",[]))!=1:raise ValueError("Not a lab-only store")
    policy=unseal(limited(state/"policy.enc"),limited(state/"key"))
    records=validate_policy(policy,{"lab":bindings["routers"][0]},"lab-only")
    if len(records)!=1 or int(time.time())>=policy["expiresAt"]:raise ValueError("Lab authorization missing or expired")
    row=next(iter(records.values()))
    print("PRIVATE Tenda-only credentials. Do not share in chat.")
    print("Username:",row["username"]);print("Password:",row["password"])


def set_lab_enabled(state_path, enabled):
    """Reversibly deny or permit only the original lab identity, never extend its lease."""
    if os.geteuid()!=0:raise ValueError("Root required")
    state=Path(state_path)
    bindings=read_json(state/"bindings.json")
    if bindings.get("mode")!="lab-only" or len(bindings.get("routers",[]))!=1:
        raise ValueError("Not a lab-only store")
    key=limited(state/"key")
    policy=unseal(limited(state/"policy.enc"),key)
    row=bindings["routers"][0]
    # The update process need not have access to accounting credentials.
    records=validate_policy(policy,{"lab":row},"lab-only")
    if len(records)!=1:raise ValueError("Expected one original lab account")
    if enabled and int(time.time())>=min(policy["expiresAt"],policy["accounts"][0]["validUntil"]):
        raise ValueError("Lab lease expired")
    policy["accounts"][0]["enabled"]=enabled
    write_private(state/"policy.enc",seal(policy,key),pwd.getpwnam("freerad").pw_gid)
    print("LAB AUTHORIZATION "+("ALLOWED" if enabled else "DENIED")+"; existing sessions unchanged until reconnect")


def configuration(receiver, bindings):
    bind, nas=validate_bindings(receiver,bindings)
    clients="\n".join(f'client swiftbridge_auth_{i} {{\n ipaddr = {ip}\n secret = "{r["radiusSecret"]}"\n require_message_authenticator = yes\n}}\n' for i,(ip,r) in enumerate(nas.items()))
    module="""exec swiftbridge_local_policy {
 wait = yes
 program = "/usr/bin/python3 /app/production_auth.py lookup"
 input_pairs = request
 output_pairs = control
 shell_escape = yes
 timeout = 3
}
"""
    site=f"""server swiftbridge_production_auth {{
 listen {{
  type = auth
  ipaddr = {bind}
  port = 1812
 }}
 authorize {{
  if (!&User-Name || !&Service-Type || &Service-Type != Framed-User || !&Framed-Protocol || &Framed-Protocol != PPP) {{
   reject
  }}
  update request {{
   &Tmp-String-0 := "%{{Packet-Src-IP-Address}}"
  }}
  swiftbridge_local_policy
  if (fail || reject || invalid || notfound || !&control:Cleartext-Password || !&control:Tmp-Integer-0 || !&control:Tmp-String-1 || !&control:Tmp-String-2) {{
   reject
  }}
  update reply {{
   Service-Type := Framed-User
   Framed-Protocol := PPP
   Mikrotik-Group := &control:Tmp-String-1
   Mikrotik-Rate-Limit := &control:Tmp-String-2
   Session-Timeout := &control:Tmp-Integer-0
   Acct-Interim-Interval := 300
   Port-Limit := 1
  }}
  if (&control:Framed-IP-Address) {{
   update reply {{
    Framed-IP-Address := &control:Framed-IP-Address
   }}
  }}
  chap
  mschap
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
    return clients,module,site,nas


def billing_bindings(state,nas):
    """Validate public sync IDs against locally approved NAS source addresses."""
    value=read_json(state/"sync-bindings.json")
    exact(value,("version","bindings"))
    if value["version"]!=1 or not isinstance(value["bindings"],list) or len(value["bindings"])!=len(nas):
        raise ValueError("Invalid billing binding manifest")
    result={}
    ids=set()
    for row in value["bindings"]:
        exact(row,("bindingId","tenantId","routerId","radiusServerId","sourceIp"))
        if any(not oid(row[k]) for k in ("bindingId","tenantId","routerId","radiusServerId")) or row["bindingId"] in ids:
            raise ValueError("Invalid or duplicate billing binding")
        source=checked_ip(row["sourceIp"])
        if source not in nas or source in result or any(row[k]!=nas[source][k] for k in ("tenantId","routerId")):
            raise ValueError("Billing binding does not match approved NAS")
        ids.add(row["bindingId"]);result[source]=row
    return result


def billing_decide(state,context,source,username,now=None,caller_id=None):
    from billing_cache import read_cache
    binding=context["billingBindings"].get(source)
    if not binding:return None
    try:
        local_key=limited(state/"key")
        policy=read_cache(state/"policies"/(binding["bindingId"]+".enc"),local_key,binding)["policy"]
        # Only the selected authenticated NAS can consult this policy.
        return decide(policy,{source:context["nas"][source]},"billing",source,username,now,caller_id,allow_legacy=context.get("legacyCompatibility") is True)
    except (OSError,ValueError,KeyError,TypeError,InvalidTag):
        return None


def serve(receiver_path):
    bindings=read_json(STATE/"bindings.json")
    clients,module,site,nas=configuration(read_json(receiver_path),bindings)
    public_billing=None
    if bindings["mode"]=="lab-only":
        policy=unseal(limited(STATE/"policy.enc"),limited(STATE/"key"))
        validate_policy(policy,nas,"lab-only")
    elif os.environ.get("SWIFTBRIDGE_RADIUS_BILLING_MODE")=="controlled":
        # Separate explicit activation and locally approved immutable NAS manifest.
        # Absent per-NAS caches deny login, never fall back to lab policy.
        public_billing=billing_bindings(STATE,nas)
        if len(limited(STATE/"key"))!=32:raise ValueError("Invalid billing cache key")
    else:raise ValueError("Billing mode not activated")
    group=pwd.getpwnam("freerad").pw_gid
    base=Path("/etc/freeradius/3.0")
    RUNTIME.mkdir(mode=0o750,exist_ok=True);os.chown(RUNTIME,0,group);os.chmod(RUNTIME,0o750)
    legacy_approved=bindings["mode"]=="billing" and legacy_enabled()
    if legacy_approved:
        limiter=RUNTIME/"legacy-attempts";limiter.mkdir(mode=0o700,exist_ok=True)
        os.chown(limiter,pwd.getpwnam("freerad").pw_uid,group);os.chmod(limiter,0o700)
    public_nas={ip:{k:v for k,v in r.items() if k!="radiusSecret"} for ip,r in nas.items()}
    write_private(RUNTIME/"nas.json",json.dumps({"mode":bindings["mode"],"nas":public_nas,"legacyCompatibility":legacy_approved,**({"billingBindings":public_billing} if public_billing is not None else {})}).encode(),group)
    write_private(base/"clients.conf",clients.encode(),group)
    write_private(base/"mods-enabled/swiftbridge_local_policy",module.encode(),group)
    for path in (base/"sites-enabled").iterdir():path.unlink()
    eap=base/"mods-enabled/eap"
    if eap.is_symlink() or eap.exists():eap.unlink()
    write_private(base/"sites-enabled/swiftbridge-production-auth",site.encode(),group)
    os.execv("/usr/sbin/freeradius",["freeradius","-f","-l","stdout"])


def lookup():
    context=read_json(RUNTIME/"nas.json")
    source=unquote(os.environ.get("TMP_STRING_0")); username=unquote(os.environ.get("USER_NAME")); caller=unquote(os.environ.get("CALLING_STATION_ID"))
    if context["mode"]=="billing":
        row=billing_decide(STATE,context,source,username,caller_id=caller)
    else:
        policy=unseal(limited(STATE/"policy.enc"),limited(STATE/"key"))
        row=decide(policy,context["nas"],context["mode"],source,username,caller_id=caller)
    if row is None:return 1
    if row.get("legacyCredential") and not legacy_attempt_allowed(RUNTIME/"legacy-attempts",row,source):return 1
    # stdout is consumed by the local FreeRADIUS exec module; never log it.
    print(pair_output(row))
    return 0


if __name__=="__main__":
    os.umask(0o077)
    try:
        if sys.argv[1:]==["lookup"]:sys.exit(lookup())
        if len(sys.argv)==3 and sys.argv[1]=="serve":serve(sys.argv[2])
        elif len(sys.argv)==7 and sys.argv[1]=="init-lab":setup_lab(*sys.argv[2:])
        elif len(sys.argv)==3 and sys.argv[1]=="show-lab":show_lab(sys.argv[2])
        elif len(sys.argv)==3 and sys.argv[1] in ("enable-lab","disable-lab"):set_lab_enabled(sys.argv[2],sys.argv[1]=="enable-lab")
        else:raise ValueError("Invalid authorization command")
    except Exception as exc:
        print("RADIUS local authorization refused: "+type(exc).__name__,file=sys.stderr)
        sys.exit(2)
