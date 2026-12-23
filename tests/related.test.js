import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { epcName, epcClasses, classIndex, nonproprietaryNames, siblings, partDClaims, related, classStanding, CLASS_STANDING_MIN, SIBLING_LIMIT, exactGenericSiblings, genericOption, cmpNatural } from '../src/core/related.js';
import { exactGenericSiblings as fromDrugPages } from '../src/build/drugpage.js';
import { summarizeProduct, startingGeneric, genericOnFile, genericGap } from '../src/core/rules.js';
import { say } from '../src/core/words.js';
import { formatMoney } from '../src/core/money.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const PRODUCTS = groupProducts(linkRows(FIXTURE));
const product = (name) => PRODUCTS.find((p) => p.name.startsWith(name));
const names = (list) => list.map((p) => p.name);

// Made-up products for ranking (fixture data, not real drugs, classes or claims): only the
// fields related.js reads. `claims` is a Part D claims count record on a linked row.
function make(name, { np, strength = '10 mg/1', form = 'TABLET', classes = [], claims } = {}) {
  const row = {
    ndc: '90099000000',
    name,
    identity:
      np === undefined
        ? null
        : { nonproprietary_name: np, strength, dosage_form: form, pharm_classes: classes },
    part_d:
      claims === undefined
        ? null
        : { key: `${name}|${np}`, claims: { value: claims, kind: 'count', state: 'filed', reason: 'Fixture data, not a real figure.', source_name: 'Medicare Part D', source_url: 'https://data.cms.gov/', source_file: 'fixture-partd.csv', effective_date: '2024-01-01', retrieved_date: '2026-10-17', per: 'claim', period: '2024-01-01/2024-12-31' } },
  };
  return { name, rows: [row] };
}

