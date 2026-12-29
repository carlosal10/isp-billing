import hashlib
import hmac
import struct
import unittest
from radius_disconnect import request, verify_response, attributes, ZERO
SECRET="a"*32

def response(req,code=41,secret=SECRET,signed=True):
    k=secret.encode()
    fields=b""
    if signed:fields=b"\x50\x12"+ZERO
    header=struct.pack("!BBH",code,req[1],20+len(fields))
    if signed:fields=fields[:2]+hmac.digest(k,header+req[4:20]+fields,"md5")
    tag=hashlib.md5(header+req[4:20]+fields+k).digest()
    return header+tag+fields

class DisconnectTests(unittest.TestCase):
    def setUp(self):
        self.req=request("same-user","real-session","10.8.0.2",SECRET,23,1700000000)
    def test_exact_session_and_signed_request(self):
        rows={kind:value for kind,_,value in attributes(self.req)}
        self.assertEqual(rows[1],b"same-user")
        self.assertEqual(rows[44],b"real-session")
        self.assertEqual(rows[4],bytes((10,8,0,2)))
        self.assertEqual(rows[80],hmac.digest(SECRET.encode(),self.req[:4]+ZERO+self.req[20:-16]+ZERO,"md5"))
        self.assertEqual(self.req[4:20],hashlib.md5(self.req[:4]+ZERO+self.req[20:]+SECRET.encode()).digest())
        for user,session in [("","real"),("test",""),("test","bad\n")]:
            with self.assertRaises(ValueError):request(user,session,"10.8.0.2",SECRET)
    def test_only_authenticated_reply_accepted(self):
        self.assertEqual(verify_response(self.req,response(self.req),SECRET),"acknowledged")
        self.assertEqual(verify_response(self.req,response(self.req,42),SECRET),"rejected")
        self.assertEqual(verify_response(self.req,response(self.req,signed=False),SECRET),"acknowledged")
        for reply in [response(self.req,secret="b"*32),response(self.req,43),response(self.req)[:-1],bytes([41,23])+bytes(18)]:
            with self.assertRaises(ValueError):verify_response(self.req,reply,SECRET)
        # Even a forged/invalid Message-Authenticator with a recomputed
        # Response Authenticator must not pass.
        r=response(self.req);fields=r[20:-1]+bytes([r[-1]^1])
        forged=r[:4]+hashlib.md5(r[:4]+self.req[4:20]+fields+SECRET.encode()).digest()+fields
        with self.assertRaises(ValueError):verify_response(self.req,forged,SECRET)
