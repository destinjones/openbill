// N5 (decision 95): price over time. The same-year check (rule same-year: Part D's average per unit
// for its data year over NADAC in the mid-year weekly file of that year, an estimated multiple) and
// the since-January line (rule since-january: the product's NADAC in the year's first weekly file and
// today, both filed). On the real data: TRESIBA FLEXTOUCH about 0.99 times beside its time line, the
// showcase, every product's forms, reasons and words, and the page's blocks against the full data.
// On fixtures: the lower middle NDC, "We don't know yet" and why, the lead rule at its boundaries,
// and the year rollover.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readData } from '../tools/site.mjs';
import { pageDoc, pageTimes } from '../build.js';
import { buildModel, renderDrugPage } from '../src/build/drugpage.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { validateRecord } from '../src/core/provenance.js';
import {
  summarizeProduct,
  defaultQuantity,
  partDNameContext,
  multipleNumber,
  sameYearNadac,
  sameYearLeads,
  sinceJanuaryFirst,
  productWeeklyMove,
  SAME_YEAR_FORMS,
  SAME_YEAR_LEAD_FACTOR,
  SINCE_JANUARY_FACTOR,
  RULES,
} from '../src/core/rules.js';
import { say, SLOTS, NOT_YOUR_PRICE } from '../src/core/words.js';

const { doc } = readData();
const LINKED = linkRows(doc);
const REAL = groupProducts(LINKED);
const byName = new Map(REAL.map((p) => [p.name, p]));
const OPTS = { partDContext: partDNameContext(LINKED), fees: doc.medicaid_dispensing_fees, sources: doc.sources, date: doc.sources.nadac.retrieved_date };
const WEEKS = doc.sources.nadac.history.weeks;
const SY = doc.sources.nadac_same_year;
// NADAC's yearly file starts again in January with one week, so how many products have moved since
// January, or changed a lot in the year, depends on how much of the year the file holds: replaying
// 2026's weeks gives 0 since-January lines on 2026-01-07, 192 on 04-01, 595 on 07-29 and 1,005 on
// 12-02. The counts below hold from here on; the fixtures cover every week (decision 99).
const FULL_ENOUGH = WEEKS.length >= 30;

const card = (p, qty, more = {}) => summarizeProduct(p.rows, qty === undefined ? defaultQuantity(p).qty : qty, { ...OPTS, ...more });
const miss = (x) => !x || x.missing === true;
function stillHere(t, name) {
  if (byName.has(name)) return true;
  t.diagnostic(`${name} is no longer in the NADAC file of ${doc.sources.nadac.as_of_date}; its checks did not run`);
  return false;
}

// Words that would say why a price moved. The since-January line and the weekly table give timing
// only (since.note): never a cause.
const CAUSE_WORDS = /\b(because|due to|caused|owing|thanks to|result of|led to|after|shortage|competition|launch(ed)?|patent|discontinu\w*|drop(ped|s)?|fell|rose|cut|raised|hike)\b/i;
const MISSING_CODES = ['none', 'mixed_units', 'several', 'other_year', 'too_small'];

// ---------------------------------------------------------------- the two cards of the spec

