// Browser checks for openbill.html and methodology.html, loaded from file:// URLs.
// Every expected figure is computed here from data/drugs.json with the core modules, never
// hard-coded, so a data refresh does not need these tests rewritten.

import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { linkRows, packDrugs, unpackDrugs } from '../../src/core/pack.js';
import { groupProducts, buildIndex, search, enterChoice, searchScreen, searchTables, searchText } from '../../src/core/search.js';
import { summarizeProduct, partDTotal, partDNameContext, freshness, inputDates, rangesByUnit, formatSpreadMultiple, isExtremeSpread, paidLadder, parsePaid, startingPrice, startingGeneric, defaultQuantity, RULES, EXTREME_LOW, EXTREME_HIGH } from '../../src/core/rules.js';
import { siblings, cardGeneric, SIBLING_LIMIT } from '../../src/core/related.js';
import { askAtCounter, nadacFileDate } from '../../src/core/counter.js';
import { citeNumber, asofView } from '../../src/core/cite.js';
import { HONESTY, EXTREME_HEADLINE, NOT_YOUR_PRICE, PAID_PRIVACY, say, strongParts, unitWords } from '../../src/core/words.js';
import { formatMoney, formatMultiple, formatUnitPrice, formatCount } from '../../src/core/money.js';
import { formatNdc } from '../../src/core/ndc.js';
import { SOURCE_INFO } from '../../src/core/sources.js';
import { STATE_INFO } from '../../src/core/provenance.js';
import { REPO_URL, SITE_URL } from '../../src/core/config.js';
import { slugify, siteSlugs } from '../../src/core/slug.js';
import { parseHash, clipText } from '../../src/core/hash.js';
import { listHash } from '../../src/core/list.js';
import { helpView, insulinView, INSULIN_LINE } from '../../src/core/help.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = pathToFileURL(path.join(ROOT, 'openbill.html')).href;
const METHODOLOGY = pathToFileURL(path.join(ROOT, 'methodology.html')).href;
// The page's clock for these checks: the day of the stage 2 refresh (the NADAC file of
// 2026-11-04 was retrieved on 2026-11-08), so the NADAC figures are fresh on it.
const TODAY = '2026-11-08';
// The default card: the showcase (docs/ARCHITECTURE.md, "Showcase"; owner decision 2026-10-18).
const DEFAULT = 'ARIPIPRAZOLE 10 MG TABLET';
/** The page's own title, which the default (example) card keeps (SITE-03, decision 97). */
const APP_TITLE = say('app.title');
const DEFAULT_QTY = 30;
// The first showcase, now a Try link; still covered by the search, NDC and Try-link checks.
const METFORMIN = 'METFORMIN HCL 500 MG TABLET';

const doc = JSON.parse(readFileSync(path.join(ROOT, 'data/drugs.json'), 'utf8'));
const linked = linkRows(doc);
const partDContext = partDNameContext(linked);
const products = groupProducts(linked);
const byName = new Map(products.map((p) => [p.name, p]));
// As the page builds it: with FDA's names and the negotiated-price table (FX-09).
const index = buildIndex(products, searchTables(doc));
const NOT_YOURS = HONESTY.find((h) => h.id === 'not-your-price').parts.find((p) => p.strong).text;
// summarizeProduct()'s options as the card passes them (cardOpts() in app.js): the fee table for F4,
// the sources for the years its sentences name, and the page's date for the negotiated prices.
// totals: the name's Part D total (N7, decision 92), as the page passes it (app.js coreOpts).
const coreOpts = (o = {}) => ({ partDContext, fees: doc.medicaid_dispensing_fees, sources: doc.sources, totals: doc.part_d_totals, date: TODAY, ...o });
/** A date this many days after an ISO date. */
const dayAfter = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
/** A product can leave NADAC in any week: a test about one named product says so and skips. */
const skipIfGone = (...names) => test.skip(!names.every((n) => byName.has(n)), `${names.join(', ')}: not in this data (decision 55)`);
// For a test that needs some other drug: a query with several results, the first of them not the
// default card, this week. Several, because Enter only moves to a list that has more than one.
const OTHER_QUERY = ['eliquis 5', 'lisinopril 20', 'omeprazole 20', 'gabapentin 300'].find((q) => {
  const hits = search(index, q);
  return hits.length > 1 && hits[0].product.name !== DEFAULT;
});

function moneyRange(min, max) {
  const a = formatMoney(min.value);
  const b = formatMoney(max.value);
  return a === b ? a : `${a} – ${b}`;
}

/** Per-unit prices as the card writes them, with the unit in words (FX-12): "$0.11861 per tablet". */
function unitText(range) {
  const a = formatUnitPrice(range.min.value);
  const b = formatUnitPrice(range.max.value);
  const per = range.units.length === 1 ? ` per ${unitWords(range.units[0]).word}` : '';
  return a === b ? `${a}${per}` : `${a} to ${b}${per}`;
}

/** The strings the card should show for a product at a quantity, from the core. */
function expected(name, qty, opts = {}) {
  const s = summarizeProduct(byName.get(name).rows, qty, coreOpts(opts));
  const out = { s, pharmacy: s.pack.missing ? null : moneyRange(s.pack.min, s.pack.max) };
  if (!s.reference.missing) {
    out.medicare = s.reference.pack.missing ? null : moneyRange(s.reference.pack.min, s.reference.pack.max);
    // One name per Medicare figure (FX-06): "Medicare Part D gross cost, 2024", "Medicare negotiated price, 2026".
    out.medicareLabel = s.reference.pack.missing ? s.reference.label_unit || s.reference.label : s.reference.label;
  }
  // "How the two compare": the multiple only on the plain and extreme forms, else "Not compared".
  const c = s.compare;
  if (c.shown) {
    const a = formatSpreadMultiple(c.multiple.min.value);
    const b = formatSpreadMultiple(c.multiple.max.value);
    out.spread = a === b ? a : `${a} to ${b}`;
    expect(out.spread, `${name} at ${qty}`).toBe(c.hero);
  } else {
    out.spread = say('value.not_compared');
    expect(c.hero).toBe(out.spread);
  }
  out.sentence = c.headline || (c.lines[0] ? c.lines[0].text : null);
  const m = s.medicaid_fee;
  if (!m.missing && !m.held) {
    out.f4 = moneyRange(m.min, m.max);
    out.f4Formula = m.formula;
    // F4 is the NADAC total the card prints (in cents) plus the median fee once, worked out by hand
    // from what the card shows: it gives the card's estimate to the cent.
    for (const [pack, f4] of [[s.pack.min, m.min], [s.pack.max, m.max]]) {
      expect(Math.round(pack.value * 100) + Math.round(m.fee.value * 100), `${name} at ${qty}`).toBe(Math.round(f4.value * 100));
    }
  }
  return out;
}

function hashFor(name, qty, paid) {
  return `#drug=${encodeURIComponent(name)}${qty === undefined ? '' : `&qty=${qty}`}${paid === undefined ? '' : `&paid=${encodeURIComponent(paid)}`}`;
}

/** What the live region says for the reader's number (paidLadder()): the one sentence, or the held line. */
function paidShown(L) {
  return L.held ? L.held_line.text : L.sentence.text;
}

/** The page's own #… parameters. */
async function hashParams(page) {
  return new URLSearchParams(new URL(page.url()).hash.replace(/^#/, ''));
}

const summary = (p) => summarizeProduct(p.rows, undefined, coreOpts());
const STATE_INFO_LABEL = (state) => (STATE_INFO[state] ? STATE_INFO[state].label : state);
const noReference = products.find((p) => /^[A-Z]/.test(p.name) && summary(p).reference.missing && !summary(p).coinsurance).name;
const coinsuranceOnly = products.find((p) => summary(p).reference.missing && summary(p).coinsurance).name;
const partB =
  ['GRANISETRON HCL 1 MG TABLET'].find((n) => byName.has(n) && summary(byName.get(n)).reference.kind === 'part_b') ||
  products.find((p) => summary(p).reference.kind === 'part_b').name;
// The contract's own example of an extreme estimated comparison, when it still has one.
const extreme =
  ['METFORMIN HCL 750 MG TABLET'].find((n) => byName.has(n) && summarizeProduct(byName.get(n).rows, 60, coreOpts()).compare.form === 'extreme') ||
  products.find((p) => summarizeProduct(p.rows, 60, coreOpts()).compare.form === 'extreme').name;
const mixedUnits = ['POLYETHYLENE GLYCOL 3350 POWD'].find((n) => byName.has(n) && summary(byName.get(n)).nadac.units.length > 1) || products.find((p) => summary(p).nadac.units.length > 1).name;
const carried = products.find((p) => summary(p).counts.carried_forward > 0 && !summary(p).reference.missing).name;
// A multiple just inside a threshold, which the plain formatMultiple would show as the threshold.
const nearThreshold = (() => {
  for (const p of products) {
    const s = summarizeProduct(p.rows, 30, coreOpts());
    if (!s.compare.shown || s.compare.form === 'extreme') continue;
    for (const r of s.compare.multiple.records) {
      const shown = formatMultiple(r.value);
      const v = Number(shown.replace(/[×,]/g, ''));
      if (!isExtremeSpread(r) && (v <= EXTREME_LOW || v >= EXTREME_HIGH)) return { name: p.name, record: r };
    }
  }
  return null;
})();
// FX-05 (decision 66): a Part D average that does not fit the products under its name. Review
// BOUT-5's outlier caveat became this form: "Not compared", with the reason, and no multiple.
const nameWideProduct = products.find((p) => summary(p).compare.form === 'name_wide');
// FX-04 (decision 65): NADAC that moved threefold this year; TRESIBA FLEXTOUCH 100 when it still does.
const timeGapProduct =
  ['TRESIBA FLEXTOUCH 100 UNIT/ML'].find((n) => byName.has(n) && summary(byName.get(n)).compare.form === 'time_gap') ||
  (products.find((p) => summary(p).compare.form === 'time_gap') || {}).name;
const withGeneric = products.find((p) => p.rows.some((r) => r.generic_nadac)).name;
// A product whose NDCs have different NADAC prices, so the F4 estimate is a range.
const f4Range = products.find((p) => {
  const s = summarizeProduct(p.rows, 30, coreOpts());
  return !s.medicaid_fee.missing && !s.medicaid_fee.held && !s.medicaid_fee.same && s.nadac.units.length === 1;
}).name;
// Two product names that share a slug each link their own suffixed page (siteSlugs, decision 46).
const slugGroups = new Map();
for (const p of products) {
  const k = slugify(p.name);
  slugGroups.set(k, [...(slugGroups.get(k) || []), p.name]);
}
const sharedSlug = [...slugGroups.values()].find((names) => names.length > 1);

/** Open a page with listeners for network requests, console errors and CSP violations. */
async function open(page, url, { today = TODAY, ready = 'true' } = {}) {
  const seen = { requests: [], errors: [], csp: [] };
  page.on('request', (r) => {
    if (!/^(file|data):/.test(r.url())) seen.requests.push(r.url());
  });
  page.on('console', (m) => {
    if (m.type() === 'error') seen.errors.push(m.text());
  });
  page.on('pageerror', (e) => seen.errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
  await page.goto(url);
  if (url.startsWith('file:') && !url.startsWith(METHODOLOGY)) {
    await expect(page.locator('html')).toHaveAttribute('data-ready', /.+/, { timeout: 30_000 });
    expect(await page.locator('html').getAttribute('data-ready')).toBe(ready);
  }
  seen.check = async () => {
    seen.csp = await page.evaluate(() => window.__csp);
    expect(seen.requests, 'no network requests other than file: and data:').toEqual([]);
    expect(seen.errors, 'no console errors').toEqual([]);
    expect(seen.csp, 'no CSP violations').toEqual([]);
  };
  return seen;
}

/**
 * Click "Sources and method". The page scrolls smoothly where motion is allowed
 * (scroll-behavior: smooth), which also makes Playwright's own scroll-into-view animate in
 * Firefox, so a click can land where the summary was a frame earlier. Scroll it into view and
 * let the page settle first; the click itself is still a real click.
 */
async function openPanel(page) {
  const summary = page.locator('#panel > summary');
  await scrollSettled(page);
  await summary.scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await summary.click();
}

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
 * A copy of openbill.html whose inline data block is replaced. It is written to a short temporary
 * directory, not the test's output dir: Firefox cannot open a file:// path over 260 characters
 * on Windows, and the checkout path plus test-results/<test name>/ passes that.
 */
function pageWithData(info, name, { mutate, descriptor }) {
  const html = readFileSync(path.join(ROOT, 'openbill.html'), 'utf8');
  const re = /(<script type="application\/json" id="openbill-data">)([\s\S]*?)(<\/script>)/;
  const desc = JSON.parse(re.exec(html)[2]);
  let next = { ...desc };
  if (mutate) {
    const d = unpackDrugs(JSON.parse(zlib.inflateRawSync(Buffer.from(desc.data, 'base64')).toString('utf8')));
    mutate(d);
    const raw = Buffer.from(JSON.stringify(packDrugs(d)), 'utf8');
    next = { ...desc, json_bytes: raw.length, sha256: crypto.createHash('sha256').update(raw).digest('hex'), data: zlib.deflateRawSync(raw).toString('base64') };
  }
  if (descriptor) next = descriptor(next);
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), `openbill-${info.project.name}-`)), name);
  writeFileSync(file, html.replace(re, (_, a, __, c) => `${a}${JSON.stringify(next).replace(/</g, '\\u003c')}${c}`), 'utf8');
  return pathToFileURL(file).href;
}

test('loads offline: no network, no console errors, no CSP violations; reports startup time', async ({ page }, info) => {
  const seen = await open(page, PAGE);
  await page.locator('#q').fill('metformin');
  await expect(page.locator('#results button.result').first()).toBeVisible();
  await openPanel(page);
  await expect(page.locator('#panel-body')).toBeVisible();
  await seen.check();
  const startup = await page.evaluate(() => ({ ms: document.documentElement.dataset.startupMs, timings: JSON.parse(document.documentElement.dataset.timings) }));
  info.annotations.push({ type: 'startup', description: `${startup.ms} ms from script start to first card; ${JSON.stringify(startup.timings)}` });
  console.log(`[${info.project.name}] startup ${startup.ms} ms ${JSON.stringify(startup.timings)}`);
  expect(Number(startup.ms)).toBeGreaterThan(0);
  // The card is drawn before the search index is built (review PERF-1).
  expect(startup.timings.first_card_since_navigation_ms).toBeLessThanOrEqual(startup.timings.since_navigation_ms);
});

test('the default card is ARIPIPRAZOLE 10 MG TABLET at 30 with the real values', async ({ page }) => {
  const seen = await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const card = page.locator('#card');
  await expect(card.locator('#card-title')).toHaveText(DEFAULT);
  await expect(card.locator('#qty')).toHaveValue(String(DEFAULT_QTY));
  await expect(card.locator(`.qty-chip[data-qty="${DEFAULT_QTY}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('.fig-pharmacy .fig-label')).toHaveText(say('label.nadac'));
  await expect(card.locator('[data-figure="pharmacy"]')).toHaveText(e.pharmacy);
  await expect(card.locator('.fig-pharmacy .arith')).toContainText(`${DEFAULT_QTY} × `);
  await expect(card.locator('.f4 .f4-label')).toHaveText(say('label.f4'));
  await expect(card.locator('[data-figure="f4"]')).toHaveText(e.f4);
  await expect(card.locator('.fig-medicare .fig-label')).toHaveText(e.medicareLabel);
  await expect(card.locator('[data-figure="medicare"]')).toHaveText(e.medicare);
  await expect(card.locator('#fig-sp')).toHaveText(say('label.compare'));
  await expect(card.locator('[data-figure="spread"]')).toHaveText(e.spread);
  await expect(card.locator('.spread-sentence')).toHaveText(e.sentence);
  const range = HONESTY.find((h) => h.id === 'range').text;
  await expect(card.locator('.honesty')).toContainText(range);
  // "Medicare's price is not your price." sits with the Medicare figure itself.
  await expect(card.locator('.fig-medicare .not-yours')).toHaveText(NOT_YOURS);
  // The build block names the same default, and the page opened it without a #drug= in the URL.
  const build = JSON.parse(await page.locator('#openbill-build').textContent());
  expect(build.default).toEqual({ drug: DEFAULT, qty: DEFAULT_QTY });
  expect(new URL(page.url()).hash).toBe('');
  await seen.check();
});

// Contract: at 360×780 (and on the desktop viewport) the default card's two figures, how the two
// compare and their state chips are on the first screen, with each figure's one-line note in place
// (the wording spec's hero notes; its fold fallback is not needed), and each figure's provenance
// line follows it. Stage 2 (decision 70): the comparison sits right after the two figures it
// compares, and the NADAC + median Medicaid fee estimate (F4) comes straight after it. F4 cannot
// share the 360×780 first screen with the comparison: its formula and two source lines alone are
// taller than the room left, so F4 is held to coming next, with its own source lines after it.
test('the hero: both figures, how they compare and their chips are visible without scrolling, notes in place', async ({ page }, info) => {
  await open(page, PAGE);
  const vp = page.viewportSize();
  const box = await page.evaluate(() => {
    const bottom = (sel) => {
      const el = document.querySelector(sel);
      return el ? el.getBoundingClientRect().bottom : null;
    };
    const order = ['.fig-pharmacy', '.fig-medicare', '.spread', '.f4'].map((s) => {
      const sec = document.querySelector(s);
      const kids = [...sec.children].map((c) => c.className);
      return { sel: s, value: kids.findIndex((c) => /fig-value|f4-row/.test(c)), prov: kids.findIndex((c) => /\bprov\b/.test(c)) };
    });
    const spread = document.querySelector('#figures > .spread');
    return {
      h: window.innerHeight,
      scrollY: window.scrollY,
      figures: [
        '[data-figure="pharmacy"]',
        '.fig-pharmacy .fig-value .chip',
        '.fig-pharmacy .fig-note',
        '[data-figure="medicare"]',
        '.fig-medicare .fig-value .chip',
        '.fig-medicare .fig-note',
        '.fig-medicare .not-yours',
        '#fig-sp',
        '[data-figure="spread"]',
        '.spread .fig-value .chip',
      ].map((s) => [s, bottom(s)]),
      order,
      sections: [...document.querySelectorAll('#figures > section')].map((x) => x.className.split(' ')[0]),
      f4Next: Boolean(spread && spread.nextElementSibling && spread.nextElementSibling.matches('section.f4')),
    };
  });
  expect(box.scrollY).toBe(0);
  // After the F4 estimate, the name's Part D total when the showcase has one (N7, decision 92):
  // Aripiprazole is a name CMS files on one row of its own, so it does in the data of 2026-12-02.
  const total = partDTotal(byName.get(DEFAULT).rows, doc.part_d_totals);
  // Between them, the since-January line when the showcase's NADAC moved this year (N5, decision 95);
  // it does in the data of 2026-12-02 ($3.53 to $3.71 for 30).
  const since = summarizeProduct(byName.get(DEFAULT).rows, DEFAULT_QTY, coreOpts()).since_january;
  expect(box.sections).toEqual(['fig', 'fig', 'spread', 'f4', ...(since ? ['fig'] : []), ...(total ? ['fig'] : [])]);
  if (since) await expect(page.locator('#figures > section.f4 + section')).toHaveClass(/\bfig-since\b/);
  if (total) await expect(page.locator('#figures > section:last-of-type')).toHaveClass(/\bfig-total\b/);
  expect(box.f4Next, 'F4 comes straight after the comparison').toBe(true);
  for (const [sel, b] of box.figures) {
    expect(b, `${sel} exists`).not.toBeNull();
    expect(b, `${sel} bottom ${b} within the ${vp.width}×${vp.height} first screen (${info.project.name})`).toBeLessThanOrEqual(box.h);
  }
  for (const o of box.order) {
    expect(o.value, o.sel).toBeGreaterThanOrEqual(0);
    expect(o.prov, `${o.sel}: each figure has its own provenance line after it`).toBeGreaterThan(o.value);
  }
  for (const sel of ['[data-figure="pharmacy"]', '[data-figure="medicare"]', '[data-figure="spread"]', '.fig-pharmacy .fig-value .chip', '.fig-medicare .fig-value .chip', '.spread .fig-value .chip', '.fig-pharmacy .fig-note', '.fig-medicare .fig-note', '.fig-medicare .not-yours']) await expect(page.locator(sel)).toBeInViewport({ ratio: 1 });
});

// N1 (decision 84): the generic row under a brand's title. Its words and figure come from core
// (genericOption() over the page's own data), never written here.
function genericRow(name, qty, set = false) {
  const p = byName.get(name);
  const q = qty === undefined ? defaultQuantity(p).qty : qty;
  const s = summarizeProduct(p.rows, q, coreOpts({ set }));
  return cardGeneric(p, () => siblings(p, products), s, q);
}

/** The row's box, whether the page scrolls sideways, and where the row sits among the card's parts. */
async function rowLayout(page) {
  return page.evaluate(() => {
    const row = document.getElementById('generic');
    const head = document.querySelector('#card .card-head');
    const first = document.querySelector('#figures section');
    return {
      afterTitle: head.nextElementSibling === row,
      beforeFigures: Boolean(row.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING),
      sideways: document.documentElement.scrollWidth > window.innerWidth,
      rowRight: row.getBoundingClientRect().right,
      card: document.getElementById('card').getBoundingClientRect().right,
    };
  });
}

test('the generic row, class A: one link of 44px or more under the title, to the generic’s card at the same quantity', async ({ page }) => {
  const name = 'LIPITOR 20 MG TABLET';
  skipIfGone(name);
  const g = genericRow(name, 60, true);
  test.skip(!g || g.kind !== 'linked', `${name} links no generic in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name, 60)}`);
  const row = page.locator('#generic');
  await expect(row).toHaveAttribute('data-generic', 'linked');
  const link = row.locator('a.generic-link');
  await expect(link).toHaveCount(1);
  // As a screen reader hears it: the lead, CMS's figure under F1's label, its state.
  await expect(link).toHaveText(`${g.lead} ${g.figure} filed`);
  await expect(link).toHaveAttribute('href', hashFor(g.sibling.name, 60));
  expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
  const lay = await rowLayout(page);
  expect(lay.afterTitle, 'directly under the title').toBe(true);
  expect(lay.beforeFigures, 'before the first figure').toBe(true);
  expect(lay.sideways, 'no sideways scroll').toBe(false);
  expect(lay.rowRight).toBeLessThanOrEqual(lay.card + 0.5);
  // The do-not-switch line in the row, right after the link and outside it, so a reader who follows
  // the link has passed it (decision 89, H7); the figure's source line first in the notes.
  const ask = row.locator('.generic-ask');
  await expect(ask).toHaveText(say('generic.ask'));
  await expect(link.locator('.generic-ask')).toHaveCount(0);
  const notes = page.locator('#after .generic-source');
  await expect(notes.locator('.generic-ask')).toHaveCount(0);
  await expect(notes).toContainText(say('generic.source'));
  await expect(notes.locator('.prov').first()).toContainText(g.range.min.source_file);
  if (g.gap) await expect(notes.locator('.generic-gap')).toHaveText(`${g.gap_line} derived`);
  // A new quantity moves the row's figure and its link with it.
  await page.locator('#qty').fill('90');
  const g90 = genericRow(name, '90', true);
  await expect(link).toHaveText(`${g90.lead} ${g90.figure} filed`);
  await expect(link).toHaveAttribute('href', hashFor(g.sibling.name, 90));
  // The link opens the generic's card at the reader's quantity.
  await link.click();
  await expect(page.locator('#card-title')).toHaveText(g.sibling.name);
  await expect(page.locator('#qty')).toHaveValue('90');
  expect((await hashParams(page)).get('qty')).toBe('90');
  await expect(page.locator('#generic')).toBeHidden();
  await seen.check();
});

// H7 (decision 89): the do-not-switch line leaves a class A row only where it would push "Medicare's
// price is not your price." off the first screen; there it waits first in the notes, where decision
// 84 put it. At 360×780 that is TRUVADA 200 MG-300 MG TABLET (tools/fold_sweep.mjs, decisions 89 and
// 94). SPIRIVA HANDIHALER 18 MCG CAP was the other until decision 94 started it at Medicaid's
// average fill, with its generic's figure per unit, so the line fits with it in the row.
test('the generic row, class A: the do-not-switch line leaves the row only where it would push "Medicare’s price is not your price." off the first screen', async ({ page }, info) => {
  const name = 'TRUVADA 200 MG-300 MG TABLET';
  skipIfGone(name);
  const g = genericRow(name);
  test.skip(!g || g.kind !== 'linked', `${name} links no generic in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  await expect(page.locator('#card-title')).toHaveText(name);
  const box = await page.evaluate(() => ({
    h: window.innerHeight,
    notYours: document.querySelector('.fig-medicare .not-yours').getBoundingClientRect().bottom + window.scrollY,
    inRow: document.querySelectorAll('#generic .generic-ask').length,
    inNotes: document.querySelectorAll('#after .generic-source > .generic-ask:first-child').length,
  }));
  expect(box.inRow + box.inNotes, 'on the card once').toBe(1);
  expect(box.notYours, `"Medicare's price is not your price." ends at ${box.notYours}`).toBeLessThanOrEqual(box.h);
  if (info.project.name.includes('mobile')) expect(box.inNotes, 'at 360×780, first in the notes').toBe(1);
  else expect(box.inRow, 'on a desktop screen, in the row').toBe(1);
  await expect(page.locator('.generic-ask')).toHaveText(say('generic.ask'));
  await seen.check();
});

// Stage 3's open issue (decision 90): placeGenericAsk() ran only when the card was drawn, so turning a
// phone or narrowing a window left the line where the old screen wanted it. It runs again in the
// resize event, before the next paint: nothing is drawn in the wrong place first and nothing shifts.
// A change of height alone (a phone's toolbar or keyboard) moves nothing. On a screen too short for
// the not-your-price line either way (a phone on its side), the line stays by the link.
test('the class A do-not-switch line is placed again when the width or orientation changes, with no layout shift', async ({ page, browserName }) => {
  const name = 'TRUVADA 200 MG-300 MG TABLET';
  skipIfGone(name);
  const g = genericRow(name);
  test.skip(!g || g.kind !== 'linked', `${name} links no generic in this data`);
  await page.setViewportSize({ width: 1280, height: 800 });
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  await expect(page.locator('#card-title')).toHaveText(name);
  const where = () =>
    page.evaluate(() => ({
      h: window.innerHeight,
      notYours: document.querySelector('.fig-medicare .not-yours').getBoundingClientRect().bottom + window.scrollY,
      inRow: document.querySelectorAll('#generic > .generic-ask').length,
      inNotes: document.querySelectorAll('#after .generic-source > .generic-ask:first-child').length,
      moves: window.__askMoves,
    }));
  await page.evaluate(() => {
    window.__askMoves = 0;
    window.__shifts = [];
    const moved = (list) => list.some((m) => [...m.addedNodes].some((n) => n.classList && n.classList.contains('generic-ask')));
    new MutationObserver((list) => {
      if (moved(list)) window.__askMoves += 1;
    }).observe(document.getElementById('card'), { childList: true, subtree: true });
    if (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
      new PerformanceObserver((l) => window.__shifts.push(...l.getEntries().map((e) => ({ value: e.value, input: e.hadRecentInput })))).observe({ type: 'layout-shift' });
    }
  });
  let at = await where();
  expect(at.inRow, 'at 1280×800, in the row').toBe(1);
  expect(at.notYours).toBeLessThanOrEqual(at.h);
  // Narrowed to a phone's width: first in the notes, and the line on the first screen.
  await page.setViewportSize({ width: 360, height: 780 });
  await expect.poll(async () => (await where()).inNotes).toBe(1);
  at = await where();
  expect(at.inRow).toBe(0);
  expect(at.notYours, `"Medicare's price is not your price." ends at ${at.notYours}`).toBeLessThanOrEqual(at.h);
  expect(at.moves).toBe(1);
  // The height alone changes (a toolbar slides away, and back): nothing moves.
  await page.setViewportSize({ width: 360, height: 700 });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  at = await where();
  expect(at.moves, 'a change of height alone moves nothing').toBe(1);
  expect(at.inNotes).toBe(1);
  // Turned on its side: 360 high is too short for the line either way, so the line stays by the link.
  await page.setViewportSize({ width: 780, height: 360 });
  await expect.poll(async () => (await where()).inRow).toBe(1);
  // Upright again, and back to a wide window.
  await page.setViewportSize({ width: 360, height: 780 });
  await expect.poll(async () => (await where()).inNotes).toBe(1);
  expect((await where()).notYours).toBeLessThanOrEqual(780);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await where()).inRow).toBe(1);
  expect((await where()).inNotes).toBe(0);
  if (browserName === 'chromium') {
    const shifts = await page.evaluate(() => window.__shifts);
    const unexpected = shifts.filter((x) => !x.input).reduce((a, x) => a + x.value, 0);
    expect(unexpected, `layout shift not caused by the resize: ${JSON.stringify(shifts)}`).toBe(0);
  }
  await seen.check();
});

