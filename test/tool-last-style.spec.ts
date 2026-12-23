import { test, expect, type Page } from '@playwright/test';

// Each drawing tool starts its next shape with the style of the last shape it
// drew (as since restyled) — for this session only. See src/core/tool-styles.ts
// (unit-tested in test/unit/tool-styles.test.ts). This drives the real gestures:
// shapes drawn with the mouse, the stroke weight typed into the panel field, and
// the Default Fill/Stroke key as the way back.

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).docs && !!(window as any).state);
  const frame = await page.evaluate(() => {
    const r = document.getElementById((window as any).state.artboards[0].id)!.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  });
  let slot = 0;
  /** Draw with a tool; returns the new shape's stroke/fill attributes. */
  const draw = async (tool: string) => {
    const x = frame.l + 30 + slot * 110, y = frame.t + 30; slot++;
    await page.click(`[data-tool="${tool}"]`);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 70, y + 40, { steps: 5 });
    await page.mouse.up();
    return page.evaluate(() => {
      const el = document.getElementById((window as any).state.selectedShapeId)!;
      return { stroke: el.getAttribute('stroke'), width: el.getAttribute('stroke-width'), cap: el.getAttribute('stroke-linecap'), fill: el.getAttribute('fill') };
    });
  };
  const deselect = async () => {
    await page.click('[data-tool="select"]');
    await page.mouse.click(frame.r - 20, frame.b - 20);
    expect(await page.evaluate(() => (window as any).state.selectedShapeIds.length)).toBe(0);
  };
  return { draw, deselect };
}

/** Restyle the selected shape: stroke weight through the real panel field, colour
 *  and cap through the same writers the stroke controls call. */
async function restyle(page: Page, width: string) {
  const weight = page.locator('input.ap-width:visible').first();
  await weight.fill(width);
  await weight.press('Enter');
  await page.evaluate(() => { const s = (window as any).state; s.setSelectionStroke('#FF0000'); s.setSelectionStrokeCap('round'); });
}

test('a tool draws its next shape like its last one, and only that tool', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const { draw } = await open(page);

  expect(await draw('line')).toMatchObject({ stroke: '#000000', width: '1', cap: null });
  await restyle(page, '6');
  expect(await draw('line')).toMatchObject({ stroke: '#FF0000', width: '6', cap: 'round' });

  // Other tools are untouched — including Arrow, which is its own tool.
  expect(await draw('rect')).toMatchObject({ stroke: '#000000', width: '1', fill: '#FFFFFF' });
  expect(await draw('arrow')).toMatchObject({ stroke: '#000000', width: '1' });
  expect(errors).toEqual([]);
});

test('an edit with nothing selected teaches no tool anything', async ({ page }) => {
  const { draw, deselect } = await open(page);
  await draw('rect');
  await deselect();
  await page.evaluate(() => { const s = (window as any).state; s.setSelectionStroke('#0000FF'); s.setSelectionFill('#0000FF'); });
  expect(await draw('rect')).toMatchObject({ stroke: '#000000', width: '1', fill: '#FFFFFF' });
});

test('Default Fill/Stroke (D) returns every tool to the fixed style', async ({ page }) => {
  const { draw, deselect } = await open(page);
  await draw('line');
  await restyle(page, '6');
  await deselect();
  await page.keyboard.press('d');
  expect(await draw('line')).toMatchObject({ stroke: '#000000', width: '1', cap: null });
});

test('the remembered style is session-only: a reload starts from the fixed style', async ({ page }) => {
  const { draw } = await open(page);
  await draw('line');
  await restyle(page, '6');
  expect(await draw('line')).toMatchObject({ width: '6' });
  const reopened = await open(page);
  expect(await page.evaluate(() => (window as any).state.hasToolStyles)).toBe(false);
  expect(await page.evaluate(() => { const b = (window as any).state.newShapeStyle('line'); return [b.style.stroke, b.style.strokeWidth]; })).toEqual(['#000000', 1]);
  void reopened;
});

test('with nothing selected, the toolbar swatch shows what the active tool will draw', async ({ page }) => {
  const { draw, deselect } = await open(page);
  await draw('line');
  await restyle(page, '6');
  await deselect();
  const strokeSwatch = () => page.locator('#tb-stroke-swatch .swatch-inner').evaluate(el => getComputedStyle(el).borderTopColor);
  await page.click('[data-tool="line"]');
  expect(await strokeSwatch()).toBe('rgb(255, 0, 0)');
  await page.click('[data-tool="rect"]');
  expect(await strokeSwatch()).toBe('rgb(0, 0, 0)');
});
