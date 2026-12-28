import React, { Suspense, lazy, useEffect, useState } from "react";
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { GiHamburgerMenu } from "react-icons/gi";
import "./App.css";
import "./theme.css";

import Sidebar from "./components/Sidebar";
import { useAuth } from "./context/AuthContext";

const ClientsModal = lazy(() => import("./components/CustomersModal"));
const ConnectMikrotikModal = lazy(() => import("./components/ConnectMikrotik"));
const HotspotSetupModal = lazy(() => import("./components/HotspotModal"));
const MessagingModal = lazy(() => import("./components/MessagingModal"));
const MikrotikTerminalModal = lazy(() => import("./components/MikrotikTerminalModal"));
const PaymentsModal = lazy(() => import("./components/PaymentsModal"));
const PaymentIntegrationModal = lazy(() => import("./components/PaymentSetting"));
const PppoeSetupModal = lazy(() => import("./components/PppoeModal"));
const SmsSettingsModal = lazy(() => import("./components/SmsSettingsModal"));
const StaticIpSetupModal = lazy(() => import("./components/StaticIpSetupModal"));
const SubscriptionPlansModal = lazy(() => import("./components/PlanModal"));
const UsageModal = lazy(() => import("./components/UsageModal"));

const AccountSettings = lazy(() => import("./pages/AccountSettings"));
const AuditLogs = lazy(() => import("./pages/AuditLogs"));
const ApiKeys = lazy(() => import("./pages/ApiKeys"));
const Communications = lazy(() => import("./pages/Communications"));
const CustomerPortal = lazy(() => import("./pages/CustomerPortal"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const InviteAccept = lazy(() => import("./pages/InviteAccept"));
const Jobs = lazy(() => import("./pages/Jobs"));
const Landing = lazy(() => import("./pages/Landing"));
const Login = lazy(() => import("./pages/Login"));
const FinanceRecovery = lazy(() => import("./pages/FinanceRecovery"));
// The enrollment link should transition immediately, without retaining the login form while a lazy chunk loads.
import PortalSetup from "./pages/PortalSetup";
const NocOperations = lazy(() => import("./pages/NocOperations"));
const OperationsHealth = lazy(() => import("./pages/OperationsHealth"));
const PayLink = lazy(() => import("./pages/PayLink"));
const HotspotPortal = lazy(() => import("./pages/HotspotPortal"));
const PlatformGatewayEvents = lazy(() => import("./pages/PlatformGatewayEvents"));
const PlatformManagedRouters = lazy(() => import("./pages/PlatformManagedRouters"));
const PlatformControlCenter = lazy(() => import("./pages/PlatformControlCenter"));
const PlatformStaff = lazy(() => import("./pages/PlatformStaff"));
const Register = lazy(() => import("./pages/Register"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Routers = lazy(() => import("./pages/Routers"));
const ServiceOperations = lazy(() => import("./pages/ServiceOperations"));
const SupportOperations = lazy(() => import("./pages/SupportOperations"));
const TeamAccess = lazy(() => import("./pages/TeamAccess"));

function RouteFallback() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      Loading workspace…
    </div>
  );
}

export default function App() {
  return <Router><AppRoutes /></Router>;
}

function AppRoutes() {
  const { pathname } = useLocation();
  const { isAuthed, authMode, role, status, user } = useAuth();
  const isPlatformAdmin = role === "platform-admin" || authMode === "platform";
  const isPlatformOwner = isPlatformAdmin && user?.isSuper === true;
  const platformHome = isPlatformOwner ? "/platform/overview" : "/platform/gateway-events";
  const isCustomerPortal = role === "customer" || authMode === "customer";

  const [isDesktop, setIsDesktop] = useState(
    typeof window !== "undefined" && window.matchMedia("(min-width:1024px)").matches
  );
  const [sidebarOpen, setSidebarOpen] = useState(isDesktop);
  useEffect(() => {
    const mq = window.matchMedia("(min-width:1024px)");
    const handler = (event) => {
      setIsDesktop(event.matches);
      setSidebarOpen(event.matches);
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const toggleSidebar = () => setSidebarOpen((open) => !open);
  const isPayRoute =
    /^\/pay(?:\/|$)/.test(pathname);
  if (isPayRoute) {
    return (
      <>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/pay" element={<PayLink />} />
            <Route path="*" element={<Navigate to="/pay" replace />} />
          </Routes>
        </Suspense>
      </>
    );
  }

  const isPublicHotspotRoute =
    /^\/hotspot(?:\/|$)/.test(pathname);
  if (isPublicHotspotRoute) {
    return (
      <>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/hotspot/:tenantSlug" element={<HotspotPortal />} />
            <Route path="/hotspot" element={<HotspotPortal />} />
            <Route path="*" element={<HotspotPortal />} />
          </Routes>
        </Suspense>
      </>
    );
  }

  if(status==="unknown")return <RouteFallback/>;

  if (!isAuthed) {
    return (
      <>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/pay" element={<PayLink />} />
            <Route path="/hotspot/:tenantSlug" element={<HotspotPortal />} />
            <Route path="/hotspot" element={<HotspotPortal />} />
            <Route path="/invite/accept" element={<InviteAccept />} />
            <Route path="/portal" element={<Navigate to="/login?mode=customer" replace />} />
            <Route path="/login" element={<Login />} />
            <Route path="/portal/setup" element={<PortalSetup />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/landing" element={<Landing />} />
            <Route path="/" element={<Landing />} />
            <Route path="*" element={<Landing />} />
          </Routes>
        </Suspense>
      </>
    );
  }

  return (
    <>
      <div className={`app-container ${sidebarOpen ? "sidebar-open" : ""}`}>
        {!isCustomerPortal ? (
          <button
            type="button"
            className="hamburger"
            onClick={toggleSidebar}
            aria-label="Toggle sidebar"
          >
            <GiHamburgerMenu />
          </button>
        ) : null}

        {!isCustomerPortal && !isDesktop && sidebarOpen ? (
          <div className="sidebar-backdrop" onClick={toggleSidebar} />
        ) : null}

        {!isCustomerPortal ? (
          <Sidebar
            open={sidebarOpen}
            toggleSidebar={toggleSidebar}
          />
        ) : null}

        <div className="content-area">
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/pay" element={<PayLink />} />
              <Route path="/invite/accept" element={<InviteAccept />} />

              {isPlatformAdmin ? (
                <>
                  <Route
                    path="/"
                    element={<Navigate to={platformHome} replace />}
                  />
                  <Route
                    path="/platform/gateway-events"
                    element={<PlatformGatewayEvents />}
                  />
                  <Route path="/platform/overview" element={isPlatformOwner ? <PlatformControlCenter /> : <Navigate to={platformHome} replace />} />
                  <Route path="/platform/tenants" element={isPlatformOwner ? <PlatformControlCenter tenantsOnly /> : <Navigate to={platformHome} replace />} />
                  <Route path="/platform/managed-routers" element={isPlatformOwner ? <PlatformManagedRouters /> : <Navigate to={platformHome} replace />} />
                  <Route path="/platform/staff" element={isPlatformOwner ? <PlatformStaff /> : <Navigate to={platformHome} replace />} />
                  <Route path="/platform/jobs" element={isPlatformOwner ? <Jobs /> : <Navigate to={platformHome} replace />} />
                  <Route
                    path="*"
                    element={<Navigate to={platformHome} replace />}
                  />
                </>
              ) : isCustomerPortal ? (
                <>
                  <Route path="/" element={<Navigate to="/portal" replace />} />
                  <Route path="/portal" element={<CustomerPortal />} />
                  <Route path="*" element={<Navigate to="/portal" replace />} />
                </>
              ) : (
                <>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/settings" element={<AccountSettings />} />
                  <Route path="/routers" element={<Routers />} />
                  <Route path="/jobs" element={<Navigate to="/operations-health" replace />} />
                  <Route path="/audit-logs" element={<AuditLogs />} />
                  <Route path="/settings/integrations" element={<ApiKeys />} />
                  <Route path="/api-keys" element={<Navigate to="/settings/integrations" replace />} />
                  <Route path="/communications" element={<Communications />} />
                  <Route path="/operations-health" element={<OperationsHealth />} />
                  <Route path="/settings/staff" element={<TeamAccess />} />
                  <Route path="/team-access" element={<Navigate to="/settings/staff" replace />} />
                  <Route path="/noc" element={<NocOperations />} />
                  <Route path="/service-ops" element={<ServiceOperations />} />
                  <Route path="/support-ops" element={<SupportOperations />} />
                  <Route path="/customers" element={<ClientsModal standalone />} />
                  <Route path="/plans" element={<SubscriptionPlansModal standalone />} />
                  <Route path="/pppoe" element={<PppoeSetupModal standalone />} />
                  <Route path="/network/hotspot" element={<HotspotSetupModal standalone />} />
                  <Route path="/payments" element={<PaymentsModal standalone />} />
                  <Route path="/finance-recovery" element={<FinanceRecovery />} />
                  <Route path="/payment-settings" element={<PaymentIntegrationModal standalone />} />
                  <Route path="/mikrotik/connect" element={<ConnectMikrotikModal standalone />} />
                  <Route path="/mikrotik/terminal" element={<MikrotikTerminalModal standalone />} />
                  <Route path="/sms-paylinks" element={<SmsSettingsModal standalone />} />
                  <Route path="/messaging" element={<MessagingModal standalone />} />
                  <Route path="/static-ip" element={<StaticIpSetupModal standalone />} />
                  <Route path="/usage-logs" element={<UsageModal standalone />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </>
              )}
            </Routes>
          </Suspense>
        </div>
      </div>
    </>
  );
}
