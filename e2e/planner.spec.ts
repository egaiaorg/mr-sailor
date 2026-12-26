import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.beforeEach(async ({ context }, testInfo) => {
  if (!testInfo.title.startsWith('first visit')) {
    await context.addInitScript(() => { try { localStorage.setItem('mr-sailor-guide-seen', '1'); } catch { /* ignore */ } });
  }
  await context.route('https://www.googletagmanager.com/**', route =>
    route.fulfill({ contentType: 'application/javascript', body: '' }));
});

test('first visit shows the quick guide once, scrollable, and it can be reopened', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto('/');
  const dialog = page.locator('#guide-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('.guide-step')).toHaveCount(6);
  expect(await page.locator('#guide-steps').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('#guide-start').click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(page.locator('#settings-open')).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await page.locator('#settings-open').click();
  await page.locator('#guide-open-settings').click();
  await expect(dialog).toBeVisible();
});

async function mapReady(page: Page) {
  await page.goto('/');
  await expect(page.locator('#map-status')).toHaveText('Mapa online · prepare para sair');
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
}
async function addPoints(page: Page) {
  await page.locator('#edit-route').click();
  const canvas = page.locator('.maplibregl-canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Map canvas missing');
  await canvas.click({ position: { x: bounds.width * 0.42, y: bounds.height * 0.42 } });
  await canvas.click({ position: { x: bounds.width * 0.6, y: bounds.height * 0.5 } });
  await canvas.click({ position: { x: bounds.width * 0.7, y: bounds.height * 0.38 } });
}

test('real coast renders; route edits, units, reserve and saved state work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await mapReady(page);
  await addPoints(page);
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await expect(page.locator('.waypoint')).toHaveCount(3);
  await page.locator('#settings-open').click();
  await page.locator('#consumption').fill('10');
  await expect(page.locator('#fuel')).not.toHaveText('—');
  const distance = await page.locator('#distance-nm').textContent();
  const liters = await page.locator('#fuel').textContent();
  await page.locator('#speed-unit').selectOption('kmh');
  await expect(page.locator('#speed')).toHaveValue('37.04');
  await page.locator('#fuel-unit').selectOption('gal');
  await expect(page.locator('#fuel')).toContainText('gal US');
  await page.locator('#fuel-unit').selectOption('l');
  await expect(page.locator('#fuel')).toHaveText(liters!);
  await page.locator('#settings-close').click();
  await page.locator('#route-name').fill('Ilha Anchieta');
  await page.locator('#save-route').click();
  await expect(page.locator('#notification')).toContainText('salva neste dispositivo');
  await page.locator('#dismiss-notification').click();
  await page.locator('#sidebar .sidebar-scroll').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: 'test-results/planner-desktop.png' });
  await page.reload();
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await expect(page.locator('#distance-nm')).toHaveText(distance!);
  await expect(page.locator('#route-name')).toHaveValue('Ilha Anchieta');
  await expect(page.locator('#saved-count')).toHaveText('1');
  await page.getByLabel('Remover ponto 3', { exact: true }).click();
  await expect(page.locator('#point-count')).toHaveText('2 pontos');
  await page.locator('#undo').click();
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await page.locator('#clear-route').click();
  await page.locator('#confirm-yes').click();
  await expect(page.locator('#point-count')).toHaveText('0 pontos');
  await page.locator('#undo').click();
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  expect(errors).toEqual([]);
});

test('complete package and app shell reopen in a new page with network disabled', async ({ page, context }) => {
  const external: string[] = [];
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173') && !request.url().startsWith('blob:') && !request.url().startsWith('data:') && !request.url().startsWith('https://www.googletagmanager.com/')) external.push(request.url());
  });
  await mapReady(page);
  await addPoints(page);
  await page.locator('#settings-open').click();
  await page.locator('#consumption').fill('12');
  await page.locator('#settings-close').click();
  const distance = await page.locator('#distance-nm').textContent();
  await page.locator('#offline-open').click();
  await expect(page.locator('#shell-state')).toContainText('Interface pronta');
  await page.locator('#download-map').click();
  await expect(page.locator('#package-state')).toContainText('✓ Ubatuba e ilhas salvo');
  await page.locator('#offline-close').click();
  await page.locator('#dismiss-notification').click();
  await expect(page.locator('#map-status')).toHaveText('Mapa salvo no dispositivo');
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#map-status')).toHaveText('Mapa salvo no dispositivo');
  await expect(page.locator('#distance-nm')).toHaveText(distance!);
  await expect(page.locator('.waypoint')).toHaveCount(3);
  await expect(page.locator('#notification')).toBeHidden();
  await page.screenshot({ path: 'test-results/planner-offline.png' });
  const reopened = await context.newPage();
  await reopened.goto('/');
  await expect(reopened.locator('#map-status')).toHaveText('Mapa salvo no dispositivo');
  await expect(reopened.locator('.waypoint')).toHaveCount(3);
  await reopened.locator('#edit-route').click();
  await reopened.locator('.maplibregl-canvas').click({ position: { x: 600, y: 300 } });
  await expect(reopened.locator('#point-count')).toHaveText('4 pontos');
  expect(external).toEqual([]);
});

