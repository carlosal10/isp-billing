import copy
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, call, MagicMock
import legacy_gateway_upgrade as u

BASE=u.BASE
NOW=int(time.time())
CACHE={"bindingId":"a"*24,"revision":20,"generation":2,"expiresAt":NOW+1000,"accounts":0,"pending":0}

def topology():
    mounts={
        "/config/auth-state":("bind",str(BASE/"billing-state")),
        "/config/receiver.json":("bind","/opt/fixture/receiver.json"),
        "/private/gateway.json":("bind",str(BASE/"gateway.json")),
        "/wake":("bind","/opt/swiftbridge-managed-gateway/relay/radius-wake"),
        "/var/lib/swiftbridge-accounting":("volume","actual-spool"),
    }
    config={"services":{},"volumes":{"spool":{"name":"actual-spool","external":True}}}
    services={}
    for s in u.NAMES:
        dests=list(mounts)[:2] if s=="auth" else list(mounts)
        cmd=["serve","/config/receiver.json"] if s=="auth" else ["/private/gateway.json","/config/auth-state","/config/receiver.json","/var/lib/swiftbridge-accounting/queue.sqlite3","/wake"]
        c=config["services"][s]={"image":"old/"+s,"command":cmd,"network_mode":"container:wg-easy","environment":{"SWIFTBRIDGE_RADIUS_BILLING_MODE":"controlled"},"volumes":[],"mem_limit":"128m" if s=="auth" else "96m","build":{"context":"fixture"}}
        d=services[s]={"Config":{"Cmd":cmd,"Env":["SWIFTBRIDGE_RADIUS_BILLING_MODE=controlled"]},"HostConfig":{"Memory":(128 if s=="auth" else 96)*1024**2,"PidsLimit":64 if s=="auth" else 32,"NanoCpus":500000000 if s=="auth" else 250000000,"SecurityOpt":["no-new-privileges:true"]},"Mounts":[]}
        for dest in dests:
            kind,source=mounts[dest]
            rw=s=="agent" and dest in ("/config/auth-state","/wake")
            c["volumes"].append({"type":kind,"source":source if kind=="bind" else "spool","target":dest,"read_only":not rw})
            d["Mounts"].append({"Type":kind,"Source":source,"Name":source if kind=="volume" else None,"Destination":dest,"RW":rw})
    return config,services

def other_info(_):
    return {"Mounts":[{"Destination":"/config/receiver.json","Source":"/opt/fixture/receiver.json"},
                      {"Destination":"/var/lib/swiftbridge-accounting","Name":"actual-spool","RW":True}]}

class Guards(unittest.TestCase):
    def test_cache_requires_no_authorization_or_pending_disconnect(self):
        u.safe_cache(CACHE)
        for diff in ({"accounts":1},{"pending":1},{"generation":0},{"revision":0},{"expiresAt":NOW+1},{"bindingId":"not-a-binding"},{"accounts":False}):
            with self.subTest(diff=diff),self.assertRaises(u.Refused):
                u.safe_cache({**CACHE,**diff})
    def test_revision_may_advance_but_generation_must_not(self):
        u.safe_cache({**CACHE,"revision":21},CACHE)
        for diff in ({"bindingId":"b"*24},{"generation":3},{"revision":19}):
            with self.subTest(diff=diff),self.assertRaises(u.Refused):
                u.safe_cache({**CACHE,**diff},CACHE)
    def test_rollback_does_not_require_fresh_lease_but_requires_empty_cache(self):
        u.safe_cache({**CACHE,"expiresAt":NOW-1},CACHE,fresh=False)
        with self.assertRaises(u.Refused):
            u.safe_cache({**CACHE,"accounts":1},CACHE,fresh=False)
    def test_original_layout_checks_exact_mounts_and_scope(self):
        cfg,services=topology()
        with patch.object(u,"private_dir"),patch.object(u,"private_file"),patch.object(u,"info",side_effect=other_info):
            u.validate_layout(cfg,services)
            for change in (
                lambda c,d:c["services"]["auth"].update({"ports":["1812:1812/udp"]}),
                lambda c,d:d["agent"]["Mounts"][2].update({"Source":"/tmp/other"}),
                lambda c,d:d["auth"]["Mounts"][0].update({"RW":True}),
                lambda c,d:d["auth"]["HostConfig"].update({"Memory":0}),
                lambda c,d:d["agent"]["HostConfig"].update({"Privileged":True}),
                lambda c,d:d["agent"]["Config"]["Env"].append(u.GATE+"=approved"),
                lambda c,d:c["services"]["auth"].update({"network_mode":"host"}),
                lambda c,d:d["agent"]["Mounts"][-1].update({"Name":"wrong-spool"}),
                lambda c,d:c["services"].update({"other":{}}),
            ):
                c,d=copy.deepcopy(cfg),copy.deepcopy(services)
                change(c,d)
                with self.assertRaises(u.Refused):u.validate_layout(c,d)
    def test_frozen_configs_change_only_images_and_gate(self):
        cfg,_=topology()
        saved=copy.deepcopy(cfg)
        frozen=u.frozen_config(cfg,{"auth":"fixture-auth:stage","agent":"fixture-agent:stage"},True)
        self.assertEqual(cfg,saved)
        self.assertIsNot(frozen,cfg)
        for s,c in frozen["services"].items():
            self.assertEqual(c["volumes"],cfg["services"][s]["volumes"])
            self.assertEqual(c["network_mode"],"container:wg-easy")
            self.assertEqual(c["command"],cfg["services"][s]["command"])
            self.assertEqual(c["environment"][u.GATE],"approved")
            self.assertNotIn("build",c)
            self.assertEqual(c["pull_policy"],"never")
        rollback=u.frozen_config(cfg,{"auth":"old:a","agent":"old:b"},False)
        self.assertEqual(rollback["services"]["auth"]["environment"][u.GATE],"disabled")
    def test_new_runtime_gate_requires_both_services(self):
        cfg,services=topology()
        cfg=u.frozen_config(cfg,{"auth":"new:a","agent":"new:b"},True)
        for row in services.values():row["Config"]["Env"].append(u.GATE+"=approved")
        with patch.object(u,"private_dir"),patch.object(u,"private_file"),patch.object(u,"info",side_effect=other_info):
            u.validate_layout(cfg,services,expect_legacy=True)
            services["agent"]["Config"]["Env"].pop()
            with self.assertRaises(u.Refused):u.validate_layout(cfg,services,expect_legacy=True)

