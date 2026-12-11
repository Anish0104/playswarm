"use client";

import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import { soundEffects } from "@/lib/audio/soundEffects";
import { PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import type { SimulationTelemetry } from "@/lib/physics/simulation";
import type { BotDeathPoint, LevelEntity } from "@/types/level";
import { drawLevel, type CanvasMode } from "./drawLevel";

export type EditorTool = "select" | "platform" | "spike" | "spawn" | "goal";

interface Props {
  theme?: "dark" | "light";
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
type CanvasPoint = Point & { scaleX: number; scaleY: number };
type ResizeAxis = "x" | "y" | "both";
type Drag = {
  pointerId: number;
  start: Point;
  tool: EditorTool;
} & (
  | { kind: "move"; entity: LevelEntity }
  | { kind: "resize"; entity: LevelEntity; axis: ResizeAxis }
  | { kind: "create"; entity: LevelEntity }
);

const SNAP = 10;
const HANDLE_RADIUS = 8;
const RESIZE_CURSORS: Record<ResizeAxis, string> = { x: "ew-resize", y: "ns-resize", both: "nwse-resize" };

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(max, value));
}

function snap(value: number) {
  return Math.round(value / SNAP) * SNAP;
}

function snapPosition(value: number, max: number) {
  return clamp(snap(value), Math.floor(max / SNAP) * SNAP);
}