test('invalid imports and quota failures preserve the existing offline map', async ({ page }) => {
  await mapReady(page);
  await page.locator('#offline-open').click();
  await page.locator('#map-file').setInputFiles('public/maps/ubatuba.pmtiles');
  await expect(page.locator('#package-state')).toContainText('✓ ubatuba salvo');
  await page.locator('#map-file').setInputFiles({ name: 'bad.pmtiles', mimeType: 'application/octet-stream', buffer: Buffer.from('bad') });
  await expect(page.locator('#download-state')).toContainText('PMTiles completo');
  await expect(page.locator('#package-state')).toContainText('✓ ubatuba salvo');
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 1, usage: 1 }); });
  await page.locator('#download-map').click();
  await expect(page.locator('#download-state')).toContainText('espaço estimado');
  await expect(page.locator('#package-state')).toContainText('✓ ubatuba salvo');
  await page.evaluate(() => {
    navigator.storage.estimate = async () => ({ quota: 1e9, usage: 0 });
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'maps') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, value, key!);
    };
  });
  await page.locator('#map-file').setInputFiles('public/maps/ubatuba.pmtiles');
  await expect(page.locator('#download-state')).toContainText('Espaço insuficiente');
  await expect(page.locator('#package-state')).toContainText('✓ ubatuba salvo');
});

test('GPS denial does not block planning; valid GPS never inserts a route point', async ({ page, context }) => {
  const globalRequests: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('https://tiles.openfreemap.org/')) globalRequests.push(request.url());
  });
  await mapReady(page);
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (_success, error) =>
      error?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  });
  await page.locator('#locate').click();
  await expect(page.locator('#gps-status')).toContainText('Permissão de localização negada');
  await expect(page.locator('#point-count')).toHaveText('0 pontos');
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -23.51, longitude: -45.035, accuracy: 15 });
  await page.reload();
  await page.locator('#locate').click();
  await expect(page.locator('#gps-status')).toContainText('não adicionado à rota');
  await expect(page.locator('#point-count')).toHaveText('0 pontos');
  expect(globalRequests).toEqual([]);
});

test('mobile planning is usable and has no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mapReady(page);
  await page.locator('#mobile-menu').click();
  await expect(page.locator('#sidebar')).toHaveClass(/mobile-open/);
  await page.locator('.maplibregl-canvas').click({ position: { x: 370, y: 700 } });
  await expect(page.locator('#sidebar')).not.toHaveClass(/mobile-open/);
  await page.locator('#mobile-menu').click();
  await page.locator('#edit-route').click();
  await expect(page.locator('#sidebar')).not.toHaveClass(/mobile-open/);
  await page.locator('.maplibregl-canvas').click({ position: { x: 160, y: 255 } });
  await page.locator('.maplibregl-canvas').click({ position: { x: 230, y: 310 } });
  await expect(page.locator('#point-count')).toHaveText('2 pontos');
  await expect(page.locator('#distance-nm')).not.toHaveText('—');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/planner-mobile.png' });
});

