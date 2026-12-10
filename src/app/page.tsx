"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import LevelCanvas, { type EditorTool } from "@/components/LevelCanvas";
import { soundEffects } from "@/lib/audio/soundEffects";
import { exportLevelJson, summarizeLevelDiff } from "@/lib/patches/levelDiff";
import { computeJumpMetrics } from "@/lib/physics/jumpMetrics";
import { LEVEL_PRESETS } from "@/lib/physics/presets";
import { BOT_COUNT, usePlaySwarm } from "@/lib/usePlaySwarm";
import type { GeometryPatch, LevelEntity, PlaytestRunRow } from "@/types/level";

const { maxReachPx } = computeJumpMetrics();
const getServerMuted = () => false;
const TOOLS: { id: EditorTool; label: string; icon: string; hint: string }[] = [
  { id: "select", label: "Select/Move", icon: "↖", hint: "Drag an entity to move it. Use the edge handles to resize." },
  { id: "platform", label: "Add Platform", icon: "▰", hint: "Drag on the grid to draw a platform." },
  { id: "spike", label: "Add Spike", icon: "▲", hint: "Drag on the grid to draw a row of spikes." },
  { id: "spawn", label: "Move Spawn", icon: "◎", hint: "Click where the spawn pad should sit." },
  { id: "goal", label: "Move Goal", icon: "⚑", hint: "Click where the goal portal should sit." },
];

function patchDescription(patch: GeometryPatch, entities: LevelEntity[]) {
  switch (patch.op) {
    case "MOVE_PLATFORM": {
      const target = entities.find(({ id }) => id === patch.targetId);
      const delta = target ? ` · Δ ${signed(patch.x - target.x)}, ${signed(patch.y - target.y)} px` : "";
      return { action: `Move ${patch.targetId}`, details: `To (${patch.x}, ${patch.y})${delta}` };
    }
    case "WIDEN_PLATFORM": {
      const target = entities.find(({ id }) => id === patch.targetId);
      return {
        action: `Widen ${patch.targetId}`,
        details: `${target ? `${target.width} → ` : ""}${patch.width} px wide`,
      };
    }
    case "INSERT_STEP_BLOCK":
      return { action: "Insert step block", details: `${patch.width} × ${patch.height} px at (${patch.x}, ${patch.y})` };
    case "add":
      return { action: `Add ${patch.entity.id}`, details: `${patch.entity.width} × ${patch.entity.height} px at (${patch.entity.x}, ${patch.entity.y})` };
    case "update":
      return { action: `Update ${patch.entityId}`, details: Object.entries(patch.changes).map(([key, value]) => `${key} ${value} px`).join(" · ") };
    case "remove":
      return { action: `Remove ${patch.entityId}`, details: "" };
  }
}

function signed(value: number) {
  const pixels = Math.round(value * 100) / 100;
  return pixels > 0 ? `+${pixels}` : `${pixels}`;
}

function bestRun(runs: PlaytestRunRow[]) {
  return runs.reduce<PlaytestRunRow | undefined>((best, run) => {
    if (!run.bot_count) return best;
    return !best || run.cleared_count / run.bot_count > best.cleared_count / best.bot_count ? run : best;
  }, undefined);
}

