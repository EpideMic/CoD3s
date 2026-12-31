import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { parseStl } from '../unit/helpers';

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

async function downloadStl(page: Page, buttonId: string) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`#${buttonId}`)]);
  const path = await dl.path();
  const bytes = await readFile(path!);
  return { name: dl.suggestedFilename(), mesh: parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // PW_CPU_THROTTLE=4 slows the page's CPU down to mimic small CI runners.
  const throttle = Number(process.env.PW_CPU_THROTTLE || 0);
  if (throttle > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  }
  await page.goto('/');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', /ok|warn/);
  expect(errors).toEqual([]);
  // Only the QR code section starts expanded; open everything (incl. Advanced) so the tests can use it.
  expect(await page.locator('details.section[open]').count()).toBe(1);
  await expect(page.locator('details.section[open] h2')).toHaveText('1 · QR code');
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('details').forEach((d) => (d.open = true)));
});

test('default model renders and is scannable', async ({ page }) => {
  await expect(page.locator('#scan-text')).toHaveText('https://epidemic.github.io/CoD3s/');
  await expect(page.locator('#stats')).toContainText('99.0 × 99.0 mm');
  await expect(page.locator('#stats-key')).toContainText('layer 13 (Z = 2.08 mm)'); // 0.16 mm layers, 1.92 mm base
  await expect(page.locator('#dl-city-hint')).toContainText('How to print');
  // Only the key facts are visible up front; the rest is under "Technical details".
  await expect(page.locator('#stats-key dt')).toHaveText(['Footprint', 'Height', 'Print pieces', 'Colour change']);
  await expect(page.locator('#stats-more')).toContainText('Triangles');
  await expect(page.locator('#dl-tiles')).toBeHidden();
});

test('screen readers hear the verdict and the selected view', async ({ page }) => {
  await expect(page.locator('#scan-live')).toHaveText(/^Scan check: scans from above/);
  await expect(page.locator('#scan')).not.toHaveAttribute('aria-live', /.*/);
  await expect(page.locator('#view-perspective')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#view-top');
  await expect(page.locator('#view-top')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-perspective')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#dl-city')).toHaveAccessibleName('STL · complete model');
});

test('upload PNG → decode → scannable → download all STLs', async ({ page }) => {
  await page.setInputFiles('#file', fixture('qr-url.png'));
  await expect(page.locator('#message')).toContainText('QR code decoded ✓');
  await expect(page.locator('#text')).toHaveValue('https://claude.ai/skyline-test');
  await expect(page.locator('#scan-text')).toHaveText('https://claude.ai/skyline-test');

  const city = await downloadStl(page, 'dl-city');
  expect(city.name).toBe('claude-ai-skyline-test-city.stl');
  expect(city.mesh.triangleCount).toBeGreaterThan(1000);
  const base = await downloadStl(page, 'dl-base');
  expect(base.name).toBe('claude-ai-skyline-test-base.stl');
  expect(base.mesh.triangleCount).toBe(12);
  const buildings = await downloadStl(page, 'dl-buildings');
  expect(buildings.mesh.triangleCount).toBeGreaterThan(1000);

  const tris = (await page.locator('#stats').textContent())!.match(/Triangles([\d,]+)/)![1].replace(/,/g, '');
  expect(Number(tris)).toBe(city.mesh.triangleCount);
});

test('upload SVG QR', async ({ page }) => {
  await page.setInputFiles('#file', fixture('qr-text.svg'));
  await expect(page.locator('#scan-text')).toHaveText('Hello from an SVG');
});

test('non-QR image shows an error and keeps the model', async ({ page }) => {
  await page.setInputFiles('#file', fixture('not-a-qr.svg'));
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'error');
  await expect(page.locator('#message')).toContainText('No QR code found');
  await expect(page.locator('#scan-text')).toHaveText('https://epidemic.github.io/CoD3s/');
});

test('text input and parameters regenerate the model', async ({ page }) => {
  await page.fill('#text', 'WIFI:S:Skyline;T:WPA;P:hunter22;;');
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Skyline” (WPA)');

  await page.selectOption('#ecl', 'H');
  await expect(page.locator('#stats')).toContainText('Maximum robustness');

  // The width is kept whatever the content; the module size follows.
  await page.fill('#width', '150');
  await expect(page.locator('#stats')).toContainText('Footprint150.0 × 150.0 mm');
  const n = Number((await page.locator('#stats').textContent())!.match(/= (\d+) per side/)![1]);
  await expect(page.locator('#stats-more')).toContainText(`Square size${(150 / n).toFixed(2)} mm`);

  const before = await page.locator('#stats').textContent();
  await page.click('#reroll');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', /ok|warn/);
  expect(await page.locator('#seed').inputValue()).not.toBe('');
  expect(before).toBeTruthy();
});

test('empty content is rejected', async ({ page }) => {
  await page.fill('#text', '');
  await expect(page.locator('#message')).toHaveText('Enter some content or upload a QR image.');
});

test('very tall towers trigger warnings but stay scannable from above', async ({ page }) => {
  await page.locator('#p-maxHeight').fill('40');
  // Print warnings are listed in the same verdict card, not in a separate box.
  await expect(page.locator('#scan [data-issue="print"]')).toContainText('× the square size');
  await expect(page.locator('#scan-text')).toHaveText('https://epidemic.github.io/CoD3s/');
});