test('settings remain accessible and vertical scrolling stays within content', async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 568 }, { width: 390, height: 500 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.locator('#settings-open')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('#settings-open').click();
    await expect(page.getByRole('heading', { name: 'Configurações da viagem', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sua embarcação', exact: true })).toBeVisible();
    await page.locator('#consumption').fill('12');
    await page.locator('#settings-close').click();
    await page.locator('#settings-open').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#consumption')).toHaveValue('12');
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-dialog')).not.toBeVisible();
    await expect(page.locator('#settings-open')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
  }
});

test('trip details are collapsed by default and text size persists', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#trip-toggle')).toBeVisible();
  await expect(page.locator('#trip-details')).toBeHidden();
  await page.locator('#trip-toggle').click();
  await expect(page.locator('#trip-details')).toBeVisible();
  await expect(page.locator('#trip-toggle')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#settings-open').click();
  await page.locator('#text-size').selectOption('xlarge');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'xlarge');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'xlarge');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('coordinate edits, scheduled departure and explicit zero consumption', async ({ page }) => {
  await mapReady(page);
  await addPoints(page);
  const previous = await page.locator('#distance-nm').textContent();
  await page.getByLabel('Latitude do ponto 2', { exact: true }).fill('-23.55');
  await page.getByLabel('Latitude do ponto 2', { exact: true }).press('Tab');
  await expect(page.locator('#distance-nm')).not.toHaveText(previous!);
  await page.locator('#undo').click();
  await expect(page.locator('#distance-nm')).toHaveText(previous!);
  await page.locator('#settings-open').click();
  await page.locator('#consumption').fill('0');
  await expect(page.locator('#fuel')).toHaveText('—');
  await page.locator('#confirm-zero').check();
  await expect(page.locator('#fuel')).toHaveText('0,0 L');
  await page.locator('#departure-mode').selectOption('scheduled');
  await page.locator('#departure-time').fill('2026-12-25T23:59');
  await expect(page.locator('#arrival')).toContainText('26/12/2026');
  await page.locator('#speed').fill('0');
  await expect(page.locator('#duration')).toHaveText('—');
  await expect(page.locator('#boat-error')).toContainText('velocidade maior que zero');
  await page.locator('#reserve').fill('-10');
  await expect(page.locator('#fuel-reserve')).toHaveText('—');
  await expect(page.locator('#boat-error')).toContainText('reserva não negativa');
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-feedback')).toContainText('reserva não negativa');
});

test('static subdirectory hosting works online and offline', async ({ page, context }) => {
  const tagRequest = page.waitForRequest('https://www.googletagmanager.com/gtm.js?id=GTM-T4Q85V3F');
  await page.goto('http://127.0.0.1:4174/mr-sailor/');
  await tagRequest;
  expect(await page.evaluate(() => (window as Window & { dataLayer: { event?: string }[] }).dataLayer.some(entry => entry.event === 'gtm.js'))).toBe(true);
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestUrl).toBeTruthy();
  const manifest = await context.request.get(new URL(manifestUrl!, page.url()).href);
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ start_url: './', scope: './' });
  const script = page.locator('script[type="module"][src]');
  const scriptUrl = await script.getAttribute('src');
  expect(scriptUrl).toBeTruthy();
  const scriptResponse = await context.request.get(new URL(scriptUrl!, page.url()).href);
  expect(scriptResponse.ok()).toBe(true);
  expect(scriptResponse.headers()['content-type']).toMatch(/(?:application|text)\/(?:java|ecma)script/i);
  await expect(page.locator('#map-status')).toHaveText('Mapa online · prepare para sair');
  await page.locator('#offline-open').click();
  await expect(page.locator('#shell-state')).toContainText('Interface pronta');
  await page.locator('#download-map').click();
  await expect(page.locator('#package-state')).toContainText('✓ Ubatuba e ilhas salvo');
  await page.locator('#offline-close').click();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#map-status')).toHaveText('Mapa salvo no dispositivo');
  await expect(page.locator('#notification')).toBeHidden();
});

