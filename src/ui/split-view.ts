import { portableSvg } from '../core/raster-assets';
// ---------------------------------------------------------------------------
// Split view — the LAYOUT half of the two-editor-groups feature. The tab model
// (which tab is in which group, focus, drag-between-panes) lives in
// core/document-manager.ts; the tab STRIPS are rendered by ui/tab-bar.ts. This
// module owns the canvas layout: showing/hiding the second pane, which side is
// live, and painting the non-live group's document into the preview pane.
//
// There is one live AppState / canvas, so only the FOCUSED group is a real editor;
// the other group's pane is an <img> snapshot of its document (isolated, so its
// shape-N / defs ids can't collide with the live canvas). Clicking that pane calls
// docs.focusGroup(), which swaps which document is live (the proven tab
// serialize/load path) — and since group 0 is always the left column and group 1
// the right, the live #canvas-area just moves columns (`live-right`) so each
// document stays on its own side.
// ---------------------------------------------------------------------------

import type { DocumentManager } from '../core/document-manager';
import type { Artboard } from '../core/types';
import type { ViewState } from '../core/canvas';
import { renderFrameGuides } from './frame-guides';

let docs: DocumentManager;
let onLayoutChange: () => void;

const workspace = () => document.getElementById('workspace')!;

export function setupSplitView(deps: {
  docs: DocumentManager;
  onLayoutChange: () => void;
}): void {
  docs = deps.docs;
  onLayoutChange = deps.onLayoutChange;

  // Clicking the non-live pane focuses that group (makes its document live).
  document.getElementById('split-preview')?.addEventListener('click', () => {
    docs.focusGroup(otherGroup());
  });
  const body = document.querySelector<HTMLElement>('.split-preview-body');
  if (body) new ResizeObserver(() => {
    if (docs.splitOn) renderPreview(body);
  }).observe(body);

  setupGutterResize();
}

/** Toggle split view on/off. Driven by the View ▸ Split View command (commands.ts);
 *  updateSplitView (next render) applies the layout and refits the canvas. */
export function toggleSplitView(): void {
  if (docs) docs.toggleSplit();
}

/** Whether the workspace is currently split — for the View menu's checkmark. */
export function isSplitActive(): boolean {
  return !!(docs && docs.splitOn);
}

/** Drag the divider to change how the two panes share the width. Adjusts the
 *  --split-left / --split-right fr ratios on #workspace and refits the live canvas. */
function setupGutterResize(): void {
  const gutter = document.getElementById('split-gutter');
  if (!gutter) return;
  let raf = 0;
  gutter.addEventListener('pointerdown', (e) => {
    if (!docs.splitOn) return;
    e.preventDefault();
    gutter.setPointerCapture(e.pointerId);
    gutter.classList.add('dragging');

    const move = (ev: PointerEvent) => {
      // The two panes span from the left strip's left edge to the right strip's
      // right edge (strips are pinned to their group's column). Place the gutter
      // centre at the pointer, clamped so neither pane gets too small.
      const a = document.getElementById('tabs-group-0')?.getBoundingClientRect();
      const b = document.getElementById('tabs-group-1')?.getBoundingClientRect();
      if (!a || !b) return;
      const gutterW = 8;
      const usable = (b.right - a.left) - gutterW;
      if (usable <= 0) return;
      let leftW = ev.clientX - a.left - gutterW / 2;
      leftW = Math.max(usable * 0.2, Math.min(usable * 0.8, leftW));
      const f = leftW / usable;
      const ws = workspace();
      ws.style.setProperty('--split-left', `${f}fr`);
      ws.style.setProperty('--split-right', `${1 - f}fr`);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; onLayoutChange(); });
    };
    const up = (ev: PointerEvent) => {
      gutter.releasePointerCapture(ev.pointerId);
      gutter.classList.remove('dragging');
      gutter.removeEventListener('pointermove', move);
      gutter.removeEventListener('pointerup', up);
      onLayoutChange();
    };
    gutter.addEventListener('pointermove', move);
    gutter.addEventListener('pointerup', up);
  });
}

