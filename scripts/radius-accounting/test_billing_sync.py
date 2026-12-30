import base64
import json
import subprocess
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from billing_sync import synchronize,url_for,receipt_mac,legacy_capability_mac
from billing_cache import read_cache
from production_auth import decide
from test_billing_cache import BINDING,LOCAL,WIRE,NOW,ROOT

class SyncTests(unittest.TestCase):
    def test_exact_binding_url(self):
        self.assertEqual(url_for("https://example.org",BINDING["bindingId"]),"https://example.org/gateway-api/managed-radius/"+BINDING["bindingId"]+"/snapshot")
        for origin in ["http://example.org","https://user:pass@example.org","https://example.org/path","https://example.org?x=1","https://example.org:8443"]:
            with self.assertRaises(ValueError):url_for(origin,BINDING["bindingId"])
    def test_failure_preserves_previous_cache(self):
        with tempfile.TemporaryDirectory() as d:
            args=dict(origin="https://example.org",binding=BINDING,token=base64.b64encode(bytes([1])*32).decode(),
               key_material=base64.b64encode(WIRE).decode(),local_key=LOCAL,directory=d,group=os.getgid(),now=NOW)
            with self.assertRaises(ValueError):synchronize(**args,transport=lambda *_:b'{"ok":false}')
            self.assertEqual(list(Path(d).iterdir()),[])
            with self.assertRaises(ValueError):synchronize(**{**args,"token":args["key_material"]},transport=lambda *_:self.fail("sent credentials"))

    def test_paid_suspended_renewed_end_to_end(self):
        # Pure synthetic policy fixtures; no database or network mutation.
        # Real server compiler and AEAD output -> actual client importer -> local
        # RADIUS decision. The payment service supplies only settled entitlements.
        key_material=base64.b64encode(WIRE).decode()
        token=base64.b64encode(bytes([1])*32).decode()
        revision=0
        def transport(url,sent_token,nonce):
            nonlocal revision
            revision+=1
            self.assertEqual(sent_token,token)
            js="""
const {compilePaidPolicy}=require('./server/services/managedRadiusPaidPolicy');
const {encryptPolicy}=require('./server/services/managedRadiusPolicyEnvelope');
const i=JSON.parse(require('fs').readFileSync(0,'utf8'));
const b={...i.binding,_id:i.binding.bindingId,enabled:true,approvedBy:'e'.repeat(24)};
const a={tenantId:b.tenantId,routerId:b.routerId,radiusServerId:b.radiusServerId,customerId:'e'.repeat(24),accessType:'pppoe',authenticationMode:'radius',username:'test',pppProfile:'Basic',status:'active',desiredState:'present',manualState:'present',billingState:'allowed',provisioningPassword:'enc:v1:fixture'};
const c={_id:a.customerId,tenantId:b.tenantId,plan:'f'.repeat(24),connectionType:'pppoe',status:'active',expiryDate:new Date(i.now+3600000)};
const p={_id:c.plan,tenantId:b.tenantId,rateLimit:'7M/3M'};
const policy=compilePaidPolicy({fixtures:[{binding:b,assignment:a,customer:c,plan:p,entitlements:i.paid?[{expiryDate:c.expiryDate}]:[]}],now:i.now,leaseSeconds:600,decrypt:()=> 'FakePass123'});
process.stdout.write(JSON.stringify({ok:true,envelope:encryptPolicy({binding:b,revision:i.revision,requestNonce:i.nonce,policy,keyMaterial:i.keyMaterial})}));
"""
            payload={"binding":BINDING,"now":NOW*1000,"revision":revision,"nonce":nonce,"keyMaterial":key_material,"paid":revision!=2}
            return subprocess.check_output(["node","-e",js],cwd=ROOT,input=json.dumps(payload).encode())
        with tempfile.TemporaryDirectory() as d,patch("billing_cache.write_private",side_effect=lambda path,data,group:path.write_bytes(data)):
            args=dict(origin="https://example.org",binding=BINDING,token=token,key_material=key_material,local_key=LOCAL,directory=d,group=os.getgid(),now=NOW,transport=transport)
            path=Path(d)/(BINDING["bindingId"]+".enc")
            nas={"10.8.0.2":{"tenantId":BINDING["tenantId"],"routerId":BINDING["routerId"]}}
            self.assertEqual(synchronize(**args),1)
            state=read_cache(path,LOCAL,BINDING)
            self.assertEqual(decide(state["policy"],nas,"billing","10.8.0.2","test",NOW)["password"],"FakePass123")
            self.assertEqual(synchronize(**args),2)
            state=read_cache(path,LOCAL,BINDING)
            self.assertIsNone(decide(state["policy"],nas,"billing","10.8.0.2","test",NOW))
            self.assertEqual(state["pendingDisconnect"],["test"])
            self.assertEqual(synchronize(**args),3)
            state=read_cache(path,LOCAL,BINDING)
            self.assertIsNotNone(decide(state["policy"],nas,"billing","10.8.0.2","test",NOW))
            self.assertEqual(state["pendingDisconnect"],[])

    def test_receipt_signature_matches_server_and_fences_generation(self):
        key_material=base64.b64encode(WIRE).decode()
        from subprocess import check_output
        data={"bindingId":BINDING["bindingId"],"revision":2,"generation":4}
        script="const i=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(require('./server/services/managedRadiusReceiptService').receiptMac(i,i.key));"
        expected=check_output(["node","-e",script],cwd=ROOT,input=json.dumps({**data,"key":key_material}).encode()).decode()
        self.assertEqual(receipt_mac(data["bindingId"],2,4,key_material),expected)
        self.assertNotEqual(receipt_mac(data["bindingId"],2,5,key_material),expected)

    def test_legacy_capability_signature_matches_server_and_is_domain_separated(self):
        key_material=base64.b64encode(WIRE).decode()
        data={"bindingId":BINDING["bindingId"],"revision":2,"generation":4}
        script="const i=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(require('./server/services/managedRadiusReceiptService').legacyCapabilityMac(i,i.key));"
        expected=subprocess.check_output(["node","-e",script],cwd=ROOT,input=json.dumps({**data,"key":key_material}).encode()).decode()
        self.assertEqual(legacy_capability_mac(data["bindingId"],2,4,key_material),expected)
        self.assertNotEqual(legacy_capability_mac(data["bindingId"],2,5,key_material),expected)
        self.assertNotEqual(receipt_mac(data["bindingId"],2,4,key_material),expected)
