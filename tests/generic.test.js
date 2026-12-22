// N1 (decision 84): the generic row under a brand's name, over the real data (data/drugs.json):
// the products the feature's spec names, a sweep of every product's row, and the words the row may
// never use. genericOption() and cardGeneric() are in src/core/related.js and genericOnFile() in src/core/rules.js;
// tests/related.test.js has their unit tests on the fixture.
//
// A named product can leave NADAC in any week, and that must not turn these tests red: a named
// product that has left is noted, and its own checks do not run (decision 55). When the spec's own
// case no longer holds on the data, the test says so and holds a like case instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readData } from '../tools/site.mjs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { siblings, cardGeneric, exactGenericSiblings } from '../src/core/related.js';
import { defaultQuantity, summarizeProduct, unitTotal, startingGeneric } from '../src/core/rules.js';
import { SLOTS, say } from '../src/core/words.js';
import { formatMoney } from '../src/core/money.js';
import { readFileSync } from 'node:fs';
import { drawPairs, pairsTable, GENERIC_CHECK_SEED, GENERIC_CHECK_PAIRS } from '../tools/generic_check.mjs';

const { doc } = readData();
const products = groupProducts(linkRows(doc));
const byName = new Map(products.map((p) => [p.name, p]));
const AS_OF = doc.sources.nadac.as_of_date;

/** The card's generic row for a product at a quantity (its opening quantity when none is given). */
function rowFor(p, qty) {
  const dq = defaultQuantity(p);
  const q = qty === undefined ? dq.qty : qty;
  const s = summarizeProduct(p.rows, q, qty === undefined ? {} : { set: true });
  return cardGeneric(p, () => siblings(p, products), s, q);
}

function stillHere(t, name) {
  if (byName.has(name)) return true;
  t.diagnostic(`${name} is no longer in the NADAC file of ${AS_OF}; its checks did not run`);
  return false;
}

// The words the row may never use (the feature's spec), any case, either apostrophe.
export const GENERIC_BANNED = Object.freeze(['same medicine', 'equivalent', 'interchangeable', 'switch to', 'save', 'saving', 'cheaper option']);
const norm = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'");
const bannedIn = (s) => GENERIC_BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(norm(s)));

const PRESENTATION = [
  ['pen', /\b(KWIKPEN|KWKPN|PEN|PENS|FLEXPEN|FLEXTOUCH|SOLOSTAR|AUTOINJECTOR|AUTO-INJECTOR)\b/],
  ['vial', /\b(VIAL|VL)\b/],
  ['cartridge', /\b(CARTRIDGE|CART)\b/],
  ['syringe', /\b(SYRINGE|SYRG|SYR)\b/],
];
const device = (name) => (PRESENTATION.find(([, re]) => re.test(name)) || [null])[0];

test('class A: LIPITOR 20 MG and ZOLOFT 50 MG link their generic, at the card’s quantity', (t) => {
  for (const [brand, generic] of [
    ['LIPITOR 20 MG TABLET', 'ATORVASTATIN 20 MG TABLET'],
    ['ZOLOFT 50 MG TABLET', 'SERTRALINE HCL 50 MG TABLET'],
  ]) {
    if (!stillHere(t, brand)) continue;
    const p = byName.get(brand);
    assert.equal(defaultQuantity(p).qty, 30);
    const g = rowFor(p);
    assert.equal(g.kind, 'linked', brand);
    assert.equal(g.sibling.name, generic);
    assert.equal(g.lead, `Generic, a different product: ${generic}.`);
    // The figure is CMS's, from the brand's own rows, times the quantity, as unitTotal() keeps it filed.
    const filed = p.rows.map((r) => r.generic_nadac).filter(Boolean);
    const totals = [...new Set(filed.map((r) => formatMoney(unitTotal(r, 30).value)))].sort();
    assert.equal(g.amount, totals.length === 1 ? totals[0] : `${totals[0]} – ${totals[totals.length - 1]}`);
    assert.equal(g.figure, `Average invoice price (NADAC) ${g.amount} for 30 tablets`);
    assert.equal(g.state, 'filed');
    assert.equal(g.gap.state, 'derived', `${brand}: the brand's lowest over the generic's highest`);
    assert.equal(startingGeneric(p.rows).text, `Generic, a different product: ${g.amount} for 30 tablets`);
  }
});