test('TRESIBA FLEXTOUCH 100 UNIT/ML: Not compared for time, its same-year check about 0.99 times, a since-January line', (t) => {
  const NAME = 'TRESIBA FLEXTOUCH 100 UNIT/ML';
  if (!stillHere(t, NAME)) return;
  if (WEEKS[0].slice(0, 4) !== '2026' || !FULL_ENOUGH) {
    t.diagnostic(`${NAME}'s price moved during 2026; this data is NADAC's ${WEEKS[0].slice(0, 4)} file with ${WEEKS.length} weeks, so its checks did not run`);
    return;
  }
  const s = card(byName.get(NAME));
  assert.equal(s.compare.form, 'time_gap');
  assert.equal(s.compare.hero, 'Not compared');
  // The time line stays: the comparison's own headline and why it is not made.
  assert.match(s.compare.headline, /^This average invoice price changed a lot in 2026$/);
  assert.ok(s.compare.lines.some((l) => l.key === 'compare.time.body' || l.key === 'compare.time.body.one'), JSON.stringify(s.compare.lines.map((l) => l.key)));
  assert.equal(s.compare.lead, null, 'the time headline leads; the same-year lead is for a plain card');
  const y = s.same_year;
  assert.ok(!miss(y));
  assert.equal(multipleNumber(y.record.value), '0.99');
  assert.match(y.text, /^Same year: 2024 Part D \$\d+\.\d{5} per mL over NADAC \$\d+\.\d{5} per mL in the file of 2024-07-03 = 0\.99 times$/);
  assert.equal(y.record.state, 'estimated');
  assert.equal(y.record.kind, 'ratio');
  assert.equal(y.nadac.as_of_date, '2024-07-03');
  assert.equal(y.nadac.source_file, SY.source_file);
  assert.equal(y.partd.period, '2024-01-01/2024-12-31');
  assert.ok(Math.abs(y.record.value - y.partd.value / y.nadac.value) <= 1e-10);
  const n = s.since_january;
  assert.ok(n, 'a since-January line');
  assert.match(n.text, /^Since 2026-01-07: \$[\d,]+\.\d\d to \$[\d,]+\.\d\d for /);
  assert.equal(n.first.as_of_date, '2026-01-07');
  assert.equal(n.first.state, 'filed');
  assert.equal(n.now, s.nadac.min);
});

test('ARIPIPRAZOLE 10 MG TABLET × 30: plain, its same-year check under it with no lead, Medicare’s line in the quote', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 30);
  assert.equal(s.compare.form, 'plain');
  const y = s.same_year;
  assert.ok(!miss(y));
  assert.match(y.text, /^Same year: 2024 Part D \$\d+\.\d{5} per tablet over NADAC \$\d+\.\d{5} per tablet in the file of 2024-07-03 = \d+\.\d times$/);
  // Its card's multiple and the same-year one are about the same, so time is not most of the gap.
  const m = s.compare.multiple.min.value;
  assert.equal(sameYearLeads(m, m, y.record.value), false);
  assert.equal(s.compare.lead, null);
  assert.ok(y.ndcs > 1 && y.ndcs <= y.of, `${y.ndcs} of ${y.of}`);
});

// ---------------------------------------------------------------- every product