test('Wi-Fi mode builds an escaped payload and keeps the password out of the file name', async ({ page }) => {
  await page.getByText('Wi-Fi', { exact: true }).click();
  await page.fill('#wifi-ssid', 'Cafe Luna');
  await page.fill('#wifi-pass', 'espresso;2024');
  await expect(page.locator('#wifi-pass')).toHaveAttribute('type', 'password');
  await page.click('#wifi-pass-toggle');
  await expect(page.locator('#wifi-pass')).toHaveAttribute('type', 'text');
  await expect(page.locator('#wifi-pass-toggle')).toHaveText('Hide');
  await expect(page.locator('#text')).toBeHidden();
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Cafe Luna” (WPA)');
  const city = await downloadStl(page, 'dl-city');
  expect(city.name).toBe('wifi-cafe-luna-city.stl');
  await expect(page.locator('#message')).toContainText('Saved wifi-cafe-luna-city.stl');
});

test('content too large for the EC level falls back to a lower level', async ({ page }) => {
  await page.fill('#text', 'y'.repeat(2500)); // fits L (2953 B) but not M (2331 B)
  await expect(page.locator('#message')).toContainText('Robustness lowered to Low');
  await expect(page.locator('#ecl')).toHaveValue('L');
  await expect(page.locator('#stats')).toContainText('Low robustness');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', /ok|warn/);
});

test('invalid content marks the result stale and disables downloads', async ({ page }) => {
  await page.fill('#text', '   ');
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'error');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'stale');
  await expect(page.locator('#dl-city')).toBeDisabled();
  await expect(page.locator('#dl-note')).toContainText('Fix the highlighted input');
  await page.fill('#text', 'back again');
  await expect(page.locator('#scan-text')).toHaveText('back again');
  await expect(page.locator('#dl-city')).toBeEnabled();
  await expect(page.locator('#message')).toHaveText('');
  await expect(page.locator('#dl-note')).toBeHidden();
});

test('a model larger than the printer is split into tiles and downloaded as a ZIP', async ({ page }) => {
  await page.uncheck('#exp-3mf');
  await page.fill('#width', '400');
  await page.fill('#max-print', '250');
  await expect(page.locator('#size-hint')).toContainText('split into 2 × 2 tiles');
  await expect(page.locator('#dl-tiles')).toBeVisible();
  // The whole model's base/buildings files don't fit the bed, so they are replaced by the per-tile note.
  await expect(page.locator('#dl-multi')).toBeHidden();
  await expect(page.locator('#dl-tiles-hint')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-tiles')]);
  expect(dl.suggestedFilename()).toBe('epidemic-github-io-cod3s-tiles.zip');
  const zip = await readFile((await dl.path())!);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
  expect(dv.getUint16(eocd + 10, true)).toBe(1 + 4 * 3); // layout.txt + 4 tiles × (city, base, buildings)
  const names: string[] = [];
  for (let p = dv.getUint32(eocd + 16, true), i = 0; i < 13; i++) {
    const len = dv.getUint16(p + 28, true);
    names.push(zip.subarray(p + 46, p + 46 + len).toString('utf8'));
    p += 46 + len;
  }
  expect(names).toContain('layout.txt');
  expect(names).toContain('epidemic-github-io-cod3s-B2-buildings.stl');
  expect(names.some((n) => n.endsWith('.3mf'))).toBe(false); // 3MF toggle turned off for this test
});

test('Fix it resolves a phone-scan warning', async ({ page }) => {
  await page.fill('#text', 'https://example.com'); // seed and positions below are tuned to this code
  await page.fill('#seed', 'w9ajsn');
  await page.locator('#p-maxHeight').fill('40');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  await page.click('[data-fix]');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'ok', { timeout: 60_000 });
  await expect(page.locator('#message')).toContainText('Fixed ✓');
  expect(Number(await page.locator('#p-maxHeight').inputValue())).toBeLessThanOrEqual(40);
});

test('Fix it shows progress and can be cancelled without changing anything', async ({ page }) => {
  await page.fill('#text', 'https://example.com'); // seed and positions below are tuned to this code
  await page.fill('#seed', 'w9ajsn');
  await page.locator('#p-maxHeight').fill('40');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  // Start and cancel in the same task: the search checks for Cancel before its first try.
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-fix]')!.click();
    document.querySelector<HTMLButtonElement>('[data-cancel]')!.click();
  });
  await expect(page.locator('#message')).toHaveText('Fix it cancelled. Nothing was changed.');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  await expect(page.locator('#seed')).toHaveValue('w9ajsn');
  await expect(page.locator('[data-cancel]')).toHaveCount(0);
});

