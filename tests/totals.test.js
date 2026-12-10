// N7 (decision 92): what Medicare Part D spent under a name, even where a price is refused.
// src/core/totals.js, partDTotal() in rules.js, the search's missing screen, "Use this number", My
// list and the drug pages, on the fixture (made-up totals for Eliquis and Fixtulin) and on the real
// data. The rule: a total is shown only under CMS's exact brand name (spacing and case aside), on
// the one Overall row, never for an OTC product, never per unit, never in a multiple, never in the
// JSON-LD, and always with "Medicare's price is not your price."

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts, buildIndex, searchTables, searchScreen } from '../src/core/search.js';
import { summarizeProduct, partDTotal, partDNameContext, defaultQuantity } from '../src/core/rules.js';
import { totalsName, totalUnderName } from '../src/core/totals.js';
import { formatFiledTotal } from '../src/core/money.js';
import { citeNumber } from '../src/core/cite.js';
import { listView } from '../src/core/list.js';
import { NOT_YOUR_PRICE, say } from '../src/core/words.js';
import { buildModel, renderDrugPage } from '../src/build/drugpage.js';
import { readData } from '../tools/site.mjs';
import { pageDoc } from '../build.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const viaJson = (x) => JSON.parse(JSON.stringify(x));
const fixtureProducts = (doc = FIXTURE) => groupProducts(linkRows(doc));
const fixtureProduct = (name, doc = FIXTURE) => fixtureProducts(doc).find((p) => p.name === name);
const NOTE = (name) => `All strengths and forms under the name ${name}. Gross, before rebates. Includes what patients paid.`;

test('formatFiledTotal: whole dollars as CMS files them, cents only when the file has them', () => {
  assert.equal(formatFiledTotal(12970296347), '$12,970,296,347');
  assert.equal(formatFiledTotal(4179511486.3), '$4,179,511,486.30');
  assert.equal(formatFiledTotal(245290113.89), '$245,290,113.89');
  assert.equal(formatFiledTotal(98765.43), '$98,765.43');
  assert.throws(() => formatFiledTotal(Number.NaN));
});

test('totalUnderName: one exact name, spacing and case aside; nothing similar, and a name two keys share is neither\'s', () => {
  const totals = { Eliquis: { spending: 1 }, 'Humira(Cf)': { spending: 2 }, 'Xyz*': { spending: 3 }, Dup: { spending: 4 }, 'DUP ': { spending: 5 } };
  assert.equal(totalsName('  ozempic   pen '), 'OZEMPIC PEN');
  assert.equal(totalUnderName(totals, 'ELIQUIS').key, 'Eliquis');
  assert.equal(totalUnderName(totals, ' eliquis ').key, 'Eliquis');
  assert.equal(totalUnderName(totals, 'HUMIRA(CF)').key, 'Humira(Cf)');
  for (const near of ['Eliquis Starter Pack', 'Eliqui', 'Humira', 'Humira(Cf) Pen', 'Xyz', '']) assert.equal(totalUnderName(totals, near), null, near);
  assert.equal(totalUnderName(totals, 'dup'), null, 'two keys read the same: no total');
  assert.equal(totalUnderName(null, 'Eliquis'), null);
  assert.equal(totalUnderName([], 'Eliquis'), null);
});

