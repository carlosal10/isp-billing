import base64,hashlib,hmac,json,os,tempfile,unittest
from managed_relay import RadiusWakeAuthorizer,WakeAuthorizer
KEY=bytes([7])*32
NOW=1700000000
BINDING="a"*24
def b64(raw):return base64.urlsafe_b64encode(raw).rstrip(b"=")
def ticket(binding=BINDING,nonce="b"*32,domain=b"swiftbridge-radius-wake-v1:",exp=NOW+20):
    encoded=b64(json.dumps({"v":1,"bindingId":binding,"nonce":nonce,"exp":exp}).encode())
    return b"RADIUSWAKE1 "+encoded+b"."+b64(hmac.digest(KEY,domain+encoded,"sha256"))+b"\n"
class RadiusWakeTests(unittest.TestCase):
    def test_exact_binding_marker_and_no_cross_domain_or_replay(self):
        with tempfile.TemporaryDirectory() as directory:
            a=RadiusWakeAuthorizer(KEY,directory,lambda:NOW)
            a.queue(ticket())
            self.assertEqual(os.listdir(directory),[BINDING])
            for line in [ticket(),ticket("../x","c"*32),ticket(nonce="d"*32,domain=b"swiftbridge-managed-wake-v1:"),ticket(nonce="e"*32,exp=NOW-1)]:
                with self.assertRaises(ValueError):a.queue(line)
            with self.assertRaises(ValueError):WakeAuthorizer(KEY,directory,lambda:NOW).queue(ticket())
            a.queue(ticket(nonce="c"*32))
            self.assertEqual(os.listdir(directory),[BINDING])
