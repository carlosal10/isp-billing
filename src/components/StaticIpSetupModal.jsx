// src/components/StaticIpSetupModal.jsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { MdSecurity, MdBolt, MdPreview, MdRule, MdRefresh, MdDownloadDone } from "react-icons/md";
import { api } from "../lib/apiClient";
import StaticIpBootstrapAndSeed from "./static-ip/StaticIpBootstrapAndSeed";
import StaticIpTablesSection from "./static-ip/StaticIpTablesSection";
import StaticIpRollbackAndClean from "./static-ip/StaticIpRollbackAndClean";
import {
  buildStaticIpIndex,
  flashMessageTone,
  loadSeedOptions,
  saveSeedOptions,
} from "./static-ip/staticIpUtils";
import "./PppoeModal.css"; // keeps your base modal tokens if any
import "./StaticIpSetupModal.css";

export default function StaticIpSetupModal({ isOpen = false, onClose, standalone = false }) {
  const visible = standalone || isOpen;
  const [segments, setSegments] = useState([]); // from /static/detect
  const [segment, setSegment] = useState("");
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState(null);
  const [unknown, setUnknown] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [snapshot, setSnapshot] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [enforcing, setEnforcing] = useState(false);
  const [seedFromQueues, setSeedFromQueues] = useState(() => loadSeedOptions().seedFromQueues);
  const [seedFromArp, setSeedFromArp] = useState(() => loadSeedOptions().seedFromArp);
  const [seedLimitToDb, setSeedLimitToDb] = useState(() => loadSeedOptions().seedLimitToDb);
  const [rollbacking, setRollbacking] = useState(false);
  const [rollbackPreview, setRollbackPreview] = useState(null);
  const [cleaning, setCleaning] = useState(false);
  const [cleanPreview, setCleanPreview] = useState(null);

  // Persist seed options between sessions
  useEffect(() => {
    saveSeedOptions({ seedFromQueues, seedFromArp, seedLimitToDb });
  }, [seedFromQueues, seedFromArp, seedLimitToDb]);

  const unknownCount = unknown.length;

  const loadDetect = useCallback(async () => {
    try {
      const { data } = await api.get("/static/detect");
      if (data?.ok) {
        setSnapshot(data.snapshot || null);
        const segs = Array.isArray(data.snapshot?.segments) ? data.snapshot.segments : [];
        setSegments(segs);
        if (!segment && segs[0]?.name) setSegment(segs[0].name);
      }
    } catch {
      /* ignore */
    }
  }, [segment]);

  const loadUnknown = useCallback(async () => {
    try {
      const { data } = await api.get("/static/unknown-sources");
      setUnknown(Array.isArray(data?.items) ? data.items : []);
    } catch {
      setUnknown([]);
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    try {
      const { data } = await api.get("/customers");
      setCustomers(Array.isArray(data) ? data.filter((c) => c.connectionType === "static") : []);
    } catch {}
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadDetect(), loadUnknown(), loadCustomers()]);
  }, [loadDetect, loadUnknown, loadCustomers]);

  useEffect(() => {
    if (!visible) return;
    setMsg("");
    setPreview(null);
    refreshAll();
  }, [visible, refreshAll]);

  const byIp = useMemo(() => buildStaticIpIndex(snapshot), [snapshot]);

  if (!visible) return null;

  async function doPreviewBootstrap() {
    setLoading(true);
    setMsg("");
    setPreview(null);
    try {
      const { data } = await api.post("/static/bootstrap", { segment: segment || "bridge", dryRun: true });
      if (!data?.ok) throw new Error(data?.error || "Preview failed");
      setPreview({ lists: data.toCreate?.lists || [], rules: data.toCreate?.rules || [] });
      setMsg("Preview ready");
    } catch (e) {
      setMsg(e?.message || "Preview failed");
    } finally {
      setLoading(false);
    }
  }

  async function doBootstrap() {
    setLoading(true);
    setMsg("");
    try {
      const { data } = await api.post("/static/bootstrap", { segment: segment || "bridge", dryRun: false });
      if (!data?.ok) throw new Error(data?.error || "Bootstrap failed");
      setMsg("Bootstrap complete");
      await loadDetect();
    } catch (e) {
      setMsg(e?.message || "Bootstrap failed");
    } finally {
      setLoading(false);
    }
  }

  async function doSeed() {
    setSeeding(true);
    setMsg("");
    try {
      const include = [seedFromQueues && "queues", seedFromArp && "arp"].filter(Boolean);
      const body = { include: include.length ? include : ["queues"], limitToDb: !!seedLimitToDb };
      const { data } = await api.post("/static/seed-allow", body);
      if (!data?.ok) throw new Error(data?.error || "Seed failed");
      setMsg(`Seeded ${data.addedCount} IPs to STATIC_ALLOW`);
      await loadDetect();
    } catch (e) {
      setMsg(e?.message || "Seed failed");
    } finally {
      setSeeding(false);
    }
  }

  async function doEnforce() {
    setEnforcing(true);
    setMsg("");
    try {
      const { data } = await api.post("/static/enforce", { segment: segment || "bridge" });
      if (!data?.ok) throw new Error(data?.error || "Enforce failed");
      setMsg("Enforcement enabled");
      await loadDetect();
    } catch (e) {
      setMsg(e?.message || "Enforce failed");
    } finally {
      setEnforcing(false);
    }
  }

  async function adopt(ip, createQueue) {
    try {
      await api.post("/static/adopt", { ip, comment: "adopted-via-ui", createQueue: !!createQueue });
      await Promise.all([loadUnknown(), loadDetect()]);
    } catch {}
  }

  async function doRollbackPreview() {
    setRollbacking(true);
    setMsg("");
    setRollbackPreview(null);
    try {
      const { data } = await api.post("/static/rollback", { dryRun: true });
      if (!data?.ok) throw new Error(data?.error || "Rollback preview failed");
      setRollbackPreview(data);
      setMsg("Rollback preview ready");
    } catch (e) {
      setMsg(e?.message || "Rollback preview failed");
    } finally {
      setRollbacking(false);
    }
  }

  async function doRollback(removeRules = false) {
    setRollbacking(true);
    setMsg("");
    try {
      const { data } = await api.post("/static/rollback", { removeRules: !!removeRules });
      if (!data?.ok) throw new Error(data?.error || "Rollback failed");
      setMsg("Rollback applied");
      setRollbackPreview(null);
      await loadDetect();
    } catch (e) {
      setMsg(e?.message || "Rollback failed");
    } finally {
      setRollbacking(false);
    }
  }

  async function doCleanPreview() {
    setCleaning(true);
    setMsg("");
    setCleanPreview(null);
    try {
      const { data } = await api.post("/static/clean-lists", { dryRun: true });
      if (!data?.ok) throw new Error(data?.error || "Clean preview failed");
      setCleanPreview(data);
      setMsg("Clean preview ready");
    } catch (e) {
      setMsg(e?.message || "Clean preview failed");
    } finally {
      setCleaning(false);
    }
  }

  async function doCleanApply() {
    setCleaning(true);
    setMsg("");
    try {
      const { data } = await api.post("/static/clean-lists", {});
      if (!data?.ok) throw new Error(data?.error || "Clean failed");
      setMsg(`Removed ${data.removed} stale entries`);
      setCleanPreview(null);
      await loadDetect();
    } catch (e) {
      setMsg(e?.message || "Clean failed");
    } finally {
      setCleaning(false);
    }
  }

  const content = (
    <div className={`ps-modal staticip-modal ${standalone ? "tool-page-card" : "dialog-surface"}`}>
      {!standalone ? (
        <button className="ps-close" onClick={onClose} aria-label="Close">
          <FaTimes size={18} />
        </button>
      ) : null}

      <header className="ps-head">
        <span className="ps-chip">Network</span>
        <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <MdSecurity /> Static IP Control
        </h2>
      </header>

      <div className="ps-tabs" style={{ gap: 10, flexWrap: "wrap" }}>
        <select className="ps-input" value={segment} onChange={(e) => setSegment(e.target.value)} style={{ maxWidth: 240 }}>
          {segments.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name} {s.lanCidr ? `(${s.lanCidr})` : ""}
            </option>
          ))}
          {segments.length === 0 && <option value="bridge">bridge</option>}
        </select>

        <button onClick={doPreviewBootstrap} disabled={loading} className="ps-tab">
          <MdPreview className="inline-icon" /> Preview Bootstrap
        </button>
        <button onClick={doBootstrap} disabled={loading} className="ps-tab">
          <MdBolt className="inline-icon" /> Bootstrap
        </button>
        <button onClick={doSeed} disabled={seeding} className="ps-tab">
          <MdDownloadDone className="inline-icon" /> {seeding ? "Seeding…" : "Seed Allow"}
        </button>
        <button onClick={doEnforce} disabled={enforcing} className="ps-tab">
          <MdRule className="inline-icon" /> {enforcing ? "Enforcing…" : "Enable Enforcement"}
        </button>
        <button onClick={refreshAll} className="ps-tab">
          <MdRefresh className="inline-icon" /> Refresh
        </button>
      </div>

      {msg && <p className={`ps-msg ${flashMessageTone(msg)}`}>{msg}</p>}

      <div className="ps-form" style={{ paddingTop: 8 }}>
        <StaticIpBootstrapAndSeed
          preview={preview}
          unknownCount={unknownCount}
          onRefreshUnknown={loadUnknown}
          seedFromQueues={seedFromQueues}
          setSeedFromQueues={setSeedFromQueues}
          seedFromArp={seedFromArp}
          setSeedFromArp={setSeedFromArp}
          seedLimitToDb={seedLimitToDb}
          setSeedLimitToDb={setSeedLimitToDb}
          seeding={seeding}
          onSeed={doSeed}
        />

        <StaticIpTablesSection
          unknown={unknown}
          customers={customers}
          byIp={byIp}
          onAdopt={adopt}
        />

        <StaticIpRollbackAndClean
          rollbacking={rollbacking}
          rollbackPreview={rollbackPreview}
          onRollbackPreview={doRollbackPreview}
          onRollback={doRollback}
          cleaning={cleaning}
          cleanPreview={cleanPreview}
          onCleanPreview={doCleanPreview}
          onCleanApply={doCleanApply}
        />
      </div>
    </div>
  );

  return standalone ? (
    <section className="tool-page-shell">{content}</section>
  ) : (
    <div className="ps-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      {content}
    </div>
  );
}
