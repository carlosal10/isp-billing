import base64
import copy
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from cryptography.exceptions import InvalidTag
from billing_cache import apply, open_envelope, read_cache

ROOT=Path(__file__).resolve().parents[2]
BINDING=dict(zip(("bindingId","tenantId","routerId","radiusServerId"),[x*24 for x in "abcd"]))
NOW=1700000000
REQUEST="f"*32
WIRE=bytes([23])*32
LOCAL=bytes([24])*32

def envelope(revision=1,**changes):
    # Cross-language test: a real Node.js server-side ciphertext must be
    # accepted by Python, without sharing any real account or credential.
    policy={"version":1,"mode":"billing","issuedAt":NOW,"expiresAt":NOW+600,"accounts":[{
        "tenantId":BINDING["tenantId"],"routerId":BINDING["routerId"],"username":"test","password":"FakePass123",
        "profile":"Basic","rateLimit":"7M/3M","enabled":True,"validUntil":NOW+3600,"ipAddress":None}]}
    policy.update(changes)
    payload={"binding":{**BINDING,"_id":BINDING["bindingId"],"enabled":True,"approvedBy":"e"*24},
        "revision":revision,"requestNonce":REQUEST,"policy":policy,"keyMaterial":base64.b64encode(WIRE).decode()}
    return subprocess.check_output(["node","-e","const fs=require('fs');const {encryptPolicy}=require('./server/services/managedRadiusPolicyEnvelope');process.stdout.write(JSON.stringify(encryptPolicy(JSON.parse(fs.readFileSync(0,'utf8')))));"],cwd=ROOT,input=json.dumps(payload).encode())

class BillingCacheTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw=envelope()
    def test_interoperability(self):
        payload=open_envelope(json.loads(self.raw),BINDING,REQUEST,WIRE,NOW)
        self.assertEqual(payload["revision"],1)
        self.assertEqual(payload["policy"]["accounts"][0]["password"],"FakePass123")
        self.assertNotIn(b"FakePass123", self.raw)
    def test_keys_tampering_scope_and_freshness(self):
        item=json.loads(self.raw)
        for field,value in [("tenantId","e"*24),("routerId","a"*24),("revision",2),("requestNonce","a"*32)]:
            with self.assertRaises((ValueError,InvalidTag)):
                open_envelope({**item,field:value},BINDING,REQUEST,WIRE,NOW)
        with self.assertRaises(InvalidTag):open_envelope(item,BINDING,REQUEST,LOCAL,NOW)
        with self.assertRaises(ValueError):open_envelope(item,BINDING,REQUEST,WIRE,NOW+601)
        with self.assertRaises(ValueError):open_envelope(item,BINDING,REQUEST,WIRE,NOW+121)
    def test_atomic_cached_revision_suspension_and_replay(self):
        def writer(path,data,group):
            tmp=path.with_suffix(".tmp");tmp.write_bytes(data);tmp.replace(path)
        with tempfile.TemporaryDirectory() as d,patch("billing_cache.write_private",side_effect=writer):
            self.assertEqual(apply(self.raw,BINDING,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW),1)
            cache=Path(d)/(BINDING["bindingId"]+".enc")
            self.assertEqual(read_cache(cache,LOCAL,BINDING)["revision"],1)
            self.assertNotIn(b"FakePass123",cache.read_bytes())
            denied=envelope(2,accounts=[])
            self.assertEqual(apply(denied,BINDING,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW),2)
            with self.assertRaises(ValueError):apply(self.raw,BINDING,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW)
            self.assertEqual(read_cache(cache,LOCAL,BINDING)["policy"]["accounts"],[])
            self.assertEqual(read_cache(cache,LOCAL,BINDING)["pendingDisconnect"],["test"])
            restored=envelope(3)
            self.assertEqual(apply(restored,BINDING,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW),3)
            self.assertEqual(read_cache(cache,LOCAL,BINDING)["pendingDisconnect"],[])
            with self.assertRaises(ValueError):apply(denied,BINDING,REQUEST,WIRE,WIRE,d,os.getgid(),NOW)

    def test_billing_lookup_selects_exact_bound_cache(self):
        from production_auth import billing_bindings,billing_decide
        bound={**BINDING,"sourceIp":"10.8.0.2"}
        nas={"10.8.0.2":{"tenantId":BINDING["tenantId"],"routerId":BINDING["routerId"]}}
        with tempfile.TemporaryDirectory() as d,patch("billing_cache.write_private",side_effect=lambda path,data,group:path.write_bytes(data)):
            state=Path(d);(state/"key").write_bytes(LOCAL);(state/"policies").mkdir()
            (state/"sync-bindings.json").write_text(json.dumps({"version":1,"bindings":[bound]}))
            context={"nas":nas,"billingBindings":billing_bindings(state,nas)}
            self.assertIsNone(billing_decide(state,context,"10.8.0.2","test",NOW))
            apply(self.raw,bound,REQUEST,WIRE,LOCAL,state/"policies",os.getgid(),NOW)
            self.assertIsNotNone(billing_decide(state,context,"10.8.0.2","test",NOW))
            self.assertIsNone(billing_decide(state,context,"10.8.0.3","test",NOW))
            apply(envelope(2,accounts=[]),bound,REQUEST,WIRE,LOCAL,state/"policies",os.getgid(),NOW)
            self.assertIsNone(billing_decide(state,context,"10.8.0.2","test",NOW))

    def test_legacy_policy_requires_explicit_local_agent_flag(self):
        p=open_envelope(json.loads(self.raw),BINDING,REQUEST,WIRE,NOW)["policy"]
        row={**p["accounts"][0],"password":"Ab123","legacyCredential":True,"callerId":"AA:BB:CC:DD:EE:FF"}
        raw=envelope(2,accounts=[row]);self.assertNotIn(b"Ab123",raw)
        with patch.dict(os.environ,{"SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY":"disabled"}):
            with self.assertRaises(ValueError):open_envelope(json.loads(raw),BINDING,REQUEST,WIRE,NOW)
        with patch.dict(os.environ,{"SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY":"approved"}):
            self.assertEqual(open_envelope(json.loads(raw),BINDING,REQUEST,WIRE,NOW)["policy"]["accounts"][0]["legacyCredential"],True)

    def test_legacy_lookup_uses_root_written_runtime_capability_not_exec_environment(self):
        from production_auth import billing_bindings,billing_decide
        bound={**BINDING,"sourceIp":"10.8.0.2"}
        nas={"10.8.0.2":{"tenantId":BINDING["tenantId"],"routerId":BINDING["routerId"]}}
        row={**open_envelope(json.loads(self.raw),BINDING,REQUEST,WIRE,NOW)["policy"]["accounts"][0],"password":"Ab123","legacyCredential":True,"callerId":"AA:BB:CC:DD:EE:FF"}
        raw=envelope(2,accounts=[row])
        with tempfile.TemporaryDirectory() as d,patch("billing_cache.write_private",side_effect=lambda path,data,group:path.write_bytes(data)):
            state=Path(d);(state/"key").write_bytes(LOCAL);(state/"policies").mkdir()
            (state/"sync-bindings.json").write_text(json.dumps({"version":1,"bindings":[bound]}))
            context={"nas":nas,"billingBindings":billing_bindings(state,nas)}
            with patch.dict(os.environ,{"SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY":"approved"}):
                apply(raw,bound,REQUEST,WIRE,LOCAL,state/"policies",os.getgid(),NOW)
                self.assertIsNone(billing_decide(state,context,"10.8.0.2","test",NOW,row["callerId"]))
            with patch.dict(os.environ,{"SWIFTBRIDGE_RADIUS_LEGACY_COMPATIBILITY":"disabled"}):
                context["legacyCompatibility"]=True
                self.assertIsNotNone(billing_decide(state,context,"10.8.0.2","test",NOW,row["callerId"]))
                self.assertIsNone(billing_decide(state,context,"10.8.0.2","test",NOW,"AA:BB:CC:DD:EE:EE"))
