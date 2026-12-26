import axios from "axios";
import { validateApiResponse } from './apiResponse';

import { getActiveAccessToken, getActiveIspId } from './authSession';

/** ================================
 *  Config
 *  ================================ */
function normalizeApiBase(value) {
  const base = String(value || "").trim().replace(/\/+$/, "");
  if (!base) return base;
  if (/\/api$/i.test(base)) return base;

  try {
    const url = new URL(base);
    if (!url.pathname || url.pathname === "/") {
      url.pathname = "/api";
      return url.toString().replace(/\/+$/, "");
    }
  } catch {
    // Keep relative or otherwise custom bases untouched.
  }

  return base;
}

export const API_BASE = normalizeApiBase(
  process.env.REACT_APP_API_URL ||
    '/api'
);

export const PLATFORM_API_BASE = API_BASE.replace(/\/api\/?$/, "/platform-api");
export const PORTAL_API_BASE = API_BASE.replace(/\/api\/?$/, "/portal-api");

// Authentication uses explicit bearer headers; ambient cookies are never credentials.
const USE_COOKIES = false;

const getAccess = () => getActiveAccessToken();
const getIspId = () => getActiveIspId();

/** ================================
 *  Axios instances
 *  ================================ */
function createClient(baseURL) {
  return axios.create({
    baseURL,
    allowAbsoluteUrls: false,
    timeout: 60000,
    withCredentials: USE_COOKIES,
    headers: {
      "X-Requested-With": "XMLHttpRequest",
    },
  });
}

export const api = createClient(API_BASE);
export const platformApi = createClient(PLATFORM_API_BASE);
export const portalApi = createClient(PORTAL_API_BASE);

/** ================================
 *  Pluggable accessors (wired once by AuthContext)
 *  ================================ */
let accessors = {
  getAccessToken: () => getAccess(),
  getIspId: () => getIspId(),
  getServerId: () => null,
  tryRefresh: null,
  forceLogout: null,
};

export function setApiAccessors(a = {}) {
  accessors = { ...accessors, ...a };
}

/** ================================
 *  Error shaping - keep UI messages tight
 *  ================================ */
function annotateAxiosError(err) {
  try {
    const cfg = err?.config || {};
    const method = (cfg.method || "GET").toUpperCase();
    const url = (cfg.baseURL || "") + (cfg.url || "");
    const status = err?.response?.status;
    const serverMsg =
      err?.response?.data?.error ||
      err?.response?.data?.message ||
      err?.message ||
      "Request failed";
    err.message = status ? `[${status}] ${serverMsg}` : `${serverMsg}`;
    err.__debug = {
      status,
      url,
      method,
      code: err?.code,
      message: err?.message,
      data: err?.response?.data,
      headers: err?.response?.headers,
    };
  } catch {}
  return err;
}

/** ================================
 *  401/419 handling + refresh
 *  ================================ */
let isRefreshing = false;
let queue = [];
const enqueue = (resume) =>
  new Promise((resolve, reject) => queue.push({ resolve, reject, resume }));
const flushQueue = (error, newToken = null) => {
  queue.forEach(({ resolve, reject, resume }) => {
    if (error) reject(error);
    else resolve(resume(newToken));
  });
  queue = [];
};

function shouldSkipAuthRetry(url) {
  return (
    url.includes("/auth/login") ||
    url.includes("/auth/register") ||
    url.includes("/auth/refresh") ||
    url.includes("/auth/logout")
  );
}

export function assertApiDestination(config, expectedBase) {
  const url = config.url;
  // Refuse scheme/host overrides before attaching a bearer token. Do not rely
  // solely on Axios baseURL behavior or the caller's allowAbsoluteUrls setting.
  if (config.baseURL !== expectedBase || typeof url !== 'string' ||
      !url.startsWith('/') || url.startsWith('//') || /[\\\x00-\x20\x7f]/.test(url)) {
    throw new Error('Invalid API request destination');
  }
  const pathname = url.split(/[?#]/, 1)[0];
  for (const segment of pathname.split('/')) {
    let decoded;
    try { decoded = decodeURIComponent(segment); } catch { throw new Error('Invalid API request destination'); }
    if (decoded === '.' || decoded === '..' || /[\\\x00-\x1f\x7f]/.test(decoded)) throw new Error('Invalid API request destination');
  }
}
function attachInterceptors(client, { includeTenantHeader }) {
  const expectedBase = client.defaults.baseURL;
  client.interceptors.request.use((config) => {
    assertApiDestination(config, expectedBase);
    config.allowAbsoluteUrls = false;
    const token = accessors.getAccessToken?.();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (includeTenantHeader) {
      const isp = accessors.getIspId?.();
      if (isp) {
        config.headers = config.headers || {};
        config.headers["x-isp-id"] = isp;
      }
    }
    const server = accessors.getServerId?.();
    if (server && !config.headers?.['x-isp-server']) {
      config.headers = config.headers || {};
      config.headers["x-isp-server"] = server;
    }
    return config;
  });

  client.interceptors.response.use(
    validateApiResponse,
    async (error) => {
      const original = error?.config || {};
      const status = error?.response?.status;
      const isAuthExpired = status === 401 || status === 419 || status === 440;

      if (!isAuthExpired || original._retry) {
        throw annotateAxiosError(error);
      }

      const url = String(original.url || "");
      if (shouldSkipAuthRetry(url)) {
        throw annotateAxiosError(error);
      }

      if (isRefreshing) {
        return enqueue((token) => {
          const headers = { ...(original.headers || {}) };
          if (token) headers.Authorization = `Bearer ${token}`;
          const retried = { ...original, headers, _retry: true };
          return client(retried);
        });
      }

      original._retry = true;
      isRefreshing = true;

      try {
        if (!accessors.tryRefresh) throw annotateAxiosError(error);
        const newToken = await accessors.tryRefresh();
        flushQueue(null, newToken);

        const headers = { ...(original.headers || {}) };
        if (newToken) headers.Authorization = `Bearer ${newToken}`;
        const retried = { ...original, headers };
        return client(retried);
      } catch (e) {
        flushQueue(e, null);
        accessors.forceLogout && accessors.forceLogout();
        throw annotateAxiosError(e);
      } finally {
        isRefreshing = false;
      }
    }
  );
}

attachInterceptors(api, { includeTenantHeader: true });
attachInterceptors(platformApi, { includeTenantHeader: false });
attachInterceptors(portalApi, { includeTenantHeader: false });