// BLL-4 (decision 89): "Told a price?" gets its 44px target from padding that reaches down, over the
// first figure's label, never up over the generic row's link.
test('a tap anywhere along the bottom of a class A row’s link opens the generic, not the paid box', async ({ page }) => {
  const name = 'LIPITOR 20 MG TABLET';
  skipIfGone(name);
  const g = genericRow(name);
  test.skip(!g || g.kind !== 'linked', `${name} links no generic in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  const box = await page.evaluate(() => {
    const row = document.getElementById('generic').getBoundingClientRect();
    const told = document.getElementById('told').getBoundingClientRect();
    const a = document.querySelector('#generic a.generic-link').getBoundingClientRect();
    // Along the link's bottom edge, where "Told a price?" sits below it.
    const xs = [told.left + 2, (told.left + told.right) / 2, told.right - 2, a.left + 2, a.right - 2].filter((x) => x > a.left && x < a.right);
    return {
      rowBottom: row.bottom,
      toldTop: told.top,
      hits: xs.map((x) => {
        const el = document.elementFromPoint(x, a.bottom - 1);
        return el && el.closest('a') ? el.closest('a').className : null;
      }),
    };
  });
  expect(box.toldTop, `"Told a price?" reaches up to ${box.toldTop}, the row ends at ${box.rowBottom}`).toBeGreaterThanOrEqual(box.rowBottom - 0.5);
  expect(box.hits.length).toBeGreaterThan(0);
  for (const h of box.hits) expect(h).toBe('generic-link');
  expect((await page.locator('#told').boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
  await seen.check();
});

test('the generic row, classes B and C: CMS’s figure with no link and why; or the file lists none; a generic has no row', async ({ page }) => {
  const b = ['ADVAIR 250-50 DISKUS', 'COSOPT EYE DROPS'].find((n) => byName.has(n) && genericRow(n) && genericRow(n).kind === 'filed');
  const c = ['ELIQUIS 5 MG TABLET', 'ARMOUR THYROID 30 MG TABLET'].find((n) => byName.has(n) && genericRow(n) && genericRow(n).kind === 'none');
  test.skip(!b || !c, 'no class B or class C card named here in this data');
  const seen = await open(page, `${PAGE}${hashFor(b)}`);
  const gb = genericRow(b);
  const row = page.locator('#generic');
  await expect(row).toHaveAttribute('data-generic', 'filed');
  await expect(row.locator('a')).toHaveCount(0);
  await expect(row.locator('p').first()).toHaveText(`${gb.lead} ${gb.figure} ${gb.state}`);
  await expect(row.locator('.generic-why')).toHaveText(say('generic.filed.why'));
  expect((await rowLayout(page)).sideways).toBe(false);
  await page.evaluate((h) => { location.hash = h; }, hashFor(c, 60));
  await expect(page.locator('#card-title')).toHaveText(c);
  await expect(row).toHaveAttribute('data-generic', 'none');
  await expect(row).toHaveText(genericRow(c, 60, true).text);
  await expect(page.locator('#after .generic-source')).toHaveCount(0);
  await page.evaluate((h) => { location.hash = h; }, hashFor(DEFAULT, DEFAULT_QTY));
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(row).toBeHidden();
  await seen.check();
});

test('a brand’s search result carries its generic row’s figure and chip on a second line; a generic’s does not', async ({ page }) => {
  const name = 'LIPITOR 20 MG TABLET';
  skipIfGone(name, 'ATORVASTATIN 20 MG TABLET');
  const seen = await open(page, PAGE);
  await page.locator('#q').fill('lipitor 20');
  const brand = page.locator('#results button.result').filter({ has: page.locator('.result-name', { hasText: /^LIPITOR 20 MG TABLET$/ }) });
  const sg = startingGeneric(byName.get(name).rows);
  await expect(brand.locator('.result-generic')).toHaveText(`${sg.text} ${sg.state}`);
  await page.locator('#q').fill('atorvastatin 20');
  const generic = page.locator('#results button.result').filter({ has: page.locator('.result-name', { hasText: /^ATORVASTATIN 20 MG TABLET$/ }) });
  await expect(generic).toHaveCount(1);
  await expect(generic.locator('.result-generic')).toHaveCount(0);
  await seen.check();
});

// Decision 70 holds with the row (decision 84): the default card and one brand card of each form
// keep the first figure, and with a Medicare figure "Medicare's price is not your price.", on the
// first screen. The sweep of every brand card is in decision 84.
const FOLD_CARDS = [
  ['Part D plain', ['ZOLOFT 50 MG TABLET', 'LIPITOR 10 MG TABLET'], (s) => s.compare.form === 'plain' && s.compare.kind === 'part_d'],
  ['name-wide', ['LIPITOR 20 MG TABLET', 'ABILIFY 10 MG TABLET'], (s) => s.compare.form === 'name_wide'],
  ['Part B', ['CELESTONE SOLUSPAN 30 MG/5 ML', 'CELLCEPT 500 MG TABLET'], (s) => s.compare.kind === 'part_b'],
  ['negotiated price', ['FARXIGA 10 MG TABLET', 'ELIQUIS 5 MG TABLET'], (s) => s.compare.form === 'mfp'],
  ['placeholder', ['ASMANEX TWISTHALER 220 MCG #30', 'ASMANEX TWISTHALER 110 MCG #30', 'ADVAIR 250-50 DISKUS'], (s) => s.compare.form === 'placeholder'],
  // Decision 94: the Advair Diskus cards start at Medicaid's average fill.
  ['Medicaid’s average fill', ['ADVAIR 250-50 DISKUS', 'ADVAIR 100-50 DISKUS'], (s) => s.compare.form === 'fill'],
];
for (const [form, names, isForm] of FOLD_CARDS) {
  test(`the generic row keeps a ${form} card’s first figure and its Medicare line on the first screen`, async ({ page }) => {
    const name = names.find((n) => byName.has(n) && genericRow(n) && isForm(summarizeProduct(byName.get(n).rows, defaultQuantity(byName.get(n)).qty, coreOpts())));
    test.skip(!name, `no ${form} brand card named here in this data`);
    const seen = await open(page, `${PAGE}${hashFor(name)}`);
    await expect(page.locator('#card-title')).toHaveText(name);
    await expect(page.locator('#generic')).toHaveAttribute('data-generic', genericRow(name).kind);
    const box = await page.evaluate(() => {
      const bottom = (sel) => {
        const el = document.querySelector(sel);
        return el ? el.getBoundingClientRect().bottom : null;
      };
      return { h: window.innerHeight, y: window.scrollY, hero: bottom('[data-figure="pharmacy"]') ?? bottom('[data-figure="pharmacy-unit"]'), notYours: bottom('.fig-medicare .not-yours'), sideways: document.documentElement.scrollWidth > window.innerWidth };
    });
    expect(box.y).toBe(0);
    expect(box.hero, `${name}: the first figure ends at ${box.hero}`).toBeLessThanOrEqual(box.h);
    if (box.notYours !== null) expect(box.notYours, `${name}: "Medicare's price is not your price." ends at ${box.notYours}`).toBeLessThanOrEqual(box.h);
    expect(box.sideways).toBe(false);
    await seen.check();
  });
}

// Decision 86 (review F-C): one card of each form, the first in name order, and GLUCAGON 1 MG
// EMERGENCY KIT keep the first figure, the Medicare figure (or why there is none) and, with a
// Medicare figure, "Medicare's price is not your price." on a 360×780 first screen. The sweep of
// every card is tools/fold_sweep.mjs; its numbers are in decision 86.
const atStart = (p) => summarizeProduct(p.rows, defaultQuantity(p).qty, coreOpts());
const FORM_CARDS = [
  ['no Medicare figure', (s) => s.reference.missing && !s.quantity.placeholder],
  ['no Medicare figure, placeholder', (s) => s.reference.missing && s.quantity.placeholder],
  ['Part D plain', (s) => s.compare.kind === 'part_d' && s.compare.form === 'plain'],
  ['Part D extreme', (s) => s.compare.kind === 'part_d' && s.compare.form === 'extreme'],
  ['Part D name-wide', (s) => s.compare.form === 'name_wide'],
  ['Part D time gap', (s) => s.compare.form === 'time_gap'],
  ['Part D placeholder', (s) => s.compare.kind === 'part_d' && s.compare.form === 'placeholder'],
  ['Part B plain', (s) => s.compare.kind === 'part_b' && s.compare.form === 'plain'],
  ['Part B extreme', (s) => s.compare.kind === 'part_b' && s.compare.form === 'extreme'],
  ['Part B placeholder', (s) => s.compare.kind === 'part_b' && s.compare.form === 'placeholder'],
  ['negotiated price', (s) => s.compare.form === 'mfp' && !s.quantity.placeholder],
  ['negotiated price, placeholder', (s) => s.compare.form === 'mfp' && s.quantity.placeholder],
  // Decision 94: a card that starts at Medicaid's average fill, with each kind of Medicare figure.
  ['Part D at Medicaid’s average fill', (s) => s.compare.kind === 'part_d' && s.compare.form === 'fill'],
  ['Part B at Medicaid’s average fill', (s) => s.compare.kind === 'part_b' && s.compare.form === 'fill'],
  ['no Medicare figure, at Medicaid’s average fill', (s) => s.reference.missing && s.quantity.start === 'fill'],
  ['GLUCAGON 1 MG EMERGENCY KIT', null],
];
for (const [form, isForm] of FORM_CARDS) {
  test(`on a phone, a ${form} card keeps its figures and Medicare's line on the first screen`, async ({ page }, info) => {
    test.skip(!info.project.name.includes('mobile'), 'the first screen in question is the phone’s');
    const p = isForm ? products.find((x) => isForm(atStart(x))) : byName.get(form);
    test.skip(!p, `no ${form} card in this data`);
    const seen = await open(page, `${PAGE}${hashFor(p.name)}`);
    await expect(page.locator('#card-title')).toHaveText(p.name);
    const box = await page.evaluate(() => {
      const bottom = (sel) => {
        const el = document.querySelector(sel);
        return el ? el.getBoundingClientRect().bottom : null;
      };
      return {
        h: window.innerHeight,
        y: window.scrollY,
        hero: bottom('[data-figure="pharmacy"]') ?? bottom('[data-figure="pharmacy-unit"]'),
        medicare: bottom('[data-figure="medicare"]') ?? bottom('.fig-medicare .unknown'),
        notYours: bottom('.fig-medicare .not-yours'),
        told: bottom('#told'),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(box.y).toBe(0);
    for (const k of ['hero', 'medicare', 'told']) {
      expect(box[k], `${p.name}: ${k}`).not.toBeNull();
      expect(box[k], `${p.name}: ${k} ends at ${box[k]}`).toBeLessThanOrEqual(box.h);
    }
    if (!atStart(p).reference.missing) {
      expect(box.notYours, `${p.name}: "Medicare's price is not your price."`).not.toBeNull();
      expect(box.notYours, `${p.name}: "Medicare's price is not your price." ends at ${box.notYours}`).toBeLessThanOrEqual(box.h);
    }
    expect(box.sideways).toBe(false);
    await seen.check();
  });
}

test('the state chips are on the card as visible text', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const ph = page.locator('.fig-pharmacy .fig-value .chip').first();
  await expect(ph).toBeVisible();
  await expect(ph).toHaveText(e.s.pack.min.state);
  await expect(page.locator('.fig-medicare .fig-value .chip').first()).toHaveText(e.s.reference.range.state);
  const sp = page.locator('.spread .fig-value .chip').first();
  await expect(sp).toBeVisible();
  await expect(sp).toHaveText(e.s.compare.multiple.state);
  await expect(page.locator('.f4 .f4-value .chip')).toHaveText(e.s.medicaid_fee.min.state);
  expect(e.s.medicaid_fee.min.state).toBe('estimated');
});

test('the provenance lines show the file, effective date and retrieved date, always visible', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const prov = page.locator('.fig-pharmacy .prov').first();
  await expect(prov).toBeVisible();
  const n = e.s.nadac.min;
  for (const part of [n.source_name, n.source_file, `eff. ${n.effective_date}`, `retrieved ${n.retrieved_date}`, `as of ${n.as_of_date}`]) await expect(prov).toContainText(part);
  const ref = e.s.reference.range.min;
  const mprov = page.locator('.fig-medicare .prov').first();
  await expect(mprov).toBeVisible();
  for (const part of [ref.source_file, `eff. ${ref.effective_date}`, `retrieved ${ref.retrieved_date}`, ref.period.split('/')[1]]) await expect(mprov).toContainText(part);
  const f = freshness(e.s.freshness_inputs.find((x) => x.source === 'nadac').record, SOURCE_INFO.nadac, TODAY);
  await expect(page.locator('.notes .fresh').first()).toHaveText(f.message);
});

// Contract: next to any calculated figure the card shows each input's own date or period, never
// the oldest date alone (review NUM-3, CORE-2, DOC-3, UI-6).
test('the spread and a Part B conversion show each input’s own date or period', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  // The comparison's own source line; the same-year check under it has its own (decision 95).
  const line = page.locator('.spread > .prov');
  await expect(line).toHaveCount(1);
  const n = e.s.nadac.min;
  const d = e.s.reference.range.min;
  const [ps, pe] = d.period.split('/');
  await expect(line).toContainText(`NADAC eff. ${n.effective_date}`);
  await expect(line).toContainText(`Part D ${ps} to ${pe}`);
  for (const i of e.s.spread.inputs) await expect(line).toContainText(i.text);
  // The calculated record's merged oldest dates are not offered as the spread's date.
  await expect(line).not.toContainText(`eff. ${e.s.spread.range.min.effective_date} ·`);
  // Part B: the Medicare figure is itself calculated from the limit and the crosswalk.
  await page.goto(PAGE + hashFor(partB));
  const b = summary(byName.get(partB));
  const mline = page.locator('.fig-medicare .prov');
  for (const i of b.reference.inputs) await expect(mline).toContainText(i.text);
  await expect(mline).toContainText(`Part B limit ${b.reference.range.min.period.replace('/', ' to ')}`);
  await expect(page.locator('.spread > .prov')).toContainText('NADAC eff.');
  // In the panel, each calculated record lists its inputs.
  await openPanel(page);
  await expect(page.locator('#panel-body .input-date').first()).toBeVisible();
  const sp = b.per_ndc.find((x) => !x.spread.missing).spread;
  await expect(page.locator('#panel-body')).toContainText(inputDates(sp.inputs)[0].text);
});

test('opening Sources and method shows every reason and every NDC', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const summaryEl = page.locator('#panel > summary');
  await expect(summaryEl).toHaveText('Sources and method');
  await openPanel(page);
  const body = page.locator('#panel-body');
  await expect(body).toBeVisible();
  await expect(body).toContainText(e.s.nadac.min.reason);
  await expect(body).toContainText(e.s.spread.range.min.reason);
  await expect(body).toContainText(e.s.reference.range.min.reason);
  await expect(body.locator('li.ndc')).toHaveCount(e.s.ndcs.length);
  for (const ndc of [e.s.ndcs[0], e.s.ndcs[e.s.ndcs.length - 1]]) await expect(body).toContainText(`NDC ${formatNdc(ndc)}`);
  // Code 1's meaning is the spec's panel.code1 since the stage 2 review (claims F-A, decision 76);
  // it was "calculated from the most recently completed pharmacy survey".
  await expect(body).toContainText('calculated from the most recent monthly survey');
  for (const id of ['unit-total', 'reference-price', 'spread', 'medicaid-fee-estimate', 'what-you-paid', 'freshness']) {
    await expect(body.locator(`ul.rules a[href="${SITE_URL}methodology.html#${id}"]`), `rules list links #${id}`).toHaveCount(1);
  }
  await expect(body.locator('.not-yours').first()).toHaveText(NOT_YOURS);
});

test('"Wrong? Tell us" opens a prefilled wrong-price issue in a new tab, before the panel in reading order', async ({ page }) => {
  await open(page, PAGE);
  const link = page.locator('#report');
  await expect(link).toHaveText('Wrong? Tell us');
  // W21 (decision 97): what it asks of a reader, said before the click, and read with the link.
  await expect(page.locator('#report-note')).toHaveText(say('report.note'));
  await expect(link).toHaveAccessibleDescription(say('report.note'));
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  const href = await link.getAttribute('href');
  expect(href.startsWith(`${REPO_URL}/issues/new?template=wrong-price.yml`)).toBe(true);
  const params = new URL(href).searchParams;
  expect(params.get('product')).toBe(DEFAULT);
  expect(params.get('ndc')).toContain(formatNdc(byName.get(DEFAULT).ndcs[0]));
  expect(params.get('shown_value')).toContain(expected(DEFAULT, DEFAULT_QTY).pharmacy);
  const e = expected(DEFAULT, DEFAULT_QTY);
  expect(params.get('shown_value')).toContain(`average invoice price (NADAC) ${e.pharmacy} for `);
  expect(params.get('shown_value')).toContain(`${e.medicareLabel} ${e.medicare}`);
  expect(params.get('shown_value')).toContain(`compared ${e.spread} (estimated)`);
  expect(params.get('shown_value')).toContain(`NADAC + median Medicaid fee ${e.f4} (estimated)`);
  expect(params.get('source_file')).toContain(doc.sources.nadac.source_file);
  const build = JSON.parse(await page.locator('#openbill-build').textContent());
  expect(params.get('build_id')).toBe(build.build_id);
  // Review A11Y-2: DOM order (and so tab order) matches what is seen: the link, then the panel.
  const before = await page.evaluate(() => Boolean(document.getElementById('report').compareDocumentPosition(document.getElementById('panel')) & Node.DOCUMENT_POSITION_FOLLOWING));
  expect(before).toBe(true);
  const [r, p] = await Promise.all([link.boundingBox(), page.locator('#panel > summary').boundingBox()]);
  expect(r.y).toBeLessThan(p.y);
});

test('search "metformin" lists results and opens a card', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  await expect(input).toBeEnabled();
  await input.fill('metformin');
  const all = search(index, 'metformin', { limit: 1000 });
  const results = page.locator('#results button.result');
  await expect(results).toHaveCount(Math.min(20, all.length));
  await expect(results.first().locator('.result-name')).toHaveText(all[0].product.name);
  await expect(page.locator('#search-status')).toContainText(String(all.length));
  await expect(results.first().locator('.chip')).toBeVisible();
  const target = results.filter({ has: page.locator('.result-name', { hasText: /^METFORMIN HCL 500 MG TABLET$/ }) });
  // FX-12 (J11): the row leads with the total the card opens with, for its quantity, then the
  // per-unit price in the card's unit word, never a bare "per EA".
  const sp = startingPrice(byName.get(METFORMIN).rows);
  await expect(target.locator('.result-pack')).toHaveText(sp.pack);
  await expect(target.locator('.result-price')).toHaveText(sp.unit);
  await expect(target.locator('.result-price')).toContainText('per tablet');
  for (const t of await results.locator('.result-price').allTextContents()) expect(t).not.toMatch(/per (EA|ML|GM)\b/);
  await target.click();
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  const q = summary(byName.get(METFORMIN)).default_quantity.qty;
  await expect(page.locator('#qty')).toHaveValue(String(q));
  const e = expected(METFORMIN, q);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(e.pharmacy);
  expect(sp.pack.startsWith(`${e.pharmacy} for `), `the result's total ${sp.pack} is the card's ${e.pharmacy}`).toBe(true);
  await expect(page.locator('[data-figure="medicare"]')).toHaveText(e.medicare);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(e.spread);
  await expect(page.locator('[data-figure="f4"]')).toHaveText(e.f4);
  await expect(page.locator('#results button')).toHaveCount(0);
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#drug=${METFORMIN}&qty=${q}`);
  await seen.check();
});

test('the Try links are real products; metformin, the first showcase, opens from there', async ({ page }) => {
  await open(page, PAGE);
  const build = JSON.parse(await page.locator('#openbill-build').textContent());
  const links = page.locator('.try-list a');
  await expect(links).toHaveCount(build.try.length);
  expect(build.try).toContain(METFORMIN);
  for (const n of build.try) expect(byName.has(n), n).toBe(true);
  await page.locator('.try-list a', { hasText: METFORMIN }).click();
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  const q = summary(byName.get(METFORMIN)).default_quantity.qty;
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(METFORMIN, q).pharmacy);
});

// Review DES-3: a result whose own name contains the query does not repeat 'matched "…"'.
test('search results say which name matched only when the product name does not show it', async ({ page }) => {
  await open(page, PAGE);
  await page.locator('#q').fill('insulin');
  const results = page.locator('#results button.result');
  await expect(results.first()).toBeVisible();
  const names = await results.locator('.result-name').allTextContents();
  const vias = await results.evaluateAll((els) => els.map((b) => (b.querySelector('.result-via') ? b.querySelector('.result-via').textContent : null)));
  names.forEach((n, i) => {
    if (n.includes('INSULIN')) expect(vias[i], n).toBeNull();
  });
  // A brand found by its generic name says so. Which one depends on the week (decision 55).
  const brand = search(index, 'apixaban').find((r) => !r.product.name.includes('APIXABAN'));
  if (brand) {
    await page.locator('#q').fill('apixaban');
    await expect(page.locator('#results button.result', { hasText: brand.product.name }).first().locator('.result-via')).toContainText('matched');
  }
});

// This test used to pin Enter opening the first of several results, which is OB-13 and J25: typing
// "metformin" and pressing Enter opened a price the reader had not chosen.
test('Enter on several results stays on the list, and the next Enter chooses; no match shows a suggestion and a hint, and says so', async ({ page }) => {
  await open(page, PAGE);
  const input = page.locator('#q');
  await input.fill(OTHER_QUERY);
  await expect(page.locator('#results button.result').first()).toBeVisible();
  const found = search(index, OTHER_QUERY);
  expect(found.length).toBeGreaterThan(1);
  await input.press('Enter');
  await expect(page.locator('#results button.result').first()).toBeFocused();
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await page.keyboard.press('Enter');
  await expect(page.locator('#card-title')).toHaveText(found[0].product.name);
  await input.fill('metfromin');
  // This used to pin 'No drug matches “metfromin”. Did you mean METFORMIN?' and the hint "Try the
  // generic name". Stage 2's wording (FX-09): the suggestion's own line says what it is, and
  // search.no_match is for a query with no suggestion.
  const typo = searchScreen(index, 'metfromin', { today: TODAY });
  expect(typo.suggestions[0]).toMatchObject({ query: 'METFORMIN', kind: 'close' });
  // Review A11Y-1: the suggestion is in the live status region, so it is read out.
  await expect(page.locator('#search-status')).toContainText(typo.suggestions[0].text);
  await expect(page.locator('#search-status')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#search-help button.suggest').first()).toContainText('METFORMIN');
  await expect(page.locator('#search-help')).toContainText(searchText('search.hint'));
  await expect(page.locator('.search')).not.toContainText('Try the generic name');
});

// FX-09: the first of these brands that NADAC does not price but FDA's names lead to a generic.
const ALIAS_QUERY = ['prozac', 'pepcid', 'zithromax', 'ativan', 'valium'].find((q) => searchScreen(index, q).kind === 'alias');
// D12: the first of these names that no NADAC product has, by itself or by its generic.
const MISSING_QUERY = ['revlimid', 'xtandi', 'imbruvica', 'ibrance', 'pomalyst'].find((q) => searchScreen(index, q).kind === 'missing');

test('FX-09: a brand NADAC does not price lists its generic under the alias lines, the guard last, and Enter does not open it', async ({ page }) => {
  test.skip(!ALIAS_QUERY, 'no FX-09 brand reaches its generic through FDA’s names in this data (decision 55)');
  const screen = searchScreen(index, ALIAS_QUERY, { today: TODAY });
  await open(page, PAGE);
  const input = page.locator('#q');
  await input.fill(ALIAS_QUERY);
  const results = page.locator('#results button.result');
  await expect(results.first().locator('.result-name')).toHaveText(screen.results[0].product.name);
  await expect(results).toHaveCount(Math.min(20, search(index, ALIAS_QUERY, { limit: 1000 }).length));
  expect(screen.lines.map((l) => l.key)).toEqual(['search.alias', 'search.alias.source', 'search.alias.guard']);
  for (const l of screen.lines) await expect(page.locator('.search')).toContainText(l.text);
  // In this order, and the guard directly above the first result: no generic's price reads as the brand's.
  const text = await page.locator('.search').innerText();
  const at = screen.lines.map((l) => text.indexOf(l.text));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(at[2]).toBeLessThan(text.indexOf(screen.results[0].product.name));
  await expect(page.locator('#search-status')).toContainText(screen.lines[0].text);
  // Read out first: the brand is priced under its generic, then the count (stage 2 review, behaviour F-G).
  expect((await page.locator('#search-status').textContent()).startsWith(screen.lines[0].text)).toBe(true);
  await input.press('Enter');
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
});

test('FX-09: a name NADAC does not have says so, with the reason and the missing-drug link, and lists nothing', async ({ page }) => {
  test.skip(!MISSING_QUERY, 'every D12 name has a NADAC product in this data (decision 55)');
  const screen = searchScreen(index, MISSING_QUERY, { today: TODAY });
  await open(page, PAGE);
  await page.locator('#q').fill(MISSING_QUERY);
  await expect(page.locator('#search-status')).toContainText(screen.lines[0].text);
  for (const l of screen.lines) await expect(page.locator('.search')).toContainText(l.text);
  await expect(page.locator('#results button.result')).toHaveCount(0);
  const link = page.locator('.search a', { hasText: searchText('search.absent.report') });
  await expect(link).toHaveAttribute('href', screen.lines.at(-1).href);
  await expect(page.locator('.search')).not.toContainText('Try the generic name');
  for (const s of screen.suggestions) await expect(page.locator('.search')).toContainText(s.text);
  // A negotiated price in force on the page's date is named, without a figure (search.mfp_no_nadac).
  const imb = searchScreen(index, 'imbruvica', { today: TODAY });
  const mfp = imb.lines.find((l) => l.key === 'search.mfp_no_nadac');
  if (mfp) {
    await page.locator('#q').fill('imbruvica');
    await expect(page.locator('.search')).toContainText(mfp.text);
  }
});

// BEH-2 (decision 99): the drug's name is an h2 (SITE-03, decision 97), so every heading of its card
// is under it: a section's heading beside the name's would say the drug ends where its price starts.
test('headings: the page, then the card’s name, then its sections, one level at a time, on a card, the help, the citations and the list', async ({ page }) => {
  const headings = (scope) => page.locator(`${scope} :is(h1,h2,h3,h4,h5,h6)`).evaluateAll((els) => els.map((h) => [Number(h.tagName[1]), h.textContent.trim()]));
  const check = (list, what) => {
    let last = 2;
    for (const [level, text] of list) {
      expect(level, `${what}: "${text}" is under the card's name`).toBeGreaterThan(2);
      expect(level - last, `${what}: "${text}" skips no level`).toBeLessThanOrEqual(1);
      last = level;
    }
  };
  const names = [DEFAULT, 'TRESIBA FLEXTOUCH 100 UNIT/ML', 'OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN'].filter((n) => byName.has(n));
  for (const name of names) {
    await open(page, PAGE + hashFor(name));
    await expect(page.locator('#card-title')).toHaveText(name);
    expect(await page.locator('h1').count()).toBe(1);
    const all = await headings('#card');
    expect(all[0], 'the name heads its card').toEqual([2, name]);
    expect(all.length).toBeGreaterThan(4);
    check(all.slice(1), name);
    // As a screen reader is given them.
    await expect(page.getByRole('heading', { level: 3, name: say('n2.heading') })).toHaveCount(1);
  }
  const list = [DEFAULT, 'ELIQUIS 5 MG TABLET'].filter((n) => byName.has(n)).map((name) => ({ name, qty: null }));
  await page.goto(PAGE + listHash(list));
  await expect(page.locator('.list-rows > li')).toHaveCount(list.length);
  const listed = (await headings('#card')).filter(([level]) => level > 2);
  check(listed, 'My list');
  expect(listed.filter(([level]) => level === 3).map(([, t]) => t)).toEqual(expect.arrayContaining(list.map((e) => e.name)));
});

// N7 (decision 92): what Part D spent under a name, even where NADAC has no price.
test('N7: REVLIMID has no NADAC product, and the screen says what Part D spent under the name, gross, and that it is not your price', async ({ page }) => {
  const screen = searchScreen(index, 'revlimid', { today: TODAY });
  test.skip(screen.kind !== 'missing' || !screen.total, 'REVLIMID has a NADAC product, or no total, in this data (decision 55)');
  await open(page, PAGE);
  await page.locator('#q').fill('REVLIMID');
  await expect(page.locator('#search-status')).toContainText(screen.lines[0].text);
  const lines = page.locator('.search .search-total');
  // CMS flags no outlier under this name, so there is no line about one (decision 99).
  await expect(lines).toHaveCount(screen.total.outlier ? 4 : 3);
  await expect(lines.nth(0)).toHaveText(`Medicare Part D total cost in ${screen.total.pd_year}, under the name Revlimid: ${screen.total.amount} (filed). ${NOT_YOUR_PRICE}`);
  await expect(lines.nth(1)).toHaveText(say('search.total.note', { name: 'Revlimid', pd_year: screen.total.pd_year }));
  await expect(lines.last()).toHaveText(screen.lines.find((l) => l.key === 'search.total.source').text);
  await expect(page.locator('#results button.result')).toHaveCount(0);
  // The generic name is not the brand: no total.
  await page.locator('#q').fill('lenalidomide');
  await expect(page.locator('#search-status')).toContainText(searchScreen(index, 'lenalidomide', { today: TODAY }).lines[0].text);
  await expect(page.locator('.search .search-total')).toHaveCount(0);
});

test('N7: a card shows the name\'s Part D total after its own figures, with or without a Medicare figure, with the not-your-price line and its source', async ({ page }) => {
  const OZEMPIC = 'OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN';
  const withFigure = [OZEMPIC].find((n) => byName.has(n) && partDTotal(byName.get(n).rows, doc.part_d_totals) && !summary(byName.get(n)).reference.missing);
  const withoutFigure = products.find((p) => partDTotal(p.rows, doc.part_d_totals) && summary(p).reference.missing);
  test.skip(!withFigure || !withoutFigure, 'no card of each kind in this data (decision 55)');
  await open(page, PAGE);
  // And one whose average per unit CMS flags as an outlier: the total's own note says so (decision 99).
  const flagged = products.find((p) => (partDTotal(p.rows, doc.part_d_totals) || {}).outlier);
  for (const name of [withFigure, withoutFigure.name, ...(flagged ? [flagged.name] : [])]) {
    const t = partDTotal(byName.get(name).rows, doc.part_d_totals);
    await page.goto(PAGE + hashFor(name));
    await expect(page.locator('#card-title')).toHaveText(name);
    const sec = page.locator('#figures .fig-total');
    await expect(sec).toHaveCount(1);
    await expect(sec.locator('[data-figure="partd-total"]')).toHaveText(t.amount);
    await expect(sec.locator('h3')).toHaveText(t.label);
    expect(t.lines).toHaveLength(t.outlier ? 2 : 1);
    for (const l of t.lines) await expect(sec).toContainText(l.text);
    await expect(sec.locator('.not-yours')).toHaveText(NOT_YOURS);
    await expect(sec.locator('.prov')).toContainText(t.record.source_file);
    // Never a multiple, never per unit.
    await expect(sec).not.toContainText('×');
    await expect(sec).not.toContainText(' times ');
    // After the comparison and the F4 estimate: a figure for the whole name never stands in this product's place.
    const order = await page.locator('#figures').evaluate((el) => [...el.children].map((k) => k.className));
    const at = order.findIndex((c) => /\bfig-total\b/.test(c));
    expect(at, `${name}: ${order.join(' / ')}`).toBeGreaterThan(order.findIndex((c) => /\bspread\b/.test(c)));
    expect(at, `${name}: ${order.join(' / ')}`).toBeGreaterThan(order.findIndex((c) => /\bfig-medicare\b/.test(c)));
    // The line right after the figure, so the first screen's edge never parts them.
    expect(await sec.evaluate((el) => el.querySelector('.fig-value').nextElementSibling.className)).toBe('not-yours');
  }
  // A product with no total shows no block.
  await page.goto(PAGE + hashFor(DEFAULT === 'ARIPIPRAZOLE 10 MG TABLET' && byName.has(METFORMIN) ? METFORMIN : DEFAULT));
  await expect(page.locator('#card-title')).toBeVisible();
  const metTotal = byName.has(METFORMIN) ? partDTotal(byName.get(METFORMIN).rows, doc.part_d_totals) : null;
  await expect(page.locator('#figures .fig-total')).toHaveCount(metTotal ? 1 : 0);
});

test('FX-09: no match says so with the hint, and a short brand gets no other medicine as a suggestion', async ({ page }) => {
  await open(page, PAGE);
  let checked = 0;
  // Stage 1 offered ADVAIR for "advil" and MOTION for "motrin".
  for (const q of ['advil', 'motrin', 'zzqx']) {
    const screen = searchScreen(index, q, { today: TODAY });
    if (screen.kind !== 'none' || screen.suggestions.length) continue;
    checked++;
    await page.locator('#q').fill(q);
    await expect(page.locator('#search-status')).toContainText(searchText('search.no_match', { query: q }));
    await expect(page.locator('#search-help')).toContainText(searchText('search.hint'));
    await expect(page.locator('#search-help button.suggest')).toHaveCount(0);
    await expect(page.locator('#results button.result')).toHaveCount(0);
  }
  expect(checked).toBeGreaterThan(0);
});

test('NDC search works in three formats', async ({ page }) => {
  await open(page, PAGE);
  const row = byName.get(METFORMIN).rows.find((r) => r.identity && r.identity.package_ndc.replace(/-/g, '').length === 10);
  const formats = [row.ndc, formatNdc(row.ndc), row.identity.package_ndc];
  expect(new Set(formats).size).toBe(3);
  for (const q of formats) {
    await page.locator('#q').fill(q);
    const results = page.locator('#results button.result');
    await expect(results).toHaveCount(1);
    await expect(results.first().locator('.result-name')).toHaveText(METFORMIN);
    await expect(results.first().locator('.result-ndc')).toHaveText(`NDC ${formatNdc(row.ndc)}`);
  }
  await page.locator('#q').press('Enter');
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
});

test('a product with no Medicare figure says "we don\'t know yet", never a zero', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(noReference));
  await expect(page.locator('#card-title')).toHaveText(noReference);
  const md = page.locator('.fig-medicare');
  await expect(md).toContainText(/we don.t know yet/i);
  const s0 = summary(byName.get(noReference));
  await expect(md.locator('.why')).toHaveText(s0.medicare_reason ? s0.medicare_reason.text : s0.reference.reason);
  await expect(md.locator('.why')).toHaveCount(1);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  await expect(page.locator('.spread')).toContainText(say('compare.none'));
  await expect(page.locator('[data-figure="medicare"]')).toHaveCount(0);
  await expect(page.locator('#card')).not.toContainText('$0.00');
  // No Medicare figure for this drug anywhere on the card or in its panel, so no Medicare line
  // either. The help block (decision 79) is the exception: it shows Medicare's Part D limits, so it
  // carries the line itself, on every card.
  const outsideHelp = await page.locator('#card').evaluate((el) => {
    const c = el.cloneNode(true);
    c.querySelector('#help').remove();
    return c.textContent;
  });
  expect(outsideHelp).not.toContain(NOT_YOURS);
  await expect(page.locator('#help [data-route="part-d-limits"] .not-yours')).toHaveText(NOT_YOURS);
  await seen.check();
});