test('partDTotal on the fixture: the name\'s total, its label, its note, never a figure for the product', () => {
  const p = fixtureProduct('ELIQUIS 5 MG TABLET');
  const t = partDTotal(p.rows, FIXTURE.part_d_totals);
  assert.equal(t.key, 'Eliquis');
  assert.equal(t.amount, '$1,234,567,890');
  assert.equal(t.label, 'Medicare Part D total cost, 2024');
  assert.equal(t.record, FIXTURE.part_d_totals.Eliquis.spending);
  assert.equal(t.claims.value, 2345678);
  assert.deepEqual(t.lines.map((l) => l.text), [NOTE('Eliquis')]);
  const fix = partDTotal(fixtureProduct('FIXTULIN 100 UNIT/ML VIAL').rows, FIXTURE.part_d_totals);
  assert.equal(fix.amount, '$98,765.43');
  assert.equal(fix.beneficiaries, null, 'a blank Tot_Benes stays blank');
  // summarizeProduct carries it only when the card passes the table.
  const s = summarizeProduct(p.rows, 60, { totals: FIXTURE.part_d_totals });
  assert.equal(s.partd_total.amount, '$1,234,567,890');
  assert.equal(summarizeProduct(p.rows, 60, {}).partd_total, null);
  // It is never the Medicare figure, and never compared with anything.
  assert.notEqual(s.medicare && s.medicare.amount, t.amount);
  assert.doesNotMatch(JSON.stringify(s.compare || {}), /1,234,567,890/);
});

test('partDTotal attaches nothing to a similar name, an OTC product, a row joined to another name, or a product not on the market in the data year', () => {
  const totals = FIXTURE.part_d_totals;
  const rows = fixtureProduct('ELIQUIS 5 MG TABLET').rows;
  const edit = (f) => rows.map((r) => Object.freeze(f({ ...r })));
  assert.equal(partDTotal(edit((r) => ({ ...r, identity: { ...r.identity, proprietary_name: 'Eliquis Starter Pack' } })), totals), null, 'a similar name');
  assert.equal(partDTotal(edit((r) => ({ ...r, otc: true })), totals), null, 'sold without a prescription');
  assert.equal(partDTotal(edit((r) => ({ ...r, identity: null })), totals), null, 'no FDA record: no name to look up');
  assert.equal(partDTotal(edit((r) => ({ ...r, part_d: { ...r.part_d, brand_name: 'Eliquis Xr' } })), totals), null, 'joined to another Part D name');
  assert.equal(
    partDTotal(edit((r) => ({ ...r, part_d: null, part_d_unmatched: { code: 'not_in_data_year' } })), totals),
    null,
    'first marketed after the data year',
  );
  assert.equal(partDTotal(rows, { Eliquis: { brand_name: 'Eliquis', generic_name: 'Apixaban' } }), null, 'no spending record');
  assert.equal(partDTotal(rows, null), null);
  assert.equal(partDTotal(fixtureProduct('METFORMIN HCL 500 MG TABLET').rows, totals), null, 'no total under the name');
});

// ---- the real data ------------------------------------------------------------------------------

const { doc } = readData();
const LINKED = linkRows(doc);
const REAL = groupProducts(LINKED);
const byName = new Map(REAL.map((p) => [p.name, p]));
const OPTS = { partDContext: partDNameContext(LINKED), fees: doc.medicaid_dispensing_fees, sources: doc.sources, totals: doc.part_d_totals, date: doc.sources.nadac.retrieved_date };
const card = (p, qty) => summarizeProduct(p.rows, qty === undefined ? defaultQuantity(p).qty : qty, OPTS);

function here(t, name) {
  if (byName.has(name)) return true;
  t.diagnostic(`${name} is no longer in the NADAC file of ${doc.sources.nadac.as_of_date}; its checks did not run`);
  return false;
}

test('OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN: the name\'s 2024 total, $12,970,296,347 as CMS files it (spot check partd-total-ozempic-spending)', (t) => {
  if (!here(t, 'OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN')) return;
  const s = card(byName.get('OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN'));
  assert.equal(s.partd_total.key, 'Ozempic');
  assert.equal(s.partd_total.amount, '$12,970,296,347');
  assert.equal(s.partd_total.record.state, 'filed');
  assert.equal(s.reference && s.reference.kind, 'part_d', 'the pen keeps its own Medicare figure');
  // The tablet was not on the market in 2024: no total, as it has no Part D figure.
  if (byName.has('OZEMPIC 4 MG TABLET')) assert.equal(card(byName.get('OZEMPIC 4 MG TABLET')).partd_total, null);
});

