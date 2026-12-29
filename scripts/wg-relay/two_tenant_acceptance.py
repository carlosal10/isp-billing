#!/usr/bin/env python3
"""Two-tenant production-path acceptance using temporary simulated routers.
Only creates labeled test tenants, routers, and enrollment requests. Operator
must approve the two requests via platform UI. Revokes exactly its bindings,
deletes those router records, logs out those generated tenant sessions, removes
temporary containers/network/keys; retains revoked enrollment audit records
and empty labeled workspaces because no tenant deletion API is available.
"""
import base64
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

API = "https://isp-billing-server.onrender.com"
GATEWAY = "swiftbridge-managed-gateway"
IFACE = "sbwg-managed"
SERVICE = "swiftbridge-managed-enrollment.service"
BASE = Path("/opt/swiftbridge-managed-gateway")
ROUTERS = "/api/mikrotik/servers"
ENROLL = "/api/network/wireguard/managed/enrollments"
NETWORK = ipaddress.ip_network("10.77.0.0/24")
FIXTURE = r'''
import json, socketserver
with open("/fixture.json") as f: cfg=json.load(f)
def readn(s,n):
    b=bytearray()
    while len(b)<n:
        p=s.recv(n-len(b))
        if not p: raise EOFError()
        b.extend(p)
    return bytes(b)
def reply(s,words,tag):
    words=words+([tag] if tag else [])
    encoded=[w.encode() for w in words]
    s.sendall(b"".join(bytes([len(w)])+w for w in encoded)+b"\x00")
class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        s=self.request
        s.settimeout(25)
        authed=False
        try:
            while True:
                words=[]
                while True:
                    n=readn(s,1)[0]
                    if n==0: break
                    if n>=128: return
                    words.append(readn(s,n).decode("ascii"))
                if not words:continue
                tag=next((w for w in words if w.startswith(".tag=")),None)
                cmd=words[0]
                if cmd=="/login" and "=name="+cfg["user"] in words and "=password="+cfg["password"] in words:
                    authed=True;reply(s,["!done"],tag)
                elif authed and cmd=="/system/identity/print":
                    reply(s,["!re","=name="+cfg["identity"]],tag);reply(s,["!done"],tag)
                else:
                    reply(s,["!trap","=message=read-only pilot"],tag);reply(s,["!done"],tag)
        except (EOFError,OSError,UnicodeError):
            pass
class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address=True
    daemon_threads=True
with Server((cfg["ip"],8728),Handler) as server:
    print("Simulated read-only identity ready",flush=True)
    server.serve_forever()
'''
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
OPENER=urllib.request.build_opener(NoRedirect())
def cmd(*args, data=None, timeout=20):
    return subprocess.check_output(args,input=data,text=True,timeout=timeout).strip()
def docker(*args,**kwargs): return cmd("docker",*args,**kwargs)
def require(cond,msg):
    if not cond: raise RuntimeError(msg)
def request(method,path,body=None,tenant=None,token=None,expected=(200,)):
    headers={"Accept":"application/json"}
    if body is not None: headers["Content-Type"]="application/json"
    if tenant:
        headers.update({"Authorization":"Bearer "+tenant["access"],"x-isp-id":tenant["tenant"]})
    elif token: headers["Authorization"]="Bearer "+token
    req=urllib.request.Request(API+path,data=None if body is None else json.dumps(body).encode(),headers=headers,method=method)
    try:
        with OPENER.open(req,timeout=30) as r: code,raw=r.status,r.read(1048577)
    except urllib.error.HTTPError as e:
        code=e.code; raw=e.read(1048577)
    require(len(raw)<=1048576,"API response exceeds limit")
    try: result=json.loads(raw)
    except ValueError: result={}
    if code not in expected:
        # The API returns a fixed, redacted category; never print raw bodies/credentials.
        reason=result.get("reason") if isinstance(result,dict) else None
        safe={"configuration","not-found","auth","tls","dns","refused","busy","unreachable","router-error"}
        extra=f" (reason: {reason})" if isinstance(reason,str) and reason in safe else ""
        raise RuntimeError(f"{method} {path}: unexpected HTTP {code}{extra}")
    return result
def peers():
    return set(docker("exec",GATEWAY,"wg","show",IFACE,"peers").split())
def sleep_until(predicate,seconds,message):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if predicate():return
        time.sleep(3)
    raise RuntimeError(message)
def remaining():
    entered=int(cmd("systemctl","show",SERVICE,"-p","ActiveEnterTimestampMonotonic","--value"))
    return 3600-(time.monotonic()-entered/1e6)
def probe(container,host,port):
    code="import socket,sys\ntry:\n s=socket.create_connection((sys.argv[1],int(sys.argv[2])),2);s.close();print('OPEN')\nexcept OSError: print('DENIED')"
    return docker("exec",container,"python3","-c",code,host,str(port))
