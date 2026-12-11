"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import LevelCanvas, { type EditorTool } from "@/components/LevelCanvas";
import { soundEffects } from "@/lib/audio/soundEffects";
import { applyGeometryPatches } from "@/lib/patches/applyPatch";
import { exportLevelJson, summarizeLevelDiff } from "@/lib/patches/levelDiff";
import { computeJumpMetrics } from "@/lib/physics/jumpMetrics";
import { LEVEL_PRESETS } from "@/lib/physics/presets";
import { BOT_COUNT, usePlaySwarm } from "@/lib/usePlaySwarm";
import type { LevelEntity, PlaytestRunRow } from "@/types/level";

const { maxReachPx } = computeJumpMetrics();
const getServerMuted = () => false;
const TOOLS: { id: EditorTool; label: string; hint: string }[] = [
  { id: "select", label: "Move / Resize", hint: "Drag an entity to move it or drag a handle to resize." },
  { id: "platform", label: "+ Draw Platform", hint: "Drag on empty paper to draw a platform." },
  { id: "spike", label: "+ Draw Spike", hint: "Drag on empty paper to draw a row of spikes." },
  { id: "spawn", label: "Place Spawn", hint: "Click the board to place the spawn marker." },
  { id: "goal", label: "Place Goal", hint: "Click the board to place the goal marker." },
];

function bestRun(runs: PlaytestRunRow[]) {
  return runs.reduce<PlaytestRunRow | undefined>((best, run) => {
    if (!run.bot_count) return best;
    return !best || run.cleared_count / run.bot_count > best.cleared_count / best.bot_count ? run : best;
  }, undefined);
}

function withoutVersion(name: string) {
  return name.replace(/\s+v\d+$/i, "");
}

function presetLabel(name: string) {
  return name.replace(/\s+\([^)]*\)$/, "");
}

