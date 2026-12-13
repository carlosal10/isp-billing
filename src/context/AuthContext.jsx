import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { jwtDecode } from "jwt-decode";
import { api, platformApi, portalApi, setApiAccessors } from "../lib/apiClient";
import {
  getActiveAuth,
  persistTenantSession,
  removeCustomerSession,
  removePlatformSession,
  removeTenantSession,
  saveCustomerSession,
  savePlatformSession,
  setActiveMode,
} from "../lib/authSession";

/** ---------- token utils ---------- **/
const decodeToken = (token) => {
  try {
    return jwtDecode(token);
  } catch {
    return null;
  }
};
const msUntil = (exp) => Math.max(exp * 1000 - Date.now(), 0);

const userFromToken = (token) => {
  const decoded = decodeToken(token);
  if (!decoded) return null;
  const isPlatformAdmin = decoded.aud === "platform-admin";
  const isCustomer = decoded.aud === "customer-portal";
  return {
    id: decoded.sub || decoded.userId || decoded.uid || null,
    email: decoded.email || decoded.upn || null,
    username: decoded.username || null,
    displayName:
      decoded.customerName ||
      decoded.name ||
      decoded.username ||
      decoded.preferred_username ||
      decoded.email ||
      null,
    role: decoded.role || (isPlatformAdmin ? "platform-admin" : isCustomer ? "customer" : null),
    isPlatformAdmin,
    phone: decoded.phone || null,
    accountNumber: decoded.accountNumber || null,
    tenantName: decoded.tenantName || null,
    isSuper: Boolean(decoded.isSuper),
  };
};

const normalizePlatformUser = (user, token, fallback = null) => {
  const decodedUser = userFromToken(token) || {};
  const source = user || {};
  return {
    id: source.id || source.sub || fallback?.id || decodedUser.id || null,
    email: source.email || fallback?.email || decodedUser.email || null,
    username: source.username || source.name || fallback?.username || decodedUser.username || null,
    displayName:
      source.displayName ||
      source.username ||
      source.name ||
      fallback?.displayName ||
      fallback?.username ||
      decodedUser.displayName ||
      source.email ||
      decodedUser.email ||
      null,
    role: "platform-admin",
    isPlatformAdmin: true,
    isSuper:
      source.isSuper ??
      fallback?.isSuper ??
      decodedUser.isSuper ??
      false,
  };
};

const normalizeCustomerPortalUser = (user, token, fallback = null) => {
  const decodedUser = userFromToken(token) || {};
  const source = user || {};
  return {
    id: source.id || source.sub || fallback?.id || decodedUser.id || null,
    email: source.email || fallback?.email || decodedUser.email || null,
    phone: source.phone || fallback?.phone || decodedUser.phone || null,
    accountNumber:
      source.accountNumber || fallback?.accountNumber || decodedUser.accountNumber || null,
    tenantName: source.tenantName || fallback?.tenantName || decodedUser.tenantName || null,
    displayName:
      source.displayName ||
      source.name ||
      fallback?.displayName ||
      decodedUser.displayName ||
      source.accountNumber ||
      decodedUser.accountNumber ||
      "Customer",
    role: "customer",
    isPlatformAdmin: false,
    isSuper: false,
  };
};

