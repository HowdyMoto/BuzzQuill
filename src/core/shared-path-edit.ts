import { PathEditSession } from './path-edit';
import { matrixBetween } from './coords';
import { isLockedEl } from './locks';
import { POINT_MODES_ATTR, writePointModes } from './path-point-modes';
import { serializePath, setAnchorType, type Anchor, type AnchorType, type SubPath } from './path-model';
import type { Point } from './types';

type Mapper = (x: number, y: number) => Point;
// SVGPoint stores float32 coordinates. Matching/welding must retain double
// precision through both local spaces, or even 100.6 drifts on a round trip.
function preciseMapper(ref: SVGGraphicsElement, el: SVGGraphicsElement): Mapper | null {
  const m = matrixBetween(ref, el);
  return m ? (x, y) => ({ x: m.a*x + m.c*y + m.e, y: m.b*x + m.d*y + m.f }) : null;
}
interface Entry { el: SVGPathElement; session: PathEditSession; world: Mapper; local: Mapper; written: string; }
interface Member { entry: Entry; anchor: Anchor; subpath: SubPath; index: number; }
interface HandleMember extends Member { which: 'in' | 'out'; }
export interface SharedAnchor { members: Member[]; }
export interface SharedHandle { members: HandleMember[]; anchor: number; }
const same = (a: Point, b: Point, epsilon = 1e-5) => Math.hypot(a.x - b.x, a.y - b.y) <= epsilon;
const position = (m: Member) => m.entry.world(m.anchor.x, m.anchor.y);
const hasHandle = (m: HandleMember) => m.anchor[`${m.which}X`] !== undefined;
const handlePosition = (m: HandleMember) => m.entry.world(m.anchor[`${m.which}X`] ?? m.anchor.x, m.anchor[`${m.which}Y`] ?? m.anchor.y);

/** A selection-scoped edit: correspondence is frozen at entry, never proximity-snapped during a drag. */
export class SharedPathEdit {
  entries: Entry[] = [];
  anchors: SharedAnchor[] = [];
  handles: SharedHandle[] = [];
  selected = new Set<number>();
  tolerance: number;
  referenceId: string;
  private layer: SVGGraphicsElement;

  constructor(elements: SVGPathElement[], layer: SVGGraphicsElement, tolerance = 1) {
    this.layer = layer;
    this.tolerance = tolerance;
    this.referenceId = elements[0]?.id ?? '';
    for (const el of elements) {
      const world = preciseMapper(layer, el), local = preciseMapper(el, layer);
      if (!world || !local || !Object.values(local(0, 0)).every(Number.isFinite)) continue;
      const written = el.getAttribute('d') ?? '';
      this.entries.push({ el, world, local, written, session: new PathEditSession(written, el.getAttribute(POINT_MODES_ATTR)) });
    }
    this.findMatches();
  }

  setTolerance(value: number): void {
    this.tolerance = value;
    this.selected.clear();
    this.findMatches();
  }

