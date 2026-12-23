// N2 (decision 85): told a price. paidLadder() in src/core/rules.js and askAtCounter() in
// src/core/counter.js, on the fixture (made-up siblings, as tests/related.test.js makes them) and
// on the real data (data/drugs.json): the rows and their order, the one sentence, the hold-back on
// a placeholder quantity, the questions, and the words neither may use. The card's rendering is in
// tests/browser/openbill.spec.js; the drug pages' in tests/site.test.js.
//
// A named product can leave NADAC in any week: its checks are then noted and skipped (decision 55).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readData } from '../tools/site.mjs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, defaultQuantity, partDNameContext, paidLadder, paidComparison, LADDER_ORDER } from '../src/core/rules.js';
import { siblings, genericOption } from '../src/core/related.js';
import { askAtCounter, counterQuestions, nadacFileDate } from '../src/core/counter.js';
import { say, NOT_YOUR_PRICE, PAID_PRIVACY, SLOTS } from '../src/core/words.js';
import { formatMoney, multiplyDecimal, subtractDecimal } from '../src/core/money.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const FEES = FIXTURE.medicaid_dispensing_fees;
const PRODUCTS = groupProducts(linkRows(FIXTURE));
const product = (name) => PRODUCTS.find((p) => p.name.startsWith(name));
const ELIQUIS = product('ELIQUIS');

/** A made-up generic sibling of the fixture's ELIQUIS (fixture data, not a real drug or price). */
function apixaban(name, values) {
  const rows = values.map((v, i) => {
    const r = JSON.parse(JSON.stringify(ELIQUIS.rows[0]));
    r.ndc = `9000300${String(40 + i).padStart(2, '0')}01`;
    r.name = name;
    r.rate_class = 'G';
    r.nadac = { ...r.nadac, value: v };
    delete r.generic_nadac;
    r.mfp = null;
    r.part_d = null;
    r.identity = { ...r.identity, package_ndc: r.ndc, proprietary_name: 'apixaban' };
    return r;
  });
  return { name, rows };
}

function card(p, qty, sibs = [], opts = {}) {
  const s = summarizeProduct(p.rows, qty, { fees: FEES, ...opts });
  const g = genericOption(p, sibs, qty, { vars: s.quantity.vars, words: s.unit_words, placeholder: s.quantity.placeholder });
  return { s, g };
}

// The words the ladder and the questions may never use (the feature's spec), and the house's.
const LADDER_BANNED = Object.freeze(['fair', 'overcharged', 'ripoff', 'rip-off', 'too much', 'good price', 'bad price', 'deal', 'savings']);
const HOUSE_BANNED = Object.freeze(['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx']);
const norm = (t) => String(t).toLowerCase().replace(/[‘’]/g, "'");
const bannedIn = (t) => [...LADDER_BANNED.filter((w) => new RegExp(`(^|[^a-z])${w.replace(/[-$.]/g, '\\$&')}([^a-z]|$)`).test(norm(t))), ...HOUSE_BANNED.filter((w) => norm(t).includes(w))];

/** Every word the ladder puts on a card or a page. */
function ladderText(L) {
  const parts = [];
  if (L.title) parts.push(L.title.text);
  for (const r of L.rows) parts.push(r.label, r.text, r.note ? r.note.text : '');
  for (const m of L.missing) parts.push(m.label, m.text);
  for (const l of L.lines) parts.push(l.text);
  if (L.held_line) parts.push(L.held_line.text);
  parts.push(L.context.text);
  return parts.join('\n');
}

// ---------------------------------------------------------------- the fixture

