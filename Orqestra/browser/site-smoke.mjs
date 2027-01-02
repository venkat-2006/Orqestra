import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { preview } from './public-scenario.mjs';

const root = resolve('dist/public-site');
const version = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' };
let base, server, browser;

try {
  if (process.argv[2]) {
    base = new URL(process.argv[2]);
    assert.equal(base.protocol, 'https:');
    if (!base.pathname.endsWith('/')) base.pathname += '/';
  } else {
    const home = await readFile(resolve(root, 'index.html'), 'utf8');
    const canonical = new URL(process.env.ORQESTRA_PUBLIC_ORIGIN ?? home.match(/<link rel="canonical" href="([^"]+)"/)?.[1]);
    server = createServer(async (req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, canonical).pathname);
        if (!pathname.startsWith(canonical.pathname)) throw new Error();
        const name = pathname.slice(canonical.pathname.length) + (pathname.endsWith('/') ? 'index.html' : '');
        const file = resolve(root, name);
        const type = mime[extname(file)];
        if (!file.startsWith(root + sep) || !type || !(await stat(file)).isFile()) throw new Error();
        res.writeHead(200, { 'Content-Type': type });
        createReadStream(file).pipe(res);
      } catch { res.writeHead(404).end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = new URL(canonical.pathname, 'http://127.0.0.1:' + server.address().port);
  }

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true });
  const unexpected = [];
  page.on('request', request => {
    if (!request.url().startsWith(base.href) || request.method() !== 'GET') unexpected.push('unexpected network request');
  });
  page.on('pageerror', error => unexpected.push(error.message));
  page.on('console', message => {
    if (/content security policy/i.test(message.text()) && message.type() === 'error') unexpected.push(message.text());
  });
  const target = path => new URL(path, base).href;
  assert.equal((await page.goto(base.href)).status(), 200);
  await expect(page.getByRole('heading', { name: 'Everything in sync.' })).toBeVisible();
  const headlineFont = await page.locator('link[rel="preload"][as="font"]').getAttribute('href');
  assert.ok(headlineFont?.startsWith(base.pathname + 'assets/') && headlineFont.endsWith('.woff2'));
  await expect(page.getByRole('link', { name: 'Install Orqestra', exact: true }))
    .toHaveAttribute('href', new URL('docs/#installation', base).pathname + '#installation');
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  assert.equal(await page.locator('.identity img').first().evaluate(image => image.naturalWidth > 0), true);
  await expect(page.getByRole('region', { name: 'Shell code example' })).toHaveAttribute('tabindex', '0');
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.tap();
  await expect(page.getByRole('navigation', { name: 'Product navigation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await preview(page, '01-public-mobile', false);
  await page.getByRole('link', { name: 'Try the playground' }).click();
  await expect(page).toHaveURL(target('playground/'));
  const nodePicker=page.getByRole('combobox',{name:'Inspect node'});
  await nodePicker.tap();
  await expect(page.getByRole('listbox',{name:'Inspect node'})).toBeVisible();
  await page.getByRole('option',{name:/merge-results/}).tap();
  await expect(nodePicker).toContainText('merge-results');
  await expect(nodePicker).toHaveAttribute('aria-expanded','false');

  await page.getByRole('button', { name: 'Next event' }).click();
  await expect(page.getByRole('region', { name: 'Execution timeline' })).toContainText('Attempt 1 started');
  await page.getByRole('link', { name: 'Browse real workflow templates' }).click();
  await expect(page.getByRole('heading', { name: 'Start with a template.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Use template' })).toHaveCount(0);
  await page.goto(target('docs/'));
  await expect(page.getByRole('heading', { name: 'Documentation.' })).toBeVisible();
  await page.getByText('Documentation topics', { exact: true }).click();
  const mobileTopics = page.getByRole('navigation', { name: 'Mobile documentation topics' });
  await mobileTopics.getByRole('link', { name: 'Installation', exact: true }).click();
  await expect(mobileTopics).toBeHidden();
  const install = page.locator('article');
  await expect(install.getByRole('heading', { name: 'Installation' })).toBeFocused();
  for (const role of ['worker', 'dispatcher', 'dlq', 'scheduler', 'api']) {
    await expect(install).toContainText('node scripts/service.js ' + role);
  }
  await install.getByRole('button', { name: 'Windows' }).click();
  await expect(install).toContainText('npm.cmd run preflight');
  await expect(install.getByRole('link', { name: 'Full installation guide' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: 'Search documentation' });
  await expect(search).toBeFocused();
  await search.fill('Availability');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Availability' })).toBeFocused();
  await page.goto(target('docs/#first-workflow--references'));
  await expect(page.locator('#first-workflow--references')).toBeInViewport();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Availability' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  const indexRequests = [];
  const watchIndex = request => indexRequests.push(new URL(request.url()).pathname);
  page.on('request', watchIndex);
  await page.goto(target('docs/api/'));
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'REST API reference · Orqestra');
  await expect(page.getByRole('heading', { name: 'Orqestra API', exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.contract-index summary').filter({ hasText: 'GET /health' }).first()).toBeVisible();
  page.off('request', watchIndex);
  assert.ok(indexRequests.every(path => !path.endsWith('/openapi.json') && !/\/assets\/dist-/.test(path)),
    'The public endpoint index must render without downloading OpenAPI JSON or Scalar');
  await page.getByRole('button', { name: 'Open full API reference' }).click();
  await expect(page.locator('#scalar-reference').getByRole('heading', { name: 'Orqestra API', exact: true }))
    .toBeVisible({ timeout: process.argv[2] ? 105000 : 20000 });
  await expect(page.getByRole('button', { name: /^Test Request/ })).toHaveCount(0);
  await preview(page, '02-public-reference', false);
  const contract = await page.request.get(target('openapi.json'));
  assert.equal(contract.status(), 200);
  assert.equal((await contract.json()).info.version, version);
  const license = await page.request.get(target('license.txt'));
  assert.ok(license.ok());
  assert.equal(await license.text(), await readFile(new URL('../../LICENSE', import.meta.url), 'utf8'));
  const notices = await page.request.get(target('third-party-notices.txt'));
  assert.ok(notices.ok());
  assert.match(await notices.text(), /Scalar|@scalar\/api-reference/);
  assert.equal((await page.request.get(target('dashboard/'))).status(), 404);
  assert.equal((await page.request.get(target('live'))).status(), 404);
  const robots = await page.request.get(target('robots.txt'));
  assert.ok(robots.ok());
  const canonical = new URL(await page.locator('link[rel=canonical]').getAttribute('href'));
  assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
  assert.equal(new URL(await page.locator('meta[name="twitter:image"]').getAttribute('content')).origin, canonical.origin);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.match(policy, /(?:^|;\s*)script-src 'self'(?:;|$)/);
  assert.match(policy, /(?:^|;\s*)form-action 'none'(?:;|$)/);
  const robotMeta = await page.evaluate(() => document.querySelector('meta[name=robots]')?.content);
  const rootPath = robotMeta === 'noindex, follow' ? '/' : base.pathname;
  const sitemap = new URL('sitemap.xml', new URL(rootPath, canonical.origin));
  assert.ok((await robots.text()).includes('Sitemap: ' + sitemap.href));
  const missing = await page.goto(target(process.argv[2] ? 'missing-documentation-page/' : '404.html'));
  assert.equal(missing.status(), process.argv[2] ? 404 : 200);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.getByRole('link', { name: 'Documentation' })).toHaveAttribute('href', new URL('docs/', base).pathname);
  assert.deepEqual(unexpected, []);
  console.log('Public site routes, read-only API reference and absent runtime endpoints verified.');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