test('Test with your phone shows the lit 3D model from straight above, upright and fixed', async ({ page }) => {
  await page.fill('#text', 'https://example.com'); // positions below are tuned to this code
  await expect(page.locator('#scan-text')).toHaveText('https://example.com');
  await page.click('[data-phone-test]');
  await expect(page.locator('#phone-test')).toBeVisible();
  await expect(page.locator('#phone-test-close')).toBeFocused();
  const drawn = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#phone-canvas')!;
    const n = c.width;
    const px = c.getContext('2d')!.getImageData(0, 0, n, n).data;
    const lum = (x: number, y: number) => px[(Math.floor(y * n) * n + Math.floor(x * n)) * 4];
    // Lit and shaded: many grey levels, not the flat two-colour code.
    const levels = new Set<number>();
    for (let i = 0; i < px.length; i += 4) levels.add(px[i] >> 3);
    // Centre of each finder square (dark base) at its expected place, seen from straight
    // above with the code upright: top-left, top-right and bottom-left, none bottom-right.
    const finder = (fx: number, fy: number) => lum(fx, fy) < 60;
    return {
      size: n,
      levels: levels.size,
      corners: [finder(0.25, 0.25), finder(0.75, 0.25), finder(0.25, 0.75)],
    };
  });
  expect(drawn.size).toBeGreaterThan(300);
  expect(drawn.levels).toBeGreaterThan(12);
  expect(drawn.corners).toEqual([true, true, true]);
  // A still picture: no orbit controls on it, so the angle cannot be changed.
  expect(await page.locator('#phone-test canvas').count()).toBe(1);
  expect(await page.locator('#phone-test').evaluate((el) => el.contains(document.querySelector('#viewport canvas')))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#phone-test')).toBeHidden();
});

test('the verdict card names the problem and Keep my towers never lowers them', async ({ page }) => {
  await page.fill('#seed', 'w9ajsn');
  await page.locator('#p-maxHeight').fill('40');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  await expect(page.locator('#scan .verdict')).toHaveText('Scans only from straight above ⚠');
  await expect(page.locator('#scan [data-issue="phone"]')).toBeVisible();
  await expect(page.locator('#scan .fix-note')).toContainText('lowers the towers only if');
  await page.click('[data-fix-layouts]');
  await expect(page.locator('#message')).toHaveText(/Fixed ✓|No layout at this tower height/, { timeout: 60_000 });
  await expect(page.locator('#p-maxHeight')).toHaveValue('40');
});

test('content size is shown live and long links get a shorten hint', async ({ page }) => {
  await expect(page.locator('#content-size')).toHaveAttribute('data-level', 'ok');
  await expect(page.locator('#content-size')).toHaveText('Small and easy to scan.');
  await page.fill('#text', 'https://www.example-shop.com/products/summer-collection-2026?utm_source=print&utm_campaign=skyline');
  await expect(page.locator('#content-size')).toHaveAttribute('data-level', 'warn');
  await expect(page.locator('#content-size')).toContainText('Tracking parameters');
  await expect(page.locator('#content-size')).toContainText('A shorter link');
});

test('the result is always visible on desktop: verdict and download without opening anything', async ({ page }) => {
  await page.reload();
  await expect(page.locator('#scan')).toHaveAttribute('data-state', /ok|warn/);
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#scan .verdict')).toBeVisible();
  await expect(page.locator('#dl-city')).toBeVisible();
  await expect(page.locator('#result-primary')).toBeHidden(); // the compact bar is for phones only
});

test('invalid input is marked on its field and explained in the result', async ({ page }) => {
  await page.getByText('Wi-Fi', { exact: true }).click();
  // A fresh, empty Wi-Fi form is not an error yet.
  await expect(page.locator('#message')).toContainText('Enter the network name and password');
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'info');
  await expect(page.locator('#wifi-ssid')).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(page.locator('#result')).toHaveAttribute('data-reason', 'incomplete');
  await expect(page.locator('#dl-note')).toHaveText('Downloads unlock once the Wi-Fi details are filled in.');
  await expect(page.locator('#dl-city')).toBeDisabled();
  // Once the user has typed, a missing name is flagged on its field.
  await page.fill('#wifi-pass', 'espresso');
  await expect(page.locator('#message')).toContainText('Enter the network name');
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'error');
  await expect(page.locator('#wifi-ssid')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#result')).toHaveAttribute('data-reason', 'invalid');
  await page.fill('#wifi-ssid', 'Cafe Luna');
  await page.fill('#wifi-pass', 'espresso');
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Cafe Luna” (WPA)');
  await expect(page.locator('#wifi-ssid')).not.toHaveAttribute('aria-invalid', /.*/);
});

