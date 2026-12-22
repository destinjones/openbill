// The phone fold sweep (decision 86, review F-C): node tools/fold_sweep.mjs [--engine=chromium]
//   [--width=360] [--height=780] [--out=file.json] [--today=YYYY-MM-DD] [--suffix=&asof=YYYY-MM-DD]
//   [--ndc=own|foreign]
//
// Opens openbill.html from a file:// URL and visits every product's card by changing
// location.hash, as a link would, at its starting quantity. --suffix is added to each card's
// address, so a dated link (&asof=) can be swept too (decision 89). --ndc adds each card's own
// first NDC (&ndc=, so the card shows "Your NDC" with its package), or with --ndc=foreign another
// product's NDC (so the card says the NDC was left out); decision 90. WebKit blocks
// every navigation after the 200th in one page ("Excessive navigation attempts blocked."), so a
// fresh page is opened every RELOAD cards (decision 89, BLL-7). For each card it records
// where, in CSS px from the top of the page, these end: the first figure (the average invoice
// price), the Medicare figure or its "We don't know yet", "Medicare's price is not your price.",
// how the two compare, and "Told a price?". On a card that shows the name's Medicare Part D total
// (N7, decision 92) it also records where that figure starts (`total_top`) and where the block's
// not-your-price line ends (`total`). On a card that shows the same-year check (N5, decision 95) it
// records where its sentence starts (`same_top`) and where its "Medicare's price is not your price."
// ends (`same`). It prints how many cards have the first figure, the Medicare figure or the
// not-your-price line below the first screen (decision 70 wants none), how many show some of the
// total or of the same-year check on the first screen but not its not-your-price line (decisions 92
// and 95 want none), the worst of each, and the comparison's count for the record. With --out it
// writes every card's row.
//
// Run `node build.js` first. Needs the dev dependency (`npm ci`, `npx playwright install`). Takes
// about four minutes for 5,950 cards in Chromium. The clock is fixed to the NADAC file's retrieved
// date (or --today), so the same build gives the same numbers.

import { chromium, webkit, firefox } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PAGE = pathToFileURL(path.join(ROOT, 'openbill.html')).href;
const ENGINES = { chromium, webkit, firefox };
const BATCH = 150;
const RELOAD = 150; // under WebKit's 200 navigations per page

function arg(name, fallback) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : fallback;
}

/** Where each part of the card ends, in page px, for each name: run in the page. */
async function measureBatch(page, names, suffix, ndcs) {
  return page.evaluate(async ([batch, suffix, ndcs]) => {
    const out = [];
    const bottom = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width === 0 && r.height === 0 ? null : Math.round(r.bottom + window.scrollY);
    };
    const top = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width === 0 && r.height === 0 ? null : Math.round(r.top + window.scrollY);
    };
    for (const [k, name] of batch.entries()) {
      await new Promise((resolve) => {
        window.addEventListener('hashchange', () => resolve(), { once: true });
        location.hash = `#drug=${encodeURIComponent(name)}${suffix}${ndcs ? `&ndc=${ndcs[k]}` : ''}`;
      });
      const title = document.getElementById('card-title');
      out.push({
        name,
        shown: Boolean(title && title.textContent === name),
        hero: bottom('[data-figure="pharmacy"]') ?? bottom('[data-figure="pharmacy-unit"]'),
        medicare: bottom('[data-figure="medicare"]') ?? bottom('.fig-medicare .unknown'),
        not_yours: bottom('.fig-medicare .not-yours'),
        total: bottom('.fig-total .not-yours'),
        total_top: top('[data-figure="partd-total"]'),
        same: bottom('.same-year .same-not-yours'),
        same_top: top('[data-figure="same-year"]'),
        compare: bottom('[data-figure="spread"]'),
        told: bottom('#told'),
        ndc: Boolean(document.getElementById('your-ndc')),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
      });
    }
    return out;
  }, [names, suffix, ndcs]);
}

