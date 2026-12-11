"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { soundEffects } from "@/lib/audio/soundEffects";
import { applyGeometryPatches } from "@/lib/patches/applyPatch";
import { summarizeLevelDiff } from "@/lib/patches/levelDiff";
import { generateDeterministicDiagnosis, type DiagnosisInput } from "@/lib/patches/fallbackDiagnosis";
import { PHYSICS_CONFIG } from "@/lib/physics/constants";
import { buildDemoEntities } from "@/lib/physics/jumpMetrics";
import { LEVEL_PRESETS, type LevelPreset } from "@/lib/physics/presets";
import { PlaySwarmSimulation, type SimulationMode, type SimulationTelemetry } from "@/lib/physics/simulation";
import {
  createPatchedLevelVersion,
  createPresetLevel,
  ensureInitialDemoLevel,
  fetchLevelHistory,
  resetDemoLevel,
  savePlaytestRun,
} from "@/lib/supabase/levels";
import type { GeometryPatch, LevelEntity, LevelRow, PlaytestRunRow } from "@/types/level";

export const BOT_COUNT = 50;
const DEMO_ENTITIES = buildDemoEntities();
const CONTROLS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "KeyA", "KeyD", "KeyW", "Space"]);

interface Diagnosis {
  diagnosisText: string;
  patches: GeometryPatch[];
  source: "groq" | "fallback";
}

interface ActiveRun {
  level: LevelRow;
  controller: PlaySwarmSimulation;
  token: number;
  fix?: {
    patches: PlaytestRunRow["applied_patch_json"];
    diagnosisText: string;
  };
}