test('class B: ADVAIR 250-50 DISKUS, and a like case for MEDROL 4 MG, which links its generic on this data', (t) => {
  if (stillHere(t, 'ADVAIR 250-50 DISKUS')) {
    const g = rowFor(byName.get('ADVAIR 250-50 DISKUS'));
    assert.equal(g.kind, 'filed');
    assert.equal(g.sibling, null);
    assert.equal(g.lead, 'Generic, a different product.');
    assert.equal(g.why, say('generic.filed.why'));
    assert.equal(startingGeneric(byName.get('ADVAIR 250-50 DISKUS').rows).state, g.state);
  }
  // The spec (data of 2026-10-14) had MEDROL 4 MG TABLET as class B. In the file of 2026-12-02 its
  // generic's NADAC prices span CMS's figure, so it is class A; COSOPT EYE DROPS holds the case
  // instead: FDA's names match an all-generic product exactly, but CMS's figure is outside that
  // product's NADAC prices, so nothing is linked.
  if (stillHere(t, 'MEDROL 4 MG TABLET')) {
    const g = rowFor(byName.get('MEDROL 4 MG TABLET'));
    assert.ok(g.kind === 'linked' || g.kind === 'filed', g.kind);
    if (g.kind === 'linked') assert.equal(g.sibling.name, 'METHYLPREDNISOLONE 4 MG TABLET');
  }
  if (stillHere(t, 'COSOPT EYE DROPS')) {
    const p = byName.get('COSOPT EYE DROPS');
    assert.ok(exactGenericSiblings(p, siblings(p, products)).length > 0, 'an exact sibling by FDA');
    assert.equal(rowFor(p).kind, 'filed', 'but not linked: CMS’s figure is outside its prices');
  }
});

test('class C: ELIQUIS 5 MG, ARMOUR THYROID 30 MG and EDLUAR 10 MG SL; a sibling alone is never a generic claim', (t) => {
  for (const [name, qty] of [
    ['ELIQUIS 5 MG TABLET', 60],
    ['ARMOUR THYROID 30 MG TABLET', undefined],
    ['EDLUAR 10 MG SL TABLET', undefined],
  ]) {
    if (!stillHere(t, name)) continue;
    const g = rowFor(byName.get(name), qty);
    assert.equal(g.kind, 'none', name);
    assert.equal(g.text, `The NADAC file of ${AS_OF} lists no corresponding generic for this product. That does not prove none exists.`);
    assert.equal(startingGeneric(byName.get(name).rows), null);
  }
  // ARMOUR THYROID and EDLUAR have siblings FDA's names match (NIVA THYROID, ZOLPIDEM): without a
  // figure from CMS they are not named.
  for (const name of ['ARMOUR THYROID 30 MG TABLET', 'EDLUAR 10 MG SL TABLET']) {
    if (!byName.has(name)) continue;
    const p = byName.get(name);
    t.diagnostic(`${name}: exact siblings by FDA ${exactGenericSiblings(p, siblings(p, products)).map((x) => x.name).join(', ') || 'none'}`);
  }
});

test('never a near match: GRALISE never immediate-release gabapentin, HUMALOG MIX 50-50 never 75-25, a pen never a vial', (t) => {
  for (const p of products.filter((x) => /^GRALISE\b/.test(x.name))) {
    const g = rowFor(p);
    if (g && g.kind === 'linked') assert.match(g.sibling.name, /\bER\b/, `${p.name} → ${g.sibling.name}`);
  }
  if (stillHere(t, 'GRALISE ER 600 MG TABLET')) assert.equal(rowFor(byName.get('GRALISE ER 600 MG TABLET')).sibling.name, 'GABAPENTIN ER 600 MG TABLET');
  for (const p of products.filter((x) => /^HUMALOG MIX 50-50\b/.test(x.name))) {
    const g = rowFor(p);
    assert.ok(!(g && g.sibling && /75-25/.test(g.sibling.name)), p.name);
    assert.ok(exactGenericSiblings(p, siblings(p, products)).every((x) => !/75-25/.test(x.name)), p.name);
  }
  if (stillHere(t, 'BASAGLAR 100 UNIT/ML KWIKPEN')) assert.notEqual(rowFor(byName.get('BASAGLAR 100 UNIT/ML KWIKPEN')).kind, 'linked');
});

