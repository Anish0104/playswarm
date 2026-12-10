import type { LevelEntity } from "@/types/level";
import { buildDemoEntities, computeJumpMetrics } from "./jumpMetrics";

export interface LevelPreset {
  id: string;
  name: string;
  description: string;
  entities: LevelEntity[];
}

const { maxReachPx, demoGapPx } = computeJumpMetrics();

function platform(id: string, x: number, y: number, width: number, height = 24): LevelEntity {
  return { id, type: "platform", x, y, width, height };
}

function rightEdge(entity: LevelEntity) {
  return entity.x + entity.width;
}

function route(start: LevelEntity, middle: LevelEntity, finish: LevelEntity): LevelEntity[] {
  return [
    start,
    middle,
    finish,
    { id: "spawn_1", type: "spawn", x: start.x + 40, y: start.y - 36, width: 28, height: 36 },
    { id: "goal_1", type: "goal", x: rightEdge(finish) - 60, y: finish.y - 44, width: 32, height: 44 },
  ];
}

function spikeGauntlet(): LevelEntity[] {
  const gap = Math.round(maxReachPx * 0.55);
  const safeEdge = 16;
  const spikeHeight = 40;
  const start = platform("plat_1", 40, 400, 210);
  const middle = platform("plat_2", rightEdge(start) + gap, 320, 120);
  const finish = platform("plat_3", rightEdge(middle) + gap, 360, 240);

  return [...route(start, middle, finish), {
    id: "spike_1",
    type: "spike",
    x: middle.x + safeEdge,
    y: middle.y - spikeHeight,
    width: middle.width - safeEdge,
    height: spikeHeight,
  }];
}

function skyStaircase(): LevelEntity[] {
  const rise = 150;
  // The approach gap and the rise together put the wall outside a single jump's reach.
  const wallGap = Math.round(maxReachPx * 1.30);
  const goalGap = Math.round(maxReachPx * 0.49);
  const start = platform("plat_1", 40, 420, 210);
  const wall = platform("plat_2", rightEdge(start) + wallGap, start.y - rise, 240, rise);
  const finish = platform("plat_3", rightEdge(wall) + goalGap, wall.y, 212);

  return route(start, wall, finish);
}

export const LEVEL_PRESETS: LevelPreset[] = [
  {
    id: "broken-chasm",
    name: "Broken Chasm (Impossible Gap)",
    description: `The second gap spans ${demoGapPx} px, beyond the swarm's ${maxReachPx} px jump reach.`,
    entities: buildDemoEntities(),
  },
  {
    id: "spike-gauntlet",
    name: "Spike Gauntlet (Trap Landing)",
    description: "Both gaps are within reach. The middle platform has just 16 px of clear landing space.",
    entities: spikeGauntlet(),
  },
  {
    id: "sky-staircase",
    name: "Sky Staircase (High Wall)",
    description: "A 150 px wall waits across a chasm. An intermediate step breaks the climb into two jumps.",
    entities: skyStaircase(),
  },
];