test('the fixture rows carry FDA-style pharm_classes, and the fixture says they are made up', () => {
  assert.match(FIXTURE.fixture, /pharmacologic classes \(identity\.pharm_classes/);
  const withClasses = FIXTURE.rows.filter((r) => r.identity && Array.isArray(r.identity.pharm_classes));
  assert.equal(withClasses.length, FIXTURE.rows.filter((r) => r.identity).length, 'every fixture identity has pharm_classes');
  for (const r of withClasses) for (const c of r.identity.pharm_classes) assert.match(c, /^\S.*\S \[(EPC|MoA|CS|PE)\]$/, c);
});

test('epcName strips the [EPC] tag', () => {
  assert.equal(epcName('Factor Xa Inhibitor [EPC]'), 'Factor Xa Inhibitor');
  assert.equal(epcName('Factor Xa Inhibitor'), 'Factor Xa Inhibitor');
  assert.equal(epcName(' Insulin  [EPC]'), 'Insulin');
});

test('epcClasses: the [EPC] entries only, key keeps the tag, name drops it, sorted and frozen', () => {
  const e = epcClasses(product('ELIQUIS'));
  assert.deepEqual(e, [{ key: 'Factor Xa Inhibitor [EPC]', name: 'Factor Xa Inhibitor' }]);
  assert.ok(Object.isFrozen(e) && Object.isFrozen(e[0]));
  // MoA and CS entries are not classes.
  assert.deepEqual(epcClasses(product('FIXTUMAB')), []);
  // No FDA identity: no class.
  assert.deepEqual(epcClasses(product('ACETAMINOPHEN')), []);
  assert.deepEqual(epcClasses(product('HEPARIN')), []);
  // Two NDCs of one product, one without identity: the classes of the one with it.
  assert.deepEqual(epcClasses(product('METFORMIN')), [{ key: 'Biguanide [EPC]', name: 'Biguanide' }]);
  // Rows as well as products; several EPC entries across rows, de-duplicated and sorted by name.
  const p = make('FIXTURE MULTI', { np: 'x', classes: ['Zeta Blocker [EPC]', 'Alpha Agonist [EPC]', 'Alpha Agonists [MoA]', ' Zeta Blocker [EPC] ', 7, null] });
  assert.deepEqual(epcClasses(p.rows), [
    { key: 'Alpha Agonist [EPC]', name: 'Alpha Agonist' },
    { key: 'Zeta Blocker [EPC]', name: 'Zeta Blocker' },
  ]);
  // A tag written differently is not an EPC entry; a missing or non-array field adds nothing.
  assert.deepEqual(epcClasses(make('FIXTURE LOWER', { np: 'x', classes: ['Thing [epc]', '[EPC]'] })), []);
  const odd = make('FIXTURE ODD', { np: 'x' });
  odd.rows[0].identity.pharm_classes = 'Thing [EPC]';
  assert.deepEqual(epcClasses(odd), []);
  delete odd.rows[0].identity.pharm_classes;
  assert.deepEqual(epcClasses(odd), []);
  assert.throws(() => epcClasses(null), TypeError);
  assert.throws(() => epcClasses({ name: 'x' }), TypeError);
});

test('classIndex: class key → products in it, classes ordered by name, products by name', () => {
  const idx = classIndex(PRODUCTS);
  assert.ok(idx instanceof Map);
  assert.deepEqual(
    [...idx.keys()],
    [
      'Biguanide [EPC]',
      'Factor Xa Inhibitor [EPC]',
      'Insulin [EPC]',
      'l-Thyroxine [EPC]',
      'Penicillin-class Antibacterial [EPC]',
      'Serotonin Reuptake Inhibitor [EPC]',
      'Serotonin-3 Receptor Antagonist [EPC]',
    ],
  );
  assert.deepEqual(names(idx.get('Factor Xa Inhibitor [EPC]')), ['ELIQUIS 5 MG TABLET']);
  assert.ok(Object.isFrozen(idx.get('Biguanide [EPC]')));
  const a = make('FIXTURE B', { np: 'b', classes: ['Shared [EPC]'] });
  const b = make('FIXTURE A', { np: 'a', classes: ['Shared [EPC]', 'Other [EPC]'] });
  const small = classIndex([a, b]);
  assert.deepEqual([...small.keys()], ['Other [EPC]', 'Shared [EPC]']);
  assert.deepEqual(names(small.get('Shared [EPC]')), ['FIXTURE A', 'FIXTURE B']);
  assert.throws(() => classIndex(null), TypeError);
});

test('nonproprietaryNames: distinct, folded to lower case, spacing tidied, sorted', () => {
  assert.deepEqual(nonproprietaryNames(product('ELIQUIS')), ['apixaban']);
  assert.deepEqual(nonproprietaryNames(product('ACETAMINOPHEN')), []);
  const p = { name: 'FIXTURE SPELLINGS', rows: [make('a', { np: 'Metformin  HCl' }).rows[0], make('a', { np: 'metformin hydrochloride' }).rows[0], make('a', { np: 'METFORMIN HCL' }).rows[0]] };
  assert.deepEqual(nonproprietaryNames(p), ['metformin hcl', 'metformin hydrochloride']);
});

test('siblings: products sharing a nonproprietary name; same strength first, then same form, then name', () => {
  // Fixture: no two products share a nonproprietary name.
  for (const p of PRODUCTS) assert.deepEqual(siblings(p, PRODUCTS), [], p.name);
  const brand = make('FIXTURE BRAND 5 MG TABLET', { np: 'fixtuprazole', strength: '5 mg/1' });
  const generic5 = make('FIXTUPRAZOLE 5 MG TABLET', { np: 'Fixtuprazole', strength: '5 mg/1' });
  const generic10 = make('FIXTUPRAZOLE 10 MG TABLET', { np: 'fixtuprazole', strength: '10 mg/1' });
  const solution = make('FIXTUPRAZOLE 1 MG/ML SOLN', { np: 'fixtuprazole', strength: '1 mg/mL', form: 'SOLUTION' });
  const odt5 = make('FIXTUPRAZOLE ODT 5 MG', { np: 'fixtuprazole', strength: '5 mg/1', form: 'TABLET, ORALLY DISINTEGRATING' });
  // A second spelling of the ingredient on one of its NDCs still links it.
  const salt = { name: 'FIXTUPRAZOLE SALT 20 MG TABLET', rows: [make('x', { np: 'fixtuprazole salt', strength: '20 mg/1' }).rows[0], make('x', { np: 'fixtuprazole', strength: '20 mg/1' }).rows[0]] };
  const combo = make('FIXTUPRAZOLE-OTHER 5-10 MG TABLET', { np: 'fixtuprazole and otherzole', strength: '5 mg/1' });
  const none = make('FIXTURE NO IDENTITY');
  const all = [solution, generic10, combo, brand, none, odt5, salt, generic5];
  assert.deepEqual(names(siblings(brand, all)), [
    'FIXTUPRAZOLE 5 MG TABLET', // same strength, same form
    'FIXTUPRAZOLE ODT 5 MG', // same strength
    'FIXTUPRAZOLE 10 MG TABLET', // same form
    'FIXTUPRAZOLE SALT 20 MG TABLET',
    'FIXTUPRAZOLE 1 MG/ML SOLN',
  ]);
  assert.ok(Object.isFrozen(siblings(brand, all)));
  assert.ok(!siblings(brand, all).includes(combo), 'a combination product is a name of its own');
  assert.deepEqual(names(siblings(salt, all)).sort(), names([brand, generic5, generic10, solution, odt5]).sort());
  assert.deepEqual(siblings(none, all), []);
  // The product itself, or another entry with its name, is never its own sibling.
  assert.ok(!siblings(brand, [...all, { ...brand }]).some((p) => p.name === brand.name));
  assert.throws(() => siblings(brand, null), TypeError);
});

test('partDClaims: the largest claims count among the rows, or null', () => {
  assert.equal(partDClaims(product('ELIQUIS')), 14847081);
  assert.equal(partDClaims(product('METFORMIN')), 2345678, 'one of its two NDCs joins Part D');
  assert.equal(partDClaims(product('ACETAMINOPHEN')), null);
  // An unlinked row (part_d without its table fields) has no claims to read.
  const unlinked = groupProducts(FIXTURE.rows).find((p) => p.name.startsWith('ELIQUIS'));
  assert.equal(partDClaims(unlinked), null);
});

test('related: same class, then more Part D claims, then name; siblings left out; one product per drug', () => {
  const C = ['Fixture Class [EPC]'];
  const me = make('FIXTUPRAZOLE 5 MG TABLET', { np: 'fixtuprazole', classes: C, claims: 10 });
  const myBrand = make('FIXTURE BRAND 5 MG TABLET', { np: 'fixtuprazole', classes: C, claims: 10 });
  const a5 = make('ALPHAZOLE 5 MG TABLET', { np: 'alphazole', classes: C, claims: 500 });
  const a10 = make('ALPHAZOLE 10 MG TABLET', { np: 'alphazole', classes: C, claims: 500 });
  const aSol = make('ALPHAZOLE 1 MG/ML SOLN', { np: 'alphazole', classes: C, claims: 500, form: 'SOLUTION' });
  const beta = make('BETAZOLE 5 MG TABLET', { np: 'betazole', classes: C, claims: 900 });
  const gamma = make('GAMMAZOLE 5 MG TABLET', { np: 'gammazole', classes: C });
  const delta = make('DELTAZOLE 5 MG TABLET', { np: 'deltazole', classes: C });
  const twoClasses = make('ZETAZOLE 5 MG TABLET', { np: 'zetazole', classes: [...C, 'Second Class [EPC]'] });
  const noId = make('FIXTURE UNLISTED 5 MG');
  noId.rows[0].identity = { pharm_classes: C }; // a class but no nonproprietary name: its own entry
  const elsewhere = make('OTHERCLASS 5 MG TABLET', { np: 'otherclass', classes: ['Unrelated [EPC]'], claims: 99999 });
  me.rows[0].identity.pharm_classes = [...C, 'Second Class [EPC]'];
  const all = [me, myBrand, a5, a10, aSol, beta, gamma, delta, twoClasses, noId, elsewhere];
  const idx = classIndex(all);
  const r = related(me, all, idx);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r[0]) && Object.isFrozen(r[0].classes));
  assert.deepEqual(
    r.map((x) => [x.product.name, x.classes.length, x.claims]),
    [
      ['ZETAZOLE 5 MG TABLET', 2, null], // shares both classes
      ['BETAZOLE 5 MG TABLET', 1, 900],
      ['ALPHAZOLE 10 MG TABLET', 1, 500], // one alphazole: same form as mine, then first by name
      ['DELTAZOLE 5 MG TABLET', 1, null],
      ['FIXTURE UNLISTED 5 MG', 1, null],
    ],
  );
  assert.deepEqual(r[0].classes, ['Fixture Class [EPC]', 'Second Class [EPC]']);
  assert.ok(!r.some((x) => x.product === myBrand), 'a sibling is linked separately, not as related');
  assert.ok(!r.some((x) => x.product === me));
  // n
  assert.deepEqual(related(me, all, idx, 2).map((x) => x.product.name), ['ZETAZOLE 5 MG TABLET', 'BETAZOLE 5 MG TABLET']);
  assert.equal(related(me, all, idx, 100).length, 6);
  assert.deepEqual(related(me, all, idx, 0), []);
  for (const bad of [-1, 1.5, '5', NaN]) assert.throws(() => related(me, all, idx, bad), RangeError, String(bad));
  assert.throws(() => related(me, all, {}), TypeError);
  // Deterministic: input order does not matter.
  const shuffled = [...all].reverse();
  assert.deepEqual(
    related(me, shuffled, classIndex(shuffled)).map((x) => x.product.name),
    r.map((x) => x.product.name),
  );
  // A product with no EPC class has no related products.
  assert.deepEqual(related(make('FIXTURE NOCLASS', { np: 'n' }), all, idx), []);
});

