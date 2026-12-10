"use client";

import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import { soundEffects } from "@/lib/audio/soundEffects";
import { clientToWorld, PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import type { SimulationTelemetry } from "@/lib/physics/simulation";
import type { BotDeathPoint, LevelEntity } from "@/types/level";
import { drawLevel, type CanvasMode } from "./drawLevel";

export type EditorTool = "select" | "platform" | "spike" | "spawn" | "goal";

interface Props {
  entities: LevelEntity[];
  mode: CanvasMode;
  tool: EditorTool;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onEdit: (entities: LevelEntity[]) => void;
  telemetry: SimulationTelemetry | null;
  deathPoints: BotDeathPoint[];
  maxReachPx: number;
}

type Point = { x: number; y: number };
type ResizeAxis = "x" | "y" | "both";
type Drag = {
  pointerId: number;
  start: Point;
} & (
  | { kind: "move"; entity: LevelEntity }
  | { kind: "resize"; entity: LevelEntity; axis: ResizeAxis }
  | { kind: "create"; entity: LevelEntity }
);

const SNAP = 10;

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(max, value));
}

function snap(value: number) {
  return Math.round(value / SNAP) * SNAP;
}

function entityId(entities: LevelEntity[], type: LevelEntity["type"]) {
  let number = 1;
  while (entities.some(({ id }) => id === `${type}_${number}`)) number++;
  return `${type}_${number}`;
}

function hitEntity(entities: LevelEntity[], { x, y }: Point) {
  return entities.findLast((entity) => x >= entity.x && x <= entity.x + entity.width &&
    y >= entity.y && y <= entity.y + entity.height);
}

function resizeHandle(entity: LevelEntity | undefined, { x, y }: Point): ResizeAxis | null {
  if (!entity || (entity.type !== "platform" && entity.type !== "spike")) return null;
  const right = Math.abs(x - entity.x - entity.width) <= 12;
  const bottom = Math.abs(y - entity.y - entity.height) <= 12;
  if (right && bottom) return "both";
  if (right && Math.abs(y - entity.y - entity.height / 2) <= 12) return "x";
  if (bottom && Math.abs(x - entity.x - entity.width / 2) <= 12) return "y";
  return null;
}

