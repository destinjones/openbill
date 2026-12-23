// Browser checks for "My list" (N3, decision 88): the list screen in openbill.html, loaded from a
// file:// URL, the card's "Add to my list", the printed sheet, and a drug page's plain link and its
// sheet on paper. Every expected figure and sentence is computed here from data/drugs.json with the
// core modules (src/core/list.js), never typed, so a data refresh does not need these rewritten.

import { test, expect } from '@playwright/test';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linkRows } from '../../src/core/pack.js';
import { groupProducts } from '../../src/core/search.js';
import { summarizeProduct, partDNameContext, defaultQuantity } from '../../src/core/rules.js';
import { LIST_MAX_ROWS, listHash, listLink, listView, listText, listCount } from '../../src/core/list.js';
import { NOT_YOUR_PRICE, say } from '../../src/core/words.js';
import { caselessNames, nameKey, hashFor } from '../../src/core/hash.js';
import { buildSite } from '../../tools/site.mjs';
import { addHash } from '../../src/build/drugpage.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = pathToFileURL(path.join(ROOT, 'openbill.html')).href;
// The page's clock: the day the NADAC file in data/drugs.json was retrieved, so its figures are fresh.
const doc = JSON.parse(readFileSync(path.join(ROOT, 'data/drugs.json'), 'utf8'));
const TODAY = doc.sources.nadac.retrieved_date;
const AS_OF = doc.sources.nadac.as_of_date;
const BUILD = JSON.parse(/<script type="application\/json" id="openbill-build">([^<]*)<\/script>/.exec(readFileSync(path.join(ROOT, 'openbill.html'), 'utf8'))[1]).build_id;
const linked = linkRows(doc);
const partDContext = partDNameContext(linked);
const products = groupProducts(linked);
const byName = new Map(products.map((p) => [p.name, p]));
const caseless = caselessNames(byName.keys());
const find = (n) => byName.get(n) || byName.get(caseless.get(nameKey(n))) || null;
// summarizeProduct()'s options as the page passes them (cardOpts() in app.js).
const opts = { partDContext, fees: doc.medicaid_dispensing_fees, sources: doc.sources, date: TODAY };
const summarize = (p, q) => summarizeProduct(p.rows, q, opts);
const view = (entries) => listView(entries, { find, summarize, asOf: AS_OF, today: TODAY, buildId: BUILD });

const DEFAULT = 'ARIPIPRAZOLE 10 MG TABLET';
const ELIQUIS = 'ELIQUIS 5 MG TABLET';
// A name that is in no NADAC file: its row says so, as a name that left the file would.
const GONE = 'OLDDRUG 10 MG TABLET';
const THREE = [
  { name: DEFAULT, qty: '30' },
  { name: ELIQUIS, qty: '60' },
  { name: GONE, qty: '30' },
];
const BANNED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
const banned = (s) => BANNED.filter((b) => s.toLowerCase().replace(/[‘’]/g, "'").includes(b));
/** A product can leave NADAC in any week: a test about one named product says so and skips (decision 55). */
const skipIfGone = (...names) => test.skip(!names.every((n) => byName.has(n)), `${names.join(', ')}: not in this data (decision 55)`);
// The longest names, so a printed row is at its tallest.
const LONGEST = [...products].sort((a, b) => b.name.length - a.name.length || (a.name < b.name ? -1 : 1)).map((p) => p.name);

