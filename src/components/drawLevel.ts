import { PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import { summarizeDeathClusters } from "@/lib/patches/fallbackDiagnosis";
import type { SimulationTelemetry } from "@/lib/physics/simulation";
import type { BotDeathPoint, LevelEntity } from "@/types/level";

export type CanvasMode = "edit" | "manual" | "swarm";

export type CanvasTheme = "dark" | "light";

interface Scene {
  theme?: CanvasTheme;
  entities: LevelEntity[];
  mode: CanvasMode;
  selectedId: string | null;
  hoveredId: string | null;
  telemetry: SimulationTelemetry | null;
  deathPoints: BotDeathPoint[];
  maxReachPx: number;
  facing: number;
}

interface Gap {
  start: number;
  end: number;
  y: number;
}

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
interface Palette {
  board: string;
  grid: string;
  fallZone: string;
  fallLine: string;
  fallText: string;
  platform: string;
  platformBorder: string;
  platformTop: string;
  spike: string;
  spawn: string;
  goal: string;
  goalCheck: string;
  selection: string;
  handleFill: string;
  labelBg: string;
  labelText: string;
  reach: string;
  gapLine: string;
  gapText: string;
  gapFarLine: string;
  gapFarText: string;
  deathFall: string;
  deathTimeout: string;
  calloutFallBg: string;
  calloutFallText: string;
  calloutTimeoutBg: string;
  calloutTimeoutText: string;
  botLightness: string;
  botOutline: string;
  botVisor: string;
  player: string;
  playerOutline: string;
  botText: string;
}

const PALETTES: Record<CanvasTheme, Palette> = {
  dark: {
    board: "#111115",
    grid: "#1C1C22",
    fallZone: "#0C0C0F",
    fallLine: "#3F3F46",
    fallText: "#A1A1AA",
    platform: "#26262E",
    platformBorder: "#3F3F46",
    platformTop: "#22C55E",
    spike: "#EF4444",
    spawn: "#3B82F6",
    goal: "#22C55E",
    goalCheck: "#111115",
    selection: "#60A5FA",
    handleFill: "#111115",
    labelBg: "#18181B",
    labelText: "#F4F4F5",
    reach: "#60A5FA",
    gapLine: "#71717A",
    gapText: "#A1A1AA",
    gapFarLine: "#EF4444",
    gapFarText: "#F87171",
    deathFall: "#EF4444",
    deathTimeout: "#F59E0B",
    calloutFallBg: "#2A1215",
    calloutFallText: "#FCA5A5",
    calloutTimeoutBg: "#2A1F0B",
    calloutTimeoutText: "#FCD34D",
    botLightness: "62%",
    botOutline: "#09090B",
    botVisor: "#09090B",
    player: "#3B82F6",
    playerOutline: "#BFDBFE",
    botText: "#E4E4E7",
  },
  light: {
    board: "#FFFFFF",
    grid: "#F1F0EC",
    fallZone: "#FAF9F6",
    fallLine: "#D4D4D8",
    fallText: "#52525B",
    platform: "#E7E5E4",
    platformBorder: "#27272A",
    platformTop: "#15803D",
    spike: "#DC2626",
    spawn: "#2563EB",
    goal: "#15803D",
    goalCheck: "#FFFFFF",
    selection: "#2563EB",
    handleFill: "#FFFFFF",
    labelBg: "#FFFFFF",
    labelText: "#27272A",
    reach: "#2563EB",
    gapLine: "#71717A",
    gapText: "#52525B",
    gapFarLine: "#DC2626",
    gapFarText: "#B91C1C",
    deathFall: "#DC2626",
    deathTimeout: "#D97706",
    calloutFallBg: "#FEF2F2",
    calloutFallText: "#991B1B",
    calloutTimeoutBg: "#FFFBEB",
    calloutTimeoutText: "#92400E",
    botLightness: "52%",
    botOutline: "#27272A",
    botVisor: "#27272A",
    player: "#2563EB",
    playerOutline: "#1E3A8A",
    botText: "#27272A",
  },
};

function line(ctx: CanvasRenderingContext2D, x: number, y: number, toX: number, toY: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
}

function drawGrid(ctx: CanvasRenderingContext2D, p: Palette) {
  ctx.save();
  ctx.fillStyle = p.board;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  ctx.lineWidth = 1;
  ctx.strokeStyle = p.grid;
  for (let x = 40; x < WORLD_WIDTH; x += 40) line(ctx, x + 0.5, 0, x + 0.5, WORLD_HEIGHT);
  for (let y = 40; y < WORLD_HEIGHT; y += 40) line(ctx, 0, y + 0.5, WORLD_WIDTH, y + 0.5);

  const boundary = WORLD_HEIGHT - 26;
  ctx.fillStyle = p.fallZone;
  ctx.fillRect(0, boundary, WORLD_WIDTH, WORLD_HEIGHT - boundary);
  ctx.strokeStyle = p.fallLine;
  ctx.setLineDash([3, 5]);
  line(ctx, 0, boundary + 0.5, WORLD_WIDTH, boundary + 0.5);
  ctx.fillStyle = p.fallText;
  ctx.font = `12px ${MONO}`;
  ctx.fillText("FALL BOUNDARY", 18, WORLD_HEIGHT - 8);
  ctx.restore();
}

function drawFlag(ctx: CanvasRenderingContext2D, entity: LevelEntity, p: Palette) {
  const { type, x, y, width, height } = entity;
  const spawn = type === "spawn";
  const color = spawn ? p.spawn : p.goal;
  const poleX = x + width * 0.2;
  const flagY = y + height * 0.12;
  const flagWidth = width * 0.72;
  const flagHeight = height * 0.42;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  line(ctx, poleX, flagY, poleX, y + height);
  ctx.fillRect(x + width * 0.05, y + height * 0.9, width * 0.72, height * 0.1);

  if (spawn) {
    ctx.beginPath();
    ctx.moveTo(poleX, flagY);
    ctx.lineTo(poleX + flagWidth, flagY + flagHeight / 2);
    ctx.lineTo(poleX, flagY + flagHeight);
    ctx.closePath();
    ctx.fill();
  } else {
    const cellWidth = flagWidth / 4;
    const cellHeight = flagHeight / 3;
    ctx.fillStyle = p.goalCheck;
    ctx.fillRect(poleX, flagY, flagWidth, flagHeight);
    ctx.fillStyle = p.goal;
    for (let row = 0; row < 3; row++) {
      for (let col = row % 2; col < 4; col += 2) {
        ctx.fillRect(poleX + col * cellWidth, flagY + row * cellHeight, cellWidth, cellHeight);
      }
    }
    ctx.lineWidth = 1;
    ctx.strokeRect(poleX, flagY, flagWidth, flagHeight);
  }

  ctx.fillStyle = color;
  ctx.font = `700 14px ${MONO}`;
  const label = spawn ? "SPAWN" : "GOAL";
  const labelWidth = ctx.measureText(label).width;
  const labelX = Math.max(8, Math.min(WORLD_WIDTH - labelWidth - 8, x + (width - labelWidth) / 2));
  ctx.fillText(label, labelX, Math.max(16, y - 9));
}

function drawEntity(ctx: CanvasRenderingContext2D, entity: LevelEntity, selected: boolean, p: Palette) {
  const { type, x, y, width, height } = entity;
  ctx.save();

  if (type === "platform") {
    ctx.fillStyle = p.platform;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = p.platformTop;
    ctx.fillRect(x, y, width, Math.min(5, height));
    ctx.strokeStyle = p.platformBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, width, height);
  } else if (type === "spike") {
    const teeth = Math.max(1, Math.round(width / 17));
    ctx.fillStyle = p.spike;
    ctx.beginPath();
    ctx.moveTo(x, y + height);
    for (let i = 0; i < teeth; i++) {
      ctx.lineTo(x + (i + 0.5) * width / teeth, y);
      ctx.lineTo(x + (i + 1) * width / teeth, y + height);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    drawFlag(ctx, entity, p);
  }

  if (selected) {
    ctx.strokeStyle = p.selection;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 3, y - 3, width + 6, height + 6);
    if (type === "platform" || type === "spike") {
      ctx.fillStyle = p.handleFill;
      const handles = [[x + width, y + height / 2], [x + width / 2, y + height], [x + width, y + height]];
      for (const [handleX, handleY] of handles) {
        ctx.fillRect(handleX - 4, handleY - 4, 8, 8);
        ctx.strokeRect(handleX - 4, handleY - 4, 8, 8);
      }
    }
  }
  ctx.restore();
}

