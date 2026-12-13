import React, { useEffect, useMemo, useState } from "react";
import { platformApi } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { OrphanQueuePanel } from "../components/platform-gateway/OrphanQueuePanel";
import { QueueSummaryCards } from "../components/platform-gateway/QueueSummaryCards";
import { ResolutionWorkspace } from "../components/platform-gateway/ResolutionWorkspace";
import {
  DEFAULT_FILTERS,
  EMPTY_SUMMARY,
  getResolutionTargetType,
} from "../components/platform-gateway/platformGatewayUtils";

export default function PlatformGatewayEvents() {
  const { isPlatformAdmin, status, user } = useAuth();
  const currentActorId = user?.email || user?.id || user?.username || "";

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [actionHistory, setActionHistory] = useState([]);

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const [tenantQuery, setTenantQuery] = useState("");
  const [tenantResults, setTenantResults] = useState([]);
  const [tenantLoading, setTenantLoading] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState(null);
  const [actionNote, setActionNote] = useState("");

  const [resolutionQuery, setResolutionQuery] = useState("");
  const [resolutionResults, setResolutionResults] = useState([]);
  const [resolutionLoading, setResolutionLoading] = useState(false);
  const [selectedResolution, setSelectedResolution] = useState(null);

  const resolutionType = useMemo(
    () => getResolutionTargetType(selectedEvent),
    [selectedEvent]
  );
  const claimedByMe =
    Boolean(selectedEvent?.queueOwner) && selectedEvent.queueOwner === currentActorId;
  const blockedByAnotherOperator =
    Boolean(selectedEvent?.queueOwner) && selectedEvent.queueOwner !== currentActorId;

  const fetchSummaryAndEvents = async (nextFilters = filters) => {
    setLoading(true);
    setError("");
    try {
      const params = {
        provider: nextFilters.provider || undefined,
        kind: nextFilters.kind || undefined,
        eventStatus: nextFilters.eventStatus || undefined,
        claimState: nextFilters.claimState || undefined,
        sort: nextFilters.sort || undefined,
        limit: nextFilters.limit || DEFAULT_FILTERS.limit,
      };

      const [summaryRes, eventsRes] = await Promise.all([
        platformApi.get("/gateway-events/orphans/summary", { params }),
        platformApi.get("/gateway-events/orphans", { params }),
      ]);

      const nextEvents = Array.isArray(eventsRes.data) ? eventsRes.data : [];
      setSummary(summaryRes.data || {});
      setEvents(nextEvents);
      setSelectedEventId((current) =>
        current && nextEvents.some((event) => event._id === current)
          ? current
          : nextEvents[0]?._id || null
      );
    } catch (err) {
      setSummary(EMPTY_SUMMARY);
      setEvents([]);
      setSelectedEventId(null);
      setError(err?.message || "Failed to load orphan gateway queue");
    } finally {
      setLoading(false);
    }
  };

  const openEvent = async (eventId) => {
    if (!eventId) {
      setSelectedEvent(null);
      setActionHistory([]);
      return;
    }

    setDetailLoading(true);
    setHistoryLoading(true);
    try {
      const [detailRes, actionsRes] = await Promise.all([
        platformApi.get(`/gateway-events/orphans/${eventId}`),
        platformApi.get(`/gateway-events/orphans/${eventId}/actions`),
      ]);
      setSelectedEvent(detailRes.data || null);
      setActionHistory(Array.isArray(actionsRes.data) ? actionsRes.data : []);
      setError("");
    } catch (err) {
      setSelectedEvent(null);
      setActionHistory([]);
      setError(err?.message || "Failed to load orphan gateway event detail");
    } finally {
      setDetailLoading(false);
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (status !== "auth" || !isPlatformAdmin) return;
    fetchSummaryAndEvents(DEFAULT_FILTERS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, isPlatformAdmin]);

  useEffect(() => {
    if (!selectedEventId) {
      setSelectedEvent(null);
      setActionHistory([]);
      return;
    }
    openEvent(selectedEventId);
  }, [selectedEventId]);

  useEffect(() => {
    if (!selectedEvent) {
      setTenantQuery("");
      setTenantResults([]);
      setSelectedTenant(null);
      setActionNote("");
      setResolutionQuery("");
      setResolutionResults([]);
      setSelectedResolution(null);
      return;
    }

    setTenantQuery("");
    setTenantResults([]);
    setSelectedTenant(null);
    setActionNote("");
    setSelectedResolution(null);
    setResolutionResults([]);
    setResolutionQuery(
      selectedEvent.accountNumber ||
        selectedEvent.phoneNumber ||
        selectedEvent.externalRef ||
        ""
    );
  }, [selectedEvent]);

  useEffect(() => {
    if (!tenantQuery.trim()) {
      setTenantResults([]);
      return undefined;
    }

    let active = true;
    setTenantLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await platformApi.get("/gateway-events/tenants/search", {
          params: { query: tenantQuery.trim() },
        });
        if (!active) return;
        setTenantResults(Array.isArray(data) ? data : []);
      } catch {
        if (!active) return;
        setTenantResults([]);
      } finally {
        if (active) setTenantLoading(false);
      }
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tenantQuery]);

  useEffect(() => {
    if (!selectedTenant?._id || !resolutionType || !resolutionQuery.trim()) {
      setResolutionResults([]);
      return undefined;
    }

    let active = true;
    setResolutionLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const endpoint =
          resolutionType === "payment"
            ? `/gateway-events/tenants/${selectedTenant._id}/payments/search`
            : `/gateway-events/tenants/${selectedTenant._id}/customers/search`;
        const params = { query: resolutionQuery.trim() };
        if (resolutionType === "payment" && selectedEvent?.provider) {
          params.provider = selectedEvent.provider;
        }
        const { data } = await platformApi.get(endpoint, { params });
        if (!active) return;
        setResolutionResults(Array.isArray(data) ? data : []);
      } catch {
        if (!active) return;
        setResolutionResults([]);
      } finally {
        if (active) setResolutionLoading(false);
      }
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [resolutionQuery, resolutionType, selectedEvent?.provider, selectedTenant]);

  useEffect(() => {
    if (!actionMessage) return undefined;
    const timer = window.setTimeout(() => setActionMessage(""), 3500);
    return () => window.clearTimeout(timer);
  }, [actionMessage]);

  const performEventAction = async ({
    type,
    endpoint,
    body = {},
    successMessage,
    preserveSelection = true,
  }) => {
    if (!selectedEvent?._id) return;
    setBusyAction(type);
    setError("");
    try {
      await platformApi.post(endpoint, body);
      setActionMessage(successMessage);
      await fetchSummaryAndEvents(filters);
      if (preserveSelection) {
        await openEvent(selectedEvent._id);
      } else {
        setSelectedEvent(null);
        setSelectedEventId(null);
      }
    } catch (err) {
      setError(err?.message || "Gateway event action failed");
    } finally {
      setBusyAction("");
    }
  };

  const handleClaim = () =>
    performEventAction({
      type: "claim",
      endpoint: `/gateway-events/orphans/${selectedEvent?._id}/claim`,
      body: { note: actionNote || undefined },
      successMessage: "Queue claim saved.",
    });

  const handleRelease = () =>
    performEventAction({
      type: "release",
      endpoint: `/gateway-events/orphans/${selectedEvent?._id}/release`,
      body: { note: actionNote || undefined },
      successMessage: "Queue claim released.",
    });

  const handleAdopt = () => {
    if (!selectedTenant?._id) return undefined;
    return performEventAction({
      type: "adopt",
      endpoint: `/gateway-events/orphans/${selectedEvent?._id}/adopt`,
      body: { tenantId: selectedTenant._id, note: actionNote || undefined },
      successMessage: `Adopted orphan event into ${selectedTenant.name}.`,
      preserveSelection: false,
    });
  };

  const handleRetry = () => {
    if (!selectedTenant?._id) return undefined;
    return performEventAction({
      type: "retry",
      endpoint: `/gateway-events/orphans/${selectedEvent?._id}/retry`,
      body: { tenantId: selectedTenant._id, note: actionNote || undefined },
      successMessage: `Retried orphan event in ${selectedTenant.name}.`,
      preserveSelection: false,
    });
  };

  const handleResolve = () => {
    if (!selectedTenant?._id || !selectedResolution?._id || !resolutionType) return undefined;
    return performEventAction({
      type: "resolve",
      endpoint: `/gateway-events/orphans/${selectedEvent?._id}/resolve`,
      body: {
        tenantId: selectedTenant._id,
        note: actionNote || undefined,
        paymentId: resolutionType === "payment" ? selectedResolution._id : undefined,
        customerId: resolutionType === "customer" ? selectedResolution._id : undefined,
      },
      successMessage: `Resolved orphan event in ${selectedTenant.name}.`,
      preserveSelection: false,
    });
  };

  if (status === "unknown") {
    return <div style={{ padding: 20 }}>Checking platform session...</div>;
  }

  if (!isPlatformAdmin) {
    return (
      <div style={{ padding: 20 }}>
        Platform orphan queue access is limited to platform-admin sessions.
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: "100%",
        padding: 20,
        display: "grid",
        gap: 20,
        background: "linear-gradient(180deg, #f8fafc 0%, #eff6ff 54%, #f8fafc 100%)",
      }}
    >
      <QueueSummaryCards summary={summary} />

      {error ? (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            background: "#fee2e2",
            color: "#991b1b",
            border: "1px solid #fecaca",
          }}
        >
          {error}
        </div>
      ) : null}

      {actionMessage ? (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            background: "#dcfce7",
            color: "#166534",
            border: "1px solid #bbf7d0",
          }}
        >
          {actionMessage}
        </div>
      ) : null}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(360px, 1fr) minmax(440px, 1.25fr)",
          gap: 20,
          alignItems: "start",
        }}
      >
        <OrphanQueuePanel
          filters={filters}
          onChangeFilters={setFilters}
          onApply={fetchSummaryAndEvents}
          loading={loading}
          events={events}
          selectedEventId={selectedEventId}
          currentActorId={currentActorId}
          onSelectEvent={setSelectedEventId}
        />

        <ResolutionWorkspace
          selectedEventId={selectedEventId}
          selectedEvent={selectedEvent}
          detailLoading={detailLoading}
          historyLoading={historyLoading}
          actionHistory={actionHistory}
          claimedByMe={claimedByMe}
          blockedByAnotherOperator={blockedByAnotherOperator}
          busyAction={busyAction}
          tenantQuery={tenantQuery}
          onChangeTenantQuery={setTenantQuery}
          tenantLoading={tenantLoading}
          tenantResults={tenantResults}
          selectedTenant={selectedTenant}
          onSelectTenant={(tenant) => {
            setSelectedTenant(tenant);
            setTenantQuery(tenant.name || tenant.subdomain || "");
          }}
          actionNote={actionNote}
          onChangeActionNote={setActionNote}
          resolutionType={resolutionType}
          resolutionQuery={resolutionQuery}
          onChangeResolutionQuery={setResolutionQuery}
          resolutionLoading={resolutionLoading}
          resolutionResults={resolutionResults}
          selectedResolution={selectedResolution}
          onSelectResolution={setSelectedResolution}
          onClaim={handleClaim}
          onRelease={handleRelease}
          onAdopt={handleAdopt}
          onRetry={handleRetry}
          onResolve={handleResolve}
        />
      </div>
    </div>
  );
}
