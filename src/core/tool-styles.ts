/**
 * Last-used style, per drawing tool — for THIS SESSION only.
 *
 * Draw a line, make it thick and red, and the next line you draw with the Line
 * tool starts thick and red. Each tool remembers its own last shape, so styling a
 * rectangle never changes what the Line tool draws.
 *
 * This sits on top of the fixed new-shape style (`makeDefaultStyle` in state.ts),
 * and is deliberately narrower than the "learned default" that model replaced:
 *
 *  - It learns ONLY from a shape the tool itself drew, and only from edits made
 *    while that shape is selected. A control scrubbed with nothing selected still
 *    does nothing — the route by which a stray scrub once became everyone's
 *    74.5px stroke stays closed.
 *  - It is never written to a document, the session store, or anywhere else. A
 *    reload starts from the fixed style again.
 *  - Default Fill/Stroke (D) forgets all of it. So does any other deliberate
 *    "set what the next shape looks like" gesture (eyedropper with nothing
 *    selected, Swap Fill/Stroke), since a remembered style would otherwise mask
 *    the thing the user just asked for.
 *
 * Paint that lives in <defs> (a gradient or pattern, `url(#…)`) is not carried:
 * defs belong to one document, and a remembered reference would dangle in the
 * next tab. The tool keeps the solid colour it had before.
 */
import type { ShapeData, ShapeStyle } from './types';

/** What a new shape is born with: the style, plus the two "no paint" flags the
 *  tools consult (the style keeps a real colour to return to when a flag clears). */
export interface BornStyle {
  style: ShapeStyle;
  fillNone: boolean;
  strokeNone: boolean;
}

export interface ToolStyleHost {
  /** The fixed style every tool starts from (and returns to on forget). */
  base: () => BornStyle;
  findShape: (id: string) => ShapeData | null;
}

/** Style fields a tool carries from its last shape. Everything else on a shape's
 *  style (the Mixed markers) describes that one object, not a way of drawing. */
const CARRIED = [
  'strokeWidth', 'opacity', 'fillOpacity', 'strokeOpacity',
  'strokeDasharray', 'strokeDashoffset', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit',
  'strokeAlign', 'strokeNonScaling',
  'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
] as const satisfies readonly (keyof ShapeStyle)[];

const isDefsPaint = (paint: string): boolean => paint.trim().startsWith('url(');

interface Memory {
  /** The shape this tool last drew — re-read while it is selected. Null once the
   *  document it lived in has been swapped out (ids repeat across documents). */
  shapeId: string | null;
  type: ShapeData['type'];
  born: BornStyle;
}

export class ToolStyleMemory {
  private host: ToolStyleHost;
  private byTool = new Map<string, Memory>();

  constructor(host: ToolStyleHost) {
    this.host = host;
  }

  /** The style a shape drawn by `tool` starts with: its remembered one, else the
   *  fixed base. */
  styleFor(tool: string): BornStyle {
    return this.byTool.get(tool)?.born ?? this.host.base();
  }

  /** `tool` just drew `shape`. From here on, edits to that shape (while selected)
   *  are what the tool will draw next. */
  noteDrawn(tool: string, shape: ShapeData): void {
    this.byTool.set(tool, { shapeId: shape.id, type: shape.type, born: this.capture(shape.style, this.styleFor(tool)) });
  }

  /** Re-read each tool's last shape if it is in the selection. Style edits only
   *  ever land on selected shapes, so this is the whole set that can have changed
   *  — and it keeps the per-change cost at a handful of id comparisons. */
  sync(selectedIds: readonly string[]): void {
    if (this.byTool.size === 0 || selectedIds.length === 0) return;
    for (const m of this.byTool.values()) {
      if (!m.shapeId || !selectedIds.includes(m.shapeId)) continue;
      const shape = this.host.findShape(m.shapeId);
      // Same id, different kind of shape: the id now belongs to something else.
      if (!shape || shape.type !== m.type) continue;
      m.born = this.capture(shape.style, m.born);
    }
  }

  /** Back to the fixed style for every tool. */
  forget(): void {
    this.byTool.clear();
  }

  /** A different document is now loaded: keep what each tool remembers, but stop
   *  following shape ids, which mean something else there. */
  detach(): void {
    for (const m of this.byTool.values()) m.shapeId = null;
  }

  /** Whether anything is remembered (drives the "reset" affordance). */
  get active(): boolean {
    return this.byTool.size > 0;
  }

  private capture(from: ShapeStyle, prev: BornStyle): BornStyle {
    const style: ShapeStyle = { ...prev.style };
    for (const k of CARRIED) {
      const v = from[k];
      if (v !== undefined) (style as unknown as Record<string, unknown>)[k] = v;
    }
    let { fillNone, strokeNone } = prev;
    // A group-like "Mixed" paint is not one colour to carry.
    if (!from.fillMixed && from.fill) {
      if (from.fill === 'none') fillNone = true;
      else if (!isDefsPaint(from.fill)) { style.fill = from.fill; fillNone = false; }
    }
    if (!from.strokeMixed && from.stroke) {
      if (from.stroke === 'none') strokeNone = true;
      else if (!isDefsPaint(from.stroke)) { style.stroke = from.stroke; strokeNone = false; }
    }
    return { style, fillNone, strokeNone };
  }
}