test('the brand lower than its generic: SPIRIVA HANDIHALER says so, with no multiple', (t) => {
  // LOVENOX, the spec's other case, left NADAC before the file of 2026-12-02.
  if (!stillHere(t, 'SPIRIVA HANDIHALER 18 MCG CAP')) return;
  const g = rowFor(byName.get('SPIRIVA HANDIHALER 18 MCG CAP'));
  assert.equal(g.brand_lower, true);
  assert.equal(g.lower_line, "In this file the brand's average invoice price is lower than the generic's.");
  assert.equal(g.gap, null);
});

test('every product: its row’s class, every link exact and within its generic’s NADAC prices, the words', (t) => {
  const counts = { none: 0, filed: 0, linked: 0, no_row: 0 };
  for (const p of products) {
    const g = rowFor(p);
    const classes = p.rows.map((r) => r.rate_class);
    if (classes.includes('G') || classes.includes('B-BIO')) {
      assert.equal(g, null, `${p.name}: a generic or a biologic gets no row`);
      counts.no_row += 1;
      continue;
    }
    const filed = p.rows.map((r) => r.generic_nadac).filter(Boolean);
    counts[g.kind] += 1;
    assert.equal(g.kind === 'none', filed.length === 0, `${p.name}: class C exactly when no row carries CMS's figure`);
    if (g.kind === 'none') {
      assert.equal(startingGeneric(p.rows), null);
      assert.deepEqual(bannedIn(g.text), [], p.name);
      continue;
    }
    assert.equal(startingGeneric(p.rows).state, g.state, p.name);
    for (const text of [g.lead, g.figure, g.why, g.lower_line, g.ask, g.gap_line, startingGeneric(p.rows).text]) if (text) assert.deepEqual(bannedIn(text), [], `${p.name}: ${text}`);
    if (g.kind === 'filed') continue;
    // Class A: the generic is all G, exact by FDA and by name, priced per the same unit, and its
    // NADAC prices span every value CMS files on the brand's rows.
    const sib = g.sibling;
    assert.ok(sib.rows.every((r) => r.rate_class === 'G'), sib.name);
    assert.ok(exactGenericSiblings(p, siblings(p, products)).includes(sib), `${p.name} → ${sib.name}`);
    const values = sib.rows.map((r) => r.nadac.value);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    for (const rec of filed) assert.ok(rec.value >= lo && rec.value <= hi, `${p.name}: CMS's ${rec.value} within ${sib.name}'s ${lo} to ${hi}`);
    const units = new Set([...sib.rows.map((r) => r.nadac.per), ...filed.map((r) => r.per)]);
    assert.equal(units.size, 1, `${p.name} → ${sib.name}: one unit, ${[...units].join(', ')}`);
    assert.equal(device(p.name), device(sib.name), `${p.name} → ${sib.name}: the same device or none`);
  }
  // Measured on the NADAC file of 2026-12-02: 452 linked, 232 filed, 987 none (decision 84).
  t.diagnostic(`classes: A (linked) ${counts.linked}, B (filed) ${counts.filed}, C (none) ${counts.none}; no row ${counts.no_row}`);
  for (const k of ['linked', 'filed', 'none']) assert.ok(counts[k] > 0, k);
});

test('the row’s words: no slot it uses says same medicine, equivalent, interchangeable, switch to, save or cheaper option', () => {
  const keys = Object.keys(SLOTS).filter((k) => /^(generic\.|result\.generic|panel\.group\.generic)/.test(k));
  assert.ok(keys.length >= 13, keys.join(', '));
  for (const k of keys) assert.deepEqual(bannedIn(SLOTS[k].text), [], k);
  // The check catches each word, either apostrophe, any case.
  assert.deepEqual(bannedIn('The Same Medicine, cheaper option: Switch to it and SAVE'), ['same medicine', 'switch to', 'save', 'cheaper option']);
  assert.deepEqual(bannedIn('Ask your pharmacist or prescriber; do not switch on your own.'), []);
});

