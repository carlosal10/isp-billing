const SESSIONS_KEY = "auth.sessions.v1";
const ACTIVE_SESSION_KEY = "auth.active.tenant";
const LAST_TENANT_KEY = "auth.last.tenant";
const PLATFORM_SESSION_KEY = "auth.platform.v1";
const CUSTOMER_SESSION_KEY = "auth.customer.v1";
const ACTIVE_MODE_KEY = "auth.active.mode";

const safeParse = (value) => {
  try {
    return JSON.parse(value || "null");
  } catch {
    return null;
  }
};

export const loadSessions = () => {
  try {
    const parsed = safeParse(localStorage.getItem(SESSIONS_KEY));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export const loadPlatformSession = () => {
  try {
    return safeParse(localStorage.getItem(PLATFORM_SESSION_KEY)) || null;
  } catch {
    return null;
  }
};

export const loadCustomerSession = () => {
  try {
    return safeParse(localStorage.getItem(CUSTOMER_SESSION_KEY)) || null;
  } catch {
    return null;
  }
};

export const saveSessions = (sessions) => {
  try {
    if (!sessions || Object.keys(sessions).length === 0) {
      localStorage.removeItem(SESSIONS_KEY);
    } else {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
    }
  } catch {}
};

export const savePlatformSession = (session) => {
  try {
    if (session?.accessToken) {
      localStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(PLATFORM_SESSION_KEY);
    }
  } catch {}
};

export const saveCustomerSession = (session) => {
  try {
    if (session?.accessToken) {
      localStorage.setItem(CUSTOMER_SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(CUSTOMER_SESSION_KEY);
    }
  } catch {}
};

export const setActiveTenantId = (tenantId) => {
  try {
    if (tenantId) {
      sessionStorage.setItem(ACTIVE_SESSION_KEY, tenantId);
    } else {
      sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    }
  } catch {}

  try {
    if (tenantId) {
      localStorage.setItem(LAST_TENANT_KEY, tenantId);
    }
  } catch {}
};

export const setActiveMode = (mode) => {
  try {
    if (mode) {
      sessionStorage.setItem(ACTIVE_MODE_KEY, mode);
    } else {
      sessionStorage.removeItem(ACTIVE_MODE_KEY);
    }
  } catch {}
};

export const getStoredActiveMode = () => {
  try {
    return sessionStorage.getItem(ACTIVE_MODE_KEY) || null;
  } catch {
    return null;
  }
};

export const resolveActiveTenant = (providedSessions) => {
  const sessions = providedSessions || loadSessions();
  let tenantId = null;
  try {
    tenantId = sessionStorage.getItem(ACTIVE_SESSION_KEY);
  } catch {}
  if (tenantId && sessions[tenantId]) return { tenantId, sessions };

  let last = null;
  try {
    last = localStorage.getItem(LAST_TENANT_KEY);
  } catch {}
  if (last && sessions[last]) {
    setActiveTenantId(last);
    return { tenantId: last, sessions };
  }

  const keys = Object.keys(sessions);
  if (keys.length) {
    setActiveTenantId(keys[0]);
    return { tenantId: keys[0], sessions };
  }

  setActiveTenantId(null);
  try {
    localStorage.removeItem(LAST_TENANT_KEY);
  } catch {}
  return { tenantId: null, sessions };
};

export const getActiveTenantAuth = () => {
  const { tenantId, sessions } = resolveActiveTenant();
  if (!tenantId) return null;
  const session = sessions[tenantId];
  if (!session) return null;
  return {
    ...session,
    mode: "tenant",
    ispId: session.ispId ?? tenantId,
    tenantId,
  };
};

export const getActivePlatformAuth = () => {
  const session = loadPlatformSession();
  if (!session?.accessToken) return null;
  return {
    ...session,
    mode: "platform",
  };
};

export const getActiveCustomerAuth = () => {
  const session = loadCustomerSession();
  if (!session?.accessToken) return null;
  return {
    ...session,
    mode: "customer",
  };
};

export const getActiveAuth = () => {
  const activeMode = getStoredActiveMode();
  const tenantAuth = getActiveTenantAuth();
  const platformAuth = getActivePlatformAuth();
  const customerAuth = getActiveCustomerAuth();

  if (activeMode === "platform" && platformAuth?.accessToken) return platformAuth;
  if (activeMode === "customer" && customerAuth?.accessToken) return customerAuth;
  if (activeMode === "tenant" && tenantAuth?.accessToken) return tenantAuth;
  if (tenantAuth?.accessToken) return tenantAuth;
  if (platformAuth?.accessToken) return platformAuth;
  if (customerAuth?.accessToken) return customerAuth;
  return null;
};

export const persistTenantSession = (tenantId, payload) => {
  if (!tenantId) return;
  const sessions = loadSessions();
  sessions[tenantId] = { ...payload, ispId: payload.ispId ?? tenantId };
  saveSessions(sessions);
  setActiveTenantId(tenantId);
  setActiveMode("tenant");
};

export const removeTenantSession = (tenantId) => {
  if (!tenantId) return;
  const sessions = loadSessions();
  if (sessions[tenantId]) {
    delete sessions[tenantId];
    saveSessions(sessions);
  }

  let active = null;
  try {
    active = sessionStorage.getItem(ACTIVE_SESSION_KEY);
  } catch {}
  if (active === tenantId) {
    const keys = Object.keys(sessions);
    if (keys.length) {
      setActiveTenantId(keys[0]);
    } else {
      setActiveTenantId(null);
      try {
        localStorage.removeItem(LAST_TENANT_KEY);
      } catch {}
    }
  }
};

export const removePlatformSession = () => {
  savePlatformSession(null);
};

export const removeCustomerSession = () => {
  saveCustomerSession(null);
};

export const getActiveAccessToken = () => getActiveAuth()?.accessToken || null;

export const getActiveIspId = () => {
  const session = getActiveAuth();
  return session?.mode === "tenant" ? session?.ispId ?? null : null;
};