test('PT EN ES menu translates UI and errors without losing route or form state', async ({ page }) => {
  await mapReady(page);
  await addPoints(page);
  await page.locator('#settings-open').click();
  await page.locator('#consumption').fill('12.5');
  const speed = await page.locator('#speed').inputValue();
  await page.locator('#settings-close').click();
  await page.locator('#route-name').fill('Minha saída');
  const points = await page.locator('#points input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
  await page.locator('#language-select').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('h1')).toContainText('Your next');
  await expect(page.locator('#point-count')).toHaveText('3 points');
  await expect(page.locator('#edit-route')).toContainText('Finish marking');
  await page.locator('#settings-open').click();
  await expect(page.locator('#settings-title')).toHaveText('Trip and boat settings');
  await expect(page.locator('#speed')).toHaveValue(speed);
  await expect(page.locator('#consumption')).toHaveValue('12.5');
  await page.locator('#settings-close').click();
  await expect(page.locator('#route-name')).toHaveValue('Minha saída');
  expect(await page.locator('#points input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(points);
  await expect(page.locator('#distance-nm')).toHaveText(/\d+\.\d{2}/);
  await page.locator('#language-select').selectOption('es');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-ES');
  await expect(page.locator('h1')).toContainText('Tu próximo');
  await expect(page.locator('#point-count')).toHaveText('3 puntos');
  await expect(page.locator('#edit-route')).toContainText('Terminar marcación');
  await page.locator('#settings-open').click();
  await page.locator('#speed').fill('0');
  await expect(page.locator('#boat-error')).toContainText('velocidad mayor que cero');
  await page.locator('#speed').fill('20');
  await page.locator('#settings-close').click();
  await page.locator('#save-route').click();
  await expect(page.locator('#notification')).toContainText('guardada en este dispositivo');
  await page.locator('#language-select').selectOption('pt');
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await expect(page.locator('#edit-route')).toContainText('Concluir marcação');
  await page.locator('#language-select').selectOption('en');
  await page.reload();
  await expect(page.locator('#language-select')).toHaveValue('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('#route-name')).toHaveValue('Minha saída');
  await expect(page.locator('#point-count')).toHaveText('3 points');
});

test('language selection persists when reopening offline on a mobile viewport', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mapReady(page);
  await page.locator('#language-select').selectOption('es');
  await page.locator('#offline-open').click();
  await expect(page.locator('#offline-title')).toHaveText('El mar no siempre tiene señal.');
  await page.locator('#download-map').click();
  await expect(page.locator('#package-state')).toContainText('✓ Ubatuba e islas guardado');
  await page.locator('#offline-close').click();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#map-status')).toHaveText('Mapa guardado en el dispositivo');
  await expect(page.locator('#language-select')).toHaveValue('es');
  await page.locator('#language-select').selectOption('en');
  await expect(page.locator('#map-status')).toHaveText('Map saved on this device');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/planner-english-mobile.png' });
});

test('scroll and pan load neighboring packages through Range and reopen visited tiles offline', async ({ page, context }) => {
  const ranges: { url: string; range: string | undefined }[] = [];
  const external: string[] = [];
  page.on('request', request => {
    if (request.url().includes('.pmtiles')) ranges.push({ url: request.url(), range: request.headers().range });
    if (request.url().startsWith('https://') && !request.url().startsWith('https://www.googletagmanager.com/')) external.push(request.url());
  });
  await mapReady(page);
  await addPoints(page);
  await page.locator('#edit-route').click();
  const distance = await page.locator('#distance-nm').textContent();
  const canvas = page.locator('.maplibregl-canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Map canvas missing');
  await canvas.hover({ position: { x: bounds.width * 0.5, y: bounds.height * 0.4 } });
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(800);
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + bounds.height * 0.4, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  await expect(page.locator('#map-status')).toHaveText('Mapa automático · trechos salvos ao navegar');
  const coverageInfo = page.locator('#automatic-warning');
  const coverageSummary = coverageInfo.locator('summary');
  await expect(coverageSummary).toHaveText('Sobre a cobertura offline');
  await expect(page.locator('#automatic-warning-text')).toBeHidden();
  await coverageSummary.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#automatic-warning-text')).toContainText('Apenas trechos e níveis de zoom');
  await page.keyboard.press('Enter');
  await expect(page.locator('#automatic-warning-text')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await coverageSummary.click();
  await expect(page.locator('#automatic-warning-text')).toBeVisible();
  await coverageSummary.click();
  await page.setViewportSize({ width: 1440, height: 960 });
  expect(ranges.some(request => request.url.includes('sao-sebastiao.pmtiles'))).toBe(true);
  expect(ranges.every(request => request.range?.startsWith('bytes='))).toBe(true);
  expect(ranges.every(request => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.range ?? '');
    return match && Number(match[2]) - Number(match[1]) + 1 < 1024 * 1024;
  })).toBe(true);
  expect(external).toEqual([]);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -23.8, longitude: -45.35, accuracy: 15 });
  await page.locator('#locate').click();
  await expect(page.locator('#gps-status')).toContainText('não adicionado à rota');
  await page.waitForTimeout(2000);
  await expect(page.locator('#map-status')).toHaveText('Mapa automático · trechos salvos ao navegar');
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await expect(page.locator('#distance-nm')).toHaveText(distance!);
  await page.screenshot({ path: 'test-results/progressive-online.png' });
  await page.locator('#offline-open').click();
  await expect(page.locator('#shell-state')).toContainText('Interface pronta');
  await expect(page.locator('#auto-map-state')).toHaveText(/Trechos visitados: [1-9]\d* tiles/);
  await expect(page.locator('#package-state')).toHaveText('Mapa: ainda não salvo');
  await page.locator('#offline-close').click();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#map-status')).toHaveText('Trechos visitados · cobertura offline parcial');
  await expect(page.locator('#notification')).toBeHidden();
  await expect(page.locator('#point-count')).toHaveText('3 pontos');
  await expect(page.locator('#distance-nm')).toHaveText(distance!);
  await page.locator('#language-select').selectOption('en');
  await expect(page.locator('#map-region')).toHaveText('Automatic exploration');
  await expect(coverageSummary).toHaveText('About offline coverage');
  await coverageSummary.click();
  await expect(page.locator('#automatic-warning-text')).toContainText('Only previously visited areas');
  await coverageSummary.click();
  await page.locator('#offline-open').click();
  await expect(page.locator('#auto-map-state')).toHaveText(/Visited areas: [1-9]\d* tiles/);
  await page.locator('#offline-close').click();
  await page.locator('#zoom-in').click();
  await page.locator('#zoom-in').click();
  await expect(page.locator('#notification')).toContainText('not saved');
  await expect(page.locator('#map-status')).toHaveText('Map unavailable or incomplete');
  await page.screenshot({ path: 'test-results/progressive-offline.png' });
});