function drawDimensions(ctx: CanvasRenderingContext2D, entity: LevelEntity, p: Palette) {
  const { id, x, y, width, height } = entity;
  const label = `${id} · ${Number(width.toFixed(1))} px`;
  ctx.save();
  ctx.font = `14px ${MONO}`;
  const labelWidth = Math.min(ctx.measureText(label).width, WORLD_WIDTH - 24);
  const left = Math.max(8, Math.min(x, WORLD_WIDTH - labelWidth - 16));
  const baseline = y + height + 23 < WORLD_HEIGHT - 29 ? y + height + 23 : Math.max(16, y - 12);
  ctx.fillStyle = p.labelBg;
  ctx.fillRect(left - 4, baseline - 14, labelWidth + 8, 19);
  ctx.strokeStyle = p.platformBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(left - 4.5, baseline - 14.5, labelWidth + 9, 20);
  ctx.fillStyle = p.labelText;
  ctx.fillText(label, left, baseline, labelWidth);
  ctx.restore();
}

function drawReach(ctx: CanvasRenderingContext2D, platform: LevelEntity, reach: number, p: Palette) {
  const { jumpSpeed, dtMs, gravityY, gravityScale, botHeight } = PHYSICS_CONFIG;
  const originX = platform.x + platform.width - 10;
  const originY = platform.y - botHeight / 2;
  const jumpHeight = jumpSpeed ** 2 / (2 * gravityY * gravityScale * dtMs ** 2);
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.reach;
  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.quadraticCurveTo(originX + reach / 2, originY - 2 * jumpHeight, originX + reach, originY);
  ctx.stroke();
  ctx.fillStyle = p.reach;
  ctx.font = `14px ${MONO}`;
  ctx.fillText(`${reach} px nominal reach`, Math.min(WORLD_WIDTH - 185, originX + reach / 2 - 75), Math.max(20, originY - jumpHeight - 12));
  ctx.restore();
}

