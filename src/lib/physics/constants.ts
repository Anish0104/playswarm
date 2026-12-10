export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 640;

export const PHYSICS_CONFIG = {
  gravityY: 1,
  gravityScale: 0.001,
  dtMs: 1000 / 60,
  runSpeed: 4.2,
  jumpSpeed: 9.8,
  botWidth: 24,
  botHeight: 32,
} as const;

export type PhysicsConfig = { [Key in keyof typeof PHYSICS_CONFIG]: number };

export function clientToWorld(
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
): { x: number; y: number } {
  const { left, top, width, height } = canvas.getBoundingClientRect();

  return {
    x: ((clientX - left) / width) * WORLD_WIDTH,
    y: ((clientY - top) / height) * WORLD_HEIGHT,
  };
}
