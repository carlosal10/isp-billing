// src/pages/Dashboard.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./Dashboard.css";

import StatsCards from "../components/StatsCards";
import UsageModal from "../components/UsageModal";
import CustomerDetailsModal from "../components/CustomerDetailsModal";
import CustomerDetailsPanel from "../components/CustomerDetailsPanel";
import CustomersBrowserModal from "../components/CustomersBrowserModal";
import { CollectionsTrendCard } from "../components/dashboard/CollectionsTrendCard";
import { DashboardHeader } from "../components/dashboard/DashboardHeader";
import { CustomerPortalAccess } from "../components/dashboard/CustomerPortalAccess";
import { ExpiryTablesSection } from "../components/dashboard/ExpiryTablesSection";
import { OnlineUsersSection } from "../components/dashboard/OnlineUsersSection";
import { QuickCounters } from "../components/dashboard/QuickCounters";
import {
  REFRESH_FAST_MS,
  REFRESH_SLOW_MS,
  enrichOnlineSessions,
  retry,
} from "../components/dashboard/dashboardUtils";
import { lookupSessionCustomers } from "../components/dashboard/sessionCustomerLookup";
import { usePageVisibility } from "../components/dashboard/usePageVisibility";
import { useAuth } from "../context/AuthContext";
import { useServer } from "../context/ServerContext";
import { api } from "../lib/apiClient";

