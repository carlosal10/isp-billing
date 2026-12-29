import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from billing_cache import apply
from billing_disconnect_reconcile import reconcile_once
from radius_disconnect import attributes
from spool import connect,enqueue,normalize
from test_billing_cache import BINDING,LOCAL,WIRE,REQUEST,NOW,envelope

class BillingDisconnectReconcileTests(unittest.TestCase):
    def test_suspend_and_renew_target_exact_local_session(self):
        bound={**BINDING,"sourceIp":"10.8.0.2"}
        receiver={"bindHost":"10.8.0.1","routers":[{"sourceIp":"10.8.0.2","routerId":bound["routerId"],"radiusSecret":"x"*32},
                 {"sourceIp":"10.8.0.3","routerId":"f"*24,"radiusSecret":"y"*32}]}
        with tempfile.TemporaryDirectory() as d,patch("billing_cache.write_private",side_effect=lambda path,data,group:path.write_bytes(data)):
            db=connect(Path(d)/"sessions.db")
            for source,router,session in [("10.8.0.2",bound["routerId"],"actual-1"),("10.8.0.3","f"*24,"other-1")]:
                raw={"TMP_STRING_0":source,"USER_NAME":"test","ACCT_SESSION_ID":session,"ACCT_STATUS_TYPE":"Start"}
                enqueue(db,normalize(raw,{source:router},NOW),NOW,raw_session=session,source_ip=source)
            apply(envelope(),bound,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW)
            apply(envelope(2,accounts=[]),bound,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW)
            called=[]
            def send(packet,key,source,target,port):
                attrs={k:v for k,_,v in attributes(packet)}
                called.append((attrs[1],attrs[44],source,target,port))
                return "acknowledged"
            args=dict(binding=bound,receiver=receiver,cache_path=Path(d)/(bound["bindingId"]+".enc"),
                      local_key=LOCAL,con=db,port=1700,now=NOW,transport=send)
            result=reconcile_once(**args)
            self.assertEqual(called,[(b"test",b"actual-1","10.8.0.1","10.8.0.2",1700)])
            self.assertEqual(result["acknowledged"],1)
            apply(envelope(3),bound,REQUEST,WIRE,LOCAL,d,os.getgid(),NOW)
            self.assertEqual(reconcile_once(**args)["acknowledged"],0)
            self.assertEqual(len(called),1)
            db.close()
