import React from "react";
import { MdHistory } from "react-icons/md";

export default function StaticIpRollbackAndClean({
  rollbacking,
  rollbackPreview,
  onRollbackPreview,
  onRollback,
  cleaning,
  cleanPreview,
  onCleanPreview,
  onCleanApply,
}) {
  return (
    <>
      <div>
        <div className="ps-subtitle">Rollback</div>
        <div className="stack-sm" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button onClick={onRollbackPreview} disabled={rollbacking} className="ps-tab">
            <MdHistory className="inline-icon" /> {rollbacking ? "Preparing…" : "Preview Rollback"}
          </button>
          {rollbackPreview && (
            <>
              <span style={{ opacity: 0.8 }}>
                addAllow {rollbackPreview.addAllow}, delAllow {rollbackPreview.delAllow}, addBlock{" "}
                {rollbackPreview.addBlock}, delBlock {rollbackPreview.delBlock}, rules {rollbackPreview.rules?.length || 0}
              </span>
              <button onClick={() => onRollback(false)} disabled={rollbacking} className="ps-tab">
                Disable Rules + Restore Lists
              </button>
              <button onClick={() => onRollback(true)} disabled={rollbacking} className="ps-tab">
                Remove Rules + Restore Lists
              </button>
            </>
          )}
        </div>
      </div>

      <div>
        <div className="ps-subtitle">Clean Lists</div>
        <div className="stack-sm" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button onClick={onCleanPreview} disabled={cleaning} className="ps-tab">
            {cleaning ? "Calculating…" : "Preview Clean"}
          </button>
          {cleanPreview && (
            <>
              <span style={{ opacity: 0.8 }}>
                removeAllow {cleanPreview.removeAllow}, removeBlock {cleanPreview.removeBlock}
              </span>
              <button onClick={onCleanApply} disabled={cleaning} className="ps-tab">
                Apply Clean
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