test('every product: the same-year check only on a Part D card in the plain, extreme or time forms, never beside a negotiated price; estimated, in words, or "We don\'t know yet" and why', () => {
  const tally = { shown: 0, lead: 0, extreme: 0, time_gap: 0 };
  const codes = {};
  for (const p of REAL) {
    const s = card(p);
    const y = s.same_year;
    const shows = s.compare.kind === 'part_d' && SAME_YEAR_FORMS.has(s.compare.form);
    if (!shows) {
      assert.equal(y, null, `${p.name} (${s.compare.form}, ${s.compare.kind}): no same-year check`);
      assert.equal(s.compare.lead, null, p.name);
      continue;
    }
    assert.notEqual(s.reference.kind, 'mfp', p.name);
    assert.ok(y, `${p.name}: a Part D card in ${s.compare.form} shows the check or why it has none`);
    if (y.missing) {
      assert.ok(MISSING_CODES.includes(y.code), `${p.name}: ${y.code}`);
      assert.ok(typeof y.reason === 'string' && y.reason.length > 20, p.name);
      codes[y.code] = (codes[y.code] || 0) + 1;
      assert.equal(s.compare.lead, null, p.name);
      continue;
    }
    tally.shown += 1;
    if (s.compare.form === 'extreme') tally.extreme += 1;
    if (s.compare.form === 'time_gap') tally.time_gap += 1;
    assert.deepEqual(validateRecord(y.record), [], p.name);
    assert.equal(y.record.state, 'estimated', p.name);
    assert.equal(y.record.kind, 'ratio', p.name);
    // divideMoney keeps ten decimals.
    assert.ok(Math.abs(y.record.value - y.partd.value / y.nadac.value) <= 1e-10, `${p.name}: Part D over NADAC`);
    assert.equal(y.nadac.as_of_date, SY.mid_year_week, p.name);
    assert.equal(y.nadac.state, 'filed', p.name);
    assert.equal(y.pd_year, String(SY.data_year), p.name);
    assert.ok(y.text.endsWith(` = ${multipleNumber(y.record.value)} times`), `${p.name}: ${y.text}`);
    assert.doesNotMatch(y.text, /×/, p.name);
    assert.ok(y.record.reason.includes(`the median difference is ${SY.stand_in.median_pct}% and the 90th percentile ${SY.stand_in.p90_pct}%`), `${p.name}: the stand-in measure`);
    // The lead: a plain card's one multiple, and a same-year one nearer 1 by most of the gap.
    const c = s.compare;
    const one = c.multiple.same || c.multiple.min.value === c.multiple.max.value;
    const leads = c.form === 'plain' && one && sameYearLeads(c.multiple.min.value, c.multiple.max.value, y.record.value);
    assert.equal(Boolean(c.lead), Boolean(leads), `${p.name}: the lead`);
    if (c.lead) {
      tally.lead += 1;
      assert.equal(c.lead.text, say('same.lead'));
    }
  }
  assert.ok(tally.shown > 1500 && tally.lead > 50 && tally.extreme > 0, JSON.stringify(tally));
  if (FULL_ENOUGH) assert.ok(tally.time_gap > 0, JSON.stringify(tally));
  assert.ok(codes.none > 0, JSON.stringify(codes));
});

test('every since-January line: two NADAC figures as filed with their dates, different, and no cause words', (t) => {
  let n = 0;
  for (const p of REAL) {
    const s = card(p);
    const x = s.since_january;
    const moved = productWeeklyMove(p.rows, WEEKS.length);
    if (!(moved >= SINCE_JANUARY_FACTOR)) {
      assert.equal(x, null, `${p.name}: moved ${moved}`);
      continue;
    }
    if (!x) continue;
    n += 1;
    assert.equal(x.first.as_of_date, WEEKS[0], p.name);
    assert.equal(x.first.state, 'filed', p.name);
    assert.equal(x.now, s.nadac.min, p.name);
    assert.ok(s.nadac.same && s.nadac.units.length === 1, `${p.name}: one price today`);
    assert.notEqual(x.first.value, x.now.value, p.name);
    assert.ok(x.text.startsWith(`Since ${WEEKS[0]}: `), x.text);
    // Decision 99 (review F4): never "$0.12 to $0.12", and never a total under a cent.
    const [, a, b] = /: (\S+) to (\S+) /.exec(x.text) || [];
    assert.ok(a && b && a !== b, `${p.name}: ${x.text}`);
    assert.doesNotMatch(x.text, /<\$0\.01/, p.name);
    assert.equal(x.note, say('since.note', { first_date: WEEKS[0], now_date: x.now_date }));
    assert.doesNotMatch([x.text, x.note, x.ndcs_line || ''].join(' '), CAUSE_WORDS, p.name);
  }
  if (FULL_ENOUGH) assert.ok(n > 500, `${n} since-January lines`);
  else t.diagnostic(`${n} since-January lines from ${WEEKS.length} weekly files`);
});

test('at 1 unit too, a since-January line never reads the same price twice (decision 99, the static pages’ smallest amount)', () => {
  let perUnit = 0;
  for (const p of REAL) {
    const x = card(p, 1, { set: true }).since_january;
    if (!x) continue;
    const [, a, b] = /: (\S+) to (\S+) /.exec(x.text) || [];
    assert.ok(a && b && a !== b, `${p.name}: ${x.text}`);
    if (/\.\d{5}/.test(x.text)) perUnit += 1;
  }
  if (FULL_ENOUGH) assert.ok(perUnit > 0, `${perUnit} lines per unit at 1`);
});