// N6, decision 79: help paying, official routes only. Expected text comes from core's helpView on
// the test's own date, so a yearly update of the routes does not need these tests rewritten.
const LANTUS = 'LANTUS SOLOSTAR 100 UNIT/ML';
const MOUNJARO = 'MOUNJARO 5 MG/0.5 ML PEN';

/** Controls in the help block smaller than 44×44 CSS px (hidden ones are skipped). */
const smallHelpTargets = (page) =>
  page.evaluate(() => {
    const out = [];
    let n = 0;
    for (const el of document.querySelectorAll('#help a, #help summary, #help button')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      n++;
      if (r.width < 44 - 0.01 || r.height < 44 - 0.01) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" ${r.width.toFixed(1)}×${r.height.toFixed(1)}`);
    }
    return { n, out };
  });

test('help paying (decision 79): closed after the figures, a 44px summary, the routes with their figures, states and sources, no field', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const seen = await open(page, PAGE);
  const v = helpView(TODAY);
  const help = page.locator('#help');
  const panel = page.locator('#help-panel');
  const summaryEl = panel.locator('> summary');
  await expect(panel).toHaveJSProperty('open', false);
  await expect(summaryEl).toHaveText(v.summary);
  await expect(help.locator('.help-route').first()).toBeHidden();
  // After the figures and the lines that follow them, before the card's foot.
  const order = await page.evaluate(() => {
    const [after, h, foot] = [document.getElementById('after'), document.getElementById('help'), document.querySelector('#card .card-foot')];
    return Boolean(after.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) && Boolean(h.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order, 'after #after, before the card foot').toBe(true);
  expect((await summaryEl.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
  await settledClick(page, summaryEl);
  await expect(panel).toHaveJSProperty('open', true);
  await expect(help.locator('.help-intro')).toHaveText(v.intro);
  await expect(help.locator('.help-route')).toHaveCount(v.routes.length);
  for (const r of v.routes) {
    const sec = help.locator(`.help-route[data-route="${r.id}"]`);
    await expect(sec.locator('h4')).toHaveText(r.name);
    for (const l of r.lines) await expect(sec).toContainText(l);
    for (const n of r.notes) await expect(sec).toContainText(n);
    if (r.table) {
      for (const row of r.table.rows) for (const c of row.cells) await expect(sec.locator(`[data-help="${c.id}"]`)).toHaveText(c.text);
      await expect(sec.locator('caption .chip-published')).toBeVisible();
      await expect(sec.locator('.prov').first()).toBeVisible();
    }
    for (const l of r.links) {
      const a = sec.locator(`a[href="${l.url}"]`);
      await expect(a).toHaveText(l.text);
      await expect(a).toHaveAttribute('rel', 'noopener');
    }
  }
  // "You may qualify", the limits, the territories; no field, no checker, no result.
  await expect(help).toContainText('You may qualify');
  await expect(help).toContainText('American Samoa');
  await expect(help.locator('input, select, textarea, form, button, output')).toHaveCount(0);
  await expect(help.locator('[data-route="part-d-limits"] .not-yours')).toHaveText(NOT_YOURS);
  // Phone links: only the numbers read on the routes' own pages, dialled as core gives them.
  const tels = await help.locator('a[href^="tel:"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(tels).toEqual(v.routes.flatMap((r) => r.phones.flatMap((p) => [`tel:${p.tel}`, ...(p.ttyTel ? [`tel:${p.ttyTel}`] : [])])));
  // Every link, phone link and the summary: 44×44 CSS px; nothing wider than the 360px screen.
  const small = await smallHelpTargets(page);
  expect(small.n).toBeGreaterThan(8);
  expect(small.out).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const helpBox = await help.boundingBox();
  const cardBox = await page.locator('#card').boundingBox();
  expect(helpBox.x + helpBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
  // Its text is readable on its background in this colour scheme.
  const contrast = await help.locator('.help-route p').first().evaluate((el) => {
    const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
    let bgEl = el;
    let bg = getComputedStyle(bgEl).backgroundColor;
    while (bgEl && (/rgba\(.*, 0\)$/.test(bg) || bg === 'transparent')) {
      bgEl = bgEl.parentElement;
      bg = bgEl ? getComputedStyle(bgEl).backgroundColor : 'rgb(255, 255, 255)';
    }
    const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(bg))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  await seen.check();
});

test('help paying: an insulin card shows Medicare’s $35 line with its state, source and Medicare’s line; a GIP agonist does not', async ({ page }) => {
  skipIfGone(LANTUS, MOUNJARO);
  await page.setViewportSize({ width: 360, height: 780 });
  const seen = await open(page, PAGE + hashFor(LANTUS));
  await expect(page.locator('#card-title')).toHaveText(LANTUS);
  const iv = insulinView(TODAY);
  const line = page.locator('#help .help-insulin');
  await expect(line).toBeVisible();
  await expect(line).toContainText(INSULIN_LINE);
  await expect(line.locator('.chip-published')).toBeVisible();
  await expect(page.locator('#help > .not-yours')).toHaveText(NOT_YOURS);
  await expect(page.locator('#help > .prov')).toContainText(iv.record.source_name);
  await expect(page.locator('#help > .prov')).toContainText(iv.record.retrieved_date);
  // Outside the closed block: seen without opening it.
  await expect(page.locator('#help-panel')).toHaveJSProperty('open', false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await seen.check();
  await load(page, PAGE + hashFor(MOUNJARO));
  await expect(page.locator('#card-title')).toHaveText(MOUNJARO);
  await expect(page.locator('#help .help-insulin')).toHaveCount(0);
  await expect(page.locator('#help-panel')).toHaveCount(1);
  // Review CT-4: nor does its closed block carry the insulin route, the $35 table of /help/.
  await expect(page.locator('#help [data-route="insulin"]')).toHaveCount(0);
  await expect(page.locator('#help [data-route]')).toHaveCount(helpView(TODAY).routes.length);
  // Review C6: an Afrezza kit FDA lists with no class is INSULIN HUMAN, an inhaled insulin, so its
  // card has the line too.
  const kit = products.find((p) => /^AFREZZA/.test(p.name) && !p.rows.some((r) => r.identity && Array.isArray(r.identity.pharm_classes) && r.identity.pharm_classes.length));
  if (kit) {
    await load(page, PAGE + hashFor(kit.name));
    await expect(page.locator('#card-title')).toHaveText(kit.name);
    await expect(page.locator('#help .help-insulin')).toContainText(INSULIN_LINE);
    await expect(page.locator('#help > .not-yours')).toHaveText(NOT_YOURS);
  }
});

// Review NUM-4: the panel showed Part B coinsurance (a Medicare figure) with no "Medicare's
// price is not your price." anywhere on the card.
test('a product with Part B coinsurance but no reference still says Medicare’s price is not your price', async ({ page }) => {
  await open(page, PAGE + hashFor(coinsuranceOnly));
  await expect(page.locator('#card-title')).toHaveText(coinsuranceOnly);
  await expect(page.locator('.honesty')).toContainText(NOT_YOURS);
  await openPanel(page);
  await expect(page.locator('#panel-body')).toContainText('Part B coinsurance per billing unit');
  await expect(page.locator('#panel-body .not-yours').first()).toHaveText(NOT_YOURS);
});

test('a product whose reference is Medicare Part B renders, with the setting note for its kind of drug', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(partB));
  const s = summary(byName.get(partB));
  const q = s.default_quantity.qty;
  const e = expected(partB, q);
  await expect(page.locator('#card-title')).toHaveText(partB);
  await expect(page.locator('.fig-medicare .fig-label')).toHaveText(e.medicareLabel);
  expect(e.s.reference.kind).toBe('part_b');
  await expect(page.locator('[data-figure="medicare"]')).toHaveText(e.medicare);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(e.spread);
  await expect(page.locator('.spread-sentence')).toHaveText(e.sentence);
  // Review PARTB-9: an oral Part B drug is not told it is "given in a clinic".
  for (const note of s.reference.setting_notes) await expect(page.locator('.notes')).toContainText(note);
  if (byName.get(partB).rows.some((r) => r.identity && r.identity.route === 'ORAL')) await expect(page.locator('.notes')).toContainText('this oral drug');
  await expect(page.locator('.spread .fig-value .chip')).toHaveText(e.s.compare.multiple.state);
  // Every Part B comparison is estimated (FX-06).
  expect(e.s.compare.multiple.state).toBe('estimated');
  await seen.check();
});

// Contract and review NUM-2, UI-6, CORE-1, DOC-2, BOUT-5: an extreme estimated spread leads with
// "These two figures may not measure the same thing", the multiple beside it, and the caveat.
test('an extreme spread leads with "These two figures may not measure the same thing"', async ({ page }) => {
  const qty = 60;
  const seen = await open(page, PAGE + hashFor(extreme, qty));
  const e = expected(extreme, qty);
  await expect(page.locator('#card-title')).toHaveText(extreme);
  await expect(page.locator('.spread-sentence')).toHaveText(EXTREME_HEADLINE);
  await expect(page.locator('.spread-sentence')).toBeVisible();
  await expect(page.locator('[data-figure="spread"]')).toHaveText(e.spread);
  expect(e.s.compare.form).toBe('extreme');
  // The extreme line under the headline, for Part D or Part B (compare.*.extreme.high|low).
  const lead = e.s.compare.lines[0];
  expect(lead.key).toMatch(/^compare\.part[bd]\.extreme\.(high|low)$/);
  await expect(page.locator(`.spread [data-line="${lead.key}"]`)).toHaveText(lead.text);
  await expect(page.locator('.spread .fig-value .chip')).toHaveText('estimated');
  // No confident "Medicare paid 99% less" / "less than 1%" / "N× what pharmacies pay" sentence.
  await expect(page.locator('.spread')).not.toContainText(/% less|less than 1%|what pharmacies pay\./);
  await openPanel(page);
  for (const li of await page.locator('#panel-body li.ndc').all()) await expect(li).not.toContainText(/Medicare paid (\d+% less|less than 1%)/);
  await seen.check();
});

// Review follow-up (g): the thresholds are tested on the unrounded ratio, so a spread just inside
// one (KENALOG-40 200 MG/5 ML VIAL, 0.2046) is shown with the digits that keep it inside, never
// as "0.20×" or "20.0×" without the headline.
test('a spread just inside a threshold is not shown as the threshold without the headline', async ({ page }) => {
  test.skip(!nearThreshold, 'no spread in this build sits just inside a threshold');
  await open(page, PAGE + hashFor(nearThreshold.name, 30));
  const shown = await page.locator('[data-figure="spread"]').textContent();
  expect(shown).toContain(formatSpreadMultiple(nearThreshold.record.value));
  expect(shown).not.toContain(formatMultiple(nearThreshold.record.value));
  await expect(page.locator('.spread-sentence')).not.toHaveText(EXTREME_HEADLINE);
});

// Review BOUT-5, then FX-05 (decision 66): a Part D average that does not fit the products under
// its name is not compared. The card says "Not compared" with the name-wide headline and the
// test's reason, shows no multiple, and the multiple is in Sources and method; the rule is listed.
test('a name-wide Part D card shows "Not compared" with its reason, and the multiple only in the panel', async ({ page }) => {
  test.skip(!nameWideProduct, 'no product in this build has a name-wide Part D average');
  const s = summary(nameWideProduct);
  await open(page, PAGE + hashFor(nameWideProduct.name));
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  await expect(page.locator('.spread .spread-headline')).toHaveText(s.compare.headline);
  for (const l of s.compare.lines) await expect(page.locator(`.spread [data-line="${l.key}"]`)).toHaveText(l.text);
  expect(s.compare.lines.map((l) => l.key)).toContain('compare.no_multiple');
  await expect(page.locator('.spread .multiple')).toHaveCount(0);
  await expect(page.locator('.spread')).not.toContainText('×');
  await expect(page.locator('#figures')).not.toContainText(formatSpreadMultiple(s.compare.multiple.min.value));
  // No calculation source line under "Not compared": it stays with the multiple in the panel (behaviour F-H).
  await expect(page.locator('.spread .prov')).toHaveCount(0);
  await openPanel(page);
  await expect(page.locator(`#panel-body ul.rules a[href="${SITE_URL}methodology.html#name-wide-average"]`)).toHaveCount(1);
});

// FX-04 (decision 65): NADAC that moved threefold this year is not compared; the card names the
// lowest and highest weekly prices and their years instead (the time-gap form).
test('a card whose NADAC moved threefold this year shows the time-gap form and no multiple', async ({ page }) => {
  test.skip(!timeGapProduct, 'no product in this build moved threefold this year');
  const s = summary(byName.get(timeGapProduct));
  expect(s.compare.form).toBe('time_gap');
  await open(page, PAGE + hashFor(timeGapProduct));
  await expect(page.locator('#card-title')).toHaveText(timeGapProduct);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  await expect(page.locator('.spread .spread-headline')).toHaveText(s.compare.headline);
  const body = s.compare.lines[0];
  expect(body.key).toMatch(/^compare\.time\.body(\.one)?$/);
  await expect(page.locator(`.spread [data-line="${body.key}"]`)).toHaveText(body.text);
  await expect(page.locator('.spread .multiple')).toHaveCount(0);
  // No calculation line for a comparison not made; the same-year check keeps its own (decision 95).
  await expect(page.locator('.spread > .prov')).toHaveCount(0);
  await openPanel(page);
  await expect(page.locator(`#panel-body ul.rules a[href="${SITE_URL}methodology.html#time-gap"]`)).toHaveCount(1);
});

// N5 (decision 95): price over time. Every expected word is core's (summarizeProduct), from data/drugs.json.
const sameYearMissing = (products.find((p) => { const y = atStart(p).same_year; return y && y.missing; }) || {}).name;
const sameYearLead = (products.find((p) => atStart(p).compare.lead) || {}).name;

test('N5: TRESIBA FLEXTOUCH 100 UNIT/ML: Not compared for time, the same-year check about 0.99 times under its time line, and the since-January line', async ({ page }) => {
  const NAME = 'TRESIBA FLEXTOUCH 100 UNIT/ML';
  skipIfGone(NAME);
  // The card opens at its own start: 1 package (15 mL).
  const s = atStart(byName.get(NAME));
  expect(s.compare.form).toBe('time_gap');
  await open(page, PAGE + hashFor(NAME));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  const y = s.same_year;
  expect(y.text).toMatch(/ = 0\.99 times$/);
  const block = page.locator('.spread .same-year[data-same="shown"]');
  await expect(block).toHaveCount(1);
  await expect(block.locator('[data-figure="same-year"]')).toHaveText(y.text);
  await expect(block.locator('.same-line .chip')).toHaveText('estimated');
  // The sentence and Medicare's line are one paragraph, so they never part.
  await expect(block.locator('.same-line .same-not-yours')).toHaveText(NOT_YOUR_PRICE);
  await expect(block.locator('.prov')).toContainText(`file of ${y.mid_week}`);
  await expect(block).not.toContainText('×');
  // Under the time line: the headline, the first line, then the check.
  const order = await page.locator('.spread').evaluate((el) => [...el.children].map((c) => c.className || c.tagName));
  expect(order.indexOf('same-year')).toBeGreaterThan(order.indexOf('spread-sentence spread-headline'));
  const t = s.since_january;
  await expect(page.locator('.fig-since [data-figure="since-january"]')).toContainText(t.text);
  await expect(page.locator('.fig-since .since-line .chip')).toHaveText(t.state);
  await expect(page.locator('.fig-since [data-note="since.note"]')).toHaveText(t.note);
  await expect(page.locator('.fig-since .prov')).toHaveCount(2);
  await openPanel(page);
  for (const id of ['same-year', 'since-january']) await expect(page.locator(`#panel-body ul.rules a[href="${SITE_URL}methodology.html#${id}"]`)).toHaveCount(1);
});

test('N5: a card with no same-year figure says "We don’t know yet" and why, with no chip and no source line', async ({ page }) => {
  test.skip(!sameYearMissing, 'every same-year check has a figure in this build');
  const y = atStart(byName.get(sameYearMissing)).same_year;
  await open(page, PAGE + hashFor(sameYearMissing));
  const block = page.locator('.spread .same-year[data-same="missing"]');
  await expect(block.locator('.unknown')).toHaveText(say('value.unknown'));
  await expect(block.locator(`[data-line="same.${y.code}"]`)).toHaveText(y.reason);
  await expect(block.locator('.chip')).toHaveCount(0);
  await expect(block.locator('.prov')).toHaveCount(0);
});

test('N5: "Most of this gap is time." leads a plain card where the same-year multiple takes most of the gap away', async ({ page }) => {
  test.skip(!sameYearLead, 'no card in this build has the same-year lead');
  const s = atStart(byName.get(sameYearLead));
  expect(s.compare.form).toBe('plain');
  await open(page, PAGE + hashFor(sameYearLead));
  const lead = page.locator('.spread .spread-headline');
  await expect(lead).toHaveText(say('same.lead'));
  await expect(lead).toHaveAttribute('data-line', 'same.lead');
  await expect(page.locator('.spread .spread-sentence')).toHaveCount(1);
  await expect(page.locator('.spread [data-figure="same-year"]')).toHaveText(s.same_year.text);
  await expect(page.locator('.spread .visually-hidden')).toHaveText(s.compare.words);
});

// Review NUM-5: NDCs priced per different units showed only four prices and merged the units.
test('a product priced per several units shows one range per unit, on the card and in the report', async ({ page }) => {
  await open(page, PAGE + hashFor(mixedUnits));
  const s = summary(byName.get(mixedUnits));
  // One range per unit, the unit with the most NDCs first (rangesByUnit over every row).
  const want = rangesByUnit(s.per_ndc.map((x) => x.nadac)).map((g) => unitText(g.range)).join('; ');
  expect(want).toBe(s.nadac_by_unit.map((g) => unitText(g.range)).join('; '));
  await expect(page.locator('[data-figure="pharmacy-unit"]')).toHaveText(want);
  for (const u of s.nadac.units) await expect(page.locator('[data-figure="pharmacy-unit"]')).toContainText(`per ${unitWords(u).word}`);
  const params = new URL(await page.locator('#report').getAttribute('href')).searchParams;
  expect(params.get('shown_value')).toContain(`average invoice price (NADAC) ${want}`);
});

// Review NUM-6: the Part B total is worked out from the filed inputs before rounding.
test('a Part B total at a quantity is the exact figure rounded half-up', async ({ page }) => {
  const name = 'ALBUTEROL SUL 0.63 MG/3 ML SOL';
  test.skip(!byName.has(name) || summary(byName.get(name)).reference.kind !== 'part_b', `${name} has no Part B reference in this build`);
  await open(page, PAGE + hashFor(name, 75));
  const e = expected(name, 75);
  await expect(page.locator('[data-figure="medicare"]')).toHaveText(e.medicare);
  await openPanel(page);
  await expect(page.locator('#panel-body')).toContainText('worked out exactly and rounded half-up to cents');
});

// Review NUM-9: a carried-over NADAC (CMS code 4) is labelled on the card, not only in the panel.
test('a carried-over NADAC is said on the card', async ({ page }) => {
  await open(page, PAGE + hashFor(carried));
  const s = summary(byName.get(carried));
  await expect(page.locator('.notes .carried')).toContainText('carried over from an earlier file (CMS code 4)');
  const d = s.per_ndc.find((x) => x.row.carried_forward).nadac.effective_date;
  await expect(page.locator('.notes .carried')).toContainText(d);
});

// FX-12 (W22): one package code without the Medicare figure is "the other", in the singular.
test('a product with one of its two package codes without the Medicare figure says "The other’s reason"', async ({ page }) => {
  const name = 'ALISKIREN 150 MG TABLET';
  const s = summary(byName.get(name));
  expect([s.counts.rows, s.reference.ndcs.length, s.reference.without.length], `${name} still has 2 package codes, 1 with the figure`).toEqual([2, 1, 1]);
  await open(page, PAGE + hashFor(name));
  await expect(page.locator('#card-title')).toHaveText(name);
  const cover = page.locator('.notes p.cover');
  await expect(cover).toHaveText(say('card.coverage.one.other', { n_with: '1', n_ndc: '2' }));
  await expect(cover).toContainText("1 of this product's 2 package codes has this Medicare figure. The other's reason is in Sources and method.");
});

// Review GEN-11: the generic's NADAC is labelled as a different product, with its own date.
test('a generic equivalent’s NADAC in the panel says it is a different product, with its date', async ({ page }) => {
  await open(page, PAGE + hashFor(withGeneric));
  await openPanel(page);
  const row = byName.get(withGeneric).rows.find((r) => r.generic_nadac);
  const li = page.locator(`#panel-body li#ndc-${row.ndc}`);
  await expect(li).toContainText(`${say('panel.group.generic')}:`);
  await expect(li).toContainText(`eff. ${row.generic_nadac.effective_date}`);
});

// docs/ARCHITECTURE.md, the multi-route rule: an NDC whose package is not in the FDA NDC
// Directory may join a Part D name marked * on the route of FDA's record for the same product
// (part_d.route_from "fda_product"). Its panel entry says so plainly, names the route and FDA's
// product NDC as FDA writes it, and the FDA packages that list the NDC inside them.
const routeFromText = (r) => {
  const inner = r.part_d.inner_of;
  const within = inner.length ? `; FDA lists it as a unit inside ${inner.length === 1 ? 'its package' : 'its packages'} ${inner.length < 2 ? inner[0] : `${inner.slice(0, -1).join(', ')} and ${inner[inner.length - 1]}`}` : '';
  return `Route for the Part D match: ${r.part_d.route}. The FDA NDC Directory does not list this NDC as a package of its own${within}. Its route was taken from FDA’s record for the same product, product NDC ${r.part_d.product_ndc} (labeler and product code). ${r.part_d.brand_name} is a Part D name CMS marks with * (one average over several routes), which only NDCs on the route its NDCs share point at.`;
};
const routeFromRow =
  ['50268066211'].map((n) => linked.find((r) => r.ndc === n)).find((r) => r && r.part_d && r.part_d.route_from === 'fda_product') ||
  linked.find((r) => r.part_d && r.part_d.route_from === 'fda_product' && !summary(byName.get(r.name)).reference.missing);
test('an NDC whose * route came from FDA’s product record says so in the panel and names the route', async ({ page }) => {
  expect(routeFromRow, 'some row takes its * route from the FDA product record').toBeTruthy();
  expect(routeFromRow.identity).toBeNull();
  await open(page, PAGE + hashFor(routeFromRow.name));
  await openPanel(page);
  const li = page.locator(`#panel-body li#ndc-${routeFromRow.ndc}`);
  if (routeFromRow.ndc === '50268066211') {
    // FDA's product.txt writes this product NDC 50268-662 (5-3), not 50268-0662, and package.txt
    // prints 50268-662-11 inside package 50268-662-15 ('50 BLISTER PACK in 1 BOX (50268-662-15) /
    // 1 TABLET in 1 BLISTER PACK (50268-662-11)'), FDA NDC Directory file of this build.
    expect(routeFromRow.part_d.product_ndc).toBe('50268-662');
    expect(routeFromRow.part_d.inner_of).toEqual(['50268-662-15']);
  }
  await expect(li).toContainText('The FDA NDC Directory file used for this build does not list this NDC as a package of its own');
  await expect(li.locator('p.route-from')).toHaveText(routeFromText(routeFromRow));
  // The row's own Part D figure is shown, not "we don't know yet".
  await expect(li).toContainText(formatUnitPrice(routeFromRow.part_d.avg_per_unit.value));
  // NDCs of the same product with an FDA identity carry no such note.
  for (const r of byName.get(routeFromRow.name).rows.filter((x) => x.identity)) {
    await expect(page.locator(`#panel-body li#ndc-${r.ndc} p.route-from`)).toHaveCount(0);
  }
  // The Part D name's reason says how many of its NDCs took their route this way.
  await expect(page.locator('#panel-body')).toContainText('NDCs that point at this name');
});

// A route_from row whose NDC no FDA package description prints names no containing package.
const routeFromLoneRow = linked.find((r) => r.part_d && r.part_d.route_from === 'fda_product' && Array.isArray(r.part_d.inner_of) && r.part_d.inner_of.length === 0);
test('an NDC whose * route came from FDA’s product record, and that no FDA package lists inside it, names no package', async ({ page }) => {
  expect(routeFromLoneRow, 'some route_from row has no FDA package listing it inside').toBeTruthy();
  await open(page, PAGE + hashFor(routeFromLoneRow.name));
  await openPanel(page);
  const p = page.locator(`#panel-body li#ndc-${routeFromLoneRow.ndc} p.route-from`);
  await expect(p).toHaveText(routeFromText(routeFromLoneRow));
  await expect(p).not.toContainText('lists it as a unit inside');
});

// Review NUM-8: the FDA NDC Directory supplies names and package amounts, so its date and age
// are on the card, and it is labelled stale when it is.
test('the FDA NDC Directory line and its age are on the card; stale when old', async ({ page }) => {
  const fda = doc.sources.fda_ndc;
  const today = dayAfter(fda.as_of_date, SOURCE_INFO.fda_ndc.stale_after_days + 1);
  await open(page, PAGE, { today });
  const notes = page.locator('.notes');
  await expect(notes).toContainText(`FDA NDC Directory · ${fda.source_file} · as of ${fda.as_of_date} · retrieved ${fda.retrieved_date}`);
  const f = freshness(fda, SOURCE_INFO.fda_ndc, today);
  expect(f.stale).toBe(true);
  await expect(notes.locator('.fresh-stale', { hasText: 'FDA NDC Directory' })).toContainText(f.message);
  await expect(notes.locator('.fresh-stale', { hasText: 'FDA NDC Directory' }).locator('.chip-stale')).toHaveText('stale');
});

// INFRA-10: the chip beside the number itself, which no other test held, in each form of the figure.
test('a stale figure carries a visible stale chip beside the number: pack total, per-unit prices and Medicare', async ({ page }) => {
  const staleBeside = (figure) => page.locator('.fig-value', { has: page.locator(`[data-figure="${figure}"]`) }).locator('.chip-stale');
  // Fresh: no chip beside any of them.
  await open(page, PAGE, { today: doc.sources.nadac.as_of_date });
  await expect(page.locator('[data-figure="pharmacy"]')).toBeVisible();
  await expect(staleBeside('pharmacy')).toHaveCount(0);
  await expect(staleBeside('medicare')).toHaveCount(0);
  // NADAC past its limit, 15 days after its as-of date.
  const nadacStale = dayAfter(doc.sources.nadac.as_of_date, 15);
  expect(freshness(doc.sources.nadac, SOURCE_INFO.nadac, nadacStale).stale).toBe(true);
  await page.clock.setFixedTime(new Date(`${nadacStale}T12:00:00Z`));
  await page.goto(PAGE);
  await expect(staleBeside('pharmacy')).toBeVisible();
  await expect(staleBeside('pharmacy')).toHaveText('stale');
  await expect(staleBeside('medicare')).toHaveCount(0);
  // The per-unit form, on a product with no single pack total.
  await page.goto(PAGE + hashFor(mixedUnits));
  await expect(page.locator('[data-figure="pharmacy-unit"]')).toBeVisible();
  await expect(staleBeside('pharmacy-unit')).toBeVisible();
  await expect(staleBeside('pharmacy-unit')).toHaveText('stale');
  // Medicare past its limit: a day after the Part D data year's limit.
  const partd = doc.sources.partd;
  const reference = summary(byName.get(DEFAULT)).reference.range.min;
  const medicareStale = dayAfter(reference.period.split('/')[1], SOURCE_INFO.partd.stale_after_days + 1);
  expect(freshness(reference, SOURCE_INFO.partd, medicareStale).stale, partd.source_file).toBe(true);
  await page.clock.setFixedTime(new Date(`${medicareStale}T12:00:00Z`));
  await page.goto(PAGE);
  await expect(staleBeside('medicare')).toBeVisible();
  await expect(staleBeside('medicare')).toHaveText('stale');
});

// INFRA-10: esc() on the product name everywhere it is drawn. The name comes from the data file,
// and a built page would still have to run what a hostile one holds were esc() ever dropped.
test('a hostile product name creates no element in the title, search results, panel or report link', async ({ page }, info) => {
  const hostile = 'ZZHOSTILE <img src=x onerror="window.__xss=1"><script>window.__xss=2</script> 5 MG TABLET';
  const target = byName.get(DEFAULT).rows[0].ndc;
  const url = pageWithData(info, 'hostile-name.html', {
    mutate: (d) => {
      for (const r of d.rows) if (r.ndc === target) r.name = hostile;
      // The page's same-year and since-January blocks count a product's NDCs (decision 95). Moving one
      // NDC to a product of its own makes those counts wrong, so the showcase's blocks are taken out.
      for (const r of d.rows) {
        if (r.name !== hostile && r.name !== DEFAULT) continue;
        delete r.same_year;
        delete r.since_january;
      }
    },
  });
  await page.goto(url + hashFor(hostile));
  await expect(page.locator('html')).toHaveAttribute('data-ready', /.+/);
  await expect(page.locator('#card-title')).toHaveText(hostile);
  await page.locator('#q').fill('zzhostile');
  await expect(page.locator('#results button.result .result-name').first()).toHaveText(hostile);
  await openPanel(page);
  await expect(page.locator('#panel-body')).toBeVisible();
  const planted = await page.evaluate(() => ({
    xss: window.__xss,
    inCard: document.querySelectorAll('#card-title *, #card-title ~ * img[src="x"], .card img[src="x"]').length,
    inResults: document.querySelectorAll('#results .result-name *').length,
    anywhere: document.querySelectorAll('img[src="x"], img[onerror], script:not([type])').length - document.querySelectorAll('head script:not([type]), body > script:not([type])').length,
    title: document.title.includes('<img') ? 'text' : 'none',
  }));
  expect(planted.xss).toBeUndefined();
  expect(planted.inCard).toBe(0);
  expect(planted.inResults).toBe(0);
  expect(planted.anywhere).toBeLessThanOrEqual(0);
});

test('a #drug=…&qty=90 deep link opens that card at 90; quantity changes update it and are announced', async ({ page }) => {
  skipIfGone('ATORVASTATIN 20 MG TABLET');
  await open(page, PAGE + hashFor('ATORVASTATIN 20 MG TABLET', 90));
  await expect(page.locator('#card-title')).toHaveText('ATORVASTATIN 20 MG TABLET');
  await expect(page.locator('#qty')).toHaveValue('90');
  await expect(page.locator('.qty-chip[data-qty="90"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected('ATORVASTATIN 20 MG TABLET', 90).pharmacy);
  // Review DES-2: the quantity has a visible label and the unit in words.
  await expect(page.locator('.qty-label')).toBeVisible();
  await expect(page.locator('.qty-label')).toHaveText('Quantity');
  await expect(page.locator('#qty-unit')).toHaveText(summary(byName.get('ATORVASTATIN 20 MG TABLET')).unit_words.plural);
  await page.locator('.qty-chip[data-qty="30"]').click();
  const e30 = expected('ATORVASTATIN 20 MG TABLET', 30);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(e30.pharmacy);
  expect(new URL(page.url()).hash).toBe(hashFor('ATORVASTATIN 20 MG TABLET', 30));
  // Review A11Y-1: the change is announced in a status region.
  const status = page.locator('#card-status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toContainText(`average invoice price ${e30.pharmacy}`);
  await expect(status).toContainText(e30.medicare);
  await expect(status).toContainText(NOT_YOUR_PRICE.replace(/\.$/, ''));
  await page.locator('#qty').fill('45');
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected('ATORVASTATIN 20 MG TABLET', 45).pharmacy);
  await expect(page.locator('#qty')).toBeFocused();
  await page.locator('#qty').fill('');
  await expect(page.locator('.fig-pharmacy .why')).toHaveText('No quantity entered.');
});

// Decision 48: a kit priced per EA used to open at a pack total for 30 kits. It opens at 1, offers
// 1 / 2 / 3, and says why, naming FDA's form (in Sources and method). FX-01 (decision 63): 1 is a
// placeholder, so the card asks for the count on the label and withholds F4 and any multiple.
test('a kit priced per EA opens at 1 with 1, 2 and 3 to choose from, and says why', async ({ page }) => {
  const KIT = 'AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK)';
  skipIfGone(KIT);
  const dq = summary(byName.get(KIT)).default_quantity;
  expect([dq.qty, dq.form.oral_solid]).toEqual([1, false]);
  const seen = await open(page, PAGE);
  await page.locator('#q').fill('avonex');
  await page.locator('#results button.result').filter({ has: page.locator('.result-name', { hasText: KIT }) }).click();
  await expect(page.locator('#card-title')).toHaveText(KIT);
  await expect(page.locator('#qty')).toHaveValue('1');
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#drug=${KIT}&qty=1`);
  await expect(page.locator('.qty-chip')).toHaveText(['1', '2', '3']);
  await expect(page.locator('.qty-chip[data-qty="1"]')).toHaveAttribute('aria-pressed', 'true');
  const e1 = expected(KIT, 1);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(e1.pharmacy);
  expect(e1.s.quantity.placeholder).toBe(true);
  // FX-01's line is in "How the two compare" (decision 86), not over the figures.
  await expect(page.locator(`.spread [data-line="${e1.s.quantity.placeholder_key}"]`)).toHaveText(e1.s.quantity.placeholder_line);
  await expect(page.locator('.qty-placeholder')).toHaveCount(0);
  await expect(page.locator('.f4 .why')).toHaveText(e1.s.medicaid_fee.held_line);
  await expect(page.locator('[data-figure="f4"]')).toHaveText(say('value.unknown'));
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  expect(dq.reason).toContain('dosage form “KIT”');
  await openPanel(page);
  await expect(page.locator('#panel-body')).toContainText(dq.reason);
  await settledClick(page, page.locator('.qty-chip[data-qty="2"]'));
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(KIT, 2).pharmacy);
  await expect(page.locator('.qty-chip[data-qty="2"]')).toHaveAttribute('aria-pressed', 'true');
  expect(new URL(page.url()).hash).toBe(hashFor(KIT, 2));
  // An oral tablet keeps 30 / 60 / 90; its note is the short rule-30 one (qty.reason.rule30),
  // where stage 1 had none: 30 is a starting number, not the reader's prescription.
  await page.goto(PAGE + hashFor(DEFAULT));
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('.qty-chip')).toHaveText(['30', '60', '90']);
  const note = expected(DEFAULT, DEFAULT_QTY).s.quantity.note;
  expect(note.key).toBe('qty.reason.rule30');
  await expect(page.locator('.qty-note')).toHaveText(note.text);
  await seen.check();
});

// Decision 49: a sublingual tablet and a tablet with an outlier FDA listing open at 30 like any
// oral tablet, and the card says why under the quantity.
test('a sublingual tablet and a tablet with an outlier FDA listing open at 30, with the reason under the quantity', async ({ page }) => {
  skipIfGone('BUPRENORPHINE 8 MG TABLET SL', 'FEBUXOSTAT 40 MG TABLET');
  const seen = await open(page, PAGE);
  for (const [name, words] of [
    ['BUPRENORPHINE 8 MG TABLET SL', 'taken under the tongue'],
    ['FEBUXOSTAT 40 MG TABLET', 'looks like an error in the listing'],
  ]) {
    const dq = summary(byName.get(name)).default_quantity;
    expect([dq.qty, dq.form.oral_solid, dq.form.plain]).toEqual([30, true, false]);
    await page.goto(PAGE + hashFor(name));
    await expect(page.locator('#card-title')).toHaveText(name);
    await expect(page.locator('#qty')).toHaveValue('30');
    await expect(page.locator('.qty-chip')).toHaveText(['30', '60', '90']);
    const e = expected(name, 30);
    await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(e.pharmacy);
    // The short reason under the quantity (qty.reason.rule30); the long one is in the panel.
    await expect(page.locator('.qty-note')).toHaveText(e.s.quantity.note.text);
    expect(dq.reason).toContain(words);
    await openPanel(page);
    await expect(page.locator('#panel-body')).toContainText(dq.reason);
  }
  await seen.check();
});

test('an unknown drug in the link shows a clear message, not a crash', async ({ page }) => {
  const seen = await open(page, `${PAGE}#drug=NOT%20A%20DRUG&qty=30`);
  await expect(page.locator('#card-title')).toHaveText('No drug by that name');
  await expect(page.locator('#card')).toContainText('NOT A DRUG');
  await page.goto(`${PAGE}#qty=30`);
  await expect(page.locator('#card-title')).toHaveText('That link does not name a drug');
  await seen.check();
});

// Review NUM-7, APP-1, APP-2, DOC-5: the page checks the inline data against its sha256.
test('inline data that does not match its sha256 is refused', async ({ page }, info) => {
  const zeros = pageWithData(info, 'bad-sha.html', { descriptor: (d) => ({ ...d, sha256: '0'.repeat(64) }) });
  await open(page, zeros, { ready: 'error' });
  await expect(page.locator('#card-title')).toHaveText('The data did not load');
  await expect(page.locator('#card')).toContainText('does not match its recorded checksum');
  await expect(page.locator('[data-figure]')).toHaveCount(0);
  // Same length, one price changed, the recorded sha256 left as it was.
  const tampered = pageWithData(info, 'tampered.html', {
    descriptor: (d) => {
      const raw = zlib.inflateRawSync(Buffer.from(d.data, 'base64')).toString('utf8');
      // The first price in the data, one digit changed: no particular week's price.
      const changed = Buffer.from(raw.replace(/"\d*\.\d+/, (price) => price.slice(0, -1) + (price.endsWith('9') ? '8' : '9')), 'utf8');
      expect(changed.equals(Buffer.from(raw, 'utf8'))).toBe(false);
      expect(changed.length).toBe(d.json_bytes);
      return { ...d, data: zlib.deflateRawSync(changed).toString('base64') };
    },
  });
  await page.goto(tampered);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'error');
  await expect(page.locator('#card')).toContainText('does not match its recorded checksum');
  const noFormat = pageWithData(info, 'no-format.html', { descriptor: (d) => ({ ...d, format: 'something/else' }) });
  await page.goto(noFormat);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'error');
  await expect(page.locator('#card')).toContainText('not in the format this page reads');
});

// A browser without DecompressionStream, or (Chrome/Edge 80 to 102) one whose DecompressionStream
// has no 'deflate-raw' format and throws a TypeError, gets the same plain sentence.
test('a browser that cannot inflate deflate-raw is told so plainly', async ({ page }) => {
  for (const shim of [
    () => {
      const Real = window.DecompressionStream;
      window.DecompressionStream = function DecompressionStream(format) {
        if (format === 'deflate-raw') throw new TypeError(`Failed to construct 'DecompressionStream': Unsupported compression format: '${format}'`);
        return new Real(format);
      };
    },
    () => {
      delete window.DecompressionStream;
    },
  ]) {
    const ctx = await page.context().browser().newContext();
    const p = await ctx.newPage();
    await p.addInitScript(shim);
    await p.goto(PAGE);
    await expect(p.locator('html')).toHaveAttribute('data-ready', 'error');
    await expect(p.locator('#card-title')).toHaveText('The data did not load');
    await expect(p.locator('#card')).toContainText('This browser cannot unpack the inline data');
    await expect(p.locator('[data-figure]')).toHaveCount(0);
    await ctx.close();
  }
});

// Review APP-1 (security): a hostile source_url never becomes a live link.
test('a hostile source_url in the data is never rendered as a link', async ({ page }, info) => {
  skipIfGone('ATORVASTATIN 20 MG TABLET');
  const hostile = ['javascript:window.__xss="nadac"', 'JaVaScRiPt:window.__xss=1', 'data:text/html,<script>alert(1)</script>', '//evil.example/x'];
  const url = pageWithData(info, 'hostile.html', {
    mutate: (d) => {
      let i = 0;
      for (const r of d.rows) {
        if (r.name === 'ATORVASTATIN 20 MG TABLET') r.nadac.source_url = hostile[i++ % hostile.length];
        if (r.name === withGeneric && r.generic_nadac) r.generic_nadac.source_url = 'javascript:window.__xss="generic"';
      }
    },
  });
  for (const hash of [hashFor('ATORVASTATIN 20 MG TABLET', 'abc'), hashFor('ATORVASTATIN 20 MG TABLET', ''), hashFor(withGeneric)]) {
    await page.goto(url + hash);
    await expect(page.locator('html')).toHaveAttribute('data-ready', /.+/);
    await page.evaluate(() => {
      document.querySelector('#panel').open = true;
    });
    await expect(page.locator('#panel-body li.ndc').first(), hash).toBeAttached();
    // The help block's phone links (decision 79) come from core's table, not the data: only those,
    // inside #help and dialled as core gives them, are let through.
    const r = await page.evaluate(() =>
      [...document.querySelectorAll('a[href]')]
        .filter((a) => !(a.closest('#help') && /^tel:(?:\+1\d{10}|711)$/.test(a.getAttribute('href'))))
        .map((a) => a.getAttribute('href'))
        .filter((h) => !/^(https:\/\/|methodology\.html#|#|openbill\.html$|methodology\.html$|data\/drugs\.json$)/.test(h)),
    );
    expect(r, hash).toEqual([]);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  }
  await expect(page.locator('#panel-body')).toContainText('This record is not valid');
});

test('no horizontal scroll, with the panel open, with search results and at 200% text', async ({ page }, info) => {
  skipIfGone('ABILIFY ASIMTUFII 720 MG/2.4 ML');
  await open(page, PAGE + hashFor('ABILIFY ASIMTUFII 720 MG/2.4 ML'));
  const noScroll = async (what) => {
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw, `${what}: scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
  };
  await noScroll('Part B card');
  await openPanel(page);
  await noScroll('panel open');
  await page.locator('#q').fill('insulin');
  await expect(page.locator('#results button.result').first()).toBeVisible();
  await noScroll('search results');
  await page.goto(PAGE + hashFor(DEFAULT, DEFAULT_QTY, '12.00'));
  await expect(page.locator('.paid-sentence')).toBeVisible();
  await openPanel(page);
  await noScroll('default card with what you paid, panel open');
  // Review A11Y-3: at 200% text the state chip wraps below the multiple instead of overflowing.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await noScroll(`default card at 200% text (${info.project.name})`);
  await page.goto(PAGE + hashFor(extreme, 60));
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await noScroll('extreme card at 200% text');
});

test('every button, link, summary and input in the card and search is at least 44×44 CSS px', async ({ page }) => {
  await open(page, PAGE + hashFor(partB));
  await openPanel(page);
  await page.locator('#q').fill('granisetron');
  await expect(page.locator('#results button.result').first()).toBeVisible();
  const small = await page.evaluate(() => {
    const els = document.querySelectorAll('#card button, #card a, #card input, #card summary, .search button, .search input, .search a');
    const out = [];
    let n = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      n++;
      if (r.width < 44 - 0.01 || r.height < 44 - 0.01) out.push(`${el.tagName}.${el.className} "${(el.textContent || el.value || '').trim().slice(0, 30)}" ${r.width.toFixed(1)}×${r.height.toFixed(1)}`);
    }
    return { n, out };
  });
  expect(small.n).toBeGreaterThan(10);
  expect(small.out).toEqual([]);
});

// Review DES-4: the Source link keeps its 44px target without sitting below its label.
test('in the panel, each record’s Source link is level with its label', async ({ page }) => {
  await open(page, PAGE);
  await openPanel(page);
  const gap = await page.evaluate(() => {
    const dd = [...document.querySelectorAll('#panel-body .rec dd')].find((d) => d.querySelector('a'));
    const dt = dd.previousElementSibling;
    const text = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects()[0].bottom;
    };
    return Math.abs(text(dt) - text(dd.querySelector('a')));
  });
  expect(gap).toBeLessThanOrEqual(4);
});

test('inputs use at least 16px text', async ({ page }) => {
  await open(page, PAGE);
  for (const sel of ['#q', '#qty', '#paid']) {
    const px = await page.locator(sel).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px, sel).toBeGreaterThanOrEqual(16);
  }
});

// Review A11Y-3: the home link's accessible name includes its visible text.
test('the masthead link’s accessible name includes its visible words', async ({ page }) => {
  await open(page, PAGE);
  const stamp = page.locator('a.stamp');
  const visible = (await stamp.innerText()).replace(/\s+/g, ' ').trim().toLowerCase();
  const label = (await stamp.getAttribute('aria-label')).toLowerCase();
  expect(label).toContain(visible);
});

test('the colour scheme uses the matching tokens; the accent is only on the spread', async ({ page }, info) => {
  await open(page, PAGE);
  const dark = info.project.use.colorScheme === 'dark';
  const got = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    spread: getComputedStyle(document.querySelector('.multiple')).color,
    others: [...document.querySelectorAll('body *')].filter((el) => !el.closest('.multiple') && getComputedStyle(el).color === getComputedStyle(document.querySelector('.multiple')).color).length,
  }));
  expect(got.paper).toBe(dark ? '#121211' : '#fbfaf6');
  expect(got.bg).toBe(dark ? 'rgb(18, 18, 17)' : 'rgb(251, 250, 246)');
  expect(got.accent).toBe(dark ? '#ff8b7b' : '#b3261e');
  expect(got.spread).toBe(dark ? 'rgb(255, 139, 123)' : 'rgb(179, 38, 30)');
  expect(got.others).toBe(0);
});

test('methodology.html loads offline with an anchor for every rule', async ({ page }) => {
  const seen = await open(page, METHODOLOGY);
  await expect(page.locator('h1')).toBeVisible();
  for (const r of RULES) await expect(page.locator(`[id="${r.id}"]`), `#${r.id}`).toHaveCount(1);
  await expect(page.locator('body')).toContainText(EXTREME_HEADLINE);
  // Stand-alone links (the contents list, links alone in a table cell, the header and footer) are
  // controls and get 44×44 CSS px; links inside a sentence are text, as WCAG 2.5.8 treats them.
  const small = await page.evaluate(() => {
    const out = [];
    let n = 0;
    for (const el of document.querySelectorAll('.toc a, .doc td a, header a, footer a, button, summary, input')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      n++;
      if (r.width < 44 - 0.01 || r.height < 44 - 0.01) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" ${r.width.toFixed(1)}×${r.height.toFixed(1)}`);
    }
    return { n, out };
  });
  expect(small.n).toBeGreaterThan(10);
  expect(small.out).toEqual([]);
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw);
  await seen.check();
});

// ---------------------------------------------------------------------------------------------
// Phase 2 (docs/ARCHITECTURE.md): the estimate, "What were you charged?" and the page link. Stage 2
// replaced decision 39's cost-plus estimate with NADAC + the median Medicaid fee (F4, decision 61).

test('F4 shows the core’s estimate, its chip, formula, note and source lines; its record is in the panel', async ({ page }) => {
  const seen = await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const m = e.s.medicaid_fee;
  const n = e.s.nadac.min;
  const block = page.locator('.f4');
  await expect(block.locator('.f4-label')).toHaveText(say('label.f4'));
  await expect(block.locator('[data-figure="f4"]')).toHaveText(e.f4);
  expect(m.min.state).toBe('estimated');
  await expect(block.locator('.chip')).toHaveText('estimated');
  await expect(block.locator('.f4-formula')).toHaveText(e.f4Formula);
  expect(e.f4Formula).toBe(`${e.pharmacy} NADAC + ${m.fee.text} median Medicaid dispensing fee = ${e.f4}`);
  await expect(page.locator('.fig-pharmacy .arith')).toContainText(`${DEFAULT_QTY} × ${formatUnitPrice(n.value)}`);
  await expect(block.locator('.f4-note')).toHaveText(say('note.f4.hero'));
  await expect(block.locator('.prov')).toHaveText([`OpenBill calculation from NADAC eff. ${n.effective_date} (file of ${n.as_of_date})`, say('fresh.fees')]);
  // Owner decision 2026-10-18 and the house rule: never called a cash price (only "Not a cash
  // price"), and nothing is compared with the estimate. Since N2 (decision 85) the card's "What to
  // ask" asks the pharmacy for its own cash price: that question is the one use, and it names no figure.
  const cash = /(?<!not a )cash price/gi;
  const cardText = await page.locator('#card').innerText();
  const askText = await page.locator('#ask').innerText();
  expect(askText.match(cash)).toEqual(['cash price']);
  await expect(page.locator('#ask li[data-q="n2.q.cash"]')).toContainText('cash price');
  expect(cardText.match(cash)).toEqual(askText.match(cash));
  await expect(page.locator('.spread')).not.toContainText(e.f4);
  await expect(page.locator('.spread')).not.toContainText(/medicaid/i);
  await openPanel(page);
  const body = page.locator('#panel-body');
  await expect(body.locator('.rec-title', { hasText: say('panel.group.f4') })).toHaveCount(1);
  await expect(body).toContainText(m.min.reason);
  await expect(body.locator(`ul.rules a[href="${SITE_URL}methodology.html#medicaid-fee-estimate"]`)).toHaveCount(1);
  await expect(body.locator(`a[href="${SITE_URL}methodology.html#medicaid-fee-estimate"]`).first()).toBeVisible();
  // The quantity changes the estimate with the pack; the fee is added once.
  await page.locator('.qty-chip[data-qty="90"]').click();
  const e90 = expected(DEFAULT, 90);
  await expect(page.locator('[data-figure="f4"]')).toHaveText(e90.f4);
  await expect(page.locator('.f4-formula')).toHaveText(e90.f4Formula);
  await seen.check();
});

test('F4 is a range when NADAC varies, and "we don’t know yet" without a quantity', async ({ page }) => {
  await open(page, PAGE + hashFor(f4Range, 30));
  const e = expected(f4Range, 30);
  expect(e.f4).toContain(' – ');
  await expect(page.locator('[data-figure="f4"]')).toHaveText(e.f4);
  await expect(page.locator('.f4-formula')).toHaveText(e.f4Formula);
  await expect(page.locator('.f4-formula')).toContainText(' to ');
  await page.locator('#qty').fill('');
  await expect(page.locator('.f4')).toContainText(/we don.t know yet/i);
  await expect(page.locator('.f4 .why')).toHaveText('No quantity entered.');
  await expect(page.locator('.f4 .f4-amount')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// Stage 2's wording on the card (the wording spec of 2026-11-08, src/core/words.js).

// F1 (decision 58): what NADAC is, under the figure itself (note.nadac.hero) and in full in the notes.
test('the NADAC note is visible under the figure, and in full in the notes', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const hero = e.s.pack.notes.find((n) => n.key === 'note.nadac.hero');
  expect(hero, 'the core gives the NADAC hero note').toBeTruthy();
  await expect(page.locator('.fig-pharmacy .fig-note')).toHaveText(hero.text);
  await expect(page.locator('.fig-pharmacy .fig-note')).toBeVisible();
  for (const n of e.s.pack.notes.filter((x) => x.key !== 'note.nadac.hero')) await expect(page.locator('.notes')).toContainText(n.text);
  // The Part D figure's note the same way (note.partd.hero, then note.partd.full in the notes).
  const pd = e.s.reference.notes.find((n) => n.key === 'note.partd.hero');
  await expect(page.locator('.fig-medicare .fig-note')).toHaveText(pd.text);
  await expect(page.locator('.notes')).toContainText(e.s.reference.notes.find((n) => n.key === 'note.partd.full').text);
});

// F2 (decision 59): under every shown comparison, that no public file says who keeps the difference.
test('F2: the who-keeps line shows under the comparison, after the years', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  const keys = e.s.compare.lines.map((l) => l.key);
  expect(keys).toContain('compare.f2');
  expect(keys.indexOf('compare.f2')).toBeGreaterThan(keys.indexOf('compare.partd.years'));
  const f2 = page.locator('.spread [data-line="compare.f2"]');
  await expect(f2).toHaveText(say('compare.f2'));
  await expect(f2).toBeVisible();
  await expect(page.locator('.spread [data-line]')).toHaveText(e.s.compare.lines.map((l) => l.text));
});

// F3 (decision 60): a Medicare negotiated price leads the card, with no multiple; Part D's figure
// for the same product moves to Sources and method. The 2026 negotiated price holds for all of
// 2026, so the owner's sample figures are pinned while the data's file is a 2026 one.
test('F3: ELIQUIS 5 MG at 60 shows the negotiated price $248.70 with no multiple, and Part D’s $578.22 in the panel', async ({ page }) => {
  const NAME = 'ELIQUIS 5 MG TABLET';
  skipIfGone(NAME);
  const e = expected(NAME, 60);
  const ref = e.s.reference;
  test.skip(ref.kind !== 'mfp', `${NAME} has no negotiated price in force on ${TODAY}`);
  const seen = await open(page, PAGE + hashFor(NAME, 60));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  await expect(page.locator('.fig-medicare .fig-label')).toHaveText(e.medicareLabel);
  expect(e.medicareLabel).toBe(`Medicare negotiated price, ${TODAY.slice(0, 4)}`);
  await expect(page.locator('[data-figure="medicare"]')).toHaveText(e.medicare);
  expect(e.medicare).toBe('$248.70');
  await expect(page.locator('.fig-medicare .not-yours')).toHaveText(NOT_YOURS);
  // No multiple anywhere on the card front: "Not compared", with the reasons.
  expect(e.s.compare.shown).toBe(false);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  await expect(page.locator('#figures .multiple')).toHaveCount(0);
  for (const l of e.s.compare.lines) await expect(page.locator(`.spread [data-line="${l.key}"]`)).toHaveText(l.text);
  expect(e.s.compare.lines[0].key).toBe('compare.mfp.none');
  // Part D's figure is not on the card front; it is in the panel.
  const pd = ref.alternates.find((a) => a.kind === 'part_d');
  const pdPack = moneyRange(pd.pack.min, pd.pack.max);
  expect(pdPack).toBe('$578.22');
  await expect(page.locator('#figures')).not.toContainText(pdPack);
  await openPanel(page);
  await expect(page.locator('#panel-body')).toContainText(pdPack);
  await expect(page.locator('#panel-body .not-yours').first()).toHaveText(NOT_YOURS);
  // The panel's comparison says "Not compared", as the card does, and the unit price keeps CMS's
  // six places (stage 2 review F-K, F-J).
  await expect(page.locator('#panel-body')).toContainText(`${say('value.not_compared')}. ${say('compare.mfp.none')}`);
  await expect(page.locator('#panel-body')).not.toContainText(`${say('value.unknown')}. ${say('compare.mfp.none')}`);
  await expect(page.locator('#panel-body')).toContainText('$4.145072 per');
  await expect(page.locator('#panel-body')).not.toContainText('$4.14507 per');
  await expect(page.locator('#panel-body')).not.toContainText('file file');
  await seen.check();
});

// Decision 81 (review NUM-01): which negotiated price is in force is judged on the reader's own
// calendar date, not the UTC one. At 20:00 on 31 December in Chicago (02:00 on 1 January UTC) the
// card still shows 2026's price, with 2027's as a future price; at 05:00 on 1 January in Guam (19:00
// on 31 December UTC) it shows 2027's. Tradjenta, whose price starts on 2027-01-01, follows suit.
for (const [zone, instant, day] of [
  ['America/Chicago', '2026-12-31T20:00:00-06:00', '2026-12-31'],
  ['Pacific/Guam', '2027-01-01T05:00:00+10:00', '2027-01-01'],
]) {
  test.describe(`the negotiated price on the reader’s date, ${zone}`, () => {
    test.use({ timezoneId: zone });
    test(`at ${instant} the card judges the negotiated price on ${day}`, async ({ page }) => {
      const pairs = [['ELIQUIS 5 MG TABLET', 60], ['TRADJENTA 5 MG TABLET', 30]].filter(([n]) => byName.has(n));
      test.skip(!pairs.length, 'neither drug is in this data (decision 55)');
      const utcDay = new Date(instant).toISOString().slice(0, 10);
      expect(utcDay, 'the two calendars disagree at this instant').not.toBe(day);
      await page.clock.setFixedTime(new Date(instant));
      let differs = 0;
      for (const [n, q] of pairs) {
        const want = expected(n, q, { date: day });
        if (want.medicareLabel !== expected(n, q, { date: utcDay }).medicareLabel) differs += 1;
        await page.goto(PAGE + hashFor(n, q));
        await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
        await expect(page.locator('#card-title')).toHaveText(n);
        await expect(page.locator('.fig-medicare .fig-label')).toHaveText(want.medicareLabel);
        // Every future negotiated price is in the Medicare figure (review NUM-03), none among the notes.
        const future = want.s.reference.kind === 'mfp' ? want.s.mfp.notes.filter((x) => x.key === 'note.mfp.next' || x.key === 'note.mfp.later') : [];
        await expect(page.locator('.fig-medicare .fig-note-small')).toHaveText(future.map((x) => x.text));
        // Before a drug's first price starts, its later prices follow note.mfp.upcoming among the notes.
        const laterInNotes = want.s.reference.kind === 'mfp' ? 0 : want.s.mfp.notes.filter((x) => x.key === 'note.mfp.later').length;
        await expect(page.locator('#after .mfp-note').filter({ hasText: /^Medicare's negotiated price from / })).toHaveCount(laterInNotes);
      }
      expect(differs, 'the UTC date would have shown another price').toBeGreaterThan(0);
    });
  });
}

// The year turns with last year's NADAC file still the newest (decision 99): the Medicare block follows
// the calendar, and what follows the files keeps the files' own year. The since-January heading said
// "this year" on 2 January 2027, over prices of 2026.
test('the turn of the year, 31 December and 2 January: each day’s negotiated price or Part D figure, the file’s own year on the since-January line, and the ages of the files', async ({ page }) => {
  const names = ['ELIQUIS 5 MG TABLET', 'OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN', DEFAULT].filter((n) => byName.has(n));
  const asOf = doc.sources.nadac.as_of_date;
  const year = Number(asOf.slice(0, 4));
  let moved = 0;
  let seen = null;
  for (const day of [`${year}-12-31`, `${year + 1}-01-02`]) {
    for (const name of names) {
      const p = byName.get(name);
      const s = summarizeProduct(p.rows, defaultQuantity(p).qty, { ...coreOpts(), date: day });
      // Within a day this is one page following links, and so is the first card of the new day: a tab
      // left open past midnight reads the day again with the next address.
      await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
      if (!seen) seen = await open(page, PAGE + hashFor(name), { today: day });
      else await page.goto(PAGE + hashFor(name));
      await expect(page.locator('#card-title')).toHaveText(name);
      await expect(page.locator('.fig-medicare .fig-label')).toHaveText(s.reference.label);
      await expect(page.locator('[data-figure="medicare"]')).toHaveText(formatMoney(s.reference.pack.min.value));
      const since = page.locator('#figures .fig-since');
      await expect(since).toHaveCount(s.since_january ? 1 : 0);
      if (s.since_january) {
        await expect(since.locator('.fig-label')).toHaveText(`Average invoice price, ${year}`);
        await expect(since.locator('.since-line')).toContainText(s.since_january.text);
      }
      const sameYear = s.same_year && !s.same_year.missing && s.reference.kind === 'part_d';
      if (sameYear) await expect(page.locator('[data-figure="same-year"]').first()).toContainText(s.same_year.text);
      else await expect(page.locator('[data-figure="same-year"]')).toHaveCount(0);
      const age = freshness(doc.sources.nadac, SOURCE_INFO.nadac, day);
      await expect(page.locator('#after')).toContainText(age.message);
      expect(age.message).toContain(`${Math.round((Date.parse(day) - Date.parse(asOf)) / 86_400_000)} days old`);
      for (const w of [await page.locator('#figures').innerText(), await page.locator('#after').innerText()]) expect(w, `${name} on ${day}`).not.toMatch(/\b(this|last|next) year\b/i);
      const other = summarizeProduct(p.rows, defaultQuantity(p).qty, { ...coreOpts(), date: day.endsWith('12-31') ? `${year + 1}-01-02` : `${year}-12-31` });
      if (other.reference.label !== s.reference.label) moved += 1;
    }
  }
  await seen.check();
  expect(moved > 0 || !names.some((n) => byName.get(n).rows.some((r) => r.mfp)), 'the turn changes a Medicare block').toBe(true);
});

// Stage 2 review, behaviour F-A: "How to read a card" says what the spec's chip.* slots say (it used
// the stage 1 summaries), it explains "your number" too, and every chip on the card points at its
// entry with aria-describedby.
test('How to read a card: the chip meanings are the spec’s, and every chip on the card points at its entry', async ({ page }) => {
  await open(page, PAGE + hashFor(DEFAULT, 30, '12'));
  for (const s of ['filed', 'published', 'derived', 'estimated', 'yours', 'stale', 'out_of_date']) {
    const text = say(`chip.${s}`);
    const rest = text.slice(text.indexOf(': ') + 2);
    await expect(page.locator(`#legend-${s.replace(/_/g, '-')}`)).toContainText(rest.charAt(0).toUpperCase() + rest.slice(1));
  }
  const ids = await page.locator('#card .chip').evaluateAll((els) => els.map((e) => e.getAttribute('aria-describedby')));
  expect(ids.length).toBeGreaterThan(2);
  expect(ids.filter((id) => !id)).toEqual([]);
  for (const id of new Set(ids)) await expect(page.locator(`#${id}`)).toHaveCount(1);
  // J10/W08 (decision 86): NADAC and NDC are spelled out once, on the page, under the intro.
  await expect(page.locator('.howto .terms')).toHaveText(say('app.terms'));
  await expect(page.locator('.howto .intro + .terms')).toBeVisible();
  // Numbers review F-E: a calculated record's Effective row had a stray closing quote.
  await openPanel(page);
  await expect(page.locator('#panel-body')).toContainText('(the oldest of the inputs)');
  await expect(page.locator('#panel-body')).not.toContainText('inputs’)');
});

// FX-01 (decision 63): stage 1 read ADVAIR's 1-unit placeholder as a pack and set the reader's
// $400 against it. Now a placeholder shows no multiple, no estimate and no difference; a set
// quantity gives the dollar difference, and the reader's number is never a multiple (owner call 6).
test('FX-01: ADVAIR with paid=400 shows no multiple and no difference until a quantity is set', async ({ page }) => {
  // A quantity's start is known only at a quantity: summary() passes none, so ask at the default.
  const opensOnPlaceholder = (n) => summarizeProduct(byName.get(n).rows, summary(byName.get(n)).default_quantity.qty, coreOpts()).quantity.placeholder;
  const NAME = ['ADVAIR 250-50 DISKUS', 'ADVAIR 100-50 DISKUS', 'ADVAIR 500-50 DISKUS'].find((n) => byName.has(n) && opensOnPlaceholder(n));
  test.skip(!NAME, 'no ADVAIR DISKUS opens on a placeholder quantity in this data');
  const dq = summary(byName.get(NAME)).default_quantity;
  const e1 = expected(NAME, dq.qty);
  expect(e1.s.quantity.placeholder).toBe(true);
  const seen = await open(page, PAGE + hashFor(NAME, undefined, '400'));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  await expect(page.locator('#paid')).toHaveValue('400.00');
  const held = paidLadder('400', e1.s, genericRow(NAME, dq.qty));
  expect(held.held).toBe(true);
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(held));
  await expect(page.locator('.paid-sentence')).toHaveText(e1.s.quantity.placeholder_line);
  await expect(page.locator('#ladder')).toBeEmpty();
  await expect(page.locator('#card .chip-yours')).toHaveCount(0);
  await expect(page.locator(`.spread [data-line="${e1.s.quantity.placeholder_key}"]`)).toHaveText(e1.s.quantity.placeholder_line);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  await expect(page.locator('[data-figure="f4"]')).toHaveText(say('value.unknown'));
  await expect(page.locator('#figures .multiple')).toHaveCount(0);
  await expect(page.locator('.spread')).not.toContainText('×');
  await expect(page.locator('#paid-result')).not.toContainText(/×| times/);
  // A quantity from the label: the difference against the average invoice price, still no multiple.
  await page.locator('#qty').fill('60');
  const e60 = expected(NAME, 60, { set: true });
  const r = paidLadder('400', e60.s, genericRow(NAME, 60, true));
  expect(r.held).toBe(false);
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(r));
  await expect(page.locator('#ladder .ladder-row')).toHaveCount(r.rows.length);
  await expect(page.locator('.spread [data-line^="qty.placeholder"]')).toHaveCount(0);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(e60.spread);
  await expect(page.locator('[data-figure="f4"]')).toHaveText(e60.f4);
  await expect(page.locator('#paid-result')).not.toContainText(/×| times/);
  await seen.check();
});

// FX-02 (decision 64): a product whose FDA package holds fewer than 30 starts at that count.
test('FX-02: XOFLUZA opens at its FDA package count, 1', async ({ page }) => {
  const NAME = ['XOFLUZA 40 MG TABLET', 'XOFLUZA 80 MG TABLET'].find((n) => byName.has(n));
  test.skip(!NAME, 'XOFLUZA is not in this data (decision 55)');
  const dq = summary(byName.get(NAME)).default_quantity;
  expect(dq.qty).toBe(1);
  const e = expected(NAME, 1);
  expect(e.s.quantity.start).toBe('package');
  const seen = await open(page, PAGE + hashFor(NAME));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  await expect(page.locator('#qty')).toHaveValue('1');
  await expect(page.locator('#qty-kicker')).toHaveText(e.s.quantity.kicker);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(e.pharmacy);
  await expect(page.locator('[data-figure="f4"]')).toHaveText(e.f4);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(e.spread);
  if (e.s.quantity.note) await expect(page.locator('.qty-note')).toHaveText(e.s.quantity.note.text);
  expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#drug=${NAME}`);
  await seen.check();
});

// FX-09 (decision 67): a brand NADAC does not price leads, through FDA's names, to its generic,
// which opens as its own card under its own name.
test('FX-09: a brand alias search opens the generic’s card when it is chosen', async ({ page }) => {
  test.skip(!ALIAS_QUERY, 'no FX-09 brand reaches its generic through FDA’s names in this data (decision 55)');
  const screen = searchScreen(index, ALIAS_QUERY, { today: TODAY });
  const first = screen.results[0].product.name;
  await open(page, PAGE);
  await page.locator('#q').fill(ALIAS_QUERY);
  await expect(page.locator('.search')).toContainText(screen.lines[0].text);
  await page.locator('#results button.result').first().click();
  await expect(page.locator('#card-title')).toHaveText(first);
  expect(first.toLowerCase()).not.toContain(ALIAS_QUERY);
  const q = summary(byName.get(first)).default_quantity.qty;
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(first, q).pharmacy);
});

// The house rule: "Medicare's price is not your price." beside every Medicare figure, in every form
// (Part D, Part B, a negotiated price, per-unit prices), on the card, in the panel and in the status.
test('"Medicare’s price is not your price." sits beside every Medicare figure', async ({ page }) => {
  const names = [DEFAULT, partB, 'ELIQUIS 5 MG TABLET', mixedUnits].filter((n) => byName.has(n) && !summary(byName.get(n)).reference.missing);
  await open(page, PAGE);
  const kinds = new Set();
  for (const name of names) {
    await page.goto(PAGE + hashFor(name));
    await expect(page.locator('#card-title')).toHaveText(name);
    kinds.add(summary(byName.get(name)).reference.kind);
    // In the Medicare figure's own section, once, after the figure.
    const sec = page.locator('.fig-medicare');
    await expect(sec.locator('[data-figure="medicare"]')).toBeVisible();
    await expect(sec.locator('.not-yours')).toHaveText(NOT_YOURS);
    const after = await sec.evaluate((el) => {
      const kids = [...el.children];
      return kids.findIndex((k) => k.classList.contains('not-yours')) > kids.findIndex((k) => k.classList.contains('fig-value'));
    });
    expect(after, name).toBe(true);
    // Once per Medicare block: the figure's, and the name's Part D total's when the card shows one (N7).
    const total = partDTotal(byName.get(name).rows, doc.part_d_totals);
    await expect(page.locator('#figures .not-yours')).toHaveCount(total ? 2 : 1);
    if (total) await expect(page.locator('.fig-total .not-yours')).toHaveText(NOT_YOURS);
    await openPanel(page);
    await expect(page.locator('#panel-body .not-yours').first()).toHaveText(NOT_YOURS);
    await openPanel(page);
  }
  expect([...kinds].sort()).toEqual(expect.arrayContaining(['part_b', 'part_d']));
  // The status read out after a change carries the line with the figure.
  await page.goto(PAGE + hashFor(DEFAULT));
  await settledClick(page, page.locator('.qty-chip[data-qty="60"]'));
  await expect(page.locator('#card-status')).toContainText(`${expected(DEFAULT, 60).medicare}; ${NOT_YOUR_PRICE.replace(/\.$/, '')};`);
});

// Decision 59: a screen reader hears the multiple as words ("13.1 times"), never "13.1×".
test('screen-reader text says the multiple in words, "times", never "×"', async ({ page }) => {
  await open(page, PAGE);
  const e = expected(DEFAULT, DEFAULT_QTY);
  expect(e.s.compare.words).toMatch(/^\d[\d.,]* times$/);
  await expect(page.locator('.spread .multiple')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.spread .visually-hidden')).toHaveText(e.s.compare.words);
  const tree = await page.locator('#figures').ariaSnapshot();
  expect(tree).toContain(e.s.compare.words);
  expect(tree).not.toContain(e.s.compare.hero);
  expect(tree).not.toMatch(/\d×/);
  // The status region after a change says it in words too.
  await settledClick(page, page.locator('.qty-chip[data-qty="60"]'));
  const e60 = expected(DEFAULT, 60, { set: true });
  await expect(page.locator('#card-status')).toContainText(`compared, ${e60.s.compare.words}, estimated.`);
  await expect(page.locator('#card-status')).not.toContainText('×');
  // And in Sources and method, every multiple shown as a value is heard in words. A record's
  // reason keeps its working ("$1.54994 ÷ $0.11861 = 13.1×"), which is arithmetic (decision 59).
  await openPanel(page);
  await expect(page.locator('#panel-body li.ndc').first()).toBeVisible();
  const heard = await page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.getElementById('panel-body'), NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (el.closest('[aria-hidden="true"]')) continue;
      const dd = el.closest('dd');
      if (dd && dd.previousElementSibling && dd.previousElementSibling.textContent === 'Reason') continue;
      if (/\d×/.test(n.textContent)) out.push(n.textContent.slice(0, 100));
    }
    return out;
  });
  expect(heard).toEqual([]);
  await expect(page.locator('#panel-body .visually-hidden', { hasText: / times$/ }).first()).toBeAttached();
});

// N2 (decision 85): told a price. The amount joins the card's figures on the ladder; one sentence
// says the difference in dollars, in the live region; the rows are not read out on each change.
test('Told a price: a valid amount gives the core’s sentence and ladder, "your number" on its row, mirrored in the address, never sent', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.getByRole('textbox', { name: say('n2.field_label') });
  await expect(input).toHaveAttribute('id', 'paid');
  await expect(input).toHaveAttribute('autocomplete', 'off');
  await expect(input).toHaveValue('');
  await expect(page.locator('#paid-result')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('.paid-hint')).toContainText('OpenBill never sends or saves it');
  await expect(page.locator('.paid-hint')).toContainText('your browser’s history keeps it');
  // The same promise for the quantity, which the address keeps after # too (the spec: PAID_PRIVACY
  // extended to the quantity; decision 85).
  await expect(page.locator('.qty .qty-privacy')).toHaveText(PAID_PRIVACY);
  const s = expected(DEFAULT, DEFAULT_QTY).s;
  await input.fill('12');
  const r = paidLadder('12', s, null);
  expect(r.valid).toBe(true);
  expect(r.held).toBe(false);
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(r));
  // A dollar difference against the average invoice price, never a multiple (owner call 6).
  for (const l of r.lines) await expect(page.locator(`#paid-result [data-line="${l.key}"]`)).toHaveText(l.text);
  await expect(page.locator('#paid-result p')).toHaveCount(r.lines.length);
  await expect(page.locator('#paid-result')).not.toContainText(/×| times/);
  // The ladder: the core's rows in its order, the reader's tagged "your number" with no state chip.
  await expect(page.locator('#ladder .ladder-title')).toHaveText(r.title.text);
  await expect(page.locator('#ladder .ladder-row')).toHaveCount(r.rows.length);
  expect(await page.locator('#ladder .ladder-row').evaluateAll((els) => els.map((e) => e.dataset.row))).toEqual(r.rows.map((x) => x.id));
  for (const row of r.rows) {
    const li = page.locator(`#ladder .ladder-row[data-row="${row.id}"]`);
    await expect(li.locator('.ladder-label')).toHaveText(row.label);
    await expect(li.locator('.ladder-value')).toHaveText(row.text);
    if (row.chip === 'yours') {
      await expect(li.locator('.chip')).toHaveText(['your number']);
      await expect(li.locator('.chip-yours')).toHaveCount(1);
    } else await expect(li.locator('.chip')).toHaveText([STATE_INFO_LABEL(row.state)]);
    if (row.note) await expect(li.locator('.ladder-note')).toHaveText(row.note.text);
  }
  await expect(page.locator('#ladder [data-row="medicare"] .ladder-note')).toContainText(NOT_YOUR_PRICE);
  // Each figure's source keyed under the rows; what the card lacks, last.
  await expect(page.locator('#ladder .ladder-src')).toHaveCount(r.rows.filter((x) => x.records.length).length);
  await expect(page.locator('#ladder .ladder-missing li')).toHaveCount(r.missing.length);
  // Nothing on the ladder is told apart by colour: every row has the same colour and weight.
  const looks = await page.locator('#ladder .ladder-row').evaluateAll((els) => [...new Set(els.map((e) => `${getComputedStyle(e).color} ${getComputedStyle(e).backgroundColor} ${getComputedStyle(e.querySelector('.ladder-value')).fontWeight}`))]);
  expect(looks).toHaveLength(1);
  // Only the sentence is live: the ladder is outside every live region.
  expect(await page.locator('#ladder').evaluate((el) => Boolean(el.closest('[aria-live], [role="status"], [role="alert"]')))).toBe(false);
  await expect(input).toHaveAttribute('aria-invalid', 'false');
  await expect.poll(async () => (await hashParams(page)).get('paid')).toBe('12.00');
  expect((await hashParams(page)).get('drug')).toBe(DEFAULT);
  // A new quantity is a new pack: the comparison follows it and the address keeps both.
  await page.locator('.qty-chip[data-qty="60"]').click();
  const s60 = expected(DEFAULT, 60, { set: true }).s;
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(paidLadder('12', s60, null)));
  const params = await hashParams(page);
  expect([params.get('qty'), params.get('paid')]).toEqual(['60', '12.00']);
  // The reader's number goes nowhere else: not into the report link or the page link, not into storage.
  const report = new URL(await page.locator('#report').getAttribute('href'));
  expect([...report.searchParams.keys()]).not.toContain('paid');
  for (const v of report.searchParams.values()) expect(v).not.toMatch(/12\.00|your number/);
  await expect(page.locator('#ask')).not.toContainText('12.00');
  if (await page.locator('#share').count()) expect(await page.locator('#share').getAttribute('href')).not.toMatch(/paid|#|\?/);
  const stored = await page.evaluate(() => {
    try {
      return [localStorage.length, sessionStorage.length, document.cookie];
    } catch {
      return [0, 0, ''];
    }
  });
  expect(stored).toEqual([0, 0, '']);
  // Clearing the box clears the result and the address.
  await input.fill('');
  await expect(page.locator('#paid-result')).toBeEmpty();
  await expect(page.locator('#ladder')).toBeEmpty();
  await expect.poll(async () => (await hashParams(page)).has('paid')).toBe(false);
  await seen.check();
});

test('Told a price: LIPITOR 20 MG at 30 and $587.00, the generic’s figure first, and the sentence names both', async ({ page }) => {
  const NAME = 'LIPITOR 20 MG TABLET';
  skipIfGone(NAME);
  const seen = await open(page, PAGE + hashFor(NAME, 30, '587.00'));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  const s = expected(NAME, 30).s;
  const g = genericRow(NAME, 30);
  const r = paidLadder('587.00', s, g);
  expect(r.sentence.key).toBe('n2.ladder');
  await expect(page.locator('.paid-sentence')).toHaveText(r.sentence.text);
  await expect(page.locator('#paid-result [data-line="paid.check_rule"]')).toHaveText(r.check_rule.text);
  expect(await page.locator('#ladder .ladder-row').evaluateAll((els) => els.map((e) => e.dataset.row))).toEqual(r.rows.map((x) => x.id));
  await expect(page.locator('#ladder .ladder-row').first()).toHaveAttribute('data-row', 'generic');
  await expect(page.locator('#ladder [data-row="yours"] .ladder-value')).toHaveText('$587.00');
  // Insurance, coupons and discounts: right under the rows, outside the live region, and within one
  // screen of the sentence, so the ladder never reads as a verdict (decision 89, H3).
  expect(r.context.text).toBe(say('n2.context'));
  const context = page.locator('#ladder .paid-context');
  await expect(context).toHaveText(r.context.text);
  await expect(page.locator('#paid-result')).not.toContainText(r.context.text);
  const at = await page.evaluate(() => {
    const sentence = document.querySelector('#paid-result .paid-sentence').getBoundingClientRect();
    const line = document.querySelector('#ladder .paid-context');
    return {
      span: line.getBoundingClientRect().bottom - sentence.top,
      h: window.innerHeight,
      afterRows: line.previousElementSibling.classList.contains('ladder-rows'),
      live: Boolean(line.closest('[aria-live]')),
    };
  });
  expect(at.afterRows, 'right under the rows').toBe(true);
  expect(at.live, 'not read out on each change').toBe(false);
  expect(at.span, `from the sentence to the line: ${at.span}px`).toBeLessThanOrEqual(at.h);
  await seen.check();
});

// The ladder holds back on a reading of the live region: typing writes it once, after the pause.
test('Told a price: the live region is written once per amount; the field is reachable from "Told a price?" by the kicker', async ({ page }, info) => {
  const seen = await open(page, PAGE);
  const told = page.locator('#told');
  await expect(told).toHaveText(say('n2.told'));
  // On a phone the link shares the kicker's line, so it adds no height above the figures.
  if (info.project.name.includes('mobile')) {
    const same = await page.evaluate(() => {
      const k = document.getElementById('qty-kicker').getClientRects();
      const t = document.getElementById('told').getClientRects();
      return [k.length, t.length, Math.abs(k[k.length - 1].top - t[0].top) < 20];
    });
    expect(same).toEqual([1, 1, true]);
  }
  const before = page.url();
  await told.click();
  await expect(page.locator('#paid')).toBeFocused();
  await expect(page.locator('#paid')).toBeInViewport();
  expect(page.url(), 'the link does not change the address').toBe(before);
  await page.evaluate(() => {
    window.__writes = 0;
    new MutationObserver((list) => {
      window.__writes += list.filter((m) => m.type === 'childList').length;
    }).observe(document.getElementById('paid-result'), { childList: true, subtree: true, characterData: true });
  });
  await page.locator('#paid').pressSequentially('25', { delay: 30 });
  await expect(page.locator('.paid-sentence')).toBeVisible();
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.__writes)).toBe(1);
  await seen.check();
});

test('What to ask: on every card, open, with the core’s questions; copy puts the drug, quantity, questions and date on the clipboard, never the amount', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });
  });
  const NAME = ['LIPITOR 20 MG TABLET', DEFAULT].find((n) => byName.has(n));
  const seen = await open(page, PAGE + hashFor(NAME, 30, '587.00'));
  const s = expected(NAME, 30).s;
  const a = askAtCounter(s, genericRow(NAME, 30), { insulin: false });
  const ask = page.locator('#ask');
  await expect(ask).toBeVisible();
  expect(await ask.evaluate((el) => Boolean(el.closest('details')))).toBe(false);
  await expect(ask.locator('h3')).toHaveText(say('n2.heading'));
  await expect(ask.locator('.ask-context')).toHaveText(say('n2.context'));
  await expect(ask.locator('.ask-list li')).toHaveText(a.questions.map((q) => q.text));
  await expect(ask.locator('.ask-note')).toHaveText(say('n2.not_advice'));
  // It follows the field directly.
  expect(await page.evaluate(() => document.querySelector('section.paid').nextElementSibling.id)).toBe('ask');
  const copy = page.locator('#ask-copy');
  await expect(copy).toHaveText(say('n2.copy'));
  const box = await copy.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44 - 0.01);
  const canShare = await page.evaluate(() => typeof navigator.share === 'function');
  await expect(page.locator('#ask-share')).toHaveCount(canShare ? 1 : 0);
  await copy.click();
  await expect(page.locator('#ask-status')).toHaveText(say('n2.copied'));
  const copied = await page.evaluate(() => window.__copied);
  expect(copied).toBe(a.copy);
  expect(copied).toContain(NAME);
  expect(copied).toContain(s.quantity.vars.qty_phrase);
  expect(copied).toContain(doc.sources.nadac.as_of_date);
  expect(copied).not.toMatch(/587/);
  await seen.check();
});

