// J21 (decision 90): on the website, the page registers its offline helper (src/site/sw.js) and,
// once it is registered, names its manifest. After one visit the page opens with no network, from
// the copy the worker kept; online, every visit gets what the website serves, so a new build is
// picked up at once. From a file, nothing is registered and nothing is asked for.
//
// The website is stood in for by a local server (127.0.0.1 is a secure context, as https is) that
// serves the site's root files as tools/site.mjs writes them, with no-store, and can drop every
// connection, as a phone with no signal does.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { webManifest } from '../../tools/site.mjs';
import { OFFLINE_WORKER, MANIFEST_FILE } from '../../src/core/config.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = readFileSync(path.join(ROOT, 'openbill.html'), 'utf8');
const BUILD = JSON.parse(/<script type="application\/json" id="openbill-build">([^<]*)<\/script>/.exec(PAGE)[1]).build_id;
const DEFAULT = 'ARIPIPRAZOLE 10 MG TABLET';
const METFORMIN = 'METFORMIN HCL 500 MG TABLET';

/** The site's root as tools/site.mjs writes it, with the page's build id replaced by `build` (a new deploy). */
function siteFiles(build = BUILD) {
  const page = build === BUILD ? PAGE : PAGE.replaceAll(BUILD, build);
  return new Map([
    ['/', ['text/html; charset=utf-8', page]],
    ['/index.html', ['text/html; charset=utf-8', page]],
    ['/openbill.html', ['text/html; charset=utf-8', page]],
    [`/${OFFLINE_WORKER}`, ['text/javascript; charset=utf-8', readFileSync(path.join(ROOT, 'src/site/sw.js'), 'utf8')]],
    [`/${MANIFEST_FILE}`, ['application/manifest+json', webManifest()]],
  ]);
}

/** A local stand-in for the website. `offline` drops every connection; `files` can be swapped for a new deploy. */
async function website() {
  const state = { offline: false, files: siteFiles(), asked: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    state.asked.push({ path: url.pathname, offline: state.offline });
    if (state.offline) {
      req.socket.destroy();
      return;
    }
    const hit = state.files.get(url.pathname);
    if (!hit) {
      res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end('not here');
      return;
    }
    res.writeHead(200, { 'content-type': hit[0], 'cache-control': 'no-store' });
    res.end(hit[1]);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}/`,
    goOffline() {
      state.offline = true;
      server.closeAllConnections();
    },
    goOnline(files) {
      if (files) state.files = files;
      state.offline = false;
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

const ready = (page) => expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
const buildOf = (page) => page.evaluate(() => JSON.parse(document.getElementById('openbill-build').textContent).build_id);

/** Once the worker controls the page and has kept a copy of it. */
async function kept(page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!navigator.serviceWorker.controller) return false;
          const cache = await caches.open('openbill-page-1');
          return Boolean(await cache.match(new URL('openbill.html', location.href).href));
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
}

test('after one visit the page opens with no network; online, a new build is picked up at once', async ({ page, browserName }, info) => {
  // One project per engine: the worker does not depend on the screen. Firefox is left to a later
  // stage: it cannot be started on the machine this was written on, so its first run would be in CI
  // (decision 90, open issue); the gate test below runs there.
  test.skip(!['mobile-light', 'webkit-mobile-light'].includes(info.project.name), 'one project per engine (Chromium and WebKit); Firefox not yet (decision 90)');
  test.setTimeout(180_000);
  const site = await website();
  try {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${site.url}#drug=${encodeURIComponent(METFORMIN)}&qty=60`);
    await ready(page);
    const supported = await page.evaluate(() => 'serviceWorker' in navigator && window.isSecureContext);
    test.skip(!supported, `${browserName} here has no service workers on a local server`);
    await kept(page);
    // The manifest is named once the worker is registered, and only then.
    await expect(page.locator(`link[rel="manifest"][href="${MANIFEST_FILE}"]`)).toHaveCount(1);
    expect(site.state.asked.map((a) => a.path)).toContain(`/${OFFLINE_WORKER}`);
    // The page was fetched once for the visit and once, from the worker's install, to keep it; what
    // was typed after # never reached the server.
    expect(site.state.asked.every((a) => !a.path.includes('METFORMIN'))).toBe(true);

    // No network: the kept copy, at each of the page's addresses, works as the page does.
    site.goOffline();
    for (const at of ['', 'index.html', 'openbill.html']) {
      await page.goto(`${site.url}${at}#drug=${encodeURIComponent(METFORMIN)}&qty=60`);
      await ready(page);
      await expect(page.locator('#card-title')).toHaveText(METFORMIN);
      await expect(page.locator('[data-figure="pharmacy"]')).toBeVisible();
    }
    expect(await buildOf(page)).toBe(BUILD);
    // Search works offline: an exact name opens on Enter.
    await page.locator('#q').fill(DEFAULT.toLowerCase());
    await expect(page.locator('#results button.result').first()).toBeVisible();
    await page.locator('#q').press('Enter');
    await expect(page.locator('#card-title')).toHaveText(DEFAULT);
    // A new tab, offline, opens it too.
    const other = await page.context().newPage();
    await other.goto(site.url);
    await ready(other);
    await expect(other.locator('#card-title')).toHaveText(DEFAULT);
    await other.close();

    // A new deploy, online: the next visit has it, not the kept copy.
    const NEXT = 'feedfacecafe';
    site.goOnline(siteFiles(NEXT));
    await page.reload();
    await ready(page);
    expect(await buildOf(page)).toBe(NEXT);
    await expect(page.locator('.build-line')).toContainText(NEXT);
    // And the copy kept is now the new one.
    site.goOffline();
    await expect
      .poll(async () => {
        await page.reload();
        await ready(page);
        return buildOf(page);
      })
      .toBe(NEXT);
    // A drug page is not kept: offline, it fails as it would with no worker.
    const failed = await page.goto(`${site.url}drug/x/`).then(
      () => false,
      () => true,
    );
    expect(failed, 'offline, a page other than the app is not served from the copy').toBe(true);
    expect(errors).toEqual([]);
  } finally {
    site.close();
  }
});

// The gate itself, in every project: a stand-in for navigator.serviceWorker records what the page asks.
async function recordRegistrations(page) {
  await page.addInitScript(() => {
    window.__registered = [];
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register(url, opts) {
          window.__registered.push({ url: String(url), opts: opts ? { ...opts } : null });
          return Promise.resolve({});
        },
      },
    });
  });
}

test('from a file the page registers nothing and names no manifest; on a server it registers sw.js once, after the page is ready', async ({ page }) => {
  await recordRegistrations(page);
  const requests = [];
  page.on('request', (r) => {
    if (!/^(file|data):/.test(r.url())) requests.push(r.url());
  });
  await page.goto(pathToFileURL(path.join(ROOT, 'openbill.html')).href);
  await ready(page);
  // Past the idle callback's longest wait.
  await page.waitForTimeout(5500);
  expect(await page.evaluate(() => window.__registered)).toEqual([]);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  expect(requests).toEqual([]);

  const site = await website();
  try {
    await page.goto(site.url);
    await ready(page);
    await expect.poll(() => page.evaluate(() => window.__registered.length), { timeout: 10_000 }).toBe(1);
    expect(await page.evaluate(() => window.__registered)).toEqual([{ url: OFFLINE_WORKER, opts: { updateViaCache: 'none' } }]);
    await expect(page.locator(`link[rel="manifest"][href="${MANIFEST_FILE}"]`)).toHaveCount(1);
  } finally {
    site.close();
  }
});