def confirmed_handshakes(wanted):
    observed={}
    for line in docker("exec",GATEWAY,"wg","show",IFACE,"latest-handshakes").splitlines():
        key,value=line.split()
        observed[key]=int(value)
    return all(0 < observed.get(key,0) and 0 <= int(time.time())-observed[key] <= 60 for key in wanted)
def fresh_snapshot(tenants):
    expected={t["ip"]:t["public"] for t in tenants}
    try:
        data=json.loads((BASE/"relay/snapshot/peers.json").read_text())
        return 0 <= int(time.time())-data["observedAt"] <= 15 and data["peers"]==expected
    except (OSError,ValueError,KeyError,TypeError):
        return False
def local_relay_grant(t):
    # Exercise the live relay itself, independent of Render's SSH credentials.
    # Ticket only authorizes this explicitly approved synthetic tenant/router.
    raw=(BASE/"relay/secrets/relay-grant").read_text().strip()
    secret=base64.b64decode(raw,validate=True)
    require(len(secret)==32,"Invalid local relay secret")
    encode=lambda b:base64.urlsafe_b64encode(b).rstrip(b"=")
    payload=encode(json.dumps({"v":1,"tenantId":t["tenant"],"routerId":t["router"],"ip":t["ip"],
        "peer":t["public"],"exp":int(time.time())+20,"nonce":secrets.token_hex(16)},separators=(",",":")).encode())
    message=payload+b"."+encode(hmac.new(secret,payload,hashlib.sha256).digest())+b"\n"
    try:
        with socket.create_connection(("10.42.43.42",18730),timeout=5) as s:
            s.settimeout(8)
            s.sendall(message)
            reply=b""
            while len(reply)<3:
                chunk=s.recv(3-len(reply))
                if not chunk:break
                reply+=chunk
            require(reply==b"OK\n",f"Local relay rejected approved fixture {t['label']} before RouterOS login")
    except OSError:
        raise RuntimeError(f"Local private relay could not reach approved fixture {t['label']}") from None
def print_identity(t):
    got=request("POST",ROUTERS+"/"+t["router"]+"/test",{},tenant=t)
    require(got.get("verified") is True and got.get("identity")==t["identity"],"Unexpected simulated RouterOS identity")
    print("PASS: "+t["label"]+" reached its own "+t["identity"],flush=True)
