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

    def test_local_idle_schedule_and_recovery(self):
        from enrollment_agent import EventSchedule
        c=EventSchedule(100)
        self.assertTrue(c.due(100,False))
        c.attempted(100,True)
        self.assertFalse(any(c.due(t,False) for t in range(101,43300)))
        self.assertFalse(c.due(105,True))
        self.assertTrue(c.due(110,True))
        c.attempted(110,False)
        self.assertFalse(c.due(184,False))
        self.assertTrue(c.due(185,False))
        c.attempted(185,False)
        self.assertTrue(c.due(305,False))
        c.attempted(305,False)
        self.assertFalse(c.due(1000,False))
        self.assertTrue(c.due(43505,False))
        with self.assertRaises(ValueError):EventSchedule(0,60)

    def test_crash_during_add_preserves_owned_intent(self):
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace
        from unittest.mock import patch
        import subprocess
        from enrollment_agent import run_once,load_state
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'owned.json'; token=Path(tmp)/'token';token.write_text('fixture')
            args=SimpleNamespace(container='swiftbridge-managed-gateway',interface='sbwg-managed',state=str(p),hub_key=HUB,api='fixture',token_file=str(token),subnet='10.90.0.0/24',hub_address='10.90.0.1',apply=True)
            payload={**PAYLOAD,'peers':[{'publicKey':A,'tunnelIp':'10.90.0.2'}]}
            def inspect(cmd,**_):return HUB if cmd[-1]=='public-key' else ''
            with patch('enrollment_agent.fetch_inventory',return_value=payload),patch('enrollment_agent.subprocess.check_output',side_effect=inspect),patch('enrollment_agent.subprocess.run',side_effect=subprocess.SubprocessError):
                with self.assertRaises(subprocess.SubprocessError):run_once(args)
            self.assertEqual(load_state(p,HUB,'sbwg-managed'),{A:'10.90.0.2'})

    def test_local_restart_detected_without_inventory_request(self):
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        from pathlib import Path
        from enrollment_agent import local_peer_drift,save_state
        from snapshot_peers import write_snapshot
        with TemporaryDirectory() as d:
            root=Path(d);p=root/'owned';snapshot=root/'snapshot'
            args=SimpleNamespace(snapshot_file=str(snapshot),state=str(p),hub_key=HUB,interface='sbwg-managed')
            save_state(p,HUB,args.interface,{A:'10.90.0.2'})
            write_snapshot(snapshot,{'10.90.0.2':A},lambda:100)
            self.assertFalse(local_peer_drift(args,wall=lambda:100))
            write_snapshot(snapshot,{},lambda:100)
            self.assertTrue(local_peer_drift(args,wall=lambda:100))
            self.assertFalse(local_peer_drift(args,wall=lambda:120))