test('related: candidates that share a nonproprietary name through another are one drug', () => {
  const C = ['Fixture Class [EPC]'];
  const me = make('MINE 1 MG TABLET', { np: 'mine', classes: C });
  // "omega" and "omega sodium" are joined by a product that lists both.
  const o1 = make('OMEGA 1 MG TABLET', { np: 'omega', classes: C, claims: 5 });
  const o2 = { name: 'OMEGA SODIUM 2 MG TABLET', rows: [make('x', { np: 'omega', classes: C, claims: 5 }).rows[0], make('x', { np: 'omega sodium', classes: C, claims: 5 }).rows[0]] };
  const o3 = make('OMEGA SODIUM 3 MG CAPSULE', { np: 'omega sodium', classes: C, claims: 5, form: 'CAPSULE' });
  const all = [me, o3, o2, o1];
  assert.deepEqual(related(me, all, classIndex(all)).map((x) => x.product.name), ['OMEGA 1 MG TABLET']);
});

test('related: on the fixture, products in classes of their own have nothing related', () => {
  const idx = classIndex(PRODUCTS);
  for (const p of PRODUCTS) assert.deepEqual(related(p, PRODUCTS, idx), [], p.name);
});

// Made-up NADAC records for classStanding (fixture values, not real prices): only what it reads.
function priced(name, values, per = 'EA') {
  return {
    name,
    rows: values.map((value, i) => ({ ndc: `9009900000${i}`, name, nadac: { value, kind: 'usd', state: 'filed', per, effective_date: '2026-09-23', source_file: 'fixture-nadac.csv' } })),
  };
}