async function main() {
  const engine = arg('engine', 'chromium');
  const width = Number(arg('width', '360'));
  const height = Number(arg('height', '780'));
  const out = arg('out', null);
  const suffix = arg('suffix', '');
  if (suffix && !/^(&[a-z]+=[\w.-]*)+$/.test(suffix)) throw new Error(`not an address suffix: ${suffix}`);
  const ndcMode = arg('ndc', process.argv.includes('--ndc') ? 'own' : null);
  if (ndcMode !== null && ndcMode !== 'own' && ndcMode !== 'foreign') throw new Error(`--ndc is own or foreign, not ${ndcMode}`);
  if (ndcMode && /&ndc=/.test(suffix)) throw new Error('--ndc and a --suffix with &ndc= cannot both be given');
  const doc = JSON.parse(readFileSync(path.join(ROOT, 'data', 'drugs.json'), 'utf8'));
  const today = arg('today', doc.sources.nadac.retrieved_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`not an ISO date: ${today}`);
  if (!ENGINES[engine]) throw new Error(`no such engine: ${engine}`);
  const products = groupProducts(linkRows(doc));
  const names = products.map((p) => p.name);
  // Each card's own first NDC, or the next product's (never one of its own: two products never share an NDC).
  const ndcOf = ndcMode === 'own' ? products.map((p) => p.rows[0].ndc) : ndcMode === 'foreign' ? products.map((p, i) => products[(i + 1) % products.length].rows[0].ndc) : null;
  const phone = width < 700;
  const browser = await ENGINES[engine].launch();
  try {
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone && engine !== 'firefox', hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
    let page = null;
    const fresh = async () => {
      if (page) await page.close();
      page = await ctx.newPage();
      page.on('request', (r) => {
        if (!/^(file|data):/.test(r.url())) throw new Error(`the page asked for ${r.url()}`);
      });
      await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));
      await page.goto(PAGE);
      await page.locator('html[data-ready="true"]').waitFor({ timeout: 120_000 });
    };
    const rows = [];
    for (let i = 0; i < names.length; i += BATCH) {
      if (i % RELOAD === 0) await fresh();
      rows.push(...(await measureBatch(page, names.slice(i, i + BATCH), suffix, ndcOf && ndcOf.slice(i, i + BATCH))));
      process.stderr.write(`${rows.length} of ${names.length}\r`);
    }
    await page.close();
    await ctx.close();
    process.stderr.write('\n');
    if (out) writeFileSync(out, `${JSON.stringify(rows)}\n`);
    const over = (k) => rows.filter((r) => r[k] !== null && r[k] > height);
    const worst = (k) => rows.reduce((w, r) => (r[k] !== null && (!w || r[k] > w[k]) ? r : w), null);
    const ndcWords = ndcMode ? ` with ${ndcMode === 'own' ? 'its own' : 'another product’s'} &ndc= (the note on ${rows.filter((r) => r.ndc).length})` : '';
    console.log(`${rows.length} cards at ${width}×${height} in ${engine}${suffix ? ` with ${suffix}` : ''}${ndcWords}; not shown ${rows.filter((r) => !r.shown).length}; sideways ${rows.filter((r) => r.sideways).length}`);
    for (const k of ['hero', 'medicare', 'not_yours', 'compare', 'told']) {
      const w = worst(k);
      const o = over(k);
      console.log(`${k.padEnd(9)} below the first screen: ${String(o.length).padStart(5)}; lowest ${w ? `${w[k]} (${w.name})` : 'none'}${o.length && k !== 'compare' ? `\n  ${o.map((r) => `${r.name} ${r[k]}`).join('\n  ')}` : ''}`);
    }
    // A total that starts on the first screen ends its not-your-price line there too.
    const cut = rows.filter((r) => r.total_top !== null && r.total_top < height && r.total > height);
    const shown = rows.filter((r) => r.total_top !== null);
    const onFirst = shown.filter((r) => r.total_top < height);
    console.log(`total     shown on ${shown.length} cards, starting on the first screen on ${onFirst.length}; its line below the first screen there: ${cut.length}${cut.length ? `\n  ${cut.map((r) => `${r.name} ${r.total_top}-${r.total}`).join('\n  ')}` : ''}`);
    // The same-year check likewise (decision 95): its sentence and its not-your-price line never
    // part at the fold.
    const sameCut = rows.filter((r) => r.same_top !== null && r.same_top < height && r.same > height);
    const sameShown = rows.filter((r) => r.same_top !== null);
    const sameFirst = sameShown.filter((r) => r.same_top < height);
    console.log(`same year shown on ${sameShown.length} cards, starting on the first screen on ${sameFirst.length}; its line below the first screen there: ${sameCut.length}${sameCut.length ? `\n  ${sameCut.map((r) => `${r.name} ${r.same_top}-${r.same}`).join('\n  ')}` : ''}`);
    const bad = ['hero', 'medicare', 'not_yours'].reduce((n, k) => n + over(k).length, 0) + cut.length + sameCut.length;
    process.exitCode = bad ? 1 : 0;
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
