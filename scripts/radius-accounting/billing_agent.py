#!/usr/bin/env python3
"""Controlled gateway agent. Private configs are operator-owned; no activation
or service installation is performed by this module. The API is not in the
Access-Request path. Only locally configured binding IDs can trigger a fetch.
"""
import os
from contextlib import closing
import pwd
import sqlite3
import stat
import time
from pathlib import Path
from billing_cache import read_cache,decode,clear_observed
from billing_sync import sync_and_ack,url_for,observe_router,probe_ready
from billing_disconnect_reconcile import reconcile_once
from production_auth import exact,read_json,limited,validate_bindings,billing_bindings

class AgentSchedule:
    def __init__(self,recovery=1200):
        if type(recovery) is not int or not 300<=recovery<=3600:raise ValueError("Invalid recovery cadence")
        self.recovery=recovery
        self.next={}
        self.failures={}
    def due(self,binding,now,wake):
        return now>=self.next.get(binding,0) or wake
    def complete(self,binding,now,successful):
        if successful:
            self.failures[binding]=0;self.next[binding]=now+self.recovery
        else:
            count=self.failures.get(binding,0)+1
            self.failures[binding]=count;self.next[binding]=now+min(300,10*2**min(count-1,5))

def private_config(path):
    st=Path(path).stat()
    if st.st_uid!=0 or not stat.S_ISREG(st.st_mode) or st.st_mode&0o077:
        raise ValueError("Gateway credential config must be root-only")
    return read_json(path)

def configured(config,state,receiver):
    exact(config,("version","origin","recoverySeconds","bindings"))
    if config["version"]!=1 or not isinstance(config["bindings"],list) or not 1<=len(config["bindings"])<=250:
        raise ValueError("Invalid gateway configuration")
    schedule=AgentSchedule(config["recoverySeconds"])
    local=read_json(state/"bindings.json")
    if local.get("mode")!="billing":raise ValueError("Billing mode is not explicitly configured")
    _,nas=validate_bindings(receiver,local)
    manifest=billing_bindings(state,nas)
    by_id={r["bindingId"]:r for r in manifest.values()}
    secrets_seen=set()
    result={}
    for row in config["bindings"]:
        exact(row,("bindingId","gatewayToken","policyKey","disconnectPort"))
        ident=row["bindingId"]
        if ident not in by_id or ident in result or type(row["disconnectPort"]) is not int or row["disconnectPort"] not in (1700,3799):
            raise ValueError("Unapproved or duplicate binding config")
        token=decode(row["gatewayToken"],32);key=decode(row["policyKey"],32)
        if token==key or token in secrets_seen or key in secrets_seen:raise ValueError("Reused gateway credentials")
        secrets_seen.update((token,key))
        url_for(config["origin"],ident)
        result[ident]={**row,"binding":by_id[ident]}
    if set(result)!=set(by_id):raise ValueError("Binding manifest/config mismatch")
    return result,schedule

def consume_wake(directory,binding_id):
    # Remove only the exact marker we recognize, before the fetch. A payment
    # arriving during the fetch creates another marker and is not forgotten.
    marker=Path(directory)/binding_id
    try:marker.unlink();return True
    except FileNotFoundError:return False

def local_reconcile(*,binding_config,receiver,state,db_path,now=None,reconcile=reconcile_once):
    binding=binding_config["binding"]
    local_key=limited(state/"key")
    counts={"acknowledged":0,"rejected":0,"unconfirmed":0,"notObserved":0,"superseded":False}
    try:
        uri=Path(db_path).resolve().as_uri()+"?mode=ro"
        with closing(sqlite3.connect(uri,uri=True,timeout=4)) as con:
            counts=reconcile(binding=binding,receiver=receiver,cache_path=state/"policies"/(binding["bindingId"]+".enc"),
                local_key=local_key,con=con,port=binding_config["disconnectPort"],now=now)
    except Exception:counts["unconfirmed"]+=1
    return counts