test('"Use this number" quotes the total with its state and the not-your-price line; My list never adds it up', (t) => {
  if (!here(t, 'OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN')) return;
  const p = byName.get('OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN');
  const s = card(p);
  const c = citeNumber(s, { build_id: '1dd9031f9303' });
  const q = c.quote.lines.find((l) => l.key === 'cite.quote.partd_total');
  assert.ok(q, 'the quote has the total line');
  assert.ok(q.text.includes('$12,970,296,347 (filed;'), q.text);
  assert.ok(q.text.endsWith(NOT_YOUR_PRICE), q.text);
  assert.doesNotMatch(q.text, /\d times\b|×|per (unit|pack|fill)/);
  // The list's sum is the same with and without the table, and never holds the total.
  const entries = [{ name: p.name, qty: '3' }, { name: 'ARIPIPRAZOLE 10 MG TABLET', qty: '30' }];
  const view = (totals) => listView(entries, { find: (n) => byName.get(n) || null, summarize: (pr, qty, set) => summarizeProduct(pr.rows, qty, { ...OPTS, totals, set: Boolean(set) }), asOf: doc.sources.nadac.as_of_date });
  const withT = view(doc.part_d_totals);
  const without = view(null);
  assert.equal(withT.sum.text, without.sum.text);
  assert.doesNotMatch(JSON.stringify(withT), /12,970,296,347|12970296347/);
});

test('REVLIMID: no NADAC row, and the search says what Part D spent under the name, gross, with its source and the not-your-price line', () => {
  const index = buildIndex(REAL, searchTables(doc));
  const s = searchScreen(index, 'REVLIMID');
  assert.equal(s.kind, 'missing');
  assert.equal(s.results.length, 0);
  const keys = s.lines.map((l) => l.key);
  assert.deepEqual(keys.slice(0, 4), ['search.absent', 'search.total', 'search.total.note', 'search.total.source']);
  const text = (k) => s.lines.find((l) => l.key === k).text;
  assert.equal(text('search.total'), "Medicare Part D total cost in 2024, under the name Revlimid: $4,179,511,486.30 (filed). Medicare's price is not your price.");
  assert.equal(text('search.total.note'), NOTE('Revlimid'));
  assert.equal(text('search.total.source'), `CMS Medicare Part D Spending by Drug, ${doc.sources.partd.source_file}, data year 2024, published ${doc.sources.partd.as_of_date}.`);
  assert.equal(s.total.amount, '$4,179,511,486.30');
  // The generic name is not the brand: no total under it, and no line that says one.
  const g = searchScreen(index, 'lenalidomide');
  assert.equal(g.total || null, null);
  assert.ok(!g.lines.some((l) => l.key.startsWith('search.total')));
});

test('decision 91: TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB gets a Part D figure from the cut name, and no total (its FDA name is not CMS\'s cut name)', (t) => {
  const name = 'TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB';
  if (!here(t, name)) return;
  const s = card(byName.get(name), 30);
  assert.equal(s.reference && s.reference.kind, 'part_d', 'a Medicare Part D figure');
  assert.ok(byName.get(name).rows.some((r) => r.part_d && r.part_d.brand_name === 'Triamterene-Hydrochlorothiazid'));
  assert.equal(s.partd_total, null);
});