function pointerPosition({ clientX, clientY, currentTarget }: PointerEvent<HTMLCanvasElement>): CanvasPoint | null {
  const { left, top, width, height } = currentTarget.getBoundingClientRect();
  const scaleX = (width - (currentTarget.offsetWidth - currentTarget.clientWidth)) / WORLD_WIDTH;
  const scaleY = (height - (currentTarget.offsetHeight - currentTarget.clientHeight)) / WORLD_HEIGHT;
  if (scaleX <= 0 || scaleY <= 0) return null;
  return {
    x: (clientX - left - currentTarget.clientLeft) / scaleX,
    y: (clientY - top - currentTarget.clientTop) / scaleY,
    scaleX,
    scaleY,
  };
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

function resizeHandle(entity: LevelEntity | undefined, { x, y, scaleX, scaleY }: CanvasPoint): ResizeAxis | null {
  if (!entity || (entity.type !== "platform" && entity.type !== "spike")) return null;
  const right = entity.x + entity.width;
  const bottom = entity.y + entity.height;
  const handles: [ResizeAxis, number, number][] = [
    ["x", right, entity.y + entity.height / 2],
    ["y", entity.x + entity.width / 2, bottom],
    ["both", right, bottom],
  ];
  let axis: ResizeAxis | null = null;
  let nearest = HANDLE_RADIUS;
  for (const [candidate, handleX, handleY] of handles) {
    const distance = Math.hypot((x - handleX) * scaleX, (y - handleY) * scaleY);
    if (distance < nearest) {
      axis = candidate;
      nearest = distance;
    }
  }
  return axis;
}

function resizeLength(origin: number, length: number, delta: number, limit: number) {
  const minimumEdge = Math.ceil((origin + SNAP) / SNAP) * SNAP;
  return clamp(Math.max(minimumEdge, snap(origin + length + delta)), limit) - origin;
}

function dragPreview(drag: Drag, point: CanvasPoint): LevelEntity | null {
  const { entity, start } = drag;
  if (drag.kind === "create") {
    const x = clamp(snap(point.x), WORLD_WIDTH);
    const y = clamp(snap(point.y), WORLD_HEIGHT);
    if (Math.abs(x - start.x) < SNAP || Math.abs(y - start.y) < SNAP) return null;
    return { ...entity, x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
  }

  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (Math.hypot(dx * point.scaleX, dy * point.scaleY) < 2) return null;
  if (drag.kind === "resize") {
    return {
      ...entity,
      width: drag.axis === "y" ? entity.width : resizeLength(entity.x, entity.width, dx, WORLD_WIDTH),
      height: drag.axis === "x" ? entity.height : resizeLength(entity.y, entity.height, dy, WORLD_HEIGHT),
    };
  }

  return {
    ...entity,
    x: snapPosition(entity.x + dx, WORLD_WIDTH - entity.width),
    y: snapPosition(entity.y + dy, WORLD_HEIGHT - entity.height),
  };
}

export default function LevelCanvas({
  theme = "dark", entities, mode, tool, selectedId, onSelect, onEdit, telemetry, deathPoints, maxReachPx,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const facing = useRef(1);
  const previousTelemetry = useRef<SimulationTelemetry | null>(null);
  const preview = useRef<LevelEntity | null>(null);
  const hoveredId = useRef<string | null>(null);
  const [cursor, setCursor] = useState("default");

  const paint = useEffectEvent((ctx: CanvasRenderingContext2D) => {
    const { vx = 0 } = telemetry?.activePositions[0] ?? {};
    if (mode === "manual" && vx !== 0) facing.current = Math.sign(vx);
    const ghost = mode === "edit" && drag.current?.tool === tool ? preview.current : null;
    const sceneEntities = ghost
      ? drag.current?.kind === "create" ? [...entities, ghost] : entities.map((entity) => entity.id === ghost.id ? ghost : entity)
      : entities;
    drawLevel(ctx, {
      theme, entities: sceneEntities, mode, selectedId, hoveredId: hoveredId.current, telemetry, deathPoints, maxReachPx,
      facing: facing.current,
    });
  });

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const ctx = context;
    let frame = 0;
    let last = -Infinity;
    function animate(now: number) {
      if (now - last >= 1000 / 60 - 1) {
        paint(ctx);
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

  useEffect(() => {
    hoveredId.current = null;
    const current = drag.current;
    if (!current || (mode === "edit" && tool === current.tool)) return;
    drag.current = null;
    preview.current = null;
    const target = canvas.current;
    if (target?.hasPointerCapture(current.pointerId)) target.releasePointerCapture(current.pointerId);
  }, [mode, tool]);

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (mode !== "edit" || event.button !== 0 || drag.current) return;
    const point = pointerPosition(event);
    if (!point) return;

    if (tool === "spawn" || tool === "goal") {
      const marker = entities.find(({ type }) => type === tool);
      const width = marker?.width ?? (tool === "spawn" ? 28 : 32);
      const height = marker?.height ?? (tool === "spawn" ? 36 : 44);
      const updated = {
        id: marker?.id ?? entityId(entities, tool),
        type: tool,
        x: snapPosition(point.x - width / 2, WORLD_WIDTH - width),
        y: clamp(snap(point.y) - height, WORLD_HEIGHT - height),
        width,
        height,
      };
      onEdit(marker ? entities.map((entity) => entity.id === marker.id ? updated : entity) : [...entities, updated]);
      onSelect(updated.id);
      return;
    }

    const hit = hitEntity(entities, point);
    const selected = entities.find(({ id }) => id === selectedId);
    const axis = resizeHandle(selected, point);
    if (axis && selected) {
      drag.current = { kind: "resize", entity: selected, axis, start: point, pointerId: event.pointerId, tool };
      setCursor(RESIZE_CURSORS[axis]);
    } else if (hit) {
      onSelect(hit.id);
      drag.current = { kind: "move", entity: hit, start: point, pointerId: event.pointerId, tool };
      setCursor("grabbing");
    } else {
      onSelect(null);
      if (tool === "select") return;
      const start = { x: clamp(snap(point.x), WORLD_WIDTH), y: clamp(snap(point.y), WORLD_HEIGHT) };
      const entity = { ...start, id: entityId(entities, tool), type: tool, width: 0, height: 0 };
      drag.current = { kind: "create", entity, start, pointerId: event.pointerId, tool };
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (mode !== "edit") return;
    const point = pointerPosition(event);
    if (!point) return;
    const current = drag.current;
    if (current) {
      if (current.pointerId === event.pointerId && current.tool === tool) preview.current = dragPreview(current, point);
      return;
    }

    if (tool === "spawn" || tool === "goal") {
      hoveredId.current = null;
      setCursor("crosshair");
      return;
    }
    const hit = hitEntity(entities, point);
    const selected = entities.find(({ id }) => id === selectedId);
    const axis = resizeHandle(selected, point);
    hoveredId.current = axis ? selectedId : (hit?.id ?? null);
    setCursor(axis ? RESIZE_CURSORS[axis]
      : hit ? "grab" : tool === "select" ? "default" : "crosshair");
  }

  function end(event: PointerEvent<HTMLCanvasElement>, commit: boolean) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    preview.current = null;
    setCursor(current.kind === "resize" ? RESIZE_CURSORS[current.axis] : current.kind === "create" ? "crosshair" : "grab");
    if (!commit || mode !== "edit" || current.tool !== tool) return;
    const point = pointerPosition(event);
    const updated = point && dragPreview(current, point);
    if (!updated) return;
    if (current.kind !== "create" && updated.x === current.entity.x && updated.y === current.entity.y &&
      updated.width === current.entity.width && updated.height === current.entity.height) return;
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
      className="level-canvas"
      style={{ cursor: mode === "edit" ? cursor : "default", touchAction: mode === "edit" ? "none" : "auto" }}
      aria-label="PlaySwarm level viewport"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => end(event, true)}
      onPointerCancel={(event) => end(event, false)}
      onLostPointerCapture={(event) => end(event, false)}
      onPointerLeave={() => { hoveredId.current = null; setCursor("default"); }}
    />
  );
}
