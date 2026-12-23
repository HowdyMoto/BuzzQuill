import type { AppState } from '../core/state';
import type { CanvasController } from '../core/canvas';
import type { Point, ShapeData } from '../core/types';
import type { BornStyle } from '../core/tool-styles';
import { applyStrokeAlignment } from '../core/stroke-align';
import { isLockedEl } from '../core/locks';

export interface Tool {
  name: string;
  onMouseDown(pt: Point, e: MouseEvent): void;
  onMouseMove(pt: Point, e: MouseEvent): void;
  onMouseUp(pt: Point, e: MouseEvent): void;
  onDoubleClick?(pt: Point, e: MouseEvent): void;
  onKeyDown?(e: KeyboardEvent): void;
  activate?(): void;
  deactivate?(): void;
  /** Refresh tool-owned chrome after zoom/pan. */
  onViewChange?(): void;
}

export abstract class BaseTool implements Tool {
  abstract name: string;
  protected state: AppState;
  protected canvas: CanvasController;
  protected svgCanvas: SVGSVGElement;
  protected NS = 'http://www.w3.org/2000/svg';

  constructor(state: AppState, canvas: CanvasController, svgCanvas: SVGSVGElement) {
    this.state = state;
    this.canvas = canvas;
    this.svgCanvas = svgCanvas;
  }

  abstract onMouseDown(pt: Point, e: MouseEvent): void;
  abstract onMouseMove(pt: Point, e: MouseEvent): void;
  abstract onMouseUp(pt: Point, e: MouseEvent): void;

  /**
   * The press target to resolve, seen THROUGH locked artwork (see core/locks.ts):
   * the topmost unlocked artwork under the pointer, else whatever lies below the
   * artwork (the pasteboard), so a press on a locked shape behaves as a press on
   * what's beneath it — tracing over a locked image starts a marquee, not a drag.
   */
  protected unlockedTarget(target: SVGElement, e: MouseEvent): SVGElement {
    const layer = document.getElementById('drawing-layer');
    if (!layer || !layer.contains(target) || !isLockedEl(target)) return target;
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!layer.contains(el)) return el as SVGElement;     // below the artwork
      if (!isLockedEl(el)) return el as SVGElement;         // unlocked artwork under the locked one
    }
    return this.svgCanvas;
  }

  /** The style a shape drawn by THIS tool is born with — the tool's last-used
   *  style this session, else the fixed default (see core/tool-styles.ts). Every
   *  drawing tool reads paint from here, never from `state.defaultStyle` directly. */
  protected get born(): BornStyle {
    return this.state.newShapeStyle(this.name);
  }

  /** Add a shape this tool just drew, and remember it as the tool's last shape so
   *  the next one starts with the same style. */
  protected addDrawn(shape: ShapeData, origin?: Point): void {
    this.state.addShape(shape, origin);
    this.state.noteToolShape(this.name, shape);
  }

  /** The stroke attributes beyond colour and width — dash, cap, join. Written only
   *  when they differ from SVG's own defaults, so an ordinary shape stays terse. */
  protected applyStrokeDetail(el: SVGElement): void {
    const s = this.born.style;
    if (s.strokeDasharray) el.setAttribute('stroke-dasharray', s.strokeDasharray);
    if (s.strokeDashoffset) el.setAttribute('stroke-dashoffset', String(s.strokeDashoffset));
    if (s.strokeLinecap && s.strokeLinecap !== 'butt') el.setAttribute('stroke-linecap', s.strokeLinecap);
    if (s.strokeLinejoin && s.strokeLinejoin !== 'miter') el.setAttribute('stroke-linejoin', s.strokeLinejoin);
    if ((s.strokeMiterlimit ?? 4) !== 4) el.setAttribute('stroke-miterlimit', String(s.strokeMiterlimit));
    if ((s.strokeOpacity ?? 1) !== 1) el.setAttribute('stroke-opacity', String(s.strokeOpacity));
    if (s.strokeNonScaling) el.setAttribute('vector-effect', 'non-scaling-stroke');
  }

  protected applyStyle(el: SVGElement): void {
    const { style: s, fillNone, strokeNone } = this.born;
    el.setAttribute('fill', fillNone ? 'none' : s.fill);
    el.setAttribute('stroke', strokeNone ? 'none' : s.stroke);
    el.setAttribute('stroke-width', String(s.strokeWidth));
    if (s.opacity !== 1) {
      el.setAttribute('opacity', String(s.opacity));
    }
    if ((s.fillOpacity ?? 1) !== 1) {
      el.setAttribute('fill-opacity', String(s.fillOpacity));
    }
    this.applyStrokeDetail(el);
    if (s.strokeAlign && s.strokeAlign !== 'center') {
      applyStrokeAlignment(el, el.tagName.toLowerCase() as ShapeData['type'], s.strokeAlign, s.strokeWidth);
    }
  }
}
