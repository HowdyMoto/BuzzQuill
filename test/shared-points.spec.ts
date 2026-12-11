import { test, expect, type Page } from '@playwright/test';

async function fixture(page: Page, variant = 'normal') {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).state);
  return page.evaluate((variant) => {
    const s = (window as any).state;
    const frame = document.querySelector('[data-frame]')!;
    const ids: string[] = [];
    const paths = variant === 'none' ? ['M100 100L300 100', 'M105 100L305 100'] : [
      'M100 100C150 40 250 40 300 100L300 240L100 240Z',
      // Reversed and scaled; common curve runs from the second anchor to third.
      'M800 480L600 200C500 80 300 80 200 200L100 480Z',
    ];
    paths.forEach((d, i) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      el.id = s.nextId(); ids.push(el.id);
      el.setAttribute('d', d); el.setAttribute('fill', 'none');
      el.setAttribute('stroke', i ? '#d76c36' : '#3987ff'); el.setAttribute('stroke-width', i ? '2' : '5');
      if (variant !== 'none') el.setAttribute('transform', i ? 'translate(150 0) scale(.5)' : 'translate(150 0)');
      frame.appendChild(el);
    });
    s.rebuildShapesFromDOM(); s.selectedShapeIds = ids; s.saveHistory(); s.notify();
    return ids;
  }, variant);
}
async function geometry(page: Page, ids: string[]) {
  return page.evaluate(ids => ids.map(id => document.getElementById(id)!.getAttribute('d')), ids);
}
async function drag(page: Page, selector: string, dx: number, dy: number) {
  const b = (await page.locator(selector).boundingBox())!;
  await page.mouse.move(b.x+b.width/2, b.y+b.height/2);
  await page.mouse.down(); await page.mouse.move(b.x+b.width/2+dx, b.y+b.height/2+dy, { steps: 6 }); await page.mouse.up();
}

test('shared curve editing preserves correspondence across reversed/scaled paths, history and SVG reload', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const ids = await fixture(page);
  const before = await geometry(page, ids);
  await expect(page.locator('#pf-pop-shared')).toBeVisible();
  await page.locator('#pf-pop-shared').click();
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(2);
  await expect(page.locator('.shared-points-status')).toContainText('2 paths · 2 shared');
  await page.locator('[data-shared-anchor="0"]').click();
  await expect(page.locator('[data-shared-handle]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('shared-points-before.png') });
  await drag(page, '[data-shared-anchor="0"]', 30, 20);
  const check = () => page.evaluate(() => {
    const s = (window as any).state.sharedPathEdit;
    return s.anchors.map((g: any) => g.members.map((m: any) => m.entry.world(m.anchor.x, m.anchor.y)));
  });
  let groups = await check();
  for (const g of groups) { expect(g[0].x).toBeCloseTo(g[1].x, 8); expect(g[0].y).toBeCloseTo(g[1].y, 8); }
  const moved = await geometry(page, ids);
  expect(moved).not.toEqual(before);
  expect(moved[0]).toContain('L 300 240 L 100 240');
  expect(moved[1]).toContain('M 800 480');
  expect(moved[1]).toContain('L 100 480');
  await page.keyboard.press('Control+z');
  expect(await geometry(page, ids)).toEqual(before);
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  expect(await geometry(page, ids)).toEqual(moved);
  await page.evaluate(ids => { const s = (window as any).state; s.selectedShapeIds = ids; s.notify(); }, ids);
  await page.locator('#pf-pop-shared').click();
  await page.locator('[data-shared-anchor="0"]').click();
  await drag(page, '[data-shared-handle="0"]', 12, -25);
  const handles = await page.evaluate(() => {
    const s = (window as any).state.sharedPathEdit;
    return s.handles[0].members.map((m: any) => m.entry.world(m.anchor[`${m.which}X`], m.anchor[`${m.which}Y`]));
  });
  expect(handles[0].x).toBeCloseTo(handles[1].x, 8); expect(handles[0].y).toBeCloseTo(handles[1].y, 8);
  await page.screenshot({ path: info.outputPath('shared-points-after.png') });
  expect(await page.locator('.shared-points-status').getByRole('button', { name: 'Done', exact: true }).evaluate(el => {
    const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2, r.y+r.height/2) === el;
  })).toBe(true);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.shared-points-status')).toBeHidden();
  expect(await page.evaluate(() => (window as any).state.selectedShapeIds)).toEqual(ids);
  const final = await geometry(page, ids);
  await page.evaluate(async () => {
    const { serializeDocumentSVG, loadDocumentSVG } = await import('/src/core/document-codec.ts');
    const s = (window as any).state;
    loadDocumentSVG(s, serializeDocumentSVG(s));
  });
  expect(await geometry(page, ids)).toEqual(final);
  expect(errors).toEqual([]);
});

