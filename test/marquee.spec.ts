import { test, expect } from '@playwright/test';

const artwork = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200">
  <rect id="left" x="20" y="20" width="20" height="20"/>
  <g id="group"><rect id="child" x="60" y="60" width="20" height="20"/></g>
  <rect id="right" x="150" y="20" width="20" height="20"/>
  <rect id="locked" data-locked="true" x="25" y="60" width="10" height="10"/>
  <rect id="hidden" style="display:none" x="40" y="40" width="10" height="10"/>
</svg>`;

test('marquee selects frame contents and groups without editing history, including reverse and additive drags', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).state);
  const initialHistory = await page.evaluate(async svg => {
    const { loadDocumentSVG } = await import('/src/ui/project-file.ts');
    const state = (window as any).state;
    loadDocumentSVG(state, svg);
    return state.exportHistory();
  }, artwork);
  await page.keyboard.press('Control+0'); // fit the imported frame before screen-space pointer input
  const drag = async (from: [number, number], to: [number, number]) => {
    const points = await page.evaluate(([a,b]) => {
      const matrix = (document.getElementById('drawing-layer') as unknown as SVGGraphicsElement).getScreenCTM()!;
      return [a,b].map(([x,y]) => { const p = new DOMPoint(x,y).matrixTransform(matrix); return { x:p.x, y:p.y }; });
    }, [from,to]);
    await page.mouse.move(points[0].x,points[0].y);
    await page.mouse.down();
    await page.mouse.move(points[1].x,points[1].y,{steps:5});
    await page.mouse.up();
  };
  const selection = () => page.evaluate(() => [...(window as any).state.selectedShapeIds].sort());
  await drag([90,90],[10,10]);
  expect(await selection()).toEqual(['group','left']);
  await page.keyboard.down('Shift');
  await drag([140,10],[180,50]);
  await page.keyboard.up('Shift');
  expect(await selection()).toEqual(['group','left','right']);
  expect(await page.evaluate(() => (window as any).state.exportHistory())).toEqual(initialHistory);
  expect(errors).toEqual([]);
});

test('marquee stays under the pointer when the rendered viewport is letterboxed', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).state);
  await page.evaluate(async svg => {
    const { loadDocumentSVG } = await import('/src/ui/project-file.ts');
    loadDocumentSVG((window as any).state, svg);
  }, artwork);
  await page.keyboard.press('Control+0');
  // Change the canvas aspect ratio without updating the saved viewBox.
  await page.locator('#svg-canvas').evaluate(el => { el.style.height = '65%'; });
  const [start, end] = await page.evaluate(() => {
    const matrix = document.querySelector<SVGGElement>('#drawing-layer')!.getScreenCTM()!;
    return [[10, 10], [45, 45]].map(([x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform(matrix);
      return { x: p.x, y: p.y };
    });
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  const marquee = await page.locator('#marquee-rect').boundingBox();
  expect(marquee).not.toBeNull();
  expect(Math.abs(marquee!.x - start.x)).toBeLessThan(1);
  expect(Math.abs(marquee!.y - start.y)).toBeLessThan(1);
  expect(Math.abs(marquee!.x + marquee!.width - end.x)).toBeLessThan(1);
  expect(Math.abs(marquee!.y + marquee!.height - end.y)).toBeLessThan(1);
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).state.selectedShapeIds)).toEqual(['left']);

  const cursor = { x: Math.floor(end.x), y: Math.floor(end.y) };
  await page.mouse.move(cursor.x, cursor.y);
  const underCursor = () => page.evaluate(({ x, y }) => {
    const matrix = document.querySelector<SVGSVGElement>('#svg-canvas')!.getScreenCTM()!.inverse();
    const p = new DOMPoint(x, y).matrixTransform(matrix);
    return { x: p.x, y: p.y };
  }, cursor);
  const beforeZoom = await underCursor();
  const beforeBox = await page.locator('#svg-canvas').getAttribute('viewBox');
  await page.mouse.wheel(0, -100);
  await expect(page.locator('#svg-canvas')).not.toHaveAttribute('viewBox', beforeBox!);
  await expect.poll(underCursor).toEqual({ x: expect.closeTo(beforeZoom.x, 3), y: expect.closeTo(beforeZoom.y, 3) });
});