test.describe('phone layout', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('a compact result bar sticks to the bottom with one primary action and details', async ({ page }) => {
    const bar = page.locator('#result');
    await expect(bar).toHaveCSS('position', 'sticky');
    await expect(page.locator('#scan .verdict')).toBeInViewport();
    await expect(page.locator('#result-detail')).toBeHidden();

    await page.fill('#seed', 'w9ajsn');
    await page.locator('#p-maxHeight').fill('40');
    await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
    await expect(page.locator('#result-primary')).toHaveText(/Fix it/);
    await expect(page.locator('[data-fix-layouts]')).toBeHidden();

    await page.click('#result-toggle');
    await expect(page.locator('#result-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-fix-layouts]')).toBeVisible();
    await expect(page.locator('#dl-city')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#result-detail')).toBeHidden();
    await expect(page.locator('#result-toggle')).toBeFocused();
  });

  test('the phone test covers the whole screen, above the result bar', async ({ page }) => {
    await page.click('#result-toggle');
    await page.click('[data-phone-test]');
    const box = await page.locator('#phone-test').boundingBox();
    expect(box).toEqual({ x: 0, y: 0, width: 375, height: 812 });
    await expect(page.locator('#phone-canvas')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#phone-test-close')).toBeInViewport({ ratio: 1 });
    // Nothing (e.g. the sticky result bar) is drawn on top of the Done button.
    const hit = await page.evaluate(() => {
      const r = document.getElementById('phone-test-close')!.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id;
    });
    expect(hit).toBe('phone-test-close');
  });
});

test('sliders are named for screen readers and announce their value with the unit', async ({ page }) => {
  const max = page.getByRole('slider', { name: 'Max building height' });
  await expect(max).toHaveAttribute('aria-valuetext', '8.96 mm');
  await expect(page.getByRole('slider', { name: 'Downtown effect' })).toHaveAccessibleDescription('taller in the centre, lower at the edges');
  await max.fill('20');
  await expect(max).toHaveAttribute('aria-valuetext', '20 mm');
  expect(await page.locator('.slider output[aria-hidden="true"]').count()).toBe(10);
});

test('out-of-range width or bed size is flagged instead of silently ignored', async ({ page }) => {
  await page.fill('#max-print', '5');
  await expect(page.locator('#message')).toHaveText('Printer bed size must be between 20 and 1000 mm.');
  await expect(page.locator('#max-print')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#dl-city')).toBeDisabled();
  await page.fill('#width', '5000');
  await page.fill('#max-print', '300');
  await expect(page.locator('#message')).toHaveText('Model width must be between 10 and 3000 mm.');
  await expect(page.locator('#width')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#max-print')).not.toHaveAttribute('aria-invalid', /.*/);
  await page.click('[data-width="200"]');
  await expect(page.locator('#width')).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(page.locator('#dl-city')).toBeEnabled();
  await expect(page.locator('#stats-key')).toContainText('200.0 × 200.0 mm');
});

test('a Wi-Fi code that is too big marks the visible password field, not the hidden textarea', async ({ page }) => {
  await page.getByText('Wi-Fi', { exact: true }).click();
  await page.fill('#wifi-ssid', 'Cafe');
  await page.fill('#wifi-pass', 'p'.repeat(3000));
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'error');
  await expect(page.locator('#wifi-pass')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#text')).not.toHaveAttribute('aria-invalid', /.*/);
});

test('an uploaded Wi-Fi QR fills only the Wi-Fi fields, never the Link / text box', async ({ page }) => {
  const png = await QRCode.toBuffer(String.raw`WIFI:T:WPA;S:Guest\;Net;P:TopSecret!42;;`, { width: 400, margin: 4 });
  await page.setInputFiles('#file', { name: 'wifi.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Guest;Net” (WPA)');
  await expect(page.locator('#wifi-ssid')).toHaveValue('Guest;Net');
  await expect(page.locator('#wifi-pass')).toHaveAttribute('type', 'password');
  await page.getByText('Link / text', { exact: true }).click();
  await expect(page.locator('#text')).not.toHaveValue(/TopSecret/);
});

test('the phone test dialog is modal: Tab stays inside, the page behind is inert', async ({ page }) => {
  await page.click('[data-phone-test]');
  await expect(page.locator('#phone-test')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#phone-test-close')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#phone-test-close')).toBeFocused();
  expect(await page.locator('.panel').evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.locator('.panel').evaluate((el) => (el as HTMLElement).inert)).toBe(false);
  await expect(page.locator('[data-phone-test]')).toBeFocused();
});

test('focus goes Design → camera toolbar → Result, and the 3D canvas has a name', async ({ page }) => {
  await expect(page.locator('#viewport canvas')).toHaveAttribute('role', 'img');
  await expect(page.locator('#viewport canvas')).toHaveAttribute('aria-label', '3D preview of the city model');
  await page.focus('#view-top');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('#result'))).toBe(true);
});

test('real-world city styles are experimental: off by default, with a disclaimer when turned on', async ({ page }) => {
  await expect(page.locator('#exp-city-styles')).not.toBeChecked();
  await expect(page.locator('#city-style-field')).toBeHidden();
  await expect(page.locator('#exp-city-disclaimer')).toBeHidden();

  await page.check('#exp-city-styles');
  await expect(page.locator('#exp-city-disclaimer')).toBeVisible();
  await expect(page.locator('#exp-city-disclaimer')).toHaveText(/Experimental/);
  await expect(page.locator('#city-style-field')).toBeVisible();

  await page.selectOption('#cityStyle', 'new-york');
  await expect(page.locator('#city-style-note')).toContainText('One World Trade Center');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'ok');
  await expect(page.locator('#scan .issues')).toHaveCount(0);

  // Turning it off hides the menu and goes back to a random city.
  await page.uncheck('#exp-city-styles');
  await expect(page.locator('#city-style-field')).toBeHidden();
  await expect(page.locator('#exp-city-disclaimer')).toBeHidden();
  await expect(page.locator('#cityStyle')).toHaveValue('generic');
  await expect(page.locator('#city-style-note')).toBeHidden();
});

test('3MF export is experimental: on by default, with a disclaimer', async ({ page }) => {
  await expect(page.locator('#exp-3mf')).toBeChecked();
  await expect(page.locator('#exp-3mf-disclaimer')).toBeVisible();
  await expect(page.locator('#exp-3mf-disclaimer')).toHaveText(/Experimental/);
  await expect(page.locator('#dl-3mf')).toBeVisible();
  await expect(page.locator('#print-hint [data-exp-3mf]').first()).toBeVisible();
  await expect(page.locator('#print-hint [data-exp-3mf]').first()).toContainText('open the 3MF');

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-3mf')]);
  expect(dl.suggestedFilename()).toBe('epidemic-github-io-cod3s-multi.3mf');
  const pkg = await readFile((await dl.path())!);
  expect(pkg.readUInt32LE(0)).toBe(0x04034b50); // a ZIP package
  expect(pkg.toString('latin1')).toContain('3D/3dmodel.model');
  expect(pkg.toString('latin1')).toContain('Metadata/model_settings.config');

  // With the toggle on, the tiles ZIP also holds one 3MF per tile.
  await page.fill('#width', '400');
  await page.fill('#max-print', '250');
  await expect(page.locator('#dl-tiles')).toBeVisible();
  await expect(page.locator('#print-hint [data-exp-3mf]').last()).toBeVisible();
  await expect(page.locator('#print-hint [data-exp-3mf]').last()).toContainText('a multi-colour 3MF');
  const [tiles] = await Promise.all([page.waitForEvent('download'), page.click('#dl-tiles')]);
  const zip = await readFile((await tiles.path())!);
  expect(zip.toString('latin1')).toContain('epidemic-github-io-cod3s-A1-multi.3mf');

  await page.uncheck('#exp-3mf');
  await expect(page.locator('#dl-3mf')).toBeHidden();
  await expect(page.locator('#exp-3mf-disclaimer')).toBeHidden();
  await expect(page.locator('#print-hint [data-exp-3mf]').first()).toBeHidden();
});

test('windows and doors are experimental: off by default, keep the QR scannable when turned on', async ({ page }) => {
  await expect(page.locator('#exp-facades')).not.toBeChecked();
  await expect(page.locator('#exp-facades-disclaimer')).toBeHidden();
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'ok');

  await page.check('#exp-facades');
  await expect(page.locator('#exp-facades-disclaimer')).toBeVisible();
  await expect(page.locator('#exp-facades-disclaimer')).toHaveText(/Experimental/);
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'ok');

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-city')]);
  const withFacades = (await readFile((await dl.path())!)).length;
  await page.uncheck('#exp-facades');
  await expect(page.locator('#exp-facades-disclaimer')).toBeHidden();
  const [plainDl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-city')]);
  expect(withFacades).toBeGreaterThan((await readFile((await plainDl.path())!)).length);
});

/** Put the model into the tuned phone-scan warning state that Fix it can resolve. */
async function warnState(page: Page) {
  await page.fill('#text', 'https://example.com'); // seed and positions below are tuned to this code
  await page.fill('#seed', 'w9ajsn');
  await page.locator('#p-maxHeight').fill('40');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
}

/** Wait until a Fix it search is over (the Result area leaves its "fixing" state). */
async function fixOver(page: Page) {
  await expect(page.locator('#result')).not.toHaveAttribute('data-state', 'fixing');
  await expect(page.locator('[data-cancel]')).toHaveCount(0);
}

test('Fix it stops without changing anything when the EC level changes mid-search', async ({ page }) => {
  await warnState(page);
  // Start and change the level in the same task: the search checks the input before its first try.
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-fix]')!.click();
    const ecl = document.querySelector<HTMLSelectElement>('#ecl')!;
    ecl.value = 'L';
    ecl.dispatchEvent(new Event('change'));
  });
  await fixOver(page);
  await expect(page.locator('#ecl')).toHaveValue('L');
  await expect(page.locator('#stats')).toContainText('Low robustness');
  await expect(page.locator('#seed')).toHaveValue('w9ajsn');
  await expect(page.locator('#p-maxHeight')).toHaveValue('40');
  await expect(page.locator('#message')).not.toContainText(/Fixed|Improved|cancelled/);
});

