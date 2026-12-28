import React, { useEffect, useMemo, useState } from "react";
import { platformApi } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { SectionCard } from "../components/service-ops/ServiceOpsPrimitives";
import JobDefinitionsSection from "../components/jobs/JobDefinitionsSection";
import JobRunsAndActionsSection from "../components/jobs/JobRunsAndActionsSection";
import {
  DEFAULT_LIMIT,
  REFRESH_MS,
  computeJobsSummary,
  fetchJobsSnapshot,
} from "../components/jobs/jobsUtils";

export default function Jobs() {
  const { status, role, user } = useAuth();
  const [definitions, setDefinitions] = useState([]);
  const [runs, setRuns] = useState([]);
  const [actions, setActions] = useState([]);
  const [selectedJob, setSelectedJob] = useState("");
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [loading, setLoading] = useState({ definitions: true, runs: true, actions: true });
  const [error, setError] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [busyAction, setBusyAction] = useState("");

  const canOperateJobs = role === "platform-admin" && user?.isSuper === true;

  const applySnapshot = (snapshot) => {
    setDefinitions(snapshot.definitions);
    setRuns(snapshot.runs);
    setActions(snapshot.actions);
    setError("");
    setLastUpdatedAt(new Date().toISOString());
  };

  useEffect(() => {
    if (status !== "auth" || !canOperateJobs) return undefined;

    let active = true;
    let timer = null;

    const load = async (showLoading = false) => {
      if (showLoading) {
        setLoading({ definitions: true, runs: true, actions: true });
      }
      try {
        const snapshot = await fetchJobsSnapshot(selectedJob, limit);
        if (!active) return;
        applySnapshot(snapshot);
      } catch (err) {
        if (!active) return;
        setError(err?.message || "Failed to load job activity");
      } finally {
        if (!active) return;
        setLoading({ definitions: false, runs: false, actions: false });
      }
    };

    load(true);
    timer = window.setInterval(() => {
      load(false);
    }, REFRESH_MS);

    return () => {
      active = false;
      if (timer) window.clearInterval(timer);
    };
  }, [status, selectedJob, limit, canOperateJobs]);

  const summary = useMemo(() => computeJobsSummary(definitions, runs), [definitions, runs]);

  const runJobNow = async (jobName) => {
    if (!jobName || !window.confirm(`Run ${jobName} across the platform now? This may affect multiple ISP workspaces.`)) return;
    setBusyAction(`${jobName}:run`);
    setError("");
    try {
      await platformApi.post(`/jobs/${encodeURIComponent(jobName)}/run`, {}, { timeout: 120000 });
      applySnapshot(await fetchJobsSnapshot(selectedJob, limit));
    } catch (err) {
      setError(err?.message || "Failed to run job");
    } finally {
      setBusyAction("");
    }
  };

  const pauseJob = async (jobName) => {
    if (!jobName) return;
    const reason = window.prompt("Pause reason (optional)", "");
    if (reason === null) return;
    setBusyAction(`${jobName}:pause`);
    setError("");
    try {
      await platformApi.post(`/jobs/${encodeURIComponent(jobName)}/pause`, { reason });
      applySnapshot(await fetchJobsSnapshot(selectedJob, limit));
    } catch (err) {
      setError(err?.message || "Failed to pause job");
    } finally {
      setBusyAction("");
    }
  };

  const resumeJob = async (jobName) => {
    if (!jobName) return;
    const confirmed = window.confirm(`Resume ${jobName}?`);
    if (!confirmed) return;
    setBusyAction(`${jobName}:resume`);
    setError("");
    try {
      await platformApi.post(`/jobs/${encodeURIComponent(jobName)}/resume`, {});
      applySnapshot(await fetchJobsSnapshot(selectedJob, limit));
    } catch (err) {
      setError(err?.message || "Failed to resume job");
    } finally {
      setBusyAction("");
    }
  };

  if (status === "unknown") {
    return <div style={{ padding: 16 }}>Checking session...</div>;
  }
  if (status !== "auth") {
    return <div style={{ padding: 16 }}>Please log in to inspect scheduled jobs.</div>;
  }
  if (!canOperateJobs) {
    return <div style={{ padding: 16 }}>Shared scheduler controls are limited to platform super administrators.</div>;
  }

  return (
    <div
      style={{
        padding: 20,
        display: "grid",
        gap: 20,
        background: "linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)",
        minHeight: "100%",
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <SectionCard title="Registered Jobs">
          <div style={{ fontSize: 30, fontWeight: 700 }}>{summary.definitions}</div>
        </SectionCard>
        <SectionCard title="Paused Jobs">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#1d4ed8" }}>{summary.pausedCount}</div>
        </SectionCard>
        <SectionCard title="Recent Successes">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#166534" }}>{summary.successCount}</div>
        </SectionCard>
        <SectionCard title="Recent Failures">
          <div style={{ fontSize: 30, fontWeight: 700, color: "#991b1b" }}>{summary.failedCount}</div>
        </SectionCard>
      </div>

      <JobDefinitionsSection
        definitions={definitions}
        loading={loading.definitions}
        error={error}
        lastUpdatedAt={lastUpdatedAt}
        selectedJob={selectedJob}
        onToggleSelectedJob={(name) => setSelectedJob((current) => (current === name ? "" : name))}
        role={role}
        canOperateJobs={canOperateJobs}
        busyAction={busyAction}
        onRunNow={runJobNow}
        onPause={pauseJob}
        onResume={resumeJob}
      />

      <JobRunsAndActionsSection
        definitions={definitions}
        runs={runs}
        actions={actions}
        loadingRuns={loading.runs}
        loadingActions={loading.actions}
        selectedJob={selectedJob}
        onSelectJob={setSelectedJob}
        limit={limit}
        onChangeLimit={setLimit}
      />
    </div>
  );
}