test('panning east loads the Paraty and Angra package without a full download', async ({ page, context }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('paraty-angra.pmtiles') && request.headers().range) requests.push(request.url());
  });
  await mapReady(page);
  const bounds = await page.locator('.maplibregl-canvas').boundingBox();
  if (!bounds) throw new Error('Map canvas missing');
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + bounds.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height * 0.4, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(600);
  }
  await expect(page.locator('#map-status')).toHaveText('Mapa automático · trechos salvos ao navegar');
  expect(requests.length).toBeGreaterThan(0);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -23.01, longitude: -44.32, accuracy: 15 });
  await page.locator('#locate').click();
  await expect(page.locator('#gps-status')).toContainText('não adicionado à rota');
  await page.waitForTimeout(2000);
  await expect(page.locator('#map-status')).toHaveText('Mapa automático · trechos salvos ao navegar');
  await expect(page.locator('#notification')).toBeHidden();
  await page.screenshot({ path: 'test-results/progressive-paraty.png' });
});

  test('GPS outside all local packages loads global tiles, keeps scroll and restores offline', async ({ page, context }) => {
    const index = await readFile('e2e\\fixtures\\openfreemap-tilejson.json', 'utf8');
    const tile = await readFile('e2e\\fixtures\\miami-12-1135-1744.pbf');
    const urls: string[] = [];
    let active = 0, peak = 0;
    await page.route('https://tiles.openfreemap.org/planet', async route => {
      await new Promise(resolve => setTimeout(resolve, 300));
      await route.fulfill({ contentType: 'application/json', body: index });
    });
    await page.route('https://tiles.openfreemap.org/planet/**', async route => {
      urls.push(route.request().url());
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 40));
      await route.fulfill({ contentType: 'application/vnd.mapbox-vector-tile',
        body: route.request().url().endsWith('/12/1135/1744.pbf') ? tile : Buffer.alloc(0) });
      active--;
    });
    await mapReady(page);
    await addPoints(page);
    await page.locator('#edit-route').click();
    const distance = await page.locator('#distance-nm').textContent();
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 25.777, longitude: -80.18, accuracy: 15 });
    await page.locator('#locate').click();
    await expect(page.locator('#map-status')).toHaveText('Baixando os tiles da sua região…');
    await expect(page.locator('#map-region')).toHaveText('Mapa da sua localização');
    await expect(page.locator('#map-status')).toHaveText('Mapa da região carregado · OpenFreeMap');
    expect(urls.some(url => url.endsWith('/12/1135/1744.pbf'))).toBe(true);
    expect(peak).toBeLessThanOrEqual(4);
    await expect(page.locator('#point-count')).toHaveText('3 pontos');
    await expect(page.locator('#distance-nm')).toHaveText(distance!);
    await expect(page.locator('#notification')).toBeHidden();
    const before = urls.length;
    const canvas = page.locator('.maplibregl-canvas');
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error('Map canvas missing');
    await canvas.hover({ position: { x: bounds.width * 0.5, y: bounds.height * 0.4 } });
    for (let i = 0; i < 2; i++) {
      await page.mouse.wheel(0, -800);
      await page.waitForTimeout(700);
    }
    await expect.poll(() => urls.length).toBeGreaterThan(before);
    await page.waitForTimeout(1000);
    await expect(page.locator('#map-status')).toHaveText('Mapa da região carregado · OpenFreeMap');
    const zoomed = urls.length;
    await page.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.2, bounds.y + bounds.height * 0.4, { steps: 20 });
    await page.mouse.up();
    await expect.poll(() => urls.length).toBeGreaterThan(zoomed);
    await expect(page.locator('#map-status')).toHaveText('Mapa da região carregado · OpenFreeMap');
    await page.locator('#offline-open').click();
    await expect(page.locator('#shell-state')).toContainText('Interface pronta');
    await expect(page.locator('#auto-map-state')).toHaveText(/Trechos visitados: [1-9]\d* tiles/);
    await expect(page.locator('#package-state')).toHaveText('Mapa: ainda não salvo');
    await page.locator('#offline-close').click();
    const downloaded = urls.length;
    const scale = await page.locator('.maplibregl-ctrl-scale').textContent();
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#map-status')).toHaveText('Trechos visitados · cobertura offline parcial');
    await expect(page.locator('#map-region')).toHaveText('Mapa da sua localização');
    await expect(page.locator('#notification')).toBeHidden();
    await expect(page.locator('#point-count')).toHaveText('3 pontos');
    await expect(page.locator('#distance-nm')).toHaveText(distance!);
    await expect(page.locator('.maplibregl-ctrl-scale')).toHaveText(scale!);
    expect(urls.length).toBe(downloaded);
    await page.locator('#language-select').selectOption('en');
    await expect(page.locator('#map-region')).toHaveText('Map of your location');
    await page.screenshot({ path: 'test-results/gps-global-offline.png' });
    await canvas.hover({ position: { x: bounds.width * 0.5, y: bounds.height * 0.4 } });
    await page.mouse.wheel(0, -800);
    await expect(page.locator('#notification')).toContainText('not saved');
  });

  test('GPS outside local coverage reports offline and provider failures without losing the route', async ({ page, context }) => {
    await mapReady(page);
    await addPoints(page);
    const distance = await page.locator('#distance-nm').textContent();
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 25.777, longitude: -80.18, accuracy: 15 });
    await context.setOffline(true);
    await page.locator('#locate').click();
    await expect(page.locator('#notification')).toContainText('Conecte-se para baixar');
    await expect(page.locator('#map-status')).toHaveText('Cartografia indisponível ou incompleta');
    await expect(page.locator('#locate')).toBeEnabled();
    await expect(page.locator('#distance-nm')).toHaveText(distance!);
    await context.setOffline(false);
    await page.route('https://tiles.openfreemap.org/planet', route => route.fulfill({ status: 503, body: 'Unavailable' }));
    await page.locator('#locate').click();
    await expect(page.locator('#notification')).toContainText('serviço de mapas global está indisponível');
    await expect(page.locator('#locate')).toBeEnabled();
    await expect(page.locator('#point-count')).toHaveText('3 pontos');
    await expect(page.locator('#distance-nm')).toHaveText(distance!);
  });

test('GPS uses global tiles when a hosted regional package is unavailable', async ({ page, context }) => {
  const index = await readFile('e2e\\fixtures\\openfreemap-tilejson.json', 'utf8');
  let tiles = 0;
  await page.route('**/maps/paraty-angra.pmtiles*', route => route.fulfill({ status: 503, body: 'Unavailable' }));
  await page.route('https://tiles.openfreemap.org/planet', route => route.fulfill({ contentType: 'application/json', body: index }));
  await page.route('https://tiles.openfreemap.org/planet/**', route => {
    tiles++;
    return route.fulfill({ contentType: 'application/vnd.mapbox-vector-tile', body: Buffer.alloc(0) });
  });
  await mapReady(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -23.01, longitude: -44.32, accuracy: 15 });
  await page.locator('#locate').click();
  await expect(page.locator('#map-region')).toHaveText('Mapa da sua localização');
  await expect(page.locator('#map-status')).toHaveText('Mapa da região carregado · OpenFreeMap');
  await expect(page.locator('#notification')).toBeHidden();
  await expect(page.locator('#point-count')).toHaveText('0 pontos');
  expect(tiles).toBeGreaterThan(0);
});