test('paidLadder: lowest first, a tie kept in the fixed order, the reader’s row tagged and given no state', () => {
  const { s, g } = card(ELIQUIS, 30, [], { set: true });
  assert.equal(g.kind, 'filed', 'CMS files a generic figure on the row (class B)');
  const L = paidLadder('296.30', s, g);
  assert.ok(Object.isFrozen(L) && Object.isFrozen(L.rows));
  assert.deepEqual(LADDER_ORDER, ['generic', 'nadac', 'f4', 'medicare', 'yours']);
  // The fixture: generic 30 × 0.81234 = 24.3702; negotiated price $124.35; NADAC 30 × 9.87654 =
  // 296.2962; F4 $296.30 + $10.50. $296.30 ties NADAC's total to the cent and comes after it.
  assert.deepEqual(L.rows.map((r) => [r.id, r.text]), [
    ['generic', '$24.37'],
    ['medicare', '$124.35'],
    ['nadac', '$296.30'],
    ['yours', '$296.30'],
    ['f4', '$306.80'],
  ]);
  const yours = L.rows.find((r) => r.id === 'yours');
  assert.deepEqual([yours.label, yours.state, yours.chip, yours.note, yours.records.length], [say('n2.row.yours'), null, 'yours', null, 0]);
  const byId = Object.fromEntries(L.rows.map((r) => [r.id, r]));
  assert.equal(byId.generic.state, 'filed');
  assert.equal(byId.generic.label, say('n2.row.generic'));
  assert.equal(byId.nadac.label, say('n2.row.nadac'));
  assert.equal(byId.f4.state, 'estimated');
  assert.equal(byId.f4.note.text, say('note.f4.hero'), 'never a cash price');
  assert.ok(byId.f4.inputs.length >= 2, 'the estimate keys its inputs’ dates');
  assert.equal(byId.medicare.label, 'Medicare negotiated price, 2026', 'the Medicare figure with its year');
  assert.equal(byId.medicare.note.text, say('n2.medicare_note.mfp'));
  assert.match(byId.medicare.note.text, /^The most a Part D plan's price can be, plus any dispensing fee\./);
  assert.ok(byId.medicare.note.text.endsWith(NOT_YOUR_PRICE));
  for (const r of L.rows) if (r.id !== 'yours') assert.ok(r.records.length > 0, `${r.id} keys its source`);
  assert.equal(L.title.text, 'For the 30 tablets you set, lowest first');
  assert.deepEqual(L.missing, [], 'nothing is missing on this card');
  // Below everything, the reader's row comes first; at the generic's total it follows the generic.
  assert.equal(paidLadder('20', s, g).rows[0].id, 'yours');
  assert.deepEqual(paidLadder('24.37', s, g).rows.slice(0, 2).map((r) => r.id), ['generic', 'yours']);
});

test('paidLadder: one sentence, differences on unrounded totals, never a multiple (decision 17)', () => {
  const { s, g } = card(ELIQUIS, 30, [], { set: true });
  const at = (paid) => paidLadder(paid, s, g);
  // 300 − 24.3702 = 275.6298; 300 − 296.2962 = 3.7038.
  assert.equal(at('300').sentence.text, "For the 30 tablets you set, $300.00 is $275.63 more than the generic's average invoice price and $3.70 more than this product's.");
  assert.equal(at('300').sentence.key, 'n2.ladder');
  assert.equal(at('296.30').sentence.text, "For the 30 tablets you set, $296.30 is $271.93 more than the generic's average invoice price and the same, to the cent, as this product's.");
  assert.equal(at('20').sentence.text, "For the 30 tablets you set, $20.00 is $4.37 less than the generic's average invoice price and $276.30 less than this product's.");
  assert.equal(at('24.37').sentence.text, "For the 30 tablets you set, $24.37 is the same, to the cent, as the generic's average invoice price and $271.93 less than this product's.");
  for (const p of ['300', '296.30', '20', '24.37', '12345.67']) {
    const L = at(p);
    assert.equal(L.valid, true);
    assert.equal(L.check_rule, null, 'the reader set the quantity');
    assert.doesNotMatch(L.sentence.text, /×| times|percent|%/, 'never a multiple or a share');
    assert.deepEqual(L.lines, [L.sentence]);
    assert.equal(L.paid, Number(p));
  }
  // With no generic row, the sentence names this product's figure alone.
  const own = paidLadder('300', s, null);
  assert.equal(own.sentence.key, 'n2.ladder.own');
  assert.equal(own.sentence.text, "For the 30 tablets you set, $300.00 is $3.70 more than this product's average invoice price.");
  assert.equal(own.rows.some((r) => r.id === 'generic'), false);
  // The rule-30 start asks the reader to check the count, as paidComparison() does.
  const start = card(ELIQUIS, 30).s;
  assert.equal(start.quantity.start, 'rule30');
  assert.equal(paidLadder('300', start, null).check_rule.text, paidComparison('300', start).check_rule);
});

test('paidLadder: a range across NDCs reads "$x to $y more", below it "less", inside it "between"', () => {
  // METFORMIN: NADAC 0.01451 and 0.016 per tablet; 30 tablets = 0.4353 and 0.48.
  const { s } = card(product('METFORMIN'), 30);
  const at = (p) => paidLadder(p, s, null).sentence.text;
  assert.equal(at('0.50'), "For 30 tablets, $0.50 is $0.02 to $0.06 more than this product's average invoice price.");
  assert.equal(at('0.40'), "For 30 tablets, $0.40 is $0.04 to $0.08 less than this product's average invoice price.");
  assert.equal(at('0.46'), "For 30 tablets, $0.46 is between $0.02 less and $0.02 more than this product's average invoice price.");
  // The range row itself reads as the card writes a range.
  assert.equal(paidLadder('0.50', s, null).rows.find((r) => r.id === 'nadac').text, '$0.44 – $0.48');
  // 0.50 − 0.4353 = 0.0647 → $0.06, not 0.50 − 0.44 = $0.06 by luck: 0.60 − 0.4353 = 0.1647 → $0.16.
  assert.equal(at('0.60'), "For 30 tablets, $0.60 is $0.12 to $0.16 more than this product's average invoice price.");
});

test('paidLadder: a sub-cent product works from the unrounded total', () => {
  // ACETAMINOPHEN 0.0221 per tablet: 1 tablet is $0.0221, shown $0.02.
  const { s } = card(product('ACETAMINOPHEN'), 1, [], { set: true });
  const at = (p) => paidLadder(p, s, null).sentence.text;
  assert.equal(at('0.02'), "For the 1 tablet you set, $0.02 is the same, to the cent, as this product's average invoice price.");
  assert.equal(at('0.03'), "For the 1 tablet you set, $0.03 is $0.01 more than this product's average invoice price.");
  assert.equal(at('0.01'), "For the 1 tablet you set, $0.01 is $0.01 less than this product's average invoice price.");
  assert.equal(formatMoney(Number(subtractDecimal(1, multiplyDecimal(0.0221, 1)))), '$0.98');
  assert.equal(at('1'), "For the 1 tablet you set, $1.00 is $0.98 more than this product's average invoice price.");
});

test('paidLadder: what the card does not have is listed last, as "We don’t know yet", with its reason', () => {
  // LEVOTHYROXINE: no Medicare figure; no fee table given here, so no F4 either.
  const s = summarizeProduct(product('LEVOTHYROXINE').rows, 30);
  const L = paidLadder('5', s, null);
  assert.deepEqual(L.rows.map((r) => r.id), ['nadac', 'yours']);
  assert.deepEqual(L.missing.map((m) => m.id), ['f4', 'medicare'], 'in the fixed order');
  for (const m of L.missing) assert.ok(m.text.startsWith("We don't know yet: "), m.text);
  assert.equal(L.missing[0].text, say('n2.missing_row', { reason: 'No state fee table was given.' }));
  assert.equal(L.missing[1].label, say('label.medicare_missing'));
  assert.equal(L.missing[1].text, say('n2.missing_row', { reason: s.medicare_reason.text }));
  // A brand whose rows carry no generic figure (class C): the generic row is a gap, with N1's line.
  const bare = { name: ELIQUIS.name, rows: ELIQUIS.rows.map((r) => ({ ...r, generic_nadac: null })) };
  const c = card(bare, 30);
  assert.equal(c.g.kind, 'none');
  const Lc = paidLadder('5', c.s, c.g);
  assert.equal(Lc.missing[0].id, 'generic');
  assert.equal(Lc.missing[0].text, say('n2.missing_row', { reason: c.g.text }));
  // A generic (G) or a biologic has no generic row at all, and no gap for one.
  const sert = card(product('SERTRALINE'), 30);
  assert.equal(sert.g, null);
  assert.equal(paidLadder('5', sert.s, sert.g).missing.some((m) => m.id === 'generic'), false);
});

test('paidLadder: on a placeholder quantity it holds back, with FX-01’s sentence only', () => {
  for (const name of ['HEPARIN', 'TESTOSTERONE']) {
    const p = product(name);
    const s = summarizeProduct(p.rows, defaultQuantity(p).qty, { fees: FEES });
    assert.equal(s.quantity.placeholder, true, name);
    const L = paidLadder('400', s, null);
    assert.equal(L.held, true);
    assert.deepEqual([L.rows.length, L.missing.length, L.sentence, L.title], [0, 0, null, null]);
    assert.equal(L.held_line.text, s.quantity.placeholder_line);
    assert.deepEqual(L.lines, [L.held_line]);
    // The page's ladder (no amount) holds back the same way.
    assert.equal(paidLadder(null, s, null).held, true);
    // The compare section carries the same line where the amount would let the card compare, on a
    // Part D or Part B figure; with no Medicare figure it keeps only its own line (decision 86).
    const compares = ['part_d', 'part_b'].includes(s.compare.kind);
    assert.equal(s.compare.lines.some((l) => l.text === s.quantity.placeholder_line), compares, `${name}: ${s.compare.kind}`);
    if (!compares) assert.deepEqual(s.compare.lines.map((l) => l.key), ['compare.none'], name);
  }
});

test('paidLadder: no amount gives the rows without the reader’s; an unreadable one gives the problem; bad calls throw', () => {
  const { s, g } = card(ELIQUIS, 30);
  for (const none of [null, undefined, '', '   ']) {
    const L = paidLadder(none, s, g);
    assert.equal(L.valid, true);
    assert.equal(L.rows.some((r) => r.id === 'yours'), false);
    assert.deepEqual([L.sentence, L.check_rule, L.paid], [null, null, null]);
    assert.equal(L.rows.length, 4);
  }
  for (const bad of ['abc', '-5', '0', '100001']) {
    const L = paidLadder(bad, s, g);
    assert.equal(L.valid, false, bad);
    assert.ok(L.problem && L.code, bad);
    assert.deepEqual(L.rows, []);
  }
  assert.throws(() => paidLadder('5', null, null), TypeError);
  assert.throws(() => paidLadder('5', {}, null), TypeError);
});

test('askAtCounter: the questions in order, the copied text without the reader’s amount', () => {
  const sib = apixaban('APIXABAN 5 MG TABLET', [0.8, 0.85]);
  const { s, g } = card(ELIQUIS, 60, [ELIQUIS, sib], { set: true });
  assert.equal(g.kind, 'linked');
  const a = askAtCounter(s, g);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.questions));
  assert.deepEqual(a.questions.map((q) => q.key), ['n2.q.cash', 'n2.q.generic.linked', 'n2.q.partial', 'n2.q.negotiated', 'n2.q.payment_plan']);
  assert.equal(a.questions[0].text, say('n2.q.cash', { qty_phrase: 'the 60 tablets you set' }));
  assert.equal(a.questions[1].text, `${say('n2.q.generic.linked', { generic_name: 'APIXABAN 5 MG TABLET' })} ${say('generic.ask')}`);
  assert.equal(a.questions[3].text, say('n2.q.negotiated', { mfp_year: '2026' }));
  // The partial fill is asked, never promised (decision 85).
  assert.match(say('n2.q.partial'), /^Do you fill part of a prescription, if I ask\?/);
  assert.equal(a.heading, say('n2.heading'));
  assert.equal(a.context.text, 'Insurance, coupons and discounts change what people pay, so this is a question to ask your pharmacy, not proof of a mistake.');
  assert.equal(a.not_advice.text, say('n2.not_advice'));
  // The copied text: the name, the quantity, the questions, the file date; never the amount.
  assert.equal(nadacFileDate(s), '2026-10-14');
  const lines = a.copy.split('\n');
  assert.equal(lines[0], 'Questions to ask about ELIQUIS 5 MG TABLET, the 60 tablets you set (OpenBill, NADAC file of 2026-10-14):');
  assert.equal(lines[1], '');
  assert.deepEqual(lines.slice(2, 2 + a.questions.length), a.questions.map((q, i) => `${i + 1}. ${q.text}`));
  assert.equal(lines.at(-1), a.not_advice.text);
  assert.equal(askAtCounter.length, 2, 'no argument carries the reader’s amount');
  // Class B: the generic is asked about, not named; no generic figure (C), or a generic: no question.
  assert.equal(counterQuestions(s, card(ELIQUIS, 60).g)[1].key, 'n2.q.generic');
  const bare = { name: ELIQUIS.name, rows: ELIQUIS.rows.map((r) => ({ ...r, generic_nadac: null })) };
  assert.equal(counterQuestions(card(bare, 60).s, card(bare, 60).g).some((q) => /generic/.test(q.key)), false);
});