export default function Home() {
  const swarm = usePlaySwarm();
  const [tool, setTool] = useState<EditorTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ id: string; entities: LevelEntity[]; manualCopy?: string } | null>(null);
  const muted = useSyncExternalStore(soundEffects.subscribe, soundEffects.isMuted, getServerMuted);
  const level = swarm.level;
  const currentVersion = level?.version ?? 1;
  const editMode = swarm.mode === "edit";
  const entities = swarm.entities;
  const selected = entities.find(({ id }) => id === selectedId);
  const swarmTelemetry = swarm.mode === "manual" ? null : swarm.telemetry;
  const recorded = swarm.mode === "swarm" ? undefined : swarm.recordedRun;
  const clearCount = swarmTelemetry?.clearedCount ?? recorded?.cleared_count;
  const measuredDeaths = swarmTelemetry?.deathPoints ?? recorded?.death_points_json ?? [];
  const deaths = { fall: 0, spike: 0, timeout: 0 };
  for (const { reason } of measuredDeaths) deaths[reason]++;
  const parentRun = level?.parent_level_id ? swarm.runsByLevel[level.parent_level_id]?.[0] : undefined;
  const compared = swarm.verification && !swarm.running && clearCount !== undefined && parentRun;
  const savedDiagnosis = recorded && recorded.cleared_count < 40 ? recorded.diagnosis_text : null;
  const diagnosisText = swarm.diagnosis?.diagnosisText ?? savedDiagnosis;
  const levelTitle = level ? withoutVersion(level.name) : "Broken Chasm";
  const versionPills = swarm.levels.filter(({ name }) => withoutVersion(name) === levelTitle)
    .sort((a, b) => a.version - b.version);
  const patches = swarm.diagnosis?.patches;
  const proposedChanges = useMemo(() => {
    if (!patches?.length) return [];
    const { updatedEntities } = applyGeometryPatches(entities, patches);
    return summarizeLevelDiff(entities, updatedEntities);
  }, [entities, patches]);
  const diffByLevel = useMemo(() => {
    const levels = new Map(swarm.levels.map((saved) => [saved.id, saved]));
    const diffs = new Map<string, string[]>();
    for (const saved of swarm.levels) {
      const parent = saved.parent_level_id ? levels.get(saved.parent_level_id) : undefined;
      if (parent) diffs.set(saved.id, summarizeLevelDiff(parent.entities_json, saved.entities_json));
    }
    return diffs;
  }, [swarm.levels]);
  const copyStatus = copied?.id === level?.id && copied?.entities === entities ? copied : null;

  function resetTools() {
    setTool("select");
    setSelectedId(null);
  }

  function changeVersion(id: string) {
    const next = swarm.levels.find((entry) => entry.id === id);
    if (!next) return;
    resetTools();
    swarm.selectLevel(next);
  }

  function selectTool(next: EditorTool) {
    if (!editMode) swarm.enterEdit();
    setTool(next);
  }

  function play(mode: "manual" | "swarm") {
    soundEffects.unlock();
    void swarm.play(mode);
  }

  async function copyLevel() {
    if (!level) return;
    const json = exportLevelJson(level.name, entities);
    try {
      await navigator.clipboard.writeText(json);
      setCopied({ id: level.id, entities });
    } catch {
      setCopied({ id: level.id, entities, manualCopy: json });
    }
  }

  return (
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">PlaySwarm</span>
          <label className="preset-picker">
            <span>Preset</span>
            <select value="" disabled={!level || swarm.busy} onChange={(event) => {
              const preset = LEVEL_PRESETS.find(({ id }) => id === event.target.value);
              if (!preset) return;
              resetTools();
              void swarm.loadPreset(preset);
            }}>
              <option value="" disabled>Choose…</option>
              {LEVEL_PRESETS.map(({ id, name, description }) => (
                <option key={id} value={id} title={description}>{presetLabel(name)}</option>
              ))}
            </select>
          </label>
          <nav className="versions" aria-label="Level versions">
            {swarm.levels.length === 0 && <span className="version-pill" data-active="true">v1</span>}
            {versionPills.map((saved) => (
              <button
                key={saved.id}
                className="version-pill"
                data-active={saved.id === level?.id}
                aria-pressed={saved.id === level?.id}
                title={saved.name}
                onClick={() => changeVersion(saved.id)}
              >v{saved.version}</button>
            ))}
          </nav>
          <div className="topbar-actions">
            <button className="reset-button" title="Restore Broken Chasm v1" disabled={!level || swarm.busy}
              onClick={() => { resetTools(); void swarm.reset(); }}>Reset v1</button>
            <button className="reset-button" disabled={!level} onClick={() => void copyLevel()}>Copy JSON</button>
            <button className="reset-button mute-button" aria-pressed={muted} onClick={() => {
              soundEffects.setMuted(!muted);
              if (muted) soundEffects.unlock();
            }}>{muted ? "Unmute" : "Mute"}</button>
          </div>
          {copyStatus && <p className="header-copy-status" role="status">
            {copyStatus.manualCopy ? "Select the JSON below to copy it." : "Copied"}
          </p>}
          {copyStatus?.manualCopy && <div className="copy-level">
            <textarea readOnly aria-label="Level JSON" value={copyStatus.manualCopy}
              onFocus={(event) => event.currentTarget.select()} rows={5} />
          </div>}
        </div>
      </header>

      <main className="workbench">
        <div className="level-heading">
          <h1 className="studio-title">{levelTitle}</h1>
          <span className="viewport-note">1280 × 640 px</span>
        </div>

        <div className="workbench-columns">
          <section className="stage" aria-label="Drafting board">
            {swarm.error && <p className="workspace-error" role="alert">{swarm.error}</p>}

            <div className="viewport-shell">
              <div className="tool-bar" role="group" aria-label="Canvas builder tools">
                {TOOLS.map(({ id, label, hint }) => (
                  <button key={id} className="tool-button" aria-pressed={editMode && tool === id} title={hint}
                    disabled={!level || swarm.busy} onClick={() => selectTool(id)}>{label}</button>
                ))}
                <button className="tool-button delete-tool" disabled={!selected || swarm.busy} onClick={() => {
                  if (!editMode) swarm.enterEdit();
                  swarm.edit(entities.filter(({ id }) => id !== selectedId));
                  setSelectedId(null);
                }}>Delete Selected</button>
                <button className="tool-button" disabled={swarm.deathPoints.length === 0} onClick={() => {
                  if (!editMode) swarm.enterEdit();
                  swarm.clearHeatmap();
                }}>Clear Marks</button>
              </div>
              <div className="canvas-wrap">
                <LevelCanvas key={level?.id ?? "preview"} entities={entities} mode={swarm.mode} tool={tool}
                  selectedId={selectedId} onSelect={setSelectedId} onEdit={swarm.edit} telemetry={swarm.telemetry}
                  deathPoints={swarm.deathPoints} maxReachPx={maxReachPx} />
              </div>
            </div>

            <div className="simulation-bar" role="group" aria-label="Simulation controls">
              <button className="mode-button run-button" disabled={!level || swarm.busy}
                onClick={() => play("swarm")}>Run 50 Bots</button>
              <button className="mode-button" disabled={!level || swarm.busy}
                onClick={() => play("manual")}>Play Myself</button>
              <span className="simulation-hint">A/D + Space</span>
              <span className="viewport-note" role="status">
                {swarm.verification && swarm.running ? "Verification run" :
                  editMode && swarm.status === "Ready" ? swarm.hasDraft ? "Unsaved draft" : "10 px snap" : swarm.status}
              </span>
            </div>

            <section className="telemetry" aria-label="Simulation telemetry">
              <div className="metric clear-metric"><span>Cleared</span>
                <strong>{clearCount ?? "—"}<small>/{BOT_COUNT}</small></strong>
                {compared && <em>{parentRun.cleared_count} → {clearCount} clears</em>}
              </div>
              <div className="metric"><span>Avg Reach</span>
                <strong>{swarmTelemetry ? <>{Math.round(swarmTelemetry.avgDistancePx)} <small>px</small></> : "—"}</strong>
              </div>
              <div className="metric"><span>Max Jump</span><strong>{maxReachPx} <small>px</small></strong></div>
              <div className="metric death-metric"><span>Deaths</span>
                <div><span className="fall-text">Fall <b>{deaths.fall}</b></span>
                  <span className="spike-text">Spike <b>{deaths.spike}</b></span>
                  <span className="timeout-text">Timeout <b>{deaths.timeout}</b></span></div>
              </div>
            </section>
          </section>

          <aside className="sidebar" aria-label="Diagnosis and history">
            <section className="side-card linter-card" aria-labelledby="linter-title">
              <div className="side-heading">
                <h2 id="linter-title">Level Linter</h2>
              </div>
              {swarm.analyzing ? (
                <p className="linter-empty" role="status">Checking playtest results…</p>
              ) : diagnosisText ? (
                <>
                  <p className="diagnosis-copy">{diagnosisText}</p>
                  {proposedChanges.length > 0 && (
                    <>
                      <h3 className="patch-heading">Geometry changes</h3>
                      <ul className="patch-list">
                        {proposedChanges.map((change, index) => <li key={index}>{change}</li>)}
                      </ul>
                      <button className="apply-button" disabled={swarm.busy || swarm.running}
                        onClick={() => { soundEffects.unlock(); resetTools(); void swarm.acceptFix(); }}>
                        {swarm.busy ? "Saving version…" : `Apply Fix & Save v${currentVersion + 1}`}
                      </button>
                    </>
                  )}
                </>
              ) : (
                <p className="linter-empty">{swarm.running ? "Playtest in progress." :
                  clearCount !== undefined && clearCount >= 40 ? "No fixes suggested." : "Run the swarm to check this level."}</p>
              )}
            </section>

            <section className="side-card history-card" aria-labelledby="history-title">
              <div className="side-heading">
                <h2 id="history-title">Version History</h2>
              </div>
              {swarm.levels.length === 0 && <p className="history-loading">Loading saved versions…</p>}
              <ul className="history-list">
                {swarm.levels.map((saved) => {
                  const runs = swarm.runsByLevel[saved.id] ?? [];
                  const best = bestRun(runs);
                  const changes = diffByLevel.get(saved.id);
                  return <li key={saved.id}>
                    <button className="history-row" onClick={() => changeVersion(saved.id)} aria-pressed={saved.id === level?.id}>
                      <span className="history-version">v{saved.version}</span>
                      <span className="history-title"><strong>{saved.name}</strong><small>{runs.length ? `${runs.length} ${runs.length === 1 ? "playtest" : "playtests"}` : "No playtests yet"}</small></span>
                      {best && <span className="history-rate" title={`${best.cleared_count} of ${best.bot_count} cleared`}>{Math.round(100 * best.cleared_count / best.bot_count)}% <small>best</small></span>}
                    </button>
                    {changes && changes.length > 0 && <ul className="history-diffs" aria-label="Geometry changes">
                      {changes.map((change) => <li key={change}>{change}</li>)}
                    </ul>}
                  </li>;
                })}
              </ul>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
