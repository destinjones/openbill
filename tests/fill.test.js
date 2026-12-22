// N4 (decision 94): Medicaid's average fill. The rule medicaid-fill in src/core/rules.js divides the
// units state Medicaid programs reimbursed for a product by its prescriptions, over four quarters of
// CMS State Drug Utilization Data's national rows, in NADAC's unit; and refuses a fill whose units
// are not NADAC's: a rebate program unit type that disagrees, a fill under half of FDA's smallest
// package or over the ceiling, or dollars that stand far from NADAC's price for the same units.
// On the fixture (made-up counts on the fixture's rows) and on the real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import {
  RULES,
  MDRP_UNIT_FOR,
  FILL_MIN_PRESCRIPTIONS,
  FILL_AGREE_SHARE,
  FILL_FLOOR_SHARE,
  FILL_CEILING_PACKAGES,
  FILL_CEILING_UNITS,
  FILL_DOLLARS_BELOW,
  FILL_DOLLARS_ABOVE,
  FILL_FEE_ALLOWANCE,
  FILL_TYPE_FACTOR,
  medicaidFill,
  medicaidFillInputs,
  fillInputRecords,
  formatFillAmount,
  defaultQuantity,
  summarizeProduct,
  paidComparison,
  packageStart,
} from '../src/core/rules.js';
import { say } from '../src/core/words.js';
import { validateRecord } from '../src/core/provenance.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const LINKED = linkRows(FIXTURE);
const clone = (x) => JSON.parse(JSON.stringify(x));
const fixtureRow = (name) => clone(LINKED.find((r) => r.name === name));

// A filed State Drug Utilization Data record, as tools/build_drugs.py writes one.
const SDUD = Object.freeze({
  source_name: 'CMS State Drug Utilization Data',
  source_url: 'https://data.medicaid.gov/dataset/2957a7f9-9a15-453e-9afd-3bbdcbac8fd3',
  source_file: 'sdud-national-2025q3-2026q2.csv',
  effective_date: '2025-07-01',
  retrieved_date: '2026-12-09',
  as_of_date: '2026-11-24',
});
const PERIOD = '2025-07-01/2026-06-30';
function filed(value, kind, reason, per) {
  const r = { value, kind, state: 'filed', reason, ...SDUD };
  if (per) r.per = per;
  r.period = PERIOD;
  return r;
}
/** A row's medicaid_use: units in the one unit type given, prescriptions, and the amount reimbursed. */
function use(units, prescriptions, types, paid) {
  const m = {};
  if (units) m.units = filed(units, 'quantity', 'Units Reimbursed, summed.', types.length === 1 ? types[0] : null);
  if (prescriptions) m.prescriptions = filed(prescriptions, 'count', 'Number of Prescriptions, summed.', 'prescription');
  if (paid) m.reimbursed = filed(paid, 'usd', 'Total Amount Reimbursed, summed.');
  m.unit_types = types;
  m.suppressed_rows = 0;
  return m;
}
const withUse = (row, m, ndc) => ({ ...row, ndc: ndc || row.ndc, medicaid_use: m });

// HEPARIN 5,000 UNIT/ML VIAL: priced per ML at $1.25, with no FDA record, so it starts at a
// placeholder; AMOXICILLIN 400 MG/5 ML SUSP: per ML at $0.02, FDA lists a 50 mL bottle.
const HEPARIN = fixtureRow('HEPARIN 5,000 UNIT/ML VIAL');
const AMOX = fixtureRow('AMOXICILLIN 400 MG/5 ML SUSP');
const METFORMIN = fixtureRow('METFORMIN HCL 500 MG TABLET');
// A product priced per EA that is not an oral solid (a kit), for the floor of half of one EA.
const KIT = { ...clone(METFORMIN), name: 'FIXTUKIT KIT', identity: { ...clone(METFORMIN.identity), dosage_form: 'KIT', route: 'SUBCUTANEOUS', package_description: '1 KIT in 1 CARTON (90001-0001-01)' } };
// 1,164.25 mL over 100 prescriptions; NADAC's price for them is 1,164.25 × $1.25 = $1,455.3125.
const HEP_USE = () => use(1164.25, 100, ['ML'], 1900);