test('classStanding: the product’s middle NADAC among the class’s others, by real filed records', () => {
  const me = priced('MINE 10 MG TABLET', [0.3, 0.1, 0.2, 0.4]); // lower middle of four: 0.2
  const others = [priced('A', [0.05]), priced('B', [0.2]), priced('C', [0.5, 0.9]), priced('D', [1.5]), priced('E', [3]), priced('F', [0.01], 'ML')];
  const cls = [me, ...others];
  const st = classStanding(me, cls);
  assert.equal(st.unit, 'EA');
  assert.equal(st.mine.value, 0.2, 'the lower middle of its own NDCs, never an average of two');
  assert.equal(st.mineNdcs, 4);
  assert.equal(st.others, 5, 'only products priced per the same unit');
  assert.deepEqual([st.lower, st.same, st.higher], [1, 1, 3]);
  // Others' middles sorted: 0.05 (A), 0.2 (B), 0.5 (C, lower middle of 0.5 and 0.9), 1.5, 3: the middle is C's 0.5.
  assert.equal(st.middle.value, 0.5);
  assert.equal(st.middleName, 'C');
  assert.equal(st.middle, others[2].rows[0].nadac, 'the record itself, with its state and source');
  assert.ok(Object.isFrozen(st));
  // Too few others in the unit, or NDCs priced per different units: no comparison.
  assert.equal(classStanding(me, [me, others[0], others[1]]), null);
  assert.equal(CLASS_STANDING_MIN, 3);
  const mixed = { name: 'MIXED', rows: [...priced('MIXED', [1]).rows, ...priced('MIXED', [2], 'ML').rows] };
  assert.equal(classStanding(mixed, [mixed, ...others]), null);
  // Input order does not matter.
  assert.deepEqual(classStanding(me, [...cls].reverse()), st);
  assert.throws(() => classStanding(me, new Map()), TypeError);
  assert.ok(SIBLING_LIMIT >= 12);
});

