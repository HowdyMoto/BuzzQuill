import { test, expect, type Page } from '@playwright/test';

async function setup(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).docs);
  await page.evaluate(() => {
    const s = (window as any).state, fid = s.artboards[0].id;
    s.setFrameExportTargets(fid, [
      { format: 'svg', name: 'bahrain-gp-layout-main', scale: 1 },
      { format: 'png', name: 'bahrain-gp-layout-backup', scale: 2 },
    ], true);
    s.selectShape(fid);
  });
}

test('saved frames skip retired GLB targets and retain their supported exports', async ({ page }) => {
  await setup(page);
  const formats = await page.evaluate(() => {
    const state = (window as any).state;
    const frame = document.getElementById(state.artboards[0].id)!;
    const retired = { format: 'glb', name: 'old-model', scale: 1 };
    const png = { format: 'png', name: 'thumbnail', scale: 2 };
    frame.setAttribute('data-export-targets', JSON.stringify([retired, png]));
    const mixed = state.getFrameExportTargets(frame.id);
    frame.setAttribute('data-export-targets', JSON.stringify([retired]));
    const fallback = state.getFrameExportTargets(frame.id);
    return { mixed, fallback };
  });
  expect(formats.mixed).toEqual([expect.objectContaining({ format: 'png', name: 'thumbnail', scale: 2 })]);
  expect(formats.fallback).toEqual([expect.objectContaining({ format: 'svg', scale: 1 })]);
});

test('rename commits without swallowing the next disclosure or format click', async ({ page }) => {
  await setup(page);
  const target = page.locator('.fp-target-wrap').first();
  const name = target.getByRole('textbox', { name: 'Export file name' });
  await target.getByRole('button', { name: 'Export options', exact: true }).click();
  await name.fill('renamed-track');
  await target.getByRole('button', { name: 'Export options', exact: true }).click();
  await expect(target).not.toHaveClass(/open/);
  await name.fill('final-track');
  await target.locator('.fp-target-fmt').click();
  await page.locator('.context-menu-item').filter({ hasText: /^PNG$/ }).click();
  await expect(target.locator('.fp-target-fmt')).toHaveText('PNG');
  expect(await page.evaluate(() => {
    const s = (window as any).state; return s.getFrameExportTargets(s.artboards[0].id)[0].name;
  })).toBe('final-track');
  await page.keyboard.press('Control+z');
  await expect(target.locator('.fp-target-fmt')).toHaveText('SVG');
  await expect(name).toHaveValue('final-track');
  await page.keyboard.press('Control+z');
  await expect(name).toHaveValue('renamed-track');
});

test('filename line has room independently of format and size and never overflows', async ({ page }, testInfo) => {
  await setup(page);
  for (const width of [1100, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const metrics = await page.locator('.fp-target').evaluateAll(rows => rows.map(row => {
      const name = row.querySelector<HTMLInputElement>('.fp-target-name')!;
      const format = row.querySelector('.fp-target-fmt')!.getBoundingClientRect();
      const box = name.getBoundingClientRect();
      return { width: box.width, separate: box.bottom <= format.top, overflow: row.scrollWidth > row.clientWidth,
        ellipsis: getComputedStyle(name).textOverflow };
    }));
    for (const m of metrics) {
      expect(m.width).toBeGreaterThan(150);
      expect(m.separate).toBe(true);
      expect(m.overflow).toBe(false);
      expect(m.ellipsis).toBe('ellipsis');
    }
  }
  await page.locator('#fp-export-list').screenshot({ path: testInfo.outputPath('filenames.png') });
});


test('fit switch and size controls keep the output dimensions accurate', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const s = (window as any).state, frame = document.getElementById(s.artboards[0].id)!;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.id = s.nextId(); path.setAttribute('d', 'M 20 20 h 200 v 100 h -200 Z');
    frame.append(path); s.rebuildShapesFromDOM(); s.onChange_public();
  });
  const target = page.locator('.fp-target-wrap').first();
  await target.getByRole('button', { name: 'Export options', exact: true }).click();
  const fit = target.getByRole('switch', { name: 'Fit to paths', exact: true });
  await expect(fit).not.toBeChecked();
  await fit.click();
  await expect(fit).toBeChecked();
  await expect(target.locator('.fp-opt-caption')).toHaveText('Output 200×100 px');
  await target.getByRole('spinbutton', { name: 'Scale', exact: true }).fill('2');
  await expect(target.locator('.fp-opt-caption')).toHaveText('Output 400×200 px');
  await target.getByRole('button', { name: 'Dimensions', exact: true }).click();
  await expect(target.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('400');
  await expect(target.getByRole('spinbutton', { name: 'Height', exact: true })).toHaveAttribute('placeholder', '200');
  await target.getByRole('combobox', { name: 'Text', exact: true }).selectOption('outline');
  await target.getByRole('switch', { name: 'Transparent background', exact: true }).click();
  await expect(target.getByRole('button', { name: 'Background color', exact: true })).toBeVisible();
  expect(await page.evaluate(() => {
    const s = (window as any).state; return s.getFrameExportTargets(s.artboards[0].id)[0];
  })).toMatchObject({ bounds: 'paths', width: 400, textMode: 'outline', background: '#FFFFFF' });
});

