import type { EntityType, LevelEntity } from "@/types/level";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";

const ENTITY_TYPES: ReadonlySet<string> = new Set<EntityType>(["platform", "spike", "spawn", "goal"]);

function pixels(amount: number): string {
  return String(Number(amount.toPrecision(12)));
}

function dimensions({ width, height }: LevelEntity): string {
  return `${pixels(width)}×${pixels(height)}`;
}

function supportsMarker(platform: LevelEntity, marker: LevelEntity): boolean {
  return platform.type === "platform" &&
    Math.abs(marker.y + marker.height - platform.y) <= 8 &&
    marker.x < platform.x + platform.width && platform.x < marker.x + marker.width;
}

export function summarizeLevelDiff(before: LevelEntity[], after: LevelEntity[]): string[] {
  const previousById = new Map(before.map((entity) => [entity.id, entity]));
  const currentById = new Map(after.map((entity) => [entity.id, entity]));
  const movedPlatforms = before.filter((platform) => {
    const current = currentById.get(platform.id);
    return platform.type === "platform" && current?.type === "platform" &&
      (current.x !== platform.x || current.y !== platform.y);
  });
  const changes: string[] = [];

  for (const entity of after) {
    const previous = previousById.get(entity.id);
    if (!previous) {
      changes.push(`Added ${entity.id} (${dimensions(entity)})`);
      continue;
    }

    if (entity.type !== previous.type) {
      changes.push(`Changed ${entity.id} from ${previous.type} to ${entity.type}`);
    }
    const dx = entity.x - previous.x;
    const dy = entity.y - previous.y;
    if (dx !== 0 || dy !== 0) {
      const carried = (entity.type === "goal" || entity.type === "spawn") &&
        entity.type === previous.type && movedPlatforms.some((platform) => {
          const current = currentById.get(platform.id);
          return current && supportsMarker(platform, previous) &&
            Math.abs(current.x - platform.x - dx) <= 1e-8 &&
            Math.abs(current.y - platform.y - dy) <= 1e-8;
        });

      if (carried) {
        changes.push(`Shifted ${entity.id} with platform`);
      } else {
        const directions: string[] = [];
        if (dx !== 0) directions.push(`${dx < 0 ? "left" : "right"} by ${pixels(Math.abs(dx))}px`);
        if (dy !== 0) directions.push(`${dy < 0 ? "up" : "down"} by ${pixels(Math.abs(dy))}px`);
        changes.push(`Moved ${entity.id} ${directions.join(" and ")}`);
      }
    }
    if (entity.width !== previous.width && entity.height === previous.height) {
      const action = entity.width > previous.width ? "Widened" : "Narrowed";
      changes.push(`${action} ${entity.id} by ${pixels(Math.abs(entity.width - previous.width))}px`);
    } else if (entity.height !== previous.height) {
      changes.push(`Resized ${entity.id} from ${dimensions(previous)} to ${dimensions(entity)}`);
    }
  }

  for (const { id } of before) {
    if (!currentById.has(id)) changes.push(`Removed ${id}`);
  }
  return changes;
}

export function exportLevelJson(name: string, entities: LevelEntity[]): string {
  return JSON.stringify({ name, entities }, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEntityType(value: unknown): value is EntityType {
  return typeof value === "string" && ENTITY_TYPES.has(value);
}

export function parseImportedLevelJson(raw: string): LevelEntity[] | null {
  let level: unknown;
  try {
    level = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(level) || typeof level.name !== "string" || !Array.isArray(level.entities)) return null;

  const entities: LevelEntity[] = [];
  const ids = new Set<string>();

  for (const candidate of level.entities as unknown[]) {
    if (!isRecord(candidate)) return null;
    const { id, type, x, y, width, height } = candidate;
    if (typeof id !== "string" || !id.trim() || ids.has(id) || !isEntityType(type) ||
      typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number" ||
      !(x >= 0 && y >= 0 && width > 0 && height > 0 && width <= WORLD_WIDTH - x && height <= WORLD_HEIGHT - y)) {
      return null;
    }

    ids.add(id);
    entities.push({ id, type, x, y, width, height });
  }

  return entities.some(({ type }) => type === "spawn") && entities.some(({ type }) => type === "goal")
    ? entities
    : null;
}
