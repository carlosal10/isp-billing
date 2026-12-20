// src/hooks/useStats.js
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/apiClient";

export default function useStats({
  endpoint = "/stats",
  intervalMs = 60000,
  enabled = true, // turn fetching on/off from the caller
} = {}) {
  const [stats, setStats] = useState({ totalCustomers: 0, activePlans: 0, pendingInvoices: 0 });
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);

  const fetchOnce = useCallback(async () => {
    setLoading(true);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const { data } = await api.get(endpoint, { signal: ctrl.signal });
      setStats(data || {});
      setError(null);
    } catch (e) {
      if (e.name !== "AbortError" && e.code !== "ERR_CANCELED") setError(e);
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    if (!enabled) return; // no-op when disabled
    let timerId;
    fetchOnce();
    if (intervalMs > 0) timerId = setInterval(fetchOnce, intervalMs);
    return () => {
      if (timerId) clearInterval(timerId);
      abortRef.current?.abort();
    };
  }, [enabled, intervalMs, fetchOnce]);

  return { stats, loading, error, refresh: fetchOnce };
}