class Sequence(unittest.TestCase):
    def manifest(self):
        return {"candidate":{"auth":{"id":"new-auth"},"agent":{"id":"new-agent"}},
                "previous":{"auth":{"id":"old-auth"},"agent":{"id":"old-agent"}},
                "receiver":"fixture","cache":CACHE,"services":{"fixture":"old"}}
    def apply(self,stage,caches,fail=None):
        manifest=self.manifest()
        with patch.object(u,"load_stage",return_value=manifest),patch.object(u,"require_capacity"),patch.object(u,"current_services"),patch.object(u,"service_fingerprint",return_value=manifest["services"]),patch.object(u,"validate_layout"),patch.object(u,"open_config"),patch.object(u,"listeners"),patch.object(u,"inspect_cache",side_effect=caches),patch.object(u,"compose",side_effect=fail) as compose,patch.object(u,"wait_ready") as ready,patch.object(u,"restore") as restore:
            try:u.apply_upgrade(stage);error=None
            except u.Refused as exc:error=exc
            return error,compose.call_args_list,restore.call_count,ready.call_args_list
    def test_apply_guard_failure_before_mutation(self):
        with tempfile.TemporaryDirectory() as d:
            stage=Path(d)
            error,calls,restores,_=self.apply(stage,[{**CACHE,"accounts":1}])
            self.assertIsInstance(error,u.Refused);self.assertEqual(calls,[]);self.assertEqual(restores,0)
            self.assertFalse((stage/"applying").exists())
    def test_cache_drift_after_stopping_agent_resumes_old_agent_without_recreate(self):
        with tempfile.TemporaryDirectory() as d:
            stage=Path(d)
            error,calls,restores,_=self.apply(stage,[CACHE,{**CACHE,"generation":3}])
            self.assertIsInstance(error,u.Refused);self.assertEqual(restores,0)
            self.assertEqual(calls,[call(stage,"candidate.json","stop","agent"),call(stage,"rollback.json","start","agent")])
    def test_success_only_recreates_two_services(self):
        with tempfile.TemporaryDirectory() as d:
            stage=Path(d);error,calls,restores,_=self.apply(stage,[CACHE,CACHE])
            self.assertIsNone(error);self.assertEqual(restores,0)
            self.assertEqual(calls,[call(stage,"candidate.json","stop","agent"),
                call(stage,"candidate.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","auth"),
                call(stage,"candidate.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","agent")])
            self.assertTrue((stage/"applied").exists())
    def test_failed_recreate_invokes_rollback(self):
        with tempfile.TemporaryDirectory() as d:
            stage=Path(d)
            error,calls,restores,_=self.apply(stage,[CACHE,CACHE],[None,u.Refused("failed")])
            self.assertIsInstance(error,u.Refused);self.assertEqual(restores,1)
            self.assertFalse((stage/"applied").exists())
    def test_restore_refuses_changed_generation_before_stopping_anything(self):
        with tempfile.TemporaryDirectory() as d, patch.object(u,"verify_recoverable"),patch.object(u,"inspect_cache",return_value={**CACHE,"generation":3}),patch.object(u,"compose") as compose:
            with self.assertRaises(u.Refused):u.restore(Path(d),self.manifest())
            compose.assert_not_called()
    def test_restore_rechecks_after_stop_and_resumes_on_drift(self):
        with tempfile.TemporaryDirectory() as d,patch.object(u,"verify_recoverable"),patch.object(u,"inspect_cache",side_effect=[CACHE,{**CACHE,"generation":3}]),patch.object(u,"compose") as compose:
            stage=Path(d)
            with self.assertRaises(u.Refused):u.restore(stage,self.manifest())
            self.assertEqual(compose.call_args_list,[call(stage,"rollback.json","stop","agent"),call(stage,"candidate.json","start","agent")])
    def test_restore_never_writes_live_policy_or_other_services(self):
        with tempfile.TemporaryDirectory() as d,patch.object(u,"verify_recoverable"),patch.object(u,"inspect_cache",return_value=CACHE),patch.object(u,"compose") as compose,patch.object(u,"wait_ready"):
            stage=Path(d);(stage/"policy-before.enc").write_bytes(b"evidence")
            u.restore(stage,self.manifest())
            self.assertEqual(compose.call_args_list,[call(stage,"rollback.json","stop","agent"),
              call(stage,"rollback.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","auth"),
              call(stage,"rollback.json","up","-d","--no-deps","--no-build","--pull","never","--force-recreate","agent")])
            self.assertEqual((stage/"policy-before.enc").read_bytes(),b"evidence")
            self.assertTrue((stage/"rolled-back").exists())