function Glyph({ children }: { children: string }) {
  return <span className="ui-glyph" aria-hidden="true">{children}</span>;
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
          <div className="brand">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
            <span>Play<span className="brand-highlight">Swarm</span></span>
          </div>
          <nav className="versions" aria-label="Level versions">
            <span className="version-label">VERSION</span>
            {(swarm.levels.length === 0) && <span className="version-pill" data-active="true">v1</span>}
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
            <button className="reset-button mute-button" aria-pressed={muted} onClick={() => {
              soundEffects.setMuted(!muted);
              if (muted) soundEffects.unlock();
            }}>{muted ? "Unmute" : "Mute"}</button>
            <button className="reset-button" disabled={!level || swarm.busy} onClick={() => { resetTools(); void swarm.reset(); }}>
              <Glyph>↺</Glyph> Reset Demo Level
            </button>
          </div>
        </div>
      </header>

      <main className="workbench">
        <div className="level-heading">
          <div>
            <p className="level-kicker">50-BOT LEVEL LINTER</p>
            <h1>{levelTitle} <span>v{currentVersion}</span></h1>
          </div>
          {level && <span className="storage-status"><i />{level.id.startsWith("local-") ? "Local workspace" : "Supabase workspace"}</span>}
        </div>

        <div className="workbench-columns">
          <section className="stage" aria-label="Level workbench">
            <div className="mode-bar" role="group" aria-label="Level mode">
              <button className="mode-button primary-button" disabled={!level || swarm.busy}
                aria-pressed={swarm.mode === "swarm"} onClick={() => { soundEffects.unlock(); void swarm.play("swarm"); }}>
                <span className="swarm-icon" aria-hidden="true">⠿</span>
                {swarm.mode === "swarm" && swarm.running ? "Restart 50 Bots" : "Run 50 Bots"}
              </button>
              <button className="mode-button" disabled={!level || swarm.busy} aria-pressed={swarm.mode === "manual"}
                onClick={() => { soundEffects.unlock(); void swarm.play("manual"); }}><Glyph>▷</Glyph> Play Myself</button>
              <button className="mode-button" disabled={!level} aria-pressed={editMode}
                onClick={() => { resetTools(); swarm.enterEdit(); }}><Glyph>⌗</Glyph> Edit Level</button>
              <label className="preset-picker">
                <span>Level Preset</span>
                <select value="" disabled={!level || swarm.busy} onChange={(event) => {
                  const preset = LEVEL_PRESETS.find(({ id }) => id === event.target.value);
                  if (!preset) return;
                  resetTools();
                  void swarm.loadPreset(preset);
                }}>
                  <option value="" disabled>Load a preset</option>
                  {LEVEL_PRESETS.map(({ id, name, description }) => (
                    <option key={id} value={id} title={description}>{presetLabel(name)}</option>
                  ))}
                </select>
              </label>
            </div>

            {swarm.error && <p className="workspace-error" role="alert">{swarm.error}</p>}

            <div className="viewport-shell">
              <div className="viewport-header">
                <h2><span className="viewport-indicator" />Level viewport</h2>
                <span>{swarm.verification && swarm.running ? "50-BOT VERIFICATION RUN" : "1280 × 640"}</span>
              </div>
              {editMode && (
                <div className="tool-bar" role="group" aria-label="Edit level tools">
                  {TOOLS.map(({ id, label, icon }) => (
                    <button key={id} className="tool-button" aria-pressed={tool === id}
                      disabled={!level || swarm.busy} onClick={() => setTool(id)}><Glyph>{icon}</Glyph>{label}</button>
                  ))}
                  <button className="tool-button delete-tool" disabled={!selected || swarm.busy} onClick={() => {
                    swarm.edit(entities.filter(({ id }) => id !== selectedId));
                    setSelectedId(null);
                  }}><Glyph>×</Glyph>Delete Selected</button>
                  <button className="tool-button" disabled={swarm.deathPoints.length === 0} onClick={swarm.clearHeatmap}>
                    <Glyph>◌</Glyph>Clear Heatmap
                  </button>
                </div>
              )}
              <div className="canvas-wrap">
                <LevelCanvas key={level?.id ?? "preview"} entities={entities} mode={swarm.mode} tool={tool}
                  selectedId={selectedId} onSelect={setSelectedId} onEdit={swarm.edit} telemetry={swarm.telemetry}
                  deathPoints={swarm.deathPoints} maxReachPx={maxReachPx} />
              </div>
              <div className="viewport-footer">
                <div className="map-legend" aria-label="Map legend">
                  <span data-item="platform">Platform</span><span data-item="spawn">Spawn</span>
                  <span data-item="goal">Goal</span><span data-item="death">Death</span>
                </div>
                <span className="viewport-note">
                  {editMode ? selected ? `${selected.id} · ${Math.round(selected.width)} × ${Math.round(selected.height)} px` : "10 px snap" :
                    swarm.mode === "manual" ? "A/D or ←/→ to move · Space/W/↑ to jump" : `${swarm.telemetry?.tick ?? 0} ticks · 60 Hz`}
                </span>
              </div>
            </div>
            {editMode && <p className="editor-hint">{swarm.hasDraft ? "Draft edits save as a new version on the next bot run." : TOOLS.find(({ id }) => id === tool)?.hint}</p>}

            <section className="telemetry" aria-label="Simulation telemetry">
              <div className="metric clear-metric"><span>Cleared</span>
                <strong>{clearCount ?? "—"} <small>/ {BOT_COUNT}</small></strong>
                {compared && <em>{parentRun.cleared_count} → {clearCount} clears</em>}
              </div>
              <div className="metric"><span>Avg Distance</span>
                <strong>{swarmTelemetry ? Math.round(swarmTelemetry.avgDistancePx) : "—"} <small>px</small></strong>
              </div>
              <div className="metric"><span>Max Jump Reach</span><strong>{maxReachPx} <small>px</small></strong></div>
              <div className="metric death-metric"><span>Deaths</span>
                <div><span className="fall-text">Fall <b>{deaths.fall}</b></span>
                  <span className="spike-text">Spike <b>{deaths.spike}</b></span>
                  <span className="timeout-text">Timeout <b>{deaths.timeout}</b></span></div>
              </div>
              <div className="metric status-metric"><span>Sim Status</span>
                <strong role="status" data-running={swarm.running || swarm.analyzing}><i />{swarm.status}</strong>
              </div>
            </section>
          </section>

          <aside className="sidebar" aria-label="Diagnosis and history">
            <section className="side-card linter-card" aria-labelledby="linter-title">
              <div className="side-heading">
                <span className="section-icon linter-icon" aria-hidden="true">✦</span>
                <h2 id="linter-title">AI Level Linter</h2>
              </div>
              {swarm.analyzing ? (
                <div className="linter-empty" role="status"><p>Analyzing the heatmap…</p><span>Checking fall clusters and reachable gaps.</span></div>
              ) : diagnosisText ? (
                <>
                  <span className="diagnosis-source">{swarm.diagnosis ? swarm.diagnosis.source === "groq" ? "Groq AI" : "Math Fallback" : "Saved diagnosis"}</span>
                  <p className="diagnosis-copy">{diagnosisText}</p>
                  {swarm.diagnosis && swarm.diagnosis.patches.length > 0 && (
                    <>
                      <h3 className="patch-heading">Proposed changes</h3>
                      <ul className="patch-list">
                        {swarm.diagnosis.patches.map((patch, index) => {
                          const { action, details } = patchDescription(patch, entities);
                          return <li key={index}><span aria-hidden="true">↳</span><div><strong>{action}</strong>{details && <small>{details}</small>}</div></li>;
                        })}
                      </ul>
                      <button className="primary-button apply-button" disabled={swarm.busy || swarm.running}
                        onClick={() => { soundEffects.unlock(); resetTools(); void swarm.acceptFix(); }}>
                        {swarm.busy ? "Saving version…" : `Accept Fix & Save v${currentVersion + 1}`} <Glyph>→</Glyph>
                      </button>
                    </>
                  )}
                </>
              ) : (
                <div className="linter-empty">
                  <div className="scan-target" aria-hidden="true"><i /><i /><i /></div>
                  <p>{swarm.running ? "Playtest in progress" : clearCount !== undefined && clearCount >= 40 ? "Clear rate target met" : "Awaiting a bot run"}</p>
                  <span>{clearCount !== undefined && clearCount >= 40
                    ? `${clearCount} of ${BOT_COUNT} bots reached the goal.`
                    : "Runs under 40 clears are diagnosed automatically."}</span>
                </div>
              )}
            </section>

            <section className="side-card history-card" aria-labelledby="history-title">
              <div className="side-heading">
                <span className="section-icon history-icon" aria-hidden="true">≡</span>
                <h2 id="history-title">Version &amp; Playtest History</h2>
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
              <div className="copy-level">
                <button className="copy-button" disabled={!level} onClick={() => void copyLevel()}>Copy Level JSON</button>
                <span className="copy-status" role="status">{copyStatus ? copyStatus.manualCopy ? "Select and copy the JSON below." : "Copied" : ""}</span>
                {copyStatus?.manualCopy && <textarea readOnly aria-label="Level JSON" value={copyStatus.manualCopy}
                  onFocus={(event) => event.currentTarget.select()} rows={5} />}
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
