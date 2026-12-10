import { Bodies, Body, Composite, Engine, Events, type IEventCollision } from "matter-js";
import type { BotDeathPoint, BotDeathReason, LevelEntity } from "@/types/level";
import { PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "./constants";

const SWARM_SIZE = 50;
const SWARM_TICK_LIMIT = 900;
const SPIKE_LOOKAHEAD_PX = 48;

export type SimulationMode = "manual" | "swarm";

export interface CharacterPosition {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
}

export interface SimulationTelemetry {
  clearedCount: number;
  deathPoints: BotDeathPoint[];
  avgDistancePx: number;
  tick: number;
  isFinished: boolean;
  activePositions: CharacterPosition[];
}

interface Character {
  id: string;
  body: Body;
  runSpeed: number;
  jumpSpeed: number;
  edgeTriggerPx: number;
  groundRight: number | null;
  contact: "spike" | "goal" | null;
  furthestDistancePx: number;
}

export class PlaySwarmSimulation {
  private readonly engine = Engine.create({
    gravity: { x: 0, y: PHYSICS_CONFIG.gravityY, scale: PHYSICS_CONFIG.gravityScale },
  });
  private readonly characters = new Map<number, Character>();
  private readonly spikes: Body[] = [];
  private readonly spawnX: number;
  private readonly characterCount: number;
  private readonly deathPoints: BotDeathPoint[] = [];
  private clearedCount = 0;
  private completedDistancePx = 0;
  private tick = 0;
  private manualJumpUsed = false;

  constructor(
    entities: readonly LevelEntity[],
    readonly mode: SimulationMode,
    random: () => number = Math.random,
  ) {
    const spawn = entities.find((entity) => entity.type === "spawn");
    if (!spawn) {
      throw new Error("A spawn entity is required to start the simulation.");
    }

    for (const { type, x, y, width, height } of entities) {
      if (type === "spawn") continue;

      const body = Bodies.rectangle(x + width / 2, y + height / 2, width, height, {
        label: type,
        isStatic: true,
        isSensor: type !== "platform",
      });
      Composite.add(this.engine.world, body);
      if (type === "spike") this.spikes.push(body);
    }

    const isSwarm = mode === "swarm";
    const { botWidth, botHeight, runSpeed, jumpSpeed } = PHYSICS_CONFIG;
    this.spawnX = spawn.x + spawn.width / 2;
    const spawnY = spawn.y + spawn.height / 2;
    this.characterCount = isSwarm ? SWARM_SIZE : 1;

    for (let i = 0; i < this.characterCount; i++) {
      const body = Bodies.rectangle(this.spawnX, spawnY, botWidth, botHeight, {
        frictionAir: 0,
        friction: 0,
        frictionStatic: 0,
        inertia: Infinity,
        collisionFilter: { group: isSwarm ? -1 : 0 },
      });
      Composite.add(this.engine.world, body);
      this.characters.set(body.id, {
        id: isSwarm ? `bot_${i + 1}` : "player",
        body,
        runSpeed: isSwarm ? runSpeed * (1 + (2 * random() - 1) * 0.12) : runSpeed,
        jumpSpeed: isSwarm ? jumpSpeed * (1 + (2 * random() - 1) * 0.08) : jumpSpeed,
        edgeTriggerPx: isSwarm ? 2 + random() * 26 : 0,
        groundRight: null,
        contact: null,
        furthestDistancePx: 0,
      });
    }

    const recordContacts = (event: IEventCollision<Engine>) => this.recordContacts(event);
    Events.on(this.engine, "collisionStart", recordContacts);
    Events.on(this.engine, "collisionActive", recordContacts);
  }

  /** Advances one 60 Hz tick. Pass the held KeyboardEvent.code values in manual mode. */
  step(pressedKeys?: ReadonlySet<string>): void {
    if (this.characters.size === 0) return;

    const isSwarm = this.mode === "swarm";
    const left = pressedKeys?.has("ArrowLeft") || pressedKeys?.has("KeyA");
    const right = pressedKeys?.has("ArrowRight") || pressedKeys?.has("KeyD");
    const jumpHeld =
      pressedKeys?.has("Space") || pressedKeys?.has("KeyW") || pressedKeys?.has("ArrowUp");
    const direction = isSwarm ? 1 : (right ? 1 : 0) - (left ? 1 : 0);
    if (!jumpHeld) this.manualJumpUsed = false;

    for (const character of this.characters.values()) {
      const { body, groundRight, runSpeed, jumpSpeed, edgeTriggerPx } = character;
      const shouldJump = groundRight !== null && (
        isSwarm
          ? groundRight - body.position.x <= edgeTriggerPx || this.hasSpikeAhead(body)
          : jumpHeld && !this.manualJumpUsed
      );
      if (shouldJump && !isSwarm) this.manualJumpUsed = true;

      Body.setVelocity(body, {
        x: direction * runSpeed,
        y: shouldJump ? -jumpSpeed : body.velocity.y,
      });
      character.groundRight = null;
      character.contact = null;
    }

    Engine.update(this.engine, PHYSICS_CONFIG.dtMs);
    this.tick++;

    for (const character of this.characters.values()) {
      const { x, y } = character.body.position;
      character.furthestDistancePx = Math.max(character.furthestDistancePx, x - this.spawnX);

      if (character.contact === "spike") {
        this.finishCharacter(character, "spike");
      } else if (character.contact === "goal") {
        this.finishCharacter(character, "cleared");
      } else if (y > WORLD_HEIGHT + 20) {
        this.finishCharacter(character, "fall");
      } else if (isSwarm && this.tick >= SWARM_TICK_LIMIT) {
        this.finishCharacter(character, "timeout");
      }
    }
  }

  getTelemetry(): SimulationTelemetry {
    let totalDistancePx = this.completedDistancePx;
    const activePositions: SimulationTelemetry["activePositions"] = [];

    for (const { id, body, furthestDistancePx, groundRight } of this.characters.values()) {
      totalDistancePx += furthestDistancePx;
      activePositions.push({
        id,
        x: body.position.x,
        y: body.position.y,
        vx: body.velocity.x,
        vy: body.velocity.y,
        grounded: groundRight !== null,
      });
    }

    return {
      clearedCount: this.clearedCount,
      deathPoints: this.deathPoints.map((point) => ({ ...point })),
      avgDistancePx: totalDistancePx / this.characterCount,
      tick: this.tick,
      isFinished: this.characters.size === 0,
      activePositions,
    };
  }

  private hasSpikeAhead(body: Body): boolean {
    const front = body.position.x + PHYSICS_CONFIG.botWidth / 2;
    const top = body.position.y - PHYSICS_CONFIG.botHeight / 2;
    const bottom = body.position.y + PHYSICS_CONFIG.botHeight / 2;

    return this.spikes.some(({ bounds: { min, max } }) => {
      const distance = min.x - front;
      return distance >= 0 && distance <= SPIKE_LOOKAHEAD_PX && min.y < bottom && max.y > top;
    });
  }

  private recordContacts({ pairs }: IEventCollision<Engine>): void {
    for (const { collision: { bodyA, bodyB, normal } } of pairs) {
      const characterA = this.characters.get(bodyA.id);
      const character = characterA ?? this.characters.get(bodyB.id);
      if (!character) continue;

      const terrain = characterA ? bodyB : bodyA;
      if (terrain.label === "spike") {
        character.contact = "spike";
      } else if (terrain.label === "goal") {
        character.contact ??= "goal";
      } else if (terrain.label === "platform") {
        // Orient the collision normal toward the character to detect top contacts.
        const normalY = characterA ? normal.y : -normal.y;
        if (normalY < -0.5) {
          character.groundRight = Math.max(character.groundRight ?? -Infinity, terrain.bounds.max.x);
        }
      }
    }
  }

  private finishCharacter(character: Character, outcome: BotDeathReason | "cleared"): void {
    const { x, y } = character.body.position;
    if (outcome === "cleared") {
      this.clearedCount++;
    } else if (outcome === "fall") {
      this.deathPoints.push({
        x: Math.max(10, Math.min(WORLD_WIDTH - 10, x)),
        y: WORLD_HEIGHT - 10,
        reason: outcome,
      });
    } else {
      this.deathPoints.push({ x, y, reason: outcome });
    }

    this.completedDistancePx += character.furthestDistancePx;
    this.characters.delete(character.body.id);
    Composite.remove(this.engine.world, character.body);
  }
}