test('What to ask: with no navigator.clipboard the older copy command is used, and a refusal says how to copy by hand', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    window.__copied = null;
    window.__refuse = false;
    document.execCommand = (cmd) => {
      const buf = document.querySelector('textarea.copy-buffer');
      if (cmd !== 'copy' || !buf || window.__refuse) return false;
      window.__copied = buf.value.slice(buf.selectionStart, buf.selectionEnd);
      return true;
    };
  });
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY, '12'));
  const a = askAtCounter(expected(DEFAULT, DEFAULT_QTY).s, null, { insulin: false });
  // From the keyboard, so the button has focus in every engine (a click does not focus a button in
  // WebKit): the copy selects a hidden textarea, and focus must come back to the button after it.
  await page.locator('#ask-copy').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#ask-status')).toHaveText(say('n2.copied'));
  expect(await page.evaluate(() => window.__copied)).toBe(a.copy);
  await expect(page.locator('textarea.copy-buffer')).toHaveCount(0);
  await expect(page.locator('#ask-copy')).toBeFocused();
  await page.evaluate(() => {
    window.__refuse = true;
  });
  await page.locator('#ask-copy').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#ask-status')).toHaveText(say('n2.copy_failed'));
  await seen.check();
});

// ---------------------------------------------------------------------------------------------
// N8 (decision 87): "Use this number". A 44px control in the card's foot, after "Shareable page"
// and "Wrong? Tell us", opens core's citeNumber() for the card: the sentences, what they show and
// do not show, a dated link, a footnote, an APA reference and a BibTeX entry, each with a copy
// button on the one copy path "What to ask" uses, and the government's own records as plain links
// the page never requests. A dated link (&asof=) says whether this page holds the file it names.

