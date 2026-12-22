// J21 (decision 90): the website's offline helper, src/site/sw.js, run here in a stand-in for a
// service worker's global scope, and the web app manifest. The browser checks (offline after one
// visit, a new build picked up online, nothing from a file) are in tests/browser/offline.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { webManifest } from '../tools/site.mjs';
import { OFFLINE_WORKER, MANIFEST_FILE, APP_NAME } from '../src/core/config.js';
import { NOT_YOUR_PRICE, say } from '../src/core/words.js';

const SCOPE = 'https://destinjones.github.io/openbill/';
const CODE = readFileSync(new URL('../src/site/sw.js', import.meta.url), 'utf8');
const BANNED = Object.freeze(['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx']);

/** A response as the worker sees one: status, type and a body that can be cloned once read. */
function reply(body, { status = 200, type = 'basic' } = {}) {
  return {
    status,
    type,
    body,
    clone() {
      return reply(body, { status, type });
    },
  };
}

/**
 * sw.js in a fresh global scope. `network(url)` answers fetch() (throw for no network); `windows`
 * are the open pages' URLs. Returns the listeners, the caches and what was fetched.
 */
function worker({ network = () => reply('page'), windows = [], existing = {}, globals = {} } = {}) {
  const listeners = {};
  const stores = new Map(Object.entries(existing).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  const fetched = [];
  const flags = { skipped: false, claimed: false };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async put(key, res) {
          m.set(String(key), res);
        },
        async match(key) {
          return m.get(String(key));
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
  const self = {
    registration: { scope: SCOPE },
    clients: {
      async matchAll(opts) {
        assert.deepEqual({ ...opts }, { type: 'window', includeUncontrolled: true });
        return windows.map((url) => ({ url }));
      },
      async claim() {
        flags.claimed = true;
      },
    },
    async skipWaiting() {
      flags.skipped = true;
    },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
  };
  const sandbox = {
    ...globals,
    self,
    caches,
    URL,
    fetch: async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      fetched.push(url);
      return network(url);
    },
  };
  vm.runInNewContext(CODE, sandbox, { filename: 'sw.js' });
  return { listeners, stores, fetched, flags };
}

/** Dispatch an event to a listener and wait for what it asked to wait for; respondWith's answer, if any. */
async function dispatch(listener, fields) {
  const waits = [];
  let responded = null;
  const event = {
    ...fields,
    waitUntil(p) {
      waits.push(p);
    },
    respondWith(p) {
      responded = Promise.resolve(p);
      waits.push(responded.catch(() => {}));
    },
  };
  listener(event);
  // waitUntil may be called again once respondWith's answer has come.
  let seen = 0;
  while (seen < waits.length) {
    const now = waits.length;
    await Promise.all(waits.slice(seen));
    seen = now;
  }
  return { responded: responded !== null, answer: responded };
}

const navigate = (url, method = 'GET') => ({ request: { url, method, mode: 'navigate' } });
const KEY = `${SCOPE}openbill.html`;

test('online, the page comes from the network and a copy is kept; offline, the copy comes back', async () => {
  let online = true;
  let deploy = 'build 1';
  const w = worker({ network: () => {
    if (!online) throw new TypeError('Failed to fetch');
    return reply(deploy);
  } });
  for (const url of [SCOPE, `${SCOPE}index.html`, `${SCOPE}openbill.html`, `${SCOPE}?utm_source=x`]) {
    const r = await dispatch(w.listeners.fetch, navigate(url));
    assert.equal(r.responded, true, url);
    assert.equal((await r.answer).body, 'build 1', url);
  }
  assert.equal(w.stores.get('openbill-page-1').get(KEY).body, 'build 1');
  // A new deploy, online: the network's answer, every time, and it replaces the copy.
  deploy = 'build 2';
  assert.equal((await (await dispatch(w.listeners.fetch, navigate(SCOPE))).answer).body, 'build 2');
  assert.equal(w.stores.get('openbill-page-1').get(KEY).body, 'build 2');
  // Offline: the copy, at any of the three addresses.
  online = false;
  for (const url of [SCOPE, `${SCOPE}index.html`, `${SCOPE}openbill.html`]) {
    assert.equal((await (await dispatch(w.listeners.fetch, navigate(url))).answer).body, 'build 2', url);
  }
});

test('offline with nothing kept, the navigation fails as it would with no worker', async () => {
  const w = worker({ network: () => {
    throw new TypeError('Failed to fetch');
  } });
  const r = await dispatch(w.listeners.fetch, navigate(SCOPE));
  assert.equal(r.responded, true);
  await assert.rejects(r.answer, /Failed to fetch/);
});

test('an answer that is not a whole page is passed on and never kept: 404, 500, a redirect, another origin', async () => {
  for (const [status, type] of [[404, 'basic'], [500, 'basic'], [0, 'opaqueredirect'], [206, 'basic'], [200, 'opaque']]) {
    const w = worker({ network: () => reply('x', { status, type }) });
    const r = await dispatch(w.listeners.fetch, navigate(SCOPE));
    assert.equal((await r.answer).status, status);
    assert.equal(w.stores.has('openbill-page-1') ? w.stores.get('openbill-page-1').size : 0, 0, `${status} ${type}`);
  }
});

test('everything but the page is left to the browser: drug pages, data, other methods, other origins, sub-resources', async () => {
  const w = worker();
  for (const ev of [
    navigate(`${SCOPE}drug/aripiprazole-10-mg-tablet/`),
    navigate(`${SCOPE}methodology.html`),
    navigate(`${SCOPE}data/drugs.json`),
    navigate(`${SCOPE}press/`),
    navigate(SCOPE, 'POST'),
    navigate('https://example.org/openbill/'),
    navigate('https://destinjones.github.io/other/'),
    { request: { url: SCOPE, method: 'GET', mode: 'no-cors' } },
    { request: { url: `${SCOPE}assets/site.css`, method: 'GET', mode: 'no-cors' } },
  ]) {
    const r = await dispatch(w.listeners.fetch, ev);
    assert.equal(r.responded, false, `${ev.request.method} ${ev.request.mode} ${ev.request.url}`);
  }
  assert.deepEqual(w.fetched, []);
});

test('install keeps the page the reader has open, fetched as it was loaded, without its # part', async () => {
  const w = worker({ windows: [`${SCOPE}drug/x/`, `${SCOPE}?utm_source=y#drug=ARIPIPRAZOLE%2010%20MG%20TABLET&paid=12.00`] });
  await dispatch(w.listeners.install, {});
  assert.deepEqual(w.fetched, [`${SCOPE}?utm_source=y`], 'what the reader typed after # never leaves the browser');
  assert.equal(w.stores.get('openbill-page-1').get(KEY).body, 'page');
  assert.equal(w.flags.skipped, true);
  // With no page open, the site's root; offline, install still finishes.
  const alone = worker({ network: () => {
    throw new TypeError('Failed to fetch');
  } });
  await dispatch(alone.listeners.install, {});
  assert.deepEqual(alone.fetched, [SCOPE]);
  assert.equal(alone.flags.skipped, true);
});

test('install sends everything outside the page straight to the network where the browser has static routes', async () => {
  // URLPattern is a global in the browsers that have static routes (Chrome's addRoutes).
  class URLPattern {
    constructor(init) {
      this.init = init;
    }
  }
  const w = worker({ globals: { URLPattern } });
  const routes = [];
  await dispatch(w.listeners.install, { addRoutes: (r) => routes.push(...r) });
  assert.deepEqual(
    routes.map((r) => [r.condition.urlPattern.init.pathname, r.source]),
    ['drug/', 'class/', 'drugs/', 'og/', 'press/', 'assets/', 'help/', 'data/'].map((d) => [`/openbill/${d}*`, 'network']),
  );
  assert.equal(w.flags.skipped, true);
  // A browser whose addRoutes refuses them still installs, and one without URLPattern adds none.
  const refusing = worker({ globals: { URLPattern } });
  await dispatch(refusing.listeners.install, {
    addRoutes: () => {
      throw new TypeError('not supported');
    },
  });
  assert.equal(refusing.flags.skipped, true);
  const none = [];
  await dispatch(worker().listeners.install, { addRoutes: (r) => none.push(...r) });
  assert.deepEqual(none, []);
});

test('activate drops the old copies of OpenBill only, and takes the open pages', async () => {
  const w = worker({ existing: { 'openbill-page-0': {}, 'openbill-page-1': {}, 'someone-else': {} } });
  await dispatch(w.listeners.activate, {});
  assert.deepEqual([...w.stores.keys()].sort(), ['openbill-page-1', 'someone-else']);
  assert.equal(w.flags.claimed, true);
});

test('the manifest: the page’s name and words, opened at the site’s root in a browser window, no icon', () => {
  const text = webManifest();
  assert.equal(text, webManifest(), 'deterministic');
  const m = JSON.parse(text);
  assert.deepEqual(Object.keys(m), ['name', 'short_name', 'description', 'lang', 'dir', 'start_url', 'scope', 'display', 'background_color', 'theme_color']);
  assert.equal(m.name, APP_NAME);
  assert.equal(m.short_name, APP_NAME);
  assert.equal(m.description, say('app.meta'));
  assert.ok(m.description.includes(NOT_YOUR_PRICE), 'it names Medicare’s figures, so it says Medicare’s price is not your price');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'browser');
  assert.deepEqual(BANNED.filter((b) => text.toLowerCase().replace(/[‘’]/g, "'").includes(b)), []);
  assert.equal(OFFLINE_WORKER, 'sw.js');
  assert.equal(MANIFEST_FILE, 'manifest.webmanifest');
});

test('sw.js keeps no reader data and asks no other origin: it has no storage but the one cache, and no URL of its own', () => {
  assert.doesNotMatch(CODE, /https?:\/\//, 'no address of its own: every URL comes from its scope');
  assert.doesNotMatch(CODE, /localStorage|indexedDB|sessionStorage|cookie|postMessage|importScripts|eval\(|new Function/);
  assert.match(CODE, /^'use strict';$/m);
  assert.doesNotMatch(CODE, /\(\?<[=!]/, 'no lookbehind');
});
