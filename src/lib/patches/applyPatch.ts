import { WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import type { AppliedGeometryPatch, GeometryPatch, LevelEntity, PlaytestRunRow } from "@/types/level";

const GEOMETRY_FIELDS = ["x", "y", "width", "height"] as const;
type Rectangle = Pick<LevelEntity, (typeof GEOMETRY_FIELDS)[number]>;

export function isRectangleInWorld({ x, y, width, height }: Rectangle): boolean {
  return x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= WORLD_WIDTH && y + height <= WORLD_HEIGHT;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fitInWorld(entity: LevelEntity): LevelEntity | null {
  if (!GEOMETRY_FIELDS.every((field) => Number.isFinite(entity[field])) ||
    entity.width <= 0 || entity.height <= 0) return null;

  const width = Math.min(entity.width, WORLD_WIDTH);
  const height = Math.min(entity.height, WORLD_HEIGHT);
  return {
    ...entity,
    x: clamp(entity.x, 0, WORLD_WIDTH - width),
    y: clamp(entity.y, 0, WORLD_HEIGHT - height),
    width,
    height,
  };
}

function overlapsHorizontally(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width;
}

function overlaps(a: Rectangle, b: Rectangle): boolean {
  return overlapsHorizontally(a, b) && a.y < b.y + b.height && b.y < a.y + a.height;
}

function movePlatform(
  platform: LevelEntity,
  x: number,
  y: number,
  entities: LevelEntity[],
): LevelEntity[] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [];

  const carried = entities.filter((entity) =>
    (entity.type === "goal" || entity.type === "spawn") &&
    Math.abs(entity.y + entity.height - platform.y) <= 8 &&
    overlapsHorizontally(entity, platform),
  );
  const group = [platform, ...carried];
  const bounds = group.reduce((bounds, entity) => ({
    left: Math.min(bounds.left, entity.x),
    top: Math.min(bounds.top, entity.y),
    right: Math.max(bounds.right, entity.x + entity.width),
    bottom: Math.max(bounds.bottom, entity.y + entity.height),
  }), { left: WORLD_WIDTH, top: WORLD_HEIGHT, right: 0, bottom: 0 });
  const dx = clamp(x - platform.x, -bounds.left, WORLD_WIDTH - bounds.right);
  const dy = clamp(y - platform.y, -bounds.top, WORLD_HEIGHT - bounds.bottom);
  if (dx === 0 && dy === 0) return [];

  const movedIds = new Set(group.map(({ id }) => id));
  const stationary = entities.filter(({ id }) => !movedIds.has(id));
  const moved = group.map((entity) => ({ ...entity, x: entity.x + dx, y: entity.y + dy }));
  if (moved.some((entity) => !isRectangleInWorld(entity) ||
    stationary.some((other) => overlaps(entity, other)))) return [];

  return moved;
}

function findNewStepId(entities: Map<string, LevelEntity>): string {
  let number = 1;
  while (entities.has(`step_${number}`)) number++;
  return `step_${number}`;
}

export function applyGeometryPatches(
  entities: LevelEntity[],
  patches: GeometryPatch[],
): { updatedEntities: LevelEntity[]; dbAppliedPatches: PlaytestRunRow["applied_patch_json"] } {
  const updated = new Map(entities.map((entity) => [entity.id, { ...entity }]));
  const applied: AppliedGeometryPatch[] = [];

  function save(entity: LevelEntity) {
    const previous = updated.get(entity.id);
    if (previous) {
      const changes: Partial<Rectangle> = {};
      for (const field of GEOMETRY_FIELDS) {
        if (entity[field] !== previous[field]) changes[field] = entity[field];
      }
      if (Object.keys(changes).length === 0) return;
      applied.push({ op: "update", entityId: entity.id, changes });
    } else {
      applied.push({ op: "add", entity: { ...entity } });
    }
    updated.set(entity.id, entity);
  }

  for (const patch of patches) {
    switch (patch.op) {
      case "MOVE_PLATFORM": {
        const platform = updated.get(patch.targetId);
        if (platform?.type !== "platform") break;
        for (const entity of movePlatform(platform, patch.x, patch.y, [...updated.values()])) {
          save(entity);
        }
        break;
      }
      case "WIDEN_PLATFORM": {
        const platform = updated.get(patch.targetId);
        if (platform?.type !== "platform" || !Number.isFinite(patch.width)) break;
        const width = Math.min(patch.width, WORLD_WIDTH - platform.x);
        const widened = { ...platform, width };
        if (width <= platform.width || !isRectangleInWorld(widened)) break;

        const extension = { ...widened, x: platform.x + platform.width, width: width - platform.width };
        if (![...updated.values()].some((other) => overlaps(extension, other))) save(widened);
        break;
      }
      case "INSERT_STEP_BLOCK": {
        const { x, y, width, height } = patch;
        const step = fitInWorld({ id: findNewStepId(updated), type: "platform", x, y, width, height });
        if (step && ![...updated.values()].some((other) => overlaps(step, other))) save(step);
        break;
      }
      case "add": {
        if (updated.has(patch.entity.id)) break;
        const entity = fitInWorld(patch.entity);
        if (entity) save(entity);
        break;
      }
      case "update": {
        const previous = updated.get(patch.entityId);
        if (!previous) break;
        const { x = previous.x, y = previous.y, width = previous.width, height = previous.height } = patch.changes;
        const entity = fitInWorld({ ...previous, x, y, width, height });
        if (entity) save(entity);
        break;
      }
      case "remove":
        if (updated.delete(patch.entityId)) applied.push(patch);
        break;
    }
  }

  return { updatedEntities: [...updated.values()], dbAppliedPatches: applied };
}
