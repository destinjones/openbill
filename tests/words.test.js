import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as words from '../src/core/words.js';
import * as rules from '../src/core/rules.js';
import * as sources from '../src/core/sources.js';
import * as provenance from '../src/core/provenance.js';

const {
  SLOTS,
  NOT_YOUR_PRICE,
  PAID_PRIVACY,
  EXTREME_HEADLINE,
  HONESTY,
  fill,
  say,
  choices,
  tableRows,
  placeholders,
  strongParts,
  plainText,
  quarterText,
  unitWords,
  qtyWords,
  QTY_STARTS,
  dayWords,
  swap,
} = words;

// The filled samples of the stage 2 wording spec (wording.json "sample"), one set of placeholder
// values per slot, or one per alternative for qty.phrase and compare.extreme.record_reason.
const SAMPLES = JSON.parse(readFileSync(new URL('./fixtures/words.samples.json', import.meta.url), 'utf8'));
const SOURCE = readFileSync(new URL('../src/core/words.js', import.meta.url), 'utf8');

// Phrases no reader-facing text may contain (stage 2 house rules), matched case-insensitively,
// with straight and curly apostrophes alike.
export const BANNED = Object.freeze([
  'pharmacies pay',
  'what pharmacies pay',
  'pharmacy pays',
  'part d paid',
  'medicare paid',
  'medicare pays',
  'cost-plus',
  'cost plus',
  '$5.00 fee',
  "this week's",
  'typical cash price',
  'goodrx',
]);

const norm = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'");
const bannedIn = (s) => BANNED.filter((b) => norm(s).includes(b));
const len = (s) => [...s].length;

// Every string reachable from a value (objects, arrays), with its path.
function strings(value, path, out = [], seen = new Set()) {
  if (typeof value === 'string') out.push([path, value]);
  else if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out, seen);
  }
  return out;
}

