import unittest
from auth_pilot import configuration,validate
from copy import deepcopy

class PilotTest(unittest.TestCase):
    def setUp(self):
        self.receiver={"bindHost":"10.8.0.1","routers":[{"routerId":"a"*24,"sourceIp":"10.8.0.2","radiusSecret":"b"*64},{"routerId":"c"*24,"sourceIp":"10.8.0.3","radiusSecret":"d"*64}]}
        self.pilot={"routerId":"a"*24,"username":"swiftbridge-pilot-"+"e"*12,"password":"f"*48,"profile":"Test-Profile"}
    def test_only_selected_nas_and_account(self):
        clients,users,site=configuration(self.receiver,self.pilot)
        self.assertIn("10.8.0.2",clients)
        self.assertNotIn("10.8.0.3",clients)
        self.assertNotIn("d"*64,clients)
        self.assertIn("require_message_authenticator = yes",clients)
        self.assertIn(self.pilot["username"],users)
        self.assertIn("Session-Timeout := 1800",users)
        self.assertIn("Acct-Interim-Interval := 300",users)
        self.assertIn("ipaddr = 10.8.0.1",site)
        self.assertIn("port = 1812",site)
        self.assertNotIn("1813",site)
        self.assertIn("Framed-Protocol != PPP",site)
        self.assertEqual(site.count("Message-Authenticator :="),2)
    def test_reject_unknown_router_and_injection(self):
        for field,value in [("routerId","0"*24),("username","admin"),("password","short"),("profile",'x"\nDEFAULT Auth-Type := Accept')]:
            pilot=deepcopy(self.pilot);pilot[field]=value
            with self.assertRaises(ValueError):validate(self.receiver,pilot)
    def test_reject_extra_config(self):
        pilot={**self.pilot,"allowAny":True}
        with self.assertRaises(ValueError):validate(self.receiver,pilot)
    def test_shorter_random_credentials(self):
        pilot={**self.pilot,"username":"sb-pilot-a123","password":"23456789ABCDEFGH"}
        validate(self.receiver,pilot)
        with self.assertRaises(ValueError):validate(self.receiver,{**pilot,"password":"OOOOOOOOOOOOOOOO"})
