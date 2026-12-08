import { expect, test, type Page } from '@playwright/test';
import type { DocumentManager } from '../src/core/document-manager';
import type { AppState } from '../src/core/state';

const camera = (page: Page, preview: boolean) => page.evaluate(async (preview) => {
  const live = document.querySelector<SVGSVGElement>('#svg-canvas')!;
  const img = document.querySelector<HTMLImageElement>('#split-preview img');
  if (preview && !img?.complete) return null;
  const blobs = (window as unknown as { previewBlobs: Map<string, Blob> }).previewBlobs;
  const svg = preview
    ? new DOMParser().parseFromString(await blobs.get(img!.src)!.text(), 'image/svg+xml').documentElement
    : live;
  const [x, y, w, h] = svg.getAttribute('viewBox')!.split(/\s+/).map(Number);
  return {
    zoom: Math.round(1000 * (preview ? img!.getBoundingClientRect().width / w : live.getScreenCTM()!.a)) / 1000,
    x: Math.round(x + w / 2),
    y: Math.round(y + h / 2),
    grid: !!svg.querySelector('#frame-guides-layer > path'),
  };
}, preview);

test('split focus keeps each pane’s camera and grid at unequal widths', async ({ page }) => {
  await page.addInitScript(() => {
    // The app's CSP allows blob images but forbids fetching them as text.
    const blobs = new Map<string, Blob>();
    (window as unknown as { previewBlobs: Map<string, Blob> }).previewBlobs = blobs;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      if (blob instanceof Blob && blob.type === 'image/svg+xml') blobs.set(url, blob);
      return url;
    };
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { docs?: DocumentManager }).docs);
  const grid = (visible: boolean) => page.evaluate((visible) => {
    const { state } = window as unknown as { state: AppState };
    state.setFrameGrid(state.artboards[0].id, {
      mode: 'px', size: 16, cols: 8, rows: 8, subdivisions: 2, color: '#7f8fa6', visible, snap: false,
    });
  }, visible);
  const zoom = page.locator('#zoom-select');
  await grid(true);
  await zoom.selectOption('1.5');
  const left = await camera(page, false);

  await page.evaluate(() => {
    const { docs } = window as unknown as { docs: DocumentManager };
    docs.newTab();
    docs.enterSplit();
  });
  await grid(false);
  await zoom.selectOption('0.75');
  const other = page.locator('#split-preview');
  const gutter = await page.locator('#split-gutter').boundingBox();
  await page.mouse.move(gutter!.x + gutter!.width / 2, gutter!.y + 50);
  await page.mouse.down();
  await page.mouse.move(gutter!.x + 90, gutter!.y + 50, { steps: 5 });
  await page.mouse.up();
  const right = await camera(page, false);

  await expect.poll(() => camera(page, true)).toEqual(left);
  await other.click();
  expect(await camera(page, false)).toEqual(left);
  await expect.poll(() => camera(page, true)).toEqual(right);
  await other.click();
  expect(await camera(page, false)).toEqual(right);
  await expect.poll(() => camera(page, true)).toEqual(left);
});
