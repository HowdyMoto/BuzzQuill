/**
 * Which rows a Shift+click in the Layers panel selects.
 *
 * "Every row between the two" is the wrong answer in a tree: it sweeps up the
 * frame a shape sits in (selecting a container AND its own contents at once), and
 * any frame that merely happens to lie between two picks. The rule here is the one
 * a person can predict before clicking:
 *
 *  1. Both ends in the same container → the rows at THAT level between them. An
 *     expanded group in between is taken as the group, never as its contents.
 *  2. Ends at different levels → the rows between them, minus any container that
 *     would be selected together with something inside it. An end you clicked
 *     yourself always wins: click a group and you get the group, not its contents.
 *  3. A frame joins a range only when the range starts or ends ON a frame. Frames
 *     are transparent to click-selection on the canvas; a range that passes over
 *     one treats it the same way.
 *
 * Pure (no DOM, no AppState) so the rule is unit-tested and shared by the click
 * handler and the Shift-hover preview — the preview can never disagree with the
 * click because both ask this function.
 */

/** The slice of a Layers row this rule needs. */
export interface RangeRow {
  id: string;
  /** Ids of the containers enclosing the row, outermost first. */
  ancestorIds: readonly string[];
  isFrame: boolean;
}

const parentOf = (r: RangeRow): string | null => r.ancestorIds[r.ancestorIds.length - 1] ?? null;

/** Ids selected by a Shift+click on `targetId` with the range anchored at
 *  `anchorId`, in row order. Empty when either end isn't a visible row. */
export function layerRangeIds(rows: readonly RangeRow[], anchorId: string, targetId: string): string[] {
  const ai = rows.findIndex(r => r.id === anchorId);
  const ti = rows.findIndex(r => r.id === targetId);
  if (ai === -1 || ti === -1) return [];
  const [lo, hi] = ai <= ti ? [ai, ti] : [ti, ai];
  const span = rows.slice(lo, hi + 1);
  const ends = new Set([anchorId, targetId]);
  const anchor = rows[ai], target = rows[ti];
  const frameRange = anchor.isFrame || target.isFrame;

  let picked: RangeRow[];
  if (parentOf(anchor) === parentOf(target) && anchor.ancestorIds.length === target.ancestorIds.length) {
    // Rule 1 — siblings: stay at their level.
    const parent = parentOf(anchor), depth = anchor.ancestorIds.length;
    picked = span.filter(r => r.ancestorIds.length === depth && parentOf(r) === parent);
  } else {
    // Rule 2 — across levels: never a container together with its own contents.
    const inSpan = new Set(span.map(r => r.id));
    const hasPickedInside = new Set<string>();   // containers with a row of theirs in the span
    for (const r of span) for (const a of r.ancestorIds) if (inSpan.has(a)) hasPickedInside.add(a);
    picked = span.filter(r => {
      if (ends.has(r.id)) return true;
      if (r.ancestorIds.some(a => ends.has(a))) return false;   // inside a clicked container
      return !hasPickedInside.has(r.id);
    });
    // A clicked container also wins over an end nested inside it.
    picked = picked.filter(r => !(ends.has(r.id) && r.ancestorIds.some(a => ends.has(a))));
  }
  // Rule 3 — frames only when the range starts or ends on one.
  if (!frameRange) picked = picked.filter(r => !r.isFrame);
  return picked.map(r => r.id);
}
