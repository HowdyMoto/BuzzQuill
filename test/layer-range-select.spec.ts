import { test, expect, type Page } from '@playwright/test';

// Shift+click in the Layers panel ranges by a rule a person can predict (see
// src/ui/layer-range.ts, unit-tested in test/unit/layer-range.test.ts). This spec
// drives the real gesture: rows clicked with the mouse, the range previewed while
// Shift is held, and the stale-anchor case that swept a frame into a selection.

/** Three rectangles inside the default frame and one loose rectangle beside it,
 *  drawn with the real Rectangle tool. Returns their ids. */
async function drawScene(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 }); // room beside the frame
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).docs && !!(window as any).state);
  const box = await page.evaluate(() => {
    const frame = document.getElementById((window as any).state.artboards[0].id)!.getBoundingClientRect();
    const canvas = (document.getElementById('drawing-layer') as unknown as SVGGElement).ownerSVGElement!.getBoundingClientRect();
    return { l: frame.left, t: frame.top, r: frame.right, b: frame.bottom, canvasBottom: canvas.bottom };
  });
  const draw = async (x: number, y: number) => {
    await page.click('[data-tool="rect"]');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 30, { steps: 5 });
    await page.mouse.up();
  };
  const w = box.r - box.l;
  for (const k of [0.15, 0.45, 0.75]) await draw(box.l + w * k, box.t + 40);
  expect(box.canvasBottom - box.b, 'room below the frame for a loose shape').toBeGreaterThan(50);
  await draw(box.l + 40, box.b + 12);
  await page.keyboard.press('Escape');
  return page.evaluate(() => {
    const s = (window as any).state, frame = s.artboards[0].id;
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#layers-list .layer-item'));
    return {
      frame,
      inside: rows.filter(r => r.dataset.depth === '1').map(r => r.dataset.id!),
      loose: rows.filter(r => r.dataset.depth === '0' && r.dataset.id !== frame).map(r => r.dataset.id!),
    };
  });
}

const row = (page: Page, id: string) => page.locator(`#layers-list .layer-item[data-id="${id}"]`);
const pick = (page: Page, id: string, shift = false) =>
  row(page, id).click({ modifiers: shift ? ['Shift'] : [], position: { x: 60, y: 8 } });
const selection = (page: Page) => page.evaluate(() => [...(window as any).state.selectedShapeIds]);

test('a Shift range never sweeps in a frame it only passes over', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const { frame, inside, loose } = await drawScene(page);
  expect(inside).toHaveLength(3);
  expect(loose).toHaveLength(1);

  // Siblings inside the frame.
  await pick(page, inside[0]);
  await pick(page, inside[2], true);
  expect(await selection(page)).toEqual(inside);

  // From a loose shape to a shape inside the frame: the frame's own row lies
  // between them and must not be selected along with its contents.
  await pick(page, loose[0]);
  await pick(page, inside[1], true);
  expect(await selection(page)).not.toContain(frame);
  expect(await selection(page)).toEqual(expect.arrayContaining([loose[0], inside[0], inside[1]]));

  // Starting ON the frame is the explicit way to include it.
  await pick(page, frame);
  await pick(page, loose[0], true);
  expect((await selection(page)).sort()).toEqual([frame, loose[0]].sort());
  expect(errors).toEqual([]);
});

test('a selection made on the canvas replaces a stale Layers anchor', async ({ page }) => {
  const { frame, inside } = await drawScene(page);
  await pick(page, frame);                                    // panel anchor = the frame
  await page.click('[data-tool="select"]');
  const target = await page.evaluate((id) => {
    const r = document.getElementById(id)!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, inside[2]);
  await page.mouse.click(target.x, target.y);                 // …then a canvas pick
  expect(await selection(page)).toEqual([inside[2]]);
  await pick(page, inside[0], true);                          // range from the CANVAS pick
  expect(await selection(page)).toEqual(inside);
});

test('holding Shift over a row previews exactly what the click will select', async ({ page }) => {
  const { frame, inside, loose } = await drawScene(page);
  await pick(page, loose[0]);
  await row(page, inside[1]).hover({ position: { x: 60, y: 8 } });
  await expect(page.locator('#layers-list .layer-item.range-preview')).toHaveCount(0);
  await page.keyboard.down('Shift');
  const previewed = () => page.locator('#layers-list .layer-item.range-preview').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id!));
  await expect.poll(previewed).toEqual(expect.arrayContaining([loose[0], inside[0], inside[1]]));
  expect(await previewed()).not.toContain(frame);
  const shown = await previewed();
  await row(page, inside[1]).click({ modifiers: ['Shift'], position: { x: 60, y: 8 } });
  expect((await selection(page)).sort()).toEqual([...shown].sort());
  await page.keyboard.up('Shift');
  await expect(page.locator('#layers-list .layer-item.range-preview')).toHaveCount(0);
});
