import React from "react";
import { SectionCard } from "../service-ops/ServiceOpsPrimitives";
import {
  DEFAULT_LIMIT,
  actorLabel,
  formatDateTime,
  formatDuration,
  statusTone,
} from "./jobsUtils";

function ResultBadge({ ok, pendingLabel = "failed" }) {
  const badge = statusTone(ok);
  const label = ok === true ? "ok" : ok === false ? "failed" : pendingLabel;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "4px 10px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 700,
        ...badge,
      }}
    >
      {label}
    </span>
  );
}

export default function JobRunsAndActionsSection({
  definitions,
  runs,
  actions,
  loadingRuns,
  loadingActions,
  selectedJob,
  onSelectJob,
  limit,
  onChangeLimit,
}) {
  return (
    <>
      <SectionCard
        title="Recent Job Runs"
        subtitle={selectedJob ? `Filtered to ${selectedJob}` : "Latest persisted job executions"}
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              Job
              <select value={selectedJob} onChange={(e) => onSelectJob(e.target.value)}>
                <option value="">All jobs</option>
                {definitions.map((job) => (
                  <option key={job.name} value={job.name}>
                    {job.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              Limit
              <select value={limit} onChange={(e) => onChangeLimit(Number(e.target.value) || DEFAULT_LIMIT)}>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </label>
          </div>
        }
      >
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Trigger</th>
                <th>Actor</th>
                <th>Started</th>
                <th>Finished</th>
                <th>Duration</th>
                <th>Result</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {runs.length > 0 ? (
                runs.map((run) => (
                  <tr key={run._id}>
                    <td>{run.name}</td>
                    <td>{run.trigger || "scheduled"}</td>
                    <td>{actorLabel(run.triggeredBy, run.triggeredRole)}</td>
                    <td>{formatDateTime(run.startedAt)}</td>
                    <td>{formatDateTime(run.finishedAt)}</td>
                    <td>{formatDuration(run.startedAt, run.finishedAt)}</td>
                    <td>
                      <ResultBadge ok={run.ok} pendingLabel="pending" />
                    </td>
                    <td style={{ maxWidth: 320, whiteSpace: "normal", color: "#7f1d1d" }}>
                      {run.error || "-"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center" }}>
                    {loadingRuns ? "Loading job runs..." : "No job runs recorded yet"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard
        title="Scheduler Actions"
        subtitle={selectedJob ? `Filtered to ${selectedJob}` : "Manual runs, pauses, and resumes"}
      >
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Name</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Note</th>
                <th>Result</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {actions.length > 0 ? (
                actions.map((action) => (
                  <tr key={action._id}>
                    <td>{formatDateTime(action.createdAt)}</td>
                    <td>{action.name}</td>
                    <td>{action.action}</td>
                    <td>{actorLabel(action.actor, action.role)}</td>
                    <td style={{ maxWidth: 280, whiteSpace: "normal" }}>{action.note || "-"}</td>
                    <td>
                      <ResultBadge ok={action.ok} />
                    </td>
                    <td style={{ maxWidth: 320, whiteSpace: "normal", color: "#7f1d1d" }}>
                      {action.error || "-"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center" }}>
                    {loadingActions ? "Loading scheduler actions..." : "No scheduler actions recorded yet"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </>
  );
}