def stop_on_signal(_signum,_frame): raise KeyboardInterrupt()
def main():
    require(os.geteuid()==0,"Run as root")
    require(cmd("systemctl","is-active",SERVICE)=="active","Bounded enrollment agent is not active")
    require(remaining()>25*60,"Less than 25 minutes remain; stop and arrange a fresh bounded run")
    require(docker("inspect","--format","{{.State.Health.Status}}",GATEWAY)=="healthy","Managed hub unhealthy")
    require(not peers(),"Existing approved peers present; this initial isolated pilot requires an empty hub")
    require(docker("inspect","--format","{{.State.Health.Status}}","wg-easy")=="healthy","Legacy hub unhealthy")
    hub=(BASE/"config/hub.pub").read_text().strip()
    require(hub==docker("exec",GATEWAY,"wg","show",IFACE,"public-key"),"Hub key mismatch")
    token=(BASE/"relay/secrets/gateway-token").read_text().strip()
    initial=request("GET","/gateway-api/managed-wireguard/peers",token=token)
    require(initial.get("ok") and initial.get("hubPublicKey")==hub and initial.get("peers")==[],"Expected empty approved inventory")
    suffix=secrets.token_hex(4)
    work=Path(tempfile.mkdtemp(prefix="swiftbridge-two-tenant-"))
    os.chmod(work,0o700)
    network="sbwg-pilot-"+suffix
    tenants=[]
    containers=[]
    network_created=False
    test_passed=False
    cleanup_ok=True
    try:
        fixture_path=work/"fixture.py"; fixture_path.write_text(FIXTURE);fixture_path.chmod(0o644)
        docker("network","create","--driver","bridge","--label","swiftbridge.acceptance="+suffix,network)
        network_created=True
        gateway=docker("network","inspect","--format","{{(index .IPAM.Config 0).Gateway}}",network)
        require(ipaddress.ip_address(gateway) not in NETWORK,"Lab bridge overlaps managed subnet")
        for label in ("A","B"):
            t={"label":label,"workspace":f"SB ACCEPTANCE {suffix} ISP {label}",
               "email":f"swiftbridge-acceptance-{suffix}-{label.lower()}@example.invalid",
               "identity":f"SB-{suffix}-{label}","password":secrets.token_urlsafe(24),
               "router_password":secrets.token_urlsafe(24)}
            tenants.append(t)
            registered=request("POST","/api/auth/register",{"tenantName":t["workspace"],"displayName":"Synthetic acceptance owner","email":t["email"],"password":t["password"]})
            require(registered.get("ok") is True,"Synthetic registration unsuccessful")
            t.update(tenant=registered["ispId"],access=registered["accessToken"],refresh=registered["refreshToken"],user=registered["user"]["id"])
            # Only public IDs and names are printed; generated credentials never leave this process.
            print(f'Created {t["workspace"]}: tenant {t["tenant"]}, user {t["user"]}',flush=True)
            router=request("POST",ROUTERS,{"name":t["identity"],"host":"10.77.0.254","port":8728,"username":"pilot-read","password":t["router_password"],"connectionMode":"wireguard","tls":False,"primary":False},tenant=t,expected=(201,))
            require(router.get("ok") is True and not router.get("verified"),"Unapproved router unexpectedly verified")
            t["router"]=router["id"]
            private=cmd("wg","genkey")+"\n"
            public=cmd("wg","pubkey",data=private)
            key_path=work/(label+".key");key_path.write_text(private);key_path.chmod(0o600)
            t["public"]=public
            result=request("POST",ENROLL,{"routerId":t["router"],"peerPublicKey":public},tenant=t,expected=(201,))
            binding=result["binding"]
            t["binding"],t["ip"]=binding["id"],binding["tunnelHost"]
            require(binding["status"]=="pending" and binding["peerPublicKey"]==public,"Expected pending enrollment")
            require(ipaddress.IPv4Address(t["ip"]) in NETWORK and t["ip"]!="10.77.0.1","Unexpected allocation")
            request("PUT",ROUTERS+"/"+t["router"],{"host":t["ip"]},tenant=t)
            request("POST",ROUTERS+"/"+t["router"]+"/test",{},tenant=t,expected=(502,))
            t["netns"]="sbwg-pilot-"+suffix+"-"+label.lower()
            t["fixture"]=t["netns"]+"-api"
            containers.append(t["netns"])
            docker("run","-d","--name",t["netns"],"--network",network,"--cap-drop","ALL","--cap-add","NET_ADMIN","--read-only","--memory","48m","--pids-limit","24","--label","swiftbridge.acceptance="+suffix,"--mount",f"type=bind,src={key_path},dst=/pilot.key,readonly","--entrypoint","/bin/sleep","swiftbridge-managed-gateway:1","infinity")
            docker("exec",t["netns"],"ip","link","add","wgpilot","type","wireguard")
            docker("exec",t["netns"],"wg","set","wgpilot","private-key","/pilot.key","peer",hub,"allowed-ips","10.77.0.0/24","endpoint",gateway+":51920","persistent-keepalive","5")
            docker("exec",t["netns"],"ip","addr","add",t["ip"]+"/24","dev","wgpilot")
            docker("exec",t["netns"],"ip","link","set","dev","wgpilot","mtu","1420","up")
            cfg=work/(label+".json");cfg.write_text(json.dumps({"user":"pilot-read","password":t["router_password"],"identity":t["identity"],"ip":t["ip"]}));cfg.chmod(0o644)
            containers.append(t["fixture"])
            docker("run","-d","--name",t["fixture"],"--network","container:"+t["netns"],"--cap-drop","ALL","--user","65532:65532","--read-only","--memory","32m","--pids-limit","20","--label","swiftbridge.acceptance="+suffix,"--mount",f"type=bind,src={fixture_path},dst=/fixture.py,readonly","--mount",f"type=bind,src={cfg},dst=/fixture.json,readonly","python:3.12-alpine","python3","-u","/fixture.py")
            sleep_until(lambda:probe(t["fixture"],t["ip"],8728)=="OPEN",20,"Simulated RouterOS listener did not start")
            print(f'PENDING: {t["workspace"]} | router {t["identity"]} | {t["ip"]}/32 | public key {t["public"]} | binding {t["binding"]}',flush=True)
        a,b=tenants
        require(a["tenant"]!=b["tenant"] and a["ip"]!=b["ip"],"Duplicate tenant or tunnel address")
        print("PASS: separate tenant identities, distinct addresses and both blocked before approval",flush=True)
        print("ACTION: Sign into Platform Console -> Managed routers; approve ONLY the two SB ACCEPTANCE workspaces above. Waiting up to 10 minutes.",flush=True)
        wanted={t["public"] for t in tenants}
        sleep_until(lambda:wanted.issubset(peers()),600,"Approval/peer provisioning did not finish in time")
        require(peers()==wanted,"Unexpected extra peer; stop")
        print("PASS: agent provisioned only the two explicitly approved public keys",flush=True)
        # Provisioning is asynchronous; never confuse a registered key with a usable tunnel.
        sleep_until(lambda:confirmed_handshakes(wanted),60,"Managed peers installed but WireGuard handshakes did not complete; check UDP path")
        print("PASS: both managed WireGuard handshakes established",flush=True)
        sleep_until(lambda:fresh_snapshot(tenants),30,"Managed peer observer did not publish both approved keys")
        print("PASS: relay observer confirmed exact public-key/address bindings",flush=True)
        for t in tenants:
            local_relay_grant(t)
            print("PASS: private relay authorized and reached fixture "+t["label"],flush=True)
        # Both fake API servers must respond through actual Render SSH + WireGuard.
        for t in tenants: print_identity(t)
        for t,other in ((a,b),(b,a)):
            listed=request("GET",ROUTERS,tenant=t)
            require({r["id"] for r in listed["servers"]}=={t["router"]},"Unexpected tenant router inventory")
            request("POST",ROUTERS+"/"+other["router"]+"/test",{},tenant=t,expected=(404,))
            require(probe(t["fixture"],other["ip"],8728)=="DENIED","Cross-tenant overlay access unexpectedly succeeded")
        print("PASS: tenant-scoped router lists, cross-tenant API denial, and overlay isolation in both directions",flush=True)
        request("POST",ENROLL+"/"+a["binding"]+"/revoke",{},tenant=a)
        a["revoked"]=True
        request("POST",ROUTERS+"/"+a["router"]+"/test",{},tenant=a,expected=(502,))
        sleep_until(lambda:a["public"] not in peers(),90,"Revoked peer was not removed")
        require(b["public"] in peers(),"Revocation affected another tenant")
        print_identity(b)
        print("PASS: revocation blocked A and removed its peer; B remained reachable",flush=True)
        test_passed=True
    except (Exception,KeyboardInterrupt) as error:
        print("PILOT FAILED:",type(error).__name__,str(error) if isinstance(error,RuntimeError) else "(details withheld to avoid exposing credentials)",flush=True)
    finally:
        for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP): signal.signal(sig,signal.SIG_IGN)
        # Revoke every created binding before deleting its router. Never mutate unknown peers.
        for t in tenants:
            if "binding" in t and not t.get("revoked"):
                try:
                    request("POST",ENROLL+"/"+t["binding"]+"/revoke",{},tenant=t)
                    t["revoked"]=True
                except Exception:
                    cleanup_ok=False
                    print("CLEANUP REQUIRED: revoke binding",t["binding"],"for",t["workspace"],flush=True)
        keys={t["public"] for t in tenants if "public" in t and "binding" in t}
        try:
            sleep_until(lambda:not (keys&peers()),90,"Synthetic peer remains registered")
            print("PASS: all pilot peers removed from permanent hub",flush=True)
        except Exception:
            cleanup_ok=False
            print("CLEANUP REQUIRED: inspect/reconcile these public keys only:",", ".join(sorted(keys)),flush=True)
        for t in tenants:
            if "router" in t and (t.get("revoked") or "binding" not in t):
                try: request("DELETE",ROUTERS+"/"+t["router"],tenant=t)
                except Exception:
                    cleanup_ok=False;print("CLEANUP REQUIRED: test router",t["router"],"tenant",t["tenant"],flush=True)
            if "refresh" in t:
                try:request("POST","/api/auth/logout",{"refreshToken":t["refresh"]})
                except Exception:cleanup_ok=False
        for name in reversed(containers):
            try:
                labeled=docker("ps","-aq","--filter","label=swiftbridge.acceptance="+suffix,"--filter","name=^/"+name+"$")
                if labeled:docker("rm","-f",name)
            except Exception:cleanup_ok=False;print("CLEANUP REQUIRED: container",name,flush=True)
        if network_created:
            try:docker("network","rm",network)
            except Exception:cleanup_ok=False;print("CLEANUP REQUIRED: network",network,flush=True)
        shutil.rmtree(work)
        print("Temporary private keys and fixture files removed.",flush=True)
        print("Empty test workspaces (no tenant-delete operation is exposed; audit retained):",flush=True)
        for t in tenants:
            if "tenant" in t: print(t["workspace"],t["tenant"],t["user"],flush=True)
    require(test_passed and cleanup_ok,"Pilot not fully verified; resolve reported blockers before relying on managed routing")
    require(docker("inspect","--format","{{.State.Health.Status}}","wg-easy")=="healthy","Legacy hub unhealthy")
    print("TWO-TENANT ACCEPTANCE PASSED; PILOT NETWORK CLEANUP COMPLETE",flush=True)
if __name__=="__main__":
    for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
        signal.signal(sig,stop_on_signal)
    main()
