import React from "react";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import {
  actorLabel,
  canUseJob,
  formatDateTime,
  runtimeTone,
  statusTone,
  triggerLabel,
} from "./jobsUtils";

function StatusPill({ tone, title, children }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "4px 10px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 700,
        ...tone,
      }}
      title={title}
    >
      {children}
    </span>
  );
}

export default function JobDefinitionsSection({
  definitions,
  loading,
  error,
  lastUpdatedAt,
  selectedJob,
  onToggleSelectedJob,
  role,
  canOperateJobs,
  busyAction,
  onRunNow,
  onPause,
  onResume,
}) {
  return (
    <SectionCard
      title="Job Definitions"
      subtitle={`Live scheduler registrations${lastUpdatedAt ? ` | updated ${formatDateTime(lastUpdatedAt)}` : ""}`}
    >
      {error ? <div className="msg-err" role="alert">{error}</div> : null}
      <div className="table-wrapper">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Cron</th>
              <th>Timezone</th>
              <th>Status</th>
              <th>Last Run</th>
              <th>Last Result</th>
              <th>Next Run</th>
              <th>Lock TTL</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {definitions.length > 0 ? (
              definitions.map((job) => {
                const badge = runtimeTone(job.status);
                const lastRunBadge = statusTone(job.lastRun?.ok);
                const canRunManually = job.allowManualRun && canUseJob(role, canOperateJobs, job, "manual");
                const canControl = job.allowPauseResume && canUseJob(role, canOperateJobs, job, "control");
                const isRunning = busyAction === `${job.name}:run`;
                const isPausing = busyAction === `${job.name}:pause`;
                const isResuming = busyAction === `${job.name}:resume`;

                return (
                  <tr key={job.name}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onToggleSelectedJob(job.name)}
                        style={{
                          border: "none",
                          background: "none",
                          padding: 0,
                          font: "inherit",
                          color: selectedJob === job.name ? "#1d4ed8" : "#0f172a",
                          cursor: "pointer",
                          fontWeight: 600,
                          textAlign: "left",
                        }}
                      >
                        {job.name}
                      </button>
                      {job.pausedAt ? (
                        <div style={{ marginTop: 6, color: "#64748b", fontSize: 12 }}>
                          paused {formatDateTime(job.pausedAt)}
                        </div>
                      ) : null}
                    </td>
                    <td>{job.cronExpr}</td>
                    <td>{job.timezone || "-"}</td>
                    <td>
                      <StatusPill tone={badge}>{job.status || "unknown"}</StatusPill>
                      {job.pauseReason ? (
                        <div style={{ marginTop: 6, color: "#475569", fontSize: 12, maxWidth: 200 }}>
                          {job.pauseReason}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div>{formatDateTime(job.lastRun?.startedAt)}</div>
                      <div style={{ marginTop: 6, color: "#64748b", fontSize: 12 }}>
                        {triggerLabel(job.lastRun)}
                      </div>
                    </td>
                    <td>
                      <StatusPill tone={lastRunBadge} title={job.lastRun?.error || ""}>
                        {job.lastRun?.ok === true ? "ok" : job.lastRun?.ok === false ? "failed" : "none"}
                      </StatusPill>
                      {job.lastRun?.triggeredBy ? (
                        <div style={{ marginTop: 6, color: "#64748b", fontSize: 12 }}>
                          {actorLabel(job.lastRun.triggeredBy, job.lastRun.triggeredRole)}
                        </div>
                      ) : null}
                    </td>
                    <td>{formatDateTime(job.nextRun)}</td>
                    <td>{job.lockTtlMs ? `${Math.round(job.lockTtlMs / 60000)} min` : "None"}</td>
                    <td>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {canRunManually ? (
                          <button
                            type="button"
                            onClick={() => onRunNow(job.name)}
                            disabled={isRunning || job.status === "running"}
                          >
                            {isRunning ? "Running..." : job.status === "running" ? "In Progress" : "Run now"}
                          </button>
                        ) : (
                          <span style={{ color: "#94a3b8", fontSize: 13 }}>
                            {job.allowManualRun ? "Run restricted" : "Manual disabled"}
                          </span>
                        )}
                        {canControl ? (
                          job.paused ? (
                            <button type="button" onClick={() => onResume(job.name)} disabled={isResuming}>
                              {isResuming ? "Resuming..." : "Resume"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onPause(job.name)}
                              disabled={isPausing || job.status === "running"}
                            >
                              {isPausing ? "Pausing..." : "Pause"}
                            </button>
                          )
                        ) : (
                          <span style={{ color: "#94a3b8", fontSize: 13 }}>
                            {job.allowPauseResume ? "Control restricted" : "Control disabled"}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={9} style={{ textAlign: "center" }}>
                  {loading ? "Loading definitions..." : "No scheduled jobs registered"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
