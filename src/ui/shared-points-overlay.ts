import type { AppState } from '../core/state';
import { tokens } from './tokens';

const NS = 'http://www.w3.org/2000/svg';
let status: HTMLDivElement | null = null;

export function renderSharedPoints(state: AppState, layer: SVGGElement, zoom: number): void {
  layer.querySelector('[data-shared-overlay]')?.remove();
  const s = state.sharedPathEdit;
  if (!status) {
    status = document.createElement('div');
    status.className = 'shared-points-status';
    status.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); state.requestTool?.('select'); }
      // Let native button activation run without the canvas treating Enter as Done
      // or Space as temporary pan.
      if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest('button')) e.stopPropagation();
    });
    const header = document.createElement('div'); header.className = 'shared-points-row';
    const text = document.createElement('span');
    text.setAttribute('role', 'status'); text.className = 'shared-points-count';
    header.appendChild(text);
    const done = document.createElement('button');
    done.textContent = 'Done'; done.title = 'Finish shared-point editing (Esc)';
    done.addEventListener('click', () => state.requestTool?.('select'));
    header.appendChild(done); status.appendChild(header);
    const controls = document.createElement('div'); controls.className = 'shared-points-row shared-points-controls';
    const toleranceLabel = document.createElement('label'); toleranceLabel.textContent = 'Tolerance ';
    const tolerance = document.createElement('input'); tolerance.type = 'number';
    tolerance.min = '0'; tolerance.max = '100'; tolerance.step = 'any';
    tolerance.setAttribute('aria-label', 'Matching tolerance');
    tolerance.title = 'Maximum distance in SVG units. 0 = exact. Changes matching only; artwork stays unchanged.';
    tolerance.addEventListener('change', () => {
      if (tolerance.value.trim() && tolerance.validity.valid) state.setSharedPointTolerance(tolerance.valueAsNumber);
      tolerance.value = String(state.sharedPointTolerance);
    });
    toleranceLabel.appendChild(tolerance); toleranceLabel.append(' units'); controls.appendChild(toleranceLabel);
    const referenceLabel = document.createElement('label'); referenceLabel.textContent = 'Match to ';
    const reference = document.createElement('select'); reference.setAttribute('aria-label', 'Reference path');
    reference.title = 'This path stays unchanged. Selected matching points on other paths copy its positions and handles.';
    reference.addEventListener('change', () => state.setSharedPointReference(reference.value));
    referenceLabel.appendChild(reference); controls.appendChild(referenceLabel);
    const match = document.createElement('button'); match.textContent = 'Match points and handles';
    match.setAttribute('data-shared-match', '');
    match.title = 'Make selected points and corresponding curve handles identical to the reference path. One undo step.';
    match.addEventListener('click', () => state.matchSharedPoints()); controls.appendChild(match);
    status.appendChild(controls);
    const help = document.createElement('div'); help.className = 'shared-points-help'; status.appendChild(help);
    document.body.appendChild(status);
  }
  status.hidden = !s;
  if (!s) return;
  status.querySelector('.shared-points-count')!.textContent = `Shared points · ${s.entries.length} paths · ${s.anchors.length} shared`;
  const tolerance = status.querySelector('input')!;
  if (document.activeElement !== tolerance) tolerance.value = String(s.tolerance);
  tolerance.disabled = state.interactive;
  const reference = status.querySelector('select')!;
  const names = s.entries.map(e => [e.el.id, e.el.getAttribute('data-name') || `Path ${e.el.id.replace('shape-', '#')}`]);
  const key = JSON.stringify(names);
  if (reference.dataset.paths !== key) {
    reference.replaceChildren(...names.map(([id, name]) => { const option = document.createElement('option'); option.value = id; option.textContent = name; return option; }));
    reference.dataset.paths = key;
  }
  reference.value = s.referenceId; reference.disabled = state.interactive;
  status.querySelector<HTMLButtonElement>('[data-shared-match]')!.disabled = state.interactive || !s.matchableCount;
  status.querySelector('.shared-points-help')!.textContent = !s.anchors.length
    ? 'No shared points within this tolerance. Increase it to include nearby points.'
    : !s.selected.size ? 'Select points to match. Tolerance never moves artwork; dragging keeps existing offsets.'
    : `${s.matchableCount} selected groups on the reference path will match. Select both ends to match an entire curve.`;
  const bounds = layer.ownerSVGElement!.getBoundingClientRect();
  status.style.left = `${bounds.x + bounds.width / 2}px`;
  status.style.bottom = `${window.innerHeight - bounds.bottom + 64}px`;
  status.style.width = `${Math.min(700, bounds.width - 32)}px`;
  status.title = 'Drag or box-select shared points. Choose Corner, Smooth, or Broken in the Point controls. Alt-drag breaks handle alignment. Esc finishes editing.';
  const group = document.createElementNS(NS, 'g');
  group.setAttribute('data-shared-overlay', ''); layer.appendChild(group);
  const draw = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(NS, tag);
    el.setAttribute('stroke', tokens.selectionAccent);
    el.setAttribute('stroke-width', '1.25'); el.setAttribute('vector-effect', 'non-scaling-stroke');
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    group.appendChild(el); return el;
  };
  s.handles.forEach((h, i) => {
    if (!s.selected.has(h.anchor) || !s.handleVisible(i)) return;
    const a = s.point(h.anchor), p = s.handlePoint(i);
    for (const q of s.memberHandlePoints(i)) if (Math.hypot(q.x-p.x, q.y-p.y) * zoom > 1) {
      draw('line', { x1: a.x, y1: a.y, x2: q.x, y2: q.y, opacity: .4, 'stroke-dasharray': '3 3', 'pointer-events': 'none' });
      draw('circle', { cx: q.x, cy: q.y, r: 2.6 / zoom, fill: 'none', opacity: .5, 'pointer-events': 'none' });
    }
    draw('line', { x1: a.x, y1: a.y, x2: p.x, y2: p.y, 'pointer-events': 'none' });
    draw('circle', { cx: p.x, cy: p.y, r: 3 / zoom, fill: tokens.selectionAccent, 'data-shared-handle': i, style: 'cursor:crosshair' });
  });
  s.anchors.forEach((g, i) => {
    const p = s.point(i), a = 3.2 / zoom;
    for (const q of s.memberPoints(i)) if (Math.hypot(q.x-p.x, q.y-p.y) * zoom > 1) {
      draw('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, opacity: .5, 'stroke-dasharray': '2 2', 'pointer-events': 'none' });
      draw('circle', { cx: q.x, cy: q.y, r: 3 / zoom, fill: 'none', opacity: .5, 'pointer-events': 'none' });
    }
    draw('circle', { cx: p.x, cy: p.y, r: 6 / zoom, fill: 'none', 'pointer-events': 'none' });
    const attrs = { fill: s.selected.has(i) ? tokens.selectionAccent : 'white', 'data-shared-anchor': i, style: 'cursor:move' };
    if (g.members.every(m => m.anchor.type === 'smooth')) {
      draw('path', { ...attrs, d: `M${p.x} ${p.y-a*1.3}l${a*1.3} ${a*1.3}l${-a*1.3} ${a*1.3}l${-a*1.3} ${-a*1.3}Z` });
    } else draw('rect', { ...attrs, x: p.x-a, y: p.y-a, width: a*2, height: a*2 });
  });
}