/** What "Use this number" should show for a card: core's, with the page's build and the product's page. */
async function citeFor(page, name, qty, set = false) {
  const build = JSON.parse(await page.locator('#openbill-build').textContent()).build_id;
  const slug = siteSlugs(products.map((p) => p.name)).get(name);
  return citeNumber(summarizeProduct(byName.get(name).rows, qty, coreOpts({ set })), { build_id: build, page_url: `${SITE_URL}drug/${slug}/` });
}

const CITE_CARDS = [
  [DEFAULT, DEFAULT_QTY],
  ['ELIQUIS 5 MG TABLET', 60],
];

for (const [NAME, QTY] of CITE_CARDS) {
  test(`Use this number, ${NAME} × ${QTY}: a 44px control in the card's foot; core's sentences, claims, citations and links; nothing requested`, async ({ page }) => {
    skipIfGone(NAME);
    const seen = await open(page, PAGE + hashFor(NAME, QTY));
    const x = await citeFor(page, NAME, QTY);
    const s = expected(NAME, QTY).s;
    const cite = page.locator('#cite');
    const summaryEl = cite.locator('> summary');
    await expect(cite).toHaveJSProperty('open', false);
    await expect(summaryEl).toHaveText(say('cite.summary'));
    // Built when it opens, as Sources and method is.
    expect(await page.locator('#cite-body').innerHTML()).toBe('');
    // In the card's foot: after "Wrong? Tell us", before Sources and method, in reading order.
    const order = await page.evaluate(() => {
      const [r, c, p] = ['report', 'cite', 'panel'].map((id) => document.getElementById(id));
      const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return c.parentElement.classList.contains('card-foot') && r.parentElement === c.parentElement && follows(r, c) && follows(c, p);
    });
    expect(order).toBe(true);
    expect((await summaryEl.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
    await settledClick(page, summaryEl);
    await expect(cite).toHaveJSProperty('open', true);
    const body = page.locator('#cite-body');
    await expect(body.locator('.cite-intro')).toHaveText(x.intro);
    await expect(page.locator('#cite-quote p')).toHaveText(x.quote.lines.map((l) => l.text));
    await expect(body.locator('.cite-can li')).toHaveText(x.can.map((l) => l.text));
    await expect(body.locator('.cite-cannot li')).toHaveText(x.cannot.map((l) => l.text.replace(/<\/?strong>/g, '')));
    await expect(body.locator('.cite-cannot li strong')).toHaveText(x.cannot.map((l) => strongParts(l.text)[0].text));
    await expect(page.locator('#cite-link')).toHaveText(x.link.url);
    await expect(page.locator('#cite-footnote')).toHaveText(x.footnote);
    await expect(page.locator('#cite-apa')).toHaveText(x.apa);
    expect(await page.locator('#cite-bibtex').textContent()).toBe(x.bibtex);
    const buttons = body.locator('button.cite-copy');
    await expect(buttons).toHaveText([0, 1, 2, 3, 4].map((i) => say('cite.copy', undefined, i)));
    for (const b of await buttons.all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44 - 0.01);
    // Check it yourself: plain links to the government's records, opened only by the reader.
    const links = body.locator('.cite-checks a');
    await expect(links).toHaveText(x.checks.map((c) => c.text));
    for (const [i, c] of x.checks.entries()) {
      await expect(links.nth(i)).toHaveAttribute('href', c.href);
      await expect(links.nth(i)).toHaveAttribute('target', '_blank');
      await expect(links.nth(i)).toHaveAttribute('rel', /noopener/);
    }
    await expect(body.locator('.cite-says')).toHaveText(x.checks.map((c) => c.says));
    expect(x.checks.map((c) => c.kind)).toEqual(expect.arrayContaining(['nadac', 'fda']));
    await expect(body.locator(`a[href="${SITE_URL}methodology.html#use-this-number"]`)).toHaveText(say('cite.method'));
    // The figures the card shows, with their state and file date; a multiple only where the card shows
    // one; Medicare's price is not your price wherever a Medicare figure is.
    const quote = x.quote.text;
    expect(quote).toMatch(new RegExp(`\\((filed|published|derived|estimated); CMS NADAC file of ${nadacFileDate(s)}, effective \\d{4}-\\d{2}-\\d{2}`));
    if (!s.reference.missing) expect(await body.textContent()).toContain(NOT_YOUR_PRICE);
    if (s.compare.form === 'plain' && s.compare.shown) expect(quote).toContain(s.compare.lines[0].text);
    else expect(await body.textContent()).not.toMatch(/\d times\b|×/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scrolling').toBe(true);
    // A new quantity rebuilds it while it is open; the dated link follows.
    await page.locator('#qty').fill('90');
    const at90 = await citeFor(page, NAME, 90, true);
    await expect(page.locator('#cite-link')).toHaveText(at90.link.url);
    await expect(page.locator('#cite-quote p').first()).toHaveText(at90.quote.lines[0].text);
    await seen.check();
  });
}

test('Use this number: each copy button copies its own text and says which; the copies never carry the amount', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } });
  });
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY, '587.00'));
  const x = await citeFor(page, DEFAULT, DEFAULT_QTY);
  await settledClick(page, page.locator('#cite > summary'));
  const want = [x.quote.text, x.link.url, x.footnote, x.apa, x.bibtex];
  const buttons = page.locator('#cite-body button.cite-copy');
  for (let i = 0; i < want.length; i++) {
    await buttons.nth(i).click();
    await expect(page.locator('#cite-status')).toHaveText(say('cite.copied', undefined, i));
  }
  expect(await page.evaluate(() => window.__copied)).toEqual(want);
  for (const t of want) expect(t).not.toMatch(/587/);
  await seen.check();
});

test('Use this number: a clipboard that refuses falls back to the older copy command, as "What to ask" does; a refusal of both says how to copy by hand', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = null;
    window.__refuse = false;
    window.__asked = 0;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          window.__asked += 1;
          throw new DOMException('Write permission denied.', 'NotAllowedError');
        },
      },
    });
    document.execCommand = (cmd) => {
      const buf = document.querySelector('textarea.copy-buffer');
      if (cmd !== 'copy' || !buf || window.__refuse) return false;
      window.__copied = buf.value.slice(buf.selectionStart, buf.selectionEnd);
      return true;
    };
  });
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY));
  const x = await citeFor(page, DEFAULT, DEFAULT_QTY);
  await settledClick(page, page.locator('#cite > summary'));
  // From the keyboard, so the button has focus in every engine; focus comes back to it after the copy.
  const bib = page.locator('#cite-body button.cite-copy[data-copy="bibtex"]');
  await bib.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cite-status')).toHaveText(say('cite.copied', undefined, 4));
  expect(await page.evaluate(() => window.__copied)).toBe(x.bibtex);
  await expect(page.locator('textarea.copy-buffer')).toHaveCount(0);
  await expect(bib).toBeFocused();
  // "What to ask" takes the same path: the clipboard first, then the older command.
  await page.locator('#ask-copy').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#ask-status')).toHaveText(say('n2.copied'));
  expect(await page.evaluate(() => window.__copied)).toBe(askAtCounter(expected(DEFAULT, DEFAULT_QTY).s, null, { insulin: false }).copy);
  expect(await page.evaluate(() => window.__asked)).toBe(2);
  await page.evaluate(() => {
    window.__refuse = true;
  });
  await bib.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cite-status')).toHaveText(say('cite.copy_failed'));
  await seen.check();
});

/**
 * BLL-2 (decision 89): a dated link's note comes after the figures, so on a phone the first figure,
 * the Medicare figure and "Medicare's price is not your price." keep the first screen (decision 70).
 * "Your NDC" (id your-ndc) does the same since decision 90.
 */
async function foldWithNote(page, info, id = 'asof') {
  const box = await page.evaluate((noteId) => {
    const bottom = (sel) => {
      const el = document.querySelector(sel);
      return el ? el.getBoundingClientRect().bottom + window.scrollY : null;
    };
    return {
      h: window.innerHeight,
      hero: bottom('[data-figure="pharmacy"]') ?? bottom('[data-figure="pharmacy-unit"]'),
      medicare: bottom('[data-figure="medicare"]') ?? bottom('.fig-medicare .unknown'),
      notYours: bottom('.fig-medicare .not-yours'),
      after: Boolean(document.getElementById('figures').compareDocumentPosition(document.getElementById(noteId)) & Node.DOCUMENT_POSITION_FOLLOWING),
    };
  }, id);
  expect(box.after, 'the note comes after the figures').toBe(true);
  if (!info.project.name.includes('mobile')) return;
  for (const k of ['hero', 'medicare', 'notYours']) expect(box[k], `${k} ends at ${box[k]}`).toBeLessThanOrEqual(box.h);
}

test('a dated link naming the file this page holds: it says so after the figures, which are the ones cited; the address keeps the date', async ({ page }, info) => {
  const s = expected(DEFAULT, DEFAULT_QTY).s;
  const held = nadacFileDate(s);
  const v = asofView(s, held);
  expect(v.kind).toBe('same');
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY) + `&asof=${held}`);
  const note = page.locator('#asof');
  await expect(note).toHaveAttribute('role', 'note');
  await expect(note.locator('p')).toHaveText(v.lines.map((l) => l.text));
  await expect(note.locator('a')).toHaveCount(0);
  await foldWithNote(page, info);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(DEFAULT, DEFAULT_QTY).pharmacy);
  expect((await hashParams(page)).get('asof')).toBe(held);
  // The card's own dated link is this address.
  const x = await citeFor(page, DEFAULT, DEFAULT_QTY);
  expect(new URL(page.url()).hash).toBe(x.link.url.slice(SITE_URL.length));
  await seen.check();
});

test('a dated link naming another NADAC file: both dates, "We don’t know yet what this file said." and that file’s record; setting a quantity takes it away', async ({ page }, info) => {
  const s = expected(DEFAULT, DEFAULT_QTY).s;
  const held = nadacFileDate(s);
  const older = dayAfter(held, -7);
  const v = asofView(s, older);
  expect(v.kind).toBe('differs');
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY) + `&asof=${older}`);
  const note = page.locator('#asof');
  await expect(note.locator('p')).toHaveText([...v.lines.map((l) => l.text), v.link.text]);
  await expect(note).toContainText(older);
  await expect(note).toContainText(held);
  await expect(note).toContainText(say('cite.asof.unknown'));
  const a = note.locator('a');
  await expect(a).toHaveAttribute('href', v.link.href);
  expect(new URL(v.link.href).host).toBe('data.medicaid.gov');
  expect(new URL(v.link.href).searchParams.get('conditions[1][value]')).toBe(older);
  await expect(a).toHaveAttribute('target', '_blank');
  await expect(a).toHaveAttribute('rel', /noopener/);
  await foldWithNote(page, info);
  // The figures are this page's file's, never a figure worked out for the other.
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(DEFAULT, DEFAULT_QTY).pharmacy);
  expect((await hashParams(page)).get('asof')).toBe(older);
  // The reader sets a quantity: the note was about the figures the link cited, so it goes, and so
  // does the date in the address.
  await page.locator('#qty').fill('60');
  await expect(note).toHaveCount(0);
  await expect.poll(async () => (await hashParams(page)).get('qty')).toBe('60');
  expect((await hashParams(page)).has('asof')).toBe(false);
  await seen.check();
});

// Stage 3's open issue (decision 90): "Your NDC" above the figures pushed the showcase's
// "Medicare's price is not your price." to about 805 px on a 360×780 phone.
test('the showcase opened with &ndc=: "Your NDC" after the figures, and the first screen keeps the figures and the not-your-price line', async ({ page }, info) => {
  const row = byName.get(DEFAULT).rows.find((r) => r.identity) || byName.get(DEFAULT).rows[0];
  const seen = await open(page, `${PAGE}${hashFor(DEFAULT, DEFAULT_QTY)}&ndc=${row.ndc}`);
  const note = page.locator('#your-ndc');
  await expect(note).toContainText(`Your NDC: ${formatNdc(row.ndc)}`);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(DEFAULT, DEFAULT_QTY).pharmacy);
  await foldWithNote(page, info, 'your-ndc');
  expect(await page.evaluate(() => document.getElementById('figures').nextElementSibling.id)).toBe('your-ndc');
  // An NDC that is not this drug's is said after the figures too.
  await followHash(page, `${hashFor(DEFAULT, DEFAULT_QTY)}&ndc=${byName.get(METFORMIN).rows[0].ndc}`);
  await expect(note).toHaveText(`NDC ${formatNdc(byName.get(METFORMIN).rows[0].ndc)} in this link is not a package of this drug, so it was left out.`);
  await foldWithNote(page, info, 'your-ndc');
  await seen.check();
});