def run_once(*,binding_config,receiver,origin,state,db_path,now=None,fetch=sync_and_ack,reconcile=reconcile_once,observe=observe_router):
    fixed_now=now
    binding=binding_config["binding"]
    local_key=limited(state/"key")
    group=pwd.getpwnam("freerad").pw_gid
    fetched=False
    try:
        fetch(origin=origin,binding=binding,token=binding_config["gatewayToken"],key_material=binding_config["policyKey"],local_key=local_key,directory=state/"policies",group=group,now=fixed_now)
        fetched=True
    except Exception:
        # Never log raw HTTP errors, credentials or account/session identities.
        pass
    counts=local_reconcile(binding_config=binding_config,receiver=receiver,state=state,db_path=db_path,now=fixed_now,reconcile=reconcile)
    observation=None
    if fetched:
        try:
            row=read_cache(state/"policies"/(binding["bindingId"]+".enc"),local_key,binding)
            observation=observe(origin=origin,binding=binding,token=binding_config["gatewayToken"],key_material=binding_config["policyKey"],state=row)
            clear_observed(state/"policies",binding,row["revision"],observation["confirmedDenied"],local_key,group)
        except Exception:pass
    return {"snapshotAcknowledged":fetched,"routerObservation":observation,**counts}

def daemon(config_path,state,receiver_path,db_path,wake,probe_only=False):
    if os.environ.get("SWIFTBRIDGE_RADIUS_BILLING_MODE")!="controlled" or os.geteuid()!=0:
        raise ValueError("Explicit controlled billing activation and root required")
    state=Path(state);receiver=read_json(receiver_path)
    cfg=private_config(config_path);bindings,schedule=configured(cfg,state,receiver)
    if probe_only:
        for binding in bindings.values():
            if not probe_ready(origin=cfg["origin"],binding=binding["binding"],token=binding["gatewayToken"],key_material=binding["policyKey"]):
                raise ValueError("Gateway readiness not confirmed")
        print("Private gateway readiness confirmed; authorization still disabled",flush=True)
        return
    next_local={}
    while True:
        for ident,binding in bindings.items():
            now=int(time.time())
            pending=consume_wake(wake,ident)
            if not schedule.due(ident,now,pending):
                if now>=next_local.get(ident,0):
                    next_local[ident]=now+30
                    try:
                        state_row=read_cache(state/"policies"/(ident+".enc"),limited(state/"key"),binding["binding"])
                        if state_row["pendingDisconnect"]:
                            local_reconcile(binding_config=binding,receiver=receiver,state=state,db_path=db_path,now=now)
                    except Exception:pass
                continue
            result=run_once(binding_config=binding,receiver=receiver,origin=cfg["origin"],state=state,db_path=db_path)
            schedule.complete(ident,now,result["snapshotAcknowledged"])
            if result["snapshotAcknowledged"]:
                try:
                    state_row=read_cache(state/"policies"/(ident+".enc"),limited(state/"key"),binding["binding"])
                    future=[r["validUntil"] for r in state_row["policy"]["accounts"] if r["validUntil"]>now]
                    deadlines=[schedule.next[ident],max(now+10,state_row["policy"]["expiresAt"]-60),*future]
                    schedule.next[ident]=min(deadlines)
                except Exception:pass
            next_local[ident]=now+30
            # Pending disconnect confirmations should be retried promptly,
            # without another cloud snapshot poll. A subsequent payment wake
            # still takes priority. No ACK is treated as router-observed state.
            print("Managed RADIUS sync", "cache accepted" if result["snapshotAcknowledged"] else "cache unconfirmed",
                  "disconnect ACKs",result["acknowledged"],"unconfirmed",result["unconfirmed"],flush=True)
        time.sleep(2)

if __name__=="__main__":
    import sys
    try:
        if len(sys.argv) not in (6,7) or len(sys.argv)==7 and sys.argv[6]!="--probe-only":raise ValueError("Explicit config, state, NAS, spool and wake paths required")
        daemon(*sys.argv[1:6],probe_only=len(sys.argv)==7)
    except Exception as error:
        print("Managed RADIUS agent refused: "+type(error).__name__,file=sys.stderr)
        sys.exit(2)