test('askAtCounter: by the card — Part B, OTC, per mL, NDCs that differ, a placeholder, insulin', () => {
  const ask = (name, qty, opts) => {
    const { s, g } = card(product(name), qty);
    return counterQuestions(s, g, opts).map((q) => q.key);
  };
  assert.deepEqual(ask('ONDANSETRON', 2), ['n2.q.cash', 'n2.q.amount.qty', 'n2.q.partb']);
  assert.deepEqual(ask('ACETAMINOPHEN', 30), ['n2.q.cash', 'n2.q.partial', 'n2.q.otc']);
  assert.deepEqual(ask('METFORMIN', 30), ['n2.q.cash', 'n2.q.ndc', 'n2.q.partial', 'n2.q.partd.average', 'n2.q.payment_plan']);
  assert.deepEqual(ask('LEVOTHYROXINE', 30), ['n2.q.cash', 'n2.q.partial']);
  assert.deepEqual(ask('HEPARIN', 1), ['n2.q.cash.placeholder', 'n2.q.amount']);
  assert.deepEqual(ask('FIXTULIN', 10, { insulin: true }), ['n2.q.cash', 'n2.q.amount.qty', 'n2.q.partd.average', 'n2.q.insulin', 'n2.q.payment_plan']);
  const met = card(product('METFORMIN'), 30).s;
  assert.equal(counterQuestions(met, null)[1].text, say('n2.q.ndc', { nadac_unit_lo: '$0.01451', nadac_unit_hi: '$0.016', unit_word: 'tablet' }));
  // A placeholder's copied text names no quantity.
  const hep = card(product('HEPARIN'), 1).s;
  assert.ok(askAtCounter(hep, null).copy.startsWith(`Questions to ask about ${hep.name} (OpenBill, NADAC file of 2026-10-14):\n`));
  assert.throws(() => counterQuestions(null, null), TypeError);
});

