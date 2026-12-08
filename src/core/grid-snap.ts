import type { Point } from './types';
type Grid = { ox: number; oy: number; sx: number; sy: number };

/** Grid coordinates are always in drawing-layer space, independent of path transforms. */
export function snapPointToGrid(point: Point, grid: Grid | null): Point {
  if (!grid || grid.sx <= 0 || grid.sy <= 0) return point;
  return { x: grid.ox + Math.round((point.x - grid.ox) / grid.sx) * grid.sx,
    y: grid.oy + Math.round((point.y - grid.oy) / grid.sy) * grid.sy };
}

/** Snap to the nearest grid line reachable along a constrained resize direction. */
export function snapAlongGrid(point: Point, direction: Point, grid: Grid): Point {
  const nearest = snapPointToGrid(point, grid);
  const tx = Math.abs(direction.x) > 1e-9 ? (nearest.x - point.x) / direction.x : Infinity;
  const ty = Math.abs(direction.y) > 1e-9 ? (nearest.y - point.y) / direction.y : Infinity;
  const t = Math.abs(tx) <= Math.abs(ty) ? tx : ty;
  return Number.isFinite(t) ? { x: point.x + direction.x * t, y: point.y + direction.y * t } : point;
}
