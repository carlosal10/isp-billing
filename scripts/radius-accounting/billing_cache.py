"""Strict per-NAS policy import. No HTTP, production activation or router
writes in this module; a separately approved sync agent must call apply().
The snapshot is encrypted on the wire and at rest, and the revision and policy
are persisted together, preventing stale replays and torn updates.
"""
import base64
import fcntl
import json
import os
import re
import time
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from production_auth import exact, oid, validate_policy, legacy_enabled, seal, unseal, limited, write_private

MAX_REVISION = 2**53 - 1
FIELDS = ("version","bindingId","tenantId","routerId","radiusServerId","revision","generation","requestNonce","nonce","sealed")
IDS = ("bindingId","tenantId","routerId","radiusServerId")
NONCE = re.compile(r"[a-f0-9]{32}\Z")
MAX_RESPONSE = 2 * 1024 * 1024

def decode(value, size=None):
    if not isinstance(value,str):
        raise ValueError("Malformed encoded value")
    raw=base64.b64decode(value,validate=True)
    if base64.b64encode(raw).decode("ascii")!=value or size is not None and len(raw)!=size:
        raise ValueError("Malformed encoded value")
    return raw

def metadata(envelope, binding, request_nonce):
    exact(envelope,FIELDS)
    if type(envelope["version"]) is not int or envelope["version"]!=1:
        raise ValueError("Unknown snapshot version")
    if any(not oid(envelope[k]) or envelope[k]!=binding.get(k) for k in IDS):
        raise ValueError("Snapshot does not match authorized NAS")
    revision=envelope["revision"]
    if type(revision) is not int or not 1<=revision<=MAX_REVISION:
        raise ValueError("Invalid snapshot revision")
    generation=envelope["generation"]
    if type(generation) is not int or not 0<=generation<=MAX_REVISION:raise ValueError("Invalid snapshot generation")
    nonce=envelope["requestNonce"]
    if not isinstance(nonce,str) or not NONCE.fullmatch(nonce) or nonce!=request_nonce:
        raise ValueError("Snapshot does not match current request")
    return revision

def open_envelope(envelope,binding,request_nonce,key,now=None):
    now=int(time.time()) if now is None else int(now)
    revision=metadata(envelope,binding,request_nonce)
    aad=":".join(["swiftbridge-radius-sync-v1",*(envelope[k] for k in IDS),str(revision),str(envelope["generation"]),request_nonce]).encode()
    if not isinstance(key,bytes) or len(key)!=32:
        raise ValueError("Invalid encryption key")
    ciphertext=decode(envelope["sealed"])
    if len(ciphertext)>1024*1024+16:
        raise ValueError("Snapshot too large")
    policy=json.loads(AESGCM(key).decrypt(decode(envelope["nonce"],12),ciphertext,aad))
    nas={"source":{"tenantId":binding["tenantId"],"routerId":binding["routerId"]}}
    validate_policy(policy,nas,"billing",now)
    if any(row.get("legacyCredential") is True for row in policy["accounts"]) and not legacy_enabled():
        raise ValueError("Legacy compatibility is not enabled on this agent")
    if policy["expiresAt"]<=now or policy["issuedAt"]<now-120:
        raise ValueError("Expired or stale snapshot")
    return {"bindingId":binding["bindingId"],"revision":revision,"generation":envelope["generation"],"policy":policy}

def read_cache(path,local_key,binding):
    state=unseal(limited(path),local_key)
    exact(state,("bindingId","revision","generation","policy","pendingDisconnect"))
    if state["bindingId"]!=binding["bindingId"] or type(state["revision"]) is not int or not 1<=state["revision"]<=MAX_REVISION:
        raise ValueError("Invalid saved snapshot identity")
    if type(state["generation"]) is not int or not 0<=state["generation"]<=MAX_REVISION:raise ValueError("Invalid cached generation")
    if not isinstance(state["pendingDisconnect"],list) or len(state["pendingDisconnect"])>4096 or any(not isinstance(v,str) or not v for v in state["pendingDisconnect"]):
        raise ValueError("Invalid saved disconnect queue")
    return state

def disconnect_delta(previous,current):
    """Persist denied identities with the policy atomically. Re-authorization
    cancels a queued denial. Keep failures pending, never infer router state."""
    def allowed(policy):
        return {r["username"] for r in policy["accounts"] if r["enabled"]}
    now_allowed=allowed(current["policy"])
    if previous is None:return []
    waiting=set(previous["pendingDisconnect"])
    waiting.update(allowed(previous["policy"])-now_allowed)
    waiting.difference_update(now_allowed)
    if len(waiting)>4096:raise ValueError("Disconnect queue over capacity")
    return sorted(waiting)

def apply(raw,binding,request_nonce,wire_key,local_key,directory,group,now=None):
    if not isinstance(raw,bytes) or len(raw)>MAX_RESPONSE:
        raise ValueError("Snapshot response too large")
    if wire_key==local_key:
        raise ValueError("Wire and at-rest encryption keys must differ")
    state=open_envelope(json.loads(raw),binding,request_nonce,wire_key,now)
    directory=Path(directory)
    cache=directory/(binding["bindingId"]+".enc")
    lock=directory/(binding["bindingId"]+".lock")
    fd=os.open(lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"rb+") as handle:
        fcntl.flock(handle.fileno(),fcntl.LOCK_EX)
        existing=None
        if cache.exists():
            existing=read_cache(cache,local_key,binding)
            if state["revision"]<=existing["revision"] or state["generation"]<existing["generation"]:
                raise ValueError("Snapshot revision is not newer")
        state["pendingDisconnect"]=disconnect_delta(existing,state)
        write_private(cache,seal(state,local_key),group)
    return state["revision"]


def clear_observed(directory,binding,revision,names,local_key,group):
    # Only names genuinely confirmed absent in the exact revision may leave
    # the durable disconnect queue. A concurrent renewal/new snapshot wins.
    directory=Path(directory);cache=directory/(binding["bindingId"]+".enc")
    fd=os.open(directory/(binding["bindingId"]+".lock"),os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"rb+") as handle:
        fcntl.flock(handle.fileno(),fcntl.LOCK_EX)
        state=read_cache(cache,local_key,binding)
        if state["revision"]!=revision:return False
        pending=state["pendingDisconnect"]
        state["pendingDisconnect"]=[name for name in pending if name not in names]
        if pending!=state["pendingDisconnect"]:write_private(cache,seal(state,local_key),group)
        return True
