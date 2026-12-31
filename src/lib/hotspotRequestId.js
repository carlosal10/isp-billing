import { getActiveIspId } from "./authSession";

// Retain only an opaque request identifier and one-way terms digest in this tab.
// A reload requires re-entering the same terms, not submitting a new request.
export async function pendingHotspotRequest(operation, terms, {
  tenantId=getActiveIspId(), storage=globalThis.sessionStorage, cryptoApi=globalThis.crypto
}={}) {
  if(!tenantId || !storage || !cryptoApi?.subtle || !cryptoApi?.randomUUID)
    throw new Error("Secure retry storage is unavailable. No operation was submitted.");
  const key=`swiftbridge.hotspot.pending.v1:${tenantId}:${operation}`;
  const digest=await cryptoApi.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(terms)));
  const signature=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  const saved=storage.getItem(key);
  const prior=saved?JSON.parse(saved):null;
  if(prior && prior.signature!==signature)
    throw new Error("Previous submission is unconfirmed. Retry the same terms or ask your ISP account administrator to reconcile the operation.");
  if(prior && (typeof prior.requestId!=="string" || !/^[A-Za-z0-9_-]{20,100}$/.test(prior.requestId)))
    throw new Error("Pending request record requires reconciliation; no operation was submitted.");
  const requestId=prior?.requestId||cryptoApi.randomUUID();
  storage.setItem(key,JSON.stringify({signature,requestId}));
  return {key,requestId};
}
export function confirmHotspotRequest(ticket,storage=globalThis.sessionStorage){
  const saved=storage.getItem(ticket.key);
  if(saved&&JSON.parse(saved).requestId===ticket.requestId)storage.removeItem(ticket.key);
}
