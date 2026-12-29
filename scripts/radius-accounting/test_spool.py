import json
import os
import tempfile
import unittest
import spool

R='0123456789abcdef01234567'
S='0123456789abcdef01234568'
NOW=1800000000
def attrs(**more):
    return dict(TMP_STRING_0='10.8.0.2',USER_NAME='Subscriber A',ACCT_SESSION_ID='session-1',ACCT_STATUS_TYPE='Interim-Update',ACCT_SESSION_TIME='300',ACCT_INPUT_OCTETS='5',ACCT_INPUT_GIGAWORDS='2',ACCT_OUTPUT_OCTETS='7',ACCT_DELAY_TIME='10',**more)
class SpoolTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=os.path.join(self.tmp.name,'queue.db')
        self.con=spool.connect(self.path)
    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()
    def test_64_bit_counters_and_source_binding(self):
        result=spool.normalize(attrs(),{'10.8.0.2':R},NOW)
        self.assertEqual(result['routerId'],R)
        self.assertEqual(result['uploadBytes'],str(2*(2**32)+5))
        self.assertEqual(result['downloadBytes'],'7')
        self.assertEqual(result['username'],'Subscriber A')
        self.assertEqual(result['occurredAt'],'2027-01-15T07:59:50Z')
        with self.assertRaises(ValueError):
            spool.normalize(attrs(),{'10.8.0.3':S},NOW)
        invalid=attrs();del invalid['ACCT_OUTPUT_OCTETS']
        with self.assertRaises(ValueError):spool.normalize(invalid,{'10.8.0.2':R},NOW)
    def test_start_can_omit_counters_but_interim_cannot(self):
        data={'TMP_STRING_0':'10.8.0.2','USER_NAME':'Alice','ACCT_SESSION_ID':'a','ACCT_STATUS_TYPE':'Start'}
        result=spool.normalize(data,{'10.8.0.2':R},NOW)
        self.assertEqual(result['sessionSeconds'],0)
        self.assertEqual(result['uploadBytes'],'0')
        data['ACCT_STATUS_TYPE']='Accounting-On'
        self.assertIsNone(spool.normalize(data,{'10.8.0.2':R},NOW))
    def test_retransmissions_deduplicated_after_restart(self):
        packet=spool.normalize(attrs(),{'10.8.0.2':R},NOW)
        spool.enqueue(self.con,packet,NOW)
        self.con.close();self.con=spool.connect(self.path)
        newer=dict(packet,occurredAt='2027-01-15T08:00:00Z')
        spool.enqueue(self.con,newer,NOW+10)
        self.assertEqual(spool.status(self.con)['pending'],1)
        seen=[]
        self.assertTrue(spool.process_one(self.con,'https://example.invalid', {R:'fixture'},NOW,lambda u,k,p:seen.append(json.loads(p)) or 200))
        self.assertEqual(spool.status(self.con)['delivered'],1)
        spool.enqueue(self.con,newer,NOW+20)
        self.assertEqual(spool.status(self.con)['pending'],0)
        self.assertEqual(seen[0]['occurredAt'],packet['occurredAt'])
        self.assertIsNone(self.con.execute('SELECT payload FROM packets').fetchone()[0])
    def test_raw_session_index_is_private_exact_and_stop_is_sticky(self):
        packet=spool.normalize(attrs(),{'10.8.0.2':R},NOW)
        spool.enqueue(self.con,packet,NOW,raw_session='session-1',source_ip='10.8.0.2')
        self.assertEqual(spool.exact_active_sessions(self.con,R,'10.8.0.2','Subscriber A',NOW),[('session-1',packet['sessionKey'])])
        self.assertEqual(spool.exact_active_sessions(self.con,S,'10.8.0.2','Subscriber A',NOW),[])
        self.assertEqual(spool.exact_active_sessions(self.con,R,'10.8.0.3','Subscriber A',NOW),[])
        self.assertEqual(spool.exact_active_sessions(self.con,R,'10.8.0.2','Subscriber A',NOW+901),[])
        self.assertNotIn('session-1',self.con.execute('SELECT payload FROM packets').fetchone()[0])
        with self.assertRaises(ValueError):
            spool.enqueue(self.con,packet,NOW,raw_session='wrong-session',source_ip='10.8.0.2')
        stop=dict(packet,event='stop',occurredAt='2027-01-15T08:00:00Z')
        spool.enqueue(self.con,stop,NOW,raw_session='session-1',source_ip='10.8.0.2')
        spool.enqueue(self.con,packet,NOW+1,raw_session='session-1',source_ip='10.8.0.2')
        self.assertEqual(spool.exact_active_sessions(self.con,R,'10.8.0.2','Subscriber A',NOW),[])
    def test_retry_one_router_does_not_block_another(self):
        p=spool.normalize(attrs(),{'10.8.0.2':R},NOW)
        spool.enqueue(self.con,p,NOW)
        spool.enqueue(self.con,dict(p,routerId=S),NOW)
        called=[]
        def send(url,key,payload):
            called.append(key)
            return 503 if key=='first' else 200
        keys={R:'first',S:'second'}
        spool.process_one(self.con,'https://example.invalid',keys,NOW,send)
        spool.process_one(self.con,'https://example.invalid',keys,NOW,send)
        self.assertEqual(called,['first','second'])
        self.assertEqual(spool.status(self.con)['pending'],1)
        self.assertEqual(spool.status(self.con)['delivered'],1)
        spool.process_one(self.con,'https://example.invalid',keys,NOW+4,lambda *_:200)
        self.assertEqual(spool.status(self.con)['pending'],0)
    def test_bad_packet_quarantined_not_dropped(self):
        p=spool.normalize(attrs(),{'10.8.0.2':R},NOW)
        spool.enqueue(self.con,p,NOW)
        spool.process_one(self.con,'https://example.invalid',{R:'test'},NOW,lambda *_:409)
        self.assertEqual(spool.status(self.con)['blocked'],1)
        self.assertIsNotNone(self.con.execute('SELECT payload FROM packets').fetchone()[0])
    def test_no_public_listener_or_unscoped_forwarding(self):
        row={'sourceIp':'10.8.0.2','routerId':R,'radiusSecret':'x'*32}
        self.assertEqual(spool.receiver_config({'bindHost':'10.8.0.1','routers':[row]})[1],{'10.8.0.2':R})
        with self.assertRaises(ValueError):spool.receiver_config({'bindHost':'0.0.0.0','routers':[row]})
        with self.assertRaises(ValueError):spool.receiver_config({'bindHost':'8.8.8.8','routers':[row]})
        with self.assertRaises(ValueError):spool.receiver_config({'bindHost':'10.8.0.1','routers':[row,row]})
        with self.assertRaises(ValueError):spool.forwarder_config({'apiUrl':'http://example.invalid','routers':[]})
    def test_secretless_logs_and_invalid_attributes(self):
        p=attrs();p['USER_NAME']='bad\nuser'
        with self.assertRaises(ValueError):spool.normalize(p,{'10.8.0.2':R},NOW)
        p=attrs();p['ACCT_INPUT_GIGAWORDS']='4294967296'
        with self.assertRaises(ValueError):spool.normalize(p,{'10.8.0.2':R},NOW)
if __name__=='__main__':unittest.main()
