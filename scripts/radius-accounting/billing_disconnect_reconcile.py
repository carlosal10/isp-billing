"""Reconcile denied subscribers against the exact authenticated local accounting
session registry. No command-line entrypoint, no live activation in this
release. A signed ACK is acknowledged, not evidence of router-observed absence.
"""
import socket
import time
from radius_disconnect import request,verify_response
from spool import exact_active_sessions,receiver_config
from billing_cache import read_cache

def send_exact(packet,secret,source_ip,router_ip,port,timeout=3):
    if type(port) is not int or port not in (1700,3799):
        raise ValueError("Unapproved disconnect port")
    # Connected UDP socket constrains reply source to the configured NAS and
    # port. The packet codec independently verifies the authenticated response.
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        sock.bind((source_ip,0))
        sock.connect((router_ip,port))
        sock.send(packet)
        try:
            return verify_response(packet,sock.recv(4097),secret)
        except (TimeoutError,OSError,ValueError):
            return "unconfirmed"

def reconcile_once(*,binding,receiver,cache_path,local_key,con,port,now=None,transport=send_exact):
    now=int(time.time()) if now is None else int(now)
    source,peers,_=receiver_config(receiver)
    target=binding["sourceIp"]
    if peers.get(target)!=binding["routerId"]:
        raise ValueError("Unbound disconnect NAS")
    match=[r for r in receiver["routers"] if r["sourceIp"]==target and r["routerId"]==binding["routerId"]]
    if len(match)!=1:raise ValueError("Ambiguous disconnect NAS")
    secret=match[0]["radiusSecret"]
    snapshot=read_cache(cache_path,local_key,binding)
    revision=snapshot["revision"]
    users=snapshot["pendingDisconnect"]
    result={"acknowledged":0,"rejected":0,"unconfirmed":0,"notObserved":0,"superseded":False}
    for username in users[:20]:
        sessions=exact_active_sessions(con,binding["routerId"],target,username,now)
        if not sessions:result["notObserved"]+=1
        for raw,_ in sessions:
            # A renewal may have canceled a denial while this operation was
            # queued. Fail closed on stale revision, but do not send if the
            # exact user has been authorized by a newer cached policy.
            latest=read_cache(cache_path,local_key,binding)
            if latest["revision"]!=revision or username not in latest["pendingDisconnect"]:
                result["superseded"]=True
                return result
            packet=request(username,raw,target,secret,now=now)
            outcome=transport(packet,secret,source,target,port)
            result[outcome if outcome in ("acknowledged","rejected") else "unconfirmed"]+=1
    return result
