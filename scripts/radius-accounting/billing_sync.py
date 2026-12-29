"""Explicit per-router snapshot fetch. Intentionally no CLI or timer yet.
Token and encryption key are separate; neither is logged or sent in a URL.
Requests are fresh, HTTPS-only, redirect-free, and bound to a single NAS.
"""
import json
import re
import secrets
import ssl
import urllib.parse
import urllib.request
from billing_cache import apply,decode,MAX_RESPONSE
from production_auth import exact,oid
from spool import NoRedirect

HOST=re.compile(r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\Z")

def url_for(origin,binding_id):
    if not isinstance(origin,str) or not oid(binding_id):
        raise ValueError("Invalid snapshot destination")
    parsed=urllib.parse.urlsplit(origin)
    if parsed.scheme!="https" or not parsed.hostname or not HOST.fullmatch(parsed.hostname) or parsed.netloc!=parsed.hostname or parsed.path not in ("","/") or parsed.query or parsed.fragment:
        raise ValueError("An exact HTTPS origin is required")
    return "https://"+parsed.hostname+"/gateway-api/managed-radius/"+binding_id+"/snapshot"

def fetch(url,token,nonce):
    # Do not use environment-supplied proxies or redirect a credential-bearing
    # request to another destination.
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    req=urllib.request.Request(url,data=json.dumps({"requestNonce":nonce}).encode(),method="POST",headers={"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"})
    with opener.open(req,timeout=70) as reply:
        if reply.status!=200 or reply.headers.get_content_type()!="application/json":
            raise ValueError("Snapshot unavailable")
        return reply.read(MAX_RESPONSE+1)

def synchronize(*,origin,binding,token,key_material,local_key,directory,group,now=None,transport=fetch):
    wire=decode(key_material,32)
    if decode(token,32)==wire or wire==local_key:
        raise ValueError("Snapshot secrets must be separate")
    nonce=secrets.token_hex(16)
    response=transport(url_for(origin,binding["bindingId"]),token,nonce)
    if not isinstance(response,bytes) or len(response)>MAX_RESPONSE:
        raise ValueError("Invalid snapshot response")
    body=json.loads(response)
    exact(body,("ok","envelope"))
    if body["ok"] is not True:
        raise ValueError("Snapshot unavailable")
    return apply(json.dumps(body["envelope"],separators=(",",":")).encode(),binding,nonce,wire,local_key,directory,group,now)