function swarmRandom() {
  // Use the same randomized roster for comparisons across level edits.
  let seed = 1;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

async function requestDiagnosis(input: DiagnosisInput, levelName: string): Promise<Diagnosis> {
  try {
    const response = await fetch("/api/diagnose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, levelName }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return await response.json() as Diagnosis;
  } catch {
    // The deterministic linter is also available when the browser is offline.
  }
  return { ...generateDeterministicDiagnosis(input), source: "fallback" };
}

function baseName(name: string) {
  return name.replace(/\s+v\d+$/i, "").replace(/\s+\([^)]*\)$/, "").trim().toLowerCase();
}

/** Finds the preset a level (or any of its patched descendants) was created from. */
function presetForLevel(level: LevelRow | null): LevelPreset | undefined {
  if (!level) return undefined;
  const name = baseName(level.name);
  return LEVEL_PRESETS.find((preset) => baseName(preset.name) === name);
}

function mergeRows<T extends { id: string; created_at: string }>(current: T[], incoming: T[]): T[] {
  return [...new Map([...current, ...incoming].map((row) => [row.id, row])).values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function usePlaySwarm() {
  const [level, setLevel] = useState<LevelRow | null>(null);
  const [levels, setLevels] = useState<LevelRow[]>([]);
  const [runsByLevel, setRunsByLevel] = useState<Record<string, PlaytestRunRow[]>>({});
  const [drafts, setDrafts] = useState<Record<string, LevelEntity[] | undefined>>({});
  const [mode, setMode] = useState<SimulationMode | "edit">("edit");
  const [telemetry, setTelemetry] = useState<SimulationTelemetry | null>(null);
  const [lastResults, setLastResults] = useState<Record<string, SimulationTelemetry | undefined>>({});
  const [diagnoses, setDiagnoses] = useState<Record<string, Diagnosis | undefined>>({});
  const [pendingDiagnosis, setPendingDiagnosis] = useState<Record<string, number | undefined>>({});
  const [heatmapsHidden, setHeatmapsHidden] = useState<Record<string, boolean>>({});
  const [freshLevelId, setFreshLevelId] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading level");
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [verification, setVerification] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appliedChanges, setAppliedChanges] = useState<string[]>([]);
  const [selectedPreset, setSelectedPreset] = useState<LevelPreset | null>(null);

  const operation = useRef(0);
  const active = useRef<ActiveRun | null>(null);
  const latestSwarm = useRef(new Map<string, number>());
  const keys = useRef(new Set<string>());

  const levelId = level?.id ?? "";
  const draft = drafts[levelId];
  const entities = draft ?? level?.entities_json ?? DEMO_ENTITIES;
  const recordedRun = !draft && freshLevelId !== levelId ? runsByLevel[levelId]?.[0] : undefined;
  const visibleTelemetry = mode === "edit" ? lastResults[levelId] ?? null : telemetry;
  const deathPoints = heatmapsHidden[levelId] ? [] : visibleTelemetry?.deathPoints ?? recordedRun?.death_points_json ?? [];

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      const current = await ensureInitialDemoLevel(DEMO_ENTITIES);
      if (cancelled) return;
      setLevel(current);
      setLevels((previous) => mergeRows(previous, [current]));
      setStatus("Ready");

      const history = await fetchLevelHistory();
      if (cancelled) return;
      setLevels((previous) => mergeRows(previous, history.levels));
      setRunsByLevel((previous) => {
        const merged = { ...previous };
        for (const [id, runs] of Object.entries(history.runsByLevel)) {
          merged[id] = mergeRows(merged[id] ?? [], runs);
        }
        return merged;
      });
    }
    void initialize();
    return () => { cancelled = true; };
  }, []);

  const finish = useEffectEvent(async (run: ActiveRun, result: SimulationTelemetry) => {
    const { level: tested, controller, token, fix } = run;
    setRunning(false);
    if (controller.mode === "manual") {
      setStatus(result.clearedCount ? "Goal reached" : "Player down");
      return;
    }

    setLastResults((previous) => ({ ...previous, [tested.id]: result }));
    const needsDiagnosis = result.clearedCount < 40;
    setStatus(needsDiagnosis ? "Analyzing" : "Complete");
    if (needsDiagnosis) setPendingDiagnosis((previous) => ({ ...previous, [tested.id]: token }));

    const diagnosis = needsDiagnosis ? await requestDiagnosis({
      entities: tested.entities_json,
      clearedCount: result.clearedCount,
      botCount: BOT_COUNT,
      deathPoints: result.deathPoints,
    }, tested.name) : undefined;

    if (latestSwarm.current.get(tested.id) === token && diagnosis) {
      setDiagnoses((previous) => ({ ...previous, [tested.id]: diagnosis }));
    }
    setPendingDiagnosis((previous) => previous[tested.id] === token
      ? { ...previous, [tested.id]: undefined }
      : previous,
    );

    const saved = await savePlaytestRun({
      levelId: tested.id,
      botCount: BOT_COUNT,
      clearedCount: result.clearedCount,
      deathPoints: result.deathPoints,
      diagnosisText: diagnosis?.diagnosisText ?? fix?.diagnosisText,
      appliedPatchJson: fix?.patches,
    });
    if (saved) setRunsByLevel((previous) => ({
      ...previous,
      [tested.id]: mergeRows(previous[tested.id] ?? [], [saved]),
    }));
    if (operation.current === token) setStatus("Complete");
  });

  useEffect(() => {
    let frame = 0;
    let previousTime = 0;
    let elapsed = 0;
    let tracked: ActiveRun | null = null;

    function animate(now: number) {
      const run = active.current;
      if (run !== tracked) {
        elapsed = 0;
        tracked = run;
        previousTime = now;
      }
      if (run) {
        elapsed += Math.min(now - previousTime, 100);
        let progressed = false;
        while (elapsed >= PHYSICS_CONFIG.dtMs) {
          run.controller.step(keys.current);
          elapsed -= PHYSICS_CONFIG.dtMs;
          progressed = true;
        }
        if (progressed) {
          const snapshot = run.controller.getTelemetry();
          setTelemetry(snapshot);
          if (snapshot.isFinished) {
            active.current = null;
            void finish(run, snapshot);
          }
        }
      }
      previousTime = now;
      frame = requestAnimationFrame(animate);
    }

    function keyDown(event: KeyboardEvent) {
      if (active.current?.controller.mode !== "manual" || !CONTROLS.has(event.code) ||
        event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      keys.current.add(event.code);
    }
    const keyUp = (event: KeyboardEvent) => keys.current.delete(event.code);
    const blur = () => keys.current.clear();
    frame = requestAnimationFrame(animate);
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
    };
  }, []);

  function stop() {
    active.current = null;
    keys.current.clear();
    setRunning(false);
    setBusy(false);
    setError(null);
    return ++operation.current;
  }

  function enterEdit() {
    stop();
    setMode("edit");
    setVerification(false);
    setStatus("Ready");
  }

  function selectLevel(next: LevelRow) {
    enterEdit();
    setLevel(next);
    setTelemetry(null);
    setFreshLevelId(null);
  }

  function edit(next: LevelEntity[]) {
    if (!level) return;
    setError(null);
    setAppliedChanges([]);
    setDrafts((previous) => ({ ...previous, [level.id]: next }));
    setLastResults((previous) => ({ ...previous, [level.id]: undefined }));
    setDiagnoses((previous) => ({ ...previous, [level.id]: undefined }));
    latestSwarm.current.delete(level.id);
  }

  function begin(tested: LevelRow, nextMode: SimulationMode, token: number, fix?: ActiveRun["fix"]) {
    const controller = new PlaySwarmSimulation(tested.entities_json, nextMode, swarmRandom());
    active.current = { level: tested, controller, token, fix };
    setMode(nextMode);
    setTelemetry(controller.getTelemetry());
    setStatus(fix ? "Verifying" : nextMode === "swarm" ? "Running" : "Playing");
    setVerification(Boolean(fix));
    setRunning(true);
    setFreshLevelId(null);
    setHeatmapsHidden((previous) => ({ ...previous, [tested.id]: false }));
    if (nextMode === "swarm") {
      latestSwarm.current.set(tested.id, token);
      setDiagnoses((previous) => ({ ...previous, [tested.id]: undefined }));
      setPendingDiagnosis((previous) => ({ ...previous, [tested.id]: undefined }));
    }
  }

  async function play(nextMode: SimulationMode) {
    if (!level) return;
    if (!entities.some(({ type }) => type === "spawn")) {
      setError("Place a spawn marker before starting a playtest.");
      return;
    }
    const token = stop();
    if (nextMode === "swarm" && draft) {
      setBusy(true);
      setStatus("Saving");
      const saved = await createPatchedLevelVersion(level, draft);
      setLevels((previous) => mergeRows(previous, [saved]));
      if (operation.current !== token) return;
      setDrafts((previous) => ({ ...previous, [level.id]: undefined }));
      setLevel(saved);
      setBusy(false);
      begin(saved, nextMode, token);
      return;
    }
    begin({ ...level, entities_json: entities }, nextMode, token);
  }

  async function acceptFix() {
    const diagnosis = diagnoses[levelId];
    if (!diagnosis || !level) return;
    const { updatedEntities, dbAppliedPatches } = applyGeometryPatches(entities, diagnosis.patches);
    if (!dbAppliedPatches?.length || !updatedEntities.some(({ type }) => type === "spawn")) {
      setError("The proposed fix cannot be applied to this level.");
      return;
    }
    const changes = summarizeLevelDiff(entities, updatedEntities);
    const token = stop();
    setBusy(true);
    setStatus("Applying fix");
    const saved = await createPatchedLevelVersion(level, updatedEntities);
    setLevels((previous) => mergeRows(previous, [saved]));
    if (operation.current !== token) return;
    setDrafts((previous) => ({ ...previous, [level.id]: undefined }));
    setAppliedChanges((previous) => [...previous, ...changes]);
    setLevel(saved);
    setBusy(false);
    soundEffects.playPatchApplied();
    begin(saved, "swarm", token, { patches: dbAppliedPatches, diagnosisText: diagnosis.diagnosisText });
  }

  async function openFreshLevel(load: () => Promise<LevelRow>, loadingStatus: string) {
    const token = stop();
    setBusy(true);
    setStatus(loadingStatus);
    const fresh = await load();
    setLevels((previous) => mergeRows(previous, [fresh]));
    if (operation.current !== token) return;
    setDrafts((previous) => ({ ...previous, [fresh.id]: undefined }));
    setLastResults((previous) => ({ ...previous, [fresh.id]: undefined }));
    setDiagnoses((previous) => ({ ...previous, [fresh.id]: undefined }));
    setHeatmapsHidden((previous) => ({ ...previous, [fresh.id]: true }));
    setPendingDiagnosis((previous) => ({ ...previous, [fresh.id]: undefined }));
    latestSwarm.current.delete(fresh.id);
    setAppliedChanges([]);
    selectLevel(fresh);
    setFreshLevelId(fresh.id);
  }

  function loadPreset(preset: LevelPreset) {
    setSelectedPreset(preset);
    return openFreshLevel(() => createPresetLevel(preset.name, preset.entities), "Loading preset");
  }

  function reset() {
    // Restore the original geometry of the preset this level came from, not a parent level.
    const preset = selectedPreset ?? presetForLevel(level);
    if (!preset || preset.id === "broken-chasm") {
      return openFreshLevel(() => resetDemoLevel(DEMO_ENTITIES), "Restoring level");
    }
    return openFreshLevel(() => createPresetLevel(preset.name, preset.entities), "Restoring level");
  }

  return {
    level, levels, entities, runsByLevel, mode, telemetry: visibleTelemetry, recordedRun, deathPoints,
    diagnosis: diagnoses[levelId], analyzing: pendingDiagnosis[levelId] !== undefined,
    status, running, busy, verification, error, hasDraft: Boolean(draft), appliedChanges,
    play, edit, enterEdit, acceptFix, selectLevel, loadPreset, reset,
    clearHeatmap: () => setHeatmapsHidden((previous) => ({ ...previous, [levelId]: true })),
  };
}
