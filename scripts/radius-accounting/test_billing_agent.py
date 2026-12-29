import tempfile,unittest
from pathlib import Path
from billing_agent import AgentSchedule,consume_wake
class AgentTests(unittest.TestCase):
    def test_boot_wake_backoff_and_idle_recovery(self):
        s=AgentSchedule(1200);binding="a"*24
        self.assertTrue(s.due(binding,100,False))
        s.complete(binding,100,True)
        self.assertFalse(s.due(binding,101,False));self.assertTrue(s.due(binding,101,True))
        s.complete(binding,101,False);self.assertFalse(s.due(binding,110,False));self.assertTrue(s.due(binding,111,False))
        s.complete(binding,111,True);self.assertFalse(s.due(binding,1310,False));self.assertTrue(s.due(binding,1311,False))
    def test_exact_wake_consumption(self):
        with tempfile.TemporaryDirectory() as d:
            a="a"*24;b="b"*24
            (Path(d)/a).touch();(Path(d)/b).touch()
            self.assertTrue(consume_wake(d,a));self.assertFalse(consume_wake(d,a))
            self.assertTrue((Path(d)/b).exists())
