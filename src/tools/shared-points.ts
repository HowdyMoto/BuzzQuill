import { BaseTool } from './base';
import type { Point } from '../core/types';
import { showToast } from '../ui/toast';
import { createMarqueeRect } from '../ui/overlay-chrome';
import { snapPointToGrid } from '../core/grid-snap';

export class SharedPointsTool extends BaseTool {
  name = 'sharedPoints';
  private last: Point | null = null;
  private marquee: Point | null = null;
  private marqueeSelection = new Set<number>();
  private handle: number | null = null;
  private dirty = false;
  private dragAnchor: number | null = null;
  private grab: Point = { x: 0, y: 0 };

  activate(): void {
    const eligible = this.state.canEditSharedPoints();
    if (!this.state.beginSharedPathEdit()) {
      showToast(eligible
        ? 'No shared points found. Select overlapping paths with anchors at the same positions.'
        : 'Shared-point editing needs two or more unlocked, visible paths. Select the paths themselves rather than their groups.');
      // setTool completes its current switch before returning to Select.
      queueMicrotask(() => { if (this.state.currentTool === 'sharedPoints') this.state.requestTool?.('select'); });
    }
  }
  deactivate(): void {
    this.finish();
    this.state.sharedPathEdit = null;
    this.state.refreshSharedPathEdit();
  }
  onMouseDown(pt: Point, e: MouseEvent): void {
    const s = this.state.sharedPathEdit;
    if (!s) return;
    const tol = 8 / this.canvas.getZoom();
    const hit = (p: Point) => Math.hypot(p.x - pt.x, p.y - pt.y) <= tol;
    this.handle = s.handles.findIndex((h, i) => s.handleVisible(i) && s.selected.has(h.anchor) && s.memberHandlePoints(i).some(hit));
    if (this.handle < 0) this.handle = null;
    if (this.handle !== null) { this.last = pt; return; }
    const i = s.anchors.findIndex((_, i) => s.memberPoints(i).some(hit));
    if (i >= 0) {
      if (e.shiftKey && s.selected.has(i)) { s.selected.delete(i); }
      else {
        if (!e.shiftKey && !s.selected.has(i)) s.selected.clear();
        s.selected.add(i); this.last = pt; this.dragAnchor = i;
        const p = s.point(i); this.grab = { x: p.x - pt.x, y: p.y - pt.y };
      }
    } else {
      this.marquee = pt; this.marqueeSelection = e.shiftKey ? new Set(s.selected) : new Set();
      if (!e.shiftKey) s.selected.clear();
    }
    this.state.refreshSharedPathEdit();
  }
  onMouseMove(pt: Point, e: MouseEvent): void {
    const s = this.state.sharedPathEdit;
    if (!s) return;
    if (this.last) {
      let dx = pt.x - this.last.x, dy = pt.y - this.last.y;
      if (this.handle === null && this.dragAnchor !== null && !e.ctrlKey && !e.metaKey) {
        const owner = s.anchors[this.dragAnchor].members[0].entry.el;
        const grid = this.state.activeGridSnap(owner.closest('[data-frame]')?.id);
        if (grid) {
          const snapped = snapPointToGrid({ x: pt.x + this.grab.x, y: pt.y + this.grab.y }, grid);
          const current = s.point(this.dragAnchor); dx = snapped.x - current.x; dy = snapped.y - current.y;
        }
      }
      if (!dx && !dy) return;
      this.state.setInteractive(true);
      if (this.handle !== null) { const p = s.handlePoint(this.handle); s.moveHandle(this.handle, { x: p.x + dx, y: p.y + dy }, e.altKey); }
      else s.move(dx, dy);
      this.last = pt; this.dirty = true;
      this.state.refreshSharedPathEdit();
    } else if (this.marquee) {
      s.selected = new Set(this.marqueeSelection);
      const x = Math.min(pt.x, this.marquee.x), y = Math.min(pt.y, this.marquee.y);
      const w = Math.abs(pt.x - this.marquee.x), h = Math.abs(pt.y - this.marquee.y);
      s.anchors.forEach((_, i) => { const p = s.point(i); if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) s.selected.add(i); });
      this.state.refreshSharedPathEdit();
      let rect = this.svgCanvas.querySelector('[data-shared-marquee]');
      if (!rect) {
        rect = createMarqueeRect();
        rect.setAttribute('data-shared-marquee', '');
        this.svgCanvas.querySelector('#guides-layer')!.appendChild(rect);
      }
      for (const [key, value] of Object.entries({ x, y, width: w, height: h })) rect.setAttribute(key, String(value));
    }
  }
  onMouseUp(): void { this.finish(); }
  private finish(): void {
    this.svgCanvas.querySelector('[data-shared-marquee]')?.remove();
    if (this.dirty && this.state.sharedPathEdit) this.state.saveHistory();
    this.dirty = false; this.last = null; this.marquee = null; this.handle = null; this.dragAnchor = null;
    this.state.setInteractive(false);
    this.state.refreshSharedPathEdit();
  }
  onKeyDown(e: KeyboardEvent): void {
    const s = this.state.sharedPathEdit;
    if (e.key === 'Escape' || e.key === 'Enter') { this.state.requestTool?.('select'); e.preventDefault(); return; }
    if (!s) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      s.anchors.forEach((_, i) => s.selected.add(i)); e.preventDefault();
      this.state.refreshSharedPathEdit(); return;
    }
    const delta: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    if (delta[e.key]) {
      e.preventDefault();
      if (s.selected.size) { const d = delta[e.key], n = e.shiftKey ? 10 : 1; s.move(d.x * n, d.y * n); this.state.saveHistory(); this.state.refreshSharedPathEdit(); }
    }
    // Deleting whole selected paths while their shared points are active is surprising.
    if (e.key === 'Delete' || e.key === 'Backspace') e.preventDefault();
  }
}
