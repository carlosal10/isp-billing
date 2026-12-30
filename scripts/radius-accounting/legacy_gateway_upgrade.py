#!/usr/bin/env python3
"""Guarded upgrade of the already-active, single legacy-NAS billing gateway.
No live command is run unless explicitly invoking stage/apply/rollback as root.
Never restores an old cache, touches accounting, manages peers or changes routers.
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import signal
import subprocess
import sys
import time
import fcntl

BASE = Path("/opt/swiftbridge-radius-lifecycle")
STAGE_ROOT = Path("/opt/swiftbridge-radius-legacy-upgrades")
PROJECT = "swiftbridge-radius-billing"
NAMES = {s: f"{PROJECT}-{s}-1" for s in ("auth", "agent")}
KEEP = ("wg-easy", "swiftbridge-managed-gateway", "swiftbridge-accounting-receiver-1",
        "swiftbridge-accounting-worker-1", "swiftbridge-managed-relay-managed-router-relay-1",
        "swiftbridge-production-radius-auth-1")
GATE = "SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY"
HEX = re.compile(r"[a-f0-9]{40}")
IMAGE = re.compile(r"sha256:[a-f0-9]{64}")
STAGE_NAME = re.compile(r"[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}")

class Refused(Exception):
    pass

def need(condition, message):
    if not condition:
        raise Refused(message)

def run(*args, timeout=60):
    # Never emit command output/errors from Docker inspect, config or policy reads.
    try:
        return subprocess.run(args, check=True, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True, timeout=timeout).stdout.strip()
    except (subprocess.SubprocessError, OSError):
        raise Refused("Command failed: " + " ".join(args[:3])) from None

def docker(*args, timeout=60):
    return run("docker", *args, timeout=timeout)

def info(name):
    rows = json.loads(docker("inspect", name))
    need(len(rows) == 1, "Expected one exact Docker object")
    return rows[0]

def image_id(tag):
    ident = docker("image", "inspect", "-f", "{{.Id}}", tag)
    need(IMAGE.fullmatch(ident), "Invalid immutable image identity")
    return ident

def private_file(path):
    st = path.lstat()
    need(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022,
         "Expected a root-owned non-writable regular file")
    return path

def private_dir(path, *, wake=False):
    st = path.lstat()
    permitted = not st.st_mode & 0o022 or (wake and st.st_gid == 65532 and stat.S_IMODE(st.st_mode)==0o770)
    need(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and permitted,
         "Expected a root-owned non-writable directory")
    return path

def write(path, data):
    # New files only: an older stage may never be overwritten.
    with path.open("x", encoding="utf-8") as fh:
        json.dump(data, fh, sort_keys=True)
        fh.flush()
        os.fsync(fh.fileno())
    path.chmod(0o600)

def read(path):
    return json.loads(private_file(path).read_text())

def marker(path, text="verified\n"):
    with path.open("x") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())

def sha(path):
    return hashlib.sha256(private_file(path).read_bytes()).hexdigest()

def private_inputs(receiver):
    # No key or credential contents leave this VPS; only private hashes.
    paths=(Path(receiver),BASE/"gateway.json",BASE/"billing-state"/"key",
           BASE/"billing-state"/"bindings.json",BASE/"billing-state"/"sync-bindings.json")
    for path in paths:
        need(not private_file(path).stat().st_mode & 0o007,"Private credential/config permissions changed")
    return {str(path):sha(path) for path in paths}

def require_capacity():
    available = next(int(x.split()[1]) for x in Path("/proc/meminfo").read_text().splitlines()
                     if x.startswith("MemAvailable:")) // 1024
    need(available >= 300 and shutil.disk_usage("/opt").free >= 3*1024**3,
         "Need at least 300 MiB available RAM and 3 GiB free disk; no live changes")

def fixed_services():
    snapshots = {}
    for name in KEEP:
        d = info(name)
        state = d["State"]
        expected = name != "swiftbridge-production-radius-auth-1"
        need(state["Running"] is expected, "Unexpected running/stopped state: " + name)
        if name in ("wg-easy", "swiftbridge-managed-gateway"):
            need(state.get("Health",{}).get("Status") == "healthy", "Gateway unhealthy: " + name)
        snapshots[name] = {"id": d["Id"], "image":d["Image"], "started":state["StartedAt"]}
    return snapshots

def listeners():
    d=info("wg-easy")
    pid=str(d["State"]["Pid"])
    need(pid.isdigit() and int(pid)>0,"WireGuard namespace unavailable")
    for port in (1812,1813):
        lines = run("nsenter","-t",pid,"-n","ss","-H","-lun",f"sport = :{port}").splitlines()
        need(len(lines)==1 and f"10.8.0.1:{port}" in lines[0] and
             not any(v in lines[0] for v in (f"0.0.0.0:{port}",f"*:{port}",f"[::]:{port}")),
             "Expected exactly one private listener on UDP "+str(port))

def current_services():
    result={}
    for s,name in NAMES.items():
        d=info(name)
        labels=d["Config"]["Labels"] or {}
        need(d["State"]["Running"] and labels.get("com.docker.compose.project")==PROJECT
             and labels.get("com.docker.compose.service")==s, "Unexpected controlled container: "+s)
        need(not d["HostConfig"].get("PortBindings") and not d["HostConfig"].get("PublishAllPorts"),
             "Unexpected public port binding")
        net=d["HostConfig"]["NetworkMode"]
        need(net in ("container:wg-easy","container:"+info("wg-easy")["Id"]), "Unexpected network namespace")
        result[s]=d
    ids=docker("ps","-aq","--filter",f"label=com.docker.compose.project={PROJECT}").splitlines()
    need(len(ids)==2 and set(ids)=={d["Id"][:12] for d in result.values()}, "Unexpected billing Compose containers")
    return result

def env_map(values):
    if isinstance(values,dict):
        return values
    return dict(v.split("=",1) for v in values)

def validate_layout(config, services, *, expect_legacy=False):
    """Reject any compose/actual mount, command, listener or gate drift."""
    need(set(config["services"])=={"auth","agent"}, "Unexpected Compose services")
    shared={"/config/auth-state":str(BASE/"billing-state")}
    for s,d in services.items():
        c=config["services"][s]
        need(c.get("network_mode")=="container:wg-easy" and not c.get("ports")
             and not c.get("privileged") and not c.get("cap_add"),"Unexpected Compose network/privilege")
        env=env_map(c.get("environment",{}))
        actual=env_map(d["Config"]["Env"])
        need(env.get("SWIFTBRIDGE_RADIUS_BILLING_MODE")==actual.get("SWIFTBRIDGE_RADIUS_BILLING_MODE")=="controlled",
             "Expected controlled billing mode")
        need((env.get(GATE,"disabled")=="approved")==expect_legacy and
             (actual.get(GATE,"disabled")=="approved")==expect_legacy,"Unexpected compatibility flag")
        need(c.get("command")==d["Config"]["Cmd"],"Compose command changed")
        need(all(actual.get(k,"disabled" if k==GATE else None)==v for k,v in env.items()),"Compose environment drift")
        mounts={v["Destination"]:v for v in d["Mounts"]}
        expected={**shared,"/config/receiver.json":None}
        if s=="agent":
            expected.update({"/private/gateway.json":str(BASE/"gateway.json"),
                "/wake":"/opt/swiftbridge-managed-gateway/relay/radius-wake",
                "/var/lib/swiftbridge-accounting":None})
        need(set(mounts)==set(expected),"Unexpected container mounts")
        spec={v["target"]:v for v in c["volumes"]}
        need(set(spec)==set(expected),"Unexpected Compose mounts")
        for dest,path in expected.items():
            m,v=mounts[dest],spec[dest]
            if dest=="/var/lib/swiftbridge-accounting":
                volume=config["volumes"][v["source"]]["name"]
                need(m["Type"]=="volume" and m["Name"]==volume and not m["RW"],"Accounting spool drift")
            else:
                need(m["Type"]==v["type"]=="bind" and m["Source"]==v["source"]
                     and (path is None or m["Source"]==path),"Private mount drift")
                if dest in ("/config/receiver.json","/private/gateway.json"):
                    private_file(Path(m["Source"]))
                else:
                    private_dir(Path(m["Source"]),wake=dest=="/wake")
            writable=s=="agent" and dest in ("/config/auth-state","/wake")
            need(m["RW"] is writable and bool(v.get("read_only",False)) is not writable,"Mount permissions changed")
        need(d["HostConfig"].get("Memory")== (128 if s=="auth" else 96)*1024**2
             and d["HostConfig"].get("PidsLimit")== (64 if s=="auth" else 32)
             and d["HostConfig"].get("NanoCpus")== (500000000 if s=="auth" else 250000000),"Unexpected resource limits")
        need("no-new-privileges:true" in d["HostConfig"].get("SecurityOpt",[]) and not d["HostConfig"].get("Privileged") and not d["HostConfig"].get("CapAdd"),"Unexpected container security settings")
    receiver=next(v["Source"] for v in info("swiftbridge-accounting-receiver-1")["Mounts"] if v["Destination"]=="/config/receiver.json")
    for s,d in services.items():
        need(receiver==next(v["Source"] for v in d["Mounts"] if v["Destination"]=="/config/receiver.json"),"Receiver file differs")
        if s=="agent":
            spool=next(v["Name"] for v in d["Mounts"] if v["Destination"]=="/var/lib/swiftbridge-accounting")
            for name in ("swiftbridge-accounting-receiver-1","swiftbridge-accounting-worker-1"):
                need(any(v["Destination"]=="/var/lib/swiftbridge-accounting" and v.get("Name")==spool and v["RW"] for v in info(name)["Mounts"]),"Accounting spool differs")

def open_config():
    for p in ("auth-switched","applied","gateway-staged","runtime.env","staged-images.yml","source/compose.billing-controlled.yml"):
        private_file(BASE/p)
    args=("compose","--env-file",str(BASE/"runtime.env"),"-f",str(BASE/"source/compose.billing-controlled.yml"),
          "-f",str(BASE/"staged-images.yml"),"-p",PROJECT,"config","--format","json")
    return json.loads(docker(*args))

# Run with --network none and read-only mounts. Only nonsecret counts/revisions leave the container.
CACHE_CHECK = r'''
import sys,time,json
from pathlib import Path
sys.path.insert(0,"/app")
from production_auth import read_json,limited,validate_bindings,billing_bindings,validate_policy
from billing_cache import read_cache
state=Path("/config/auth-state")
local=read_json(state/"bindings.json")
assert local["mode"]=="billing"
_,nas=validate_bindings(read_json(Path("/config/receiver.json")),local)
assert set(nas)=={"10.8.0.2"}
bindings=billing_bindings(state,nas)
b=bindings["10.8.0.2"]
p=state/"policies"/(b["bindingId"]+".enc")
assert p.is_file() and not p.is_symlink()
assert set(x.name for x in p.parent.glob("*.enc"))=={p.name}
r=read_cache(p,limited(state/"key"),b)
validate_policy(r["policy"],nas,"billing")
print(json.dumps({"bindingId":b["bindingId"],"generation":r["generation"],"revision":r["revision"],
 "expiresAt":r["policy"]["expiresAt"],"accounts":len(r["policy"]["accounts"]),
 "pending":len(r["pendingDisconnect"])}))
'''
def inspect_cache(image, receiver):
    return json.loads(docker("run","--rm","--network","none","--read-only","--pids-limit","16",
        "--memory","64m","--entrypoint","/usr/bin/python3",
        "-v",str(BASE/"billing-state")+":/config/auth-state:ro",
        "-v",receiver+":/config/receiver.json:ro", image,"-c",CACHE_CHECK))

def safe_cache(cache, prior=None, *, fresh=True):
    need(re.fullmatch("[a-f0-9]{24}",cache["bindingId"]) and type(cache["generation"]) is int
         and type(cache["revision"]) is int and cache["generation"]>0 and cache["revision"]>0,
         "Invalid cache identity")
    need(type(cache["accounts"]) is int and type(cache["pending"]) is int and cache["accounts"]==0 and cache["pending"]==0,
         "A paid authorization or pending disconnect exists; use a separately reviewed live migration plan")
    need(not fresh or cache["expiresAt"]>int(time.time())+120,"Cache lease is not sufficiently fresh")
    if prior:
        need(cache["bindingId"]==prior["bindingId"] and cache["generation"]==prior["generation"]
             and cache["revision"]>=prior["revision"],"Policy generation or identity changed; stop for review")

def frozen_config(original, tags, legacy):
    cfg=json.loads(json.dumps(original))
    for s,v in cfg["services"].items():
        v.pop("build",None)
        v["image"]=tags[s]
        v["pull_policy"]="never"
        v["environment"][GATE]="approved" if legacy else "disabled"
    return cfg

def compose(stage, file, *args):
    return docker("compose","--project-directory",str(BASE/"source"),"-p",PROJECT,
                  "-f",str(stage/file),*args,timeout=120)

def verify_images(manifest):
    for table in ("previous","candidate"):
        for s,image in manifest[table].items():
            need(image_id(image["tag"])==image["id"],"Staged/rollback image changed")

def service_fingerprint(services):
    return {s:{"id":v["Id"],"image":v["Image"],"started":v["State"]["StartedAt"]} for s,v in services.items()}

def wait_ready(stage,manifest,table,legacy):
    tags=manifest[table]
    for _ in range(45):
        try:
            services=current_services()
            if all(services[s]["Image"]==tags[s]["id"] for s in NAMES):
                ac,ag=services["auth"]["Id"],services["agent"]["Id"]
                if ("Ready to process requests" in docker("logs","--tail","100",ac)
                    and "Managed RADIUS sync cache accepted" in docker("logs","--tail","40",ag)):
                    cfg=read(stage/("candidate.json" if legacy else "rollback.json"))
                    validate_layout(cfg,services,expect_legacy=legacy)
                    listeners()
                    need(fixed_services()==manifest["unchanged"],"Unrelated service changed")
                    cache=inspect_cache(tags["auth"]["id"],manifest["receiver"])
                    safe_cache(cache,manifest["cache"])
                    # Running FreeRADIUS uses a root-written runtime flag, not an inherited exec env.
                    if legacy:
                        result=docker("exec",ac,"/usr/bin/python3","-c",
                          "import json;print(json.load(open('/run/swiftbridge-radius-auth/nas.json'))['legacyCompatibility'] is True)")
                        need(result=="True","Auth runtime compatibility not confirmed")
                    return
        except Refused:
            pass
        time.sleep(2)
    raise Refused("Auth listener/agent receipt or unchanged infrastructure not confirmed")

def stage_upgrade(source, revision):
    need(HEX.fullmatch(revision) and run("git","-C",str(source),"rev-parse","HEAD")==revision,
         "Source must be the approved exact commit")
    need(not run("git","-C",str(source),"status","--porcelain","--untracked-files=all","--","scripts/radius-accounting"),
         "Source upgrade directory is dirty")
    require_capacity()
    unchanged=fixed_services()
    listeners()
    services=current_services()
    original=open_config()
    validate_layout(original,services)
    for s in NAMES:
        need(image_id(original["services"][s]["image"])==services[s]["Image"],"Original image tag drift")
    receiver=next(v["Source"] for v in services["auth"]["Mounts"] if v["Destination"]=="/config/receiver.json")
    config_hashes=private_inputs(receiver)
    cache=inspect_cache(services["auth"]["Image"],receiver)
    safe_cache(cache)
    identity=datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")+"-"+revision[:12]
    stage=STAGE_ROOT/identity
    stage.mkdir(mode=0o700)
    previous,candidate={},{}
    src=source/"scripts/radius-accounting"
    for s,dockerfile in (("auth","Dockerfile.production-auth"),("agent","Dockerfile.billing-agent")):
        require_capacity()
        old=services[s]["Image"]
        rollback_tag=f"swiftbridge-radius-rollback/{s}:{identity.lower()}"
        new_tag=f"swiftbridge-radius-upgrade/{s}:{identity.lower()}"
        docker("tag",old,rollback_tag)
        docker("build","--quiet","-t",new_tag,"-f",str(src/dockerfile),str(src),timeout=600)
        previous[s]={"tag":rollback_tag,"id":image_id(rollback_tag)}
        candidate[s]={"tag":new_tag,"id":image_id(new_tag)}
        need(previous[s]["id"]==old and candidate[s]["id"]!=old,"Unexpected built image identity")
    # Validate the newly built agent imports, and both images agree on freeRADIUS group.
    for s in NAMES:
        g=docker("run","--rm","--network","none","--read-only","--entrypoint","/usr/bin/python3",
                 candidate[s]["id"],"-c","import pwd,sys;sys.path.insert(0,'/app');import production_auth,billing_cache;print(pwd.getpwnam('freerad').pw_gid)")
        need(g.isdigit() and int(g)==(BASE/"billing-state"/"key").stat().st_gid,"RADIUS group changed")
    docker("run","--rm","--network","none","--read-only","--entrypoint","/usr/bin/python3",candidate["agent"]["id"],
           "-c","import sys;sys.path.insert(0,'/app');import billing_agent,billing_sync;assert callable(billing_sync.legacy_capability_mac)")
    now=inspect_cache(candidate["auth"]["id"],receiver)
    safe_cache(now,cache)
    # Encrypted cache copy is evidence only: never used to restore access policy.
    cache_path=BASE/"billing-state"/"policies"/(cache["bindingId"]+".enc")
    dest=stage/"policy-before.enc"
    shutil.copyfile(private_file(cache_path),dest)
    dest.chmod(0o600)
    installer=stage/"legacy_gateway_upgrade.py"
    shutil.copyfile(src/"legacy_gateway_upgrade.py",installer)
    installer.chmod(0o700)
    write(stage/"rollback.json",frozen_config(original,{s:v["tag"] for s,v in previous.items()},False))
    write(stage/"candidate.json",frozen_config(original,{s:v["tag"] for s,v in candidate.items()},True))
    for file in ("rollback.json","candidate.json"):
        compose(stage,file,"config","-q")
    manifest={"source":revision,"cache":now,"receiver":receiver,"unchanged":unchanged,
              "services":service_fingerprint(services),"previous":previous,"candidate":candidate,"privateInputHashes":config_hashes,
              "configHashes":{name:sha(stage/name) for name in ("rollback.json","candidate.json","policy-before.enc","legacy_gateway_upgrade.py")},
              "originalHashes":{name:sha(BASE/name) for name in ("runtime.env","staged-images.yml","source/compose.billing-controlled.yml")}}
    need(private_inputs(receiver)==config_hashes,"Private input files changed while staging")
    need(fixed_services()==unchanged and service_fingerprint(current_services())==manifest["services"],
         "Live services changed while staging")
    listeners()
    write(stage/"manifest.json",manifest)
    marker(stage/"staged")
    print("LEGACY GATEWAY UPGRADE STAGED ONLY")
    print("Stage directory:",stage)
    print("Two staged images, immutable rollback images and encrypted policy evidence saved.")
    print("Existing services unchanged; no compatibility or subscriber activation.")

def load_stage(path):
    need(path.parent==STAGE_ROOT and STAGE_NAME.fullmatch(path.name),"Select exact staged upgrade directory")
    private_dir(path)
    need(stat.S_IMODE(path.stat().st_mode)==0o700,"Stage directory must be private")
    private_file(path/"staged")
    m=read(path/"manifest.json")
    for name,digest in m["configHashes"].items():
        need(name in ("rollback.json","candidate.json","policy-before.enc","legacy_gateway_upgrade.py") and sha(path/name)==digest,"Staged artifact drift")
    for name,digest in m["originalHashes"].items():
        need(name in ("runtime.env","staged-images.yml","source/compose.billing-controlled.yml") and sha(BASE/name)==digest,"Original control files changed")
    need(sha(Path(__file__).resolve())==m["configHashes"]["legacy_gateway_upgrade.py"],"Use exact staged installer")
    need(private_inputs(m["receiver"])==m["privateInputHashes"],"Private input files changed")
    verify_images(m)
    need(fixed_services()==m["unchanged"],"Unrelated services changed since staging")
    return m

def verify_recoverable(stage,m):
    # Rollback may follow a partially recreated/stopped service, but nothing
    # outside the staged pair or on an unexpected image may be replaced.
    ids=docker("ps","-aq","--filter",f"label=com.docker.compose.project={PROJECT}").splitlines()
    need(len(ids)<=2,"Unexpected billing project inventory")
    seen=set()
    for ident in ids:
        d=info(ident)
        s=d["Config"]["Labels"].get("com.docker.compose.service")
        need(s in NAMES and s not in seen and d["Name"]=="/"+NAMES[s],"Unknown billing service")
        seen.add(s)
        old=d["Image"]==m["previous"][s]["id"]
        new=d["Image"]==m["candidate"][s]["id"]
        need(old or new,"Unexpected live billing image")
        need(d["HostConfig"]["NetworkMode"] in ("container:wg-easy","container:"+info("wg-easy")["Id"])
              and not d["HostConfig"].get("PortBindings") and not d["HostConfig"].get("PublishAllPorts"),"Unexpected rollback network scope")
        cfg=read(stage/("rollback.json" if old else "candidate.json"))
        validate_layout(cfg,{s:d},expect_legacy=new)

def restore(stage,m):
    verify_recoverable(stage,m)
    # Never restore stale policy bytes or re-enable the pre-billing lab service.
    safe_cache(inspect_cache(m["candidate"]["auth"]["id"],m["receiver"]),m["cache"],fresh=False)
    compose(stage,"rollback.json","stop","agent")
    try:
        safe_cache(inspect_cache(m["candidate"]["auth"]["id"],m["receiver"]),m["cache"],fresh=False)
    except BaseException:
        # A newer payment/policy must not be rolled back; resume the candidate writer.
        compose(stage,"candidate.json","start","agent")
        raise
    compose(stage,"rollback.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","auth")
    compose(stage,"rollback.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","agent")
    wait_ready(stage,m,"previous",False)
    marker(stage/"rolled-back")
    print("PREVIOUS BILLING AUTH AND AGENT RESTORED; live cache retained")

def apply_upgrade(stage):
    m=load_stage(stage)
    need(not any((stage/p).exists() for p in ("applying","applied","rolled-back")),"Stage already used; inspect")
    require_capacity()
    services=current_services()
    need(service_fingerprint(services)==m["services"],"Billing containers changed since staging")
    validate_layout(open_config(),services)
    listeners()
    safe_cache(inspect_cache(m["candidate"]["auth"]["id"],m["receiver"]),m["cache"])
    marker(stage/"applying")
    replacing=False
    try:
        compose(stage,"candidate.json","stop","agent")
        # Stop the only cloud cache writer, then verify the generation again.
        safe_cache(inspect_cache(m["candidate"]["auth"]["id"],m["receiver"]),m["cache"])
        replacing=True
        compose(stage,"candidate.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","auth")
        compose(stage,"candidate.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","agent")
        wait_ready(stage,m,"candidate",True)
        marker(stage/"applied")
        print("LEGACY GATEWAY UPGRADE VERIFIED; application migration gate must remain off")
    except BaseException:
        print("Upgrade unconfirmed; checking eligibility for rollback",file=sys.stderr)
        try:
            if replacing:
                restore(stage,m)
            else:
                # The original agent was only stopped, not recreated. Resume it.
                compose(stage,"rollback.json","start","agent")
                wait_ready(stage,m,"previous",False)
                marker(stage/"rolled-back")
        except BaseException:
            print("ROLLBACK NOT VERIFIED; do not rerun or enable migration. Inspect live services.",file=sys.stderr)
        raise

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode",choices=("stage","apply","rollback"))
    parser.add_argument("target")
    parser.add_argument("approval")
    args=parser.parse_args()
    need(os.geteuid()==0,"Root required on the gateway VPS")
    os.umask(0o077)
    private_dir(BASE)
    STAGE_ROOT.mkdir(mode=0o700,exist_ok=True)
    private_dir(STAGE_ROOT)
    # Prevent concurrent operator runs. No service/state files are changed.
    with (STAGE_ROOT/"upgrade.lock").open("a") as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("Another upgrade is in progress") from None
        if args.mode=="stage":
            need(HEX.fullmatch(args.approval),"Supply exact approved source commit")
            stage_upgrade(Path(args.target).resolve(),args.approval)
        elif args.mode=="apply":
            need(args.approval=="APPLY-GATED-LEGACY-UPGRADE","Explicit apply approval required")
            apply_upgrade(Path(args.target))
        else:
            need(args.approval=="ROLLBACK-NO-LEGACY-MIGRATIONS","Confirm application gate off and no migration since staging")
            p=Path(args.target);m=load_stage(p)
            need((p/"applying").is_file() and not (p/"rolled-back").exists(),"No outstanding stage to restore")
            restore(p,m)

if __name__=="__main__":
    def interrupt(_signum,_frame):
        raise Refused("Operator session interrupted")
    signal.signal(signal.SIGHUP,interrupt)
    signal.signal(signal.SIGTERM,interrupt)
    try:
        main()
    except Refused as exc:
        print("STOP:",str(exc),file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print("STOP: controlled upgrade refused ("+type(exc).__name__+")",file=sys.stderr)
        sys.exit(1)
