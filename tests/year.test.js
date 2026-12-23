// The year turns (decision 99): the same data read on 31 December 2026 and on 2 January 2027. What
// follows the calendar changes on the day: which negotiated price is in force, with its label, its
// future prices and the words that quote it. What follows the files does not: NADAC, Part D's year, the
// same-year check, and the since-January line, whose heading names the file's year, because "this
// year" would name the wrong one from 1 January until the first file of 2027 is in. The static pages
// have no clock, so every sentence on them has to stay true whatever day it is read.
//
// The year is the one data/drugs.json's negotiated price file lists next, so a later file moves the
// two days with it; nothing here is typed that the file says.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readData } from '../tools/site.mjs';
import { buildModel, renderDrugPage } from '../src/build/drugpage.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, defaultQuantity, partDNameContext, freshness } from '../src/core/rules.js';
import { SOURCE_INFO } from '../src/core/sources.js';
import { citeNumber } from '../src/core/cite.js';
import { listView } from '../src/core/list.js';
import { askAtCounter } from '../src/core/counter.js';
import { formatMoney, formatUnitPrice } from '../src/core/money.js';
import { NOT_YOUR_PRICE, say } from '../src/core/words.js';

const { doc } = readData();
const LINKED = linkRows(doc);
const REAL = groupProducts(LINKED);
const byName = new Map(REAL.map((p) => [p.name, p]));
const CONTEXT = partDNameContext(LINKED);
const AS_OF = doc.sources.nadac.as_of_date;

/** The last day of the NADAC file's year and the second of the next: the turn a reader of this data meets. */
const YEAR = Number(AS_OF.slice(0, 4));
const OLD = `${YEAR}-12-31`;
const NEW = `${YEAR + 1}-01-02`;

const card = (p, date) => summarizeProduct(p.rows, defaultQuantity(p).qty, { partDContext: CONTEXT, fees: doc.medicaid_dispensing_fees, sources: doc.sources, totals: doc.part_d_totals, date });
const prices = (p) => (p.rows.find((r) => r.mfp) || { mfp: { prices: [] } }).mfp.prices.filter((x) => x.unit_price);
/** A price of the negotiated price file, per unit, with every decimal it files. */
const unitPrice = (e) => formatUnitPrice(e.unit_price.value, 6);
const inForce = (p, date) => prices(p).find((x) => x.effective_date <= date && (x.end_date === null || date <= x.end_date)) || null;
/** Every { key, text } line of the summary's Medicare figure, wherever it stands on the card. */
function notes(s) {
  const out = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.key === 'string' && typeof x.text === 'string') out.push(x);
    for (const v of Object.values(x)) walk(v);
  };
  walk([s.reference.notes, s.mfp]);
  return out.filter((n, i) => out.findIndex((m) => m.key === n.key && m.text === n.text) === i);
}
const keys = (s) => notes(s).map((n) => n.key);
const allText = (s) => JSON.stringify([s.reference, s.compare, s.mfp && notes(s), s.since_january && [s.since_january.label, s.since_january.text, s.since_january.note]]);

/** One name for each way the turn goes; the preferred name first, any other product of its kind after it. */
function pick(prefer, kind) {
  return [prefer, ...REAL.map((p) => p.name)].map((n) => byName.get(n)).find((p) => p && p.rows.every((r) => r.mfp) && kind(p)) || null;
}

const both = pick('ELIQUIS 5 MG TABLET', (p) => inForce(p, OLD) && inForce(p, NEW) && inForce(p, OLD).unit_price.value !== inForce(p, NEW).unit_price.value);
const starts = pick('OZEMPIC 1 MG/DOSE (4 MG/3 ML) PEN', (p) => !inForce(p, OLD) && inForce(p, NEW) && !card(p, OLD).reference.missing && !prices(p).some((x) => x.effective_date <= OLD));
const leaves = pick('ENTRESTO 24 MG-26 MG TABLET', (p) => inForce(p, OLD) && !prices(p).some((x) => x.end_date === null || x.end_date >= NEW));