test('a dated link whose date is not a date: left out of the address, said back as text, never as markup', async ({ page }) => {
  const s = expected(DEFAULT, DEFAULT_QTY).s;
  const bad = '<b>yesterday</b>';
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY) + `&asof=${encodeURIComponent(bad)}`);
  const note = page.locator('#asof');
  await expect(note).toHaveText(asofView(s, bad).lines[0].text);
  await expect(note).toContainText(bad);
  await expect(note.locator('b')).toHaveCount(0);
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(DEFAULT, DEFAULT_QTY).pharmacy);
  expect((await hashParams(page)).has('asof')).toBe(false);
  expect((await hashParams(page)).get('qty')).toBe(String(DEFAULT_QTY));
  await seen.check();
});

// J17 (decision 86): other strengths, forms and brands on the card, closed after the quantity, in
// the drug pages' order (siblings() in core). A link keeps a quantity the reader set, and only to a
// product priced in the same unit; a starting quantity is never carried. An amount the reader typed
// is never carried: it was quoted for this product (decision 89, H4), and the other card calls the
// carried quantity the reader's, not "our starting number".
test('Other strengths, forms and brands: closed after the quantity, core’s list, and a quantity you set carried within one unit, never an amount', async ({ page }) => {
  const NAME = 'METFORMIN HCL 500 MG TABLET';
  const OTHER = 'METFORMIN HCL 1,000 MG TABLET';
  test.skip(!byName.has(NAME) || !byName.has(OTHER), 'metformin 500 or 1,000 mg is not in this data');
  const sibs = siblings(byName.get(NAME), products);
  const shown = sibs.slice(0, SIBLING_LIMIT - 1);
  expect(shown.map((p) => p.name)).toContain(OTHER);
  const unitOf = (p) => (p.rows.every((r) => r.unit === p.rows[0].unit) ? p.rows[0].unit : null);
  expect(shown.some((p) => unitOf(p) !== 'EA'), 'a sibling in another unit, to check it carries nothing').toBe(true);
  const seen = await open(page, PAGE + hashFor(NAME, '30'));
  await expect(page.locator('#card-title')).toHaveText(NAME);
  const others = page.locator('#others');
  expect(await page.evaluate(() => document.querySelector('.qty').nextElementSibling.id)).toBe('others');
  expect(await others.evaluate((el) => el.open)).toBe(false);
  await expect(others.locator('summary')).toHaveText(say('others.summary', { n: formatCount(sibs.length) }));
  const hrefs = () => others.locator('.others-list a').evaluateAll((els) => els.map((a) => [a.dataset.other, a.getAttribute('href')]));
  // The starting 30 is the card's own, not the reader's: every link opens the other card at its start.
  expect(await hrefs()).toEqual(shown.map((p) => [p.name, hashFor(p.name)]));
  await others.locator('summary').click();
  await expect(others.locator('.others-list a')).toHaveText(shown.map((p) => p.name));
  await expect(others.locator('.others-intro')).toHaveText(`${say('others.intro')} ${say('others.keeps', { unit_word: 'tablet' })}`);
  for (const h of await others.locator('.others-list a').evaluateAll((els) => els.map((a) => a.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44 - 0.01);
  // A quantity the reader sets follows into the links, and the list stays open; an amount does not.
  await page.locator('#qty').fill('90');
  const want = shown.map((p) => [p.name, unitOf(p) === 'EA' ? hashFor(p.name, '90') : hashFor(p.name)]);
  await expect.poll(hrefs).toEqual(want);
  await page.locator('#paid').fill('87');
  await expect.poll(async () => (await hashParams(page)).get('paid')).toBe('87.00');
  expect(await hrefs()).toEqual(want);
  expect(await others.evaluate((el) => el.open)).toBe(true);
  await others.locator(`a[data-other="${OTHER}"]`).click();
  await expect(page.locator('#card-title')).toHaveText(OTHER);
  await expect(page.locator('#qty')).toHaveValue('90');
  await expect(page.locator('#paid')).toHaveValue('');
  await expect(page.locator('.paid-sentence')).toHaveCount(0);
  expect((await hashParams(page)).has('paid')).toBe(false);
  await seen.check();
});

// H4 (decision 89): the finding's case. The reader taps 30 on the showcase and types $12; the link to
// ABILIFY carries the 30 and not the $12, and ABILIFY's card says "For the 30 tablets you set", not
// "our starting number" with a check on the 30 the reader chose. The same address opened anew is the
// card's own start.
test('Other strengths: a starting number the reader chose stays theirs on the card the link opens; their amount stays behind', async ({ page }) => {
  const OTHER = 'ABILIFY 10 MG TABLET';
  skipIfGone(DEFAULT, OTHER);
  test.skip(!siblings(byName.get(DEFAULT), products).slice(0, SIBLING_LIMIT - 1).some((p) => p.name === OTHER), `${OTHER} is not among the showcase's other strengths in this data`);
  const mine = expected(OTHER, String(DEFAULT_QTY), { set: true }).s.quantity;
  const start = expected(OTHER, String(DEFAULT_QTY)).s.quantity;
  expect(mine.start).toBe('reader');
  expect(start.start).not.toBe('reader');
  const seen = await open(page, PAGE + hashFor(DEFAULT));
  await page.locator(`.qty-chip[data-qty="${DEFAULT_QTY}"]`).click();
  await page.locator('#paid').fill('12');
  await expect.poll(async () => (await hashParams(page)).get('paid')).toBe('12.00');
  await page.locator('#others summary').click();
  const link = page.locator(`#others a[data-other="${OTHER}"]`);
  await expect(link).toHaveAttribute('href', hashFor(OTHER, DEFAULT_QTY));
  await link.click();
  await expect(page.locator('#card-title')).toHaveText(OTHER);
  await expect(page.locator('#qty-kicker')).toHaveText(mine.kicker);
  await expect(page.locator('#paid')).toHaveValue('');
  await expect(page.locator('#ladder')).toBeEmpty();
  await page.locator('#paid').fill('12');
  const L = paidLadder('12', expected(OTHER, String(DEFAULT_QTY), { set: true }).s, genericRow(OTHER, String(DEFAULT_QTY), true));
  expect(L.check_rule).toBeNull();
  await expect(page.locator('#paid-result [data-line="paid.check_rule"]')).toHaveCount(0);
  // The same card by its own address: nobody set the 30 there.
  await page.evaluate((h) => { location.hash = h; }, hashFor(DEFAULT));
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await page.evaluate((h) => { location.hash = h; }, hashFor(OTHER, DEFAULT_QTY));
  await expect(page.locator('#card-title')).toHaveText(OTHER);
  await expect(page.locator('#qty-kicker')).toHaveText(start.kicker);
  await seen.check();
});

test('What were you charged?: an unusable amount says why, without repeating it, and shows no multiple', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#paid');
  const cases = ['abc', '0', '-5', '12.345', '100000.01', '<img src=x id=xss>'];
  for (const v of cases) {
    const p = parsePaid(v);
    expect(p.valid, v).toBe(false);
    await input.fill(v);
    await expect(page.locator('.paid-problem'), v).toHaveText(p.problem);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.paid-sentence')).toHaveCount(0);
    await expect(page.locator('[data-figure^="paid-"]')).toHaveCount(0);
    await expect.poll(async () => (await hashParams(page)).has('paid'), v).toBe(false);
  }
  await expect(page.locator('#xss')).toHaveCount(0);
  await expect(page.locator('#paid-result')).not.toContainText('<img');
  // "$1,234.50" is a usable amount.
  await input.fill('$1,234.50');
  await expect(page.locator('.paid-problem')).toHaveCount(0);
  await expect(page.locator('.paid-sentence')).toBeVisible();
  await expect.poll(async () => (await hashParams(page)).get('paid')).toBe('1234.50');
  await seen.check();
});

test('What were you charged?: &paid= in the address is checked on load and round-trips', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY, '12.5'));
  const s = expected(DEFAULT, DEFAULT_QTY).s;
  await expect(page.locator('#paid')).toHaveValue('12.50');
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(paidLadder('12.5', s, null)));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#paid')).toHaveValue('12.50');
  await expect(page.locator('.paid-sentence')).toBeVisible();
  // A changed address updates the box.
  await page.evaluate((h) => {
    location.hash = h;
  }, hashFor(DEFAULT, DEFAULT_QTY, '20'));
  await expect(page.locator('#paid')).toHaveValue('20.00');
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(paidLadder('20', s, null)));
  // An unusable value in a link is not used: the box stays empty, the card says why, the address drops it.
  for (const bad of ['-5', '<script>window.__xss=1</script>', '1e9', 'abc']) {
    await page.goto(PAGE + hashFor(DEFAULT, DEFAULT_QTY, bad));
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    await expect(page.locator('#paid')).toHaveValue('');
    await expect(page.locator('.paid-problem')).toHaveText(`The amount in this link was not used. ${parsePaid(bad).problem}`);
    await expect(page.locator('.paid-sentence')).toHaveCount(0);
    expect((await hashParams(page)).has('paid'), bad).toBe(false);
    expect((await hashParams(page)).get('qty')).toBe(String(DEFAULT_QTY));
  }
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  // Another drug starts without the reader's number.
  await page.goto(PAGE + hashFor(DEFAULT, DEFAULT_QTY, '12'));
  await expect(page.locator('#paid')).toHaveValue('12.00');
  await page.locator('#q').fill(OTHER_QUERY);
  await page.locator('#results button.result').first().click();
  await expect(page.locator('#card-title')).not.toHaveText(DEFAULT);
  await expect(page.locator('#paid')).toHaveValue('');
  expect((await hashParams(page)).has('paid')).toBe(false);
  await seen.check();
});

test('What were you charged?: a crafted, very long &paid= in a link is refused; the card and search still work', async ({ page }) => {
  // Regression: 400,000 nines used to throw a BigInt RangeError in WebKit and Firefox, and the
  // whole card said "The data did not load" with the search box never enabled.
  const seen = await open(page, PAGE + hashFor(DEFAULT, DEFAULT_QTY, '9'.repeat(400000)));
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('#paid')).toHaveValue('');
  await expect(page.locator('.paid-problem')).toHaveText(`The amount in this link was not used. ${parsePaid('9'.repeat(400000)).problem}`);
  await expect(page.locator('#q')).toBeEnabled();
  expect((await hashParams(page)).has('paid')).toBe(false);
  await seen.check();
});

test('"Shareable page" links to the product’s page on the website; it loads nothing by itself', async ({ page }) => {
  const seen = await open(page, PAGE);
  const link = page.locator('#share');
  await expect(link).toHaveText('Shareable page');
  await expect(link).toHaveAttribute('href', `${SITE_URL}drug/${slugify(DEFAULT)}/`);
  expect(`${SITE_URL}drug/${slugify(DEFAULT)}/`).toBe('https://destinjones.github.io/openbill/drug/aripiprazole-10-mg-tablet/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  // It follows the card to another product.
  await page.goto(PAGE + hashFor(METFORMIN, 60));
  await expect(page.locator('#share')).toHaveAttribute('href', `${SITE_URL}drug/${slugify(METFORMIN)}/`);
  await seen.check();
});

test('products whose names share a slug each link their own page, with the site build’s suffix', async ({ page }) => {
  test.skip(!sharedSlug, 'no two product names share a slug in this build');
  const slugs = siteSlugs(products.map((p) => p.name));
  const hrefs = [];
  const seen = await open(page, PAGE + hashFor(sharedSlug[0]));
  for (const name of sharedSlug) {
    await page.goto(PAGE + hashFor(name));
    await expect(page.locator('#card-title')).toHaveText(name);
    const want = `${SITE_URL}drug/${slugs.get(name)}/`;
    expect(want).toMatch(new RegExp(`/drug/${slugify(name)}-[0-9a-f]{8}/$`));
    await expect(page.locator('#share')).toHaveAttribute('href', want);
    hrefs.push(want);
  }
  expect(new Set(hrefs).size).toBe(sharedSlug.length);
  await expect(page.locator('#report')).toBeVisible();
  await seen.check();
});

// ---------------------------------------------------------------------------------------------
// Decision 53: what an address can do to the card, what a screen reader hears, what happens before
// and instead of the data arriving.

const OTHER = ['ELIQUIS 5 MG TABLET'].find((n) => byName.has(n)) || products.find((p) => p.name !== METFORMIN && p.name !== DEFAULT && /\s/.test(p.name)).name;
const AZ = `${SITE_URL}drugs/`;
// Each of these took from 5 to 25 seconds in BigInt maths, or crashed the tab, or (WebKit) put the
// engine's own "Out of memory: BigInt" on the card.
const CRAFTED_QUANTITIES = ['1e300000000', '1e999999999', '1e10000000', '0e-999999999', '0e-99999999999999', '1e-999999999', '9'.repeat(400000)];

const pageReady = (page, value = 'true') => expect(page.locator('html')).toHaveAttribute('data-ready', value, { timeout: 30_000 });

/** A full load of this address. A goto that only changes the hash would not load anything. */
async function load(page, url, value = 'true') {
  await page.goto(url);
  await page.reload();
  await pageReady(page, value);
}

/** The hash changes as it does when a link on another part of the page, or a person, changes it. */
const followHash = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

const addressHash = (page) => new URL(page.url()).hash;

/** Records every text written to these live regions, and what the card said at that moment. */
async function recordWrites(page, ids) {
  await page.evaluate((list) => {
    window.__writes = [];
    for (const id of list) {
      const el = document.getElementById(id);
      new MutationObserver(() => window.__writes.push({ id, text: el.textContent, card: document.getElementById('card-title').textContent })).observe(el, { childList: true, subtree: true, characterData: true });
    }
  }, ids);
}

const takeWrites = (page, id) => page.evaluate((which) => window.__writes.splice(0).filter((w) => !which || w.id === which), id);

/**
 * The page over local HTTP, with everything after the search box held back until release(): a slow
 * connection, with no waiting on a clock. Gzip is not used, so each part is written when it is due.
 */
async function pageHeldBack() {
  const html = readFileSync(path.join(ROOT, 'openbill.html'));
  const cut = html.indexOf('</section>') + '</section>'.length;
  let release;
  const held = new Promise((r) => {
    release = r;
  });
  const server = http.createServer(async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.write(html.subarray(0, cut));
    // Enough for an engine that waits for a first screenful before it draws anything.
    res.write(`<!--${' '.repeat(4096)}-->`);
    await held;
    res.end(html.subarray(cut));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    release,
    close: () => {
      release();
      server.closeAllConnections();
      server.close();
    },
  };
}

/** What the search status says while the data loads, to someone who has typed or pressed something. */
const SEARCH_WAIT = 'Search starts when the data has loaded; keep typing.';

/**
 * The data's unpacking held back until release(), with the rest of the page already there: the
 * seconds a phone spends loading, as start() sees them. held() resolves once start() is waiting.
 */
async function holdUnpack(page) {
  await page.addInitScript(() => {
    const real = Response.prototype.arrayBuffer;
    let go;
    const gate = new Promise((r) => {
      go = r;
    });
    window.__releaseUnpack = () => go();
    Response.prototype.arrayBuffer = async function arrayBuffer(...args) {
      window.__unpackHeld = true;
      await gate;
      return real.apply(this, args);
    };
  });
  return {
    held: () => page.waitForFunction(() => window.__unpackHeld === true),
    release: () => page.evaluate(() => window.__releaseUnpack()),
  };
}

/** The distances between the lines of a paragraph, from the tops of its characters. */
const lineGaps = (locator) =>
  locator.evaluate((p) => {
    const tops = new Set();
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (let i = 0; i < n.length; i++) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const box = r.getBoundingClientRect();
        if (box.height && n.data[i].trim()) tops.add(Math.round(box.top));
      }
    }
    const t = [...tops].sort((x, y) => x - y);
    return t.slice(1).map((x, i) => x - t[i]);
  });

/** A sentence's links are 44 px targets that leave its lines evenly spaced (BEH-11). */
async function evenLinesWithTargets(locator, label) {
  const gaps = await lineGaps(locator);
  if (gaps.length) expect(Math.max(...gaps) - Math.min(...gaps), `${label}: line gaps ${gaps}`).toBeLessThanOrEqual(1);
  for (const a of await locator.locator('a').all()) {
    const heights = await a.evaluate((el) => [...el.getClientRects()].map((r) => r.height));
    expect(Math.min(...heights), `${label}: link height`).toBeGreaterThanOrEqual(44 - 0.01);
  }
}

/** A real click, once any smooth scroll has finished; see openPanel(). */
async function settledClick(page, locator) {
  await scrollSettled(page);
  await locator.scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await locator.click();
}

// J02, A17: the skip link's #card used to be read as a card link with no drug in it, and replaced
// the prices with "That link does not name a drug".
for (const [label, hash, name] of [
  ['the default card', '', DEFAULT],
  ['a drug card', hashFor(METFORMIN, 60), METFORMIN],
]) {
  test(`the skip link on ${label} keeps the card and lands on its title`, async ({ page, browserName }) => {
    const seen = await open(page, PAGE + hash);
    const figures = await page.locator('[data-figure]').count();
    expect(figures).toBeGreaterThan(0);
    // WebKit's Tab skips links unless the reader has asked otherwise, as Safari's does.
    if (browserName === 'webkit') await page.locator('.skip').focus();
    else await page.keyboard.press('Tab');
    await expect(page.locator('.skip')).toBeFocused();
    expect((await page.locator('.skip').boundingBox()).y, 'on the screen once focused').toBeGreaterThanOrEqual(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('#card-title')).toHaveText(name);
    await expect(page.locator('#card-title')).toBeFocused();
    await expect(page.locator('[data-figure]')).toHaveCount(figures);
    // The example card keeps the page's own title; a card the address names is titled after its
    // drug (SITE-03, decision 97).
    await expect(page).toHaveTitle(hash ? `${name}: OpenBill` : APP_TITLE);
    expect(addressHash(page), 'the address still names the card').toBe(hash);
    await page.reload();
    await pageReady(page);
    await expect(page.locator('#card-title')).toHaveText(name);
    await expect(page.locator('[data-figure]')).toHaveCount(figures);
    await seen.check();
  });
}

test('an address of #card opens the default card, focused on its title, and while reading goes back to the card', async ({ page }) => {
  const seen = await open(page, `${PAGE}#card`);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('#card-title')).toBeFocused();
  await expect(page.locator('[data-figure]').first()).toBeVisible();
  await page.goto(PAGE + hashFor(METFORMIN, 60));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await page.locator('#qty').focus();
  await followHash(page, '#card');
  await expect(page.locator('#card-title')).toBeFocused();
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, 60));
  await seen.check();
});

// SITE-20: a link shared with #utm_source=reddit used to open on the same error.
const NOT_ADDRESSED_TO_US = ['#main', '#top', '#foo', '#how-to', '#ndc-00093104801', '#utm_source=reddit', '#utm_source=reddit&utm_medium=social', '#fbclid=abc', '#=', '#&', '#%', '#__proto__=1'];

// SITE-03 (decision 97): the home page rendered its title and its h1 as the example drug, so a search
// engine saw a page about aripiprazole. The page's h1 is the stamp, every card's title an h2, and the
// example card keeps the page's title; a card the address names is titled after its drug.
test('the home page is titled and headed OpenBill, a named card after its drug', async ({ page }) => {
  const seen = await open(page, PAGE);
  await expect(page).toHaveTitle(APP_TITLE);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText(/^OpenBill\s+drug price receipt$/i);
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(/^OpenBill drug price receipt/);
  await expect(page.locator('h2#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('.card-kicker .tag', { hasText: say('tag.example') })).toHaveCount(1);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /^data:image\/svg\+xml,/);
  await load(page, PAGE + hashFor(METFORMIN, 60));
  await expect(page).toHaveTitle(`${METFORMIN}: OpenBill`);
  await expect(page.locator('.card-kicker .tag', { hasText: say('tag.example') })).toHaveCount(0);
  await expect(page.locator('h1')).toHaveCount(1);
  await seen.check();
});

test('a plain fragment or someone else’s parameter opens the default card, never an error', async ({ page }) => {
  test.setTimeout(120_000); // a full load of the page for each fragment
  const seen = await open(page, PAGE);
  for (const fragment of NOT_ADDRESSED_TO_US) {
    await load(page, PAGE + fragment);
    await expect(page.locator('#card-title'), fragment).toHaveText(DEFAULT);
    await expect(page.locator('[data-figure]').first(), fragment).toBeVisible();
    // The title follows the card (SITE-03, decision 97): the example keeps the page's own title, and
    // a card the address names is titled after its drug. Which one this is depends on whether the
    // page had put the address back to naming its card before the reload.
    const example = (await page.locator('.card-kicker .tag', { hasText: say('tag.example') }).count()) > 0;
    await expect(page, fragment).toHaveTitle(example ? APP_TITLE : `${DEFAULT}: OpenBill`);
  }
  await seen.check();
});

test('a plain fragment or someone else’s parameter arriving while a card is open leaves it, and its address, alone', async ({ page }) => {
  const hash = hashFor(METFORMIN, 60);
  const seen = await open(page, PAGE + hash);
  for (const fragment of NOT_ADDRESSED_TO_US) {
    await followHash(page, fragment);
    await expect.poll(() => addressHash(page), fragment).toBe(hash);
    await expect(page.locator('#card-title'), fragment).toHaveText(METFORMIN);
    await expect(page.locator('#qty'), fragment).toHaveValue('60');
    await expect(page.locator('[data-figure]').first(), fragment).toBeVisible();
  }
  await seen.check();
});

test('a parameter of ours with no drug in it still says so, and the tab says it too', async ({ page }) => {
  const seen = await open(page, PAGE);
  // BEH-12: a name of control characters only used to be "No drug by that name" with empty quotes.
  for (const hash of ['#drug=', '#drug=%20', '#drug=+', '#drug=%00%00', '#drug=%01%20%7F', '#qty=30', '#paid=12', '#qty=30&paid=12', '#utm_source=x&qty=30']) {
    await load(page, PAGE + hash);
    await expect(page.locator('#card-title'), hash).toHaveText('That link does not name a drug');
    await expect(page, hash).toHaveTitle('That link does not name a drug: OpenBill');
    await expect(page.locator('[data-figure]'), hash).toHaveCount(0);
  }
  // And back to a card, the title comes with it.
  await followHash(page, hashFor(METFORMIN));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await expect(page).toHaveTitle(`${METFORMIN}: OpenBill`);
  await expect(page.locator('#card-title')).toBeFocused();
  await seen.check();
});

test('a name in any case, or with no drug= before it, opens its card and writes the address the page’s way', async ({ page }) => {
  const seen = await open(page, PAGE);
  const lower = METFORMIN.toLowerCase();
  for (const hash of [`#drug=${encodeURIComponent(lower)}`, `#drug=${encodeURIComponent(METFORMIN.replace(/ /g, '  '))}`, `#${encodeURIComponent(METFORMIN)}`, `#${encodeURIComponent(lower)}`, `#${lower.replace(/ /g, '+')}`]) {
    await load(page, PAGE + hash);
    await expect(page.locator('#card-title'), hash).toHaveText(METFORMIN);
    await expect(page, hash).toHaveTitle(`${METFORMIN}: OpenBill`);
    await expect.poll(() => addressHash(page), hash).toBe(hashFor(METFORMIN));
  }
  // What the link says about the quantity comes along.
  await load(page, `${PAGE}#drug=${encodeURIComponent(lower)}&qty=90`);
  await expect(page.locator('#qty')).toHaveValue('90');
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, 90));
  // BEH-12: a name with no drug= before it takes the same keys after it.
  await load(page, `${PAGE}#${encodeURIComponent(METFORMIN)}&qty=45`);
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await expect(page.locator('#qty')).toHaveValue('45');
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(METFORMIN, 45).pharmacy);
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, 45));
  // One word is a name only if it is a product's whole name; otherwise it is an anchor.
  const oneWord = products.find((p) => !/\s/.test(p.name) && p.name !== 'card');
  if (oneWord) {
    await load(page, `${PAGE}#${encodeURIComponent(oneWord.name.toLowerCase())}`);
    await expect(page.locator('#card-title')).toHaveText(oneWord.name);
  }
  await seen.check();
});

// OB-17: a link with a real word in it used to dead-end with an empty search box.
test('a name that is not in the file goes into the search box, with results and the reason', async ({ page }) => {
  const seen = await open(page, PAGE);
  const want = search(index, 'metformin er', { limit: 1 })[0].product.name;
  for (const hash of ['#drug=metformin%20er', '#metformin%20er', '#drug=metformin+er', '#metformin+er']) {
    await load(page, PAGE + hash);
    await expect(page.locator('#card-title'), hash).toHaveText('No drug by that name');
    await expect(page, hash).toHaveTitle('No drug by that name: OpenBill');
    await expect(page.locator('#card'), hash).toContainText('“metformin er”');
    await expect(page.locator('#card'), hash).toContainText('in the search box above');
    await expect(page.locator('#q'), hash).toHaveValue('metformin er');
    await expect(page.locator('#results button.result').first(), hash).toBeVisible();
    await expect(page.locator('#search-status'), hash).toContainText(/^No drug by that name\. .*metformin er/);
  }
  await settledClick(page, page.locator('#results button.result').first());
  await expect(page.locator('#card-title')).toHaveText(want);
  await expect(page).toHaveTitle(`${want}: OpenBill`);
  // The reason was about the link. Once a real card is open, back in the box, it is not said again
  // (BEH-05, R14): the list for the same words comes back without it.
  await settledClick(page, page.locator('#q'));
  await expect(page.locator('#search-status')).toContainText(/^(?!No drug).*metformin er/);
  // The same from the miss to the default card by the address.
  await load(page, `${PAGE}#drug=metformin%20er`);
  await followHash(page, '');
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await settledClick(page, page.locator('#q'));
  await expect(page.locator('#search-status')).toContainText(/^(?!No drug).*metformin er/);
  // Typing something else drops it too.
  await page.locator('#q').fill('metformin');
  await expect(page.locator('#search-status')).toContainText(/^(?!No drug).*metformin/);
  // A8: a link's unknown name never replaces what the reader is typing.
  await page.locator('#q').fill('lisin');
  await followHash(page, '#drug=metformin%20er');
  await expect(page.locator('#card-title')).toHaveText('No drug by that name');
  await expect(page.locator('#card')).toContainText('Search for it above');
  await expect(page.locator('#q')).toHaveValue('lisin');
  await seen.check();
});

test('a link to the same drug at another quantity lands on the title, but never from under someone typing', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  await page.locator('.stamp').focus();
  await followHash(page, hashFor(METFORMIN, 90));
  await expect(page.locator('#qty')).toHaveValue('90');
  await expect(page.locator('#card-title')).toBeFocused();
  await settledClick(page, page.locator('#qty'));
  await page.locator('#qty').fill('45');
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, 45));
  await expect(page.locator('#qty')).toBeFocused();
  await expect(page.locator('#qty')).toHaveValue('45');
  await seen.check();
});

// R01, BEH-06, A19 to A21: with the focus in a box, a link, Back or Forward changed the figures and
// left the box saying the old number, even after it lost the focus.
test('the quantity and paid boxes follow the address wherever the focus is, and keep the focus', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30, '10'));
  const qty = page.locator('#qty');
  const paid = page.locator('#paid');
  const agrees = async (q, label) => {
    await expect(qty, label).toHaveValue(String(q));
    const chip = page.locator(`.qty-chip[data-qty="${q}"]`);
    if (await chip.count()) await expect(chip, label).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-figure="pharmacy"]'), label).toHaveText(expected(METFORMIN, q).pharmacy);
  };
  await qty.focus();
  await followHash(page, hashFor(METFORMIN, 90, '10'));
  await agrees(90, 'a link');
  await expect(qty).toBeFocused();
  await page.goBack();
  await agrees(30, 'Back');
  await expect(qty).toBeFocused();
  await page.goForward();
  await agrees(90, 'Forward');
  await expect(qty).toBeFocused();
  // Leaving the box changes nothing: it already says what the figures say.
  await page.locator('#card-title').focus();
  await agrees(90, 'after blur');

  const s = expected(METFORMIN, 90).s;
  await paid.focus();
  await followHash(page, hashFor(METFORMIN, 90, '99'));
  await expect(paid).toHaveValue('99.00');
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(paidLadder('99', s, null)));
  await expect(paid).toBeFocused();
  await page.goBack();
  await expect(paid).toHaveValue('10.00');
  await expect(page.locator('.paid-sentence')).toHaveText(paidShown(paidLadder('10', s, null)));
  await expect(paid).toBeFocused();
  await seen.check();
});

// Decision 50 keeps location.replace for a browser whose replaceState throws. There the reader's own
// typing comes back through hashchange, and must find the box as they left it.
test('where replaceState fails, what the reader types in the boxes is left as typed', async ({ page }) => {
  await page.addInitScript(() => {
    History.prototype.replaceState = function replaceState() {
      throw new DOMException('Blocked', 'SecurityError');
    };
  });
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  const qty = page.locator('#qty');
  const why = page.locator('#qty-why');
  await qty.fill('1.50');
  await expect.poll(async () => (await hashParams(page)).get('qty')).toBe('1.50');
  await page.waitForTimeout(100);
  await expect(qty).toHaveValue('1.50');
  await expect(qty).toBeFocused();
  // Emptied: the address has no quantity, and the box is not filled again with the default.
  await qty.fill('');
  await expect.poll(async () => (await hashParams(page)).has('qty')).toBe(false);
  await page.waitForTimeout(100);
  await expect(qty).toHaveValue('');
  await expect(why).toContainText('No quantity entered');
  // Not a number: said as such, though the box reports it as empty.
  await qty.pressSequentially('1e');
  await expect(why).toContainText('not a number');
  await expect(qty).toHaveAttribute('aria-invalid', 'true');
  await expect(qty).toBeFocused();
  await page.locator('#paid').fill('12.5');
  await expect.poll(async () => (await hashParams(page)).get('paid')).toBe('12.50');
  await page.waitForTimeout(100);
  await expect(page.locator('#paid')).toHaveValue('12.5');
  await expect(page.locator('#paid')).toBeFocused();
  await seen.check();
});

// R15, A18: a same-drug link kept the card as it was, so a dropped NDC's note came or went with the
// wrong link.
test('a same-drug link with a wrong NDC says so, and a clean link takes the note away', async ({ page }) => {
  const other = byName.get(DEFAULT).rows[0];
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  const note = page.locator('#your-ndc');
  await expect(note).toHaveCount(0);
  await followHash(page, `${hashFor(METFORMIN, 30)}&ndc=${other.ndc}`);
  await expect(note).toHaveText(`NDC ${formatNdc(other.ndc)} in this link is not a package of this drug, so it was left out.`);
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, 30));
  await followHash(page, hashFor(METFORMIN, 90));
  await expect(page.locator('#qty')).toHaveValue('90');
  await expect(note).toHaveCount(0);
  await seen.check();
});

// R16, A66, A67: an anchor over a message left itself in the address, or put back the card before
// the message, so a reload opened something else.
test('a plain fragment over a message keeps the message’s address, so a reload opens the same thing', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 60));
  for (const [hash, title] of [
    ['#drug=nothing%20here', 'No drug by that name'],
    ['#qty=30', 'That link does not name a drug'],
  ]) {
    await followHash(page, hashFor(METFORMIN, 60));
    await expect(page.locator('#card-title'), hash).toHaveText(METFORMIN);
    await followHash(page, hash);
    await expect(page.locator('#card-title'), hash).toHaveText(title);
    await followHash(page, '#utm_source=x');
    await expect.poll(() => addressHash(page), hash).toBe(hash);
    await expect(page.locator('#card-title'), hash).toHaveText(title);
    await page.reload();
    await pageReady(page);
    await expect(page.locator('#card-title'), hash).toHaveText(title);
  }
  await seen.check();
});