function platformGaps(entities: LevelEntity[]): Gap[] {
  const platforms = entities.filter(({ type }) => type === "platform").sort((a, b) => a.x - b.x);
  return platforms.slice(1).map((right, index) => {
    const left = platforms[index];
    return { start: left.x + left.width, end: right.x, y: Math.max(left.y, right.y) };
  }).filter(({ start, end }) => end > start);
}

function drawGapMeasurements(ctx: CanvasRenderingContext2D, gaps: Gap[], maxReachPx: number, p: Palette) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.font = `14px ${MONO}`;
  for (const gap of gaps) {
    const { start, end } = gap;
    if (end - start < 60) continue;
    const y = Math.min(WORLD_HEIGHT - 58, gap.y + 70);
    const tooFar = end - start > maxReachPx;
    ctx.strokeStyle = tooFar ? p.gapFarLine : p.gapLine;
    line(ctx, start, y - 5, start, y + 5);
    line(ctx, end, y - 5, end, y + 5);
    ctx.setLineDash([4, 5]);
    line(ctx, start, y, end, y);
    ctx.setLineDash([]);
    ctx.fillStyle = tooFar ? p.gapFarText : p.gapText;
    ctx.fillText(`${Math.round(end - start)} px gap`, (start + end) / 2, y + 20);
  }
  ctx.restore();
}