test('no matches keeps the tolerance controls available without changing artwork', async ({ page }) => {
  const ids = await fixture(page, 'none');
  const before = await geometry(page, ids);
  await page.locator('#pf-pop-shared').click();
  await expect(page.getByText('No shared points within this tolerance.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => (window as any).state.currentTool)).toBe('sharedPoints');
  await expect(page.getByRole('spinbutton', { name: 'Matching tolerance' })).toBeVisible();
  expect(await geometry(page, ids)).toEqual(before);
});

test('multiple shared points, nudge, Escape, locks and selection lifecycle', async ({ page }) => {
  const ids = await fixture(page);
  await page.locator('#pf-pop-shared').click();
  await page.keyboard.press('Control+a');
  expect(await page.evaluate(() => (window as any).state.sharedPathEdit.selected.size)).toBe(2);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => (window as any).state.selectedShapeIds)).toEqual(ids);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => (window as any).state.currentTool)).toBe('select');
  await page.locator('#pf-pop-shared').click();
  await page.evaluate(id => (window as any).state.selectShape(id), ids[0]);
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).state.currentTool)).toBe('select');
  await page.evaluate(ids => { const s = (window as any).state; s.selectedShapeIds = ids; s.toggleLock(ids[1]); s.notify(); }, ids);
  await expect(page.locator('#pf-pop-shared')).toBeHidden();
});

test('Shift marquee shrinks correctly and Space pan preserves selected points', async ({ page }) => {
  await fixture(page);
  await page.locator('#pf-pop-shared').click();
  await page.locator('[data-shared-anchor="0"]').click();
  const b = (await page.locator('[data-shared-anchor="1"]').boundingBox())!;
  const x = b.x+b.width/2, y = b.y+b.height/2;
  await page.keyboard.down('Shift');
  await page.mouse.move(x-25, y-25); await page.mouse.down();
  await page.mouse.move(x+25, y+25);
  expect(await page.evaluate(() => [...(window as any).state.sharedPathEdit.selected])).toEqual([0, 1]);
  await page.mouse.move(x-10, y-10);
  expect(await page.evaluate(() => [...(window as any).state.sharedPathEdit.selected])).toEqual([0]);
  await page.mouse.up(); await page.keyboard.up('Shift');
  await page.keyboard.down('Space'); await page.keyboard.up('Space');
  expect(await page.evaluate(() => [...(window as any).state.sharedPathEdit.selected])).toEqual([0]);
  await page.keyboard.press('Escape');
});

test('A edits shared points across the multi-selection and still edits a single path normally', async ({ page }) => {
  const ids = await fixture(page);
  const before = await geometry(page, ids);
  await page.keyboard.press('a');
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(2);
  expect(await page.evaluate(() => (window as any).state.selectedShapeIds)).toEqual(ids);
  await drag(page, '[data-shared-anchor="0"]', 25, 15);
  const after = await geometry(page, ids);
  expect(after[0]).not.toEqual(before[0]); expect(after[1]).not.toEqual(before[1]);
  await page.keyboard.press('Escape');
  await page.evaluate(id => (window as any).state.selectShape(id), ids[0]);
  await page.keyboard.press('a');
  expect(await page.evaluate(() => (window as any).state.editingPathId)).toBe(ids[0]);
  await expect(page.locator('[data-node-anchor]')).toHaveCount(4);
});