test('the words of price over time carry no cause; the same-year quote carries Medicare’s line', () => {
  const keys = Object.keys(SLOTS).filter((k) => /^(same|since)\.|^static\.weekly\.|^cite\.quote\.same_year/.test(k));
  assert.ok(keys.length >= 15, keys.join(', '));
  for (const k of keys) assert.doesNotMatch(SLOTS[k].text, CAUSE_WORDS, k);
  assert.ok(SLOTS['cite.quote.same_year'].text.endsWith(NOT_YOUR_PRICE));
  assert.equal(SLOTS['cite.quote.same_year'].medicare, true);
  assert.equal(say('same.lead'), 'Most of this gap is time.');
  for (const id of ['same-year', 'since-january']) assert.ok(RULES.some((r) => r.id === id), id);
});

// ---------------------------------------------------------------- the page's data

test('the page’s blocks give every card the same same-year check and since-January line as the full data, at its start and at a quantity the reader sets', () => {
  const page = pageDoc(doc);
  const pageLinked = linkRows(page);
  const pageOpts = { ...OPTS, partDContext: partDNameContext(pageLinked), sources: page.sources };
  const onPage = new Map(groupProducts(pageLinked).map((p) => [p.name, p]));
  const view = (x) => (x === null ? null : x.missing ? { missing: x.code, reason: x.reason } : { text: x.text, record: x.record, nadac: x.nadac, ndcs: x.ndcs });
  const sinceView = (x) => (x === null ? null : { text: x.text, first: x.first, note: x.note, ndcs_line: x.ndcs_line });
  let compared = 0;
  for (const p of REAL) {
    const q = onPage.get(p.name);
    for (const [qty, more] of [[defaultQuantity(p).qty, {}], [90, { set: true }]]) {
      const a = summarizeProduct(p.rows, qty, { ...OPTS, ...more });
      const b = summarizeProduct(q.rows, qty, { ...pageOpts, ...more });
      assert.deepEqual(view(b.same_year), view(a.same_year), `${p.name} × ${qty}: same year`);
      assert.deepEqual(sinceView(b.since_january), sinceView(a.since_january), `${p.name} × ${qty}: since January`);
      assert.equal(b.compare.lead && b.compare.lead.text, a.compare.lead && a.compare.lead.text, `${p.name} × ${qty}: the lead`);
      if (a.same_year || a.since_january) compared += 1;
    }
  }
  assert.ok(compared > 3000, `${compared} cards compared`);
});

// ---------------------------------------------------------------- fixtures

const REC = { kind: 'usd', state: 'filed', reason: 'fixture', source_name: 'CMS NADAC', source_url: 'https://data.medicaid.gov/dataset/x', retrieved_date: '2026-12-09' };
const FIX_SOURCES = {
  nadac: { history: { weeks: ['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28'] } },
  nadac_same_year: {
    name: 'CMS NADAC',
    source_url: 'https://data.medicaid.gov/dataset/y',
    source_file: 'nadac-2024.csv',
    retrieved_date: '2026-12-09',
    data_year: 2024,
    weeks_in_file: 52,
    mid_year_week: '2024-07-03',
    stand_in: { ndcs: 10, median_pct: 5.3, p90_pct: 14.3 },
  },
};
function fixRow(ndc, today, sameYear, weekly, unit = 'EA') {
  const r = {
    ndc,
    unit,
    nadac: { ...REC, value: today, source_file: 'nadac-now.csv', effective_date: '2026-01-21', as_of_date: '2026-01-28', per: unit },
    nadac_history: { weekly },
  };
  if (sameYear !== null) r.nadac_same_year = { ...REC, value: sameYear, source_file: 'nadac-2024.csv', effective_date: '2024-06-19', as_of_date: '2024-07-03', per: unit };
  return r;
}