function drawDeaths(ctx: CanvasRenderingContext2D, points: BotDeathPoint[], gaps: Gap[], p: Palette) {
  if (points.length === 0) return;
  ctx.save();
  ctx.lineWidth = 1.75;
  for (const { x, y, reason } of points) {
    ctx.strokeStyle = reason === "timeout" ? p.deathTimeout : p.deathFall;
    if (reason === "spike") {
      line(ctx, x - 5, y - 5, x + 5, y + 5);
      line(ctx, x + 5, y - 5, x - 5, y + 5);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, reason === "timeout" ? 8 : 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const cluster = summarizeDeathClusters(points)[0];
  if (cluster && cluster.count >= 2) {
    const names = { fall: "falls", spike: "spike hits", timeout: "timeouts" };
    const gap = cluster.reason === "fall" ? gaps.find(({ start, end }) => cluster.x >= start && cluster.x <= end)
      ?? gaps.find(({ end }) => cluster.x > end && cluster.x <= end + PHYSICS_CONFIG.botWidth * 3) : undefined;
    const text = `${cluster.count} ${names[cluster.reason]}${gap ? ` · ${Math.round(gap.end - gap.start)} px gap` : ""}`;
    ctx.font = `700 14px ${MONO}`;
    const width = ctx.measureText(text).width + 22;
    const x = Math.max(12, Math.min(WORLD_WIDTH - width - 12, cluster.x - width / 2));
    const y = Math.max(12, Math.min(WORLD_HEIGHT - 67, cluster.y - 56));
    const border = cluster.reason === "timeout" ? p.deathTimeout : p.deathFall;
    ctx.lineWidth = 1;
    ctx.strokeStyle = border;
    line(ctx, x + width / 2, y + 28, Math.max(8, Math.min(WORLD_WIDTH - 8, cluster.x)), Math.max(8, Math.min(WORLD_HEIGHT - 8, cluster.y)));
    ctx.fillStyle = cluster.reason === "timeout" ? p.calloutTimeoutBg : p.calloutFallBg;
    ctx.fillRect(x, y, width, 28);
    ctx.strokeRect(x, y, width, 28);
    ctx.fillStyle = cluster.reason === "timeout" ? p.calloutTimeoutText : p.calloutFallText;
    ctx.fillText(text, x + 11, y + 19);
  }
  ctx.restore();
}

function drawCharacters(ctx: CanvasRenderingContext2D, { mode, telemetry, facing }: Scene, p: Palette) {
  if (!telemetry || mode === "edit") return;
  const manual = mode === "manual";
  for (const { id, x, y, vx, vy, grounded } of telemetry.activePositions) {
    const hue = Number(id.split("_")[1]) * 137.508 % 360;
    const { botWidth, botHeight } = PHYSICS_CONFIG;
    ctx.save();
    ctx.translate(x, y);
    if (!manual) ctx.rotate(Math.max(-0.2, Math.min(0.2, 0.02 * (vx + vy))));
    ctx.fillStyle = manual ? p.player : `hsl(${hue} 60% ${p.botLightness})`;
    ctx.strokeStyle = manual ? p.playerOutline : p.botOutline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-botWidth / 2, -botHeight / 2, botWidth, botHeight, botWidth / 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = manual ? p.playerOutline : p.botVisor;
    ctx.lineWidth = 1.5;
    const visorX = manual && facing < 0 ? -7 : 2;
    line(ctx, visorX, -5, visorX + 5, -5);
    if (manual) {
      ctx.fillStyle = p.botText;
      ctx.textAlign = "center";
      ctx.font = `12px ${MONO}`;
      ctx.fillText(grounded ? "GROUNDED" : "AIRBORNE", 0, -25);
    }
    ctx.restore();
  }
}

export function drawLevel(ctx: CanvasRenderingContext2D, scene: Scene) {
  const p = PALETTES[scene.theme ?? "dark"];
  const edit = scene.mode === "edit";
  const gaps = edit || scene.deathPoints.length ? platformGaps(scene.entities) : [];
  drawGrid(ctx, p);
  if (edit) drawGapMeasurements(ctx, gaps, scene.maxReachPx, p);

  const activePlatform = edit && scene.entities.find(({ id, type }) =>
    type === "platform" && id === (scene.hoveredId ?? scene.selectedId),
  );
  if (activePlatform) drawReach(ctx, activePlatform, scene.maxReachPx, p);
  for (const entity of scene.entities) {
    drawEntity(ctx, entity, edit && entity.id === scene.selectedId, p);
  }
  if (edit) {
    for (const entity of scene.entities) {
      if (entity.type === "platform" && (entity.id === scene.hoveredId || entity.id === scene.selectedId)) drawDimensions(ctx, entity, p);
    }
  }
  drawDeaths(ctx, scene.deathPoints, gaps, p);
  drawCharacters(ctx, scene, p);
}
