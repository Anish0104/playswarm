import { PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import { computeJumpMetrics } from "@/lib/physics/jumpMetrics";
import type { BotDeathPoint, GeometryPatch, LevelEntity, PlatformPatch } from "@/types/level";
import { applyGeometryPatches, isRectangleInWorld } from "./applyPatch";

const DEATH_REASONS = ["fall", "spike", "timeout"] as const;
const CLUSTER_SIZE = 64;
const STEP_HEIGHT = 24;
const MAX_JUMP_HEIGHT = PHYSICS_CONFIG.jumpSpeed ** 2 /
  (2 * PHYSICS_CONFIG.gravityY * PHYSICS_CONFIG.gravityScale * PHYSICS_CONFIG.dtMs ** 2);

export interface DiagnosisInput {
  entities: LevelEntity[];
  clearedCount: number;
  botCount: number;
  deathPoints: BotDeathPoint[];
}

interface Diagnosis {
  diagnosisText: string;
  patches: GeometryPatch[];
}

interface DeathCluster extends BotDeathPoint {
  count: number;
}

export function summarizeDeathClusters(points: BotDeathPoint[]): DeathCluster[] {
  const bins = new Map<string, DeathCluster>();

  for (const { reason, x, y } of points) {
    const key = `${reason}:${Math.floor(x / CLUSTER_SIZE)}:${Math.floor(y / CLUSTER_SIZE)}`;
    const bin = bins.get(key);
    if (bin) {
      bin.x += x;
      bin.y += y;
      bin.count++;
    } else {
      bins.set(key, { reason, x, y, count: 1 });
    }
  }

  return [...bins.values()]
    .map((bin) => ({ ...bin, x: Math.round(bin.x / bin.count), y: Math.round(bin.y / bin.count) }))
    .sort((a, b) => b.count - a.count || a.x - b.x || a.y - b.y);
}

function openStep(entities: LevelEntity[], x: number, y: number, width: number): PlatformPatch | undefined {
  const step = { op: "INSERT_STEP_BLOCK", x, y, width, height: STEP_HEIGHT } as const;
  if (isRectangleInWorld(step) && applyGeometryPatches(entities, [step]).dbAppliedPatches?.length) return step;
}

function raisedGapStep(
  entities: LevelEntity[],
  takeoff: LevelEntity,
  landing: LevelEntity,
  fixedGapPx: number,
): PlatformPatch | undefined {
  const edge = takeoff.x + takeoff.width;
  const gap = landing.x - edge;
  const width = Math.min(Math.round(fixedGapPx * 0.85), Math.floor(gap / 2));
  if (width < PHYSICS_CONFIG.botWidth) return;

  // Leave the shorter gap next to the high wall so bots reach it on their second ascent.
  const x = edge + Math.round((gap - width) * 2 / 3);
  const y = Math.round((takeoff.y + landing.y) / 2);
  return openStep(entities, x, y, width);
}

function bridgeGap(
  entities: LevelEntity[],
  takeoff: LevelEntity,
  landing: LevelEntity,
  fixedGapPx: number,
): PlatformPatch[] {
  const edge = takeoff.x + takeoff.width;
  const gap = landing.x - edge;
  const width = Math.min(72, Math.floor(gap / 3));
  if (width < PHYSICS_CONFIG.botWidth) return [];

  const count = Math.max(1, Math.ceil((gap - fixedGapPx) / (width + fixedGapPx)));
  const spacing = (gap - count * width) / (count + 1);

  for (const offset of [0, -STEP_HEIGHT, STEP_HEIGHT, -2 * STEP_HEIGHT]) {
    const patches: PlatformPatch[] = Array.from({ length: count }, (_, i) => ({
      op: "INSERT_STEP_BLOCK",
      x: edge + spacing + i * (width + spacing),
      y: Math.min(WORLD_HEIGHT - STEP_HEIGHT, Math.max(0,
        Math.round(takeoff.y + (landing.y - takeoff.y) * ((i + 1) / (count + 1)) + offset),
      )),
      width,
      height: STEP_HEIGHT,
    }));
    if (applyGeometryPatches(entities, patches).dbAppliedPatches?.length === count) return patches;
  }

  return [];
}

function diagnoseFalls(
  entities: LevelEntity[],
  platforms: LevelEntity[],
  points: BotDeathPoint[],
  { maxReachPx, fixedGapPx }: ReturnType<typeof computeJumpMetrics>,
): Diagnosis | undefined {
  const fallPoints = points.filter(({ reason }) => reason === "fall");
  const candidates = platforms.slice(1).map((landing, i) => {
    const takeoff = platforms[i];
    const edge = takeoff.x + takeoff.width;
    const gap = landing.x - edge;
    // Fall positions are reported at the bottom of the world, after the bot has drifted right.
    const count = fallPoints.filter(({ x }) =>
      x >= edge && x <= landing.x + 3 * PHYSICS_CONFIG.botWidth,
    ).length;
    return { takeoff, landing, gap, count };
  }).filter(({ gap, count }) => count > 0 && gap > Math.round(maxReachPx * 0.85))
    .sort((a, b) => b.count - a.count || b.gap - a.gap);

  for (const { takeoff, landing, gap, count } of candidates) {
    const detail = `${count} fall ${count === 1 ? "death was" : "deaths were"} recorded near the ${gap}px gap from ${takeoff.id} to ${landing.id}. Estimated max jump reach is ${maxReachPx}px.`;
    const rise = takeoff.y - landing.y;
    if (rise >= MAX_JUMP_HEIGHT * 0.75) {
      const step = raisedGapStep(entities, takeoff, landing, fixedGapPx);
      if (step) return {
        diagnosisText: `${detail} The landing also rises ${rise}px. Add a mid-height step to split the climb into two jumps.`,
        patches: [step],
      };
    }
    const move: PlatformPatch = {
      op: "MOVE_PLATFORM",
      targetId: landing.id,
      x: takeoff.x + takeoff.width + fixedGapPx,
      y: landing.y,
    };
    const moved = applyGeometryPatches(entities, [move]).updatedEntities.find(({ id }) => id === landing.id);
    if (moved && Math.abs(moved.x - move.x) < 1e-8) {
      return { diagnosisText: `${detail} Move ${landing.id} to leave a ${fixedGapPx}px gap.`, patches: [move] };
    }

    const steps = bridgeGap(entities, takeoff, landing, fixedGapPx);
    if (steps.length) {
      return { diagnosisText: `${detail} Add ${steps.length === 1 ? "a step" : `${steps.length} steps`} to bridge the gap.`, patches: steps };
    }
  }
}

function approachPlatform(platforms: LevelEntity[], point: BotDeathPoint): LevelEntity | undefined {
  const feet = point.y + PHYSICS_CONFIG.botHeight / 2;
  let closest: LevelEntity | undefined;
  let minDistance = Infinity;

  for (const platform of platforms) {
    if (platform.x > point.x) break;
    const distance = Math.hypot(Math.max(0, point.x - platform.x - platform.width), feet - platform.y);
    if (distance < minDistance) {
      closest = platform;
      minDistance = distance;
    }
  }
  return closest;
}

function stepBeforeSpike(entities: LevelEntity[], spikeX: number, top: number): PlatformPatch | undefined {
  // Keep the front of the step within the bots' 48px spike lookahead.
  for (const width of [40, PHYSICS_CONFIG.botWidth]) {
    const x = spikeX - width - 4;
    for (const y of new Set([Math.max(0, top), Math.max(0, top - STEP_HEIGHT)])) {
      const step = openStep(entities, x, y, width);
      if (step) return step;
    }
  }
}

function diagnoseSpikes(
  entities: LevelEntity[], platforms: LevelEntity[], cluster: DeathCluster, fixedGapPx: number,
): Diagnosis | undefined {
  const spikeDistance = (spike: LevelEntity) => Math.hypot(
    cluster.x - (spike.x + spike.width / 2), cluster.y - (spike.y + spike.height / 2),
  );
  const spike = entities.filter(({ type }) => type === "spike")
    .sort((a, b) => spikeDistance(a) - spikeDistance(b))[0];
  const approach = approachPlatform(platforms, { ...cluster, x: spike?.x ?? cluster.x });
  const spikeTop = spike?.y ?? cluster.y;
  const top = Math.min(spikeTop - STEP_HEIGHT, (approach?.y ?? spikeTop) - 2 * STEP_HEIGHT);
  if (spike && approach && spike.width >= approach.width * 0.65 &&
    Math.abs(spike.y + spike.height - approach.y) <= 8) {
    const takeoff = platforms.findLast((platform) => platform.x + platform.width <= approach.x);
    if (takeoff) {
      const x = Math.max(takeoff.x + takeoff.width, approach.x - Math.round(fixedGapPx / 3));
      const bridge = openStep(entities, x, top, spike.x + spike.width - x);
      if (bridge) return {
        diagnosisText: `Spike deaths clustered near (${cluster.x}, ${cluster.y}). Add a raised landing over ${spike.id} so bots can jump across the trap.`,
        patches: [bridge],
      };
    }
  }

  const step = stepBeforeSpike(entities, spike?.x ?? cluster.x, top);
  if (step) {
    return {
      diagnosisText: `Spike deaths clustered near (${cluster.x}, ${cluster.y}). Add a raised step before ${spike?.id ?? "the cluster"} for an earlier takeoff.`,
      patches: [step],
    };
  }
}

function diagnoseTimeouts(
  entities: LevelEntity[],
  platforms: LevelEntity[],
  cluster: DeathCluster,
  fixedGapPx: number,
): Diagnosis | undefined {
  const approach = approachPlatform(platforms, cluster);
  if (!approach) return;

  const goal = entities.filter(({ type, x }) => type === "goal" && x >= cluster.x)
    .sort((a, b) => a.x - b.x)[0];
  const next = platforms.find(({ x }) => x > approach.x && x >= cluster.x && x <= (goal?.x ?? WORLD_WIDTH));
  const edge = approach.x + approach.width;
  const pathEnd = next?.x ?? goal?.x;
  const gap = pathEnd === undefined ? 0 : pathEnd - edge;
  const detail = `Bots timed out near (${cluster.x}, ${cluster.y}) on the path from ${approach.id}.`;

  if (gap > 0) {
    const extension = next ? Math.min(gap, Math.max(PHYSICS_CONFIG.botWidth, gap - fixedGapPx)) : gap;
    const widen: PlatformPatch = { op: "WIDEN_PLATFORM", targetId: approach.id, width: approach.width + extension };
    if (applyGeometryPatches(entities, [widen]).dbAppliedPatches?.length) {
      return {
        diagnosisText: `${detail} Extend ${approach.id} ${extension}px toward ${next?.id ?? "the goal"}.`,
        patches: [widen],
      };
    }

    if (next) {
      const steps = bridgeGap(entities, approach, next, fixedGapPx);
      if (steps.length) return { diagnosisText: `${detail} Bridge the path to ${next.id} with step blocks.`, patches: steps };
    }
  }

}

export function generateDeterministicDiagnosis(input: DiagnosisInput): Diagnosis {
  const { entities, clearedCount, botCount, deathPoints } = input;
  const platforms = entities.filter(({ type }) => type === "platform").sort((a, b) => a.x - b.x);
  const metrics = computeJumpMetrics();
  const clusters = summarizeDeathClusters(deathPoints);
  const counts = { fall: 0, spike: 0, timeout: 0 };
  for (const { reason, count } of clusters) counts[reason] += count;
  const reasons = DEATH_REASONS.filter((reason) => counts[reason] > 0)
    .sort((a, b) => counts[b] - counts[a]);

  for (const reason of reasons) {
    const cluster = clusters.find((cluster) => cluster.reason === reason)!;
    const diagnosis = reason === "fall"
      ? diagnoseFalls(entities, platforms, deathPoints, metrics)
      : reason === "spike"
        ? diagnoseSpikes(entities, platforms, cluster, metrics.fixedGapPx)
        : diagnoseTimeouts(entities, platforms, cluster, metrics.fixedGapPx);
    if (diagnosis) return diagnosis;
  }

  return {
    diagnosisText: `${clearedCount} of ${botCount} bots cleared. The recorded deaths did not identify a safe geometry change.`,
    patches: [],
  };
}
