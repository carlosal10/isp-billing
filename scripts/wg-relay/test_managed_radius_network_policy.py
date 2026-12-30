import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from render_managed_radius_isolation import render, validate
from managed_radius_network_lab_fixture import ack_exact, secret_for, USER, SESSION
from radius_disconnect import request, verify_response


def key(n):
    return base64.b64encode(bytes([n]) * 32).decode("ascii")


def make():
    return {
        "version":1, "enabled":True,
        "peers":[{"publicKey":key(n), "allowedIps":[f"10.77.0.{n+1}/32"]} for n in range(1,4)],
        "bindings":[
            {"bindingId":"a"*24,"tenantId":"b"*24,"routerId":"c"*24,"sourceIp":"10.77.0.2","peerPublicKey":key(1),"disconnectPort":3799,"enabled":True,"revoked":False,"retiring":False},
            {"bindingId":"d"*24,"tenantId":"e"*24,"routerId":"f"*24,"sourceIp":"10.77.0.3","peerPublicKey":key(2),"disconnectPort":1700,"enabled":True,"revoked":False,"retiring":False}
        ]
    }


class ManagedRadiusNetworkPolicyTests(unittest.TestCase):
    def test_disabled_drops_radius_on_all_interfaces_and_preserves_api(self):
        for inventory in (None, {"version":1,"enabled":False,"peers":[],"bindings":[]}):
            rules=render(inventory=inventory)
            self.assertNotRegex(rules,r"udp.*ct .*accept")
            self.assertIn('iifname "sbwg-managed" counter drop',rules)
            self.assertIn('oifname "sbwg-managed" counter drop',rules)
            self.assertIn('tcp sport 8728 ct state established counter accept',rules)
            self.assertIn('tcp dport 8728 ct state { new, established } counter accept',rules)
            self.assertEqual(rules.count("udp dport { 1700, 1812, 1813, 3799 } counter drop"),3)
            self.assertEqual(rules.count("udp sport { 1700, 1812, 1813, 3799 } counter drop"),3)
            self.assertNotIn("10.8.",rules)
            self.assertNotIn("wg0",rules)
            self.assertNotIn("flush ruleset",rules)

    def test_exact_two_nas_exceptions_and_no_public_accepts(self):
        rules=render(inventory=make())
        self.assertEqual(validate(make()),(("10.77.0.2",3799),("10.77.0.3",1700)))
        matches=[line.strip() for line in rules.splitlines() if "udp" in line and "ct direction" in line and "accept" in line]
        expected=[]
        for ip,port in validate(make()):
            expected += [
                f'iifname "sbwg-managed" ip saddr {ip} ip daddr 10.77.0.1 udp dport {{ 1812, 1813 }} ct direction original ct state {{ new, established }} counter accept',
                f'iifname "sbwg-managed" ip saddr {ip} ip daddr 10.77.0.1 udp sport {port} ct direction reply ct state established counter accept',
                f'oifname "sbwg-managed" ip saddr 10.77.0.1 ip daddr {ip} udp sport {{ 1812, 1813 }} ct direction reply ct state established counter accept',
                f'oifname "sbwg-managed" ip saddr 10.77.0.1 ip daddr {ip} udp dport {port} ct direction original ct state {{ new, established }} counter accept',
            ]
        self.assertCountEqual(matches,expected)
        self.assertNotIn("10.77.0.4",rules)
        self.assertNotIn("10.77.0.2 udp dport 1700",rules)
        self.assertNotIn("10.77.0.3 udp dport 3799",rules)
        self.assertNotIn("ip6",rules)
        forward=rules.split("chain forward {",1)[1].split("chain input {",1)[0]
        self.assertNotIn("counter accept",forward)
        self.assertIn('iifname "sbwg-managed" counter drop',forward)
        self.assertIn('oifname "sbwg-managed" counter drop',forward)
        self.assertIn('iifname != "sbwg-managed" udp dport 51920 counter accept',rules)
        self.assertIn('oifname != "sbwg-managed" udp sport 51920 counter accept',rules)

    def test_exact_binding_rejects_source_drift_revocation_wrong_port_and_injection(self):
        for mutation in [
            lambda a:a["bindings"][0].update(sourceIp="10.8.0.2"),
            lambda a:a["bindings"][0].update(sourceIp="10.77.0.1"),
            lambda a:a["bindings"][0].update(sourceIp="10.77.0.255"),
            lambda a:a["bindings"][0].update(sourceIp="10.77.0.2/32"),
            lambda a:a["bindings"][0].update(sourceIp="10.77.0.2;drop"),
            lambda a:a["bindings"][0].update(peerPublicKey=key(2)),
            lambda a:a["bindings"][0].update(peerPublicKey=key(9)),
            lambda a:a["bindings"][0].update(disconnectPort=1812),
            lambda a:a["bindings"][0].update(disconnectPort="3799"),
            lambda a:a["bindings"][0].update(enabled=False),
            lambda a:a["bindings"][0].update(revoked=True),
            lambda a:a["bindings"][0].update(retiring=True),
            lambda a:a["bindings"][1].update(routerId=a["bindings"][0]["routerId"]),
            lambda a:a["bindings"][1].update(bindingId=a["bindings"][0]["bindingId"]),
            lambda a:a["bindings"][1].update(sourceIp=a["bindings"][0]["sourceIp"],peerPublicKey=key(1)),
            lambda a:a["peers"][2].update(allowedIps=["10.77.0.0/24"]),
            lambda a:a["peers"][2].update(allowedIps=["10.77.0.4/32","10.77.0.2/32"]),
            lambda a:a["peers"][2].update(allowedIps=["10.77.0.2/32"]),
            lambda a:a["peers"][2].update(allowedIps=["::/0"]),
            lambda a:a["peers"][2].update(publicKey=key(1)),
            lambda a:a["peers"][2].update(publicKey=key(0)),
            lambda a:a["peers"][2].update(publicKey=key(3)+"\n"),
            lambda a:a["bindings"][0].update(radiusSecret="must-not-render"),
            lambda a:a.update(enabled=False),
            lambda a:a.update(bindings=[]),
        ]:
            with self.subTest(mutation=mutation):
                inventory=make();mutation(inventory)
                with self.assertRaises(ValueError):render(inventory=inventory)
        for interface in ("wg0","eth0","sbwg-lab",'sbwg-managed"; counter accept'):
            with self.assertRaises(ValueError):render(interface,make())

    def test_cli_fails_without_partial_output_and_rejects_duplicate_json_keys(self):
        script=Path(__file__).with_name("render_managed_radius_isolation.py")
        with tempfile.TemporaryDirectory() as tmp:
            file=Path(tmp)/"inventory.json"
            file.write_text(json.dumps(make()))
            result=subprocess.run([sys.executable,str(script),"--inventory",str(file)],capture_output=True,text=True)
            self.assertEqual(result.returncode,0)
            self.assertEqual(result.stdout,render(inventory=make()))
            for raw in ('null','{"version":1,"version":1}',json.dumps({**make(),"unexpected":"sensitive-value"})):
                file.write_text(raw)
                result=subprocess.run([sys.executable,str(script),"--inventory",str(file)],capture_output=True,text=True)
                self.assertNotEqual(result.returncode,0)
                self.assertEqual(result.stdout,"")
                self.assertNotIn("sensitive-value",result.stderr)

    def test_fixture_cli_refuses_socket_creation_outside_exact_named_namespace(self):
        script=Path(__file__).with_name("managed_radius_network_lab_fixture.py")
        # Invoke only the guarded CLI: it must fail
        # before reaching its serve function, no socket or port is opened.
        result=subprocess.run([sys.executable,str(script),"--namespace","sbrad-h-00000000",
                               "serve","0.0.0.0","1812"],capture_output=True,text=True,timeout=3)
        self.assertNotEqual(result.returncode,0)
        self.assertIn("namespace",result.stderr.lower())
        self.assertEqual(result.stdout,"")

    def test_disconnect_fixture_authenticates_exact_nas_request_and_rejects_forged_cross_nas(self):
        a,b="10.77.0.2","10.77.0.3"
        self.assertNotEqual(secret_for(a),secret_for(b))
        packet=request(USER,SESSION,a,secret_for(a),identifier=7,now=1700000000)
        reply=ack_exact(packet,a,now=1700000000)
        self.assertEqual(verify_response(packet,reply,secret_for(a)),"acknowledged")
        self.assertIsNone(ack_exact(packet,b))
        self.assertIsNone(ack_exact(packet,a,now=1700000031))
        self.assertIsNone(ack_exact(request(USER,SESSION,b,secret_for(a),identifier=7,now=1700000000),b))
        self.assertIsNone(ack_exact(request(USER,"wrong-session",a,secret_for(a),identifier=7,now=1700000000),a))
        self.assertIsNone(ack_exact(packet[:-1]+bytes([packet[-1]^1]),a))
        with self.assertRaises(ValueError):verify_response(packet,reply,secret_for(b))


if __name__=="__main__":
    unittest.main()