// A card made from the sample fixture's METFORMIN (per tablet, joined to a Part D figure), with weekly
// NADAC values of its own, so the since-January line and the same-year check stay tested in January.
const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const METFORMIN = linkRows(SAMPLE).find((r) => r.name === 'METFORMIN HCL 500 MG TABLET' && r.part_d);
function metRow(ndc, today, weekly, { sameYear = null, partd = null } = {}) {
  const r = JSON.parse(JSON.stringify(METFORMIN));
  r.ndc = ndc;
  r.nadac.value = today;
  r.nadac_history = { weekly };
  if (sameYear !== null) r.nadac_same_year = { ...REC, value: sameYear, source_file: 'nadac-2024.csv', effective_date: '2024-06-19', as_of_date: '2024-07-03', per: 'EA' };
  if (partd) r.part_d.avg_per_unit = { ...r.part_d.avg_per_unit, ...partd };
  return r;
}
const metCard = (rows, qty) => summarizeProduct(rows, qty, { sources: { ...SAMPLE.sources, ...FIX_SOURCES, nadac: { ...SAMPLE.sources.nadac, ...FIX_SOURCES.nadac } }, set: true });

test('the since-January line on a card: totals for the amount, or per unit when the totals read the same or one is under a cent (decision 99)', () => {
  const rows = (first, today) => [metRow('90001000101', today, [[0, 1, first, '2025-12-17'], [2, 3, today, '2026-01-21']])];
  const line = (first, today, qty) => metCard(rows(first, today), qty).since_january.text;
  assert.equal(line(0.02, 0.03, 30), 'Since 2026-01-07: $0.60 to $0.90 for the 30 tablets you set');
  // $0.0021 to $0.003 a tablet for 2: both read $0.01 or less, and one is under a cent.
  assert.equal(line(0.0021, 0.003, 2), 'Since 2026-01-07: $0.0021 to $0.003 per tablet');
  assert.equal(line(0.004, 0.0144, 1), 'Since 2026-01-07: $0.004 to $0.0144 per tablet', 'the first total is under a cent');
  assert.equal(line(0.011, 0.014, 1), 'Since 2026-01-07: $0.011 to $0.014 per tablet', 'both read $0.01');
  assert.equal(line(0.011, 0.016, 1), 'Since 2026-01-07: $0.01 to $0.02 for the 1 tablet you set', 'two different cents');
  // Moved four times and back to January's value: nothing to say, on the card or in the page's data.
  const back = [metRow('90001000101', 0.02, [[0, 0, 0.02, '2025-12-17'], [1, 2, 0.08, '2026-01-07'], [3, 3, 0.02, '2026-01-21']])];
  assert.equal(productWeeklyMove(back, 4), 4);
  assert.equal(metCard(back, 30).since_january, null);
  // (Without part_d, so pageTimes() needs no Part D names: the same-year block is not at issue.)
  const blocks = (rs) => pageTimes([{ name: rs[0].name, rows: rs.map(({ part_d: _d, ...r }) => r) }], { sources: FIX_SOURCES }).get(rs[0].ndc) || {};
  assert.equal(blocks(back).since_january, undefined, 'no block for a line the card does not show');
  assert.deepEqual(blocks(rows(0.02, 0.03)).since_january, { value: 0.02, effective_date: '2025-12-17', ndcs: 1 });
  // Two prices today: no line and no block either.
  const two = [...rows(0.02, 0.03), metRow('90001000102', 0.031, [[0, 1, 0.02, '2025-12-17'], [2, 3, 0.031, '2026-01-21']])];
  assert.equal(metCard(two, 30).since_january, null);
  assert.equal(blocks(two).since_january, undefined);
});