test('classStanding: on the real class index, the counts add up and the middle is a class member’s record', () => {
  const idx = classIndex(PRODUCTS);
  for (const [key, list] of idx) {
    for (const p of list) {
      const st = classStanding(p, list);
      if (!st) continue;
      assert.equal(st.lower + st.same + st.higher, st.others, `${p.name} in ${key}`);
      assert.ok(list.some((q) => q.name === st.middleName && q.rows.some((r) => r.nadac === st.middle)), `${p.name}: middle from ${st.middleName}`);
    }
  }
});

test('related.js is DOM-free and follows the bundler conventions', () => {
  const src = readFileSync(new URL('../src/core/related.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(window|document|fetch|Date\.now|localStorage)\b/);
  assert.doesNotMatch(src, /export default|export \{/);
  for (const line of src.split('\n').filter((l) => l.startsWith('import'))) assert.match(line, /^import \{ [\w, ]+ \} from '\.\/[\w-]+\.js';$/);
  const slug = readFileSync(new URL('../src/core/slug.js', import.meta.url), 'utf8');
  assert.doesNotMatch(slug, /\b(window|document|fetch|Date\.now|localStorage)\b/);
  assert.doesNotMatch(slug, /export default|export \{/);
});

// ---------------------------------------------------------------- N1: the generic on file (decision 84)

// The fixture's ELIQUIS (class B, CMS's corresponding generic NADAC 0.81234 per EA on its row) and
// made-up generic siblings cloned from it: an APIXABAN row is the fixture ELIQUIS row with another
// NDC, rate class G and its own NADAC. Fixture data, not real drugs or prices.
const ELIQUIS = product('ELIQUIS');
function apixaban(name, values, { per = 'EA', form, strength } = {}) {
  const rows = values.map((v, i) => {
    const r = JSON.parse(JSON.stringify(ELIQUIS.rows[0]));
    r.ndc = `9000300${String(40 + i).padStart(2, '0')}01`;
    r.name = name;
    r.rate_class = 'G';
    r.nadac = { ...r.nadac, value: v, per };
    r.unit = per;
    delete r.generic_nadac;
    r.mfp = null;
    r.part_d = null;
    r.identity = { ...r.identity, package_ndc: r.ndc, proprietary_name: 'apixaban', ...(form ? { dosage_form: form } : {}), ...(strength ? { strength } : {}) };
    return r;
  });
  return { name, rows };
}
const cardOf = (p, sibs, qty, placeholder = false) => {
  const s = summarizeProduct(p.rows, qty);
  return genericOption(p, sibs, qty, { vars: s.quantity.vars, words: s.unit_words, placeholder });
};

test('exactGenericSiblings moved to related.js; drug pages still export it', () => {
  assert.equal(fromDrugPages, exactGenericSiblings);
  const sib = apixaban('APIXABAN 5 MG TABLET', [0.8]);
  assert.deepEqual(names(exactGenericSiblings(ELIQUIS, [ELIQUIS, sib])), ['APIXABAN 5 MG TABLET']);
  // Another strength, release form or device is not the generic (H1).
  assert.deepEqual(exactGenericSiblings(ELIQUIS, [apixaban('APIXABAN 2.5 MG TABLET', [0.8], { strength: '2.5 mg/1' })]), []);
  assert.deepEqual(exactGenericSiblings(ELIQUIS, [apixaban('APIXABAN ER 5 MG TABLET', [0.8])]), []);
  assert.deepEqual(exactGenericSiblings(ELIQUIS, [apixaban('APIXABAN 5 MG TABLET', [0.8], { form: 'TABLET, EXTENDED RELEASE' })]), []);
  // A coating is set aside: "TABLET" matches "TABLET, FILM COATED".
  assert.equal(exactGenericSiblings(ELIQUIS, [apixaban('APIXABAN 5 MG TABLET', [0.8], { form: 'TABLET' })]).length, 1);
  assert.ok(cmpNatural('A 2 MG', 'A 10 MG') < 0);
});

test('genericOption, class A: an exact generic whose NADAC prices span CMS’s figure is linked', () => {
  const sib = apixaban('APIXABAN 5 MG TABLET', [0.8, 0.85]);
  const g = cardOf(ELIQUIS, [ELIQUIS, sib], 60);
  assert.equal(g.kind, 'linked');
  assert.equal(g.sibling, sib);
  assert.equal(g.lead, 'Generic, a different product: APIXABAN 5 MG TABLET.');
  assert.equal(g.why, null);
  // The figure is CMS's own, on the brand's row, for the card's quantity, under F1's label: 60 × 0.81234.
  assert.equal(g.amount, formatMoney(60 * 0.81234));
  assert.equal(g.figure, `${say('label.nadac')} $48.74 for ${summarizeProduct(ELIQUIS.rows, 60).quantity.vars.qty_phrase}`);
  assert.equal(g.state, 'filed');
  assert.equal(g.ask, 'Ask your pharmacist or prescriber; do not switch on your own.');
  // The brand's lowest NADAC over the generic's highest: derived, both filed in the same file and unit.
  assert.equal(g.gap.kind, 'ratio');
  assert.equal(g.gap.state, 'derived');
  assert.equal(g.gap.source_url, 'methodology.html#generic-gap');
  assert.equal(g.gap_line, 'In this file the brand\'s lowest average invoice price is 12.2 times the generic\'s highest.');
  assert.deepEqual(g.gap_inputs.map((i) => i.label), ['NADAC', 'Corresponding generic NADAC']);
  assert.equal(g.brand_lower, false);
  assert.equal(g.lower_line, null);
});

test('genericOption, the order: most NDCs first, then by name', () => {
  const one = apixaban('APIXABAN 5 MG TABLET', [0.81234]);
  const two = apixaban('APIXABAN 5 MG TABLET (B)', [0.8, 0.9]);
  assert.equal(cardOf(ELIQUIS, [one, two], 30).sibling, two);
  const a = apixaban('APIXABAN 5 MG TABLET X', [0.81234]);
  const b = apixaban('APIXABAN 5 MG TABLET', [0.81234]);
  assert.equal(cardOf(ELIQUIS, [a, b], 30).sibling, b);
});

test('genericOption, class B: CMS files a figure and no product fits, so no link, and it says why', () => {
  for (const sibs of [
    [],
    [apixaban('APIXABAN 5 MG TABLET', [0.9, 1.1])], // its NADAC prices do not span 0.81234
    [apixaban('APIXABAN 5 MG TABLET', [0.81234], { per: 'ML' })], // another unit
    [apixaban('APIXABAN 2.5 MG TABLET', [0.81234], { strength: '2.5 mg/1' })], // not exact
  ]) {
    const g = cardOf(ELIQUIS, sibs, 30);
    assert.equal(g.kind, 'filed');
    assert.equal(g.sibling, null);
    assert.equal(g.lead, 'Generic, a different product.');
    assert.equal(g.why, "CMS lists a corresponding generic on this product's row. We could not match it to one product in the file.");
    assert.match(g.figure, /^Average invoice price \(NADAC\) \$24\.37 for 30 tablets$/);
  }
});

test('genericOption, class C and no row: a sibling alone is never a generic claim; G and B-BIO get no row', () => {
  const bare = { name: ELIQUIS.name, rows: ELIQUIS.rows.map((r) => ({ ...r, generic_nadac: null })) };
  let asked = 0;
  const lazy = () => {
    asked += 1;
    return [apixaban('APIXABAN 5 MG TABLET', [0.81234])];
  };
  const g = cardOf(bare, lazy, 30);
  assert.equal(g.kind, 'none');
  assert.equal(g.text, 'The NADAC file of 2026-10-14 lists no corresponding generic for this product. That does not prove none exists.');
  assert.equal(asked, 0, 'no sibling is looked up without CMS’s figure');
  assert.equal(cardOf(product('SERTRALINE'), lazy, 30), null, 'a generic (G) gets no row');
  assert.equal(cardOf(product('FIXTUMAB'), lazy, 1), null, 'a biologic (B-BIO) gets no row, and never the word generic');
  // Even with CMS's figure on a B-BIO row, the word generic is never written for it.
  const bio = { name: 'FIXTUMAB X', rows: [{ ...product('FIXTUMAB').rows[0], generic_nadac: ELIQUIS.rows[0].generic_nadac }, ELIQUIS.rows[0]] };
  assert.equal(genericOnFile(bio.rows, 1), null);
  assert.equal(asked, 0);
  assert.throws(() => genericOption(ELIQUIS, null, 30), TypeError);
});

test('genericOption: the brand lower than its generic, a range of filed values, units that differ, a placeholder', () => {
  const sib = [apixaban('APIXABAN 5 MG TABLET', [0.5, 1])];
  const low = { name: ELIQUIS.name, rows: [{ ...ELIQUIS.rows[0], nadac: { ...ELIQUIS.rows[0].nadac, value: 0.5 } }] };
  const g = cardOf(low, sib, 30);
  assert.equal(g.brand_lower, true);
  assert.equal(g.lower_line, "In this file the brand's average invoice price is lower than the generic's.");
  assert.equal(g.gap, null);
  // Two filed values: a range, both ends from CMS.
  const two = { name: ELIQUIS.name, rows: [ELIQUIS.rows[0], { ...ELIQUIS.rows[0], ndc: '90003000322', generic_nadac: { ...ELIQUIS.rows[0].generic_nadac, value: 0.9 } }] };
  const r = cardOf(two, sib, 30);
  assert.equal(r.kind, 'linked');
  assert.equal(r.amount, '$24.37 – $27.00');
  // CMS's figures per different units: no total, the per-unit prices.
  const mixed = { name: ELIQUIS.name, rows: [ELIQUIS.rows[0], { ...ELIQUIS.rows[0], ndc: '90003000323', generic_nadac: { ...ELIQUIS.rows[0].generic_nadac, per: 'ML' } }] };
  const m = genericOnFile(mixed.rows, 30, {});
  assert.equal(m.pack.missing, true);
  assert.equal(m.unit, null);
  assert.equal(m.gap, null);
  assert.equal(m.figure, `Average invoice price (NADAC) $0.81234 per each; $0.81234 per mL`, "the card’s own unit words (unitWords)");
  // No multiple on a placeholder quantity (decision 63).
  assert.equal(cardOf(ELIQUIS, sib, 1, true).gap, null);
  // genericGap divides only like units.
  assert.equal(genericGap(ELIQUIS.rows[0].nadac, { ...ELIQUIS.rows[0].generic_nadac, per: 'ML' }).missing, true);
});

// The final stage 3 review (decision 89): the two guards the real data does not reach yet.
test('genericOption: every filed value must fit the sibling’s span, and every sibling row must be rated G', () => {
  // Two filed values, 0.81234 and 0.95; a sibling spanning 0.80 to 0.90 covers only one: no link.
  const two = { name: ELIQUIS.name, rows: [ELIQUIS.rows[0], { ...ELIQUIS.rows[0], ndc: '90003000324', generic_nadac: { ...ELIQUIS.rows[0].generic_nadac, value: 0.95 } }] };
  const part = cardOf(two, [apixaban('APIXABAN 5 MG TABLET', [0.8, 0.9])], 30);
  assert.equal(part.kind, 'filed');
  assert.equal(part.sibling, null);
  assert.equal(cardOf(two, [apixaban('APIXABAN 5 MG TABLET', [0.8, 0.96])], 30).kind, 'linked', 'a span that covers both links');
  // A sibling with one row rated B is partly a brand: never the generic.
  const mixed = apixaban('APIXABAN 5 MG TABLET', [0.8, 0.85]);
  mixed.rows[1].rate_class = 'B';
  assert.deepEqual(exactGenericSiblings(ELIQUIS, [mixed]), []);
  assert.equal(cardOf(ELIQUIS, [mixed], 30).kind, 'filed');
  // cmpNatural keeps its part-count term: numbers equal by value but written apart ("1", "01") fall to it.
  assert.ok(cmpNatural('A1B', 'A01B2') < 0, 'fewer parts first, where the text alone would put it after');
});

// SITE-21 (decision 97): NADAC writes thousands with a comma. "1,000" read as 1 then ",000" put
// ACETAMINOPHEN 1,000 MG before ACETAMINOPHEN 500 MG, and CREON 3,000 among the 3s.
test('cmpNatural reads a number written with thousands commas as one number', () => {
  const order = (xs) => [...xs].sort(cmpNatural);
  assert.deepEqual(order(['AMINOCAPROIC ACID 1,000 MG TAB', 'AMINOCAPROIC ACID 500 MG TABLET']), ['AMINOCAPROIC ACID 500 MG TABLET', 'AMINOCAPROIC ACID 1,000 MG TAB']);
  assert.deepEqual(order(['CREON DR 36,000 UNIT CAPSULE', 'CREON DR 3,000 UNIT CAPSULE', 'CREON DR 12,000 UNIT CAPSULE', 'CREON DR 6,000 UNIT CAPSULE']), [
    'CREON DR 3,000 UNIT CAPSULE',
    'CREON DR 6,000 UNIT CAPSULE',
    'CREON DR 12,000 UNIT CAPSULE',
    'CREON DR 36,000 UNIT CAPSULE',
  ]);
  assert.ok(cmpNatural('CHORIONIC GONAD 10,000 UNIT VL', 'CHORIONIC GONAD 5,000 UNIT VL') > 0);
  assert.ok(cmpNatural('AMOX-CLAV ER 1,000-62.5 MG TAB', 'AMOX-CLAV 875-125 MG TABLET') > 0, 'the text before the number decides first');
  // Equal by value, written two ways: the exact text decides, so the order never depends on input order.
  assert.ok(cmpNatural('X 1,000 MG', 'X 1000 MG') < 0 && cmpNatural('X 1000 MG', 'X 1,000 MG') > 0);
  // A comma that is not a thousands separator stays text: "1,5" is 1, a comma, then 5.
  assert.ok(cmpNatural('A 1,5 B', 'A 1 B') > 0);
  assert.ok(cmpNatural('A 2 MG', 'A 1,000 MG') < 0);
});

// Review: a value that breaks the record contract (a hostile source_url, say) threw, and the card
// fell back to "That link could not be opened". It is never a figure; the valid ones still are.
test('genericOnFile: an invalid value is left out, and with none valid the row claims nothing', () => {
  const hostile = (r) => ({ ...r, generic_nadac: r.generic_nadac && { ...r.generic_nadac, source_url: 'javascript:window.__xss=1' } });
  const allBad = ELIQUIS.rows.map(hostile);
  assert.equal(genericOnFile(allBad, 30), null);
  assert.equal(cardOf({ name: ELIQUIS.name, rows: allBad }, () => [], 30), null);
  assert.equal(startingGeneric(allBad), null);
  const withGeneric = ELIQUIS.rows.filter((r) => r.generic_nadac);
  const mixed = [hostile({ ...withGeneric[0], ndc: '00000000001', generic_nadac: { ...withGeneric[0].generic_nadac, value: 99 } }), ...ELIQUIS.rows];
  const g = genericOnFile(mixed, 30);
  assert.equal(g.kind, 'filed');
  assert.ok(g.range.records.every((r) => r.value !== 99 && !/^javascript:/i.test(r.source_url)), 'only valid records make the figure');
  assert.equal(g.figure, genericOnFile(ELIQUIS.rows, 30).figure);
  // The brand's own invalid NADAC records count for nothing in the multiple, and never throw.
  const badNadac = (r) => ({ ...r, nadac: { ...r.nadac, source_url: 'javascript:window.__xss=1' } });
  const noBrand = genericOnFile(ELIQUIS.rows.map(badNadac), 30);
  assert.equal(noBrand.kind, 'filed');
  assert.equal(noBrand.gap, null);
  assert.equal(noBrand.brand_lower, false);
  const sib = apixaban('APIXABAN 5 MG TABLET', [0.81234]);
  assert.equal(cardOf(ELIQUIS, [sib], 30).kind, 'linked');
  const badSib = { ...sib, rows: sib.rows.map(badNadac) };
  assert.equal(cardOf(ELIQUIS, [badSib], 30).kind, 'filed', 'a sibling whose NADAC records are invalid is not linked');
});

test('startingGeneric: a brand result’s second line is its card’s figure at the opening quantity', () => {
  assert.deepEqual({ ...startingGeneric(ELIQUIS.rows) }, { text: 'Generic, a different product: $24.37 for 30 tablets', state: 'filed' });
  assert.equal(startingGeneric(product('SERTRALINE').rows), null);
  assert.equal(startingGeneric(ELIQUIS.rows.map((r) => ({ ...r, generic_nadac: null }))), null);
});