test('expanded export options fit the sidebar for every format', async ({ page }, testInfo) => {
  await setup(page);
  await page.setViewportSize({ width: 1100, height: 1000 });
  const target = page.locator('.fp-target-wrap').first();
  await target.getByRole('button', { name: 'Export options', exact: true }).click();
  for (const format of ['SVG', 'PNG', 'JPG', 'BMP', 'GIF', 'TIFF']) {
    await target.locator('.fp-target-fmt').click();
    await page.locator('.context-menu-item').filter({ hasText: new RegExp(`^${format}$`) }).click();
    await expect(target.getByRole('switch', { name: 'Fit to paths', exact: true })).toBeVisible();
    expect(await target.evaluate(el => [el, ...el.querySelectorAll('.fp-opt-row')].filter(row => row.scrollWidth > row.clientWidth).map(row => ({ text: row.textContent, width: row.clientWidth, scroll: row.scrollWidth })))).toEqual([]);
    if (['SVG', 'PNG', 'JPG'].includes(format)) {
      await target.screenshot({ path: testInfo.outputPath(`export-${format}.png`) });
    }
  }
});

test('each target states its output pixels and transparency without opening options', async ({ page }) => {
  await setup(page);
  const size = await page.evaluate(() => { const a = (window as any).state.artboards[0]; return { w: a.width, h: a.height }; });
  const summary = page.locator('.fp-target-summary');
  await expect(summary.nth(0)).toHaveText(`${size.w}×${size.h} pxTransparent`);
  await expect(summary.nth(1)).toHaveText(`${size.w * 2}×${size.h * 2} pxTransparent`);
  await expect(summary.nth(0).locator('.fp-target-alpha')).toHaveClass(/is-transparent/);

  // The size field and the summary never disagree.
  const field = page.locator('.fp-target-size').nth(1);
  await field.fill('256x256');
  await field.press('Enter');
  await expect(summary.nth(1)).toHaveText('256×256 pxTransparent');

  // A format with no alpha channel says so, instead of silently flattening.
  const target = page.locator('.fp-target-wrap').nth(1);
  await target.locator('.fp-target-fmt').click();
  await page.locator('.context-menu-item').filter({ hasText: /^JPG$/ }).click();
  await expect(summary.nth(1)).toHaveText('256×256 pxNo alpha · #FFFFFF');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(summary.nth(1)).toHaveText('256×256 pxTransparent');
});

test('a transparent target previews on light and dark; a solid one previews once', async ({ page }) => {
  await setup(page);
  const target = page.locator('.fp-target-wrap').nth(1);
  await target.getByRole('button', { name: 'Export options', exact: true }).click();
  const imgs = target.locator('.fp-preview img');
  await expect(imgs).toHaveCount(2);
  await expect(target.locator('.fp-preview-tile.is-light')).toHaveCount(1);
  await expect(target.locator('.fp-preview-tile.is-dark')).toHaveCount(1);
  await expect.poll(() => imgs.evaluateAll(els => els.every(i => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  // The preview is the real export path: its corner pixel carries the alpha.
  const cornerAlpha = () => imgs.first().evaluate((el) => {
    const img = el as HTMLImageElement, cv = document.createElement('canvas');
    cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const cx = cv.getContext('2d')!; cx.drawImage(img, 0, 0);
    return cx.getImageData(0, 0, 1, 1).data[3];
  });
  expect(await cornerAlpha()).toBe(0);

  await target.getByRole('switch', { name: 'Transparent background' }).click();
  await expect(target.locator('.fp-preview-tile')).toHaveCount(1);
  await expect(target.locator('.fp-preview-tile.is-solid')).toHaveCount(1);
  await expect.poll(async () => (await target.locator('.fp-preview img').isVisible()) ? cornerAlpha() : -1).toBe(255);
  await expect(target.locator('.fp-target-summary')).toHaveText(/Solid #FFFFFF$/);
});
