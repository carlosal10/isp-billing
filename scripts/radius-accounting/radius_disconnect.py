"""RFC 5176 Disconnect-Request codec. No live sender/CLI is exposed until
the exact NAS and local session registry are bound to the billing reconciler.
Both original session identifier and username are required (no wildcard).
"""
import hashlib
import hmac
import ipaddress
import re
import secrets
import struct
import time

SECRET=re.compile(r"[A-Za-z0-9_-]{24,128}\Z")
ZERO=bytes(16)
def shared(value):
    if not isinstance(value,str) or not SECRET.fullmatch(value):
        raise ValueError("Invalid NAS shared secret")
    return value.encode("ascii")
def text(value):
    if not isinstance(value,str) or not value or len(value)>128 or any(ord(c)<32 or ord(c)==127 for c in value):
        raise ValueError("Invalid exact session identity")
    return value.encode("utf-8")
def attr(kind,value):
    if not 1<=kind<=255 or not 1<=len(value)<=253:
        raise ValueError("Invalid RADIUS attribute")
    return bytes((kind,len(value)+2))+value

def request(username,session_id,nas_ip,secret,identifier=None,now=None):
    k=shared(secret)
    nas=ipaddress.IPv4Address(nas_ip)
    if not nas.is_private or nas.is_unspecified or nas.is_multicast:
        raise ValueError("Invalid private NAS")
    timestamp=int(time.time()) if now is None else int(now)
    identifier=secrets.randbelow(256) if identifier is None else identifier
    if type(identifier) is not int or not 0<=identifier<=255 or not 0<=timestamp<2**32:
        raise ValueError("Invalid disconnect request metadata")
    attrs=attr(1,text(username))+attr(44,text(session_id))+attr(4,nas.packed)+attr(55,struct.pack("!I",timestamp))
    attrs+=attr(80,ZERO)
    prefix=struct.pack("!BBH",40,identifier,20+len(attrs))
    signature=hmac.digest(k,prefix+ZERO+attrs,"md5")
    attrs=attrs[:-16]+signature
    auth=hashlib.md5(prefix+ZERO+attrs+k).digest()
    return prefix+auth+attrs

def attributes(packet):
    result=[]
    pos=20
    while pos<len(packet):
        if pos+2>len(packet) or packet[pos+1]<2 or pos+packet[pos+1]>len(packet):
            raise ValueError("Malformed response attribute")
        length=packet[pos+1]
        result.append((packet[pos],pos+2,packet[pos+2:pos+length]))
        pos+=length
    return result

def verify_response(original,reply,secret):
    """Only authenticated ACK or NAK can advance the disconnection state.
    Even an ACK is not proof that subsequent sessions are absent; require
    an accounting stop or separate read-only router observation.
    """
    k=shared(secret)
    if len(original)<20 or original[0]!=40 or len(reply)<20 or len(reply)>4096 or reply[0] not in (41,42) or reply[1]!=original[1] or int.from_bytes(reply[2:4],"big")!=len(reply):
        raise ValueError("Mismatched response")
    attrs=attributes(reply)
    expected=hashlib.md5(reply[:4]+original[4:20]+reply[20:]+k).digest()
    if not hmac.compare_digest(reply[4:20],expected):
        raise ValueError("Invalid response authenticator")
    signatures=[(offset,value) for kind,offset,value in attrs if kind==80]
    if len(signatures)>1:
        raise ValueError("Duplicate message authenticator")
    if signatures:
        offset,value=signatures[0]
        if len(value)!=16:
            raise ValueError("Invalid message authenticator length")
        clear=reply[:4]+original[4:20]+reply[20:offset]+ZERO+reply[offset+16:]
        if not hmac.compare_digest(value,hmac.digest(k,clear,"md5")):
            raise ValueError("Invalid message authenticator")
    return "acknowledged" if reply[0]==41 else "rejected"