test('a drug page made from a file of four weeks: the since-January line, the chart with its edges as page text, and one table row a week', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  // The real rows with made-up prices: $0.02 in the first two weeks, not listed in the third, $0.03 in the last.
  const weekly = [[0, 1, 0.02, '2025-12-17'], [3, 3, 0.03, '2026-01-21']];
  const rows = doc.rows.filter((r) => r.name === NAME).map((r) => {
    const nadac = { ...r.nadac, value: 0.03 };
    return { ...r, nadac, nadac_history: { from: '2026-01-07', low: { ...nadac, value: 0.02 }, high: nadac, weekly } };
  });
  const model = buildModel({ ...doc, rows, sources: { ...doc.sources, nadac: { ...doc.sources.nadac, history: { ...doc.sources.nadac.history, weeks: [...FIX_SOURCES.nadac.history.weeks] } } } });
  const { html } = renderDrugPage(model, model.products.find((p) => p.name === NAME));
  assert.ok(html.includes('data-figure="since-january">Since 2026-01-07: $0.60 to $0.90 for 30 tablets '), 'the line');
  const fig = /<figure class="weekly">\n([\s\S]*?)<\/figure>/.exec(html)[1];
  assert.match(fig, /^<p class="weekly-edge" aria-hidden="true">Highest: \$0\.03<\/p>\n<svg class="weekly-chart" viewBox="0 0 600 160" role="img" aria-label="[^"]+from \$0\.02 to \$0\.03; every value is in the table below\."/);
  assert.match(fig, /<\/svg>\n<p class="weekly-edge" aria-hidden="true">Lowest: \$0\.02<\/p>\n$/);
  assert.doesNotMatch(fig, /<text/, 'text in the drawing shrinks with it');
  // The line breaks at the week the NDC is not in: two moves, the low run then the high one.
  assert.match(fig, /<path d="M2 152H300M449 8H598" /);
  assert.deepEqual([...html.matchAll(/<tr><th scope="row">(2026-01-\d\d)<\/th><td([^>]*)>([^<]+)/g)].map((m) => [m[1], m[3].trim()]), [
    ['2026-01-07', '$0.02'],
    ['2026-01-14', '$0.02'],
    ['2026-01-21', say('static.td.not_listed')],
    ['2026-01-28', '$0.03'],
  ]);
});

test('the same-year check on a card: NDCs joined to two Part D figures, or a figure in another unit, have none, and say why', () => {
  const weekly = [[0, 3, 0.02, '2025-12-17']];
  const one = metCard([metRow('90001000101', 0.02, weekly, { sameYear: 0.03 })], 30).same_year;
  assert.ok(!miss(one));
  assert.ok(Math.abs(one.record.value - METFORMIN.part_d.avg_per_unit.value / 0.03) < 1e-9);
  // Two NDCs whose Part D averages differ: no one figure to set against 2024's NADAC.
  const several = metCard([metRow('90001000101', 0.02, weekly, { sameYear: 0.03 }), metRow('90001000102', 0.02, weekly, { sameYear: 0.03, partd: { value: 0.09 } })], 30);
  assert.equal(several.reference.kind, 'part_d');
  assert.deepEqual([several.same_year.code, several.same_year.reason], ['several', say('same.missing.several')]);
  assert.equal(several.compare.lead, null);
  // NADAC's 2024 price is per another unit: not set against the figure per tablet.
  const other = metRow('90001000101', 0.02, weekly, { sameYear: 0.03 });
  other.nadac_same_year.per = 'ML';
  assert.equal(metCard([other], 30).same_year.code, 'none');
});