test('SLOTS: every entry is a frozen { text, max, medicare }, keyed area.name', () => {
  assert.ok(Object.isFrozen(SLOTS));
  const keys = Object.keys(SLOTS);
  assert.ok(keys.length >= 307, `${keys.length} slots; the spec has 307`);
  for (const k of keys) {
    const s = SLOTS[k];
    assert.match(k, /^[a-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/, k);
    assert.ok(Object.isFrozen(s), k);
    assert.deepEqual(Object.keys(s).sort(), ['max', 'medicare', 'text'], k);
    assert.equal(typeof s.text, 'string', k);
    assert.ok(s.text.trim() === s.text && s.text.length > 0, `${k}: text is trimmed and not empty`);
    assert.ok(s.max === null || (Number.isInteger(s.max) && s.max > 0), k);
    assert.equal(typeof s.medicare, 'boolean', k);
  }
});

test('every slot has the spec sample values for each placeholder, and fits its cap on them', () => {
  for (const [k, s] of Object.entries(SLOTS)) {
    assert.ok(k in SAMPLES, `${k} has sample values`);
    const v = SAMPLES[k];
    if (s.text.includes(' || ')) {
      for (const row of tableRows(k)) for (const cell of row) assert.doesNotThrow(() => fill(cell, v), k);
      continue;
    }
    const alts = choices(k);
    alts.forEach((alt, i) => {
      const vars = Array.isArray(v) ? v[i] : v;
      const filled = fill(alt, vars);
      assert.doesNotMatch(filled, /\{[a-z0-9_]+\}/, `${k}: every placeholder filled`);
      if (s.max !== null) assert.ok(len(filled) <= s.max, `${k}${alts.length > 1 ? ` (alternative ${i})` : ''}: ${len(filled)} characters, cap ${s.max}: ${filled}`);
    });
  }
  for (const k of Object.keys(SAMPLES)) assert.ok(k in SLOTS, `${k} in the samples is a slot`);
});

test('no slot uses a banned phrase, in its text or its filled sample', () => {
  for (const [k, s] of Object.entries(SLOTS)) {
    assert.deepEqual(bannedIn(s.text), [], `${k}: ${s.text}`);
    if (s.text.includes(' || ')) continue;
    choices(k).forEach((alt, i) => {
      const v = Array.isArray(SAMPLES[k]) ? SAMPLES[k][i] : SAMPLES[k];
      assert.deepEqual(bannedIn(fill(alt, v)), [], k);
    });
  }
});

test('the banned-phrase check catches each phrase, either apostrophe, any case', () => {
  assert.deepEqual(bannedIn('What Pharmacies Pay'), ['pharmacies pay', 'what pharmacies pay']);
  assert.deepEqual(bannedIn('This Week’s NADAC'), ["this week's"]);
  assert.deepEqual(bannedIn("this week's"), ["this week's"]);
  assert.deepEqual(bannedIn('a GoodRx price'), ['goodrx']);
  assert.deepEqual(bannedIn('Average invoice price (NADAC)'), []);
});

test('no exported core string uses a banned phrase (words, rules, sources, provenance)', () => {
  const all = [
    ...strings(words, 'words'),
    ...strings(rules, 'rules'),
    ...strings(sources, 'sources'),
    ...strings(provenance, 'provenance'),
  ];
  assert.ok(all.length > 400, `${all.length} strings`);
  for (const [path, s] of all) assert.deepEqual(bannedIn(s), [], `${path}: ${s.slice(0, 120)}`);
});

test("every slot that shows a Medicare figure says Medicare's price is not your price.", () => {
  const med = Object.entries(SLOTS).filter(([, s]) => s.medicare);
  assert.ok(med.length >= 34, `${med.length} slots show a Medicare figure; the spec marks 34`);
  // As a sentence it ends with its period; three spec slots list it as one item of a
  // semicolon list (status.text, build.showcase_text) or end with it (jsonld.partd), without one.
  const bare = norm(NOT_YOUR_PRICE).slice(0, -1);
  for (const [k, s] of med) {
    const t = norm(s.text);
    const listed = t.includes(`${bare};`) || t.endsWith(bare);
    assert.ok(t.includes(norm(NOT_YOUR_PRICE)) || listed, `${k} carries "${NOT_YOUR_PRICE}"`);
  }
  assert.deepEqual(
    med.filter(([, s]) => !norm(s.text).includes(norm(NOT_YOUR_PRICE))).map(([k]) => k),
    ['status.text', 'jsonld.partd', 'build.showcase_text'],
  );
  assert.equal(SLOTS['honesty.not_your_price'].text, NOT_YOUR_PRICE);
  assert.ok(HONESTY.find((h) => h.id === 'not-your-price').text.startsWith(NOT_YOUR_PRICE));
});

test('every slot carries a comment with its fact ids (or says it makes no factual claim)', () => {
  const lines = SOURCE.split('\n');
  let n = 0;
  lines.forEach((line, i) => {
    if (!/^ {2}"[^"]+": slot\(/.test(line)) return;
    n++;
    assert.match(lines[i - 1], /^ {2}\/\/ .*facts: /, `line ${i + 1}: ${line.slice(0, 60)}`);
  });
  assert.equal(n, Object.keys(SLOTS).length);
});

test('the constants the spec keeps unchanged', () => {
  assert.equal(EXTREME_HEADLINE, 'These two figures may not measure the same thing');
  assert.equal(
    PAID_PRIVACY,
    'OpenBill never sends or saves it; it is kept in this page’s address after the #, so your browser’s history keeps it like any other page you visit.',
  );
  assert.ok(SLOTS['paid.hint'].text.endsWith(PAID_PRIVACY), 'paid.hint ends with PAID_PRIVACY verbatim');
  assert.ok(SLOTS['method.rule.paid'].text.includes(PAID_PRIVACY), 'method.rule.paid carries PAID_PRIVACY verbatim');
  assert.equal(HONESTY.length, 5);
  assert.deepEqual(
    HONESTY.map((h) => h.id),
    ['range', 'not-your-price', 'provenance', 'stale', 'disclaimer'],
  );
  assert.deepEqual(HONESTY[1].parts.map((p) => p.strong), [true, false]);
});

test('fill: every placeholder from vars, as a string; a missing value throws', () => {
  assert.equal(fill('{qty} × {nadac_unit} per {unit_word}', { qty: 30, nadac_unit: '$0.11861', unit_word: 'tablet' }), '30 × $0.11861 per tablet');
  assert.equal(fill('no placeholders'), 'no placeholders');
  assert.throws(() => fill('{qty} {unit_word}', { qty: 30 }), /no value for \{unit_word\}/);
  assert.throws(() => fill('{qty}', { qty: '' }), /no value for \{qty\}/);
  assert.throws(() => fill('{qty}', { qty: null }), /no value/);
  assert.throws(() => fill('{constructor}', {}), /no value/);
  assert.equal(fill('{n}', { n: 0 }), '0');
  assert.deepEqual(placeholders('{a} {b_2} {a}'), ['a', 'b_2']);
});

test('say: one slot filled; a slot with alternatives needs which one', () => {
  assert.equal(say('label.partd', { pd_year: 2024 }), 'Medicare Part D gross cost, 2024');
  assert.equal(say('label.mfp', { mfp_year: 2026 }), 'Medicare negotiated price, 2026');
  assert.equal(say('compare.mfp.none'), 'We show no multiple against a negotiated price.');
  assert.throws(() => say('qty.phrase', { qty: 30, unit_plural: 'tablets', unit_word: 'tablet' }), /alternatives/);
  assert.equal(say('qty.phrase', { qty: 60, unit_plural: 'tablets' }, 0), 'the 60 tablets you set');
  // Five alternatives since N4 (decision 94): the fifth is Medicaid's average fill; a sixth is out of range.
  assert.equal(say('qty.phrase', { qty: '11.6', unit_plural: 'grams' }, 4), "Medicaid's average fill of 11.6 grams");
  assert.throws(() => say('qty.phrase', {}, 5), RangeError);
  assert.throws(() => say('no.such.slot'), /no wording slot/);
  assert.equal(say('compare.extreme.record_reason', { threshold: 20 }, 0), 'the Medicare figure is 20 or more times the average invoice price');
  assert.equal(say('compare.extreme.record_reason', { threshold: 0.2 }, 1), 'the Medicare figure is 0.2 times the average invoice price or less');
});

test('choices and tableRows split alternatives and table rows', () => {
  assert.deepEqual(choices('press.card.labels'), ['Average invoice price (NADAC)', 'How the two compare']);
  assert.deepEqual(choices('label.nadac'), ['Average invoice price (NADAC)']);
  assert.throws(() => choices('method.f4.params'), /table/);
  const rows = tableRows('method.f4.params');
  assert.ok(rows.length >= 3);
  assert.deepEqual(rows[0][0], 'Applied to');
  for (const r of rows) assert.equal(r.length, 2);
});

test('strongParts and plainText', () => {
  assert.deepEqual(strongParts('a <strong>b</strong> c'), [
    { text: 'a ', strong: false },
    { text: 'b', strong: true },
    { text: ' c', strong: false },
  ]);
  assert.equal(plainText('a <strong>b</strong> c'), 'a b c');
  assert.deepEqual(strongParts('plain'), [{ text: 'plain', strong: false }]);
  for (const [k, s] of Object.entries(SLOTS)) {
    // Only <strong> and <p> marks; nothing a renderer could mistake for other markup.
    const tags = s.text.match(/<\/?[a-z][^>]*>/g) || [];
    for (const t of tags) assert.match(t, /^<\/?(strong|p)>$/, k);
  }
});

test('quarterText: the Part B quarter, the one date that is not ISO', () => {
  assert.equal(quarterText('2026-10-01/2026-12-31'), 'Oct 1 to Dec 31, 2026');
  assert.equal(quarterText('2026-07-01/2026-09-30'), 'Jul 1 to Sep 30, 2026');
  assert.equal(quarterText('2026-12-01/2027-02-28'), 'Dec 1, 2026 to Feb 28, 2027');
  assert.throws(() => quarterText('2026-10-01'), RangeError);
});

test('unitWords: tablet, capsule, mL, gram or each', () => {
  assert.deepEqual(unitWords('EA', 'tablet'), { word: 'tablet', plural: 'tablets' });
  assert.deepEqual(unitWords('EA', 'capsule'), { word: 'capsule', plural: 'capsules' });
  assert.deepEqual(unitWords('EA', 'patch'), { word: 'each', plural: 'each' });
  assert.deepEqual(unitWords('EA', null), { word: 'each', plural: 'each' });
  assert.deepEqual(unitWords('ML'), { word: 'mL', plural: 'mL' });
  assert.deepEqual(unitWords('GM'), { word: 'gram', plural: 'grams' });
});

test('qtyWords: the qty.phrase alternative for each start, singular for 1', () => {
  const tab = unitWords('EA', 'tablet');
  assert.deepEqual(QTY_STARTS, ['reader', 'package', 'rule30', 'placeholder', 'fill']);
  assert.equal(qtyWords('reader', 60, tab).qty_phrase, 'the 60 tablets you set');
  assert.equal(qtyWords('package', 8, tab).qty_phrase, '1 package (8 tablets)');
  assert.equal(qtyWords('rule30', 30, tab).qty_phrase, '30 tablets');
  assert.equal(qtyWords('placeholder', 1, unitWords('ML')).qty_phrase, '1 mL');
  // Medicaid's average fill (decision 94): one decimal, kept when it is .0, and always the plural.
  assert.equal(qtyWords('fill', 11.649648, unitWords('GM')).qty_phrase, "Medicaid's average fill of 11.6 grams");
  assert.equal(qtyWords('fill', 1, unitWords('EA', 'tablet')).qty_phrase, "Medicaid's average fill of 1.0 tablets");
  assert.equal(qtyWords('fill', 26.7, unitWords('EA')).qty_phrase, "Medicaid's average fill of 26.7 each");
  assert.equal(qtyWords('fill', 159.15, unitWords('ML')).qty, '159.2');
  assert.equal(qtyWords('reader', 1, tab).qty_phrase, 'the 1 tablet you set');
  assert.equal(qtyWords('reader', 1500, unitWords('GM')).qty_phrase, 'the 1,500 grams you set');
  assert.deepEqual({ ...qtyWords('rule30', 30, tab) }, { qty: '30', unit_word: 'tablet', unit_plural: 'tablets', qty_phrase: '30 tablets' });
  assert.throws(() => qtyWords('typed', 30, tab), RangeError);
  assert.equal(dayWords(1), '1 day');
  assert.equal(dayWords(23), '23 days');
});

// Stage 2 review S2C-05: a page that changes a slot's words with replace() must fail loudly when
// the slot is reworded, instead of printing the old wording. swap() throws when there is nothing to swap.
test('swap: replaces one part of a slot, and throws when that part is not there', () => {
  assert.equal(swap('a {x} b', '{x}', 'y'), 'a y b');
  assert.equal(swap('per tablet, per tablet', /per (\w+)/, 'each $1'), 'each tablet, per tablet');
  assert.equal(swap('per tablet, per tablet', /per (\w+)/g, 'each $1'), 'each tablet, each tablet');
  assert.throws(() => swap('a {x} b', '{y}', 'z'), /swap: \{y\} is not in the template/);
  assert.throws(() => swap('a {x} b', /\{y\}/, 'z'), /is not in the template/);
  // A global pattern is checked without moving its lastIndex.
  const g = /x/g;
  assert.equal(swap('x x', g, 'y'), 'y y');
  assert.equal(swap('x x', g, 'y'), 'y y');
});

test('qtyWords: one inner unit of an FDA wholesale pack is not "one package" (stage 2 claims review F-E)', () => {
  const g = unitWords('GM');
  assert.equal(qtyWords('package', 60, g).qty_phrase, '1 package (60 grams)');
  assert.equal(qtyWords('package', 60, g, { word: 'carton', plural: 'cartons', count: 40 }).qty_phrase, '1 carton (60 grams)');
  assert.equal(qtyWords('reader', 60, g, { word: 'carton', plural: 'cartons', count: 40 }).qty_phrase, 'the 60 grams you set', 'only a package start names the inner unit');
});

test('a multiple is "13.1×" only as a hero value: sentences say "{multiple} times"', () => {
  for (const [k, s] of Object.entries(SLOTS)) {
    if (!k.startsWith('compare.')) continue;
    assert.doesNotMatch(s.text, /×/, `${k}: no × in a comparison sentence`);
    if (s.text.includes('{multiple}')) assert.match(s.text, /\{multiple\} times/, k);
  }
});
