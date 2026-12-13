import { api } from "../../lib/apiClient";

export const REFRESH_MS = 30_000;
export const DEFAULT_LIMIT = 50;

export function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "-";
}

export function formatDuration(startedAt, finishedAt) {
  if (!startedAt || !finishedAt) return "-";
  const start = new Date(startedAt).getTime();
  const end = new Date(finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "-";
  const ms = end - start;
  if (ms < 1000) return `${ms} ms`;
  const seconds = (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);
  return `${seconds} s`;
}

export function statusTone(ok) {
  if (ok === true) return { color: "#166534", background: "#dcfce7" };
  if (ok === false) return { color: "#991b1b", background: "#fee2e2" };
  return { color: "#475569", background: "#e2e8f0" };
}

export function runtimeTone(status) {
  if (status === "running") return { color: "#92400e", background: "#fef3c7" };
  if (status === "paused") return { color: "#1d4ed8", background: "#dbeafe" };
  if (status === "idle") return { color: "#166534", background: "#dcfce7" };
  if (status === "stopped") return { color: "#991b1b", background: "#fee2e2" };
  return { color: "#475569", background: "#e2e8f0" };
}

export function actorLabel(value, role) {
  if (!value && !role) return "-";
  if (value && role) return `${value} (${role})`;
  return value || role || "-";
}

export function triggerLabel(run) {
  if (!run?.trigger) return "-";
  return run.trigger === "manual" ? "manual" : "scheduled";
}

export function canUseJob(role, canOperateJobs, job, kind) {
  if (!canOperateJobs || !job) return false;
  if (role === "platform-admin") return true;
  const allowedRoles = kind === "control" ? job.controlRoles : job.manualRoles;
  return Array.isArray(allowedRoles) && allowedRoles.length ? allowedRoles.includes(role) : false;
}

export function computeJobsSummary(definitions, runs) {
  const successCount = runs.filter((run) => run.ok === true).length;
  const failedCount = runs.filter((run) => run.ok === false).length;
  const pausedCount = definitions.filter((job) => job.paused === true).length;
  return {
    definitions: definitions.length,
    successCount,
    failedCount,
    pausedCount,
  };
}

export async function fetchJobsSnapshot(selectedJob, limit) {
  const params = { limit };
  if (selectedJob) params.name = selectedJob;

  const [definitionsRes, runsRes, actionsRes] = await Promise.all([
    api.get("/jobs/definitions"),
    api.get("/jobs/runs", { params }),
    api.get("/jobs/actions", { params }),
  ]);

  return {
    definitions: Array.isArray(definitionsRes.data) ? definitionsRes.data : [],
    runs: Array.isArray(runsRes.data) ? runsRes.data : [],
    actions: Array.isArray(actionsRes.data) ? actionsRes.data : [],
  };
}