test('sameYearNadac: the lower middle NDC priced in the mid-year file, ties by NDC; "We don\'t know yet" and why; the page’s block', () => {
  const rows = [
    fixRow('00000000003', 1, 3, [[0, 3, 1, '2026-01-01']]),
    fixRow('00000000001', 1, 2, [[0, 3, 1, '2026-01-01']]),
    fixRow('00000000002', 1, 2, [[0, 3, 1, '2026-01-01']]),
    fixRow('00000000004', 1, 5, [[0, 3, 1, '2026-01-01']]),
    fixRow('00000000005', 1, null, [[0, 3, 1, '2026-01-01']]),
  ];
  const n = sameYearNadac(rows, FIX_SOURCES);
  // Four priced, sorted 2 (…01), 2 (…02), 3, 5: the lower middle is the second.
  assert.equal(n.record.value, 2);
  assert.equal(n.ndcs, 4);
  assert.equal(n.of, 5);
  assert.equal(n.record.as_of_date, '2024-07-03');
  assert.equal(n.record.effective_date, '2024-06-19');
  assert.equal(n.record.state, 'filed');
  assert.match(n.record.reason, /the lower middle of the 4 of this product’s 5 NDCs priced in it, dollars per EA, as filed\.$/);
  // None priced in that week.
  const none = sameYearNadac([fixRow('00000000005', 1, null, [])], FIX_SOURCES, 'tablet');
  assert.equal(none.code, 'none');
  assert.equal(none.reason, say('same.missing.none', { pd_year: '2024', mid_week: '2024-07-03', unit_word: 'tablet' }));
  // A value of another week, or in another unit, is not the mid-year one.
  const other = fixRow('00000000006', 1, 2, []);
  other.nadac_same_year.as_of_date = '2024-07-10';
  assert.equal(sameYearNadac([other], FIX_SOURCES).code, 'none');
  const ml = fixRow('00000000007', 1, 2, []);
  ml.nadac_same_year.per = 'ML';
  assert.equal(sameYearNadac([ml], FIX_SOURCES).code, 'none');
  assert.equal(sameYearNadac([fixRow('00000000008', 1, 2, []), fixRow('00000000009', 1, 2, [], 'ML')], FIX_SOURCES).code, 'mixed_units');
  // No same-year file in the data: no check at all.
  assert.equal(sameYearNadac(rows, { nadac: FIX_SOURCES.nadac }), null);
  // The page's block: the same record from the value, its date and its count; { ndcs: 0 } is 'none';
  // no block on the page's data is no check.
  const pageSources = { ...FIX_SOURCES, nadac_same_year: { ...FIX_SOURCES.nadac_same_year, page_blocks: true } };
  const strip = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'nadac_same_year'));
  const paged = rows.map(strip);
  paged[0] = { ...paged[0], same_year: { value: 2, effective_date: '2024-06-19', ndcs: 4 } };
  assert.deepEqual(sameYearNadac(paged, pageSources).record, n.record);
  assert.equal(sameYearNadac([{ ...strip(rows[4]), same_year: { ndcs: 0 } }], pageSources).code, 'none');
  assert.equal(sameYearNadac(rows.map(strip), pageSources), null);
  assert.throws(() => sameYearNadac([{ ...paged[0] }, { ...paged[1], same_year: { ndcs: 0 } }], pageSources), /more than one row/);
});

test('sinceJanuaryFirst and productWeeklyMove: only when the product’s weekly NADAC moved 1.25 times, all its NDCs alike in the first weekly file', () => {
  // Two NDCs from 4.00 in the first week to 1.00 in the last: the lower middle moved 4 times.
  const moved = [fixRow('00000000001', 1, null, [[0, 1, 4, '2025-12-17'], [2, 3, 1, '2026-01-21']]), fixRow('00000000002', 1, null, [[0, 2, 4, '2025-12-17'], [3, 3, 1, '2026-01-21']])];
  assert.equal(productWeeklyMove(moved, 4), 4);
  const f = sinceJanuaryFirst(moved, FIX_SOURCES);
  assert.equal(f.record.value, 4);
  assert.equal(f.record.as_of_date, '2026-01-07');
  assert.equal(f.record.effective_date, '2025-12-17');
  assert.equal(f.record.source_file, 'nadac-now.csv');
  assert.equal(f.ndcs, 2);
  assert.equal(f.first_date, '2026-01-07');
  // An NDC that joined later is not in the first file: the line counts the ones that were.
  const later = [...moved, fixRow('00000000003', 1, null, [[2, 3, 1, '2026-01-21']])];
  assert.equal(sinceJanuaryFirst(later, FIX_SOURCES).ndcs, 2);
  // NDCs at different prices in the first file: no one first figure.
  const split = [moved[0], fixRow('00000000002', 1, null, [[0, 2, 3.9, '2025-12-17'], [3, 3, 1, '2026-01-21']])];
  assert.equal(sinceJanuaryFirst(split, FIX_SOURCES), null);
  // One NDC of three moving alone does not move the product.
  const alone = [fixRow('00000000001', 1, null, [[0, 3, 1, '2026-01-01']]), fixRow('00000000002', 1, null, [[0, 3, 1, '2026-01-01']]), fixRow('00000000003', 1, null, [[0, 1, 9, '2025-12-17'], [2, 3, 1, '2026-01-21']])];
  assert.equal(productWeeklyMove(alone, 4), 1);
  assert.equal(sinceJanuaryFirst(alone, FIX_SOURCES), null);
  // Just under the factor: no line.
  const small = [fixRow('00000000001', 1, null, [[0, 1, 1.24, '2025-12-17'], [2, 3, 1, '2026-01-21']])];
  assert.ok(productWeeklyMove(small, 4) < SINCE_JANUARY_FACTOR);
  assert.equal(sinceJanuaryFirst(small, FIX_SOURCES), null);
  assert.equal(productWeeklyMove([{ ndc: '1', unit: 'EA' }], 4), null);
});

