import copy
import json
import unittest
from cryptography.exceptions import InvalidTag
from production_auth import (configuration, decide, validate_policy, validate_bindings,
    seal, unseal, pair_output)

A,B,C,D=("a"*24,"b"*24,"c"*24,"d"*24)
NOW=1700000000

class ProductionAuthTests(unittest.TestCase):
    def setUp(self):
        self.receiver={"bindHost":"10.8.0.1","routers":[
            {"routerId":B,"sourceIp":"10.8.0.2","radiusSecret":"x"*64},
            {"routerId":D,"sourceIp":"10.8.0.3","radiusSecret":"y"*64}]}
        self.bindings={"version":1,"mode":"billing","routers":[{"tenantId":A,"routerId":B},{"tenantId":C,"routerId":D}]}
        self.nas=validate_bindings(self.receiver,self.bindings)[1]
        def row(t,r,p):
            return {"tenantId":t,"routerId":r,"username":"same-name","password":p,"profile":"Standard","rateLimit":"13M/10M","validUntil":NOW+3600,"enabled":True,"ipAddress":None}
        self.policy={"version":1,"mode":"billing","issuedAt":NOW,"expiresAt":NOW+1800,"accounts":[row(A,B,"UniqueA123"),row(C,D,"UniqueB123")]}
    def test_same_username_isolated_by_authenticated_source(self):
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW)["password"],"UniqueA123")
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.3","same-name",NOW)["password"],"UniqueB123")
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.4","same-name",NOW))
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","unknown",NOW))
    def test_no_new_access_after_expiry_or_suspension(self):
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW)["timeout"],1800)
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW+1800))
        self.policy["accounts"][0]["validUntil"]=NOW+3
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW+1)["timeout"],2)
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW+3))
        self.policy["accounts"][0]["enabled"]=False
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW))
        self.assertIsNotNone(decide(self.policy,self.nas,"billing","10.8.0.3","same-name",NOW))
    def test_duplicate_unbound_and_injected_rows_refused(self):
        for change in [{"tenantId":C},{"password":'bad"\nAuth-Type := Accept'},{"profile":"profile\nAuth-Type := Accept"},{"rateLimit":"0/0"},{"enabled":"true"},{"username":"a\nDEFAULT"},{"ipAddress":"8.8.8.8"}]:
            policy=copy.deepcopy(self.policy);policy["accounts"][0].update(change)
            with self.assertRaises((ValueError,TypeError)):validate_policy(policy,self.nas,"billing",NOW)
        policy=copy.deepcopy(self.policy);policy["accounts"].append(policy["accounts"][0])
        with self.assertRaises(ValueError):validate_policy(policy,self.nas,"billing",NOW)
    def test_expired_lease_cannot_be_extended_or_mode_mixed(self):
        for change in [{"expiresAt":NOW+86401},{"issuedAt":NOW+100},{"mode":"lab-only"}]:
            with self.assertRaises(ValueError):validate_policy({**self.policy,**change},self.nas,"billing",NOW)
    def test_shared_secret_reuse_rejected(self):
        self.receiver["routers"][1]["radiusSecret"]="x"*64
        with self.assertRaises(ValueError):validate_bindings(self.receiver,self.bindings)
    def test_lab_mode_cannot_authorize_real_account(self):
        lab={"version":1,"mode":"lab-only","routers":[self.bindings["routers"][0]]}
        _,nas=validate_bindings(self.receiver,lab)
        policy={**self.policy,"mode":"lab-only","accounts":[self.policy["accounts"][0]]}
        with self.assertRaises(ValueError):validate_policy(policy,nas,"lab-only",NOW)
        policy["accounts"][0]["username"]="sb-radlab-1234abcd"
        self.assertIsNotNone(decide(policy,nas,"lab-only","10.8.0.2","sb-radlab-1234abcd",NOW))
    def test_encryption_rejects_tampering_and_wrong_key(self):
        key=bytes(range(32));encoded=seal(self.policy,key)
        self.assertNotIn(b"UniqueA123",encoded)
        self.assertEqual(unseal(encoded,key),self.policy)
        with self.assertRaises(InvalidTag):unseal(encoded,bytes([99])*32)
        altered=json.loads(encoded);import base64
        ciphertext=bytearray(base64.b64decode(altered["sealed"]));ciphertext[0]^=1
        altered["sealed"]=base64.b64encode(ciphertext).decode()
        with self.assertRaises(InvalidTag):unseal(json.dumps(altered),key)
    def test_confined_auth_only_listener_and_attributes(self):
        clients,module,site,_=configuration(self.receiver,self.bindings)
        self.assertEqual(clients.count("require_message_authenticator = yes"),2)
        self.assertIn("port = 1812",site)
        self.assertNotIn("1813",site)
        self.assertIn('output_pairs = control',module)
        self.assertIn('Packet-Src-IP-Address',site)
        self.assertEqual(site.count("Message-Authenticator :="),2)
        row=decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW)
        self.assertIn('Cleartext-Password := "UniqueA123"',pair_output(row))
        self.assertIn('Tmp-Integer-0 := 1800',pair_output(row))

    def test_preserve_existing_caller_id_binding(self):
        self.policy["accounts"][0]["callerId"]="AA:BB:CC:DD:EE:FF"
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW))
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,"11:22:33:44:55:66"))
        self.assertIsNotNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,"aa-bb-cc-dd-ee-ff"))

    def test_legacy_password_requires_explicit_marker_mac_and_gateway_opt_in(self):
        legacy = self.policy["accounts"][0]
        legacy["password"]="Ab123"
        with self.assertRaises(ValueError):validate_policy(self.policy,self.nas,"billing",NOW)
        legacy["legacyCredential"]=True
        with self.assertRaises(ValueError):validate_policy(self.policy,self.nas,"billing",NOW)
        legacy["callerId"]="AA:BB:CC:DD:EE:FF"
        validate_policy(self.policy,self.nas,"billing",NOW)
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,legacy["callerId"]))
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,allow_legacy=True))
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,"AA:BB:CC:DD:EE:EE",allow_legacy=True))
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,"aa-bb-cc-dd-ee-ff",allow_legacy=True)["password"],"Ab123")
        self.assertEqual(decide(self.policy,self.nas,"billing","10.8.0.3","same-name",NOW)["password"],"UniqueB123")
        legacy["enabled"]=False
        self.assertIsNone(decide(self.policy,self.nas,"billing","10.8.0.2","same-name",NOW,legacy["callerId"],allow_legacy=True))
        legacy["enabled"]=True
        legacy["callerId"]="01:00:5E:00:00:01"
        with self.assertRaises(ValueError):validate_policy(self.policy,self.nas,"billing",NOW)

    def test_legacy_attempt_budget_is_bounded_and_identity_scoped(self):
        import tempfile
        from production_auth import legacy_attempt_allowed, LEGACY_ATTEMPTS, LEGACY_WINDOW
        row={**self.policy["accounts"][0],"legacyCredential":True,"callerId":"AA:BB:CC:DD:EE:FF"}
        with tempfile.TemporaryDirectory() as d:
            for _ in range(LEGACY_ATTEMPTS):self.assertTrue(legacy_attempt_allowed(d,row,"10.8.0.2",100))
            self.assertFalse(legacy_attempt_allowed(d,row,"10.8.0.2",100))
            self.assertTrue(legacy_attempt_allowed(d,{**row,"username":"other"},"10.8.0.2",100))
            self.assertTrue(legacy_attempt_allowed(d,row,"10.8.0.3",100))
            self.assertTrue(legacy_attempt_allowed(d,row,"10.8.0.2",100+LEGACY_WINDOW))
            with open(d+"/attempts.sqlite","rb") as f:
                raw=f.read();self.assertNotIn(row["password"].encode(),raw);self.assertNotIn(row["username"].encode(),raw);self.assertNotIn(row["callerId"].encode(),raw)
            self.assertFalse(legacy_attempt_allowed(d+"/missing",row,"10.8.0.2",100))
