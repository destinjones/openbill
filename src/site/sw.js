// OpenBill's offline helper, on the website only (J21, decision 90). tools/site.mjs copies this file
// to the site's root as sw.js; the page registers it from https: (and a local server), never from
// a file, which works offline already.
//
// It keeps one thing: the last copy of the page (openbill.html, also served as the site's root) that
// this browser loaded. Online, every visit gets what the website serves, so a reader always has the
// newest deploy; the kept copy is given back only when the network cannot be reached, and it shows
// its own file dates like any copy. Nothing else is kept: no drug page, not data/drugs.json, and
// nothing the reader typed (the part of an address after # never reaches a server or this file).
// A classic script, not a module, for the browsers that run classic service workers only.

'use strict';

/** The one cache. A new name here drops the old one on the next activation. */
const CACHE = 'openbill-page-1';

/** The page's three addresses on the site: its root, index.html and openbill.html. */
function isPage(url, scope) {
  if (url.origin !== scope.origin) return false;
  const root = scope.pathname;
  return url.pathname === root || url.pathname === `${root}index.html` || url.pathname === `${root}openbill.html`;
}

/** Where the kept copy is filed, whichever of the three addresses it came from: they are one page. */
function pageKey(scope) {
  return new URL('openbill.html', scope).href;
}

/** Keep a copy the website sent whole: a 200 from this origin. A redirect, an error or a partial answer is not kept. */
async function keep(response, scope) {
  if (!response || response.status !== 200 || response.type !== 'basic') return false;
  const cache = await caches.open(CACHE);
  await cache.put(pageKey(scope), response);
  return true;
}

self.addEventListener('install', (event) => {
  const scope = new URL(self.registration.scope);
  // Everything but the page goes straight to the network, without waking this worker, in browsers
  // that can be told so (Chrome's static routes). Elsewhere the fetch handler below lets it pass.
  try {
    if (event.addRoutes && typeof URLPattern === 'function') {
      event.addRoutes(['drug/', 'class/', 'drugs/', 'og/', 'press/', 'assets/', 'help/', 'data/'].map((dir) => ({ condition: { urlPattern: new URLPattern({ pathname: `${scope.pathname}${dir}*` }) }, source: 'network' })));
    }
  } catch {
    // Not supported in this form: the fetch handler still lets these through.
  }
  event.waitUntil(
    (async () => {
      // The page that registered this worker has just been loaded: fetched again from the browser's
      // own cache where it can be, so a first visit is kept without downloading the page twice.
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.map((c) => new URL(c.url)).find((u) => isPage(u, scope));
      const url = open ? `${open.origin}${open.pathname}${open.search}` : scope.href;
      try {
        await keep(await fetch(url), scope);
      } catch {
        // Offline now: the next visit with a network keeps it.
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE && name.startsWith('openbill-')) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

// Network first, for the page alone: the website's answer whenever there is one (and a copy of it
// kept), the kept copy only when the network cannot be reached.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const scope = new URL(self.registration.scope);
  if (request.method !== 'GET' || request.mode !== 'navigate' || !isPage(new URL(request.url), scope)) return;
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request);
        if (response.status === 200) event.waitUntil(keep(response.clone(), scope).catch(() => false));
        return response;
      } catch (err) {
        const kept = await (await caches.open(CACHE)).match(pageKey(scope));
        if (kept) return kept;
        throw err;
      }
    })(),
  );
});