test('sameYearLeads: more than 1.25 times apart, and the same-year multiple nearer 1 than the square root of the card’s', () => {
  assert.equal(SAME_YEAR_LEAD_FACTOR, 1.25);
  assert.equal(sameYearLeads(12.5, 12.5, 13.0), false, 'about the same');
  assert.equal(sameYearLeads(8, 8, 1), true, 'all of it');
  assert.equal(sameYearLeads(4, 4, 2), true, 'half the gap, measured as a ratio');
  assert.equal(sameYearLeads(4, 4, 2.1), false, 'less than half');
  assert.equal(sameYearLeads(0.3, 0.3, 0.9), true, 'below 1 too');
  assert.equal(sameYearLeads(1.2, 1.2, 1), false, 'within 1.25 times');
  assert.equal(sameYearLeads(3, 3, 1 / 3), false, 'as far from 1 the other way');
  assert.equal(sameYearLeads(0, 4, 1), false);
  // A card with a range of multiples: both ends must be mostly time, not one of them.
  assert.equal(sameYearLeads(1.2, 8, 1), false, 'the low end is within 1.25 times');
  assert.equal(sameYearLeads(4, 8, 1.5), true);
});

test('the year rollover: a same-year file of another year than Part D’s is "We don\'t know yet", and a year of one weekly file has no since-January line', (t) => {
  const NAME = 'TRESIBA FLEXTOUCH 100 UNIT/ML';
  if (!stillHere(t, NAME)) return;
  // NADAC's 2025 file held for the check while Part D's figure is still 2024's.
  const rows = byName.get(NAME).rows.map((r) => ({
    ...r,
    ...(r.nadac_same_year ? { nadac_same_year: { ...r.nadac_same_year, as_of_date: '2025-07-02', effective_date: '2025-06-18' } } : {}),
  }));
  const sources = { ...doc.sources, nadac_same_year: { ...SY, mid_year_week: '2025-07-02', data_year: 2025, first_week: '2025-01-01', last_week: '2025-12-31' } };
  const s = summarizeProduct(rows, defaultQuantity(byName.get(NAME)).qty, { ...OPTS, sources });
  assert.equal(s.same_year.code, 'other_year');
  assert.equal(s.same_year.reason, say('same.missing.other_year', { pd_year: 2024, nadac_year: '2025' }));
  // The first weekly file of a new year: one week, nothing to set against today.
  const january = { ...doc.sources, nadac: { ...doc.sources.nadac, history: { ...doc.sources.nadac.history, weeks: ['2027-01-06'] } } };
  assert.equal(sinceJanuaryFirst(byName.get(NAME).rows, january), null);
});
