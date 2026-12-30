import React, { useEffect, useState } from "react";
import { api } from "../../lib/apiClient";

export function DashboardHeader({
  user,
  mikrotik,
  onBrowseCustomers,
  onSelectCustomer,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchOpen,setSearchOpen]=useState(false);
  const [searchFailed,setSearchFailed]=useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    const q = searchQuery.trim();
    setActiveIndex(-1);
    setSearchResults([]);
    setSearchFailed(false);
    if (q.length < 2) {
      setSearchResults([]);
      return undefined;
    }

    const ctrl = new AbortController();
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get("/customers/search", {
          params: { query: q },
          signal: ctrl.signal,
        });
        if (!cancelled) setSearchResults(Array.isArray(data) ? data : []);
      } catch (e) {
        if (!cancelled && e.name !== "CanceledError" && e.name !== "AbortError") {
          setSearchResults([]);
          setSearchFailed(true);
        }
      }
    }, 280);

    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const handleSelect = (item) => {
    setSearchOpen(false);
    onSelectCustomer(item);
  };

  const onSearchKey = (e) => {
    if (!searchResults.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, searchResults.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      handleSelect(searchResults[activeIndex]);
    } else if (e.key === "Escape") {
      setSearchOpen(false);
    }
  };

  return (
    <header className="page-header dashboard-header">
      <div className="dashboard-heading">
        <span className="dashboard-eyebrow">Network command center</span>
        <h1>Operations overview</h1>
        <p>
          {user?.displayName ? `Welcome back, ${user.displayName}. ` : ""}
          Track subscribers, collections, and network access from one live view.
        </p>
      </div>

      <div
        className={`mikrotik-status ${mikrotik.connected ? "online" : "offline"}`}
        title={mikrotik.routerIp || ""}
      >
        <span className="dot" />
        <span className="mikrotik-status-copy">
          <strong>{mikrotik.connected ? "Network connected" : "Network attention needed"}</strong>
          <small>
            {mikrotik.connected
              ? [mikrotik.identity, mikrotik.uptime ? `Uptime ${mikrotik.uptime}` : null]
                  .filter(Boolean)
                  .join(" · ") || "MikroTik responding"
              : "Check router reachability and credentials"}
          </small>
        </span>
      </div>

      <div className="header-search dashboard-search">
        <input
          className="search-input"
          aria-label="Search customers"
          placeholder="Search by customer, account, phone, email, or address"
          value={searchQuery}
          maxLength={100}
          onChange={(e) => {
            setSearchResults([]);
            setSearchQuery(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          onKeyDown={onSearchKey}
        />
        {searchFailed&&<span role="status">Customer search unavailable.</span>}
        <button className="btn" onClick={onBrowseCustomers}>
          Browse customers
        </button>
        {searchOpen && searchQuery.trim() && (
          <div className="search-results">
            {searchResults.map((r, i) => (
              <div
                key={r._id || i}
                className={`search-item ${activeIndex === i ? "active" : ""}`}
                onClick={() => handleSelect(r)}
                onMouseEnter={() => setActiveIndex(i)}
              >
                <div className="search-primary">
                  {r.name || "-"} <span className="muted">({r.accountNumber || "-"})</span>
                </div>
                <div className="search-secondary">
                  {r.phone || ""}
                  {r.email ? ` • ${r.email}` : ""}
                </div>
              </div>
            ))}
            {searchResults.length === 0 && <div className="search-empty">No matches</div>}
          </div>
        )}
      </div>
    </header>
  );
}