// A17: a fixed offset left the bottom of the link over the masthead at a large default font size.
test('the skip link stays off the page until focused, at a large font size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const seen = await open(page, PAGE);
  const r = await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
    document.body.style.fontSize = '32px';
    const skip = document.querySelector('.skip');
    skip.style.fontSize = '32px';
    const box = skip.getBoundingClientRect();
    const stamp = document.querySelector('.stamp').getBoundingClientRect();
    return { bottom: box.bottom, height: box.height, hit: document.elementFromPoint(stamp.left + 4, stamp.top + 2).className };
  });
  expect(r.height).toBeGreaterThan(44);
  expect(r.bottom).toBeLessThanOrEqual(0);
  expect(r.hit).not.toBe('skip');
  await seen.check();
});

// A11: the status region's last words used to stay, and be read out, over the next drug's card.
test('a screen reader never hears the last drug’s prices over the new card', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  const status = page.locator('#card-status');
  await recordWrites(page, ['card-status']);
  const namesTheCardOrNothing = async (when) => {
    const text = await status.textContent();
    expect(text === '' || text.includes(OTHER), `${when}: "${text}"`).toBe(true);
  };

  // Still queued when the next card opens.
  await page.locator('#qty').fill('45');
  await followHash(page, hashFor(OTHER));
  await expect(page.locator('#card-title')).toHaveText(OTHER);
  await namesTheCardOrNothing('straight away');
  await page.waitForTimeout(900);
  await namesTheCardOrNothing('after the pause');

  // Already said when the next card opens.
  await followHash(page, hashFor(METFORMIN, 30));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await page.locator('#qty').fill('45');
  await expect(status).toHaveText(new RegExp(`^${METFORMIN}\\. For ${expected(METFORMIN, 45, { set: true }).s.quantity.vars.qty_phrase}: `));
  await followHash(page, hashFor(OTHER));
  await expect(page.locator('#card-title')).toHaveText(OTHER);
  await namesTheCardOrNothing('straight away, once said');
  await expect(status).toHaveText('');

  // A card with no prices must not keep them either.
  await followHash(page, hashFor(METFORMIN, 30));
  await page.locator('#qty').fill('45');
  await followHash(page, '#drug=NOT%20A%20DRUG');
  await expect(page.locator('#card-title')).toHaveText('No drug by that name');
  await expect(status).toHaveText('');
  await page.waitForTimeout(900);
  await expect(status).toHaveText('');

  for (const w of await takeWrites(page, 'card-status')) {
    if (w.text) expect(w.text.startsWith(`${w.card}.`), `"${w.text}" written over "${w.card}"`).toBe(true);
  }
  await seen.check();
});

// A13: three writes to the paid result and one to the status for one typed quantity, and two more
// for pressing the chip that was already pressed. Each write is one more announcement.
test('the live regions are written once per change, and not at all when nothing changed', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(DEFAULT, 30, '50'));
  await recordWrites(page, ['card-status', 'paid-result']);
  // Three keystrokes well inside the pause. On the page's own clock, so that a busy test machine
  // cannot stretch them past the pause and count as three pauses.
  await page.evaluate(async () => {
    const q = document.getElementById('qty');
    q.focus();
    for (const v of ['1', '12', '120']) {
      q.value = v;
      q.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
    }
  });
  await expect(page.locator('#card-status')).toHaveText(new RegExp(`^${DEFAULT}\\. For ${expected(DEFAULT, 120, { set: true }).s.quantity.vars.qty_phrase}: `));
  await page.waitForTimeout(100);
  const typed = await takeWrites(page);
  expect(typed.filter((w) => w.id === 'card-status').length, 'status writes').toBe(1);
  expect(typed.filter((w) => w.id === 'paid-result').length, 'paid result writes').toBe(1);
  await expect(page.locator('#paid-result')).not.toHaveAttribute('aria-busy', 'true');

  await settledClick(page, page.locator('.qty-chip[data-qty="30"]'));
  await expect(page.locator('#card-status')).toHaveText(new RegExp(`^${DEFAULT}\\. For ${expected(DEFAULT, 30, { set: true }).s.quantity.vars.qty_phrase}: `));
  await page.waitForTimeout(100);
  await takeWrites(page);
  await settledClick(page, page.locator('.qty-chip[data-qty="30"]'));
  await page.waitForTimeout(800);
  expect(await takeWrites(page), 'the same chip again').toEqual([]);
  await seen.check();
});

// A9: the reason was on the card, and neither the field nor the status said so.
test('an unusable quantity is tied to its field and said in the status; both clear once it is usable', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  const qty = page.locator('#qty');
  const why = page.locator('#qty-why');
  const status = page.locator('#card-status');
  await expect(qty).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(qty).not.toHaveAttribute('aria-describedby', /.*/);
  const saysWhy = async (bad) => {
    await expect(qty, bad).toHaveAttribute('aria-invalid', 'true');
    await expect(qty, bad).toHaveAttribute('aria-describedby', 'qty-why');
    await expect(why, bad).toContainText('is not usable');
    const reason = await why.textContent();
    await expect(status, bad).toContainText(`${METFORMIN}. ${reason}`);
  };
  for (const bad of ['0', '-3', '12000']) {
    await qty.fill(bad);
    await saysWhy(bad);
  }
  // A number box cannot be typed into with letters, but a link can carry them.
  await followHash(page, hashFor(METFORMIN, 'abc'));
  await saysWhy('abc');
  await qty.fill('60');
  await expect(qty).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(qty).not.toHaveAttribute('aria-describedby', /.*/);
  await expect(why).toHaveCount(0);
  await expect(status).toHaveText(new RegExp(`^${METFORMIN}\\. For ${expected(METFORMIN, 60, { set: true }).s.quantity.vars.qty_phrase}: `));
  // An empty box is not a mistake, and the card still says why it shows no total.
  await qty.fill('');
  await expect(qty).toHaveAttribute('aria-describedby', 'qty-why');
  await expect(qty).not.toHaveAttribute('aria-invalid', /.*/);
  await expect(why).toContainText('No quantity entered');
  // BEH-10: a number box holding what is not a number reports it as empty. It is a mistake, and
  // said as one, in words that do not repeat the page's own stand-in for it.
  await qty.pressSequentially('1e');
  await expect(qty).toHaveAttribute('aria-invalid', 'true');
  await expect(why).toContainText('not a number');
  await expect(why).not.toContainText('unreadable');
  await expect(status).toContainText(`${METFORMIN}. ${await why.textContent()}`);
  await expect.poll(async () => (await hashParams(page)).has('qty')).toBe(false);
  // A link's "5." is 5, and the box says so.
  await followHash(page, hashFor(METFORMIN, '5.'));
  await expect(qty).toHaveValue('5');
  await expect(qty).not.toHaveAttribute('aria-invalid', /.*/);
  await load(page, PAGE + hashFor(METFORMIN, '5.'));
  await expect(qty).toHaveValue('5');
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveText(expected(METFORMIN, 5).pharmacy);
  await seen.check();
});

// A7: nothing told a screen reader when a wait of seconds ended, either way.
test('the page says when it is ready', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN));
  await expect(page.locator('#card-status')).toHaveText(`${METFORMIN}. Search is ready.`);
  await expect(page.locator('#card')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#card')).not.toHaveClass(/card-pending/);
  await seen.check();
});

// A6, A7, A17: the engine's words on the card, dead controls, nothing announced, and a title that
// went on saying the page was fine.
test('when the data cannot load: a plain sentence, announced, no dead controls, and a way to the plain pages', async ({ page }, info) => {
  for (const [file, descriptor, said] of [
    ['bad-base64.html', (d) => ({ ...d, data: '$$$$' }), 'could not be read, so it may be damaged'],
    ['bad-json.html', (d) => ({ ...d, data: 'AAAA' }), 'could not be read, so it may be damaged'],
    ['bad-sum.html', (d) => ({ ...d, sha256: '0'.repeat(64) }), 'does not match its recorded checksum'],
  ]) {
    await page.goto(pageWithData(info, file, { descriptor }));
    await pageReady(page, 'error');
    await expect(page.locator('#card-title'), file).toHaveText('The data did not load');
    await expect(page, file).toHaveTitle('The data did not load: OpenBill');
    await expect(page.locator('#card-title'), file).toBeFocused();
    const message = page.locator('#card [role="alert"]');
    await expect(message, file).toContainText(said);
    await expect(message, file).toContainText('No figures are shown rather than wrong ones.');
    await expect(message, file).not.toContainText(/atob|InvalidCharacter|DOMException|TypeError|RangeError|SyntaxError|decod/i);
    await expect(page.locator('[data-figure]'), file).toHaveCount(0);
    await expect(page.locator('#card')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('.search'), file).toBeHidden();
    await expect(page.locator('.try'), file).toBeHidden();
    await expect(message.locator(`a[href="${AZ}"]`), file).toBeVisible();
    await expect(message.locator('a', { hasText: 'report this' }), file).toHaveAttribute('href', new RegExp(`^${REPO_URL}/issues/new\\?template=bug\\.yml`));
    await evenLinesWithTargets(message.locator('p').last(), file);
  }
});

// BEH-09: the Try links go with the data, and the focus on one went with them, to <body>.
test('a Try link focused while the data unpacks hands the focus to the message when the data fails', async ({ page }, info) => {
  const hold = await holdUnpack(page);
  await page.goto(pageWithData(info, 'bad-sum-held.html', { descriptor: (d) => ({ ...d, sha256: '0'.repeat(64) }) }));
  await hold.held();
  await page.locator('.try-list a').first().focus();
  await hold.release();
  await pageReady(page, 'error');
  const title = page.locator('#card-title');
  await expect(title).toHaveText('The data did not load');
  await expect(title).toBeFocused();
  await scrollSettled(page);
  await expect(title).toBeInViewport();
});

// OB-11, A18: core checks are in tests/money.test.js; these are the same links in a real page.
test('a crafted quantity in a link is refused at once, in plain words, and the card still works', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  // A crafted quantity must not grow the card: it stays within 500 px of the same card at 30. (Before
  // N2 this was a fixed 2,500 px; "What to ask" made every card 450 to 750 px taller, decision 85.)
  const base = (await page.locator('#card').boundingBox()).height;
  for (const crafted of CRAFTED_QUANTITIES) {
    const label = crafted.slice(0, 24);
    const t = Date.now();
    await followHash(page, hashFor(METFORMIN, crafted));
    await expect(page.locator('#qty-why'), label).toContainText('is not usable');
    const took = Date.now() - t;
    expect(took, `${label} took ${took} ms`).toBeLessThan(3000);
    const shown = await page.locator('#qty-why').textContent();
    expect(shown.length, `${label}: ${shown.length} characters`).toBeLessThanOrEqual(200);
    await expect(page.locator('#card'), label).not.toContainText(/BigInt|Out of memory|Maximum|RangeError/);
    const height = (await page.locator('#card').boundingBox()).height;
    expect(height, `${label}: ${height} px against ${base} px at 30`).toBeLessThan(base + 500);
    expect((await page.locator('#qty').inputValue()).length, label).toBeLessThanOrEqual(32);
  }
  // The same links opened from nothing.
  for (const crafted of ['1e300000000', '0e-99999999999999']) {
    await load(page, PAGE + hashFor(METFORMIN, crafted));
    await expect(page.locator('#card-title')).toHaveText(METFORMIN);
    await expect(page.locator('#qty-why')).toContainText('is not usable');
    await expect(page.locator('#qty')).toHaveAttribute('aria-invalid', 'true');
  }
  await settledClick(page, page.locator('.qty-chip').first());
  await expect(page.locator('#qty-why')).toHaveCount(0);
  await expect(page.locator('[data-figure]').first()).toBeVisible();
  await seen.check();
});

test('a very long name in a link stays bounded on the screen and in the search box', async ({ page }) => {
  const seen = await open(page, PAGE);
  await expect(page.locator('#q')).toHaveAttribute('maxlength', '200');
  for (const hash of [`#drug=${'A'.repeat(100000)}`, `#${'metformin '.repeat(10000).replace(/ /g, '%20')}`]) {
    const label = hash.slice(0, 20);
    await load(page, PAGE + hash);
    await expect(page.locator('#card-title'), label).toHaveText('No drug by that name');
    const r = await page.evaluate(() => ({
      card: document.getElementById('card').getBoundingClientRect().height,
      cardText: document.getElementById('card').textContent.length,
      q: document.getElementById('q').value.length,
      search: document.getElementById('search-status').textContent.length,
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(r.card, label).toBeLessThan(1000);
    expect(r.cardText, label).toBeLessThan(600);
    expect(r.q, label).toBeLessThanOrEqual(200);
    expect(r.search, label).toBeLessThan(400);
    expect(r.wide, label).toBeLessThanOrEqual(0);
    // A10, A80: what is said back is clipText()'s cut of the name, not the name.
    const { drug } = parseHash(hash);
    expect(drug.length, label).toBeGreaterThan(clipText(drug).length);
    await expect(page.locator('#card'), label).toContainText(`“${clipText(drug)}”`);
    await expect(page.locator('#q'), label).toHaveValue(drug);
    await expect(page.locator('#search-status'), label).toContainText(`“${clipText(drug.trim())}”`);
  }
  await seen.check();
});

// A5: the box was disabled until the data had unpacked, which on a phone is seconds of tapping on
// nothing, and what was typed before the script ran was lost.
test('typing before the page has loaded keeps the text, and shows results when it has', async ({ page, browserName }) => {
  const held = await pageHeldBack();
  try {
    await page.goto(held.url, { waitUntil: 'commit' });
    const q = page.locator('#q');
    await q.waitFor({ state: 'attached' });
    await expect(q).toBeEnabled();
    await expect(q).toHaveAttribute('placeholder', /Search starts/);
    // WebKit holds its first paint back until more of the page has arrived, so Playwright's check
    // that the box has stopped moving, which waits on a frame, would never finish there.
    if (browserName === 'chromium') await q.click();
    else await q.focus();
    await page.keyboard.type('metformin');
    await expect(q).toHaveValue('metformin');
    held.release();
    await pageReady(page);
    await expect(q).toHaveValue('metformin');
    await expect(q).toBeFocused();
    // A63: the wait the placeholder spoke of is over.
    await expect(q).not.toHaveAttribute('placeholder', /.*/);
    await expect(page.locator('#results button.result').first()).toContainText(/metformin/i);
    await expect(page.locator('#search-status')).toContainText('metformin');
    await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  } finally {
    held.close();
  }
});

test('Enter pressed while the data is unpacking opens an exact name once it has', async ({ page }) => {
  // Between this script's first task and the index being built, as a fast typist on a phone is.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const q = document.getElementById('q');
      q.focus();
      q.value = 'metformin hcl 500 mg tablet';
      window.__saidWhileWaiting = document.getElementById('search-status').textContent;
      q.dispatchEvent(new Event('input', { bubbles: true }));
      q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      window.__said = document.getElementById('search-status').textContent;
    });
  });
  await page.goto(PAGE);
  await pageReady(page);
  expect(await page.evaluate(() => window.__said)).toBe('Search starts when the data has loaded; keep typing.');
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
});

// BEH-03: Enter waiting for the index used to be acted on whatever the reader did next.
for (const [label, typed, after, focused] of [
  ['moves to a Try link', 'metformin hcl 500 mg tablet', (page) => page.locator('.try-list a').first().focus(), '.try-list a >> nth=0'],
  ['presses Escape', 'metformin hcl 500 mg tablet', (page) => page.keyboard.press('Escape'), '#q'],
  ['keeps typing', 'metformin', (page) => page.keyboard.type(' hcl 500 mg tablet'), '#q'],
]) {
  test(`Enter pressed while the data is unpacking is taken back when the reader ${label}`, async ({ page }) => {
    const hold = await holdUnpack(page);
    await page.goto(PAGE);
    await hold.held();
    const q = page.locator('#q');
    await q.focus();
    await page.keyboard.type(typed);
    await page.keyboard.press('Enter');
    await after(page);
    await hold.release();
    await pageReady(page);
    await expect(page.locator('#card-title')).toHaveText(DEFAULT);
    await expect(page.locator(focused)).toBeFocused();
    expect(addressHash(page)).toBe('');
    const results = page.locator('#results button.result');
    if (label === 'keeps typing') {
      await expect(results.first()).toBeVisible();
      return;
    }
    // Nor does a list open where the reader is not, or after Escape; coming back to the box brings it.
    await page.waitForTimeout(100);
    await expect(results).toHaveCount(0);
    if (label === 'moves to a Try link') {
      await q.focus();
      await expect(results.first()).toBeVisible();
      await expect(page.locator('#card-title')).toHaveText(DEFAULT);
    }
  });
}

test('Enter in the empty box while the data unpacks is not kept for a link’s unknown name filled in after', async ({ page }) => {
  const name = 'metformin hcl 500 mg tablets';
  // The search would open its one exact match for those words; the reader never typed them.
  expect(enterChoice(search(index, name)).product.name).toBe(METFORMIN);
  const hold = await holdUnpack(page);
  await page.goto(`${PAGE}#drug=${encodeURIComponent(name)}`);
  await hold.held();
  await page.locator('#q').focus();
  await page.keyboard.press('Enter');
  await hold.release();
  await pageReady(page);
  await expect(page.locator('#card-title')).toHaveText('No drug by that name');
  await expect(page.locator('#q')).toHaveValue(name);
  await expect(page.locator('#q')).toBeFocused();
  await expect(page.locator('#results button.result').first()).toBeVisible();
  expect(addressHash(page)).toBe(`#drug=${encodeURIComponent(name)}`);
});

// BEH-02, R04, A40: the skip link and the loading line's link work while the data unpacks, and the
// card that replaces the placeholder used to drop their focus on <body>.
for (const [label, go] of [
  [
    'the skip link',
    async (page, browserName) => {
      // WebKit's Tab skips links unless the reader has asked otherwise, as Safari's does.
      if (browserName === 'webkit') await page.locator('.skip').focus();
      else await page.keyboard.press('Tab');
      await expect(page.locator('.skip')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#card-title')).toBeFocused();
    },
  ],
  ['the loading line’s link', (page) => page.locator('.card-loading-script a').focus()],
]) {
  test(`${label}, used while the data unpacks, keeps the focus in the card when it arrives`, async ({ page, browserName }) => {
    const hold = await holdUnpack(page);
    await page.goto(PAGE);
    await hold.held();
    await expect(page.locator('#card')).toHaveAttribute('aria-busy', 'true');
    await go(page, browserName);
    await hold.release();
    await pageReady(page);
    await expect(page.locator('#card-title')).toHaveText(DEFAULT);
    await expect(page.locator('#card-title')).toBeFocused();
    await expect(page.locator('#card')).not.toHaveAttribute('aria-busy', 'true');
  });
}

// BEH-08: "Search is ready" was said in both live regions at once.
test('ready is said once, in the card’s status, with the focus in the search box', async ({ page }) => {
  const hold = await holdUnpack(page);
  await page.goto(PAGE);
  await hold.held();
  await page.locator('#q').focus();
  await recordWrites(page, ['card-status', 'search-status']);
  await hold.release();
  await pageReady(page);
  await expect(page.locator('#card-status')).toHaveText(`${DEFAULT}. Search is ready.`);
  await page.waitForTimeout(100);
  const ready = (await takeWrites(page)).filter((w) => w.text.includes('Search is ready'));
  expect(ready.map((w) => w.id)).toEqual(['card-status']);
  await expect(page.locator('#search-status')).toHaveText('');
});

test('a link’s unknown name found before the search index is built still gets its results, and no word about waiting', async ({ page }) => {
  // BEH-08: from the first moment, as a screen reader hears it; nothing was typed, so nothing waits.
  await page.addInitScript(() => {
    window.__searchSaid = [];
    new MutationObserver(() => {
      const el = document.getElementById('search-status');
      if (el && window.__searchSaid[window.__searchSaid.length - 1] !== el.textContent) window.__searchSaid.push(el.textContent);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(`${PAGE}#drug=metformin%20er`);
  await pageReady(page);
  await expect(page.locator('#q')).toHaveValue('metformin er');
  await expect(page.locator('#results button.result').first()).toBeVisible();
  await expect(page.locator('#search-status')).toContainText(/^No drug by that name\./);
  expect(await page.evaluate(() => window.__searchSaid)).not.toContain(SEARCH_WAIT);
});

// BEH-01: Back to a card focused its title out of view. The browser restored the old scroll after
// the page had scrolled to the card, in WebKit and with reduced motion, and in Chromium its own
// smooth restoring ran on after the page's.
for (const motion of ['no-preference', 'reduce']) {
  test(`Back to a card lands on its title, in view (motion: ${motion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const seen = await open(page, PAGE);
    const title = page.locator('#card-title');
    const landed = async (name) => {
      await expect(title).toHaveText(name);
      await expect(title).toBeFocused();
      await scrollSettled(page);
      await expect(title).toBeInViewport();
    };
    await settledClick(page, page.locator('.try-list a', { hasText: METFORMIN }));
    await expect(title).toHaveText(METFORMIN);
    await page.goBack();
    await landed(DEFAULT);
    await page.goForward();
    await landed(METFORMIN);
    // From the foot of another card.
    await followHash(page, hashFor(OTHER));
    await expect(title).toHaveText(OTHER);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await scrollSettled(page);
    await page.goBack();
    await landed(METFORMIN);
    await seen.check();
  });
}

// A3: with scripts off, the page offered a dead search box, Try links that did nothing and a link
// to a 38 MB JSON file.
test('with JavaScript off: a heading, a plain sentence and the plain pages, with no dead controls', async ({ browser }, info) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: info.project.use.viewport, colorScheme: info.project.use.colorScheme });
  const page = await ctx.newPage();
  await page.goto(PAGE);
  await expect(page.locator('#card-title')).toBeVisible();
  await expect(page.locator('#card-title')).toHaveText('Drug prices');
  // Named directly: Playwright's text matching skips what is inside a <noscript> when asked about its parent.
  const line = page.locator('#card noscript p');
  await expect(line).toBeVisible();
  await expect(line).toContainText('JavaScript');
  await expect(line.locator(`a[href="${AZ}"]`)).toBeVisible();
  await expect(page.locator('#card')).not.toHaveAttribute('aria-busy', /.*/);
  await expect(page.locator('.card-loading-script')).toBeHidden();
  await expect(page.locator('.search')).toBeHidden();
  await expect(page.locator('.try')).toBeHidden();
  await expect(page.locator('#card a[href*="drugs.json"]')).toHaveCount(0);
  await evenLinesWithTargets(line, 'no JavaScript');
  const box = await page.locator('#card').boundingBox();
  expect(box.height, 'no room is kept for a card that is not coming').toBeLessThan(500);
  await ctx.close();
});

test('with the script blocked or unparseable, the loading line itself has the way out', async ({ page }, info) => {
  const html = readFileSync(path.join(ROOT, 'openbill.html'), 'utf8');
  // The page's script is its one <script> without attributes, before the data block (decision 78).
  const at = html.indexOf('</script>', html.indexOf('<script>'));
  // One character more, so the script no longer matches its CSP hash: what a filter or an old engine
  // leaves, a page that never starts.
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), `openbill-${info.project.name}-`)), 'blocked.html');
  writeFileSync(file, `${html.slice(0, at)};${html.slice(at)}`, 'utf8');
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('#card-title')).toHaveText('Drug prices');
  await expect(page.locator('.card-loading-script')).toContainText('Loading');
  await expect(page.locator(`.card-loading-script a[href="${AZ}"]`)).toBeVisible();
  await evenLinesWithTargets(page.locator('.card-loading-script'), 'script blocked');
  await expect(page.locator('#card')).not.toHaveAttribute('aria-busy', /.*/);
  expect(await page.locator('html').getAttribute('data-ready')).toBeNull();
});

// A20: a page saved from the website, or opened alone, had a dozen links that went nowhere.
test('a saved copy, alone in a folder, has no link that needs a file beside it', async ({ page }, info) => {
  const url = pageWithData(info, 'saved.html', {});
  await page.goto(url);
  await pageReady(page);
  await openPanel(page);
  await expect(page.locator('#panel-body li.ndc').first()).toBeVisible();
  // A phone link (the help block's verified numbers, decision 79) needs no file beside it either.
  const relative = (hrefs) => hrefs.filter((h) => !/^(?:https:\/\/|#|tel:(?:\+1\d{10}|711)$)/.test(h));
  const hrefs = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
  expect(relative(hrefs)).toEqual([]);
  expect(hrefs.some((h) => h.startsWith(`${SITE_URL}methodology.html#`))).toBe(true);
  expect(hrefs).toContain(`${SITE_URL}methodology.html`);
  // Figures redrawn later keep to the same rule.
  await settledClick(page, page.locator('.qty-chip').last());
  await expect(page.locator('#panel-body li.ndc').first()).toBeVisible();
  expect(relative(await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))))).toEqual([]);
});

test.describe('on the website', () => {
  // On https the page registers the website's offline helper once it is ready (decision 90). A
  // worker's script is fetched past page.route(), so it would reach the real website: workers are
  // blocked here, where the test is about links. tests/browser/offline.spec.js tests the worker.
  test.use({ serviceWorkers: 'block' });
  test('on the website the same links stay relative, so they follow the site that serves them', async ({ page }) => {
    const html = readFileSync(path.join(ROOT, 'openbill.html'), 'utf8');
    const outside = [];
    page.on('request', (r) => {
      if (!r.url().startsWith(SITE_URL) && !/^(data|about):/.test(r.url())) outside.push(r.url());
    });
    await page.route(`${SITE_URL}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(`${SITE_URL}openbill.html`);
    await pageReady(page);
    await openPanel(page);
    const body = page.locator('#panel-body');
    await expect(body.locator('ul.rules a[href="methodology.html#spread"]')).toHaveCount(1);
    await expect(page.locator('a[href="methodology.html"]').first()).toBeAttached();
    expect(outside, 'nothing asked of any other site').toEqual([]);
  });
});

// A16: the stamp reloaded 1.8 MB, and a reader in a saved copy lost it altogether.
test('the stamp returns to the default card without loading the page again', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 60));
  const stamp = page.locator('.stamp');
  await expect(stamp).toHaveAttribute('href', '#');
  await page.evaluate(() => {
    window.__sameDocument = true;
  });
  await settledClick(page, stamp);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('[data-figure]').first()).toBeVisible();
  await expect(page).toHaveTitle(APP_TITLE);
  // On the default card it changes nothing.
  await settledClick(page, stamp);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await expect(page.locator('[data-figure]').first()).toBeVisible();
  await followHash(page, '#drug=NOT%20A%20DRUG');
  await expect(page.locator('#card-title')).toHaveText('No drug by that name');
  await settledClick(page, stamp);
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  await seen.check();
});

// A15: every keystroke rebuilt the panel, which is most of the card on a product with many NDCs.
test('the panel is built when it opens, kept current while open, and left alone while closed', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(DEFAULT, 30));
  const body = page.locator('#panel-body');
  const reason = (qty) => expected(DEFAULT, qty).s.medicaid_fee.min.reason;
  expect(reason(90)).not.toBe(reason(60));
  await expect(body).toBeEmpty();
  await page.evaluate(() => {
    window.__panelWrites = 0;
    new MutationObserver(() => {
      window.__panelWrites += 1;
    }).observe(document.getElementById('panel-body'), { childList: true, subtree: true });
  });
  const writes = () => page.evaluate(() => window.__panelWrites);
  await settledClick(page, page.locator('.qty-chip[data-qty="90"]'));
  await expect(page.locator('#card-status')).toContainText(`For ${expected(DEFAULT, 90, { set: true }).s.quantity.vars.qty_phrase}: `);
  expect(await writes(), 'closed: not written').toBe(0);
  await expect(body).toBeEmpty();
  // Opened by a click, it shows the quantity on the card, not the one it opened with.
  await openPanel(page);
  await expect(body).toContainText(reason(90));
  await expect(body.locator('li.ndc').first()).toBeVisible();
  // While open it keeps up.
  await settledClick(page, page.locator('.qty-chip[data-qty="60"]'));
  await expect(body).toContainText(reason(60));
  // Closed, it is left alone; open again, it has caught up.
  await openPanel(page);
  await page.evaluate(() => {
    window.__panelWrites = 0;
  });
  await settledClick(page, page.locator('.qty-chip[data-qty="90"]'));
  await expect(page.locator('#card-status')).toContainText(`For ${expected(DEFAULT, 90, { set: true }).s.quantity.vars.qty_phrase}: `);
  expect(await writes(), 'closed again: not written').toBe(0);
  await openPanel(page);
  await expect(body).toContainText(reason(90));
  await seen.check();
});

test('the panel is also built when it is opened some other way, and for printing', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(DEFAULT, 30));
  const body = page.locator('#panel-body');
  await expect(body).toBeEmpty();
  await page.evaluate(() => {
    document.getElementById('panel').open = true;
  });
  await expect(body.locator('li.ndc').first()).toBeVisible();
  // A new card starts empty, and printing fills it, because print shows it open.
  await followHash(page, hashFor(METFORMIN, 30));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await expect(body).toBeEmpty();
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(body.locator('li.ndc').first()).toBeAttached();
  await seen.check();
});

// A8, SITE-05: the figures arriving pushed "Try" and "How to read a card" down the page. The room is
// kept for a card, so a message or the fatal state, far shorter, gives it back when it arrives: that
// moves things up, on a link that has already failed (decision 53). Neither state is checked here.
test('the card arriving does not move the page: layout shift under 0.1, at 6× CPU on slow 4G; reports timings', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-light', 'throttling is Chromium’s, and one phone is enough; the next test has the other sizes');
  test.setTimeout(120_000);
  const gz = zlib.gzipSync(readFileSync(path.join(ROOT, 'openbill.html')), { level: 9 });
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'no-store' });
    res.end(gz);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 562.5, downloadThroughput: 1.44e6 / 8, uploadThroughput: 675e3 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.addInitScript(recordLoadShifts);
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ cls: window.__cls, longest: window.__longest, timings: JSON.parse(document.documentElement.dataset.timings) }));
    const line = `CLS ${r.cls.toFixed(4)}; longest task ${r.longest} ms; unpack ${r.timings.unpack_ms} ms; inflate ${r.timings.inflate_ms} ms; first card ${r.timings.first_card_since_navigation_ms} ms; ready ${r.timings.since_navigation_ms} ms`;
    info.annotations.push({ type: '6x + slow 4G', description: line });
    console.log(`[6x + slow 4G] ${line}`);
    expect(r.cls).toBeLessThan(0.1);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

// Review CT-2: decision 78's budget is no main-thread task over 600 ms, met by unpacking and indexing
// in slices. A machine-independent check: at 6× CPU the longest task is a small share of the
// unpacking and indexing work it was cut from (0.11 to 0.19 measured; 0.66 to 0.71 with one slice).
test('start-up works in slices: at 6× CPU no task is more than 0.4 of the unpacking and indexing work', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile-light', 'CPU throttling is Chromium’s, and one phone is enough');
  test.setTimeout(120_000);
  const gz = zlib.gzipSync(readFileSync(path.join(ROOT, 'openbill.html')), { level: 9 });
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'no-store' });
    res.end(gz);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.addInitScript(recordLoadShifts);
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 90_000 });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({ longest: window.__longest, timings: JSON.parse(document.documentElement.dataset.timings) }));
    const work = r.timings.unpack_docs_ms + r.timings.index_work_ms;
    const line = `longest task ${r.longest} ms; unpacking ${r.timings.unpack_docs_ms} ms and indexing ${r.timings.index_work_ms} ms of work; ratio ${(r.longest / work).toFixed(2)}`;
    info.annotations.push({ type: '6x slices', description: line });
    console.log(`[6x slices] ${line}`);
    expect(work, 'the work was measured').toBeGreaterThan(0);
    expect(r.longest, line).toBeLessThan(0.4 * work);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

for (const [label, hash] of [
  ['the default card', ''],
  ['a drug with no Medicare figure', hashFor(noReference)],
  ['a drug at a quantity', hashFor(METFORMIN, 90)],
]) {
  test(`the card arriving does not move the page: layout shift under 0.1 on ${label}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium reports layout shifts');
    await page.addInitScript(recordLoadShifts);
    await page.goto(PAGE + hash);
    await pageReady(page);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__cls)).toBeLessThan(0.1);
  });
}

/** In the page, before anything else runs: layout shifts and long tasks, as they happen. */
function recordLoadShifts() {
  window.__cls = 0;
  window.__longest = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__longest = Math.max(window.__longest, Math.round(e.duration));
  }).observe({ type: 'longtask', buffered: true });
}