class StageOnly(unittest.TestCase):
    def test_stage_builds_private_artifacts_without_start_stop_or_recreate(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);base=root/"installed";stages=root/"stages";source=root/"checkout"
            stages.mkdir();(base/"billing-state"/"policies").mkdir(parents=True)
            (base/"billing-state"/"key").write_bytes(b"fixture-key")
            (base/"billing-state"/"policies"/(CACHE["bindingId"]+".enc")).write_bytes(b"encrypted fixture")
            (source/"scripts/radius-accounting").mkdir(parents=True)
            Path(source/"scripts/radius-accounting/legacy_gateway_upgrade.py").write_bytes(Path(u.__file__).read_bytes())
            cfg,services=topology()
            for s in services:
                services[s]["Image"]="old-"+s
                services[s]["State"]={"StartedAt":"before"}
                services[s]["Id"]="old-container-"+s
            revision="a"*40
            def fake_run(*args,**_):return revision if args[-1]=="HEAD" else ""
            def img(tag):
                if tag.startswith("old/"):return "old-"+tag.split("/")[-1]
                if tag.startswith("swiftbridge-radius-rollback/"):return "old-"+tag.split("/")[-1].split(":")[0]
                return "new-"+tag.split("/")[-1].split(":")[0]
            def fake_docker(*args,**_):
                if args[0]=="run" and "pw_gid" in args[-1]:return str((base/"billing-state"/"key").stat().st_gid)
                return ""
            with patch.object(u,"BASE",base),patch.object(u,"STAGE_ROOT",stages),patch.object(u,"run",side_effect=fake_run),patch.object(u,"require_capacity"),patch.object(u,"fixed_services",return_value={"unrelated":"unchanged"}),patch.object(u,"listeners"),patch.object(u,"current_services",return_value=services),patch.object(u,"open_config",return_value=cfg),patch.object(u,"validate_layout"),patch.object(u,"private_inputs",return_value={"fixture":"hash"}),patch.object(u,"inspect_cache",return_value=CACHE),patch.object(u,"image_id",side_effect=img),patch.object(u,"docker",side_effect=fake_docker) as docker,patch.object(u,"compose") as compose,patch.object(u,"private_file",side_effect=lambda p:p),patch.object(u,"sha",return_value="fixture-digest"):
                u.stage_upgrade(source,revision)
                stage=next(stages.iterdir())
                self.assertTrue((stage/"staged").exists())
                self.assertFalse((stage/"applying").exists())
                self.assertEqual((stage/"policy-before.enc").read_bytes(),b"encrypted fixture")
                self.assertEqual(compose.call_args_list,[call(stage,"rollback.json","config","-q"),call(stage,"candidate.json","config","-q")])
                self.assertEqual({c.args[0] for c in docker.call_args_list},{"tag","build","run"})
                self.assertTrue(all("--network" in c.args and "none" in c.args for c in docker.call_args_list if c.args[0]=="run"))
                self.assertTrue((stage/"legacy_gateway_upgrade.py").is_file())
    def test_recoverable_rejects_unexpected_image_before_rollback(self):
        row={"Config":{"Labels":{"com.docker.compose.service":"auth"}},"Name":"/"+u.NAMES["auth"],"Image":"unexpected"}
        m=Sequence().manifest()
        with patch.object(u,"docker",return_value="fixture-id"),patch.object(u,"info",return_value=row),patch.object(u,"read") as read:
            with self.assertRaises(u.Refused):u.verify_recoverable(Path("/not-used"),m)
            read.assert_not_called()