test('Fix it stops without changing anything when a Wi-Fi field changes mid-search', async ({ page }) => {
  await page.getByText('Wi-Fi', { exact: true }).click();
  await page.fill('#wifi-ssid', 'Cafe');
  await page.fill('#wifi-pass', 'espresso');
  await page.fill('#seed', 'w9ajsn');
  await page.locator('#p-maxHeight').fill('40');
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Cafe” (WPA)');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-fix]')!.click();
    const ssid = document.querySelector<HTMLInputElement>('#wifi-ssid')!;
    ssid.value = 'Cafe Two';
    ssid.dispatchEvent(new Event('input'));
  });
  await fixOver(page);
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Cafe Two” (WPA)');
  await expect(page.locator('#seed')).toHaveValue('w9ajsn');
  await expect(page.locator('#p-maxHeight')).toHaveValue('40');
  await expect(page.locator('#message')).not.toContainText(/Fixed|Improved|cancelled/);
});

test('Fix it updates the max height slider display, not only its value', async ({ page }) => {
  await warnState(page);
  await page.click('[data-fix]');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'ok', { timeout: 60_000 });
  const slider = page.locator('#p-maxHeight');
  const shown = `${+Number(await slider.inputValue()).toFixed(2)} mm`;
  await expect(slider).toHaveAttribute('aria-valuetext', shown);
  await expect(page.locator('.slider', { has: slider }).locator('output')).toHaveText(shown);
});

