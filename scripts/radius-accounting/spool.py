#!/usr/bin/env python3
"""Durable RADIUS accounting receiver spool and HTTPS forwarder.
FreeRADIUS verifies NAS source and packet authenticators; this helper never
handles authentication, authorisation, CoA, customer credentials or RouterOS writes.
The private spool retains short-lived exact session IDs for a future explicitly
approved gateway disconnect reconciler; they are never forwarded to the API.
"""
import datetime as dt
import hashlib
import ipaddress
import json
import os
import pwd
import re
import sqlite3
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = '/var/lib/swiftbridge-accounting'
DATABASE = ROOT + '/queue.sqlite3'
PEERS = '/run/swiftbridge-accounting/peers.json'
MAX_PENDING = 100000
OID = re.compile(r'^[0-9a-f]{24}$', re.I)
SECRET = re.compile(r'^[A-Za-z0-9_-]{24,128}$')
API_KEY = re.compile(r'^sk_live_[A-Za-z0-9_-]{20,128}$')
STATUSES = {'start':'start','1':'start','stop':'stop','2':'stop','interim-update':'interim','3':'interim'}
IGNORED = {'accounting-on','accounting-off','7','8'}
UTC = dt.timezone.utc

def read_json(path):
    with open(path, encoding='utf-8') as stream:
        return json.load(stream)

def private_address(value):
    address = ipaddress.IPv4Address(value)
    if not (address.is_private or address.is_loopback) or address.is_unspecified or address.is_multicast:
        raise ValueError('A private WireGuard IPv4 is required')
    return str(address)

def receiver_config(config):
    bind = private_address(config['bindHost'])
    peers, router_ids, clients = {}, set(), []
    for n, row in enumerate(config['routers']):
        ip = private_address(row['sourceIp'])
        router = str(row['routerId']).lower()
        secret = row['radiusSecret']
        if not OID.fullmatch(router) or not SECRET.fullmatch(secret) or ip == bind and not ipaddress.ip_address(ip).is_loopback:
            raise ValueError('Invalid RADIUS peer configuration')
        if ip in peers or router in router_ids:
            raise ValueError('Duplicate RADIUS peer')
        peers[ip] = router
        router_ids.add(router)
        clients.append(f'client swiftbridge_{n} {{\n ipaddr = {ip}\n secret = "{secret}"\n}}\n')
    if not peers:
        raise ValueError('At least one RADIUS peer is needed')
    return bind, peers, '\n'.join(clients)

def forwarder_config(config):
    endpoint = urllib.parse.urlsplit(config['apiUrl'])
    if endpoint.scheme != 'https' or not endpoint.hostname or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment or endpoint.path != '/api/integration/v1/network/accounting':
        raise ValueError('Use the exact HTTPS accounting endpoint')
    keys = {}
    for row in config['routers']:
        router = str(row['routerId']).lower()
        if not OID.fullmatch(router) or router in keys or not API_KEY.fullmatch(row['apiKey']):
            raise ValueError('Invalid accounting-only API key configuration')
        keys[router] = row['apiKey']
    if not keys:
        raise ValueError('No accounting routes configured')
    return config['apiUrl'], keys

def unquote(value):
    # FreeRADIUS 3 exec exports escaped request pairs; quotes are syntax,
    # never interpreted as shell commands. Preserve ordinary usernames.
    text = str(value or '')
    if len(text)>=2 and text[0]==text[-1]=='"':
        try:
            return json.loads(text)
        except (ValueError,TypeError):
            raise ValueError('Invalid RADIUS attribute quoting') from None
    return text

def unsigned(attributes,key,default=None,maximum=(1<<32)-1):
    value = unquote(attributes.get(key))
    if not value and default is not None:
        return default
    if not re.fullmatch(r'[0-9]{1,12}',value):
        raise ValueError('Missing or invalid numeric accounting attribute')
    value = int(value)
    if value > maximum:
        raise ValueError('Accounting attribute outside supported range')
    return value

