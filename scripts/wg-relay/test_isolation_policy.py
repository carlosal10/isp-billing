import unittest
from render_isolation_policy import render


class IsolationPolicyTest(unittest.TestCase):
    def test_peer_forwarding_and_new_inbound_blocked(self):
        rules = render('sbwg-lab', '10.77.0.0/24')
        self.assertIn('iifname "sbwg-lab" counter drop', rules)
        self.assertIn('oifname "sbwg-lab" counter drop', rules)
        self.assertIn('tcp sport 8728 ct state established counter accept', rules)
        self.assertIn('tcp dport 8728 ct state { new, established } counter accept', rules)
        self.assertNotIn('flush ruleset', rules)

    def test_only_dedicated_private_canonical_subnet(self):
        for interface, subnet in [('wg0','10.77.0.0/24'),('sbwg-lab','8.8.8.0/24'),
                                  ('sbwg-lab','10.77.0.2/24'),('sbwg-lab','172.0.0.0/16'),
                                  ('sbwg-lab";','10.77.0.0/24'),('sbwg-lab','10.0.0.0/8')]:
            with self.assertRaises(ValueError):
                render(interface, subnet)


if __name__ == '__main__':
    unittest.main()