test('an empty width or bed size field marks the result stale, then flags the field', async ({ page }) => {
  await page.fill('#width', '');
  // Right away: downloads locked, but the field is not flagged while the user may still be typing.
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'stale');
  await expect(page.locator('#dl-city')).toBeDisabled();
  expect(await page.locator('#width').getAttribute('aria-invalid')).toBeNull();
  // After the pause it is flagged and explained.
  await expect(page.locator('#width')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#message')).toHaveText('Enter the model width (10–3000 mm).');
  await expect(page.locator('#dl-note')).toContainText('Fix the highlighted input');
  // Another rebuild (new layout) must not quietly build with the old width.
  await page.click('#reroll');
  await expect(page.locator('#dl-city')).toBeDisabled();
  await expect(page.locator('#width')).toHaveAttribute('aria-invalid', 'true');

  await page.fill('#width', '120');
  await expect(page.locator('#width')).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(page.locator('#dl-city')).toBeEnabled();
  await expect(page.locator('#stats-key')).toContainText('120.0 × 120.0 mm');

  await page.fill('#max-print', '');
  await expect(page.locator('#dl-city')).toBeDisabled();
  await expect(page.locator('#max-print')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#message')).toHaveText('Enter the printer bed size (20–1000 mm).');
  await page.fill('#max-print', '250');
  await expect(page.locator('#dl-city')).toBeEnabled();
  await expect(page.locator('#message')).toHaveText('');
});

test('the 3MF parts of the print hint follow the Experimental checkbox across rebuilds', async ({ page }) => {
  const spans = page.locator('#print-hint [data-exp-3mf]');
  const hiddenFlags = () => spans.evaluateAll((els) => els.map((e) => (e as HTMLElement).hidden));
  await page.uncheck('#exp-3mf');
  await page.click('#reroll'); // re-renders the print hint
  await expect(spans).toHaveCount(1);
  expect(await hiddenFlags()).toEqual([true]);
  // Tiled: a second span appears in the tiles paragraph, also hidden.
  await page.fill('#width', '400');
  await page.fill('#max-print', '250');
  await expect(page.locator('#dl-tiles')).toBeVisible();
  await expect(spans).toHaveCount(2);
  expect(await hiddenFlags()).toEqual([true, true]);
  await page.check('#exp-3mf');
  expect(await hiddenFlags()).toEqual([false, false]);
  await page.click('#reroll');
  await expect(spans).toHaveCount(2);
  expect(await hiddenFlags()).toEqual([false, false]);
});

test('content with markup characters is shown as text in the scan card, never as HTML', async ({ page }) => {
  const text = `<b>bold</b> & 'single' "double" <img src=x>`;
  await page.fill('#text', text);
  await expect(page.locator('#scan-text')).toHaveText(text);
  await expect(page.locator('#scan-text b, #scan-text img')).toHaveCount(0);
});

test('no Content-Security-Policy violations on load, upload, phone test and downloads', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = window as unknown as { cspViolations?: string[] };
      (w.cspViolations ??= []).push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  await page.reload();
  await expect(page.locator('#scan')).toHaveAttribute('data-state', /ok|warn/);
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(1);
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('details').forEach((d) => (d.open = true)));

  await page.setInputFiles('#file', fixture('qr-url.png'));
  await expect(page.locator('#scan-text')).toHaveText('https://claude.ai/skyline-test');
  await page.setInputFiles('#file', fixture('qr-text.svg'));
  await expect(page.locator('#scan-text')).toHaveText('Hello from an SVG');
  await page.click('[data-phone-test]');
  await expect(page.locator('#phone-test')).toBeVisible();
  await page.keyboard.press('Escape');
  for (const id of ['dl-city', 'dl-3mf']) {
    await Promise.all([page.waitForEvent('download'), page.click(`#${id}`)]);
  }
  await page.fill('#width', '400');
  await expect(page.locator('#dl-tiles')).toBeVisible();
  await Promise.all([page.waitForEvent('download'), page.click('#dl-tiles')]);

  expect(await page.evaluate(() => (window as unknown as { cspViolations?: string[] }).cspViolations ?? [])).toEqual([]);
  expect(violations).toEqual([]);
});

const wifiPng = (payload: string) => QRCode.toBuffer(payload, { width: 400, margin: 4 });

test('an uploaded Wi-Fi code keeps its password when the security type is WPA3', async ({ page }) => {
  await page.setInputFiles('#file', { name: 'wifi.png', mimeType: 'image/png', buffer: await wifiPng('WIFI:T:WPA3;S:Home;P:secret123;;') });
  await expect(page.locator('#scan-text')).toHaveText('Wi-Fi “Home” (WPA)');
  await expect(page.locator('#wifi-sec')).toHaveValue('WPA');
  await expect(page.locator('#wifi-pass')).toHaveValue('secret123');
});

