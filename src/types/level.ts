export type EntityType = "platform" | "spike" | "spawn" | "goal";

export interface LevelEntity {
  id: string;
  type: EntityType;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BotDeathReason = "spike" | "fall" | "timeout";

export interface BotDeathPoint {
  x: number;
  y: number;
  reason: BotDeathReason;
}

export type AppliedGeometryPatch =
  | { op: "add"; entity: LevelEntity }
  | {
      op: "update";
      entityId: string;
      changes: Partial<Pick<LevelEntity, "x" | "y" | "width" | "height">>;
    }
  | { op: "remove"; entityId: string };

export type PlatformPatch =
  | { op: "MOVE_PLATFORM"; targetId: string; x: number; y: number }
  | { op: "WIDEN_PLATFORM"; targetId: string; width: number }
  | { op: "INSERT_STEP_BLOCK"; x: number; y: number; width: number; height: number };

export type GeometryPatch = AppliedGeometryPatch | PlatformPatch;

export interface LevelRow {
  id: string;
  user_id: string;
  parent_level_id: string | null;
  version: number;
  name: string;
  entities_json: LevelEntity[];
  created_at: string;
}

export interface PlaytestRunRow {
  id: string;
  user_id: string;
  level_id: string;
  bot_count: number;
  cleared_count: number;
  death_points_json: BotDeathPoint[];
  diagnosis_text: string | null;
  applied_patch_json: AppliedGeometryPatch[] | null;
  created_at: string;
}