test('A preserves a multi-selection when there are no shared points', async ({ page }) => {
  const ids = await fixture(page, 'none');
  await page.keyboard.press('a');
  await expect(page.getByText('No shared points within this tolerance.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => (window as any).state.selectedShapeIds)).toEqual(ids);
  expect(await page.evaluate(() => (window as any).state.editingPathId)).toBeNull();
});

async function imperfectFixture(page: Page) {
  const ids = await fixture(page);
  await page.evaluate(ids => {
    document.getElementById(ids[1])!.setAttribute('d', 'M800 480L601.2 200.8C540 120 260 50 201.2 200.8L100 480Z');
    const s = (window as any).state; s.rebuildShapesFromDOM(); s.saveHistory(); s.notify();
  }, ids);
  return ids;
}

test('tolerance reveals imperfect anchors without editing; match copies reversed handles in one undo', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const ids = await imperfectFixture(page), before = await geometry(page, ids);
  await page.keyboard.press('a');
  const tolerance = page.getByRole('spinbutton', { name: 'Matching tolerance' });
  await expect(tolerance).toHaveValue('1');
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(2);
  await tolerance.fill('0'); await tolerance.blur();
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(0);
  await expect(page.getByText('No shared points within this tolerance.', { exact: false })).toBeVisible();
  await tolerance.fill('1'); await tolerance.blur();
  await expect(page.locator('[data-shared-anchor]')).toHaveCount(2);
  expect(await geometry(page, ids)).toEqual(before);
  await page.locator('[data-shared-anchor="0"]').click();
  await page.keyboard.press('Control+a');
  await expect(page.locator('[data-shared-handle]')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('tolerant-shared-points.png') });
  const match = page.getByRole('button', { name: 'Match points and handles', exact: true });
  expect(await match.evaluate(el => { const b = el.getBoundingClientRect(); return document.elementFromPoint(b.x+b.width/2, b.y+b.height/2) === el; })).toBe(true);
  await match.click();
  const after = await geometry(page, ids);
  expect(after[0]).toBe(before[0]); // reference path untouched
  expect(after[1]).toContain('L 600 200 C 500 80 300 80 200 200');
  expect(after[1]).toContain('M 800 480'); expect(after[1]).toContain('L 100 480');
  await page.keyboard.press('Control+z');
  expect(await geometry(page, ids)).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  expect(await geometry(page, ids)).toEqual(after);
  await page.evaluate(async () => {
    const { serializeDocumentSVG, loadDocumentSVG } = await import('/src/core/document-codec.ts');
    const s = (window as any).state; loadDocumentSVG(s, serializeDocumentSVG(s));
  });
  expect(await geometry(page, ids)).toEqual(after);
  expect(errors).toEqual([]);
});

test('reference picker copies in the chosen direction and leaves unselected groups alone', async ({ page }) => {
  const ids = await imperfectFixture(page), before = await geometry(page, ids);
  await page.keyboard.press('a');
  await page.getByRole('combobox', { name: 'Reference path' }).selectOption(ids[1]);
  await page.locator('[data-shared-anchor="0"]').click();
  await page.getByRole('button', { name: 'Match points and handles', exact: true }).focus();
  await page.keyboard.press('Enter');
  const after = await geometry(page, ids);
  expect(after[1]).toEqual(before[1]);
  expect(after[0]).toContain('M 100.6 100.4 C 130 25 250 40 300 100');
  expect(after[0]).toContain('L 300 240 L 100 240');
});

test('matching can create missing handles while keeping unique branches untouched', async ({ page }) => {
  const ids = await fixture(page);
  await page.evaluate(ids => {
    document.getElementById(ids[1])!.setAttribute('d', 'M800 480L600 200L200 200L100 480Z');
    const s = (window as any).state; s.rebuildShapesFromDOM(); s.saveHistory(); s.notify();
  }, ids);
  await page.keyboard.press('a'); await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'Match points and handles', exact: true }).click();
  expect((await geometry(page, ids))[1]).toContain('L 600 200 C 500 80 300 80 200 200');
});

