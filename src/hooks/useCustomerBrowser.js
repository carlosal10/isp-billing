import { useEffect, useState } from "react";
import { api } from "../lib/apiClient";

export const CUSTOMER_PAGE_SIZE = 25;
export const CUSTOMER_SEARCH_MAX_LENGTH = 100;

// A cursor is meaningful only for the search that issued it. Page history contains
// cursor strings (not customer records), so browsing never accumulates the directory.
export function useCustomerBrowser(enabled, query, scope = "") {
  const [navigation, setNavigation] = useState({ query, scope, cursors: [null] });
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState({});
  const cursors = navigation.query === query && navigation.scope === scope ? navigation.cursors : [null];
  const cursor = cursors[cursors.length - 1];
  const key = JSON.stringify([scope, query, cursor, refresh]);
  const current = enabled && result.key === key ? result : {};
  const loading = enabled && !current.key;

  useEffect(() => {
    if (!enabled) {
      setResult({});
      setNavigation({ query, scope, cursors: [null] });
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const delay = setTimeout(async () => {
      try {
        const params = { limit: CUSTOMER_PAGE_SIZE, query };
        if (cursor) params.cursor = cursor;
        const { data } = await api.get("/customers/browser", { params, signal: controller.signal });
        if (!Array.isArray(data?.items) || data.items.length > CUSTOMER_PAGE_SIZE ||
            (data.nextCursor !== null && (typeof data.nextCursor !== "string" || !/^[a-f0-9]{24}$/i.test(data.nextCursor)))) {
          throw new Error("Invalid customer page response.");
        }
        if (!cancelled) setResult({ key, items: data.items, nextCursor: data.nextCursor });
      } catch (error) {
        if (!cancelled) setResult({ key, error: error?.response?.data?.message || error.message || "Failed to load customers." });
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(delay); controller.abort(); };
  }, [enabled, query, scope, cursor, key]);

  return {
    items: current.items || [],
    loading,
    error: current.error || "",
    page: cursors.length,
    hasNext: !!current.nextCursor,
    previous: () => setNavigation({ query, scope, cursors: cursors.slice(0, -1).length ? cursors.slice(0, -1) : [null] }),
    next: () => {
      if (current.nextCursor && !cursors.includes(current.nextCursor)) {
        setNavigation({ query, scope, cursors: [...cursors, current.nextCursor] });
      }
    },
    reset: () => setNavigation({ query, scope, cursors: [null] }),
    reload: () => setRefresh(n => n + 1),
  };
}