def normalize(attributes,peers,received_at=None):
    source = unquote(attributes.get('TMP_STRING_0'))
    if source not in peers:
        raise ValueError('Unrecognized NAS source address')
    status = unquote(attributes.get('ACCT_STATUS_TYPE')).lower()
    if status in IGNORED:
        return None  # NAS reboot announcements contain no per-user bytes.
    event = STATUSES.get(status)
    if event is None:
        raise ValueError('Unsupported accounting status')
    username = unquote(attributes.get('USER_NAME'))
    session = unquote(attributes.get('ACCT_SESSION_ID'))
    if not username or not session or len(username)>128 or len(session)>128 or any(ord(c)<32 or ord(c)==127 for c in username+session):
        raise ValueError('Missing or invalid account/session')
    seconds = unsigned(attributes,'ACCT_SESSION_TIME',0 if event=='start' else None,315360000)
    def counter(direction):
        low=unsigned(attributes,'ACCT_'+direction+'_OCTETS',0 if event=='start' else None)
        high=unsigned(attributes,'ACCT_'+direction+'_GIGAWORDS',0)
        return str((high<<32)|low)
    delay=unsigned(attributes,'ACCT_DELAY_TIME',0,90*86400)
    received_at = time.time() if received_at is None else received_at
    occurred=dt.datetime.fromtimestamp(received_at-delay,UTC).isoformat(timespec='seconds').replace('+00:00','Z')
    return {'routerId':peers[source], 'sessionKey':hashlib.sha256(('radius:'+session).encode()).hexdigest(),
        'username':username, 'accessType':'pppoe','event':event, 'occurredAt':occurred,
        'sessionSeconds':seconds, 'uploadBytes':counter('INPUT'),'downloadBytes':counter('OUTPUT')}

def packet_id(payload):
    # Retransmissions may change the delay/receipt timestamp. The semantic
    # snapshot (same session, status, session time and counters) is identical.
    fields=[payload[k] for k in ('routerId','sessionKey','username','event','sessionSeconds','uploadBytes','downloadBytes')]
    return hashlib.sha256(json.dumps(fields,separators=(',',':')).encode()).hexdigest()

def connect(path=DATABASE):
    con=sqlite3.connect(path,timeout=4,isolation_level=None)
    con.execute('PRAGMA journal_mode=WAL')
    con.execute('PRAGMA synchronous=FULL')
    con.execute('PRAGMA busy_timeout=4000')
    con.execute("""CREATE TABLE IF NOT EXISTS packets(
      id TEXT PRIMARY KEY, router_id TEXT NOT NULL, payload TEXT,
      state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
      code TEXT, delivered_at INTEGER)""")
    con.execute('CREATE INDEX IF NOT EXISTS queue_order ON packets(router_id,state,created,id)')
    con.execute("""CREATE TABLE IF NOT EXISTS local_sessions(
      router_id TEXT NOT NULL, source_ip TEXT NOT NULL, session_key TEXT NOT NULL,
      raw_session TEXT NOT NULL, username TEXT NOT NULL, state TEXT NOT NULL,
      last_event INTEGER NOT NULL, session_seconds INTEGER NOT NULL,
      PRIMARY KEY(router_id,session_key))""")
    con.execute('CREATE INDEX IF NOT EXISTS local_sessions_lookup ON local_sessions(router_id,source_ip,username,state,last_event)')
    return con

def record_local_session(con,payload,raw_session,source_ip):
    # Only called by the authenticated receiver; verify the raw ID matches the
    # exact hashed identifier used by the durable accounting payload.
    source_ip=private_address(source_ip)
    if not isinstance(raw_session,str) or not raw_session or len(raw_session)>128 or any(ord(c)<32 or ord(c)==127 for c in raw_session):
        raise ValueError('Invalid raw session identifier')
    if hashlib.sha256(('radius:'+raw_session).encode()).hexdigest()!=payload['sessionKey']:
        raise ValueError('Session identifier mismatch')
    event_time=int(dt.datetime.fromisoformat(payload['occurredAt'].replace('Z','+00:00')).timestamp())
    state='stopped' if payload['event']=='stop' else 'active'
    con.execute("""
      INSERT INTO local_sessions(router_id,source_ip,session_key,raw_session,username,state,last_event,session_seconds)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(router_id,session_key) DO UPDATE SET
        state=excluded.state,last_event=excluded.last_event,session_seconds=excluded.session_seconds
      WHERE local_sessions.source_ip=excluded.source_ip AND local_sessions.username=excluded.username
        AND local_sessions.raw_session=excluded.raw_session
        AND local_sessions.state!='stopped' AND excluded.last_event>=local_sessions.last_event
        AND excluded.session_seconds>=local_sessions.session_seconds
    """,(payload['routerId'],source_ip,payload['sessionKey'],raw_session,payload['username'],state,event_time,payload['sessionSeconds']))

