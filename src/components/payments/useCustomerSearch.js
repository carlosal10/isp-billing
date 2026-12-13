import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/apiClient";

export function useCustomerSearch({ delayMs = 400 } = {}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const containerRef = useRef(null);

  useEffect(() => {
    const query = searchTerm.trim();
    if (!query) {
      setResults([]);
      setError("");
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/customers/search", { params: { query } });
        if (!cancelled) setResults(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Customer search failed:", err);
        if (!cancelled) {
          setError("Search failed");
          setResults([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchTerm, delayMs]);

  useEffect(() => {
    function onDocClick(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setResults([]);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const clearResults = () => {
    setResults([]);
    setError("");
  };

  const reset = () => {
    setSearchTerm("");
    setResults([]);
    setError("");
  };

  return {
    searchTerm,
    setSearchTerm,
    results,
    setResults,
    loading,
    error,
    containerRef,
    clearResults,
    reset,
  };
}