/** Open a page with listeners for network requests, console errors and CSP violations (as tests/browser/openbill.spec.js does). */
async function open(page, url, { clipboard = false, ready = true } = {}) {
  const seen = { requests: [], errors: [] };
  page.on('request', (r) => {
    if (!/^(file|data):/.test(r.url())) seen.requests.push(r.url());
  });
  page.on('console', (m) => {
    if (m.type() === 'error') seen.errors.push(m.text());
  });
  page.on('pageerror', (e) => seen.errors.push(`pageerror: ${e.message}`));
  await page.addInitScript((stub) => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    // What a copy button copies, read back without the system clipboard.
    if (stub) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.__copied = t) } });
  }, clipboard);
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00Z`));
  // After the clock: from Playwright 1.65 it puts its own setTimeout over one replaced before it.
  if (!ready) await holdIndexOnList(page);
  await page.goto(url);
  // With the search index held back, the list screen is there before the page is ready.
  if (ready) await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  else await expect(page.locator('#list-q')).toBeVisible({ timeout: 30_000 });
  seen.check = async () => {
    const csp = await page.evaluate(() => window.__csp);
    expect(seen.requests, 'no network requests other than file: and data:').toEqual([]);
    expect(seen.errors, 'no console errors').toEqual([]);
    expect(csp, 'no CSP violations').toEqual([]);
  };
  return seen;
}

const hashOf = (page) => page.evaluate(() => location.hash);

/**
 * BLL-1 (decision 89): on paper the ink is dark whatever the screen's colour scheme. The brightest
 * channel of each element's text colour, printed: the light scheme's ink is 27 and its second ink 76;
 * the dark scheme's, 236 and 182.
 */
const printInk = (page, sels) =>
  page.evaluate((list) => list.map((sel) => {
    const el = document.querySelector(sel);
    const rgb = getComputedStyle(el).color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
    return [sel, Math.max(...rgb)];
  }), sels);

/**
 * The search index held back once the list screen is on the page: every zero-delay timer after
 * #list-q exists waits for release(), as the index's slices do on a slow phone (BLL-5).
 */
async function holdIndexOnList(page) {
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window);
    const queue = [];
    let held = null;
    window.__indexHeld = () => held === true;
    window.__releaseIndex = () => {
      held = false;
      for (const [fn, args] of queue.splice(0)) real(fn, 0, ...args);
    };
    window.setTimeout = (fn, delay, ...args) => {
      if (held !== false && !delay && typeof fn === 'function' && document.getElementById('list-q')) {
        held = true;
        queue.push([fn, args]);
        return 0;
      }
      return real(fn, delay, ...args);
    };
  });
}
const cardText = (page) => page.locator('#card').evaluate((el) => el.innerText);

/** Resolves once the page has kept the same scroll position for three animation frames. */
async function scrollSettled(page) {
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        let last = null;
        let same = 0;
        const tick = () => {
          const y = window.scrollY;
          same = y === last ? same + 1 : 0;
          last = y;
          if (same >= 3) resolve(true);
          else requestAnimationFrame(tick);
        };
        tick();
      }),
  );
}

/**
 * A real click, once any smooth scroll has finished (openbill.spec.js, settledClick). Each screen
 * scrolls the card into view smoothly where motion is allowed, and in WebKit under load a click
 * made during that scroll landed beside the link (decision 89).
 */
async function settledClick(page, locator) {
  await scrollSettled(page);
  await locator.scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await locator.click();
}

test('the list screen: each row as its card shows it, a name not in the file said and left out of the sum, one Medicare line', async ({ page }) => {
  skipIfGone(DEFAULT, ELIQUIS);
  const v = view(THREE);
  const seen = await open(page, `${PAGE}${listHash(THREE)}`);
  await expect(page.locator('#card-title')).toHaveText(say('list.h1'));
  // The title never names a drug: it is in the browser's history and on its tabs.
  await expect(page).toHaveTitle('My list: OpenBill');
  for (const e of THREE) expect(await page.title()).not.toContain(e.name);
  await expect(page.locator('.list-privacy')).toHaveText(say('list.privacy'));
  await expect(page.locator('#list-count')).toHaveText(listCount(3));
  const rows = page.locator('.list-rows > li');
  await expect(rows).toHaveCount(3);
  for (const r of v.rows.filter((x) => x.kind === 'drug')) {
    const row = rows.nth(r.i);
    await expect(row.locator('h3 a')).toHaveText(r.name);
    await expect(row.locator('h3 a')).toHaveAttribute('href', hashFor(r.name, r.qty_text));
    await expect(row.locator('input.list-qty-input')).toHaveValue(r.qty_text);
    await expect(row.locator('input.list-qty-input')).toHaveAccessibleName(say('list.qty.aria', { name: r.name, unit_plural: r.unit_plural }));
    const nadac = row.locator('.list-fig').first();
    await expect(nadac).toContainText(r.nadac.text);
    await expect(nadac.locator('.chip').first()).toHaveText(r.nadac.state);
    await expect(nadac).toContainText(`NADAC file of ${AS_OF}`);
    const medicare = row.locator('.list-fig').nth(1);
    await expect(medicare).toContainText(r.medicare.label);
    await expect(medicare).toContainText(r.medicare.text);
    // Medicare's figure names its year (a Part B figure, its quarter).
    expect(r.medicare.label).toMatch(/\b20\d\d\b/);
    if (!r.medicare.unknown) await expect(medicare.locator('.chip').first()).toHaveText(r.medicare.state);
  }
  await expect(rows.nth(2).locator('.list-gone')).toHaveText(`We don't know yet: ${GONE} is not in the NADAC file of ${AS_OF}.`);
  await expect(rows.nth(2).locator('h3 a')).toHaveCount(0);
  // The one sum: the two average invoice prices, labelled as the reader's own arithmetic, "2 of 3".
  await expect(page.locator('.list-total-amount')).toHaveText(v.sum.text);
  await expect(page.locator('.list-total .chip')).toHaveText(v.sum.state);
  await expect(page.locator('.list-sum-label')).toHaveText('Your own arithmetic: the average invoice prices above, added up for these amounts. 2 of 3 medicines.');
  const sum = await page.locator('.list-sum').innerText();
  for (const r of v.rows.filter((x) => x.kind === 'drug')) expect(sum, 'no Medicare figure in the sum').not.toContain(r.medicare.text);
  // No yearly or monthly figure: the one amount is the sum itself.
  expect(sum).not.toMatch(/annual|yearly|\$[\d,]+\.\d\d\s*(a|per|\/)\s*(year|month)/i);
  expect(sum.match(/\$[\d,]+\.\d\d/g)).toEqual([v.sum.text]);
  // "Medicare's price is not your price." once on the list screen, whatever the number of rows.
  const text = await cardText(page);
  expect(text.split(NOT_YOUR_PRICE).length - 1).toBe(1);
  expect(banned(text)).toEqual([]);
  // Phone-first: every control at least 44px, and nothing wider than the screen.
  for (const sel of ['.list-remove', '.list-search', '.list-qty-input', '.list-rows h3 a', '#list-copy-link', '#list-copy-text', '#list-print', '#my-list']) {
    for (const box of await page.locator(sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box, sel).toBeGreaterThanOrEqual(44 - 0.01);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await seen.check();
});