test('the drug page shows the block and the five-year table, says "not filed" for a blank, and keeps the total out of the JSON-LD', () => {
  const model = buildModel(doc);
  // A product whose name has a data year CMS left blank (a drug new to Part D, or a count under 11).
  const p = model.products.find((q) => {
    const t = partDTotal(q.rows, doc.part_d_totals);
    return t && doc.part_d_totals[t.key].years.some((y) => y.includes(null));
  });
  assert.ok(p, 'a product with a blank year');
  const t = partDTotal(p.rows, doc.part_d_totals);
  const { html } = renderDrugPage(model, p);
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const visible = html.replace(/<script[\s\S]*?<\/script>/g, '');
  assert.ok(visible.includes(`data-figure="partd-total">${t.amount}<`), p.name);
  assert.ok(visible.includes(NOTE(t.name)));
  const block = /<section class="fig fig-total"[\s\S]*?<\/section>/.exec(visible)[0];
  assert.ok(block.includes(`<p class="not-yours"><strong>${NOT_YOUR_PRICE.replace("'", '&#39;')}</strong></p>`), 'the block says Medicare\'s price is not your price');
  assert.match(block, /data-prov="total"/, 'the block has its provenance');
  const table = /<table class="compare totals">[\s\S]*?<\/table>/.exec(visible)[0];
  assert.equal((table.match(/<tr><th scope="row">/g) || []).length, doc.part_d_totals[t.key].years.length, 'one row per data year');
  assert.ok(table.includes(say('static.td.blank')), 'a blank cell says so');
  const digits = String(doc.part_d_totals[t.key].spending.value).replace('.', '');
  assert.ok(!ld.replace(/[^0-9]/g, ' ').split(' ').includes(String(doc.part_d_totals[t.key].spending.value)), 'the JSON-LD has no total');
  assert.ok(!ld.includes(t.amount) && !ld.replace(/,/g, '').includes(digits.slice(0, 8)), 'the JSON-LD has no total');
  assert.doesNotMatch(ld, /Part D total/i);
  // No total: no block, no table.
  const none = model.products.find((q) => !partDTotal(q.rows, doc.part_d_totals));
  assert.doesNotMatch(renderDrugPage(model, none).html, /fig-total|class="compare totals"/);
});

test('pageDoc: the page carries only the totals a card or the search shows, each as its spending record alone', () => {
  const page = pageDoc(doc);
  const kept = page.part_d_totals;
  assert.deepEqual(Object.keys(page), Object.keys(doc), 'every other part of the doc is the same object');
  // The rows are the page's own since decision 94 (without medicaid_use; tests/build.test.js checks
  // them); the rest is the same object. assert.ok, so a failure does not print 30,000 rows.
  // Since decision 95 sources is the page's own too: sources.nadac_same_year gains page_blocks (tests/build.test.js).
  for (const k of Object.keys(doc)) if (k !== 'part_d_totals' && k !== 'rows' && k !== 'sources') assert.ok(page[k] === doc[k], k);
  assert.deepEqual(Object.keys(page.sources), Object.keys(doc.sources));
  for (const k of Object.keys(doc.sources)) if (k !== 'nadac_same_year') assert.ok(page.sources[k] === doc.sources[k], `sources.${k}`);
  assert.equal(page.rows.length, doc.rows.length);
  for (const [k, e] of Object.entries(kept)) {
    assert.deepEqual(Object.keys(e), ['spending'], k);
    assert.equal(e.spending, doc.part_d_totals[k].spending, k);
  }
  // Every card shows the same total from the page's table as from the full one.
  const shown = new Set();
  for (const p of REAL) {
    const full = partDTotal(p.rows, doc.part_d_totals);
    const onPage = partDTotal(p.rows, kept);
    assert.equal(onPage && onPage.amount, full && full.amount, p.name);
    if (full) shown.add(full.key);
  }
  for (const k of ['Ozempic', 'Eliquis', 'Revlimid']) assert.ok(Object.hasOwn(kept, k), k);
  assert.ok(Object.keys(kept).length < Object.keys(doc.part_d_totals).length, 'names no screen shows stay in the data file');
  assert.ok(shown.size > 1000, `${shown.size} names on cards`);
  assert.deepEqual(viaJson(pageDoc(FIXTURE).part_d_totals), { Eliquis: { spending: FIXTURE.part_d_totals.Eliquis.spending }, Fixtulin: { spending: FIXTURE.part_d_totals.Fixtulin.spending } });
});