test('a drug with a negotiated price in both years: each day shows its own year’s, names the next, and quotes the one in force', (t) => {
  if (!both) return t.skip('no drug with a negotiated price in both years in this file');
  const p = both;
  for (const [day, year] of [[OLD, YEAR], [NEW, YEAR + 1]]) {
    const s = card(p, day);
    const now = inForce(p, day);
    assert.equal(s.reference.kind, 'mfp', day);
    assert.equal(s.reference.label, say('label.mfp', { mfp_year: String(year) }), day);
    assert.equal(s.reference.range.min.value, now.unit_price.value, day);
    assert.equal(s.reference.range.min.effective_date, now.effective_date, `${day}: its source line is the price's own`);
    assert.equal(formatMoney(s.reference.pack.min.value), formatMoney(Math.round(now.unit_price.value * s.quantity.qty * 100) / 100));
    assert.ok(JSON.stringify(s.compare).includes(say('compare.mfp.none')), day);
    // The future prices, and only those: on 2 January 2027's is the card's own, not a price to come.
    const next = prices(p).filter((x) => x.effective_date > day);
    const said = notes(s).filter((n) => /^note\.mfp\.(next|later)$/.test(n.key)).map((n) => n.text);
    assert.deepEqual(said.map((x) => /from (\d{4}-\d{2}-\d{2}):/.exec(x)[1]), next.map((x) => x.effective_date), day);
    for (const [i, x] of next.entries()) assert.ok(said[i].includes(`${unitPrice(x)} per `), said[i]);
    // Quoting it, asking about it and listing it say the same year and price.
    const c = citeNumber(s, { build_id: '000000000000', page_url: 'https://example.org/', date: day });
    const quote = JSON.stringify(c);
    assert.ok(quote.includes(`in ${year} is ${unitPrice(now)} per `), `${day}: ${quote.slice(0, 900)}`);
    const ask = JSON.stringify(askAtCounter(s, null, { insulin: false }));
    assert.ok(ask.includes(`negotiated price for ${year}`), `${day}: ${ask}`);
    const v = listView([{ name: p.name, qty: null }], { find: (n) => byName.get(n), summarize: (q) => card(q, day), asOf: AS_OF, today: day });
    assert.equal(v.rows[0].medicare.label, s.reference.label, day);
    assert.equal(v.rows[0].medicare.text, formatMoney(s.reference.pack.min.value), day);
  }
  assert.notEqual(card(p, OLD).reference.pack.min.value, card(p, NEW).reference.pack.min.value);
});

test('a drug whose first negotiated year is the next one: Part D’s figure and its same-year check until 31 December, the negotiated price and no multiple from 1 January', (t) => {
  if (!starts) return t.skip('no drug starts its negotiated price at this turn of the year');
  const p = starts;
  const before = card(p, OLD);
  assert.equal(before.reference.kind, 'part_d');
  const upcoming = notes(before).find((n) => n.key === 'note.mfp.upcoming');
  assert.ok(upcoming, 'the price to come is named');
  assert.ok(upcoming.text.includes(`starts on ${YEAR + 1}-01-01: ${unitPrice(inForce(p, NEW))} per `), upcoming.text);
  const after = card(p, NEW);
  assert.equal(after.reference.kind, 'mfp');
  assert.equal(after.reference.label, say('label.mfp', { mfp_year: String(YEAR + 1) }));
  assert.equal(after.reference.range.min.value, inForce(p, NEW).unit_price.value);
  assert.ok(JSON.stringify(after.compare).includes(say('compare.mfp.none')));
  assert.equal(after.same_year, null, 'the same-year check is Part D’s, and never stands against a negotiated price');
  assert.ok(!keys(after).includes('note.mfp.upcoming'));
  assert.doesNotMatch(JSON.stringify(after.compare), /\d times/, 'no multiple');
  // The 2024 figure is not lost: it is said to be from before the price began.
  assert.ok(keys(after).includes('note.mfp.partd_moved'));
  for (const s of [before, after]) assert.equal(s.nadac.min.value, before.nadac.min.value, 'NADAC does not follow the calendar');
});

test('a drug that leaves the program: its price through 31 December with the leaving date, then Part D’s figure and the sentence that it left', (t) => {
  if (!leaves) return t.skip('no drug leaves the program at this turn of the year');
  const p = leaves;
  const before = card(p, OLD);
  assert.equal(before.reference.kind, 'mfp');
  assert.ok(notes(before).some((n) => n.text === say('note.mfp.ends', { mfp_leave: `${YEAR + 1}-01-01`, mfp_end: OLD })), JSON.stringify(notes(before)));
  const after = card(p, NEW);
  assert.notEqual(after.reference.kind, 'mfp');
  assert.ok(notes(after).some((n) => n.text === say('note.mfp.left', { mfp_leave: `${YEAR + 1}-01-01`, mfp_end: OLD })), JSON.stringify(notes(after)));
  assert.equal(after.reference.range && after.reference.range.min.source_name !== before.reference.range.min.source_name, true);
});