// The pharmacist's worksheet (decision 84): thirty class A pairs, an empty verdict column until the
// reading, and the line that no clinical review has been done for as long as no verdict is in.
test('docs/GENERIC-CHECK.md: thirty pairs drawn with the fixed seed, and no clinical review claimed', (t) => {
  const md = readFileSync(new URL('../docs/GENERIC-CHECK.md', import.meta.url), 'utf8');
  assert.ok(md.includes(`node tools/generic_check.mjs --seed ${GENERIC_CHECK_SEED} --n ${GENERIC_CHECK_PAIRS}`), 'the command that drew them');
  const rows = md.split('\n').filter((l) => /^\| \d+ \|/.test(l));
  assert.equal(rows.length, GENERIC_CHECK_PAIRS);
  rows.forEach((l, i) => assert.ok(l.startsWith(`| ${i + 1} | `), `row ${i + 1} in order`));
  const verdicts = rows.map((l) => l.split(' | ').pop().replace(/\|\s*$/, '').trim());
  for (const v of verdicts) assert.ok(v === '' || /^(Yes|No|Unsure)\b/.test(v), `a verdict is Yes, No or Unsure: ${v}`);
  if (verdicts.every((v) => v === '')) {
    assert.match(md, /\*\*No clinical review has been done\.\*\*/);
    assert.match(md, /Read by: \(nobody yet\)/);
  }
  // On the data the worksheet was drawn from, the tool gives exactly its table; a later file can
  // link other pairs, and the worksheet stays the record of what was read.
  if (AS_OF !== '2026-12-02') {
    t.diagnostic(`the worksheet was drawn from the NADAC file of 2026-12-02; this is ${AS_OF}, so its pairs are not redrawn`);
    return;
  }
  const { pairs } = drawPairs(doc);
  assert.ok(md.includes(pairsTable(pairs)), 'the table is the tool’s');
  for (const x of pairs) assert.equal(rowFor(x.brand).sibling.name, x.generic.name, `${x.brand.name}: the card links the pair’s generic`);
});

// Decision 94: at Medicaid's average fill the generic row is per unit, with no gap line, on the card
// and on the search result's second line. The fill is the brand's own, not the generic's, and
// nothing is compared until the reader sets the amount; then the row is the total at that amount.
test('decision 94: at Medicaid’s average fill the generic row and the search line are per unit; set, the row is a total', (t) => {
  for (const name of ['SPIRIVA HANDIHALER 18 MCG CAP', 'ALPHAGAN P 0.15% EYE DROPS']) {
    if (!stillHere(t, name)) continue;
    const p = byName.get(name);
    const dq = defaultQuantity(p);
    if (dq.start !== 'fill') {
      t.diagnostic(`${name} does not start at Medicaid's average fill in this data`);
      continue;
    }
    const g = rowFor(p);
    assert.ok(g.pack.missing, name);
    assert.equal(g.figure, say('generic.figure.unit', { nadac_label: say('label.nadac'), generic_unit: g.amount }));
    assert.doesNotMatch(g.figure, /average fill|this pack/i);
    assert.equal(g.gap_line, null);
    assert.equal(startingGeneric(p.rows).text, say('result.generic.unit', { generic_unit: g.amount }));
    const set = rowFor(p, dq.qty);
    assert.ok(!set.pack.missing, `${name}: set to ${dq.qty}, a total`);
    assert.match(set.figure, new RegExp(`for the ${String(dq.qty).replace('.', '\.')} `));
  }
  let fills = 0;
  for (const p of products) {
    if (defaultQuantity(p).start !== 'fill') continue;
    const g = rowFor(p);
    if (!g || g.kind === 'none') continue;
    fills += 1;
    assert.ok(g.pack.missing && g.gap_line === null, p.name);
    assert.equal(startingGeneric(p.rows).text, say('result.generic.unit', { generic_unit: g.amount }), p.name);
  }
  assert.ok(fills > 20, `${fills} brand cards at the fill with a generic figure`);
});
