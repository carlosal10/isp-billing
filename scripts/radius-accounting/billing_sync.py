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
from production_auth import exact,oid,legacy_enabled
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

def receipt_mac(binding_id,revision,generation,material):
    import hmac
    if not oid(binding_id) or type(revision) is not int or revision<1 or type(generation) is not int or generation<0:
        raise ValueError("Invalid receipt")
    return hmac.digest(decode(material,32),":".join(["swiftbridge-radius-cache-ack-v1",binding_id,str(revision),str(generation)]).encode(),"sha256").hex()

def legacy_capability_mac(binding_id,revision,generation,material):
    import hmac
    if not oid(binding_id) or type(revision) is not int or revision<1 or type(generation) is not int or generation<0:
        raise ValueError("Invalid capability receipt")
    return hmac.digest(decode(material,32),":".join(["swiftbridge-radius-legacy-capability-v1",binding_id,str(revision),str(generation)]).encode(),"sha256").hex()

def send_receipt(url,token,payload):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    req=urllib.request.Request(url,data=json.dumps(payload).encode(),method="POST",headers={"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"})
    with opener.open(req,timeout=70) as reply:
        if reply.status!=200 or reply.headers.get_content_type()!="application/json":
            raise ValueError("Cache receipt not confirmed")
        body=json.loads(reply.read(4096))
        if body!={"ok":True,"revision":payload["revision"],"generation":payload["generation"],"confirmation":"cache-applied"}:
            raise ValueError("Cache receipt not confirmed")
        return True

def sync_and_ack(*,origin,binding,token,key_material,local_key,directory,group,now=None,transport=fetch,ack_transport=send_receipt):
    from billing_cache import read_cache
    from pathlib import Path
    revision=synchronize(origin=origin,binding=binding,token=token,key_material=key_material,local_key=local_key,directory=directory,group=group,now=now,transport=transport)
    state=read_cache(Path(directory)/(binding["bindingId"]+".enc"),local_key,binding)
    if state["revision"]!=revision:raise ValueError("Snapshot superseded")
    payload={"revision":revision,"generation":state["generation"],"proof":receipt_mac(binding["bindingId"],revision,state["generation"],key_material)}
    if legacy_enabled():
        payload["legacyCapabilityProof"]=legacy_capability_mac(binding["bindingId"],revision,state["generation"],key_material)
    url=url_for(origin,binding["bindingId"]).removesuffix("/snapshot")+"/ack"
    if ack_transport(url,token,payload) is not True:
        raise ValueError("Cache receipt not confirmed")
    return {"revision":revision,"generation":state["generation"],"confirmation":"cache-applied"}

def observe_router(*,origin,binding,token,key_material,state):
    revision=state["revision"];generation=state["generation"]
    payload={"revision":revision,"generation":generation,"proof":receipt_mac(binding["bindingId"],revision,generation,key_material)}
    url=url_for(origin,binding["bindingId"]).removesuffix("/snapshot")+"/observe"
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    req=urllib.request.Request(url,data=json.dumps(payload).encode(),method="POST",headers={"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"})
    with opener.open(req,timeout=70) as reply:
        if reply.status!=200 or reply.headers.get_content_type()!="application/json":
            raise ValueError("Router observation unconfirmed")
        body=json.loads(reply.read(4096));exact(body,("ok","confirmed","pending","confirmedDenied"))
        if body["ok"] is not True or any(type(body[k]) is not int or body[k]<0 for k in ("confirmed","pending")) or not isinstance(body["confirmedDenied"],list) or len(body["confirmedDenied"])>50 or any(not isinstance(v,str) for v in body["confirmedDenied"]):
            raise ValueError("Router observation unconfirmed")
        return body

def probe_ready(*,origin,binding,token,key_material):
    import hmac,time
    nonce=secrets.token_hex(16);timestamp=int(time.time())
    proof=hmac.digest(decode(key_material,32),":".join(["swiftbridge-radius-ready-v1",binding["bindingId"],nonce,str(timestamp)]).encode(),"sha256").hex()
    url=url_for(origin,binding["bindingId"]).removesuffix("/snapshot")+"/ready"
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    req=urllib.request.Request(url,data=json.dumps({"nonce":nonce,"timestamp":timestamp,"proof":proof}).encode(),method="POST",headers={"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"})
    with opener.open(req,timeout=70) as reply:
        if reply.status!=200 or reply.headers.get_content_type()!="application/json":
            raise ValueError("Private gateway readiness not confirmed")
        if json.loads(reply.read(4096))!={"ok":True,"gatewayReady":True,"authorizationEnabled":False}:
            raise ValueError("Private gateway readiness not confirmed")
    return True
