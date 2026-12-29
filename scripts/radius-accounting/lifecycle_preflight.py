#!/usr/bin/env python3
"""Read-only validation of the installed legacy NAS pilot. Docker inspect data
may contain secrets: use it privately, never print raw results or environment.
"""
import json
import os
import re
import stat
import subprocess
from pathlib import Path
from spool import receiver_config

NAMES=("wg-easy","swiftbridge-accounting-receiver-1","swiftbridge-accounting-worker-1",
       "swiftbridge-production-radius-auth-1","swiftbridge-managed-gateway",
       "swiftbridge-managed-relay-managed-router-relay-1")
ID=re.compile(r"[a-f0-9]{24}\Z")
IMAGE=re.compile(r"sha256:[a-f0-9]{64}\Z")
def inspect(names=NAMES):
    return {row["Name"].lstrip("/"):row for row in json.loads(subprocess.check_output(["docker","inspect",*names]))}
def one_mount(row,destination):
    matches=[m for m in row["Mounts"] if m["Destination"]==destination]
    if len(matches)!=1:raise ValueError("Required mount ambiguous or missing")
    return matches[0]
def running(row):
    return row.get("State",{}).get("Running") is True
def healthy(row):
    return running(row) and row["State"].get("Health",{}).get("Status")=="healthy"
def compose_identity(row):
    labels=row["Config"]["Labels"] or {}
    project=labels.get("com.docker.compose.project")
    wd=labels.get("com.docker.compose.project.working_dir")
    files=labels.get("com.docker.compose.project.config_files","").split(",")
    if not project or not wd or not wd.startswith('/opt/') or not files or any(not x.startswith('/opt/') for x in files):
        raise ValueError("Unrecognized Compose layout")
    return {"project":project,"workingDir":wd,"configFiles":files}
def validate(rows,tenant_id,router_id):
    if set(rows)!=set(NAMES) or not ID.fullmatch(tenant_id) or not ID.fullmatch(router_id):
        raise ValueError("Unexpected service inventory")
    if not healthy(rows["wg-easy"]) or not healthy(rows["swiftbridge-managed-gateway"]):
        raise ValueError("WireGuard health not confirmed")
    receiver,worker,auth,relay=[rows[n] for n in NAMES[1:4]+(NAMES[5],)]
    if not all(running(r) for r in (receiver,worker,auth,relay)):raise ValueError("Required service not running")
    ns="container:"+rows["wg-easy"]["Id"]
    if any(r["HostConfig"]["NetworkMode"] not in (ns,"container:wg-easy") for r in (receiver,auth)):
        raise ValueError("Unexpected legacy receiver or auth namespace")
    if receiver["HostConfig"].get("PortBindings") or auth["HostConfig"].get("PortBindings"):
        raise ValueError("Unexpected public RADIUS ports")
    r=one_mount(receiver,"/config/receiver.json");f=one_mount(worker,"/config/forwarder.json")
    if r["RW"] or f["RW"] or r["Type"]!="bind" or f["Type"]!="bind":
        raise ValueError("Private configs must be read-only binds")
    if one_mount(auth,"/config/receiver.json")["Source"]!=r["Source"]:
        raise ValueError("Authorization and accounting NAS config mismatch")
    spool1=one_mount(receiver,"/var/lib/swiftbridge-accounting");spool2=one_mount(worker,"/var/lib/swiftbridge-accounting")
    if any(m["Type"]!="volume" or not m["RW"] for m in (spool1,spool2)) or spool1.get("Name")!=spool2.get("Name") or spool1["Source"]!=spool2["Source"]:
        raise ValueError("Accounting spool not shared by receiver and worker")
    state=one_mount(auth,"/config/auth-state")
    if state["RW"] or state["Source"]!="/opt/swiftbridge-production-radius/state":
        raise ValueError("Unexpected authorization state")
    account=compose_identity(receiver)
    if account!=compose_identity(worker) or account["project"]!="swiftbridge-accounting":
        raise ValueError("Accounting project mismatch")
    managed=compose_identity(relay)
    if managed["project"]!="swiftbridge-managed-relay" or managed["workingDir"]!="/opt/swiftbridge-managed-gateway/relay":
        raise ValueError("Managed relay project mismatch")
    images={name:rows[name]["Image"] for name in (NAMES[1],NAMES[2],NAMES[3],NAMES[5])}
    if any(not IMAGE.fullmatch(v) for v in images.values()):raise ValueError("Invalid rollback image ID")
    return {"tenantId":tenant_id,"routerId":router_id,"receiverConfig":r["Source"],"forwarderConfig":f["Source"],"spoolVolume":spool1["Name"],"spoolSource":spool1["Source"],
        "labState":state["Source"],"accountingCompose":account,"managedCompose":managed,"images":images,
        "containerIds":{name:rows[name]["Id"] for name in NAMES},
        "wgContainer":rows["wg-easy"]["Id"],"managedContainer":rows["swiftbridge-managed-gateway"]["Id"],
        "memoryLimits":{name:rows[name]["HostConfig"]["Memory"] for name in (NAMES[1],NAMES[2],NAMES[3],NAMES[5])}}

def private_config(path):
    info=Path(path).lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_mode&0o007:
        raise ValueError("Private root-owned configuration required")
    return json.loads(Path(path).read_text())
def verify_nas(manifest):
    data=private_config(manifest["receiverConfig"])
    bind,peers,_=receiver_config(data)
    matches=[ip for ip,router in peers.items() if router==manifest["routerId"]]
    if bind!="10.8.0.1" or matches!=["10.8.0.2"]:raise ValueError("Unexpected controlled legacy NAS")
    state=Path(manifest["labState"])
    local=private_config(state/"bindings.json")
    if local.get("mode")!="lab-only" or local.get("routers")!=[{"tenantId":manifest["tenantId"],"routerId":manifest["routerId"]}]:
        raise ValueError("Existing lab authorization differs")
    return True
if __name__=="__main__":
    import sys
    try:
        if os.geteuid()!=0 or len(sys.argv)!=3:raise ValueError("Root and exact tenant/router IDs required")
        manifest=validate(inspect(),sys.argv[1],sys.argv[2]);verify_nas(manifest)
        # Only redacted operational metadata; never emit raw inspect or config.
        print(json.dumps(manifest,separators=(",",":")))
    except Exception as error:
        print("Preflight refused: "+type(error).__name__,file=sys.stderr);sys.exit(1)