test('a company Wi-Fi code is refused instead of losing its user name', async ({ page }) => {
  const png = await wifiPng('WIFI:T:WPA2-EAP;S:Corp;E:PEAP;I:alex;P:secret123;;');
  await page.setInputFiles('#file', { name: 'wifi.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#message')).toContainText('needs more than a password');
  await expect(page.locator('#message')).toHaveAttribute('data-kind', 'error');
  await expect(page.locator('#text')).toHaveValue('https://epidemic.github.io/CoD3s/');
  await expect(page.locator('#scan-text')).toHaveText('https://epidemic.github.io/CoD3s/');
});

test('Fix it is locked while the model is outdated', async ({ page }) => {
  await warnState(page);
  // Change the content and click in the same task, before the rebuild.
  await page.evaluate(() => {
    const text = document.querySelector<HTMLTextAreaElement>('#text')!;
    text.value = '';
    text.dispatchEvent(new Event('input'));
    document.querySelector<HTMLButtonElement>('[data-fix]')!.click();
  });
  await expect(page.locator('#message')).toHaveText('Enter some content or upload a QR image.');
  await expect(page.locator('[data-fix]')).toBeDisabled();
  await expect(page.locator('[data-fix-layouts]')).toBeDisabled();
  await expect(page.locator('#result')).toHaveAttribute('data-state', 'stale');
  await expect(page.locator('#p-maxHeight')).toHaveValue('40');
  await expect(page.locator('#seed')).toHaveValue('w9ajsn');
  // Valid content brings it back.
  await page.fill('#text', 'https://example.com');
  await expect(page.locator('#scan')).toHaveAttribute('data-state', 'warn');
  await expect(page.locator('[data-fix]')).toBeEnabled();
});

test('the chosen robustness returns once the content fits again', async ({ page }) => {
  await page.fill('#text', 'y'.repeat(2500));
  await expect(page.locator('#message')).toContainText('Robustness lowered to Low');
  await page.fill('#text', 'https://example.com');
  await expect(page.locator('#scan-text')).toHaveText('https://example.com');
  await expect(page.locator('#ecl')).toHaveValue('Q');
  await expect(page.locator('#stats')).toContainText('High robustness');
});

test('the width accepts a decimal comma and steps with the arrow keys', async ({ page }) => {
  const width = page.locator('#width');
  await width.selectText();
  await width.pressSequentially('99,5');
  await expect(page.locator('#stats-key')).toContainText('99.5 × 99.5 mm');
  await expect(width).toHaveValue('99,5');
  await width.press('ArrowUp');
  await expect(width).toHaveValue('100.5');
  await expect(page.locator('#stats-key')).toContainText('100.5 × 100.5 mm');
  await width.fill('wide');
  await expect(page.locator('#message')).toHaveText('Model width must be between 10 and 3000 mm.');
  await expect(width).toHaveAttribute('aria-invalid', 'true');
});

test('typing while a picture is still being read keeps what was typed', async ({ page }) => {
  const png = (await QRCode.toBuffer('https://uploaded.example', { width: 2000 })).toString('base64');
  await page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'q.png', { type: 'image/png' }));
    const file = document.querySelector<HTMLInputElement>('#file')!;
    file.files = dt.files;
    file.dispatchEvent(new Event('change'));
    const text = document.querySelector<HTMLTextAreaElement>('#text')!;
    text.value = 'https://typed.example';
    text.dispatchEvent(new Event('input'));
  }, png);
  await expect(page.locator('#scan-text')).toHaveText('https://typed.example');
  await page.waitForTimeout(1500); // time for the upload to finish and (wrongly) win
  await expect(page.locator('#text')).toHaveValue('https://typed.example');
  await expect(page.locator('#scan-text')).toHaveText('https://typed.example');
});

test('an image dropped next to the drop area is still read', async ({ page }) => {
  const png = (await QRCode.toBuffer('https://dropped.example', { width: 400 })).toString('base64');
  const prevented = await page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'q.png', { type: 'image/png' }));
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
    document.querySelector('#result')!.dispatchEvent(drop);
    return drop.defaultPrevented;
  }, png);
  expect(prevented).toBe(true);
  await expect(page.locator('#text')).toHaveValue('https://dropped.example');
});

test('losing the graphics context pauses the scan check instead of failing it', async ({ page }) => {
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#viewport canvas')!.getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    Object.assign(window, { ext });
    ext.loseContext();
  });
  await expect(page.locator('#webgl-error')).toBeVisible();
  await page.fill('#text', 'https://lost.example');
  await expect(page.locator('#scan')).toContainText('Scan check paused');
  await expect(page.locator('#scan')).not.toContainText("Won't scan");
  await expect(page.locator('#dl-city')).toBeEnabled();
  await page.evaluate(() => (window as unknown as { ext: { restoreContext(): void } }).ext.restoreContext());
  await expect(page.locator('#scan-text')).toHaveText('https://lost.example');
  await expect(page.locator('#webgl-error')).toBeHidden();
});