def exact_active_sessions(con,router_id,source_ip,username,now=None):
    if not OID.fullmatch(router_id) or not isinstance(username,str) or not username or len(username)>128:
        raise ValueError('Invalid exact session selector')
    source_ip=private_address(source_ip)
    now=int(time.time()) if now is None else int(now)
    # Never infer that an old accounting row is still online. Missing or
    # stale rows mean unconfirmed, and must not be converted to a wildcard.
    rows=con.execute("""
      SELECT raw_session,session_key FROM local_sessions
      WHERE router_id=? AND source_ip=? AND username=? AND state='active'
        AND last_event BETWEEN ? AND ? ORDER BY last_event DESC LIMIT 17
    """,(router_id,source_ip,username,now-900,now)).fetchall()
    if len(rows)>16:raise ValueError('Ambiguous live session inventory')
    return rows

def enqueue(con,payload,now=None,*,raw_session=None,source_ip=None):
    if payload is None:
        return
    now=int(time.time() if now is None else now)
    ident=packet_id(payload)
    con.execute('BEGIN IMMEDIATE')
    try:
        if con.execute('SELECT 1 FROM packets WHERE id=?',(ident,)).fetchone() is None:
            queued=con.execute("SELECT COUNT(*) FROM packets WHERE state!='delivered'").fetchone()[0]
            if queued>=MAX_PENDING:
                raise RuntimeError('Accounting spool reached capacity')
            con.execute('INSERT INTO packets(id,router_id,payload,created) VALUES (?,?,?,?)',
                (ident,payload['routerId'],json.dumps(payload,separators=(',',':')),now))
        if raw_session is not None:
            record_local_session(con,payload,raw_session,source_ip)
        con.execute('COMMIT')
    except Exception:
        con.execute('ROLLBACK')
        raise

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def deliver(url,key,payload):
    request=urllib.request.Request(url,data=payload.encode(),method='POST',headers={'Content-Type':'application/json','X-API-Key':key})
    opener=urllib.request.build_opener(NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    try:
        with opener.open(request,timeout=75) as response:
            body=json.loads(response.read(65536))
            if response.status not in (200,201,202) or body.get('ok') is not True:
                return 503
            return 200
    except urllib.error.HTTPError as e:
        return e.code
    except (OSError,ValueError,TimeoutError,urllib.error.URLError):
        return 503

def process_one(con,url,keys,now=None,transport=deliver):
    current=int(time.time() if now is None else now)
    # Oldest pending item per router; one unavailable workspace cannot block
    # traffic for every other tenant. Retain bad packets for operator review.
    row=con.execute("""SELECT p.id,p.router_id,p.payload,p.attempts
       FROM packets p WHERE p.state='pending' AND p.next_attempt<=?
       AND NOT EXISTS(SELECT 1 FROM packets e WHERE e.router_id=p.router_id
          AND e.state='pending' AND e.rowid<p.rowid)
       ORDER BY p.rowid LIMIT 1""",(current,)).fetchone()
    if not row:
        return False
    ident,router,payload,attempts=row
    code=transport(url,keys[router],payload) if router in keys else 403
    attempt=attempts+1
    if code==200:
        con.execute("UPDATE packets SET state='delivered',payload=NULL,delivered_at=?,code=NULL WHERE id=?",(current,ident))
    elif code in (400,409,422):
        con.execute("UPDATE packets SET state='blocked',attempts=?,code=? WHERE id=?",(attempt,str(code),ident))
    else:
        # Authentication, rate limits, Render cold starts and Wi-Fi/VPS outages
        # retry without dropping a single accounted packet.
        wait=min(600,2**min(attempt,9))
        con.execute("UPDATE packets SET attempts=?,next_attempt=?,code=? WHERE id=?",(attempt,current+wait,str(code),ident))
    return True

def status(con):
    by_state={state:n for state,n in con.execute('SELECT state,COUNT(*) FROM packets GROUP BY state')}
    oldest=con.execute("SELECT MIN(created) FROM packets WHERE state='pending'").fetchone()[0]
    return {'pending':by_state.get('pending',0),'blocked':by_state.get('blocked',0),
            'delivered':by_state.get('delivered',0),'oldestPendingSeconds':max(0,int(time.time())-oldest) if oldest is not None else None}

def prepare_directory():
    account=pwd.getpwnam('freerad')
    os.makedirs(ROOT,mode=0o700,exist_ok=True)
    os.chown(ROOT,account.pw_uid,account.pw_gid)
    os.chmod(ROOT,0o700)
    return account

def drop_privileges(account):
    os.setgroups([])
    os.setgid(account.pw_gid)
    os.setuid(account.pw_uid)

def worker(config_path):
    url,keys=forwarder_config(read_json(config_path))
    drop_privileges(prepare_directory())
    con=connect()
    report_at=0
    while True:
        if not process_one(con,url,keys):
            time.sleep(2)
        if time.time()>=report_at:
            con.execute("DELETE FROM packets WHERE state='delivered' AND delivered_at<?",(int(time.time())-7*86400,))
            con.execute("DELETE FROM local_sessions WHERE last_event<?",(int(time.time())-86400,))
            print(json.dumps(status(con)),flush=True)
            report_at=time.time()+60

def setup_receiver(config_path,debug=False):
    bind,peers,clients=receiver_config(read_json(config_path))
    account=prepare_directory()
    path='/run/swiftbridge-accounting'
    os.makedirs(path,mode=0o750,exist_ok=True)
    os.chown(path,0,account.pw_gid)
    os.chmod(path,0o750)  # explicit after restrictive process umask
    def write_private(path,text,mode=0o640):
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,mode)
        with os.fdopen(fd,'w',encoding='utf-8') as stream: stream.write(text)
        os.chown(path,0,account.pw_gid)
        os.chmod(path,mode)
    write_private(PEERS,json.dumps(peers))
    base='/etc/freeradius/3.0'
    write_private(base+'/clients.conf',clients)
    for name in os.listdir(base+'/sites-enabled'):
        os.unlink(base+'/sites-enabled/'+name)
    # The distribution EAP module expects an authentication virtual server.
    # This receiver intentionally has no authentication listener or EAP.
    eap=base+'/mods-enabled/eap'
    if os.path.lexists(eap): os.unlink(eap)
    write_private(base+'/mods-enabled/swiftbridge_spool',"""
exec swiftbridge_spool {
 wait = yes
 program = "/usr/bin/python3 /app/spool.py enqueue"
 input_pairs = request
 shell_escape = yes
 timeout = 5
}
""")
    write_private(base+'/sites-enabled/swiftbridge-accounting',f"""
server swiftbridge_accounting {{
 listen {{
  type = acct
  ipaddr = {bind}
  port = 1813
 }}
 accounting {{
  update request {{
   &Tmp-String-0 := "%{{Packet-Src-IP-Address}}"
  }}
  swiftbridge_spool
  if (ok) {{
   ok
  }}
  else {{
   do_not_respond
  }}
 }}
}}
""")
    # Validate before listening; no auth listener or public network socket.
    os.execv('/usr/sbin/freeradius',['freeradius','-X'] if debug else ['freeradius','-f','-l','stdout'])

def main():
    os.umask(0o077)
    mode=sys.argv[1]
    if mode=='receiver':
        setup_receiver(sys.argv[2],sys.argv[3:]==['--synthetic-debug'])
    elif mode=='worker':
        worker(sys.argv[2])
    elif mode=='enqueue':
        payload=normalize(os.environ,read_json(PEERS))
        if payload is not None:
            with connect() as con:
                enqueue(con,payload,raw_session=unquote(os.environ.get('ACCT_SESSION_ID')),source_ip=unquote(os.environ.get('TMP_STRING_0')))
    elif mode=='status':
        if os.getuid()==0: drop_privileges(prepare_directory())
        with connect() as con: print(json.dumps(status(con)))
    else:
        raise ValueError('Unknown accounting command')

if __name__=='__main__':
    try:
        main()
    except Exception as error:
        # Never log an API key, RADIUS shared secret, username, or attributes.
        print('swiftbridge accounting operation failed: '+type(error).__name__,file=sys.stderr,flush=True)
        sys.exit(2)