test('counter.js is DOM-free and follows the bundler conventions; every slot it names exists', () => {
  const src = readFileSync(new URL('../src/core/counter.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(window|document|navigator|fetch|Date\.now|localStorage)\b/);
  assert.doesNotMatch(src, /export default|export \{/);
  for (const l of src.split('\n').filter((x) => x.startsWith('import'))) assert.match(l, /^import \{ [\w, ]+ \} from '\.\/[\w-]+\.js';$/);
  for (const [, key] of src.matchAll(/say\('([\w.]+)'/g)) assert.ok(SLOTS[key], key);
  // No 2018 gag-clause law is cited (decision 85).
  const words = readFileSync(new URL('../src/core/words.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src + words, /gag clause|Know the Lowest Price|Patient Right to Know/i);
});

// ---------------------------------------------------------------- the real data

const { doc } = readData();
const LINKED = linkRows(doc);
const REAL = groupProducts(LINKED);
const byName = new Map(REAL.map((p) => [p.name, p]));
const OPTS = { partDContext: partDNameContext(LINKED), fees: doc.medicaid_dispensing_fees, sources: doc.sources };

function realCard(p, qty) {
  const q = qty === undefined ? defaultQuantity(p).qty : qty;
  const s = summarizeProduct(p.rows, q, OPTS);
  const g = genericOption(p, () => siblings(p, REAL), q, { vars: s.quantity.vars, words: s.unit_words, placeholder: s.quantity.placeholder });
  return { s, g };
}

function stillHere(t, name) {
  if (byName.has(name)) return true;
  t.diagnostic(`${name} is no longer in the NADAC file of ${doc.sources.nadac.as_of_date}; its checks did not run`);
  return false;
}

test('LIPITOR 20 MG TABLET × 30 at $587.00: the generic, this product, the sentence from unrounded totals', (t) => {
  const NAME = 'LIPITOR 20 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const { s, g } = realCard(byName.get(NAME), 30);
  assert.equal(g.kind, 'linked');
  const L = paidLadder('587.00', s, g);
  const exact = (v) => multiplyDecimal(v, 30);
  const genericLo = exact(g.range.min.value);
  const ownLo = exact(s.nadac.min.value);
  assert.equal(g.range.min.value, g.range.max.value, 'one generic figure on this data');
  assert.equal(s.nadac.min.value, s.nadac.max.value, 'one NADAC figure on this data');
  const diff = (x) => formatMoney(Math.abs(Number(subtractDecimal(587, x))));
  const word = (x) => (Number(subtractDecimal(587, x)) > 0 ? 'more' : 'less');
  assert.equal(L.sentence.text, `For 30 tablets, $587.00 is ${diff(genericLo)} ${word(genericLo)} than the generic's average invoice price and ${diff(ownLo)} ${word(ownLo)} than this product's.`);
  assert.equal(L.rows[0].id, 'generic');
  assert.equal(L.rows.at(-1).id === 'yours' || L.rows.at(-1).id === 'f4', true);
  assert.equal(L.check_rule.text, say('paid.check_rule', { qty: '30', unit_plural: 'tablets' }));
  const medicare = L.rows.find((r) => r.id === 'medicare');
  assert.match(medicare.label, /^Medicare Part D gross cost, \d{4}$/);
  assert.equal(medicare.note.text, say('n2.medicare_note.partd'));
});

test('ARIPIPRAZOLE 10 MG TABLET × 30 at $12.00: no generic row, the showcase’s own figure', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const { s, g } = realCard(byName.get(NAME), 30);
  assert.equal(g, null, 'a generic has no generic row');
  const L = paidLadder('12.00', s, g);
  const ownLo = multiplyDecimal(s.nadac.min.value, 30);
  assert.equal(L.sentence.key, 'n2.ladder.own');
  assert.equal(L.sentence.text, `For 30 tablets, $12.00 is ${formatMoney(Number(subtractDecimal(12, ownLo)))} more than this product's average invoice price.`);
  assert.deepEqual(L.rows.map((r) => r.id).slice(0, 2), ['nadac', 'yours']);
});

test('a Part B card names its quarter, and what its limit includes', (t) => {
  const NAME = 'AMIODARONE 150 MG/3 ML VIAL';
  if (!stillHere(t, NAME)) return;
  const { s, g } = realCard(byName.get(NAME));
  assert.equal(s.reference.kind, 'part_b');
  const L = paidLadder('100', s, g);
  const m = L.rows.find((r) => r.id === 'medicare');
  assert.equal(m.label, say('n2.row.partb', { quarter: s.reference.quarter }));
  assert.match(m.label, /^Medicare Part B payment limit, [A-Z][a-z]{2} \d+ to [A-Z][a-z]{2} \d+, \d{4}$/);
  assert.equal(m.note.text, say('n2.medicare_note.partb'));
  assert.ok(m.inputs && m.inputs.length, 'the limit keys its inputs’ dates');
});

test('every product: the ladder sorted, gaps last, held only without a usable total; no banned word in it or the questions', () => {
  let held = 0;
  let withGeneric = 0;
  for (const p of REAL) {
    const { s, g } = realCard(p);
    const sample = s.pack.missing ? '12.00' : formatMoney(s.pack.max.value).replace(/[$,<]/g, '') || '12.00';
    for (const paid of [null, '12.00', sample]) {
      const L = paidLadder(paid, s, g);
      assert.equal(L.valid, true, `${p.name} ${paid}`);
      if (L.held) {
        // Held on a placeholder, and at Medicaid's average fill (decision 94), as on a placeholder.
        assert.ok(s.quantity.held || s.pack.missing, p.name);
        assert.equal(L.rows.length, 0);
        held += paid === null ? 1 : 0;
      } else {
        for (let i = 1; i < L.rows.length; i++) {
          const a = L.rows[i - 1];
          const b = L.rows[i];
          assert.ok(a.lo < b.lo || (a.lo === b.lo && LADDER_ORDER.indexOf(a.id) < LADDER_ORDER.indexOf(b.id)), `${p.name}: ${a.id} before ${b.id}`);
        }
        const m = L.rows.find((r) => r.id === 'medicare');
        if (m) assert.ok(m.note.text.endsWith(NOT_YOUR_PRICE), `${p.name}: the Medicare row says it is not your price`);
        assert.equal(L.rows.filter((r) => r.id === 'yours').length, paid === null ? 0 : 1);
        if (L.rows.some((r) => r.id === 'generic')) withGeneric += paid === null ? 1 : 0;
        if (paid !== null) assert.doesNotMatch(L.sentence.text, /×| times/, p.name);
      }
      assert.deepEqual(bannedIn(ladderText(L)), [], `${p.name} at ${paid}`);
    }
    const a = askAtCounter(s, g, { insulin: false });
    assert.deepEqual(bannedIn(`${a.copy}\n${a.context.text}`), [], p.name);
    assert.doesNotMatch(a.copy, /\$12\.00/, `${p.name}: never an amount the reader typed`);
    assert.equal(a.questions[0].key === 'n2.q.cash' || a.questions[0].key === 'n2.q.cash.placeholder', true);
  }
  assert.ok(held > 0 && withGeneric > 0, `${held} held, ${withGeneric} with a generic row`);
});

test('every placeholder card: "How the two compare" says to enter the amount only where that would let it compare (decision 86)', () => {
  const kinds = { part_d: 0, part_b: 0, mfp: 0, none: 0 };
  for (const p of REAL) {
    const { s } = realCard(p);
    if (!s.quantity.placeholder) continue;
    const kind = s.compare.kind || 'none';
    kinds[kind] += 1;
    const has = s.compare.lines.some((l) => l.key === s.quantity.placeholder_key && l.text === s.quantity.placeholder_line);
    if (kind === 'part_d' || kind === 'part_b') {
      assert.equal(has, true, `${p.name}: ${kind}`);
      assert.equal(s.compare.form, 'placeholder', p.name);
    } else {
      // No Medicare figure, or a negotiated price, which is never compared as a multiple: no amount
      // brings a comparison, so the line, which ends "to compare", is not there.
      assert.equal(has, false, `${p.name}: ${kind}`);
      assert.ok(s.compare.lines.every((l) => !/to compare\.$/.test(l.text)), p.name);
    }
  }
  assert.ok(kinds.part_d > 0 && kinds.none > 0, JSON.stringify(kinds));
});

// N4 (decision 94): a card at Medicaid's average fill holds what a placeholder holds: no multiple,
// no ladder and no paid difference until the reader taps or types, and says so where an amount would
// let it compare.
test('every card at Medicaid’s average fill: nothing compared, no ladder, no paid difference until the reader sets the amount', () => {
  const kinds = { part_d: 0, part_b: 0, mfp: 0, none: 0 };
  for (const p of REAL) {
    const { s, g } = realCard(p);
    if (s.quantity.start !== 'fill') continue;
    assert.equal(s.quantity.held, true, p.name);
    assert.equal(s.quantity.placeholder, false, p.name);
    const kind = s.compare.kind || 'none';
    kinds[kind] += 1;
    assert.equal(s.compare.shown, false, `${p.name}: no multiple`);
    const has = s.compare.lines.some((l) => l.key === 'qty.fill.held' && l.text === say('qty.fill.held'));
    if (kind === 'part_d' || kind === 'part_b') {
      assert.equal(has, true, `${p.name}: ${kind}`);
      assert.equal(s.compare.form, 'fill', p.name);
    } else assert.equal(has, false, `${p.name}: ${kind}`);
    assert.equal(paidLadder(null, s, g).held, true, p.name);
    assert.equal(paidLadder('12.00', s, g).held, true, p.name);
    for (const l of s.compare.lines) assert.doesNotMatch(l.text, /this pack/i, p.name);
  }
  assert.ok(kinds.part_d > 0 && kinds.none > 0, JSON.stringify(kinds));
});

test('the quantity carries the amount’s privacy sentence, verbatim (the spec: PAID_PRIVACY extended to the quantity)', () => {
  assert.equal(say('qty.privacy'), PAID_PRIVACY);
  assert.ok(say('paid.hint', { qty_phrase: '30 tablets' }).endsWith(PAID_PRIVACY));
});

// ---- The final stage 3 review (decision 89): the sentence's edges, on the fixture and the real data

test('paidLadder: an amount typed as one end of a range is that end; away from the middle, "between" keeps its sides', () => {
  // METFORMIN (fixture): 30 tablets = 0.4353 and 0.48, shown "$0.44 – $0.48".
  const { s } = card(product('METFORMIN'), 30);
  const at = (p) => paidLadder(p, s, null).sentence.text;
  assert.equal(at('0.44'), "For 30 tablets, $0.44 is the same, to the cent, as the low end of this product's average invoice price.");
  assert.equal(at('0.48'), "For 30 tablets, $0.48 is the same, to the cent, as the high end of this product's average invoice price.");
  // 0.47 − 0.48 = −0.01; 0.47 − 0.4353 = 0.0347: $0.01 less than the dearest, $0.03 more than the cheapest.
  assert.equal(at('0.47'), "For 30 tablets, $0.47 is between $0.01 less and $0.03 more than this product's average invoice price.");
  assert.equal(at('0.45'), "For 30 tablets, $0.45 is between $0.03 less and $0.01 more than this product's average invoice price.");
  for (const p of ['0.43', '0.44', '0.45', '0.46', '0.47', '0.48', '0.49']) assert.doesNotMatch(at(p), /\$0\.00|<\$0\.01/, p);
  // The gaps come in the fixed order with no sort.
  const L = paidLadder('0.47', s, null);
  const order = L.missing.map((m) => LADDER_ORDER.indexOf(m.id));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('every product: no ladder sentence says "$x to $x", "$0.00" or "<$0.01" (decision 89)', () => {
  let ranges = 0;
  for (const p of REAL) {
    for (const qty of [undefined, 1]) {
      const { s, g } = realCard(p, qty);
      if (s.pack.missing || s.quantity.held) continue;
      if (!s.pack.same) ranges += 1;
      const ends = s.pack.same ? [] : [formatMoney(s.pack.min.value), formatMoney(s.pack.max.value)].map((x) => x.replace(/[$,<]/g, ''));
      for (const paid of ['0.01', '1.00', '20.00', ...ends.filter((x) => Number(x) >= 0.01)]) {
        const L = paidLadder(paid, s, g);
        const t = L.sentence.text;
        assert.doesNotMatch(t, /(\$[\d,.]+) to \1 (more|less)/, `${p.name} × ${s.pack.qty} at ${paid}: ${t}`);
        assert.doesNotMatch(t, /\$0\.00|<\$0\.01/, `${p.name} × ${s.pack.qty} at ${paid}: ${t}`);
      }
    }
  }
  assert.ok(ranges > 40, `${ranges} cards with a range by NDC`);
});

test('LACTATED RINGERS-like totals under half a cent: one figure, "$0.01 more"; the fee estimate never writes $0.00', (t) => {
  // Any product whose NDCs differ but whose totals for 1 unit are both under half a cent.
  const p = byName.get('LACTATED RINGERS INJECTION') || REAL.find((x) => {
    const s = summarizeProduct(x.rows, 1, OPTS);
    return !s.pack.missing && !s.pack.same && s.pack.max.value < 0.005 && !s.medicaid_fee.missing && !s.medicaid_fee.held;
  });
  if (!p) {
    t.diagnostic('no product has two totals under half a cent for 1 unit on this data');
    return;
  }
  const s = summarizeProduct(p.rows, 1, { ...OPTS, set: true });
  assert.ok(s.pack.max.value < 0.005 && s.pack.min.value !== s.pack.max.value, p.name);
  const L = paidLadder('0.01', s, null);
  assert.equal(L.sentence.text, `For ${s.quantity.vars.qty_phrase}, $0.01 is $0.01 more than this product's average invoice price.`);
  assert.equal(L.rows.find((r) => r.id === 'nadac').text, '<$0.01');
  const f4 = s.medicaid_fee;
  assert.doesNotMatch(f4.formula, /\$0\.00/, f4.formula);
  assert.match(f4.formula, /^<\$0\.01 NADAC \+ \$10\.50 /);
  for (const r of [f4.min, f4.max]) assert.doesNotMatch(r.reason, /\$0\.00 \+/, r.reason);
});

test('the generic difference: one figure when its totals round to one cent; from the unrounded totals (decision 17)', (t) => {
  // FLEET ENEMA × 1: the generic's NDC totals differ below a cent.
  const NAME = 'FLEET ENEMA';
  if (stillHere(t, NAME)) {
    const { s, g } = realCard(byName.get(NAME), 1);
    if (g && g.pack && !g.pack.missing && g.range.min.value !== g.range.max.value) {
      const L = paidLadder('20.00', s, g);
      assert.match(L.sentence.text, /^For [^,]+, \$20\.00 is \$19\.99 more than the generic's average invoice price and /, L.sentence.text);
    } else t.diagnostic(`${NAME}: its generic figure is one value on this data`);
  }
  // BRIVIACT 25 MG TABLET × 30 at $10.00: the generic's total is not a whole cent.
  const B = 'BRIVIACT 25 MG TABLET';
  if (!stillHere(t, B)) return;
  const { s, g } = realCard(byName.get(B), 30);
  assert.ok(g && (g.kind === 'linked' || g.kind === 'filed'), `${B} has a generic figure`);
  const exact = multiplyDecimal(g.range.min.value, 30);
  const d = Number(subtractDecimal(10, exact));
  const unrounded = formatMoney(Math.abs(d));
  const L = paidLadder('10.00', s, g);
  assert.ok(L.sentence.text.includes(`$10.00 is ${unrounded} ${d > 0 ? 'more' : 'less'} than the generic's`), L.sentence.text);
  const fromRounded = formatMoney(Math.abs(10 - Number(formatMoney(Number(exact)).replace(/[$,]/g, ''))));
  if (fromRounded === unrounded) t.diagnostic(`${B}: the rounded and unrounded differences agree on this data`);
});

test('askAtCounter on the real data: per gram asks the package size; mixed units no NDC question; no quantity no partial fill', () => {
  const keysOf = (p, qty) => {
    const { s, g } = realCard(p, qty);
    return counterQuestions(s, g).map((q) => q.key);
  };
  const counted = (p) => {
    const { s } = realCard(p);
    return !s.pack.missing && !s.quantity.placeholder;
  };
  const gram = REAL.find((p) => p.rows.every((r) => r.unit === 'GM') && counted(p));
  assert.ok(gram, 'a product priced per gram');
  assert.ok(keysOf(gram).includes('n2.q.amount.qty'), gram.name);
  const mixed = REAL.find((p) => {
    const { s } = realCard(p);
    return s.nadac.units.length > 1 && !s.nadac.same;
  });
  assert.ok(mixed, 'a product priced in two units');
  assert.ok(!keysOf(mixed).includes('n2.q.ndc'), `${mixed.name}: no "which NDC" question across units`);
  const oral = byName.get('LIPITOR 20 MG TABLET') || REAL.find((p) => realCard(p).s.default_quantity.form && realCard(p).s.default_quantity.form.oral_solid === true);
  assert.ok(keysOf(oral, 30).includes('n2.q.partial'), oral.name);
  const none = counterQuestions(summarizeProduct(oral.rows, undefined, OPTS), null).map((q) => q.key);
  assert.equal(none[0], 'n2.q.cash.placeholder');
  assert.ok(!none.includes('n2.q.partial'), `${oral.name} with no quantity: no partial fill question`);
});

// M2's fixtures (decision 89): two branches the shipped data does not reach (no NDC prices that
// differ only past the fifth decimal, and one NADAC file date per product). Two made-up NDCs of the
// fixture's METFORMIN (fixture data, not real prices).
test('fixtures: NDC prices that differ only past the fifth decimal ask no NDC question; the copied head names the latest NADAC file', () => {
  const base = product('METFORMIN HCL 500 MG TABLET');
  const ndcs = (values, dates) => ({
    name: base.name,
    rows: values.map((v, i) => {
      const r = JSON.parse(JSON.stringify(base.rows[0]));
      r.ndc = `9000500${String(10 + i)}01`;
      r.nadac = { ...r.nadac, value: v, as_of_date: dates[i] };
      r.identity = { ...r.identity, package_ndc: r.ndc };
      return r;
    }),
  });
  const keys = (p) => counterQuestions(card(p, 30).s, null).map((q) => q.key);
  const near = ndcs([0.123451, 0.123454], ['2026-10-14', '2026-10-14']);
  assert.equal(card(near, 30).s.nadac.same, false, 'the two NDCs differ');
  assert.ok(!keys(near).includes('n2.q.ndc'), 'the same to the fifth decimal: no NDC question');
  assert.ok(keys(ndcs([0.12345, 0.12399], ['2026-10-14', '2026-10-14'])).includes('n2.q.ndc'));
  const dated = ndcs([0.0221, 0.0234], ['2026-10-07', '2026-10-14']);
  const s = card(dated, 30).s;
  assert.equal(nadacFileDate(s), '2026-10-14');
  assert.match(askAtCounter(s, null).copy.split('\n')[0], /NADAC file of 2026-10-14/);
});