test('large models are as bright in the preview as small ones', async ({ page }) => {
  // Brightest pixel near the middle of the preview: a lit white roof.
  const brightest = async () => {
    const png = (await page.locator('#viewport').screenshot()).toString('base64');
    return page.evaluate(async (b64) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const c = new OffscreenCanvas(img.width, img.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(img.width * 0.35, img.height * 0.35, img.width * 0.3, img.height * 0.3).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) max = Math.max(max, Math.min(d[i], d[i + 1], d[i + 2]));
      return max;
    }, png);
  };
  await page.fill('#max-print', '1000'); // one piece: no bright tile labels in the picture
  await expect(page.locator('#dl-city')).toBeEnabled();
  await page.waitForTimeout(800); // rise animation
  const small = await brightest();
  await page.click('[data-width="400"]');
  await expect(page.locator('#stats-key')).toContainText('400.0 × 400.0 mm');
  await page.waitForTimeout(300);
  const large = await brightest();
  expect(small).toBeGreaterThan(150);
  expect(Math.abs(large - small)).toBeLessThan(25);
});

test('windows and doors say so when the squares are too small for them', async ({ page }) => {
  await page.fill('#width', '60');
  await page.check('#exp-facades');
  await expect(page.locator('#exp-facades-small')).toContainText('too small for windows');
  await page.fill('#width', '99');
  await expect(page.locator('#exp-facades-small')).toBeHidden();
  await page.fill('#width', '60');
  await expect(page.locator('#exp-facades-small')).toBeVisible();
  await page.uncheck('#exp-facades');
  await expect(page.locator('#exp-facades-small')).toBeHidden();
});

test('a link without https:// scans, but asks to check it and offers to add it', async ({ page }) => {
  await expect(page.locator('#open-link')).toHaveAttribute('href', 'https://epidemic.github.io/CoD3s/');
  await page.fill('#text', ' mysite.com\n');
  await expect(page.locator('#scan-text')).toHaveText('mysite.com');
  await expect(page.locator('#scan .verdict')).toHaveText('Scans ✓ · check the content');
  await expect(page.locator('#content-check')).toContainText('add https:// in front');
  await expect(page.locator('#open-link')).toBeHidden();
  await expect(page.locator('#dl-city')).toBeEnabled(); // a hint, not a block
  await page.click('#add-scheme');
  await expect(page.locator('#text')).toHaveValue('https://mysite.com');
  await expect(page.locator('#scan .verdict')).toHaveText('Scans ✓');
  await expect(page.locator('#content-check')).toBeHidden();
  await expect(page.locator('#open-link')).toHaveAttribute('href', 'https://mysite.com/');
});

test('a Wi-Fi password that is too short is pointed out', async ({ page }) => {
  await page.getByText('Wi-Fi', { exact: true }).click();
  await page.fill('#wifi-ssid', 'Cafe');
  await page.fill('#wifi-pass', 'abc');
  await expect(page.locator('#content-check')).toContainText('at least 8 characters');
  await expect(page.locator('#scan .verdict')).toContainText('check the content');
  await page.fill('#wifi-pass', 'espresso');
  await expect(page.locator('#content-check')).toBeHidden();
  await expect(page.locator('#scan .verdict')).toHaveText('Scans ✓');
});

test('a long link wraps inside the result', async ({ page }) => {
  await page.fill('#text', 'https://northlightexample.com/springgala2027guestlist');
  await expect(page.locator('#scan-text')).toContainText('northlight');
  expect(await page.locator('#scan').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test.describe('touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the tap that ends typing reaches what was tapped', async ({ page }) => {
    await page.tap('#text');
    await expect(page.locator('#result')).toHaveCSS('position', 'static');
    // Put a heading where the bar sits when it is back, then tap it.
    const y = await page.evaluate(() => {
      const h = document.querySelector('#experimental-section > summary')!;
      window.scrollBy(0, h.getBoundingClientRect().top - (innerHeight - 40));
      return h.getBoundingClientRect().top + 8;
    });
    expect(y).toBeGreaterThan(780);
    await page.touchscreen.tap(80, y);
    await expect(page.locator('#experimental-section')).not.toHaveAttribute('open', /.*/);
    await expect(page.locator('#result')).toHaveCSS('position', 'sticky');
  });

  test('the phone test asks for a second phone', async ({ page }) => {
    await page.tap('#result-toggle');
    await expect(page.locator('[data-phone-test]')).toHaveAccessibleName('Test with another phone');
    await page.tap('[data-phone-test]');
    await expect(page.locator('#phone-test')).toHaveAccessibleName('Scan this with another phone');
    await expect(page.getByText('Ask someone to point')).toBeVisible();
    await expect(page.getByText("Open your phone's camera")).toBeHidden();
  });
});

test.describe('very narrow phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('the verdict stays on one line', async ({ page }) => {
    const box = await page.locator('#scan .verdict').boundingBox();
    expect(box!.height).toBeLessThan(26);
  });
});

test('the footer says who may use the app and that models are not for sale', async ({ page }) => {
  const footer = page.locator('.panel-footer');
  await expect(footer).toContainText('also for your own business');
  await expect(footer).toContainText("don't sell the models or prints");
  await expect(footer.getByRole('link', { name: 'License and terms' })).toHaveAttribute('href', /CoD3s#license$/);
});
