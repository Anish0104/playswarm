import { PHYSICS_CONFIG, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/physics/constants";
import { summarizeDeathClusters } from "@/lib/patches/fallbackDiagnosis";
import type { SimulationTelemetry } from "@/lib/physics/simulation";
import type { BotDeathPoint, LevelEntity } from "@/types/level";

export type CanvasMode = "edit" | "manual" | "swarm";

interface Scene {
  entities: LevelEntity[];
  mode: CanvasMode;
  selectedId: string | null;
  hoveredId: string | null;
  telemetry: SimulationTelemetry | null;
  deathPoints: BotDeathPoint[];
  maxReachPx: number;
  facing: number;
}

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

function line(ctx: CanvasRenderingContext2D, x: number, y: number, toX: number, toY: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
}

function grid(ctx: CanvasRenderingContext2D) {
  const background = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
  background.addColorStop(0, "#0d1724");
  background.addColorStop(1, "#08111d");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  for (let x = 0; x < WORLD_WIDTH; x += 40) {
    ctx.strokeStyle = x % 200 === 0 ? "#253748" : "#1a2a39";
    line(ctx, x + 0.5, 0, x + 0.5, WORLD_HEIGHT);
  }
  for (let y = 0; y < WORLD_HEIGHT; y += 40) {
    ctx.strokeStyle = y % 200 === 0 ? "#253748" : "#1a2a39";
    line(ctx, 0, y + 0.5, WORLD_WIDTH, y + 0.5);
  }
  ctx.fillStyle = "#241821";
  ctx.fillRect(0, WORLD_HEIGHT - 26, WORLD_WIDTH, 26);
  ctx.strokeStyle = "#5e3646";
  line(ctx, 0, WORLD_HEIGHT - 26, WORLD_WIDTH, WORLD_HEIGHT - 26);
  ctx.fillStyle = "#967181";
  ctx.font = `12px ${mono}`;
  ctx.fillText("FALL BOUNDARY", 18, WORLD_HEIGHT - 8);
}

function drawEntity(ctx: CanvasRenderingContext2D, entity: LevelEntity, edit: boolean, selected: boolean) {
  const { id, type, x, y, width, height } = entity;
  ctx.save();

  if (type === "platform") {
    ctx.fillStyle = "#334155";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = "#253447";
    ctx.fillRect(x, y + height - 4, width, 4);
    ctx.fillStyle = "#5ee6a8";
    ctx.fillRect(x, y, width, 4);
    ctx.fillStyle = "#40546a";
    for (let offset = 12; offset < width - 8; offset += 18) ctx.fillRect(x + offset, y + 10, 6, 2);
    if (edit) {
      ctx.fillStyle = "#a0b2c6";
      ctx.font = `14px ${mono}`;
      ctx.fillText(`${id} · ${Math.round(width)} px`, x, y + height + 23);
    }
  } else if (type === "spike") {
    const teeth = Math.max(1, Math.round(width / 17));
    ctx.fillStyle = "#ef4444";
    ctx.strokeStyle = "#ff8e94";
    ctx.beginPath();
    ctx.moveTo(x, y + height);
    for (let i = 0; i < teeth; i++) {
      ctx.lineTo(x + (i + 0.5) * width / teeth, y);
      ctx.lineTo(x + (i + 1) * width / teeth, y + height);
    }
    ctx.fill();
    ctx.stroke();
  } else {
    const spawn = type === "spawn";
    const color = spawn ? "#06b6d4" : "#fbbf65";
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    if (spawn) {
      ctx.fillRect(x, y + height - 5, width, 5);
      ctx.beginPath();
      ctx.arc(x + width / 2, y + height * 0.45, Math.min(width, height) * 0.25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillRect(x + width / 2 - 2, y + height * 0.45 - 2, 4, 4);
    } else {
      ctx.beginPath();
      ctx.roundRect(x + 3, y + 2, Math.max(1, width - 6), Math.max(1, height - 5), [10, 10, 2, 2]);
      ctx.stroke();
      ctx.fillStyle = "#80fac3";
      ctx.fillRect(x + 5, y + height - 6, Math.max(1, width - 10), 4);
      ctx.fillRect(x + width / 2 - 2, y + height / 2 - 4, 4, 8);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    ctx.font = `700 14px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText(type.toUpperCase(), x + width / 2, Math.max(15, y - 12));
  }

  if (selected) {
    ctx.strokeStyle = "#c7fa73";
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 3, y - 3, width + 6, height + 6);
    if (type === "platform" || type === "spike") {
      ctx.fillStyle = "#d9ff99";
      ctx.fillRect(x + width - 4, y + height / 2 - 4, 8, 8);
      ctx.fillRect(x + width / 2 - 4, y + height - 4, 8, 8);
      ctx.fillRect(x + width - 4, y + height - 4, 8, 8);
    }
  }
  ctx.restore();
}

function drawReach(ctx: CanvasRenderingContext2D, platform: LevelEntity, reach: number) {
  const { jumpSpeed, dtMs, gravityY, gravityScale, botHeight } = PHYSICS_CONFIG;
  const originX = platform.x + platform.width - 10;
  const originY = platform.y - botHeight / 2;
  const jumpHeight = jumpSpeed ** 2 / (2 * gravityY * gravityScale * dtMs ** 2);
  ctx.save();
  ctx.setLineDash([8, 7]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#bff37a";
  ctx.beginPath();
  ctx.moveTo(originX, originY);
  ctx.quadraticCurveTo(originX + reach / 2, originY - 2 * jumpHeight, originX + reach, originY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#c6ef9d";
  ctx.font = `14px ${mono}`;
  ctx.fillText(`${reach} px nominal reach`, Math.min(WORLD_WIDTH - 220, originX + reach / 2 - 75), Math.max(22, originY - jumpHeight - 12));
  ctx.restore();
}

function measureGaps(ctx: CanvasRenderingContext2D, entities: LevelEntity[], maxReachPx: number) {
  const platforms = entities.filter(({ type }) => type === "platform").sort((a, b) => a.x - b.x);
  ctx.save();
  ctx.textAlign = "center";
  ctx.font = `14px ${mono}`;
  for (let i = 1; i < platforms.length; i++) {
    const end = platforms[i].x;
    const start = platforms[i - 1].x + platforms[i - 1].width;
    if (end - start < 60) continue;
    const y = Math.min(WORLD_HEIGHT - 55, Math.max(platforms[i].y, platforms[i - 1].y) + 75);
    const long = end - start > maxReachPx;
    ctx.strokeStyle = long ? "#98606d" : "#3d586c";
    line(ctx, start, y - 6, start, y + 6);
    line(ctx, end, y - 6, end, y + 6);
    ctx.setLineDash([4, 5]);
    line(ctx, start, y, end, y);
    ctx.setLineDash([]);
    ctx.fillStyle = long ? "#f0a0a8" : "#8da9bf";
    ctx.fillText(`${Math.round(end - start)} px gap`, (start + end) / 2, y + 23);
  }
  ctx.restore();
}

function drawDeaths(ctx: CanvasRenderingContext2D, points: BotDeathPoint[], now: number) {
  ctx.save();
  for (const { x, y, reason } of points) {
    const color = reason === "fall" ? "#f04765" : reason === "spike" ? "#fb905d" : "#b887fa";
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 29);
    glow.addColorStop(0, `${color}38`);
    glow.addColorStop(1, `${color}00`);
    ctx.fillStyle = glow;
    ctx.fillRect(x - 29, y - 29, 58, 58);
    ctx.strokeStyle = `${color}99`;
    if (reason === "spike") {
      line(ctx, x - 7, y - 7, x + 7, y + 7);
      line(ctx, x + 7, y - 7, x - 7, y + 7);
    } else if (reason === "timeout") {
      ctx.strokeRect(x - 6, y - 6, 12, 12);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const cluster = summarizeDeathClusters(points)[0];
  if (cluster && cluster.count >= 2) {
    const text = `${cluster.count} ${cluster.reason.toUpperCase()} DEATHS`;
    ctx.font = `700 15px ${mono}`;
    const width = ctx.measureText(text).width + 26;
    const x = Math.max(12, Math.min(WORLD_WIDTH - width - 12, cluster.x - width / 2));
    const y = Math.max(14, Math.min(WORLD_HEIGHT - 60, cluster.y - 62));
    ctx.strokeStyle = "#e76e84";
    ctx.globalAlpha = 0.72 + 0.22 * Math.sin(now / 300);
    line(ctx, x + width / 2, y + 29, Math.max(12, Math.min(WORLD_WIDTH - 12, cluster.x)), Math.max(15, Math.min(WORLD_HEIGHT - 12, cluster.y)));
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#371e2a";
    ctx.fillRect(x, y, width, 30);
    ctx.strokeRect(x, y, width, 30);
    ctx.fillStyle = "#ffc2cb";
    ctx.fillText(text, x + 13, y + 20);
  }
  ctx.restore();
}

function drawCharacters(ctx: CanvasRenderingContext2D, scene: Scene) {
  const { mode, telemetry, facing } = scene;
  if (!telemetry || mode === "edit") return;
  const manual = mode === "manual";
  for (const { id, x, y, vx, vy, grounded } of telemetry.activePositions) {
    const hue = Number(id.split("_")[1]) * 137.508 % 360;
    const turning = Math.max(-0.25, Math.min(0.25, 0.025 * vy + 0.02 * vx));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(manual ? 0 : turning);
    ctx.globalAlpha = manual ? 1 : 0.74;
    ctx.shadowBlur = manual ? 16 : 5;
    ctx.fillStyle = manual ? "#4ee9ff" : `hsl(${hue} 88% 65%)`;
    ctx.shadowColor = ctx.fillStyle;
    const { botWidth, botHeight } = PHYSICS_CONFIG;
    ctx.beginPath();
    ctx.roundRect(-botWidth / 2, -botHeight / 2, botWidth, botHeight, 4);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#10293a";
    ctx.fillRect(manual && facing < 0 ? -10 : -1, -8, 11, 6);
    if (manual) {
      ctx.fillStyle = grounded ? "#9df5b8" : "#7beeff";
      ctx.textAlign = "center";
      ctx.font = `12px ${mono}`;
      ctx.fillText(grounded ? "GROUNDED" : "AIRBORNE", 0, -27);
    }
    ctx.restore();
  }

  if (mode === "swarm") {
    const x = WORLD_WIDTH - 170;
    ctx.fillStyle = "#172822";
    ctx.fillRect(x, 18, 150, 34);
    ctx.strokeStyle = "#3f6551";
    ctx.strokeRect(x, 18, 150, 34);
    ctx.fillStyle = "#b9fab9";
    ctx.font = `700 15px ${mono}`;
    ctx.fillText(`CLEARED ${telemetry.clearedCount}/50`, x + 11, 40);
  }
}

export function drawLevel(ctx: CanvasRenderingContext2D, scene: Scene, now: number) {
  grid(ctx);
  const edit = scene.mode === "edit";
  if (edit) measureGaps(ctx, scene.entities, scene.maxReachPx);
  for (const entity of scene.entities) drawEntity(ctx, entity, edit, edit && entity.id === scene.selectedId);
  const activePlatform = edit && scene.entities.find(({ id, type }) =>
    type === "platform" && id === (scene.hoveredId ?? scene.selectedId),
  );
  if (activePlatform) drawReach(ctx, activePlatform, scene.maxReachPx);
  drawDeaths(ctx, scene.deathPoints, now);
  drawCharacters(ctx, scene);
}
