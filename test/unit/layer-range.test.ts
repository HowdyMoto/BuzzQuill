import { describe, expect, it } from 'vitest';
import { layerRangeIds, type RangeRow } from '../../src/ui/layer-range';

const row = (id: string, ancestorIds: string[] = [], isFrame = false): RangeRow => ({ id, ancestorIds, isFrame });

// Top-level: a loose shape, a frame holding three shapes and an expanded group,
// another loose shape, and a second (collapsed) frame.
const rows: RangeRow[] = [
  row('top'),
  row('frameA', [], true),
  row('a1', ['frameA']),
  row('group', ['frameA']),
  row('g1', ['frameA', 'group']),
  row('g2', ['frameA', 'group']),
  row('a2', ['frameA']),
  row('loose'),
  row('frameB', [], true),
  row('bottom'),
];

describe('layerRangeIds', () => {
  it('siblings inside a frame never pull in the frame', () => {
    expect(layerRangeIds(rows, 'a1', 'a2')).toEqual(['a1', 'group', 'a2']);
  });

  it('takes an expanded group between siblings as the group, not its contents', () => {
    expect(layerRangeIds(rows, 'a2', 'a1')).toEqual(['a1', 'group', 'a2']);
  });

  it('a range from outside a frame to a shape inside it skips the frame row', () => {
    expect(layerRangeIds(rows, 'top', 'a1')).toEqual(['top', 'a1']);
    expect(layerRangeIds(rows, 'a2', 'loose')).toEqual(['a2', 'loose']);
  });

  it('across levels, drops a group that would be selected with its own contents', () => {
    expect(layerRangeIds(rows, 'a1', 'g1')).toEqual(['a1', 'g1']);
    expect(layerRangeIds(rows, 'g2', 'a2')).toEqual(['g2', 'a2']);
  });

  it('a clicked container wins over what is inside it', () => {
    expect(layerRangeIds(rows, 'group', 'g2')).toEqual(['group']);
    expect(layerRangeIds(rows, 'frameA', 'a2')).toEqual(['frameA']);
  });

  it('loose shapes either side of a frame skip the frame', () => {
    expect(layerRangeIds(rows, 'top', 'loose')).toEqual(['top', 'loose']);
    expect(layerRangeIds(rows, 'loose', 'bottom')).toEqual(['loose', 'bottom']);
  });

  it('a range that starts or ends on a frame includes the frames in it', () => {
    expect(layerRangeIds(rows, 'frameA', 'frameB')).toEqual(['frameA', 'loose', 'frameB']);
    expect(layerRangeIds(rows, 'top', 'frameB')).toEqual(['top', 'frameA', 'loose', 'frameB']);
  });

  it('is the same range whichever end is the anchor', () => {
    expect(layerRangeIds(rows, 'loose', 'a1')).toEqual(layerRangeIds(rows, 'a1', 'loose'));
  });

  it('a single row ranges to itself, and an unknown end selects nothing', () => {
    expect(layerRangeIds(rows, 'g1', 'g1')).toEqual(['g1']);
    expect(layerRangeIds(rows, 'gone', 'a1')).toEqual([]);
  });
});