/** The group currently shown in the preview pane = the one that isn't focused. */
function otherGroup(): 0 | 1 { return docs.focusedGroup === 0 ? 1 : 0; }

/** Reflect the document model's split state into the DOM. Called every render
 *  (from onStateChange) so entering/leaving split, focus swaps, and tab changes
 *  all stay in sync without any per-edit bookkeeping. */
export function updateSplitView(): void {
  if (!docs) return; // may fire from docs.onChange before setupSplitView wires up
  const ws = workspace();
  const split = docs.splitOn;
  const preview = document.getElementById('split-preview');
  const gutter = document.getElementById('split-gutter');

  const wasSplit = ws.classList.contains('split');
  const prevLiveRight = ws.classList.contains('live-right');

  ws.classList.toggle('split', split);
  ws.classList.toggle('live-right', split && docs.focusedGroup === 1);
  if (preview) preview.hidden = !split;
  if (gutter) gutter.hidden = !split;

  const body = preview?.querySelector<HTMLElement>('.split-preview-body');
  if (split && body) renderPreview(body);
  else {
    previewGeneration++; previewKey = ''; previewTab = null; pendingPreview = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null;
    body?.replaceChildren();
  }

  // Measure the new column before it paints, keeping the document's zoom and
  // world center even when the two panes have different widths.
  if (wasSplit !== split || prevLiveRight !== ws.classList.contains('live-right')) {
    onLayoutChange();
  }
}

function previewMarkup(svg: string, view: ViewState | null, width: number, height: number): string {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement as unknown as SVGSVGElement;
  let zoom: number;
  if (view) {
    const box = view.viewBox;
    zoom = view.zoom;
    const w = width / zoom, h = height / zoom;
    root.setAttribute('viewBox', `${box.x + (box.w - w) / 2} ${box.y + (box.h - h) / 2} ${w} ${h}`);
  } else {
    const box = root.viewBox.baseVal;
    zoom = Math.min(width / box.width, height / box.height);
  }
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  const metadata = root.querySelector('metadata.svgmaker-state');
  if (metadata?.textContent) {
    const { artboards, canvasBg } = JSON.parse(metadata.textContent) as { artboards: Artboard[]; canvasBg: string | null };
    if (canvasBg) root.style.backgroundColor = canvasBg;
    renderFrameGuides({ artboards }, root, zoom);
  }
  return new XMLSerializer().serializeToString(root);
}

/** Draw the non-focused group's document into the preview pane as an isolated <img>. */
let previewGeneration = 0;
let previewUrl: string | null = null;
let previewKey = '';
let previewTab: string | null = null;
let previewWorking = false;
let pendingPreview: { svg: string; body: HTMLElement; generation: number } | null = null;
function renderPreview(body: HTMLElement): void {
  const shownId = docs.shownInGroup(otherGroup());
  const snapshot = shownId ? docs.tabPreview(shownId) : null;
  const { width, height } = body.getBoundingClientRect();
  if (!width || !height) return;
  const key = `${shownId}:${width}:${height}:${JSON.stringify(snapshot?.view)}:${snapshot?.svg}`;
  if (key === previewKey) return;
  previewKey = key; const generation = ++previewGeneration;
  if (shownId !== previewTab) body.replaceChildren();
  previewTab = shownId;
  if (!snapshot?.svg) {
    if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null;
    pendingPreview = null;
    body.innerHTML = '<div class="split-preview-empty">Empty document — click to start editing</div>';
    return;
  }
  pendingPreview = { svg: previewMarkup(snapshot.svg, snapshot.view, width, height), body, generation };
  void drainPreview();
}
async function drainPreview(): Promise<void> {
  if (previewWorking) return;
  previewWorking = true;
  try {
    while (pendingPreview) {
      const job = pendingPreview; pendingPreview = null;
      const blob = await portableSvg(job.svg, true);
      if (job.generation !== previewGeneration) continue;
      const img = document.createElement('img'); img.alt = ''; img.draggable = false;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob); img.src = previewUrl;
      job.body.replaceChildren(img);
    }
  } catch { previewKey = ''; }
  finally { previewWorking = false; }
}