  private findMatches(): void {
    const radius = Math.max(1e-5, this.tolerance);
    const groups: SharedAnchor[] = [];
    const cells = new Map<string, SharedAnchor[]>();
    const cell = (p: Point) => [Math.floor(p.x / radius), Math.floor(p.y / radius)];
    for (const entry of this.entries) {
      const members = entry.session.model.subpaths.flatMap(subpath => subpath.anchors.map((anchor, index) => ({ entry, anchor, subpath, index })));
      const candidates: { member: Member; group: SharedAnchor; distance: number }[] = [];
      for (const member of members) {
        const p = position(member), [x, y] = cell(p);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          for (const group of cells.get(`${x+dx}:${y+dy}`) ?? []) {
            // Every pair must be close: A~B and B~C must not chain distant A/C.
            if (!group.members.every(m => Math.hypot(position(m).x-p.x, position(m).y-p.y) <= radius)) continue;
            const q = position(group.members[0]);
            candidates.push({ member, group, distance: Math.hypot(q.x-p.x, q.y-p.y) });
          }
        }
      }
      // One-to-one across paths. Nearby anchors on the SAME path never merge.
      candidates.sort((a, b) => a.distance - b.distance);
      const used = new Set<Member>(), occupied = new Set<SharedAnchor>();
      for (const { member, group } of candidates) {
        if (used.has(member) || occupied.has(group)) continue;
        group.members.push(member); used.add(member); occupied.add(group);
      }
      for (const member of members) if (!used.has(member)) {
        const group = { members: [member] }, key = cell(position(member)).join(':');
        groups.push(group);
        const bucket = cells.get(key) ?? []; bucket.push(group); cells.set(key, bucket);
      }
    }
    this.anchors = groups.filter(g => g.members.length > 1);
    this.handles = [];
    const groupOf = new Map<Anchor, number>();
    this.anchors.forEach((g, i) => g.members.forEach(m => groupOf.set(m.anchor, i)));
    // Pair segment endpoints, not control-point positions. This permits imperfect
    // curves and reversed paths, but never pairs handles on divergent branches.
    this.anchors.forEach((group, anchorIndex) => {
      const sides = new Map<number, HandleMember[]>();
      for (const m of group.members) {
        const sp = m.subpath, i = m.index;
        for (const which of ['in', 'out'] as const) {
          const next = i + (which === 'out' ? 1 : -1);
          if (!sp.closed && (next < 0 || next >= sp.anchors.length)) continue;
          const other = sp.anchors[(next + sp.anchors.length) % sp.anchors.length];
          const neighbor = groupOf.get(other);
          if (neighbor === undefined || neighbor === anchorIndex) continue;
          const bucket = sides.get(neighbor) ?? []; bucket.push({ ...m, which }); sides.set(neighbor, bucket);
        }
      }
      for (const members of sides.values()) {
        // Two-node loops have two sides to the same neighbor: don't guess which.
        const unambiguous = members.filter(m => members.filter(n => n.entry === m.entry).length === 1);
        if (unambiguous.length > 1) this.handles.push({ anchor: anchorIndex, members: unambiguous });
      }
    });
  }

  valid(ids: string[]): boolean {
    return ids.length === this.entries.length && this.entries.every(e => {
      if (!ids.includes(e.el.id) || !e.el.isConnected || isLockedEl(e.el) || e.el.getAttribute('d') !== e.written) return false;
      for (let el: Element | null = e.el; el && el !== this.layer; el = el.parentElement) if (getComputedStyle(el).display === 'none') return false;
      const now = preciseMapper(this.layer, e.el);
      return !!now && [[0, 0], [1, 0], [0, 1]].every(([x, y]) => same(now(x, y), e.world(x, y)));
    });
  }
  private reference<T extends Member>(members: T[]): T | undefined { return members.find(m => m.entry.el.id === this.referenceId); }
  point(i: number): Point { const g = this.anchors[i]; return position(this.reference(g.members) ?? g.members[0]); }
  handleVisible(i: number): boolean { return this.handles[i].members.some(hasHandle); }
  handlePoint(i: number): Point {
    const members = this.handles[i].members, ref = this.reference(members);
    return handlePosition(ref && hasHandle(ref) ? ref : members.find(hasHandle) ?? members[0]);
  }
  memberPoints(i: number): Point[] { return this.anchors[i].members.map(position); }
  memberHandlePoints(i: number): Point[] { return this.handles[i].members.filter(hasHandle).map(handlePosition); }
  get matchableCount(): number { return [...this.selected].filter(i => !!this.reference(this.anchors[i].members)).length; }

  selectionType(): AnchorType | null {
    const types = new Set([...this.selected].flatMap(i => this.anchors[i].members.map(m => m.anchor.type)));
    return types.size === 1 ? [...types][0] : null;
  }

  setSelectedType(type: AnchorType): boolean {
    if (!this.selected.size || this.selectionType() === type) return false;
    const existingHandles = new Set(this.handles.flatMap(h => h.members.filter(hasHandle)));
    const changed = new Set<Entry>();
    for (const i of this.selected) for (const m of this.anchors[i].members) {
      setAnchorType(m.subpath, m.index, type); changed.add(m.entry);
    }
    // Seed shared sides from one reference tangent, including reversed paths.
    // Copy vectors so tolerant (not yet welded) anchors retain their offsets.
    if (type !== 'corner') for (const h of this.handles) {
      if (!this.selected.has(h.anchor)) continue;
      const source = this.reference(h.members) ?? h.members[0];
      const a = position(source), p = handlePosition(source);
      for (const m of h.members) {
        // Broken releases coupling without changing existing curve geometry.
        if (type === 'broken' && existingHandles.has(m)) continue;
        const b = position(m);
        this.applyHandle(m, { x: b.x+p.x-a.x, y: b.y+p.y-a.y });
      }
    }
    this.write(changed);
    return true;
  }

  /** Explicit weld to the chosen reference. Merely changing tolerance never edits geometry. */
  matchSelected(): boolean {
    const changed = new Set<Entry>();
    for (const i of this.selected) {
      const group = this.anchors[i], ref = this.reference(group.members);
      if (!ref) continue;
      const target = position(ref);
      for (const m of group.members) {
        if (m === ref || same(position(m), target, 1e-9)) continue;
        this.translateMember(m, target); changed.add(m.entry);
      }
      for (const h of this.handles.filter(h => h.anchor === i)) {
        const source = this.reference(h.members);
        if (!source) continue;
        const point = handlePosition(source), present = hasHandle(source);
        for (const m of h.members) {
          if (m === source || (hasHandle(m) === present && (!present || same(handlePosition(m), point, 1e-9)))) continue;
          if (present) {
            const p = m.entry.local(point.x, point.y);
            m.anchor[`${m.which}X`] = p.x; m.anchor[`${m.which}Y`] = p.y;
          } else { delete m.anchor[`${m.which}X`]; delete m.anchor[`${m.which}Y`]; }
          m.anchor.type = 'broken'; changed.add(m.entry);
        }
      }
    }
    this.write(changed);
    return changed.size > 0;
  }

  private translateMember(m: Member, target: Point): void {
    const p = m.entry.local(target.x, target.y), dx = p.x-m.anchor.x, dy = p.y-m.anchor.y;
    m.anchor.x = p.x; m.anchor.y = p.y;
    for (const which of ['in', 'out'] as const) if (hasHandle({ ...m, which })) {
      m.anchor[`${which}X`]! += dx; m.anchor[`${which}Y`]! += dy;
    }
  }
  move(dx: number, dy: number): void {
    const changed = new Set<Entry>();
    for (const i of this.selected) for (const m of this.anchors[i].members) {
      changed.add(m.entry);
      const p = position(m); this.translateMember(m, { x: p.x + dx, y: p.y + dy });
    }
    this.write(changed);
  }
  private applyHandle(m: HandleMember, p: Point, alt = false): void {
    const opposite = m.which === 'in' ? 'out' : 'in';
    const other = { ...m, which: opposite } as HandleMember;
    const a = position(m), old = handlePosition(other);
    const length = Math.hypot(old.x-a.x, old.y-a.y);
    const local = m.entry.local(p.x, p.y);
    m.anchor[`${m.which}X`] = local.x; m.anchor[`${m.which}Y`] = local.y;
    if (alt) m.anchor.type = 'broken';
    if (m.anchor.type === 'smooth' && hasHandle(other)) {
      const dx = p.x-a.x, dy = p.y-a.y, distance = Math.hypot(dx, dy) || 1;
      const q = m.entry.local(a.x-dx/distance*length, a.y-dy/distance*length);
      m.anchor[`${opposite}X`] = q.x; m.anchor[`${opposite}Y`] = q.y;
    }
  }
  moveHandle(i: number, p: Point, alt = false): void {
    for (const m of this.handles[i].members) this.applyHandle(m, p, alt);
    this.write(new Set(this.handles[i].members.map(m => m.entry)));
  }
  private write(changed: Set<Entry>): void {
    for (const e of changed) {
      // Independent local coordinate spaces need more than the usual four decimals.
      e.written = serializePath(e.session.model, 12);
      e.el.setAttribute('d', e.written);
      writePointModes(e.el, e.session.model);
    }
  }
}