test('add eight from the list’s own search box, reload: the same list, in the same order, at the same amounts', async ({ page }) => {
  const names = products.filter((p, i) => /^[A-Z]/.test(p.name) && i % 397 === 0).slice(0, 8).map((p) => p.name);
  expect(names).toHaveLength(8);
  const seen = await open(page, `${PAGE}#list=`);
  await expect(page.locator('.list-empty')).toHaveText(say('list.empty'));
  await expect(page.locator('#my-list')).toBeHidden();
  for (const [i, name] of names.entries()) {
    await page.locator('#list-q').fill(name);
    const button = page.locator(`#list-results button.list-result[data-name="${name.replace(/["\\]/g, '\\$&')}"]`);
    await expect(button).toHaveCount(1);
    await expect(button).toHaveAccessibleName(new RegExp(`^${say('list.add.result')} ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await button.click();
    await expect(page.locator('#card-status')).toHaveText(say('list.added', { name, count: listCount(i + 1) }));
    await expect(page.locator('#list-q')).toBeFocused();
    await expect(page.locator('#list-q')).toHaveValue('');
  }
  const entries = names.map((name) => ({ name, qty: null }));
  expect(await hashOf(page)).toBe(listHash(entries));
  await expect(page.locator('#my-list')).toHaveText(`My list (8)`);
  const before = await page.locator('.list-rows').innerText();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('.list-rows > li')).toHaveCount(8);
  expect(await page.locator('.list-rows').innerText()).toBe(before);
  const v = view(entries);
  for (const r of v.rows) await expect(page.locator(`#list-row-${r.i} h3`)).toHaveText(r.name);
  await expect(page.locator('#list-count')).toHaveText(listCount(8));
  await seen.check();
});

test('remove: the row goes, the sum and the address follow, the focus moves on, and the change is said', async ({ page }) => {
  skipIfGone(DEFAULT, ELIQUIS);
  const seen = await open(page, `${PAGE}${listHash(THREE)}`);
  await page.locator('#list-row-0 .list-remove').click();
  const left = THREE.slice(1);
  await expect(page.locator('.list-rows > li')).toHaveCount(2);
  expect(await hashOf(page)).toBe(listHash(left));
  await expect(page.locator('#card-status')).toHaveText(say('list.removed', { name: DEFAULT, count: listCount(2) }));
  await expect(page.locator('#list-row-0 h3 a')).toBeFocused();
  await expect(page.locator('.list-sum-label')).toHaveText('Your own arithmetic: the average invoice prices above, added up for these amounts. 1 of 2 medicines.');
  await expect(page.locator('.list-total-amount')).toHaveText(view(left).sum.text);
  await expect(page.locator('#my-list')).toHaveText('My list (2)');
  // The last two: the departed row's Remove, then the last one; an empty list says how to add one.
  await page.locator('#list-row-1 .list-remove').click();
  await page.locator('#list-row-0 .list-remove').click();
  await expect(page.locator('.list-empty')).toBeVisible();
  await expect(page.locator('#list-q')).toBeFocused();
  await expect(page.locator('#my-list')).toBeHidden();
  expect(await hashOf(page)).toBe('#list=');
  await seen.check();
});

test('an amount typed in a row: its figures, the sum, the sheet and the address follow; an unusable amount is said and left out', async ({ page }) => {
  skipIfGone(DEFAULT, ELIQUIS);
  const two = THREE.slice(0, 2);
  const seen = await open(page, `${PAGE}${listHash(two)}`);
  const box = page.locator('#list-qty-0');
  await box.fill('60');
  const at60 = view([{ name: DEFAULT, qty: '60' }, two[1]]);
  await expect(page.locator('#list-fig-0 .list-fig').first()).toContainText(at60.rows[0].nadac.text);
  await expect(page.locator('.list-total-amount')).toHaveText(at60.sum.text);
  expect(await hashOf(page)).toBe(listHash([{ name: DEFAULT, qty: '60' }, two[1]]));
  await expect(page.locator('#list-row-0 h3 a')).toHaveAttribute('href', hashFor(DEFAULT, '60'));
  await expect(page.locator('#card-status')).toContainText(`${DEFAULT}, ${at60.rows[0].qty_phrase}: average invoice price (NADAC) ${at60.rows[0].nadac.text}`);
  await expect(box).toBeFocused();
  await box.fill('0');
  const at0 = view([{ name: DEFAULT, qty: '0' }, two[1]]);
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#list-fig-0 .why').first()).toHaveText(at0.rows[0].nadac.reason);
  await expect(page.locator('.list-sum-label')).toHaveText('Your own arithmetic: the average invoice prices above, added up for these amounts. 1 of 2 medicines.');
  await box.fill('30');
  await expect(box).not.toHaveAttribute('aria-invalid', 'true');
  await seen.check();
});

test('the card’s "Add to my list": to the list at the card’s amount; Back to the card, Forward to the list; "My list (n)" never moves the card', async ({ page }) => {
  skipIfGone(DEFAULT, ELIQUIS);
  const seen = await open(page, `${PAGE}${hashFor(ELIQUIS, '60')}`);
  await expect(page.locator('#card-title')).toHaveText(ELIQUIS);
  await expect(page.locator('#my-list')).toBeHidden();
  const add = page.locator('#list-add-card');
  await expect(add).toHaveText(say('list.add'));
  expect((await add.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
  // After "Other strengths, forms and brands", which decision 86 keeps right after the quantity.
  expect(await page.evaluate(() => document.querySelector('.list-add-card').previousElementSibling.id)).toBe('others');
  const top = async () => page.locator('#card').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const cardTop = await top();
  await add.click();
  await expect(page.locator('#card-title')).toHaveText('My list');
  expect(await hashOf(page)).toBe(listHash([{ name: ELIQUIS, qty: '60' }]));
  await expect(page.locator('#card-status')).toHaveText(say('list.added', { name: ELIQUIS, count: listCount(1) }));
  await expect(page.locator('#card-title')).toBeFocused();
  await page.goBack();
  await expect(page.locator('#card-title')).toHaveText(ELIQUIS);
  await expect(page).toHaveTitle(`${ELIQUIS}: OpenBill`);
  const link = page.locator('#my-list');
  await expect(link).toHaveText('My list (1)');
  await expect(link).toHaveAttribute('href', listHash([{ name: ELIQUIS, qty: '60' }]));
  // Beside the search box, in the flow: the card starts where it did, and nothing runs off a phone.
  expect(await top()).toBe(cardTop);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const row = await page.locator('.search-row').boundingBox();
  expect(row.x + row.width).toBeLessThanOrEqual(page.viewportSize().width);
  await page.goForward();
  await expect(page.locator('#card-title')).toHaveText('My list');
  // Another card adds to the same list, and its link leads back to the card at the row's amount.
  await page.goto(`${PAGE}${hashFor(DEFAULT, '30')}`);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await settledClick(page, page.locator('#list-add-card'));
  await expect(page.locator('.list-rows > li')).toHaveCount(2);
  expect(await hashOf(page)).toBe(listHash([{ name: ELIQUIS, qty: '60' }, { name: DEFAULT, qty: '30' }]));
  await settledClick(page, page.locator('#list-row-0 h3 a'));
  await expect(page.locator('#card-title')).toHaveText(ELIQUIS);
  await expect(page.locator('#qty')).toHaveValue('60');
  await settledClick(page, page.locator('#my-list'));
  await expect(page.locator('#card-title')).toHaveText('My list');
  await expect(page.locator('#my-list')).toHaveAttribute('aria-current', 'page');
  // Added again from its card at another amount: one row, at the new amount.
  await page.goto(`${PAGE}${hashFor(DEFAULT, '90')}`);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await page.locator('#list-add-card').click();
  await expect(page.locator('.list-rows > li')).toHaveCount(2);
  await expect(page.locator('#list-qty-1')).toHaveValue('90');
  await expect(page.locator('#card-status')).toHaveText(say('list.updated', { name: DEFAULT, qty_phrase: view([{ name: DEFAULT, qty: '90' }]).rows[0].qty_phrase }));
  await seen.check();
});

test('#add= from a drug page puts the drug on a list at that amount; a name not in the file is said, with a search for it', async ({ page }) => {
  skipIfGone(DEFAULT);
  const qty = String(defaultQuantity(byName.get(DEFAULT)).qty);
  const seen = await open(page, `${PAGE}${addHash(DEFAULT, qty)}`);
  await expect(page.locator('#card-title')).toHaveText('My list');
  expect(await hashOf(page)).toBe(listHash([{ name: DEFAULT, qty }]));
  // Opened on #add=, the page says what it added with "Search is ready.", in one message.
  await expect(page.locator('#card-status')).toHaveText(`${say('list.added', { name: DEFAULT, count: listCount(1) })} Search is ready.`);
  await page.goto(`${PAGE}${addHash(GONE, '30')}`);
  await expect(page.locator('#card-status')).toHaveText(say('list.added', { name: GONE, count: listCount(2) }));
  await expect(page.locator('.list-rows > li')).toHaveCount(2);
  await expect(page.locator('#list-row-1 .list-gone')).toHaveText(`We don't know yet: ${GONE} is not in the NADAC file of ${AS_OF}.`);
  await page.locator('#list-row-1 .list-search').click();
  await expect(page.locator('#list-q')).toHaveValue(GONE);
  await expect(page.locator('#list-q')).toBeFocused();
  await expect(page.locator('#list-add-status')).not.toHaveText('');
  await seen.check();
});

test('a crafted list link is bounded and shown as text: 20 rows at most, said; markup in a name stays words', async ({ page }) => {
  const evil = '<img src=x onerror="window.__pwned=1">';
  const entries = [{ name: evil, qty: '30' }, { name: '"><script>window.__pwned=2</script>', qty: '<b>9</b>' }, ...products.slice(0, LIST_MAX_ROWS + 5).map((p) => ({ name: p.name, qty: '30' }))];
  const seen = await open(page, `${PAGE}${listHash(entries)}~%E0%A4%A*1`);
  await expect(page.locator('.list-rows > li')).toHaveCount(LIST_MAX_ROWS);
  await expect(page.locator('.list-note').first()).toHaveText(say('list.over', { n: '7', max: String(LIST_MAX_ROWS) }, 0));
  await expect(page.locator('#list-row-0 h3')).toHaveText(evil);
  expect(await page.evaluate(() => [window.__pwned, document.querySelectorAll('#card img, #card script').length])).toEqual([undefined, 0]);
  // The address now names what the screen shows, and nothing it left out.
  expect(await hashOf(page)).toBe(listHash(entries.slice(0, LIST_MAX_ROWS).map((e) => ({ name: e.name, qty: e.qty }))));
  await expect(page.locator('#my-list')).toHaveText(`My list (${LIST_MAX_ROWS})`);
  // A full list says so, and stays as it is.
  await page.locator('#list-q').fill(products.at(-1).name);
  await page.locator('#list-results button.list-result').first().click();
  await expect(page.locator('#card-status')).toHaveText(say('list.full', { max: String(LIST_MAX_ROWS) }));
  await expect(page.locator('.list-rows > li')).toHaveCount(LIST_MAX_ROWS);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // A link far longer than any list is read only so far, and says so.
  const long = Array.from({ length: 4000 }, (_, i) => `N${i}*1`).join('~');
  await page.goto(`${PAGE}#list=${long}`);
  await expect(page.locator('.list-note').first()).toHaveText(say('list.cut'));
  await seen.check();
});

test('Copy link and Copy text copy the list’s address and the list in words, through the one copy helper', async ({ page }) => {
  skipIfGone(DEFAULT, ELIQUIS);
  const seen = await open(page, `${PAGE}${listHash(THREE)}`, { clipboard: true });
  await page.locator('#list-copy-link').click();
  await expect(page.locator('#list-copy-status')).toHaveText(say('list.copied', undefined, 0));
  expect(await page.evaluate(() => window.__copied)).toBe(listLink(THREE));
  await page.locator('#list-copy-text').click();
  await expect(page.locator('#list-copy-status')).toHaveText(say('list.copied', undefined, 1));
  const text = await page.evaluate(() => window.__copied);
  expect(text).toBe(listText(view(THREE)));
  expect(text.split(NOT_YOUR_PRICE).length - 1).toBe(1);
  expect(banned(text)).toEqual([]);
  await seen.check();
});

// BLL-5 (decision 89): the list's own search box keeps an Enter pressed before the index is ready, as
// the main search box does, and adds what Enter would have added once it is.
test('Enter in the list’s search box before the search is ready adds the drug once it is', async ({ page }) => {
  const NAME = 'ZOLOFT 50 MG TABLET';
  skipIfGone(NAME);
  const seen = await open(page, `${PAGE}#list=`, { ready: false });
  expect(await page.evaluate(() => window.__indexHeld())).toBe(true);
  await expect(page.locator('html')).not.toHaveAttribute('data-ready', 'true');
  const box = page.locator('#list-q');
  await box.fill('zoloft 50');
  await box.press('Enter');
  await expect(page.locator('#list-add-status')).toHaveText('Search starts when the data has loaded; keep typing.');
  await expect(page.locator('.list-rows > li')).toHaveCount(0);
  await page.evaluate(() => window.__releaseIndex());
  await expect(page.locator('.list-rows > li')).toHaveCount(1);
  await expect(page.locator('#list-row-0 h3')).toHaveText(NAME);
  // What was added is said first, then that search is ready (as a drug page's #add= is).
  await expect(page.locator('#card-status')).toHaveText(`${say('list.added', { name: NAME, count: listCount(1) })} Search is ready.`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  expect(await hashOf(page)).toBe(listHash([{ name: NAME, qty: null }]));
  await seen.check();
});

test('the same with more typing after Enter: the Enter is taken back, and the search just runs', async ({ page }) => {
  skipIfGone('ZOLOFT 50 MG TABLET');
  const seen = await open(page, `${PAGE}#list=`, { ready: false });
  expect(await page.evaluate(() => window.__indexHeld())).toBe(true);
  const box = page.locator('#list-q');
  await box.fill('zoloft');
  await box.press('Enter');
  await box.pressSequentially(' 50');
  await page.evaluate(() => window.__releaseIndex());
  await expect(page.locator('#list-add-status')).toHaveText(/^1 drug matches “zoloft 50”/);
  await expect(page.locator('.list-rows > li')).toHaveCount(0);
  await seen.check();
});

// H1 (decision 89): a medicine whose amount is a stand-in (no package size to read) keeps its
// figures, says so on the screen and on paper, and is left out of the sum.
test('a stand-in amount: said on the row and on the sheet, and left out of the sum', async ({ page }) => {
  const atStart = (x) => summarize(x, defaultQuantity(x).qty);
  const p = products.find((x) => /^[A-Z]/.test(x.name) && atStart(x).quantity.placeholder && atStart(x).pack && !atStart(x).pack.missing);
  test.skip(!p, 'no product with a stand-in amount in this data');
  skipIfGone(DEFAULT);
  const entries = [{ name: DEFAULT, qty: '30' }, { name: p.name, qty: null }];
  const v = view(entries);
  const row = v.rows.find((r) => r.name === p.name);
  expect(row.placeholder).toBe(true);
  expect(row.standin.text).toBe(say('list.qty.standin'));
  const seen = await open(page, `${PAGE}${listHash(entries)}`);
  await expect(page.locator('.list-total-amount')).toHaveText(v.sum.text);
  expect(v.sum.text).toBe(view([entries[0]]).sum.text);
  await expect(page.locator('#list-row-1')).toContainText(say('list.qty.placeholder'));
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.list-table tbody tr').nth(1)).toContainText(say('list.qty.standin'));
  await page.emulateMedia({ media: null });
  await seen.check();
});

// Stage 3's open issue (decision 90): typing "1" for a stand-in product still read as the stand-in.
// An amount on the list is the reader's own: typed, or kept in the link. The card's "Add to my list"
// puts a stand-in start on with no amount, so it stays a stand-in there.
test('a 1 typed for a stand-in product is the reader’s amount: no stand-in line, in the sum, kept in the link and carried to the card', async ({ page }) => {
  const atStart = (x) => summarize(x, defaultQuantity(x).qty);
  const p = products.find((x) => /^[A-Z]/.test(x.name) && atStart(x).quantity.placeholder && atStart(x).pack && !atStart(x).pack.missing && defaultQuantity(x).qty === 1);
  test.skip(!p, 'no product with a stand-in amount of 1 in this data');
  skipIfGone(DEFAULT);
  // From the card: the stand-in goes on with no amount of its own.
  const seen = await open(page, `${PAGE}${hashFor(p.name)}`);
  await expect(page.locator('#card-title')).toHaveText(p.name);
  await settledClick(page, page.locator('#list-add-card'));
  await expect(page.locator('#card-title')).toHaveText('My list');
  expect(await hashOf(page)).toBe(listHash([{ name: p.name, qty: null }]));
  await expect(page.locator('#list-row-0')).toContainText(say('list.qty.placeholder'));
  await expect(page.locator('#list-qty-0')).toHaveValue('1');
  await expect(page.locator('#list-link-0')).not.toHaveAttribute('data-set', /.*/);
  // With a second medicine, the stand-in is left out of the sum.
  await page.goto(`${PAGE}${listHash([{ name: DEFAULT, qty: '30' }, { name: p.name, qty: null }])}`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  const standin = view([{ name: DEFAULT, qty: '30' }, { name: p.name, qty: null }]);
  const own = view([{ name: DEFAULT, qty: '30' }, { name: p.name, qty: '1' }]);
  expect(standin.sum.n).toBe(1);
  expect(own.sum.n).toBe(2);
  expect(own.rows[1].standin).toBe(null);
  await expect(page.locator('.list-total-amount')).toHaveText(standin.sum.text);
  // The reader types 1: theirs now.
  const box = page.locator('#list-qty-1');
  await box.fill('1');
  await expect(page.locator('#list-row-1')).not.toContainText(say('list.qty.placeholder'));
  await expect(page.locator('.list-total-amount')).toHaveText(own.sum.text);
  await expect(page.locator('.list-sum-label')).toHaveText(own.sum.label);
  await expect.poll(() => hashOf(page)).toBe(listHash([{ name: DEFAULT, qty: '30' }, { name: p.name, qty: '1' }]));
  await expect(page.locator('#list-link-1')).toHaveAttribute('data-set', '');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.list-table tbody tr').nth(1)).not.toContainText(say('list.qty.standin'));
  await page.emulateMedia({ media: null });
  // A reload keeps it the reader's.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(page.locator('.list-total-amount')).toHaveText(own.sum.text);
  await expect(page.locator('#list-row-1')).not.toContainText(say('list.qty.placeholder'));
  // Its card opens at the reader's amount, not "not a package".
  await settledClick(page, page.locator('#list-link-1'));
  await expect(page.locator('#card-title')).toHaveText(p.name);
  const set = summarizeProduct(p.rows, '1', { ...opts, set: true });
  expect(set.quantity.placeholder).toBe(false);
  await expect(page.locator('#qty-kicker')).toHaveText(set.quantity.kicker);
  // Emptied, the row goes back to its card's start: a stand-in again.
  await page.goBack();
  await expect(page.locator('#card-title')).toHaveText('My list');
  await page.locator('#list-qty-1').fill('');
  await expect(page.locator('#list-row-1')).toContainText(say('list.qty.placeholder'));
  await expect(page.locator('.list-total-amount')).toHaveText(standin.sum.text);
  await seen.check();
});

test('print: the sheet with two blank columns in place of the rows; 8 rows fit one letter page, 14 fit two', async ({ page, browserName }) => {
  const sheet = (n) => [{ name: DEFAULT, qty: '30' }, { name: ELIQUIS, qty: '60' }, { name: GONE, qty: '30' }, ...LONGEST.map((name) => ({ name, qty: '30' }))].slice(0, n);
  const seen = await open(page, `${PAGE}${listHash(sheet(8))}`);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.list-sheet')).toBeVisible();
  for (const sel of ['.list-rows', '.list-add', '.list-actions', '.search', '.howto']) await expect(page.locator(sel)).toBeHidden();
  await expect(page.locator('.list-table thead th')).toHaveText(['Medicine', 'Amount', 'Average invoice price (NADAC)', 'Medicare figure', 'Cash price they quote', "My plan's copay"]);
  const blanks = page.locator('.list-table td.list-blank');
  await expect(blanks).toHaveCount(16);
  for (const h of await blanks.evaluateAll((els) => els.map((e) => [e.textContent, e.getBoundingClientRect().height]))) {
    expect(h[0]).toBe('');
    expect(h[1], 'room to write').toBeGreaterThanOrEqual(38);
  }
  await expect(page.locator('.list-sheet-note')).toHaveText(say('list.sheet.note'));
  await expect(page.locator('.list-build')).toHaveText(`OpenBill build ${BUILD}. NADAC file of ${AS_OF}.`);
  expect((await page.locator('#card').innerText()).split(NOT_YOUR_PRICE).length - 1).toBe(1);
  for (const [sel, ink] of await printInk(page, ['#card-title', '.list-table th', '.list-table td', '.list-total-amount', '.list-sheet-note'])) expect(ink, `${sel} on paper`).toBeLessThanOrEqual(80);
  await page.emulateMedia({ media: null });
  test.skip(browserName !== 'chromium', 'page counts come from Chromium’s PDF printing');
  const pages = async () => ((await page.pdf({ format: 'Letter', preferCSSPageSize: true })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  expect(await pages(), '8 rows on one page').toBe(1);
  await page.goto(`${PAGE}${listHash(sheet(14))}`);
  await expect(page.locator('.list-rows > li')).toHaveCount(14);
  expect(await pages(), '14 rows on two pages').toBe(2);
  await seen.check();
});

// A drug page: the plain link and the page on paper. The site is built for the showcase alone, once,
// into a temporary folder (as tests/browser/press.spec.js builds it), with no preview images.
test.describe('a drug page', () => {
  test.describe.configure({ mode: 'serial' });
  let tmp;
  let drugUrl;
  let rootUrl;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    tmp = mkdtempSync(path.join(os.tmpdir(), 'openbill-list-'));
    const site = await buildSite({ out: path.join(tmp, 'site'), only: [DEFAULT], og: false, log: () => {} });
    const p = site.model.facts.get(DEFAULT);
    drugUrl = pathToFileURL(path.join(site.out, p.path, 'index.html')).href;
    rootUrl = pathToFileURL(path.join(site.out, 'index.html')).href;
  });

  test.afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  test('"Add to my list" is a plain 44px link to the app with the drug and its amount; the app opens the list with it', async ({ page }) => {
    skipIfGone(DEFAULT);
    const qty = String(defaultQuantity(byName.get(DEFAULT)).qty);
    await page.goto(drugUrl);
    const link = page.locator('.card-add a');
    await expect(link).toHaveText(say('list.add'));
    await expect(link).toHaveAttribute('href', `../../${addHash(DEFAULT, qty)}`);
    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
    // Still no script: the JSON-LD block is data.
    expect(await page.evaluate(() => [...document.scripts].filter((s) => s.type !== 'application/ld+json').length)).toBe(0);
    await expect(page.locator('.print-sheet')).toBeHidden();
    // From a file: folder the link would open the folder, so the app is opened as the site serves it.
    const seen = await open(page, `${rootUrl}#${(await link.getAttribute('href')).split('#')[1]}`);
    await expect(page.locator('#card-title')).toHaveText('My list');
    expect(await hashOf(page)).toBe(listHash([{ name: DEFAULT, qty }]));
    await seen.check();
  });

  test('on paper: the one-medicine sheet with its two blank columns, in place of the page’s prose', async ({ page, browserName }) => {
    skipIfGone(DEFAULT);
    await page.goto(drugUrl);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.print-sheet')).toBeVisible();
    await expect(page.locator('.print-sheet th[scope="col"]')).toHaveText(['Medicine', 'Amount', 'Average invoice price (NADAC)', 'Medicare figure', 'Cash price they quote', "My plan's copay"]);
    const blanks = page.locator('.print-sheet td.list-blank');
    await expect(blanks).toHaveCount(2);
    for (const h of await blanks.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h, 'room to write').toBeGreaterThanOrEqual(48);
    await expect(page.locator('.print-sheet')).toContainText(NOT_YOUR_PRICE);
    for (const sel of ['#h-what', '.card', '.crumbs', '.footer-links']) await expect(page.locator(sel).first()).toBeHidden();
    await expect(page.locator('.page-title')).toBeVisible();
    await expect(page.locator('.disclaimer')).toBeVisible();
    for (const [sel, ink] of await printInk(page, ['.page-title', '.print-sheet th', '.print-sheet td', '.disclaimer'])) expect(ink, `${sel} on paper`).toBeLessThanOrEqual(80);
    await page.emulateMedia({ media: null });
    test.skip(browserName !== 'chromium', 'page counts come from Chromium’s PDF printing');
    const pdf = await page.pdf({ format: 'Letter', preferCSSPageSize: true });
    expect((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 'one page').toBe(1);
  });
});