// ---------------------------------------------------------------------------------------------
// Decision 54: what Enter may open, when the list comes and goes, and the NDC a reader came with.

const resultButtons = (page) => page.locator('#results button.result');

/** A query with one result that Enter may open. */
const soloQuery = products
  .map((p) => p.name.split(' ').slice(0, 2).join(' ').toLowerCase())
  .find((q) => {
    const all = search(index, q, { limit: 1000 });
    return all.length === 1 && enterChoice(all) && all[0].match !== 'exact';
  });
/** The start of a word other than a name's first, where that is all the query finds. */
const partialQuery = products
  .flatMap((p) => p.name.split(' ').slice(1, 2))
  .filter((w) => /^[A-Z]{6,}$/.test(w))
  .map((w) => w.slice(0, -1).toLowerCase())
  .find((q) => {
    const all = search(index, q, { limit: 1000 });
    return all.length > 0 && all.every((r) => r.match === 'partial');
  });
/** A row whose FDA form, without its hyphens, reads as more than one product's NDC. */
const severalWays = linked.find((r) => {
  const printed = r.identity && r.identity.package_ndc;
  return printed && printed.replace(/-/g, '').length === 10 && search(index, printed.replace(/-/g, '')).length > 1;
});
const byNdcRow = new Map(linked.map((r) => [r.ndc, r]));
/** A package NADAC does not have, of a labeler and product it does. */
const missingPackage = (() => {
  for (const r of linked) {
    if (search(index, r.ndc.slice(0, 9)).length !== 1) continue;
    for (let i = 0; i < 100; i++) {
      const ndc = r.ndc.slice(0, 9) + String(i).padStart(2, '0');
      if (!byNdcRow.has(ndc)) return { ndc, name: r.name };
    }
  }
  return null;
})();
/** As missingPackage, of a product that has more than one package of that labeler's (A85). */
const missingOfSeveral = (() => {
  for (const p of products) {
    const byPrefix = new Map();
    for (const r of p.rows) byPrefix.set(r.ndc.slice(0, 9), [...(byPrefix.get(r.ndc.slice(0, 9)) || []), r]);
    for (const [prefix, rows] of byPrefix) {
      if (rows.length < 2) continue;
      for (let i = 0; i < 100; i++) {
        const ndc = prefix + String(i).padStart(2, '0');
        if (!byNdcRow.has(ndc)) return { ndc, name: p.name, more: rows.length - 1 };
      }
    }
  }
  return null;
})();
/** A product's exact name that other products' results share, so Enter alone would open it (J25). */
const exactAmongOthers = [METFORMIN, ...products.map((p) => p.name)]
  .map((n) => n.toLowerCase())
  .find((q) => {
    const all = search(index, q, { limit: 1000 });
    return all.length > 1 && enterChoice(all) === all[0];
  });
const mostNdcs = [...products].sort((a, b) => b.rows.length - a.rows.length)[0];
/** No panel at 360 px should pass this on any product; the audit found 53,961 on mostNdcs. */
const PANEL_LIMIT = 13000;

test('Enter: a list stays, one result or an exact name opens, and the same text never jumps to another card', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const title = page.locator('#card-title');
  const status = page.locator('#search-status');

  await input.fill('metformin');
  await expect(resultButtons(page).first().locator('.result-name')).toHaveText(METFORMIN);
  await expect(status).toContainText('Showing the first 20');
  await input.press('Enter');
  await expect(resultButtons(page).first()).toBeFocused();
  await expect(title).toHaveText(DEFAULT);

  await input.fill(soloQuery);
  await expect(status).toContainText('Press Enter to open it.');
  await input.press('Enter');
  await expect(title).toHaveText(search(index, soloQuery)[0].product.name);

  // Its own exact name: the wording depends on whether, this week, anything else matches it too.
  await input.fill(METFORMIN.toLowerCase());
  await expect(status).toContainText(search(index, METFORMIN.toLowerCase()).length === 1 ? 'Press Enter to open it.' : `Press Enter to open ${METFORMIN}.`);
  await input.press('Enter');
  await expect(title).toHaveText(METFORMIN);

  // A partial match is labelled, and Enter leaves it for the reader.
  await input.fill(partialQuery);
  await expect(status).toContainText('partial match');
  await expect(resultButtons(page).first().locator('.result-partial')).toContainText('Partial match');
  await input.press('Enter');
  await expect(input).toBeFocused();
  await expect(title).toHaveText(METFORMIN);

  // Back in the box after a choice: the same text and Enter never replace the card (J25). The text
  // is a product's exact name that finds others too, so without the rule Enter would open it (R02).
  const all = search(index, exactAmongOthers, { limit: 1000 });
  expect(enterChoice(all), exactAmongOthers).toBe(all[0]);
  await input.fill(exactAmongOthers);
  await expect(status).toContainText(`Press Enter to open ${all[0].product.name}.`);
  const second = await resultButtons(page).nth(1).locator('.result-name').textContent();
  expect(second).not.toBe(all[0].product.name);
  await resultButtons(page).nth(1).click();
  await expect(title).toHaveText(second);
  await input.click();
  await expect(resultButtons(page).first()).toBeVisible();
  await expect(status).not.toContainText('Press Enter');
  await input.press('Enter');
  await expect(resultButtons(page).first()).toBeFocused();
  await expect(title).toHaveText(second);
  // Typing in the box again makes it a new search, and Enter opens the exact name (A45).
  await input.focus();
  await input.press('End');
  await input.press('Backspace');
  await input.press(exactAmongOthers.slice(-1));
  await expect(status).toContainText(`Press Enter to open ${all[0].product.name}.`);
  await input.press('Enter');
  await expect(title).toHaveText(all[0].product.name);
  await seen.check();
});

test('Enter does not guess a number: every reading is listed, with a note about the hyphens', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const digits = severalWays.identity.package_ndc.replace(/-/g, '');
  await input.fill(digits);
  const readings = search(index, digits);
  await expect(resultButtons(page)).toHaveCount(readings.length);
  await expect(page.locator('#search-status')).toContainText('Check the hyphens on your label');
  await expect(resultButtons(page).first().locator('.result-name')).toHaveText(severalWays.name);
  await expect(resultButtons(page).first().locator('.result-ndc')).toContainText(`printed ${severalWays.identity.package_ndc} by FDA`);
  await input.press('Enter');
  await expect(input).toBeFocused();
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  // The reader chooses, and the address keeps the reading chosen.
  await resultButtons(page).first().click();
  await expect(page.locator('#card-title')).toHaveText(severalWays.name);
  expect((await hashParams(page)).get('ndc')).toBe(severalWays.ndc);
  // With its hyphens the same number is one package, and Enter opens it.
  await input.fill(severalWays.identity.package_ndc);
  await expect(resultButtons(page)).toHaveCount(1);
  await input.press('Enter');
  await expect(page.locator('#your-ndc')).toContainText(formatNdc(severalWays.ndc));
  await seen.check();
});

test('the list comes back with the box, and leaves on an outside click, a followed link and Back', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const list = resultButtons(page);
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();

  // A click outside closes it; focus comes back with it; a click in the box does too.
  await page.locator('#card-title').click();
  await expect(list).toHaveCount(0);
  await expect(page.locator('#search-status')).toHaveText('');
  await input.focus();
  await expect(list.first()).toBeVisible();
  await page.locator('.search-label').click();
  await expect(list.first()).toBeVisible();
  // Escape closes it (a search box may also clear its own text, as Chromium's does).
  await input.press('Escape');
  await expect(list).toHaveCount(0);
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();

  // Opening a result closes it, and the box brings the same list back (A10).
  await list.nth(1).click();
  await expect(list).toHaveCount(0);
  await expect(page.locator('#card-title')).not.toHaveText(DEFAULT);
  await input.click();
  await expect(list.first()).toBeVisible();

  // A change of address closes it, and so does Back.
  await followHash(page, hashFor(METFORMIN));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await expect(list).toHaveCount(0);
  await input.focus();
  await expect(list.first()).toBeVisible();
  await page.goBack();
  await expect(list).toHaveCount(0);

  // A pending keystroke does not bring it back after the click.
  await page.evaluate(() => {
    const q = document.getElementById('q');
    q.value = 'metformin hcl';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('card-title').click();
  });
  await page.waitForTimeout(150);
  await expect(list).toHaveCount(0);
  await seen.check();
});

test('arrow keys move through the list and back to the box; typing goes to the box; Escape closes', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const list = resultButtons(page);
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();
  await input.press('ArrowDown');
  await expect(list.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(list.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(list.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(input).toBeFocused();
  await input.press('ArrowUp');
  await expect(list.last()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(list.last()).toBeFocused();
  await page.keyboard.press(' ');
  await expect(page.locator('#card-title')).not.toHaveText(DEFAULT);
  await input.click();
  await input.press('ArrowDown');
  await expect(list.nth(0)).toBeFocused();
  await page.keyboard.press('a');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('metformina');
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();
  await input.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
  await expect(list).toHaveCount(0);
  // With the list closed, the arrow opens it.
  await input.press('ArrowDown');
  await expect(list.nth(0)).toBeFocused();
  await seen.check();
});

// A keystroke's search waits 60 ms. An arrow key inside that wait used to take the focus into a list
// the timer then replaced, which dropped the focus on <body>, where Escape reaches nothing.
test('an arrow key in the pause after a keystroke stays in the list, and in the list for that text', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const list = resultButtons(page);
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();
  // In one task, so the key is inside the pause however busy the machine is.
  const typeThenArrow = (text) =>
    page.evaluate((value) => {
      const q = document.getElementById('q');
      q.focus();
      q.value = value;
      q.dispatchEvent(new Event('input', { bubbles: true }));
      q.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    }, text);
  await typeThenArrow('metformin');
  await expect(list.nth(0)).toBeFocused();
  await page.waitForTimeout(200); // longer than the pause
  await expect(list.nth(0)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
  await expect(list).toHaveCount(0);
  // Other words: the arrow goes into their list, not the one still on the screen.
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();
  await typeThenArrow(OTHER_QUERY);
  await expect(list.nth(0)).toHaveAttribute('data-name', search(index, OTHER_QUERY)[0].product.name);
  await expect(list.nth(0)).toBeFocused();
  await seen.check();
});

// The click after a press and a release on different elements lands on an ancestor of both, which
// used to read as a click outside: the list opened on the press and closed on the release.
test('a press that began in the box is not a click outside, wherever it ended', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const list = resultButtons(page);
  await input.fill('metformin');
  await expect(list.first()).toBeVisible();
  const spot = await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const r = document.querySelector('.search').getBoundingClientRect();
    const out = { x: r.x + 40, y: r.y - 6 };
    return { ...out, outside: !document.elementFromPoint(out.x, out.y).closest('.search') };
  });
  expect(spot.outside).toBe(true);
  const box = await input.boundingBox();
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await expect(input).toBeFocused();
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.up();
  await page.waitForTimeout(100);
  await expect(list.first()).toBeVisible();
  // A press outside still closes it, and so does a click with no press, as a key on a link makes.
  await page.locator('#card-title').click();
  await expect(list).toHaveCount(0);
  await input.click();
  await expect(list.first()).toBeVisible();
  await page.evaluate(() => document.getElementById('card-title').click());
  await expect(list).toHaveCount(0);
  await seen.check();
});

// "Your NDC" sat above the figures (decision 54) and pushed "Medicare's price is not your price."
// below a phone's first screen; it comes right after the figures now (decision 90).
test('an entered NDC stays with the card: named after the figures, in the address, across a reload', async ({ page }) => {
  const seen = await open(page, PAGE);
  const row = byName.get(METFORMIN).rows.find((r) => r.identity);
  const input = page.locator('#q');
  await input.fill(formatNdc(row.ndc));
  await expect(resultButtons(page).first().locator('.result-ndc')).toHaveText(`NDC ${formatNdc(row.ndc)}`);
  await input.press('Enter');
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  expect((await hashParams(page)).get('ndc')).toBe(row.ndc);
  const line = page.locator('#your-ndc');
  const check = async () => {
    await expect(line).toContainText(`Your NDC: ${formatNdc(row.ndc)}`);
    await expect(line).toContainText(row.identity.labeler);
    await expect(line).toContainText(row.identity.package_description);
    await expect(line).toContainText(formatUnitPrice(row.nadac.value));
    await expect(line).toContainText(`eff. ${row.nadac.effective_date}`);
    await expect(line.locator('.chip')).toHaveCount(1);
  };
  await check();
  expect(await page.evaluate(() => document.getElementById('figures').nextElementSibling.id)).toBe('your-ndc');

  // A quantity change keeps it in the address, and a reload brings it all back.
  await page.locator('.qty-chip[data-qty="60"]').click();
  await expect.poll(async () => (await hashParams(page)).get('ndc')).toBe(row.ndc);
  await expect.poll(async () => (await hashParams(page)).get('qty')).toBe('60');
  await page.reload();
  await pageReady(page);
  await check();
  expect((await hashParams(page)).get('qty')).toBe('60');

  // It leads to its own entry in the panel, opened, with the others closed.
  await page.locator('button.your-ndc-more').click();
  await expect(page.locator('#panel')).toHaveJSProperty('open', true);
  const item = page.locator(`#panel-body li#ndc-${row.ndc}`);
  await expect(item.locator('details')).toHaveJSProperty('open', true);
  await expect(item.locator('summary')).toBeFocused();
  await expect(item.locator('.ndc-body')).toBeVisible();
  await expect(page.locator('#panel-body details.ndc-more[open]')).toHaveCount(1);

  // The same drug without the NDC is the same drug without the line.
  await followHash(page, hashFor(METFORMIN, 60));
  await expect(line).toHaveCount(0);
  await page.goBack();
  await expect(line).toContainText(formatNdc(row.ndc));
  await seen.check();
});

test('a link’s &ndc= is checked: spelled another way it is rewritten, wrong it is dropped and said so', async ({ page }) => {
  const seen = await open(page, PAGE);
  const row = byName.get(METFORMIN).rows[0];
  const other = byName.get(DEFAULT).rows[0];
  const go = async (raw) => {
    await page.goto('about:blank');
    await page.goto(`${PAGE}#drug=${encodeURIComponent(METFORMIN)}&qty=30&ndc=${encodeURIComponent(raw)}`);
    await pageReady(page);
    await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  };
  await go(formatNdc(row.ndc));
  expect((await hashParams(page)).get('ndc')).toBe(row.ndc);
  await expect(page.locator('#your-ndc')).toContainText(`Your NDC: ${formatNdc(row.ndc)}`);

  await go(other.ndc);
  expect((await hashParams(page)).has('ndc')).toBe(false);
  await expect(page.locator('#your-ndc')).toHaveText(`NDC ${formatNdc(other.ndc)} in this link is not a package of this drug, so it was left out.`);

  const hostile = `<img src=x onerror="window.__xss=1">${'A'.repeat(500)}`;
  await go(hostile);
  expect((await hashParams(page)).has('ndc')).toBe(false);
  await expect(page.locator('#your-ndc')).toContainText('could not be read');
  expect((await page.locator('#your-ndc').textContent()).length).toBeLessThan(200);
  await expect(page.locator('#your-ndc img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();

  await go('');
  await expect(page.locator('#your-ndc')).toHaveCount(0);
  expect((await hashParams(page)).has('ndc')).toBe(false);
  await seen.check();
});

test('a package NADAC does not list is labelled as a different one, and never opened on Enter', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const shown = formatNdc(missingPackage.ndc);
  await input.fill(shown);
  await expect(resultButtons(page)).toHaveCount(1);
  await expect(resultButtons(page).first().locator('.result-name')).toHaveText(missingPackage.name);
  await expect(resultButtons(page).first().locator('.result-ndc')).toContainText('A different package: NDC');
  await expect(page.locator('#search-status')).toHaveText(new RegExp(`^No package in the NADAC file has NDC ${shown}\\. This is the same labeler’s product in a different package`));
  await input.press('Enter');
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  await resultButtons(page).first().click();
  await expect(page.locator('#card-title')).toHaveText(missingPackage.name);
  const line = page.locator('#your-ndc');
  await expect(line).toContainText(`Your NDC: ${shown}`);
  await expect(line).toContainText('This NDC is not in the NADAC file.');
  await expect(line).toContainText('not yours');
  expect((await hashParams(page)).get('ndc')).toBe(missingPackage.ndc);
  await page.reload();
  await pageReady(page);
  await expect(line).toContainText(`Your NDC: ${shown}`);
  await seen.check();
});

test('a number with no match says so once, and a 12-digit number is not called an NDC or a barcode', async ({ page }) => {
  const seen = await open(page, PAGE);
  const input = page.locator('#q');
  const status = page.locator('#search-status');
  const help = page.locator('#search-help');
  await input.fill('99999-9999-99');
  await expect(status).toHaveText(`${searchText('search.no_match', { query: '99999-9999-99' })} No product in the NADAC file has NDC 99999-9999-99.`);
  await expect(help).toContainText('most packages on FDA’s list of prescription drugs are not in it');
  await expect(help).not.toContainText('No product in');

  await input.fill('99999-9999');
  await expect(status).toContainText('No product in the NADAC file has labeler and product code 99999-9999.');

  await input.fill('399999999999');
  await expect(status).toHaveText(`${searchText('search.no_match', { query: '399999999999' })} A 12-digit number is not an NDC.`);
  const row = byName.get(METFORMIN).rows[0];
  await input.fill(`3${row.ndc}`);
  await expect(resultButtons(page).first().locator('.result-name')).toHaveText(METFORMIN);
  await expect(status).toContainText('A 12-digit number is not an NDC.');
  await expect(resultButtons(page).first().locator('.result-ndc')).toContainText('check your label');
  await expect(page.locator('.search')).not.toContainText(/bar ?code|UPC/i);
  await input.press('Enter');
  await expect(page.locator('#card-title')).toHaveText(DEFAULT);
  // BEH-07: chosen, the guess opens the drug, and is not carried as the reader's NDC, which would
  // name it on the card without the hedge.
  await resultButtons(page).first().click();
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  expect((await hashParams(page)).has('ndc')).toBe(false);
  await expect(page.locator('#your-ndc')).toHaveCount(0);
  await seen.check();
});

// A85: the count of the labeler's other packages was never checked.
test('a link to a package NADAC does not list counts the labeler’s other packages of it', async ({ page }) => {
  test.skip(!missingOfSeveral, 'no product this week has two packages of one labeler');
  const seen = await open(page, `${PAGE}${hashFor(missingOfSeveral.name)}&ndc=${missingOfSeveral.ndc}`);
  const { more } = missingOfSeveral;
  await expect(page.locator('#your-ndc')).toContainText('This NDC is not in the NADAC file.');
  await expect(page.locator('#your-ndc')).toContainText(`${more} more of this labeler’s package${more === 1 ? ' is' : 's are'} in Sources and method.`);
  await seen.check();
});

// A70: the reader's own NDC was open only when its button opened the panel.
test('opened by its own summary, the panel has the reader’s NDC open and the others closed', async ({ page }) => {
  const row = byName.get(METFORMIN).rows.find((r) => r.identity);
  const seen = await open(page, `${PAGE}${hashFor(METFORMIN, 30)}&ndc=${row.ndc}`);
  await openPanel(page);
  await expect(page.locator(`#panel-body li#ndc-${row.ndc} > details`)).toHaveJSProperty('open', true);
  await expect(page.locator('#panel-body details.ndc-more[open]')).toHaveCount(1);
  await seen.check();
});

for (const name of [mostNdcs.name, 'NALOXONE 2 MG/2 ML SYRINGE']) {
  test(`the panel stays under ${PANEL_LIMIT} px at 360 wide: ${name}`, async ({ page }) => {
    test.skip(!byName.has(name), `${name} is not in this build`);
    await page.setViewportSize({ width: 360, height: 780 });
    const seen = await open(page, PAGE + hashFor(name));
    await openPanel(page);
    const body = page.locator('#panel-body');
    await expect(body.locator('li.ndc')).toHaveCount(byName.get(name).rows.length);
    expect((await body.boundingBox()).height).toBeLessThan(PANEL_LIMIT);
    await expect(body.locator('details[open]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const sizes = await page.evaluate(() => [...document.querySelectorAll('#panel-body summary')].map((s) => s.getBoundingClientRect().height));
    expect(Math.min(...sizes), 'each summary is a 44px target').toBeGreaterThanOrEqual(44 - 0.01);
    // A nested details stays open when a new quantity rebuilds the panel.
    const first = body.locator('details.ndc-more').first();
    await first.locator('summary').click();
    await expect(first).toHaveJSProperty('open', true);
    await page.locator('#qty').fill('45');
    await expect(body.locator('details.ndc-more').first()).toHaveJSProperty('open', true);
    await seen.check();
  });
}

test('a #ndc- anchor opens that entry on the card that has it, and leaves any other card alone', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, DEFAULT_QTY));
  const row = byName.get(METFORMIN).rows[0];
  await followHash(page, `#ndc-${row.ndc}`);
  await expect(page.locator(`#panel-body li#ndc-${row.ndc} details`)).toHaveJSProperty('open', true);
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, DEFAULT_QTY));
  await followHash(page, `#ndc-${byName.get(DEFAULT).rows[0].ndc}`);
  await expect.poll(() => addressHash(page)).toBe(hashFor(METFORMIN, DEFAULT_QTY));
  await expect(page.locator('#card-title')).toHaveText(METFORMIN);
  await seen.check();
});

test('printing opens the panel’s nested details and puts them back', async ({ page }) => {
  await open(page, PAGE + hashFor(METFORMIN));
  const nested = page.locator('#panel-body details:not([open])');
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(page.locator('#panel-body li.ndc').first()).toBeAttached();
  await expect(nested).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('#panel-body details.ndc-more[open]')).toHaveCount(0);
});

// BLL-3 and BLL-1 (decision 89): on paper, the controls that do nothing there are gone, and the ink is
// dark whatever the screen's colour scheme.
test('on paper the card leaves out Told a price?, Add to my list and Other strengths, and prints dark ink in either scheme', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  for (const sel of ['#told', '#list-add-card', '#others']) await expect(page.locator(sel), sel).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  for (const sel of ['#told', '#list-add-card', '#others']) await expect(page.locator(sel), `${sel} on paper`).toBeHidden();
  const ink = await page.evaluate(() =>
    ['#card-title', '[data-figure="pharmacy"]', '.fig-medicare .not-yours', '.fig-note', '.prov'].map((sel) => {
      const rgb = getComputedStyle(document.querySelector(sel)).color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
      return [sel, Math.max(...rgb)];
    }),
  );
  for (const [sel, max] of ink) expect(max, `${sel} on paper`).toBeLessThanOrEqual(80);
  await page.emulateMedia({ media: null });
  await expect(page.locator('#told')).toBeVisible();
  await seen.check();
});

// BLL-8 (decision 89): the + and − beside a summary are decoration, so a screen reader hears each
// disclosure by its words alone.
test('every disclosure on the card is named by its words alone, with no + or −', async ({ page }) => {
  const seen = await open(page, PAGE + hashFor(METFORMIN, 30));
  const names = await page.evaluate(() =>
    ['#others', '#help-panel', '#cite', '#panel'].filter((sel) => document.querySelector(sel)).map((sel) => [sel, document.querySelector(`${sel} > summary`).textContent.trim()]),
  );
  expect(names.length).toBeGreaterThanOrEqual(3);
  for (const [sel, words] of names) {
    expect(words, sel).not.toMatch(/[+−]$/);
    await expect(page.locator(`${sel} > summary`), sel).toHaveAccessibleName(words);
    // As an ARIA snapshot gives the group, in both engines: its name ends with the words.
    const snap = (await page.locator(sel).ariaSnapshot()).split('\n')[0];
    expect(snap, sel).toContain(words);
    expect(snap, sel).not.toMatch(/[+−]"?:?$/);
  }
  await page.locator('#others > summary').click();
  await expect(page.locator('#others > summary')).toHaveAccessibleName(names.find(([s]) => s === '#others')[1]);
  await seen.check();
});

// ---------------------------------------------------------------------------------------------
// N4 (decision 94): Medicaid's average fill. A card that is not a tablet starts at it, says it is
// Medicaid's average and not the reader's prescription, and compares nothing until the reader taps or
// types; an oral solid keeps 30, 60 and 90 and says the fill on a line; with none, "We don't know yet".

const FILL_CARDS = [
  ['ALBUTEROL HFA 90 MCG INHALER', 'GM'],
  ['AMOXICILLIN 400 MG/5 ML SUSP', 'ML'],
  ['DICLOFENAC SODIUM 1% GEL', 'GM'],
];
for (const [name, unit] of FILL_CARDS) {
  test(`N4: ${name} starts at Medicaid’s average fill: the pressed 44px chip, the line, the derived chip and its sources; no "this pack"`, async ({ page }) => {
    const p = byName.get(name);
    test.skip(!p, `${name} is not in this data`);
    const d = defaultQuantity(p);
    test.skip(d.start !== 'fill', `${name} has no fill in this data`);
    const amount = `${d.fill.value.toFixed(1)} ${unit === 'GM' ? 'g' : 'mL'}`;
    const seen = await open(page, `${PAGE}${hashFor(name)}`);
    await expect(page.locator('#card-title')).toHaveText(name);
    const chip = page.locator('.qty-chip-fill');
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveText(`${amount}, average Medicaid fill`);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(chip).toHaveAttribute('aria-label', d.fill_chip.aria);
    const box = await chip.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44 - 0.01);
    expect(box.width).toBeGreaterThanOrEqual(44 - 0.01);
    await expect(page.locator('#qty')).toHaveValue(String(d.qty));
    const note = page.locator('#qty-note-box');
    await expect(note).toContainText("This is Medicaid's average fill, not your prescription. Check your label.");
    const line = note.locator('.fill-line');
    await expect(line).toContainText("Medicaid's average fill");
    await expect(line).toContainText(amount);
    await expect(line.locator('.chip')).toHaveText(STATE_INFO_LABEL('derived'));
    const src = note.locator('.fill-src');
    await expect(src).toContainText('sdud-national-');
    await expect(src).toContainText('units reimbursed');
    await expect(src).toContainText('prescriptions');
    // Nothing is compared at the fill: no multiple, and the reason where a Medicare figure would compare.
    await expect(page.locator('[data-figure="spread"].multiple')).toHaveCount(0);
    const s = summarizeProduct(p.rows, d.qty, coreOpts());
    if (s.compare.form === 'fill') await expect(page.locator('main')).toContainText(say('qty.fill.held'));
    expect(await page.locator('main').innerText()).not.toMatch(/this pack/i);
    await seen.check();
  });
}

test('N4: at the fill the multiple and the reader’s number wait; once the reader types an amount, they are theirs', async ({ page }) => {
  const name = 'ALBUTEROL HFA 90 MCG INHALER';
  const p = byName.get(name);
  test.skip(!p || defaultQuantity(p).start !== 'fill', `${name} has no fill in this data`);
  const set = summarizeProduct(p.rows, 18, { ...coreOpts(), set: true });
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  await expect(page.locator('[data-figure="spread"].multiple')).toHaveCount(0);
  await expect(page.locator('[data-figure="spread"]')).toHaveText(say('value.not_compared'));
  // The two totals are set smaller at the fill, an amount the reader did not set.
  await expect(page.locator('[data-figure="pharmacy"]')).toHaveClass(/amount-fill/);
  await expect(page.locator('[data-figure="medicare"]')).toHaveClass(/amount-fill/);
  await page.locator('#qty').fill('18');
  await expect(page.locator('#qty')).toHaveValue('18');
  await expect(page.locator('.qty-chip-fill')).toHaveAttribute('aria-pressed', 'false');
  if (set.compare.shown) await expect(page.locator('[data-figure="spread"].multiple')).toHaveCount(1);
  await expect(page.locator('main')).not.toContainText(say('qty.fill.held'));
  await expect(page.locator('[data-figure="pharmacy"]')).not.toHaveClass(/amount-fill/);
  // Tapping the fill's chip is the reader choosing that amount: it is theirs then, and compared.
  const tapped = summarizeProduct(p.rows, defaultQuantity(p).qty, { ...coreOpts(), set: true });
  await page.locator('.qty-chip-fill').click();
  await expect(page.locator('.qty-chip-fill')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-figure="spread"].multiple')).toHaveCount(tapped.compare.shown ? 1 : 0);
  await expect(page.locator('main')).not.toContainText(say('qty.fill.held'));
  await seen.check();
});

test('N4: an oral solid keeps 30, 60 and 90, and says Medicaid’s average fill on a line with its chip', async ({ page }) => {
  const name = 'ATORVASTATIN 20 MG TABLET';
  const p = byName.get(name);
  const d = p && defaultQuantity(p);
  test.skip(!d || d.fill_use !== 'info', `${name} has no fill line in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  await expect(page.locator('.qty-chip')).toHaveText(['30', '60', '90']);
  await expect(page.locator('.qty-chip-fill')).toHaveCount(0);
  const line = page.locator('#qty-note-box .fill-info');
  await expect(line).toContainText(`Medicaid's average fill for this product: ${d.fill.value.toFixed(1)} tablets`);
  await expect(line.locator('.chip')).toHaveText(STATE_INFO_LABEL('derived'));
  await seen.check();
});

test('N4: a card with no fill says "We don\'t know yet" and why, beside the placeholder\'s own sentence', async ({ page }) => {
  const name = 'FLUTICASONE PROP 50 MCG SPRAY';
  const p = byName.get(name);
  const d = p && defaultQuantity(p);
  test.skip(!d || d.start !== 'placeholder' || !d.fill || !d.fill.missing, `${name} is not a placeholder without a fill in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  const line = page.locator('#qty-note-box .fill-missing');
  await expect(line).toContainText("Medicaid's average fill: We don't know yet.");
  await expect(line.locator('.why')).toHaveText(d.fill.reason);
  // The placeholder's own words stay: its kicker, and nothing compared.
  await expect(page.locator('main')).toContainText(summarizeProduct(p.rows, d.qty, coreOpts()).quantity.kicker);
  await expect(page.locator('[data-figure="spread"].multiple')).toHaveCount(0);
  await expect(page.locator('.qty-chip-fill')).toHaveCount(0);
  await seen.check();
});

test('N4: at the fill a brand’s generic row is per unit and its link carries no quantity; once the reader sets one, both follow it', async ({ page }) => {
  const name = 'SPIRIVA HANDIHALER 18 MCG CAP';
  skipIfGone(name);
  const p = byName.get(name);
  const d = defaultQuantity(p);
  const g = genericRow(name);
  test.skip(d.start !== 'fill' || !g || g.kind !== 'linked', `${name} does not start at the fill with a linked generic in this data`);
  const seen = await open(page, `${PAGE}${hashFor(name)}`);
  const link = page.locator('#generic .generic-link');
  await expect(link.locator('.generic-figure')).toHaveText(g.figure);
  expect(g.pack.missing).toBeTruthy();
  await expect(link).toHaveAttribute('href', hashFor(g.sibling.name));
  await page.locator('#qty').fill('30');
  const set = genericRow(name, '30', true);
  await expect(link.locator('.generic-figure')).toHaveText(set.figure);
  await expect(link).toHaveAttribute('href', hashFor(g.sibling.name, '30'));
  await seen.check();
});
