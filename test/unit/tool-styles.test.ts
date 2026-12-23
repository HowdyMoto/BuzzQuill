import { describe, expect, it } from 'vitest';
import { ToolStyleMemory, type BornStyle } from '../../src/core/tool-styles';
import type { ShapeData, ShapeStyle } from '../../src/core/types';

const baseStyle = (): ShapeStyle => ({ fill: '#FFFFFF', stroke: '#000000', strokeWidth: 1, opacity: 1, strokeLinecap: 'butt' });
const shape = (id: string, type: ShapeData['type'], style: Partial<ShapeStyle>): ShapeData =>
  ({ id, type, name: id, visible: true, locked: false, element: null as unknown as SVGElement, style: { ...baseStyle(), ...style } }) as ShapeData;

function setup() {
  const shapes = new Map<string, ShapeData>();
  const base: BornStyle = { style: baseStyle(), fillNone: false, strokeNone: false };
  const memory = new ToolStyleMemory({ base: () => base, findShape: (id) => shapes.get(id) ?? null });
  const draw = (tool: string, s: ShapeData) => { shapes.set(s.id, s); memory.noteDrawn(tool, s); return s; };
  return { memory, shapes, base, draw };
}

describe('ToolStyleMemory', () => {
  it('a tool that has drawn nothing uses the fixed base', () => {
    const { memory, base } = setup();
    expect(memory.styleFor('line')).toBe(base);
    expect(memory.active).toBe(false);
  });

  it('restyling the shape a tool drew changes what that tool draws next — and only that tool', () => {
    const { memory, draw } = setup();
    const line = draw('line', shape('shape-1', 'line', { fill: 'none' }));
    Object.assign(line.style, { stroke: '#FF0000', strokeWidth: 6, strokeLinecap: 'round', strokeDasharray: '4 2' });
    memory.sync(['shape-1']);
    const next = memory.styleFor('line');
    expect(next.style).toMatchObject({ stroke: '#FF0000', strokeWidth: 6, strokeLinecap: 'round', strokeDasharray: '4 2' });
    expect(next.strokeNone).toBe(false);
    expect(memory.styleFor('rect').style).toMatchObject({ stroke: '#000000', strokeWidth: 1 });
  });

  it('never learns from an edit made while its shape is not selected', () => {
    const { memory, draw } = setup();
    const rect = draw('rect', shape('shape-1', 'rect', {}));
    rect.style.strokeWidth = 74.5;
    memory.sync([]);
    memory.sync(['shape-9']);
    expect(memory.styleFor('rect').style.strokeWidth).toBe(1);
  });

  it('keeps the remembered style after its shape is deleted', () => {
    const { memory, shapes, draw } = setup();
    const rect = draw('rect', shape('shape-1', 'rect', {}));
    rect.style.fill = '#00AA00';
    memory.sync(['shape-1']);
    shapes.delete('shape-1');
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect').style.fill).toBe('#00AA00');
  });

  it('"none" sets the flag and keeps a colour to come back to', () => {
    const { memory, draw } = setup();
    const rect = draw('rect', shape('shape-1', 'rect', { fill: '#123456' }));
    rect.style.fill = 'none';
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect')).toMatchObject({ fillNone: true, style: { fill: '#123456' } });
    rect.style.fill = '#ABCDEF';
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect')).toMatchObject({ fillNone: false, style: { fill: '#ABCDEF' } });
  });

  it('does not carry gradient/pattern paint or a Mixed colour', () => {
    const { memory, draw } = setup();
    const rect = draw('rect', shape('shape-1', 'rect', { fill: '#111111' }));
    rect.style.fill = 'url(#grad-3)';
    rect.style.stroke = '#222222'; rect.style.strokeMixed = true;
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect').style).toMatchObject({ fill: '#111111', stroke: '#000000' });
  });

  it('forget returns every tool to the base', () => {
    const { memory, base, draw } = setup();
    draw('rect', shape('shape-1', 'rect', { fill: '#FF00FF' }));
    expect(memory.active).toBe(true);
    memory.forget();
    expect(memory.styleFor('rect')).toBe(base);
    expect(memory.active).toBe(false);
  });

  it('after a document switch it keeps the style but stops following the id', () => {
    const { memory, shapes, draw } = setup();
    draw('rect', shape('shape-1', 'rect', { fill: '#FF00FF' }));
    memory.detach();
    shapes.set('shape-1', shape('shape-1', 'rect', { fill: '#000001' })); // another document's shape-1
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect').style.fill).toBe('#FF00FF');
  });

  it('ignores an id that now belongs to a different kind of shape', () => {
    const { memory, shapes, draw } = setup();
    draw('rect', shape('shape-1', 'rect', { fill: '#FF00FF' }));
    shapes.set('shape-1', shape('shape-1', 'ellipse', { fill: '#000001' }));
    memory.sync(['shape-1']);
    expect(memory.styleFor('rect').style.fill).toBe('#FF00FF');
  });
});
