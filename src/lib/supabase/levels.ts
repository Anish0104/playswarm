import type { BotDeathPoint, LevelEntity, LevelRow, PlaytestRunRow } from "@/types/level";

const STORAGE_KEY = "playswarm.history.v1";
const DEMO_NAME = "Broken Chasm v1";
const QUERY_TIMEOUT_MS = 4_000;
const RECENT_LEVELS = 30;

interface LevelHistory {
  levels: LevelRow[];
  runsByLevel: Record<string, PlaytestRunRow[]>;
}

interface PlaytestParams {
  levelId: string;
  botCount: number;
  clearedCount: number;
  deathPoints: BotDeathPoint[];
  diagnosisText?: string | null;
  appliedPatchJson?: PlaytestRunRow["applied_patch_json"];
}

type LevelInsert = Pick<LevelRow, "name" | "version" | "parent_level_id" | "entities_json">;

let memory: LevelHistory = { levels: [], runsByLevel: {} };
let storageLoaded = false;
let initialLevel: Promise<LevelRow> | undefined;

function newestFirst<T extends { id: string; created_at: string }>(rows: T[]): T[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function readHistory(): LevelHistory {
  if (storageLoaded) return memory;
  storageLoaded = true;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<LevelHistory> | null;
      if (Array.isArray(parsed?.levels) && parsed.runsByLevel) {
        memory = { levels: parsed.levels, runsByLevel: parsed.runsByLevel };
      }
    }
  } catch {
    // Keep the session usable when storage is unavailable.
  }
  return memory;
}

function remember(levels: LevelRow[], runs: PlaytestRunRow[] = []): LevelHistory {
  const current = readHistory();
  const runsByLevel = { ...current.runsByLevel };
  for (const run of runs) {
    runsByLevel[run.level_id] = newestFirst([...(runsByLevel[run.level_id] ?? []), run]);
  }
  memory = { levels: newestFirst([...current.levels, ...levels]), runsByLevel };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // The in-memory copy still serves the current session.
  }
  return memory;
}

async function database() {
  const { supabase, ensureAnonSession } = await import("./client");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error("Supabase authentication timed out.")), QUERY_TIMEOUT_MS);
  });
  const session = await Promise.race([ensureAnonSession(), deadline]).finally(() => clearTimeout(timeout));
  return { supabase, userId: session.user.id };
}

function localId() {
  return `local-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function localLevel(row: LevelInsert): LevelRow {
  const level = { ...row, id: localId(), user_id: "local", created_at: new Date().toISOString() };
  remember([level]);
  return level;
}

async function insertLevel(row: LevelInsert, connection: Awaited<ReturnType<typeof database>>) {
  const { data, error } = await connection.supabase.from("levels")
    .insert({ ...row, user_id: connection.userId })
    .select().abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS)).single<LevelRow>();
  if (error || !data) throw error ?? new Error("Level insert returned no row.");
  remember([data]);
  return data;
}

function demoLevel(entities: LevelEntity[]): LevelInsert {
  return { name: DEMO_NAME, version: 1, parent_level_id: null, entities_json: entities };
}

export function ensureInitialDemoLevel(demoEntities: LevelEntity[]): Promise<LevelRow> {
  initialLevel ??= loadInitialLevel(demoEntities).finally(() => { initialLevel = undefined; });
  return initialLevel;
}

async function loadInitialLevel(entities: LevelEntity[]): Promise<LevelRow> {
  try {
    const connection = await database();
    const { data, error } = await connection.supabase.from("levels").select()
      .eq("user_id", connection.userId).order("created_at", { ascending: false }).limit(1)
      .abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS)).maybeSingle<LevelRow>();
    if (error) throw error;
    if (!data) return await insertLevel(demoLevel(entities), connection);
    remember([data]);
    return data;
  } catch {
    return readHistory().levels[0] ?? localLevel(demoLevel(entities));
  }
}

export async function resetDemoLevel(entities: LevelEntity[]): Promise<LevelRow> {
  const original = readHistory().levels.find((level) =>
    level.name === DEMO_NAME && level.version === 1 && level.parent_level_id === null &&
    level.entities_json.length === entities.length && entities.every((entity, index) => {
      const stored = level.entities_json[index];
      return stored.id === entity.id && stored.type === entity.type && stored.x === entity.x &&
        stored.y === entity.y && stored.width === entity.width && stored.height === entity.height;
    }),
  );
  if (original) return original;
  return createPresetLevel("Broken Chasm", entities);
}

export async function createPresetLevel(name: string, entities: LevelEntity[]): Promise<LevelRow> {
  const row = { ...demoLevel(entities), name: `${name} v1` };
  try {
    return await insertLevel(row, await database());
  } catch {
    return localLevel(row);
  }
}

export async function savePlaytestRun(params: PlaytestParams): Promise<PlaytestRunRow | null> {
  const row = {
    level_id: params.levelId,
    bot_count: params.botCount,
    cleared_count: params.clearedCount,
    death_points_json: params.deathPoints,
    diagnosis_text: params.diagnosisText ?? null,
    applied_patch_json: params.appliedPatchJson ?? null,
  };
  if (!row.level_id.startsWith("local-")) {
    try {
      const { supabase, userId } = await database();
      const { data, error } = await supabase.from("playtest_runs").insert({ ...row, user_id: userId })
        .select().abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS)).single<PlaytestRunRow>();
      if (error || !data) throw error ?? new Error("Playtest insert returned no row.");
      remember([], [data]);
      return data;
    } catch {
      // Preserve the finished run on this device if the insert cannot complete.
    }
  }
  const localRun = { ...row, id: localId(), user_id: "local", created_at: new Date().toISOString() };
  remember([], [localRun]);
  return localRun;
}

export async function createPatchedLevelVersion(
  parentLevel: LevelRow,
  updatedEntities: LevelEntity[],
): Promise<LevelRow> {
  const version = parentLevel.version + 1;
  const row = {
    parent_level_id: parentLevel.id,
    version,
    name: `${parentLevel.name.replace(/\s+v\d+$/i, "")} v${version}`,
    entities_json: updatedEntities,
  };
  if (!parentLevel.id.startsWith("local-")) {
    try {
      return await insertLevel(row, await database());
    } catch {
      // Preserve the version and its parent locally.
    }
  }
  return localLevel(row);
}

export async function fetchLevelHistory(): Promise<LevelHistory> {
  try {
    const { supabase, userId } = await database();
    const { data: levels, error } = await supabase.from("levels").select()
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(RECENT_LEVELS)
      .abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS)).returns<LevelRow[]>();
    if (error || !levels) throw error ?? new Error("Could not read levels.");
    if (levels.length === 0) return remember([]);

    const { data: runs } = await supabase.from("playtest_runs").select()
      .eq("user_id", userId).in("level_id", levels.map(({ id }) => id))
      .order("created_at", { ascending: false }).abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS))
      .returns<PlaytestRunRow[]>();
    return remember(levels, runs ?? []);
  } catch {
    return readHistory();
  }
}