/** ---------- context ---------- **/
const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [status, setStatus] = useState("unknown");
  const [user, setUser] = useState(null);
  const [ispId, setIspId] = useState(null);
  const [accessToken, setAccessToken] = useState(null);
  const [refreshToken, setRefreshToken] = useState(null);
  const [authMode, setAuthMode] = useState(null);

  const refreshTimerRef = useRef(null);
  const inFlightRefreshRef = useRef(null);
  const didInitRef = useRef(false);

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const scheduleRefresh = useCallback((decoded) => {
    clearRefreshTimer();
    if (!decoded?.exp) return;
    const delay = Math.max(msUntil(decoded.exp) - 30_000, 1_000);
    refreshTimerRef.current = setTimeout(() => {
      refresh().catch(() => logout());
    }, delay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setAuthState = useCallback(
    ({ mode, access, refresh: nextRefresh, isp, usr }) => {
      const decoded = access ? decodeToken(access) : null;
      const activeBefore = getActiveAuth();
      const resolvedMode =
        mode ||
        activeBefore?.mode ||
        (decoded?.aud === "platform-admin" ? "platform" : "tenant");
      const tenantKey =
        resolvedMode === "tenant"
          ? isp ?? decoded?.ispId ?? activeBefore?.ispId ?? null
          : null;
      const nextUser =
        usr !== undefined
          ? usr
          : access
            ? activeBefore?.user ?? userFromToken(access) ?? null
            : null;

      setAuthMode(access ? resolvedMode : null);
      setActiveMode(access ? resolvedMode : null);
      setAccessToken(access || null);
      setRefreshToken(resolvedMode === "tenant" ? nextRefresh || null : null);
      setIspId(resolvedMode === "tenant" ? tenantKey || null : null);
      setUser(nextUser);

      if (resolvedMode === "tenant") {
        if (access && nextRefresh && tenantKey) {
          persistTenantSession(tenantKey, {
            accessToken: access,
            refreshToken: nextRefresh,
            ispId: tenantKey,
            user: nextUser,
          });
        } else if (tenantKey) {
          removeTenantSession(tenantKey);
        }
      } else if (resolvedMode === "platform") {
        if (access) {
          savePlatformSession({
            accessToken: access,
            user: nextUser,
          });
          setActiveMode("platform");
        } else {
          removePlatformSession();
        }
      } else if (resolvedMode === "customer") {
        if (access) {
          saveCustomerSession({
            accessToken: access,
            user: nextUser,
          });
          setActiveMode("customer");
        } else {
          removeCustomerSession();
        }
      }

      if (resolvedMode === "tenant" && access && decoded && nextRefresh) {
        scheduleRefresh(decoded);
      } else {
        clearRefreshTimer();
      }
    },
    [clearRefreshTimer, scheduleRefresh]
  );

  const refresh = useCallback(async () => {
    if (inFlightRefreshRef.current) return inFlightRefreshRef.current;

    const run = (async () => {
      const saved = getActiveAuth();
      if (saved?.mode !== "tenant") {
        throw new Error("Session expired");
      }
      const tokenToRefresh = refreshToken || saved?.refreshToken;
      if (!tokenToRefresh) throw new Error("No refresh token");

      const { data } = await api.post("/auth/refresh", { refreshToken: tokenToRefresh });
      if (!data?.ok || !data?.accessToken) {
        throw new Error(data?.error || "Refresh failed");
      }

      const decoded = decodeToken(data.accessToken);
      const nextUser =
        data.user ?? saved?.user ?? userFromToken(data.accessToken) ?? user ?? null;
      const nextIsp = data.ispId ?? ispId ?? saved?.ispId ?? decoded?.ispId ?? null;
      const rotatedRefresh = data.refreshToken ?? tokenToRefresh;

      setAuthState({
        mode: "tenant",
        access: data.accessToken,
        refresh: rotatedRefresh,
        isp: nextIsp,
        usr: nextUser,
      });
      setStatus("auth");
      return data.accessToken;
    })();

    inFlightRefreshRef.current = run;
    try {
      return await run;
    } finally {
      inFlightRefreshRef.current = null;
    }
  }, [ispId, refreshToken, setAuthState, user]);

  const logout = useCallback(async () => {
    const active = getActiveAuth();
    try {
      if (active?.mode === "tenant") {
        const tokenToRefresh = refreshToken || active?.refreshToken;
        if (tokenToRefresh) {
          await api.post("/auth/logout", { refreshToken: tokenToRefresh });
        }
      } else if (active?.mode === "customer") {
        await portalApi.post("/auth/logout").catch(() => null);
      }
    } catch {
      /* ignore network errors on logout */
    }

    clearRefreshTimer();
    setAuthState({
      mode: active?.mode || authMode || null,
      access: null,
      refresh: null,
      isp: active?.ispId ?? null,
      usr: null,
    });
    setStatus("guest");
  }, [authMode, clearRefreshTimer, refreshToken, setAuthState]);

  const login = useCallback(
    async ({ email, password, ispId: ispOverride }) => {
      const { data } = await api.post("/auth/login", {
        email,
        password,
        ispId: ispOverride,
      });
      if (!data?.ok || !data?.accessToken || !data?.refreshToken) {
        throw new Error(data?.error || "Login failed");
      }

      const decoded = decodeToken(data.accessToken);
      const nextIsp = data.ispId ?? decoded?.ispId ?? ispOverride ?? null;
      const nextUser = data.user ?? userFromToken(data.accessToken) ?? null;

      setAuthState({
        mode: "tenant",
        access: data.accessToken,
        refresh: data.refreshToken,
        isp: nextIsp,
        usr: nextUser,
      });
      setStatus("auth");
    },
    [setAuthState]
  );

  const loginPlatform = useCallback(
    async ({ email, password }) => {
      const { data } = await platformApi.post("/auth/login", { email, password });
      if (!data?.ok || !data?.token) {
        throw new Error(data?.error || "Platform admin login failed");
      }

      const nextUser = normalizePlatformUser(data.user, data.token);
      setAuthState({
        mode: "platform",
        access: data.token,
        refresh: null,
        isp: null,
        usr: nextUser,
      });
      setStatus("auth");
    },
    [setAuthState]
  );

  const loginCustomer = useCallback(
    async ({ tenantName, accountNumber, credential, pin }) => {
      const { data } = await portalApi.post("/auth/login", {
        tenantName,
        accountNumber,
        credential,
        pin,
      });
      if (!data?.ok || !data?.token) {
        throw new Error(data?.error || "Customer portal login failed");
      }

      const nextUser = normalizeCustomerPortalUser(data.user, data.token);
      setAuthState({
        mode: "customer",
        access: data.token,
        refresh: null,
        isp: null,
        usr: nextUser,
      });
      setStatus("auth");
    },
    [setAuthState]
  );

  const register = useCallback(
    async ({ tenantName, displayName, email, password }) => {
      const { data } = await api.post("/auth/register", {
        tenantName,
        displayName,
        email,
        password,
      });
      if (!data?.ok || !data?.accessToken || !data?.refreshToken) {
        throw new Error(data?.error || "Registration failed");
      }

      const decoded = decodeToken(data.accessToken);
      const nextIsp = data.ispId ?? decoded?.ispId ?? null;
      const nextUser = data.user ?? userFromToken(data.accessToken) ?? null;

      setAuthState({
        mode: "tenant",
        access: data.accessToken,
        refresh: data.refreshToken,
        isp: nextIsp,
        usr: nextUser,
      });
      setStatus("auth");
    },
    [setAuthState]
  );

  const acceptInvite = useCallback(
    async ({ code, displayName, password }) => {
      const { data } = await api.post("/invites/accept", {
        code,
        displayName,
        password,
      });
      if (!data?.ok || !data?.accessToken || !data?.refreshToken) {
        throw new Error(data?.error || "Invite acceptance failed");
      }

      const decoded = decodeToken(data.accessToken);
      const nextIsp = data.ispId ?? decoded?.ispId ?? null;
      const nextUser = data.user ?? userFromToken(data.accessToken) ?? null;

      setAuthState({
        mode: "tenant",
        access: data.accessToken,
        refresh: data.refreshToken,
        isp: nextIsp,
        usr: nextUser,
      });
      setStatus("auth");
    },
    [setAuthState]
  );

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;

    setApiAccessors({
      getAccessToken: () => getActiveAuth()?.accessToken || null,
      getIspId: () => {
        const active = getActiveAuth();
        return active?.mode === "tenant" ? active?.ispId || null : null;
      },
      tryRefresh: () => {
        const active = getActiveAuth();
        if (active?.mode !== "tenant") {
          return Promise.reject(new Error("Session expired"));
        }
        return refresh();
      },
      forceLogout: () => logout(),
    });

    const saved = getActiveAuth();

    (async () => {
      if (!saved?.accessToken) {
        setStatus("guest");
        return;
      }

      if (saved.mode === "platform") {
        setAuthMode("platform");
        setAccessToken(saved.accessToken);
        setRefreshToken(null);
        setIspId(null);
        setUser(saved.user ?? normalizePlatformUser(null, saved.accessToken));

        try {
          const { data } = await platformApi.get("/auth/verify");
          if (!data?.ok) throw new Error("Platform session verification failed");
          setAuthState({
            mode: "platform",
            access: saved.accessToken,
            refresh: null,
            isp: null,
            usr: normalizePlatformUser(data.user, saved.accessToken, saved.user ?? null),
          });
          setStatus("auth");
        } catch {
          await logout();
        }
        return;
      }

      if (saved.mode === "customer") {
        setAuthMode("customer");
        setAccessToken(saved.accessToken);
        setRefreshToken(null);
        setIspId(null);
        setUser(saved.user ?? normalizeCustomerPortalUser(null, saved.accessToken));

        try {
          const { data } = await portalApi.get("/auth/verify");
          if (!data?.ok) throw new Error("Customer portal session verification failed");
          setAuthState({
            mode: "customer",
            access: saved.accessToken,
            refresh: null,
            isp: null,
            usr: normalizeCustomerPortalUser(data.user, saved.accessToken, saved.user ?? null),
          });
          setStatus("auth");
        } catch {
          await logout();
        }
        return;
      }

      const decoded = decodeToken(saved.accessToken);
      const hasRefresh = Boolean(saved.refreshToken);
      if (!hasRefresh) {
        if (saved.ispId) removeTenantSession(saved.ispId);
        setStatus("guest");
        return;
      }

      setAuthMode("tenant");
      setIspId(saved.ispId ?? decoded?.ispId ?? null);
      setAccessToken(saved.accessToken);
      setRefreshToken(saved.refreshToken);
      setUser(saved.user ?? userFromToken(saved.accessToken));

      const nearExpiry = !decoded?.exp || msUntil(decoded.exp) < 30_000;

      try {
        if (nearExpiry) {
          await refresh();
        } else {
          try {
            const { data } = await api.get("/auth/me");
            setAuthState({
              mode: "tenant",
              access: saved.accessToken,
              refresh: saved.refreshToken,
              isp: data?.ispId ?? saved.ispId ?? decoded?.ispId ?? null,
              usr: data?.user ?? saved.user ?? userFromToken(saved.accessToken) ?? null,
            });
            scheduleRefresh(decoded);
            setStatus("auth");
          } catch {
            await refresh();
          }
        }
      } catch {
        await logout();
      }
    })();

    return () => clearRefreshTimer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isAuthed = status === "auth";
  const role =
    user?.role ||
    (authMode === "platform" ? "platform-admin" : authMode === "customer" ? "customer" : null);
  const isPlatformAdmin = role === "platform-admin";

  const value = useMemo(
    () => ({
      status,
      isAuthed,
      isAuthenticated: isAuthed,
      user,
      role,
      authMode,
      isPlatformAdmin,
      ispId,
      token: accessToken,
      login,
      loginCustomer,
      loginPlatform,
      acceptInvite,
      register,
      refresh,
      logout,
    }),
    [
      accessToken,
      acceptInvite,
      authMode,
      isAuthed,
      isPlatformAdmin,
      ispId,
      login,
      loginCustomer,
      loginPlatform,
      logout,
      refresh,
      register,
      role,
      status,
      user,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