test('matching is one-to-one and cannot chain distant points through a third path', async ({ page }) => {
  await fixture(page);
  const counts = await page.evaluate(async () => {
    const { SharedPathEdit } = await import('/src/core/shared-path-edit.ts');
    const layer = document.querySelector<SVGGElement>('#drawing-layer')!;
    const paths: SVGPathElement[] = [];
    for (const d of ['M0 0L.3 0L20 0', 'M.2 0L20.2 0', 'M1.1 0L21.1 0']) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); layer.appendChild(p); paths.push(p);
    }
    const s = new SharedPathEdit(paths, layer, 1);
    const result = s.anchors.map(g => g.members.map(m => ({ path: paths.indexOf(m.entry.el), x: m.anchor.x })));
    paths.forEach(p => p.remove()); return result;
  });
  for (const group of counts) {
    expect(new Set(group.map(m => m.path)).size).toBe(group.length);
    expect(Math.max(...group.map(m => m.x))-Math.min(...group.map(m => m.x))).toBeLessThanOrEqual(1);
  }
  expect(counts[0].find(m => m.path === 0)?.x).toBe(.3); // nearest anchor, not first in path
});

test('point modes apply to every selected shared anchor, respect Smooth handles, and undo together', async ({ page }, info) => {
  const ids = await fixture(page);
  await page.keyboard.press('a'); await page.keyboard.press('Control+a');
  await expect(page.locator('#prop-node-row')).toBeVisible();
  const modes = () => page.evaluate(() => {
    const s = (window as any).state.sharedPathEdit;
    return [...s.selected].flatMap((i: any) => s.anchors[i].members.map((m: any) => m.anchor.type));
  });
  await page.locator('#prop-node-corner').click();
  expect(await modes()).toEqual(['corner', 'corner', 'corner', 'corner']);
  await expect(page.locator('[data-shared-handle]')).toHaveCount(0);
  const corner = await geometry(page, ids);
  await page.locator('#prop-node-smooth').click();
  expect(await modes()).toEqual(['smooth', 'smooth', 'smooth', 'smooth']);
  await expect(page.locator('#prop-node-smooth')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#prop-node-row').screenshot({ path: info.outputPath('shared-point-modes.png') });
  await expect(page.locator('[data-shared-handle]')).toHaveCount(2);
  await drag(page, '[data-shared-handle="0"]', 10, -10);
  expect(await modes()).toEqual(['smooth', 'smooth', 'smooth', 'smooth']);
  const alignment = await page.evaluate(() => (window as any).state.sharedPathEdit.anchors.flatMap((g: any) => g.members.map((m: any) => {
    const a = m.anchor;
    return (a.inX-a.x)*(a.outY-a.y)-(a.inY-a.y)*(a.outX-a.x);
  })));
  alignment.forEach((cross: number) => expect(Math.abs(cross)).toBeLessThan(1e-6));
  const smoothGeometry = await geometry(page, ids);
  await page.locator('#prop-node-broken').click();
  expect(await geometry(page, ids)).toEqual(smoothGeometry);
  expect(await modes()).toEqual(['broken', 'broken', 'broken', 'broken']);
  await expect(page.locator('#prop-node-broken')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z'); // Broken mode
  await page.keyboard.press('Control+z'); // handle drag
  await page.keyboard.press('Control+z'); // Smooth mode
  expect(await geometry(page, ids)).toEqual(corner);
});

test('shared point controls report mixed modes and edit only the chosen points', async ({ page }) => {
  await fixture(page); await page.keyboard.press('a');
  await page.locator('[data-shared-anchor="0"]').click();
  const unselectedBefore = await page.evaluate(() => (window as any).state.sharedPathEdit.anchors[1].members.map((m: any) => ({ ...m.anchor })));
  await page.locator('#prop-node-corner').click();
  expect(await page.evaluate(() => (window as any).state.sharedPathEdit.anchors[1].members.map((m: any) => ({ ...m.anchor })))).toEqual(unselectedBefore);
  await page.keyboard.press('Control+a');
  await expect(page.locator('#prop-node-hint')).toContainText('Mixed modes');
  await expect(page.locator('#prop-node-smooth')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#prop-node-corner')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#prop-node-broken')).toHaveAttribute('aria-pressed', 'false');
});
