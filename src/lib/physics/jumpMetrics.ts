import type { LevelEntity } from "@/types/level";
import { PHYSICS_CONFIG, WORLD_WIDTH, type PhysicsConfig } from "./constants";

export function computeJumpMetrics(cfg: PhysicsConfig = PHYSICS_CONFIG) {
  const gStep = cfg.gravityY * cfg.gravityScale * cfg.dtMs * cfg.dtMs;
  const airFrames = (2 * cfg.jumpSpeed) / gStep;
  const maxReachPx = cfg.runSpeed * airFrames;
  const demoGapPx = Math.round(maxReachPx * 1.25 + cfg.botWidth + 40);
  const fixedGapPx = Math.round(maxReachPx * 0.65);

  return { maxReachPx: Math.round(maxReachPx), demoGapPx, fixedGapPx };
}

export function buildDemoEntities(cfg: PhysicsConfig = PHYSICS_CONFIG): LevelEntity[] {
  const { maxReachPx, demoGapPx } = computeJumpMetrics(cfg);
  const gap1 = Math.round(maxReachPx * 0.45);

  const plat1: LevelEntity = {
    id: "plat_1",
    type: "platform",
    x: 40,
    y: 380,
    width: 180,
    height: 24,
  };
  const plat2: LevelEntity = {
    id: "plat_2",
    type: "platform",
    x: plat1.x + plat1.width + gap1,
    y: 360,
    width: 180,
    height: 24,
  };
  const plat3: LevelEntity = {
    id: "plat_3",
    type: "platform",
    x: plat2.x + plat2.width + demoGapPx,
    y: plat2.y,
    width: 220,
    height: 24,
  };

  const rightEdge = plat3.x + plat3.width;
  if (gap1 < 0 || demoGapPx < 0 || !Number.isFinite(rightEdge) || rightEdge > WORLD_WIDTH) {
    throw new RangeError("The calculated demo gaps do not fit in the world.");
  }

  const spawn: LevelEntity = {
    id: "spawn_1",
    type: "spawn",
    x: plat1.x + 40,
    y: plat1.y - 36,
    width: 28,
    height: 36,
  };
  const goal: LevelEntity = {
    id: "goal_1",
    type: "goal",
    x: rightEdge - 60,
    y: plat3.y - 44,
    width: 32,
    height: 44,
  };

  return [plat1, plat2, plat3, spawn, goal];
}