function dragPreview(drag: Drag, point: Point): LevelEntity | null {
  const { entity, start } = drag;
  if (drag.kind === "create") {
    const x = clamp(snap(point.x), WORLD_WIDTH);
    const y = clamp(snap(point.y), WORLD_HEIGHT);
    if (Math.abs(x - start.x) < SNAP || Math.abs(y - start.y) < SNAP) return null;
    return { ...entity, x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
  }

  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null;
  if (drag.kind === "resize") {
    return {
      ...entity,
      width: drag.axis === "y" ? entity.width : clamp(Math.max(SNAP, snap(entity.width + dx)), WORLD_WIDTH - entity.x),
      height: drag.axis === "x" ? entity.height : clamp(Math.max(SNAP, snap(entity.height + dy)), WORLD_HEIGHT - entity.y),
    };
  }

  return {
    ...entity,
    x: clamp(snap(entity.x + dx), WORLD_WIDTH - entity.width),
    y: clamp(snap(entity.y + dy), WORLD_HEIGHT - entity.height),
  };
}

export default function LevelCanvas({
  entities, mode, tool, selectedId, onSelect, onEdit, telemetry, deathPoints, maxReachPx,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const facing = useRef(1);
  const previousTelemetry = useRef<SimulationTelemetry | null>(null);
  const [preview, setPreview] = useState<LevelEntity | null>(null);
  const [hover, setHover] = useState<{ id: string | null; cursor: string }>({ id: null, cursor: "default" });

  const paint = useEffectEvent((ctx: CanvasRenderingContext2D, now: number) => {
    const { vx = 0 } = telemetry?.activePositions[0] ?? {};
    if (mode === "manual" && vx !== 0) facing.current = Math.sign(vx);
    const sceneEntities = preview && mode === "edit"
      ? [...entities.filter(({ id }) => id !== preview.id), preview]
      : entities;
    drawLevel(ctx, {
      entities: sceneEntities, mode, selectedId, hoveredId: hover.id, telemetry, deathPoints, maxReachPx,
      facing: facing.current,
    }, now);
  });

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const ctx = context;
    let frame = 0;
    let last = -Infinity;
    function animate(now: number) {
      if (now - last >= 1000 / 60 - 1) {
        paint(ctx, now);
        last = now;
      }
      frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const previous = previousTelemetry.current;
    previousTelemetry.current = mode === "edit" ? null : telemetry;
    if (mode === "edit" || !previous || !telemetry || telemetry.tick <= previous.tick || soundEffects.isMuted()) return;

    const death = telemetry.deathPoints[previous.deathPoints.length];
    if (death) soundEffects.playDeath(death.reason);
    if (telemetry.clearedCount > previous.clearedCount) soundEffects.playClear();

    const grounded = new Set(previous.activePositions.filter((character) => character.grounded).map(({ id }) => id));
    if (telemetry.activePositions.some(({ id, vy }) => grounded.has(id) && vy < -PHYSICS_CONFIG.jumpSpeed / 2)) {
      soundEffects.playJump();
    }
  }, [mode, telemetry]);

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (mode !== "edit" || event.button !== 0 || drag.current) return;
    const point = clientToWorld(event.clientX, event.clientY, event.currentTarget);
    const hit = hitEntity(entities, point);

    if (tool === "spawn" || tool === "goal") {
      const marker = entities.find(({ type }) => type === tool);
      const width = marker?.width ?? (tool === "spawn" ? 28 : 32);
      const height = marker?.height ?? (tool === "spawn" ? 36 : 44);
      const updated = {
        id: marker?.id ?? entityId(entities, tool),
        type: tool,
        x: clamp(snap(point.x - width / 2), WORLD_WIDTH - width),
        y: clamp(snap(point.y) - height, WORLD_HEIGHT - height),
        width,
        height,
      };
      onEdit(marker ? entities.map((entity) => entity.id === marker.id ? updated : entity) : [...entities, updated]);
      onSelect(updated.id);
      return;
    }

    if (tool === "select") {
      const selected = entities.find(({ id }) => id === selectedId);
      const axis = resizeHandle(selected, point);
      if (axis && selected) {
        drag.current = { kind: "resize", entity: selected, axis, start: point, pointerId: event.pointerId };
      } else {
        onSelect(hit?.id ?? null);
        if (hit) drag.current = { kind: "move", entity: hit, start: point, pointerId: event.pointerId };
      }
    } else if (!hit) {
      const start = { x: clamp(snap(point.x), WORLD_WIDTH), y: clamp(snap(point.y), WORLD_HEIGHT) };
      const entity = { ...start, id: entityId(entities, tool), type: tool, width: 0, height: 0 };
      drag.current = { kind: "create", entity, start, pointerId: event.pointerId };
      onSelect(null);
    }

    if (drag.current) {
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    }
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (mode !== "edit") return;
    const point = clientToWorld(event.clientX, event.clientY, event.currentTarget);
    const current = drag.current;
    if (current?.pointerId === event.pointerId) {
      setPreview(dragPreview(current, point));
      return;
    }

    const hit = hitEntity(entities, point);
    const axis = tool === "select" ? resizeHandle(entities.find(({ id }) => id === selectedId), point) : null;
    const cursor = axis === "both" ? "nwse-resize" : axis === "x" ? "ew-resize" : axis === "y" ? "ns-resize"
      : tool !== "select" ? "crosshair" : hit ? "grab" : "default";
    setHover({ id: hit?.id ?? null, cursor });
  }

  function end(event: PointerEvent<HTMLCanvasElement>, commit: boolean) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setPreview(null);
    if (!commit || mode !== "edit") return;
    const updated = dragPreview(current, clientToWorld(event.clientX, event.clientY, event.currentTarget));
    if (!updated) return;
    onEdit(current.kind === "create" ? [...entities, updated] : entities.map((entity) =>
      entity.id === updated.id ? updated : entity,
    ));
    onSelect(updated.id);
  }

  return (
    <canvas
      ref={canvas}
      width={WORLD_WIDTH}
      height={WORLD_HEIGHT}
      className="w-full aspect-[2/1] rounded-xl border border-slate-800 bg-slate-950 shadow-2xl"
      style={{ cursor: mode === "edit" ? hover.cursor : "default", touchAction: mode === "edit" ? "none" : "auto" }}
      aria-label="PlaySwarm level viewport"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => end(event, true)}
      onPointerCancel={(event) => end(event, false)}
      onLostPointerCapture={(event) => end(event, false)}
      onPointerLeave={() => setHover({ id: null, cursor: "default" })}
    />
  );
}