test('what follows the files does not move with the calendar: NADAC, the same-year check and the since-January line, whose heading names the file’s year', () => {
  const names = ['ARIPIPRAZOLE 10 MG TABLET', 'TRESIBA FLEXTOUCH 100 UNIT/ML', 'ELIQUIS 5 MG TABLET'];
  const moved = [];
  for (const p of REAL) if (moved.length < 40 && card(p, OLD).since_january) moved.push(p);
  let same = 0;
  for (const p of [...names.map((n) => byName.get(n)).filter(Boolean), ...moved]) {
    const [a, b] = [card(p, OLD), card(p, NEW)];
    assert.deepEqual(b.pack.min, a.pack.min, p.name);
    assert.deepEqual(b.since_january, a.since_january, p.name);
    if (a.reference.kind === 'part_d' && b.reference.kind === 'part_d') {
      assert.deepEqual(b.same_year, a.same_year, p.name);
      assert.deepEqual(b.compare, a.compare, p.name);
      if (a.same_year && !a.same_year.missing) same += 1;
    }
    const s = a.since_january;
    if (!s) continue;
    assert.equal(s.label, `Average invoice price, ${s.first_date.slice(0, 4)}`, p.name);
    assert.equal(s.first_date.slice(0, 4), String(YEAR), `${p.name}: the first weekly file of the NADAC file's own year`);
  }
  assert.ok(same > 0 || !names.some((n) => byName.has(n)), 'at least one card with a same-year figure was compared');
  // Nothing on any card says "this year": the page is read in any year.
  const some = REAL.filter((p, i) => i % 25 === 0 || p.rows.some((r) => r.mfp));
  for (const p of some) for (const day of [OLD, NEW]) assert.doesNotMatch(allText(card(p, day)), /\b(this|last|next) year\b/i, `${p.name} on ${day}`);
});

test('how old each file is on the two days: whole days, across the year’s end, and never a negative age', () => {
  const nadac = REAL[0].rows[0].nadac;
  const [a, b] = [freshness(nadac, SOURCE_INFO.nadac, OLD), freshness(nadac, SOURCE_INFO.nadac, NEW)];
  assert.equal(b.age_days - a.age_days, 2);
  assert.ok(a.age_days >= 0);
  const between = (day) => Math.round((Date.parse(day) - Date.parse(AS_OF)) / 86_400_000);
  assert.deepEqual([a.age_days, b.age_days], [between(OLD), between(NEW)]);
  assert.equal(b.stale, between(NEW) > SOURCE_INFO.nadac.stale_after_days);
  assert.ok(b.message.includes(`${between(NEW)} days old`), b.message);
  // A Part B quarter that has ended is still that quarter's limit, by name, until the new file is in.
  const partB = Object.values(doc.part_b_codes)[0].payment_limit;
  const end = partB.period.split('/')[1];
  const fresh = freshness(partB, SOURCE_INFO.asp_limits, NEW);
  assert.ok(fresh.date >= partB.period.split('/')[0] && fresh.date <= (end > NEW ? NEW : end), JSON.stringify(fresh));
});

test('a static page has no clock: it judges the negotiated price on its NADAC file’s day, and every sentence names its own dates', () => {
  const model = buildModel(doc);
  for (const p of [both, starts, leaves, byName.get('ARIPIPRAZOLE 10 MG TABLET'), byName.get('TRESIBA FLEXTOUCH 100 UNIT/ML')].filter(Boolean)) {
    const { html } = renderDrugPage(model, p);
    const text = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    // "over the year" is the Medicare Prescription Payment Plan's, whichever year it is read in.
    assert.doesNotMatch(text, /\b(this|last|next) year\b/i, p.name);
    assert.doesNotMatch(text, /\btoday\b/i, p.name);
    const now = inForce(p, AS_OF);
    if (now) {
      assert.ok(text.includes(`Medicare negotiated price, ${AS_OF.slice(0, 4)}`), `${p.name}: the label names its year`);
      assert.ok(text.includes(`${unitPrice(now)} per `), p.name);
    }
    for (const x of prices(p).filter((y) => y.effective_date > AS_OF)) {
      assert.ok(new RegExp(`(from|starts on) ${x.effective_date}: \\${unitPrice(x).replace('.', '\\.')} per `).test(text), `${p.name}: ${x.effective_date}`);
    }
    if (now || prices(p).length) assert.ok(text.includes(NOT_YOUR_PRICE.replace(/'/g, '&#39;')) || text.includes(NOT_YOUR_PRICE), p.name);
  }
});
