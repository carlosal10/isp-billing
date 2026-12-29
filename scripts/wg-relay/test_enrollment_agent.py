import base64
import ipaddress
import unittest
from enrollment_agent import desired_peers,actual_peers,build_plan,managed_wg_command
KEY=lambda n:base64.b64encode(bytes([n])*32).decode()
HUB,A,B,C=map(KEY,(1,2,3,4))
PAYLOAD={'ok':True,'hubPublicKey':HUB,'subnet':'10.90.0.0/24','hubAddress':'10.90.0.1','peers':[]}

class EnrollmentAgentTests(unittest.TestCase):
    def test_dedicated_permanent_gateway_command_only(self):
        self.assertEqual(managed_wg_command('swiftbridge-managed-gateway','sbwg-managed'), ['docker','exec','swiftbridge-managed-gateway','wg'])
        self.assertEqual(managed_wg_command('sbwg-lab','sbwg-test'), ['docker','exec','sbwg-lab','wg'])
        for container, iface in [('wg-easy','wg0'),('wg-easy','sbwg-managed'),('swiftbridge-managed-gateway','sbwg-other'),('swiftbridge-managed-gateway-other','sbwg-managed')]:
            with self.assertRaises(ValueError):managed_wg_command(container,iface)

    def test_desired_peers_validated_and_immutable(self):
        good={**PAYLOAD,'peers':[{'publicKey':A,'tunnelIp':'10.90.0.2'},{'publicKey':B,'tunnelIp':'10.90.0.3'}]}
        self.assertEqual(desired_peers(good,HUB,'10.90.0.0/24','10.90.0.1'),{A:'10.90.0.2',B:'10.90.0.3'})
        for rows in [[{'publicKey':A,'tunnelIp':'10.90.0.1'}],[{'publicKey':A,'tunnelIp':'8.8.8.8'}],[{'publicKey':HUB,'tunnelIp':'10.90.0.2'}],good['peers']+[{'publicKey':C,'tunnelIp':'10.90.0.2'}]]:
            with self.assertRaises(ValueError):desired_peers({**PAYLOAD,'peers':rows},HUB,'10.90.0.0/24','10.90.0.1')
        with self.assertRaises(ValueError):desired_peers(good,C,'10.90.0.0/24','10.90.0.1')

    def test_incremental_plan_never_removes_unknown_peers(self):
        actual=actual_peers(f'{A}\t10.90.0.2/32\n{C}\t10.90.0.10/32\n')
        self.assertEqual(build_plan({B:'10.90.0.3'},actual,{A:'10.90.0.2'}),[('remove',A,'10.90.0.2'),('add',B,'10.90.0.3')])
        self.assertEqual(build_plan({A:'10.90.0.2'},actual,{A:'10.90.0.2'}),[])
        self.assertEqual(build_plan({},actual,{}),[])
        self.assertEqual(build_plan({}, {}, {A:'10.90.0.2'}),[('forget',A,'10.90.0.2')])

    def test_overlap_drift_and_unowned_key_refuse_all_mutations(self):
        actual=actual_peers(f'{C}\t10.90.0.0/24\n')
        with self.assertRaises(ValueError):build_plan({A:'10.90.0.2'},actual,{})
        actual=actual_peers(f'{A}\t10.90.0.2/32\n')
        with self.assertRaises(ValueError):build_plan({A:'10.90.0.2'},actual,{})
        with self.assertRaises(ValueError):build_plan({A:'10.90.0.3'},actual,{A:'10.90.0.2'})
        with self.assertRaises(ValueError):build_plan({},actual,{A:'10.90.0.3'})
