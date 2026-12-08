import { parsePath, type Anchor } from './path-model';

type Point = { x: number; y: number };
const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const move = (p: Point, v: Point, n: number): Point => ({ x: p.x + v.x * n, y: p.y + v.y * n });
const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);
const xy = (p: Point): string => `${p.x} ${p.y}`;
const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
const direction = (a: Point, b: Point, length: number): Point => ({ x: (b.x - a.x) / length, y: (b.y - a.y) / length });

function flatten(a: Point, b: Point, c: Point, d: Point, tolerance: number, depth: number, out: Point[]): void {
  const chord = distance(a, d);
  const v = chord ? direction(a, d, chord) : { x: 0, y: 0 };
  const deviation = Math.max(Math.abs(cross(v, { x: b.x - a.x, y: b.y - a.y })),
    Math.abs(cross(v, { x: c.x - a.x, y: c.y - a.y })));
  const excess = distance(a, b) + distance(b, c) + distance(c, d) - chord;
  if (depth === 0 || Math.max(excess, deviation) <= tolerance) { out.push(d); return; }
  const ab = between(a, b), bc = between(b, c), cd = between(c, d);
  const left = between(ab, bc), right = between(bc, cd), mid = between(left, right);
  flatten(a, ab, left, mid, tolerance, depth - 1, out);
  flatten(mid, right, cd, d, tolerance, depth - 1, out);
}

function sample(anchors: Anchor[], tolerance: number): Point[] {
  const points: Point[] = anchors.slice(0, 1);
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1], b = anchors[i];
    flatten(a, { x: a.outX ?? a.x, y: a.outY ?? a.y },
      { x: b.inX ?? b.x, y: b.inY ?? b.y }, b, tolerance, 9, points);
  }
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > 0);
}

/** SVG fills implicitly close open contours. A straight contour has no fill
 *  area, even when the element has a fill paint assigned. */
export function openPathHasFillArea(d: string): boolean {
  return parsePath(d, 0).subpaths.some(({ anchors }) => {
    if (anchors.length < 2) return false;
    const origin = anchors[0];
    const points = anchors.flatMap(a => [
      a, { x: a.outX ?? a.x, y: a.outY ?? a.y }, { x: a.inX ?? a.x, y: a.inY ?? a.y },
    ]);
    const second = points.find(p => distance(origin, p) > 0);
    if (!second) return false;
    const axis = direction(origin, second, distance(origin, second));
    return points.some(p => Math.abs(cross(axis, { x: p.x - origin.x, y: p.y - origin.y }))
      > distance(origin, p) * Number.EPSILON * 16);
  });
}

/** One-sided clipping ribbon for open centerlines. SVG screen coordinates put
 *  the left normal at (dy, -dx). The native stroke still supplies dashes, joins
 *  and caps. The clip only limits which side of that stroke is visible. */
export function openStrokeClipData(d: string, side: 'inside' | 'outside', width: number, miterLimit: number): string {
  const sign = side === 'inside' ? -1 : 1;
  const reach = width * 1.01;
  const polygons: string[] = [];
  for (const subpath of parsePath(d, 0).subpaths) {
    if (subpath.closed) continue;
    const points = sample(subpath.anchors, Math.min(0.02, width / 200));
    let previous: Point | null = null;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const v = direction(a, b, distance(a, b));
      const normal = { x: -v.y * sign, y: v.x * sign };
      const start = i === 1 ? move(a, v, -width) : a;
      const end = i === points.length - 1 ? move(b, v, width) : b;
      polygons.push(`M${xy(start)}L${xy(end)}L${xy(move(end, normal, reach))}L${xy(move(start, normal, reach))}Z`);
      if (previous && cross(previous, normal) * sign < 0) {
        // A sector covers the outer join, including a sharp native miter.
        // Its winding matches the strips so their overlaps stay filled.
        const dot = previous.x * normal.x + previous.y * normal.y;
        const miter = Math.SQRT2 / Math.sqrt(Math.max(0, 1 + dot));
        const cornerReach = reach * (miter <= miterLimit ? Math.max(1, miter) : 1);
        polygons.push(`M${xy(a)}L${xy(move(a, normal, cornerReach))}A${cornerReach} ${cornerReach} 0 0 ${sign > 0 ? 1 : 0} ${xy(move(a, previous, cornerReach))}Z`);
      }
      previous = normal;
    }
  }
  return polygons.join('');
}