export default function Dashboard(){
  const auth=useAuth(),{selected:selectedServer=""}=useServer();
  return <ScopedDashboard key={JSON.stringify([auth.ispId||"",selectedServer])} auth={auth} selectedServer={selectedServer}/>;
}
function ScopedDashboard({auth,selectedServer}){
  const {isAuthenticated,token,ispId,user}=auth;
  const sessionScopeKey = JSON.stringify([ispId || "",selectedServer]);
  const sessionScopeRef = useRef(sessionScopeKey);
  sessionScopeRef.current = sessionScopeKey;
  const [sessionScope, setSessionScope] = useState(null);
  const pageVisible = usePageVisibility();
  const mountedRef = useRef(true);

  const [mikrotik, setMikrotik] = useState({
    connected: false,
    identity: "",
    routerIp: "",
    uptime: "",
  });
  const [stats, setStats] = useState({
    totalCustomers: 0,
    activePlans: 0,
    pendingInvoices: 0,
  });

  const [billingOverview,setBillingOverview]=useState(null);
  const [billingPages,setBillingPages]=useState({due:1,expired:1});
  const billingScopeKey=JSON.stringify([ispId||"",billingPages.due,billingPages.expired]);
  const billingScopeRef=useRef(billingScopeKey);billingScopeRef.current=billingScopeKey;
  const [billingScope,setBillingScope]=useState(null);
  const currentBilling=billingScope===billingScopeKey?billingOverview:null;
  const [pppoeSessions, setPppoeSessions] = useState([]);
  const [hotspotSessions, setHotspotSessions] = useState([]);
  const [staticSessions, setStaticSessions] = useState([]);

  const [loading, setLoading] = useState({
    stats: true,
    billing: true,
    sessions: true,
    status: true,
  });
  const [errors, setErrors] = useState({});
  const [toast, setToast] = useState(null);
  const toastRef = useRef(null);

  const [showUsageModal, setShowUsageModal] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [customerModal, setCustomerModal] = useState({ open: false, customer: null });
  const [inlineCustomer, setInlineCustomer] = useState(null);

  const [showHotspot, setShowHotspot] = useState(false);
  const [showStatic, setShowStatic] = useState(true);
  const [didMount, setDidMount] = useState(false);
  const [acting, setActing] = useState({});

  const customersSectionRef=useRef(null),detailRequest=useRef(null),sessionsRequest=useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current=false;detailRequest.current?.abort();sessionsRequest.current?.abort();
    };
  }, []);

  const loadMikrotikStatus = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, status: true }));
        const data = await retry(
          async () => {
            const options={signal,...(selectedServer?{headers:{"x-isp-server":selectedServer}}:{})};
            const a=await api.get("/mikrotik/status",options);
            if (a.data?.ok) return a.data;
            const b = await api.get("/mikrotik/ping", options);
            return b.data;
          },
          { attempts: 2 }
        );
        if (!mountedRef.current || signal?.aborted) return;
        setMikrotik({
          connected: !!data?.connected,
          identity: data?.identity || data?.routerIdentity || "",
          routerIp: data?.routerIp || data?.ip || "",
          uptime: data?.uptime || "",
        });
        setErrors((e) => ({ ...e, status: null }));
      } catch (e) {
        if (!mountedRef.current || signal?.aborted) return;
        setMikrotik((m) => ({ ...m, connected: false }));
        setErrors((er) => ({ ...er, status: e?.message || String(e) }));
      } finally {
        if (mountedRef.current && !signal?.aborted) setLoading((l) => ({ ...l, status: false }));
      }
    },
    [isAuthenticated, token, ispId, selectedServer]
  );

  const loadStats = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, stats: true }));
        const { data } = await api.get("/stats", { signal });
        if (!mountedRef.current || signal?.aborted) return;
        setStats((s) => ({ ...s, ...data }));
        setErrors((e) => ({ ...e, stats: null }));
      } catch (e) {
        if (!mountedRef.current || signal?.aborted) return;
        setErrors((er) => ({ ...er, stats: e?.message || String(e) }));
      } finally {
        if (mountedRef.current && !signal?.aborted) setLoading((l) => ({ ...l, stats: false }));
      }
    },
    [isAuthenticated, token, ispId]
  );

  const loadBillingOverview=useCallback(async signal=>{
    if(!isAuthenticated||!token||!ispId)return;
    const current=()=>mountedRef.current&&billingScopeRef.current===billingScopeKey&&!signal?.aborted;
    try{
      setLoading(l=>({...l,billing:true}));
      const {data}=await api.get("/stats/billing-overview",{signal,params:{duePage:billingPages.due,expiredPage:billingPages.expired}});
      if(!current())return;
      if(!data?.counts||!Array.isArray(data?.dueSoon?.rows)||!Array.isArray(data?.expired?.rows)||!Array.isArray(data?.collections?.days))throw Error("Invalid billing overview");
      setBillingOverview(data);setBillingScope(billingScopeKey);setErrors(e=>({...e,billing:null}));
    }catch{if(current())setErrors(e=>({...e,billing:"Could not refresh billing overview."}));}
    finally{if(current())setLoading(l=>({...l,billing:false}));}
  },[isAuthenticated,token,ispId,billingScopeKey,billingPages.due,billingPages.expired]);

  const loadSessions = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      const controller=new AbortController();sessionsRequest.current?.abort();sessionsRequest.current=controller;
      const effectiveSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      const current=()=>mountedRef.current&&sessionScopeRef.current===sessionScopeKey&&!effectiveSignal.aborted;
      const options={signal:effectiveSignal, ...(selectedServer ? { headers: { 'x-isp-server': selectedServer } } : {}) };
      try {
        setLoading((l) => ({ ...l, sessions: true }));

        const pppoe = await retry(
          async () => {
            try {
              const { data } = await api.get("/pppoe/active", options);
              return Array.isArray(data?.users) ? data.users : Array.isArray(data) ? data : [];
            } catch {
              const { data } = await api.get("/mikrotik/pppoe/active", options);
              return Array.isArray(data?.users) ? data.users : Array.isArray(data) ? data : [];
            }
          },
          { attempts: 2 }
        );

        let hs = [];
        try {
          const { data } = await api.get("/hotspot/active", options);
          hs = Array.isArray(data?.users) ? data.users : Array.isArray(data) ? data : [];
        } catch {
          hs = [];
        }

        let st = [];
        try {
          const { data } = await api.get("/static/active", options);
          st = Array.isArray(data?.users) ? data.users : Array.isArray(data) ? data : [];
        } catch {
          st = [];
        }

        if (!current()) return;
        setSessionScope(sessionScopeKey);
        setPppoeSessions(pppoe.map(row=>({...row,_dashboardCustomer:null})));
        setHotspotSessions(hs.map(row=>({...row,_dashboardCustomer:null})));
        setStaticSessions(st.map(row=>({...row,_dashboardCustomer:null})));
        setErrors(e=>({...e,sessions:null}));
        const identities=await lookupSessionCustomers({pppoe,hotspot:hs,staticRows:st,options});
        if(!current())return;
        setPppoeSessions(identities.pppoe);setHotspotSessions(identities.hotspot);setStaticSessions(identities.staticRows);
        setErrors(e=>({...e,sessions:null,identities:identities.partial?"Some customer names could not be safely matched; live sessions remain visible.":null}));
      } catch (e) {
        if (!current()) return;
        setSessionScope(sessionScopeKey);
        setErrors((er) => ({ ...er, sessions: e?.message || String(e) }));
        setPppoeSessions([]);
        setHotspotSessions([]);
        setStaticSessions([]);
      } finally {
        if (current()) setLoading((l) => ({ ...l, sessions: false }));
      }
    },
    [isAuthenticated, token, ispId, selectedServer, sessionScopeKey]
  );

  const setActingFlag = useCallback((account, v) => {
    setActing((a) => ({ ...a, [account]: !!v }));
  }, []);

  const runRemoteAction = useCallback(
    async (account, endpoint, fallbackMessage) => {
      setActingFlag(account, true);
      try {
        await api.post(endpoint,undefined,selectedServer?{headers:{"x-isp-server":selectedServer}}:{});
        if(mountedRef.current)await loadSessions();
      } catch (e) {
        setToast({ type: "error", message: e?.message || fallbackMessage });
      } finally {
        setActingFlag(account, false);
      }
    },
    [loadSessions, setActingFlag, selectedServer]
  );

  const enableAccount = useCallback(
    (account) => runRemoteAction(account, `/pppoe/${encodeURIComponent(account)}/enable`, "Enable failed"),
    [runRemoteAction]
  );

  const disableAccount = useCallback(
    (account) => runRemoteAction(account, `/pppoe/${encodeURIComponent(account)}/disable`, "Disable failed"),
    [runRemoteAction]
  );

  const enableStaticQueue = useCallback(
    (account) =>
      runRemoteAction(account, `/static/${encodeURIComponent(account)}/enable-queue`, "Enable queue failed"),
    [runRemoteAction]
  );

  const disableStaticQueue = useCallback(
    (account) =>
      runRemoteAction(account, `/static/${encodeURIComponent(account)}/disable-queue`, "Disable queue failed"),
    [runRemoteAction]
  );

  useEffect(() => setDidMount(true), []);

  useEffect(() => {
    if (!isAuthenticated || !token || !ispId) return undefined;
    const ctrl = new AbortController();
    Promise.all([
      loadMikrotikStatus(ctrl.signal),
      loadStats(ctrl.signal),
      loadSessions(ctrl.signal),
    ]);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, token, ispId, selectedServer]);

  useEffect(() => {
    if (!isAuthenticated || !token || !ispId || !pageVisible) return undefined;
    const ctrl=new AbortController();let timeout;
    async function refresh(){await Promise.all([loadMikrotikStatus(ctrl.signal),loadSessions(ctrl.signal)]);if(!ctrl.signal.aborted)timeout=setTimeout(refresh,REFRESH_FAST_MS);}
    timeout=setTimeout(refresh,REFRESH_FAST_MS);return()=>{ctrl.abort();clearTimeout(timeout);};
  },[isAuthenticated,token,ispId,pageVisible,selectedServer,loadMikrotikStatus,loadSessions]);
  useEffect(()=>{
    if(!isAuthenticated||!token||!ispId||!pageVisible)return undefined;
    const ctrl=new AbortController();let timeout;
    async function refresh(){await loadStats(ctrl.signal);if(!ctrl.signal.aborted)timeout=setTimeout(refresh,REFRESH_SLOW_MS);}
    timeout=setTimeout(refresh,REFRESH_SLOW_MS);return()=>{ctrl.abort();clearTimeout(timeout);};
  },[isAuthenticated,token,ispId,pageVisible,loadStats]);
  useEffect(()=>{
    if(!isAuthenticated||!token||!ispId||!pageVisible)return undefined;
    const ctrl=new AbortController();let timeout;
    async function refresh(){await loadBillingOverview(ctrl.signal);if(!ctrl.signal.aborted)timeout=setTimeout(refresh,REFRESH_SLOW_MS);}
    refresh();return()=>{ctrl.abort();clearTimeout(timeout);};
  },[isAuthenticated,token,ispId,pageVisible,loadBillingOverview]);

  const scrollToCustomers = useCallback(() => {
    try {
      const el =
        customersSectionRef.current ||
        document.querySelector(".pppoe-status-section") ||
        document.body;
      const rect = el.getBoundingClientRect();
      const y = rect.top + window.pageYOffset - 12;
      window.scrollTo({ top: y, behavior: "smooth" });
    } catch {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  useEffect(() => {
    if (!didMount) return;
    if (browseOpen) setTimeout(scrollToCustomers, 0);
  }, [browseOpen, didMount, scrollToCustomers]);

  const openCustomerDetails = useCallback(
    async (item) => {
      try {
        const id = item?._id || item?.id;
        if (!id) return;
        detailRequest.current?.abort();const ctrl=new AbortController();detailRequest.current=ctrl;
        const {data}=await api.get(`/customers/by-id/${encodeURIComponent(id)}`,{signal:ctrl.signal});
        if(!mountedRef.current||ctrl.signal.aborted)return;
        setInlineCustomer(data);
        setCustomerModal({ open: false, customer: null });
        setTimeout(scrollToCustomers, 0);
      } catch (e) {
        if(mountedRef.current&&e?.name!=="CanceledError"&&e?.name!=="AbortError")setToast({type:"error",message:e?.message||"Failed to open customer"});
      }
    },
    [scrollToCustomers]
  );

  const refreshCustomerAfterPortalUpdate = useCallback(
    async (access) => {
      const profile = access?.portalProfile || {};
      const communicationPreferences = access?.communicationPreferences || null;
      let reloadedCustomer = null;

      if (access?.reloadCustomer && access?.customerId) {
        try {
          const {data}=await api.get(`/customers/by-id/${encodeURIComponent(access.customerId)}`);
          if(!mountedRef.current)return;
          reloadedCustomer = data || null;
        } catch (err) {
          setToast({ type: "error", message: err?.message || "Failed to reload customer" });
        }
      }

      const mergePortalProfile = (customer) => ({
        ...(customer || {}),
        portalProfile: {
          ...(customer?.portalProfile || {}),
          ...profile,
        },
        ...(communicationPreferences
          ? {
              communicationPreferences: {
                ...(customer?.communicationPreferences || {}),
                ...communicationPreferences,
              },
            }
          : {}),
      });

      if (access?.customerId) {
        setInlineCustomer((current) =>
          current?._id === access.customerId
            ? reloadedCustomer || mergePortalProfile(current)
            : current
        );
        setCustomerModal((current) =>
          current?.customer?._id === access.customerId
            ? { ...current, customer: reloadedCustomer || mergePortalProfile(current.customer) }
            : current
        );
      }

      if(!mountedRef.current)return;
      await Promise.all([loadSessions(),loadBillingOverview()]);
    },
    [loadSessions,loadBillingOverview]
  );


  const enrichedOnline = useMemo(
    () =>
      enrichOnlineSessions({
        pppoeSessions: sessionScope === sessionScopeKey ? pppoeSessions : [],
        hotspotSessions: sessionScope === sessionScopeKey ? hotspotSessions : [],
        staticSessions: sessionScope === sessionScopeKey ? staticSessions : [],
        showHotspot,
        showStatic,
      }),
    [
      pppoeSessions,
      hotspotSessions,
      staticSessions,
      sessionScope,
      sessionScopeKey,
      showHotspot,
      showStatic,
    ]
  );

  const computed={onlineCount:sessionScope===sessionScopeKey&&!errors.sessions?enrichedOnline.length:"—",dueCount:currentBilling?.counts?.dueCount??"—",expiredCount:currentBilling?.counts?.expiredCount??"—",totalCustomers:currentBilling?.counts?.totalCustomers??"—",staticInactiveCount:currentBilling?.counts?.staticInactiveCount??"—"};
  const onBillingPage=(kind,page)=>setBillingPages(current=>({...current,[kind]:page}));
  useEffect(() => {
    if (toast && toastRef.current) toastRef.current.focus();
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="dashboard">
      <div className="main-content">
        <DashboardHeader
          user={user}
          mikrotik={mikrotik}
          onBrowseCustomers={() => {
            setBrowseOpen(true);
            setTimeout(scrollToCustomers, 0);
          }}
          onSelectCustomer={openCustomerDetails}
        />

        <CustomerPortalAccess />

        {loading.stats ? (
          <div className="skel-row" aria-hidden>
            <div className="skel" style={{ height: 64 }} />
            <div className="skel" style={{ height: 64 }} />
            <div className="skel" style={{ height: 64 }} />
            <div className="skel" style={{ height: 64 }} />
          </div>
        ) : errors.stats ? (
          <p role="alert">Dashboard statistics unavailable.</p>
        ) : (
          <StatsCards stats={stats} />
        )}

        <QuickCounters computed={computed} />

        <div ref={customersSectionRef}>
          {inlineCustomer && (
            <div style={{ marginTop: 18 }}>
              <CustomerDetailsPanel
                customer={inlineCustomer}
                onClose={() => setInlineCustomer(null)}
                onUpdated={refreshCustomerAfterPortalUpdate}
              />
            </div>
          )}
          <div
            className="customers-browser-actions"
            style={{
              marginTop: inlineCustomer ? 12 : 18,
              display: "flex",
              justifyContent: "flex-end",
            }}
          />
        </div>

        {errors.identities&&<p role="status">{errors.identities}</p>}
        <OnlineUsersSection
          enrichedOnline={enrichedOnline}
          loadingSessions={loading.sessions || sessionScope !== sessionScopeKey}
          sessionError={sessionScope === sessionScopeKey ? errors.sessions : null}
          isAuthedContext={Boolean(isAuthenticated && token && ispId)}
          showHotspot={showHotspot}
          onToggleHotspot={() => setShowHotspot((v) => !v)}
          showStatic={showStatic}
          onToggleStatic={() => setShowStatic((v) => !v)}
          acting={acting}
          onOpenUsage={() => setShowUsageModal(true)}
          onRefreshSessions={() => loadSessions()}
          onDisableAccount={disableAccount}
          onEnableAccount={enableAccount}
          onDisableStaticQueue={disableStaticQueue}
          onEnableStaticQueue={enableStaticQueue}
        />

        {errors.billing&&<p role="alert">{errors.billing}{currentBilling?" Showing last verified data.":""}</p>}
        <ExpiryTablesSection dueSoon={currentBilling?.dueSoon} expired={currentBilling?.expired} loading={loading.billing} onPage={onBillingPage} asOf={currentBilling?.asOf}/>
        <CollectionsTrendCard collections={currentBilling?.collections} loading={loading.billing}/>
      </div>

      {!!toast && (
        <div
          ref={toastRef}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          style={{
            position: "fixed",
            top: 16,
            right: 16,
            background: toast.type === "success" ? "#16a34a" : "#ef4444",
            color: "#fff",
            padding: "8px 12px",
            borderRadius: 8,
            boxShadow: "0 2px 6px rgba(0,0,0,0.15)",
            zIndex: 1000,
            outline: "none",
          }}
        >
          {toast.message}
        </div>
      )}

      <UsageModal isOpen={showUsageModal} onClose={() => setShowUsageModal(false)} />

      <CustomerDetailsModal
        open={customerModal.open}
        customer={customerModal.customer}
        onClose={() => setCustomerModal({ open: false, customer: null })}
        onUpdated={refreshCustomerAfterPortalUpdate}
      />
      <CustomersBrowserModal
        open={browseOpen}
        onClose={() => setBrowseOpen(false)}
        onSelect={(c) => {
          setBrowseOpen(false);
          setInlineCustomer(c);
          setCustomerModal({ open: false, customer: null });
          setTimeout(scrollToCustomers, 0);
        }}
      />
    </div>
  );
}