test('medicaid-fill is one of the page’s rules, after the starting quantity', () => {
  const ids = RULES.map((r) => r.id);
  assert.equal(ids.indexOf('medicaid-fill'), ids.indexOf('default-quantity') + 1);
  const r = RULES.find((x) => x.id === 'medicaid-fill');
  assert.equal(r.title, say('method.rule.fill.title'));
  assert.match(r.formula, /units reimbursed ÷ prescriptions/);
  assert.match(r.formula, /under a quarter of NADAC's price for the same units/);
  assert.match(r.formula, /over 20 times it/);
  assert.deepEqual([FILL_MIN_PRESCRIPTIONS, FILL_AGREE_SHARE, FILL_FLOOR_SHARE, FILL_CEILING_PACKAGES, { ...FILL_CEILING_UNITS }], [11, 0.9, 0.5, 10, { EA: 1000, ML: 5000, GM: 1000 }]);
  // The words say "a quarter" and "20 times": the constants are those.
  assert.deepEqual([FILL_DOLLARS_BELOW, FILL_DOLLARS_ABOVE], [4, 20]);
  assert.match(say('fill.missing.dollars_low'), /under a quarter of NADAC's price/);
  assert.match(say('fill.missing.dollars_high'), /over 20 times NADAC's price/);
  assert.deepEqual({ ...MDRP_UNIT_FOR }, { TAB: 'EA', CAP: 'EA', TDP: 'EA', SUP: 'EA', EA: 'EA', ML: 'ML', GM: 'GM' });
});

test('medicaidFill: units ÷ prescriptions in NADAC’s unit, a derived record with its two filed inputs, shown to one decimal', () => {
  const f = medicaidFill([withUse(HEPARIN, HEP_USE())]);
  assert.equal(f.missing, undefined);
  assert.deepEqual([f.value, f.kind, f.state, f.per], [11.6425, 'quantity', 'derived', 'ML']);
  assert.deepEqual(validateRecord(f), []);
  const [units, rx] = fillInputRecords(f);
  assert.deepEqual([units.value, units.per, units.state, rx.value, rx.per], [1164.25, 'ML', 'filed', 100, 'prescription']);
  assert.equal(units.reason, 'Units Reimbursed, summed over the national (State XX) rows of this product’s NDC in the period, in NADAC’s unit.');
  assert.equal(formatFillAmount(f.value, 'ML'), '11.6 mL');
  assert.equal(formatFillAmount(159.13359, 'ML'), '159.1 mL');
  assert.equal(formatFillAmount(11.649648, 'GM'), '11.6 g');
  assert.equal(formatFillAmount(52, 'EA', 'tablets'), '52.0 tablets');
  assert.equal(formatFillAmount(26.66, 'EA'), '26.7 each');
  // The record keeps the exact quotient; only the words round.
  assert.equal(medicaidFill([withUse(HEPARIN, use(1000, 7 * 3, ['ML']))]).value, 1000 / 21);
});

test('medicaidFill: each reason there is no fill has its own code and sentence', () => {
  const code = (rows, opts) => {
    const f = medicaidFill(rows, opts);
    assert.equal(f.missing, true, JSON.stringify(f));
    return [f.code, f.reason];
  };
  assert.deepEqual(code([HEPARIN]), ['no_data', say('fill.missing.no_data')]);
  // NADAC prices the product's NDCs in two units.
  assert.deepEqual(code([withUse(HEPARIN, HEP_USE()), withUse({ ...METFORMIN, name: HEPARIN.name }, use(100, 20, ['TAB']))]), ['mixed_units', say('fill.missing.mixed_units')]);
  // Every row suppressed: no numbers at all.
  assert.deepEqual(code([withUse(HEPARIN, { unit_types: ['ML'], suppressed_rows: 3 })]), ['suppressed', say('fill.missing.suppressed')]);
  // The rebate program counts it in another unit, or in two.
  assert.deepEqual(code([withUse(HEPARIN, use(1164.25, 100, ['EA']))]), ['units_disagree', say('fill.missing.units_disagree', { unit: 'ML' })]);
  assert.equal(code([withUse(HEPARIN, use(1164.25, 100, ['EA', 'ML']))])[0], 'units_disagree');
  assert.equal(code([withUse(HEPARIN, use(1164.25, 100, ['AHF']))])[0], 'units_disagree');
  // Under 11 prescriptions.
  assert.deepEqual(code([withUse(HEPARIN, use(100, 10, ['ML']))]), ['few_prescriptions', say('fill.missing.few')]);
  assert.equal(medicaidFill([withUse(HEPARIN, use(110, 11, ['ML']))]).value, 10);
});

test('medicaidFill: NDCs in another unit are left out up to a tenth of the prescriptions, and refuse the fill past it', () => {
  const two = (rxOther) => [withUse(HEPARIN, use(1000, 90, ['ML'])), withUse(HEPARIN, use(5, rxOther, ['EA']), '90010000126')];
  const ok = medicaidFill(two(10));
  assert.equal(ok.value, 1000 / 90, '10 of 100 prescriptions disagree: left out');
  assert.equal(fillInputRecords(ok)[0].reason, 'Units Reimbursed, summed over the national (State XX) rows of 1 of this product’s 2 NDCs with Medicaid prescriptions (the others are counted in a different unit) in the period, in NADAC’s unit.');
  assert.equal(medicaidFill(two(11)).code, 'units_disagree', '11 of 101 is more than a tenth');
  // Two NDCs that agree add up, exactly.
  const both = medicaidFill([withUse(HEPARIN, use(1000.125, 90, ['ML'])), withUse(HEPARIN, use(0.375, 10, ['ML']), '90010000126')]);
  assert.equal(both.value, 1000.5 / 100);
});

test('medicaidFill: under half of FDA’s smallest package, over ten of its largest, or over the cap in NADAC’s unit, the units are not NADAC’s', () => {
  // AMOXICILLIN 400 MG/5 ML SUSP: FDA lists 50 mL.
  const amox = (units) => medicaidFill([withUse(AMOX, use(units, 100, ['ML']))]);
  assert.deepEqual([amox(2499).code, amox(2499).reason], ['below_package', say('fill.missing.below_package', { fill: '25.0 mL', smallest: '50.0 mL' })]);
  assert.equal(amox(2500).value, 25);
  assert.equal(amox(50000).value, 500);
  assert.deepEqual([amox(50001).code, amox(50001).reason], ['above_ceiling', say('fill.missing.above_ceiling', { fill: '500.0 mL', times: 10, largest: '50.0 mL' })]);
  // No FDA package: the cap per unit.
  assert.equal(medicaidFill([withUse(HEPARIN, use(500000, 100, ['ML']), null)]).value, 5000);
  assert.deepEqual(medicaidFill([withUse(HEPARIN, use(500100, 100, ['ML']))]).code, 'above_ceiling');
  assert.equal(medicaidFill([withUse(HEPARIN, use(4, 100, ['ML']))]).code, 'below_package', 'under 0.1 mL a prescription');
  assert.equal(medicaidFill([withUse(HEPARIN, use(4, 100, ['ML']))]).reason, say('fill.missing.under_tenth', { unit: 'ML' }));
  // Per EA the smallest package is one EA: under half of one is refused; and over 1,000 each.
  assert.equal(medicaidFill([withUse(KIT, use(49, 100, ['EA']))]).code, 'below_package');
  assert.equal(medicaidFill([withUse(KIT, use(50, 100, ['EA']))]).value, 0.5);
  assert.equal(medicaidFill([withUse(KIT, use(100100, 100, ['EA']))]).code, 'above_ceiling');
});

test('medicaidFill: Medicaid’s dollars for the units must be within a quarter and 20 times NADAC’s price for them, less the highest state fee', () => {
  // NADAC's price for 1,164.25 mL at $1.25 is $1,455.3125: a quarter of it is $363.83.
  const hep = (paid) => medicaidFill([withUse(HEPARIN, use(1164.25, 100, ['ML'], paid))]);
  assert.deepEqual([hep(363.82).code, hep(363.82).reason], ['dollars_disagree', say('fill.missing.dollars_low')]);
  assert.equal(hep(363.83).value, 11.6425);
  // 20 times it is $29,106.25, plus $22.17 for each of 100 prescriptions: $31,323.25.
  assert.equal(hep(31323.25).value, 11.6425);
  assert.deepEqual([hep(31323.26).code, hep(31323.26).reason], ['dollars_disagree', say('fill.missing.dollars_high')]);
  // No amount reimbursed: nothing to check.
  assert.equal(hep(0).value, 11.6425);
  // Only the NDCs with an amount are compared: a second NDC with none does not lower the dollars.
  const pair = medicaidFill([withUse(HEPARIN, use(1164.25, 100, ['ML'], 1900)), withUse(HEPARIN, use(5000, 50, ['ML']), '90010000126')]);
  assert.equal(pair.value, 6164.25 / 150);
  // The page's data carries no dollars: a fill they refuse is carried as missing (build.js pageFills).
  const page = medicaidFillInputs([withUse(HEPARIN, use(1164.25, 100, ['ML'], 1900))]);
  assert.deepEqual({ ...page.dollars }, { paid: 1900, nadac: 1164.25 * 1.25, prescriptions: 100 });
});

// Decision 99 (review F6): VOQUEZNA DUAL PAK's 7.2 "each" mixed fee-for-service's 2.1 a prescription
// with managed care's 15.9, one counting packs and the other what is in them.
test('medicaidFill: fee-for-service and managed care averages over 3 times apart, each over a tenth of the prescriptions, give no fill', () => {
  assert.equal(FILL_TYPE_FACTOR, 3);
  const f = (ffsUnits, ffsRx, units = 1200, rx = 100) => medicaidFill([withUse(HEPARIN, { ...use(units, rx, ['ML']), ...(ffsRx ? { fee_for_service: [ffsUnits, ffsRx] } : {}) })]);
  // 50 of 100 prescriptions each way: 300 mL against 900, exactly 3 times, stands; a little more does not.
  assert.equal(f(300, 50).value, 12);
  assert.deepEqual([f(299, 50).code, f(299, 50).reason], ['types_disagree', say('fill.missing.types', { factor: 3 })]);
  assert.equal(f(901, 50).code, 'types_disagree', 'either way round');
  // A tenth of the prescriptions or fewer on one side cannot move the average much: it stands.
  assert.equal(f(10, 10).value, 12);
  assert.equal(f(10, 11).code, 'types_disagree');
  assert.equal(f(1190, 90).value, 12);
  assert.equal(f(1190, 89).code, 'types_disagree');
  // Managed care alone (no fee-for-service rows), or fee-for-service alone: nothing to compare.
  assert.equal(f(0, 0).value, 12);
  assert.equal(f(1200, 100).value, 12);
  // Fee-for-service rows of an NDC left out for its unit are left out here too.
  const pair = [withUse(HEPARIN, { ...use(1000, 90, ['ML']), fee_for_service: [500, 45] }), withUse(HEPARIN, { ...use(900, 9, ['EA']), fee_for_service: [900, 9] }, '90010000126')];
  assert.deepEqual({ ...medicaidFillInputs(pair).types.ffs }, { units: 500, prescriptions: 45 });
  assert.equal(medicaidFill(pair).value, 1000 / 90);
});

test('medicaidFill: an oral tablet or capsule keeps a fill under half of FDA’s smallest package (the floor is for liquids and creams)', () => {
  // 20 mL a prescription of a 50 mL bottle: under the floor of 25, unless the product is an oral solid.
  const rows = [withUse(AMOX, use(2000, 100, ['ML']))];
  assert.equal(medicaidFill(rows).code, 'below_package');
  assert.equal(medicaidFill(rows, { oralSolid: true }).value, 20);
});

test('medicaidFillInputs: the page’s medicaid_fill block reads back as the data’s, reasons rebuilt; a missing block keeps its code', () => {
  const data = medicaidFillInputs([withUse(HEPARIN, HEP_USE())]);
  const strip = ({ reason, ...rest }) => rest;
  const block = { units: strip(data.units), prescriptions: strip(data.prescriptions), ndcs: 1, of: 1 };
  const { medicaid_use, ...bare } = withUse(HEPARIN, HEP_USE());
  const page = medicaidFillInputs([{ ...bare, medicaid_fill: block }]);
  assert.deepEqual([page.units, page.prescriptions, page.unit, page.ndcs, page.of], [data.units, data.prescriptions, 'ML', 1, 1]);
  assert.equal(page.dollars, undefined);
  // Read back once per block: the same block gives the same records.
  assert.equal(medicaidFillInputs([{ ...bare, medicaid_fill: block }]), page);
  assert.equal(medicaidFill([{ ...bare, medicaid_fill: block }]).value, medicaidFill([withUse(HEPARIN, HEP_USE())]).value);
  assert.throws(() => medicaidFillInputs([{ ...bare, medicaid_fill: { ...block, ndcs: 2 } }]), /1 ≤ ndcs ≤ of/);
  assert.throws(() => medicaidFillInputs([{ ...bare, medicaid_fill: block }, { ...bare, ndc: '90010000126', medicaid_fill: block }]), /more than one row/);
  const why = medicaidFill([{ ...bare, medicaid_fill: { missing: true, code: 'dollars_disagree', reason: say('fill.missing.dollars_low') } }]);
  assert.deepEqual([why.missing, why.code, why.reason], [true, 'dollars_disagree', say('fill.missing.dollars_low')]);
});

test('defaultQuantity: a placeholder starts at Medicaid’s average fill, held; an oral solid keeps 30 and has the fill as a line', () => {
  const rows = [withUse(HEPARIN, HEP_USE())];
  const d = defaultQuantity(rows);
  assert.deepEqual([d.start, d.qty, d.held, d.placeholder, d.fill_use, d.chips[0], d.note.key], ['fill', 11.6, true, false, 'start', 11.6, 'qty.reason.fill']);
  assert.equal(d.fill_chip.text, '11.6 mL, average Medicaid fill');
  assert.equal(d.fill_chip.aria, '11.6 mL, average Medicaid fill: 11.6 mL, the average amount of one Medicaid prescription of this product');
  assert.equal(d.note.text, "This is Medicaid's average fill, not your prescription. Check your label.");
  assert.match(d.reason, /the card starts at Medicaid’s average fill for this product, 11\.6 mL: 1,164\.25 ML over 100 Medicaid prescriptions in CMS State Drug Utilization Data, 2025-07-01 to 2026-06-30\./);
  // The static pages keep the placeholder and show the fill as a second total.
  assert.deepEqual([defaultQuantity(rows, { fill: false }).start, defaultQuantity(rows, { fill: false }).qty], ['placeholder', 1]);
  // Without a fill the placeholder stays, and keeps why.
  const none = defaultQuantity([HEPARIN]);
  assert.deepEqual([none.start, none.fill.code, none.fill_use], ['placeholder', 'no_data', null]);
  // An oral solid: 30, and the fill as a line.
  const met = defaultQuantity([withUse(METFORMIN, use(5200, 100, ['TAB']))]);
  assert.deepEqual([met.start, met.qty, met.held, met.fill_use, met.fill.value], ['rule30', 30, false, 'info', 52]);
  assert.equal(say('qty.fill.info', { amount: formatFillAmount(met.fill.value, 'EA', met.unit_words.plural) }), "Medicaid's average fill for this product: 52.0 tablets");
});

test('summarizeProduct at the fill: nothing compared until the reader sets the amount, and never "this pack"', () => {
  const rows = [withUse(HEPARIN, HEP_USE())];
  const d = defaultQuantity(rows);
  const s = summarizeProduct(rows, d.qty);
  assert.deepEqual([s.quantity.start, s.quantity.held, s.quantity.placeholder, s.compare.shown], ['fill', true, false, false]);
  const paid = paidComparison(12, s);
  assert.deepEqual([paid.held, paid.diff, paid.sentence], [true, null, say('qty.fill.held')]);
  assert.doesNotMatch(JSON.stringify(s), /this pack/i);
  // Once the reader taps or types, the amount is theirs.
  const set = summarizeProduct(rows, d.qty, { set: true });
  assert.equal(set.quantity.held, false);
  assert.equal(paidComparison(12, set).held, false);
  // A static page: fillStart false, so the placeholder's own start.
  assert.equal(summarizeProduct(rows, 1, { fillStart: false }).quantity.start, 'placeholder');
});

// ---------------------------------------------------------------------------------------------
// The real data

const DATA = new URL('../data/drugs.json', import.meta.url);
const TEXT = existsSync(DATA) ? readFileSync(DATA, 'utf8') : '';
const REAL = TEXT && !TEXT.startsWith('version https://git-lfs') ? JSON.parse(TEXT) : null;
const PRODUCTS = REAL ? groupProducts(linkRows(REAL)) : [];
const byName = new Map(PRODUCTS.map((p) => [p.name, p]));
const skip = (t) => {
  if (REAL) return false;
  t.skip('data/drugs.json is not here (or is a Git LFS pointer)');
  return true;
};

test('FILL_FEE_ALLOWANCE is the highest professional dispensing fee in the data’s state fee table', (t) => {
  if (skip(t)) return;
  const fees = Object.values(REAL.medicaid_dispensing_fees).flatMap((e) => ['fee_low', 'fee_high'].filter((k) => e[k]).map((k) => e[k].value));
  assert.equal(FILL_FEE_ALLOWANCE, Math.max(...fees));
  assert.equal(REAL.medicaid_dispensing_fees.Alaska.fee_high.value, FILL_FEE_ALLOWANCE);
});

// The build test the rule answers to: every fill the page shows is worked out again here from the
// rows, and refused if its unit is not NADAC's, if it is under half of FDA's smallest package or
// over the ceiling, or if Medicaid's dollars for its units stand too far from NADAC's.
test('every fill on the real data: NADAC’s unit, not under half a package, not over the ceiling, dollars that agree', (t) => {
  if (skip(t)) return;
  let shown = 0;
  const codes = {};
  for (const p of PRODUCTS) {
    const d = defaultQuantity(p);
    if (!d.fill) continue;
    if (d.fill.missing) {
      codes[d.fill.code] = (codes[d.fill.code] || 0) + 1;
      continue;
    }
    shown += 1;
    const unit = p.rows[0].unit;
    assert.ok(p.rows.every((r) => r.unit === unit), p.name);
    const agree = p.rows.filter((r) => r.medicaid_use && r.medicaid_use.prescriptions && r.medicaid_use.units && r.medicaid_use.unit_types.length === 1 && MDRP_UNIT_FOR[r.medicaid_use.unit_types[0]] === unit);
    const all = p.rows.filter((r) => r.medicaid_use && r.medicaid_use.prescriptions);
    const rx = agree.reduce((n, r) => n + r.medicaid_use.prescriptions.value, 0);
    const units = agree.reduce((n, r) => n + Math.round(r.medicaid_use.units.value * 1000), 0) / 1000;
    assert.ok(rx >= FILL_MIN_PRESCRIPTIONS && rx >= FILL_AGREE_SHARE * all.reduce((n, r) => n + r.medicaid_use.prescriptions.value, 0), p.name);
    assert.equal(d.fill.value, units / rx, p.name);
    assert.equal(d.fill.per, unit, p.name);
    const v = d.fill.value;
    if ((unit === 'ML' || unit === 'GM') && !(d.form && d.form.oral_solid)) {
      const fda = p.rows.filter((r) => r.identity).map((r) => packageStart(r.identity.package_description)).filter((a) => a && a.unit === unit && a.amount > 0).map((a) => a.amount);
      if (fda.length) {
        assert.ok(v >= FILL_FLOOR_SHARE * Math.min(...fda), `${p.name}: ${v} under half of ${Math.min(...fda)}`);
        assert.ok(v <= FILL_CEILING_PACKAGES * Math.max(...fda), `${p.name}: ${v} over ten of ${Math.max(...fda)}`);
      }
    }
    if (unit === 'EA') assert.ok(v >= FILL_FLOOR_SHARE, p.name);
    assert.ok(v <= FILL_CEILING_UNITS[unit] && v >= 0.05, p.name);
    const paidRows = agree.filter((r) => r.medicaid_use.reimbursed);
    if (paidRows.length) {
      const paid = paidRows.reduce((n, r) => n + r.medicaid_use.reimbursed.value, 0);
      const nadac = paidRows.reduce((n, r) => n + r.medicaid_use.units.value * r.nadac.value, 0);
      const prx = paidRows.reduce((n, r) => n + r.medicaid_use.prescriptions.value, 0);
      assert.ok(paid * FILL_DOLLARS_BELOW >= nadac * (1 - 1e-9), `${p.name}: $${paid} against NADAC's $${nadac}`);
      assert.ok(paid - prx * FILL_FEE_ALLOWANCE <= nadac * FILL_DOLLARS_ABOVE * (1 + 1e-9), `${p.name}: $${paid} against NADAC's $${nadac}`);
    }
    // Decision 99: fee-for-service and managed care count it alike, where each is over a tenth of it.
    const ffs = agree.filter((r) => r.medicaid_use.fee_for_service).reduce((n, r) => [n[0] + r.medicaid_use.fee_for_service[0], n[1] + r.medicaid_use.fee_for_service[1]], [0, 0]);
    const mco = [units - ffs[0], rx - ffs[1]];
    if (ffs[1] > rx * 0.1 && mco[1] > rx * 0.1) {
      const [lo, hi] = [ffs[0] / ffs[1], mco[0] / mco[1]].sort((a, b) => a - b);
      assert.ok(hi <= lo * FILL_TYPE_FACTOR * (1 + 1e-9), `${p.name}: ${lo} against ${hi} a prescription`);
    }
  }
  assert.ok(shown > 4000, `${shown} fills`);
  // What the 2026-12-02 build refuses, by reason (decision 94; types_disagree since decision 99:
  // VOQUEZNA DUAL PAK, and NORVASC 5 MG TABLET's line).
  if (REAL.sources.nadac.as_of_date === '2026-12-02' && REAL.sources.sdud.source_file === 'sdud-national-2025q3-2026q2.csv') {
    assert.deepEqual(codes, { suppressed: 215, no_data: 118, units_disagree: 93, dollars_disagree: 24, mixed_units: 12, below_package: 8, types_disagree: 2 });
  }
});

test('the rule refuses a real product’s fill when its units, its unit type or its dollars are made wrong', (t) => {
  if (skip(t)) return;
  const albuterol = byName.get('ALBUTEROL HFA 90 MCG INHALER');
  assert.ok(albuterol);
  const rows = albuterol.rows;
  const f = medicaidFill(rows);
  assert.equal(formatFillAmount(f.value, 'GM'), '11.6 g');
  const change = (fn) => rows.map((r) => (r.medicaid_use ? fn(clone(r)) : r));
  const scaleUnits = (k) => change((r) => {
    if (r.medicaid_use.units) r.medicaid_use.units.value *= k;
    return r;
  });
  // A hundred times the units: 1,165 g, over the 1,000 g cap. (FDA lists its inhalers in actuations,
  // "200 AEROSOL, METERED in 1 CANISTER", not grams, so no package bounds it.)
  assert.equal(medicaidFill(scaleUnits(100)).code, 'above_ceiling');
  // A tenth of DICLOFENAC SODIUM 1% GEL's units: 13.2 g, under half of FDA's smallest tube (50 g).
  const gel = byName.get('DICLOFENAC SODIUM 1% GEL').rows.map((r) => {
    if (!r.medicaid_use || !r.medicaid_use.units) return r;
    const c = clone(r);
    c.medicaid_use.units.value /= 10;
    return c;
  });
  assert.deepEqual([medicaidFill(gel).code, medicaidFill(gel).reason], ['below_package', say('fill.missing.below_package', { fill: '13.2 g', smallest: '50.0 g' })]);
  // Counted per inhaler (EA) in the rebate program.
  assert.equal(medicaidFill(change((r) => ({ ...r, medicaid_use: { ...r.medicaid_use, unit_types: ['EA'] } }))).code, 'units_disagree');
  // A tenth of the dollars: under a quarter of NADAC's price for the units.
  assert.equal(medicaidFill(change((r) => {
    if (r.medicaid_use.reimbursed) r.medicaid_use.reimbursed.value /= 10;
    return r;
  })).code, 'dollars_disagree');
});

test('the four hand-checked products and the oral solid’s line, as decision 94 records them', (t) => {
  if (skip(t)) return;
  const at = (name) => {
    const p = byName.get(name);
    assert.ok(p, name);
    return { d: defaultQuantity(p), x: medicaidFillInputs(p.rows) };
  };
  if (REAL.sources.sdud.source_file !== 'sdud-national-2025q3-2026q2.csv') {
    t.diagnostic('The State Drug Utilization Data file has moved on: only the shapes are checked');
  }
  const pinned = REAL.sources.sdud.source_file === 'sdud-national-2025q3-2026q2.csv';
  const albuterol = at('ALBUTEROL HFA 90 MCG INHALER');
  assert.deepEqual([albuterol.d.start, albuterol.d.fill_chip.text], ['fill', `${formatFillAmount(albuterol.d.fill.value, 'GM')}, average Medicaid fill`]);
  if (pinned) {
    assert.deepEqual([albuterol.x.units.value, albuterol.x.prescriptions.value, albuterol.x.ndcs, albuterol.x.of], [123706027.862, 10618864, 10, 11]);
    assert.equal(albuterol.d.fill_chip.text, '11.6 g, average Medicaid fill');
  }
  const amox = at('AMOXICILLIN 400 MG/5 ML SUSP');
  assert.equal(amox.d.start, 'fill');
  if (pinned) {
    assert.deepEqual([amox.x.units.value, amox.x.prescriptions.value, amox.x.ndcs, amox.x.of], [804278366.725, 5054108, 18, 18]);
    assert.equal(amox.d.fill_chip.text, '159.1 mL, average Medicaid fill');
  }
  const diclofenac = at('DICLOFENAC SODIUM 1% GEL');
  assert.equal(diclofenac.d.start, 'fill');
  if (pinned) {
    assert.deepEqual([diclofenac.x.units.value, diclofenac.x.prescriptions.value, diclofenac.x.ndcs, diclofenac.x.of], [401778528.217, 3048998, 10, 10]);
    assert.equal(diclofenac.d.fill_chip.text, '131.8 g, average Medicaid fill');
  }
  // NADAC prices FLUTICASONE PROP 50 MCG SPRAY's NDCs in GM and in ML: no one fill.
  const fluticasone = at('FLUTICASONE PROP 50 MCG SPRAY');
  assert.deepEqual([fluticasone.d.start, fluticasone.d.fill.code], ['placeholder', 'mixed_units']);
  // An oral solid keeps 30 and says the fill on a line of its own.
  const atorva = at('ATORVASTATIN 20 MG TABLET');
  assert.deepEqual([atorva.d.start, atorva.d.qty, atorva.d.fill_use], ['rule30', 30, 'info']);
  if (pinned) assert.equal(say('qty.fill.info', { amount: formatFillAmount(atorva.d.fill.value, 'EA', atorva.d.unit_words.plural) }), "Medicaid's average fill for this product: 52.0 tablets");
});
