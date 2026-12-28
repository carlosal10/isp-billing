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
  buildCustomerByAccountIndex,
  buildCustomerByStaticIpIndex,
  buildPaymentMetaByCustomerId,
  computeDashboardCounters,
  computeDueSoon,
  computeExpired,
  enrichOnlineSessions,
  retry,
} from "../components/dashboard/dashboardUtils";
import { usePageVisibility } from "../components/dashboard/usePageVisibility";
import { useAuth } from "../context/AuthContext";
import { useServer } from "../context/ServerContext";
import { api } from "../lib/apiClient";

export default function Dashboard() {
  const { isAuthenticated, token, ispId, user } = useAuth();
  const { selected: selectedServer = "" } = useServer();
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

  const [customers, setCustomers] = useState([]);
  const [payments, setPayments] = useState([]);
  const [pppoeSessions, setPppoeSessions] = useState([]);
  const [hotspotSessions, setHotspotSessions] = useState([]);
  const [staticSessions, setStaticSessions] = useState([]);

  const [loading, setLoading] = useState({
    stats: true,
    customers: true,
    payments: true,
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

  const customersSectionRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMikrotikStatus = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, status: true }));
        const data = await retry(
          async () => {
            const a = await api.get("/mikrotik/status", { signal });
            if (a.data?.ok) return a.data;
            const b = await api.get("/mikrotik/ping", { signal });
            return b.data;
          },
          { attempts: 2 }
        );
        if (!mountedRef.current) return;
        setMikrotik({
          connected: !!data?.connected,
          identity: data?.identity || data?.routerIdentity || "",
          routerIp: data?.routerIp || data?.ip || "",
          uptime: data?.uptime || "",
        });
        setErrors((e) => ({ ...e, status: null }));
      } catch (e) {
        if (!mountedRef.current) return;
        setMikrotik((m) => ({ ...m, connected: false }));
        setErrors((er) => ({ ...er, status: e?.message || String(e) }));
      } finally {
        if (mountedRef.current) setLoading((l) => ({ ...l, status: false }));
      }
    },
    [isAuthenticated, token, ispId]
  );

  const loadStats = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, stats: true }));
        const { data } = await api.get("/stats", { signal });
        if (!mountedRef.current) return;
        setStats((s) => ({ ...s, ...data }));
        setErrors((e) => ({ ...e, stats: null }));
      } catch (e) {
        if (!mountedRef.current) return;
        setErrors((er) => ({ ...er, stats: e?.message || String(e) }));
      } finally {
        if (mountedRef.current) setLoading((l) => ({ ...l, stats: false }));
      }
    },
    [isAuthenticated, token, ispId]
  );

  const loadCustomers = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, customers: true }));
        const { data } = await api.get("/customers", { signal });
        if (!mountedRef.current) return;
        setCustomers(Array.isArray(data) ? data : []);
        setErrors((e) => ({ ...e, customers: null }));
      } catch (e) {
        if (!mountedRef.current) return;
        setErrors((er) => ({ ...er, customers: e?.message || String(e) }));
      } finally {
        if (mountedRef.current) setLoading((l) => ({ ...l, customers: false }));
      }
    },
    [isAuthenticated, token, ispId]
  );

  const loadPayments = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      try {
        setLoading((l) => ({ ...l, payments: true }));
        const { data } = await api.get("/payments", { signal });
        if (!mountedRef.current) return;
        setPayments(Array.isArray(data) ? data : []);
        setErrors((e) => ({ ...e, payments: null }));
      } catch (e) {
        if (!mountedRef.current) return;
        setErrors((er) => ({ ...er, payments: e?.message || String(e) }));
      } finally {
        if (mountedRef.current) setLoading((l) => ({ ...l, payments: false }));
      }
    },
    [isAuthenticated, token, ispId]
  );

  const loadSessions = useCallback(
    async (signal) => {
      if (!isAuthenticated || !token || !ispId) return;
      const current = () => mountedRef.current && sessionScopeRef.current === sessionScopeKey && !signal?.aborted;
      const options = { signal, ...(selectedServer ? { headers: { 'x-isp-server': selectedServer } } : {}) };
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
        setPppoeSessions(pppoe);
        setHotspotSessions(hs);
        setStaticSessions(st);
        setErrors((e) => ({ ...e, sessions: null }));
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
        await api.post(endpoint);
        await loadSessions();
      } catch (e) {
        setToast({ type: "error", message: e?.message || fallbackMessage });
      } finally {
        setActingFlag(account, false);
      }
    },
    [loadSessions, setActingFlag]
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
      loadCustomers(ctrl.signal),
      loadPayments(ctrl.signal),
      loadSessions(ctrl.signal),
    ]);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, token, ispId, selectedServer]);

  useEffect(() => {
    if (!isAuthenticated || !token || !ispId || !pageVisible) return undefined;
    const id = setInterval(() => {
      const ctrl = new AbortController();
      loadMikrotikStatus(ctrl.signal);
      loadSessions(ctrl.signal);
    }, REFRESH_FAST_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, token, ispId, pageVisible, selectedServer]);

  useEffect(() => {
    if (!isAuthenticated || !token || !ispId || !pageVisible) return undefined;
    const id = setInterval(() => {
      const ctrl = new AbortController();
      loadStats(ctrl.signal);
      loadPayments(ctrl.signal);
      loadCustomers(ctrl.signal);
    }, REFRESH_SLOW_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, token, ispId, pageVisible]);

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
        const { data } = await api.get(`/customers/by-id/${id}`);
        if (!mountedRef.current) return;
        setInlineCustomer(data);
        setCustomerModal({ open: false, customer: null });
        setTimeout(scrollToCustomers, 0);
      } catch (e) {
        setToast({ type: "error", message: e?.message || "Failed to open customer" });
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
          const { data } = await api.get(`/customers/by-id/${access.customerId}`);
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

      await loadCustomers();
    },
    [loadCustomers]
  );

  const customerByAccount = useMemo(() => buildCustomerByAccountIndex(customers), [customers]);
  const customerByStaticIp = useMemo(() => buildCustomerByStaticIpIndex(customers), [customers]);

  const enrichedOnline = useMemo(
    () =>
      enrichOnlineSessions({
        pppoeSessions: sessionScope === sessionScopeKey ? pppoeSessions : [],
        hotspotSessions: sessionScope === sessionScopeKey ? hotspotSessions : [],
        staticSessions: sessionScope === sessionScopeKey ? staticSessions : [],
        showHotspot,
        showStatic,
        customerByAccount,
        customerByStaticIp,
      }),
    [
      pppoeSessions,
      hotspotSessions,
      staticSessions,
      sessionScope,
      sessionScopeKey,
      showHotspot,
      showStatic,
      customerByAccount,
      customerByStaticIp,
    ]
  );

  const paymentMetaByCustomerId = useMemo(
    () => buildPaymentMetaByCustomerId(payments),
    [payments]
  );

  const dueSoon = useMemo(
    () => computeDueSoon(customers, paymentMetaByCustomerId),
    [customers, paymentMetaByCustomerId]
  );

  const expired = useMemo(
    () => computeExpired(customers, paymentMetaByCustomerId),
    [customers, paymentMetaByCustomerId]
  );

  const computed = useMemo(
    () => computeDashboardCounters({ enrichedOnline, dueSoon, expired, customers }),
    [enrichedOnline, dueSoon, expired, customers]
  );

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

        <ExpiryTablesSection dueSoon={dueSoon} expired={expired} />

        <CollectionsTrendCard payments={payments} />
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
