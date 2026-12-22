import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import {
  RULES,
  DEFAULT_EA_QUANTITY,
  DEFAULT_EA_OTHER_QUANTITY,
  QUANTITY_CHIPS,
  eaForm,
  EXTREME_HIGH,
  EXTREME_LOW,
  PART_B_SETTING_NOTE,
  PART_B_SETTING_NOTES,
  partBSettingKind,
  partBPackTotal,
  inputDates,
  isExtremeSpread,
  partDNameContext,
  nameOutlier,
  NAME_OUTLIER_FACTOR,
  labelerKey,
  distinctLabelers,
  formatSpreadMultiple,
  rangesByUnit,
  PART_D_BLANK_FLAG_NOTE,
  unitTotal,
  partBPerNadacUnit,
  partBCoinsurance,
  referencePrice,
  spread,
  spreadForRow,
  describeSpread,
  describeSpreadRange,
  freshness,
  packageAmount,
  packageStart,
  WHOLESALE_MIN_UNITS,
  defaultQuantity,
  summarizeProduct,
  PAID_MAX_USD,
  PAID_MAX_CHARS,
  PART_D_REASON_CODES,
  parsePaid,
  paidComparison,
  mfpStatus,
  mfpVsPartDText,
  MFP_CYCLES,
  workingUnitPrice,
  startingPrice,
  isPenUnderPumpCode,
  medicaidFeeMedian,
  medicaidFormula,
  packageCount,
  compareVars,
  multipleWords,
  FEW_CLAIMS,
  MEDICAID_FEE_TYPES,
  MEDICAID_FEE_TIER,
  NAME_WIDE_PRODUCT_FACTOR,
  NAME_WIDE_MAKER_FACTOR,
  TIME_GAP_FACTOR,
  nameWideTests,
  nameWide,
  timeGap,
  partDName,
  sourceName,
} from '../src/core/rules.js';
// Moved to words.js in stage 2 (one wording module).
import { HONESTY, EXTREME_HEADLINE, PAID_PRIVACY, NOT_YOUR_PRICE, say } from '../src/core/words.js';
import { validateRecord, formatValue, formatRecordPrice, unitDecimals, NEGOTIATED_PRICE_DP } from '../src/core/provenance.js';
import { SOURCE_INFO } from '../src/core/sources.js';
import { normalizeNdc } from '../src/core/ndc.js';
import { formatMoney, quantityProblem, divideMoney } from '../src/core/money.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const LINKED = linkRows(FIXTURE);
const rowsNamed = (prefix) => LINKED.filter((r) => r.name.startsWith(prefix));
const rowNamed = (prefix) => rowsNamed(prefix)[0];
const clone = (x) => JSON.parse(JSON.stringify(x));
const METFORMIN = LINKED.find((r) => r.ndc === '90001000101');
const ONDANSETRON = rowNamed('ONDANSETRON');
const TESTOSTERONE = rowNamed('TESTOSTERONE');
const HEPARIN = rowNamed('HEPARIN');
const LEVO = rowNamed('LEVOTHYROXINE');
const APAP = rowNamed('ACETAMINOPHEN');
const ELIQUIS = rowNamed('ELIQUIS');
const SERTRALINE = rowNamed('SERTRALINE');
const AMOX = rowNamed('AMOXICILLIN');
const FIXTUMAB = rowNamed('FIXTUMAB');
const FIXTULIN = rowNamed('FIXTULIN');

function records(v, out = []) {
  if (v && typeof v === 'object') {
    if ('value' in v && 'state' in v) out.push(v);
    else Object.values(v).forEach((x) => records(x, out));
  }
  return out;
}

test('the fixture is schema v5, every record in it is valid, and it is marked as fixture data', () => {
  // Schema /4 since stage 2: the ELIQUIS row carries negotiated prices, and the doc the state fee table.
  // Schema /5 since stage 4 (decision 92): made-up Part D totals under the names Eliquis and Fixtulin.
  assert.equal(FIXTURE.schema, 'openbill.drugs/5');
  assert.ok(FIXTURE.rows.some((r) => r.mfp), 'a row with negotiated prices');
  assert.ok(Object.keys(FIXTURE.medicaid_dispensing_fees).length > 50, 'the state fee table');
  assert.deepEqual(Object.keys(FIXTURE.part_d_totals), ['Eliquis', 'Fixtulin'], 'the Part D totals table');
  assert.match(FIXTURE.fixture, /not real data/);
  const all = records({ rows: FIXTURE.rows, d: FIXTURE.part_d_names, b: FIXTURE.part_b_codes, t: FIXTURE.part_d_totals });
  assert.ok(all.length >= 45, `${all.length} records`);
  for (const r of all) {
    assert.deepEqual(validateRecord(r), [], JSON.stringify(r));
    assert.match(r.reason, /Fixture data, not a real figure\./, 'every value is marked as fixture data');
    assert.match(r.source_file, /^fixture-/);
  }
  for (const row of FIXTURE.rows) {
    if (row.identity) assert.equal(normalizeNdc(row.identity.package_ndc), row.ndc, row.name);
    assert.match(row.ndc, /^900(0[1-9]|1[0-2])/, 'made-up labeler codes');
    if (row.part_d) assert.ok(FIXTURE.part_d_names[row.part_d.key], row.part_d.key);
    if (row.part_b) assert.ok(FIXTURE.part_b_codes[row.part_b.hcpcs], row.part_b.hcpcs);
  }
  // Period data is effective from the start of its period.
  for (const r of all) if (r.period) assert.equal(r.effective_date, r.period.split('/')[0], r.reason);
  // The cases the v3 rules need are all present.
  const labelers = Object.values(FIXTURE.part_b_codes).map((c) => c.labelers.length);
  assert.ok(labelers.includes(1) && labelers.some((n) => n > 1), 'single- and multi-labeler codes');
  assert.ok(Object.values(FIXTURE.part_d_names).some((e) => e.outlier === null), 'an outlier flag left blank');
  assert.ok(Object.values(FIXTURE.part_d_names).some((e) => e.outlier === true), 'an outlier');
  assert.ok(FIXTURE.rows.some((r) => r.part_d && r.part_b), 'a row with both Part D and Part B');
});

test('RULES: one entry per rule the page applies, all fields in plain words', () => {
  assert.deepEqual(
    RULES.map((r) => r.id),
    [
      'unit-total',
      'default-quantity',
      // N4 (decision 94): Medicaid's average fill, a start for what is not a tablet
      'medicaid-fill',
      'reference-price',
      'negotiated-price',
      'part-b-per-nadac-unit',
      'part-b-coinsurance',
      'spread',
      'extreme-gap',
      'name-wide-average',
      'time-gap',
      // N5 (decision 95): price over time, the same-year check and the since-January line
      'same-year',
      'since-january',
      'medicaid-fee-estimate',
      'what-you-paid',
      // N1 (decision 84): the generic row and its multiple
      'generic-gap',
      // N3 (decision 88): My list's one sum
      'list-total',
      'freshness',
    ],
  );
  for (const r of RULES) {
    for (const f of ['id', 'title', 'summary', 'formula', 'description']) assert.ok(typeof r[f] === 'string' && r[f].trim(), `${r.id}.${f}`);
    assert.match(r.id, /^[a-z0-9-]+$/);
    assert.ok(Object.isFrozen(r));
    assert.match(r.summary, /\.$/);
    assert.match(r.description, /\.$/);
  }
  assert.ok(Object.isFrozen(RULES));
});

// RULES render verbatim on methodology.html for a lay reader: every abbreviation is spelled
// out in the first rule that uses it, and the numbers in the wording come from the code.
test('RULES: abbreviations are explained where they first appear; thresholds match the code', () => {
  const terms = [
    ['NADAC', 'National Average Drug Acquisition Cost'],
    ['CMS', 'Centers for Medicare & Medicaid Services'],
    ['NDC', 'National Drug Code'],
    ['HCPCS', 'HCPCS is the coding system Medicare uses for billing'],
    ['FDA', 'Food and Drug Administration'],
    ['EA', 'each'],
    ['ML', 'milliliter'],
    ['GM', 'gram'],
  ];
  for (const [term, explanation] of terms) {
    const first = RULES.find((r) => new RegExp(`\\b${term}\\b`).test(r.description));
    assert.ok(first, term);
    assert.ok(first.description.includes(explanation), `${term} first appears in ${first.id} without "${explanation}"`);
  }
  const text = RULES.map((r) => r.description).join(' ');
  // 'labeler' left with the single-labeler rule (W05); the card's Part B line says "companies".
  for (const word of ['outlier', 'crosswalk', 'derived', 'estimated', 'Part D', 'Part B', 'negotiated price', 'Medicaid']) assert.ok(text.includes(word), word);
  assert.ok(!/\blabeler/.test(text), 'no rule needs the word labeler now');
  const byId = Object.fromEntries(RULES.map((r) => [r.id, r]));
  // The spec's wording (method.rule.freshness, method.rule.extreme), with the code's numbers.
  assert.ok(byId.freshness.description.includes(`stale after ${SOURCE_INFO.nadac.stale_after_days} days`));
  assert.ok(byId.freshness.description.includes(`out of date after ${SOURCE_INFO.nadac.out_of_date_after_days} days`));
  assert.ok(byId.freshness.description.includes(`stale ${SOURCE_INFO.asp_limits.stale_after_days} days after their quarter starts`));
  assert.ok(byId.freshness.description.includes(`stale ${SOURCE_INFO.partd.stale_after_days} days after it ends`));
  assert.equal(EXTREME_LOW, 0.2, 'the rule says "a fifth"');
  assert.ok(byId['extreme-gap'].description.includes(`${EXTREME_HIGH} times or more, or a fifth or less`));
  assert.ok(byId['default-quantity'].description.includes(`it starts at ${DEFAULT_EA_QUANTITY}`) || byId['default-quantity'].description.includes(`starts at ${DEFAULT_EA_QUANTITY},`));
  // Decision 48: the rule says which EA products start at 30 and which at 1, and the buttons each gets.
  assert.ok(byId['default-quantity'].description.includes(`starts at ${DEFAULT_EA_OTHER_QUANTITY}, with buttons for 1, 2, 3`));
  assert.ok(byId['default-quantity'].description.includes('with buttons for 30, 60, 90'));
  // FX-01, FX-02: the count in one FDA package first, 30 otherwise; a 1 nothing backs is a placeholder.
  assert.match(byId['default-quantity'].summary, /for an oral tablet or capsule priced per EA, the count in one package when every FDA-listed NDC gives the same count under 30, otherwise 30/);
  // Decision 94: anything else starts at Medicaid's average fill when it is known, else at a placeholder 1.
  assert.match(byId['default-quantity'].summary, /anything else starts at Medicaid's average fill for the product when it is known, otherwise at 1 unit, a placeholder/);
  assert.ok(byId['unit-total'].description.includes('<$0.01'));
});

test('HONESTY: the five lines verbatim from the brief, bold phrases identifiable', () => {
  assert.deepEqual(
    HONESTY.map((h) => h.markdown),
    [
      'A price is a **range to expect**, never a quote.',
      "**Medicare's price is not your price.** Say so on every screen that shows it.",
      'State which dataset and which effective date produced every figure.',
      'If a source is stale or a file is empty, show that rather than a zero.',
      "Disclaimer footer: not medical advice, no warranty, other people's data can be wrong.",
    ],
  );
  assert.equal(HONESTY[0].text, 'A price is a range to expect, never a quote.');
  assert.deepEqual(
    HONESTY[0].parts.map((p) => [p.text, p.strong]),
    [
      ['A price is a ', false],
      ['range to expect', true],
      [', never a quote.', false],
    ],
  );
  assert.deepEqual(
    HONESTY[1].parts.filter((p) => p.strong).map((p) => p.text),
    ["Medicare's price is not your price."],
  );
  for (const h of HONESTY.slice(2)) assert.ok(h.parts.every((p) => !p.strong));
  for (const h of HONESTY) assert.equal(h.parts.map((p) => p.text).join(''), h.text);
});

// Contract: "A pack total keeps the state and source fields of the unit price it scales, and its
// reason shows the multiplication ("60 × $0.01451 per EA, rounded to cents")."
test('unitTotal: keeps the unit price state and source fields; the reason shows the multiplication', () => {
  const unit = METFORMIN.nadac;
  const r = unitTotal(unit, 60);
  assert.equal(r.value, 0.87);
  assert.equal(r.kind, 'usd');
  assert.equal(r.state, 'filed');
  for (const f of ['source_name', 'source_url', 'source_file', 'effective_date', 'retrieved_date', 'as_of_date']) assert.equal(r[f], unit[f], f);
  assert.deepEqual(Object.keys(r), Object.keys(unit), 'no fields added or dropped');
  assert.equal(r.per, '60 EA');
  assert.ok(r.reason.startsWith('60 × $0.01451 per EA, rounded to cents: $0.87 (exactly $0.8706, rounded half-up). The price per unit: '), r.reason);
  assert.ok(r.reason.endsWith(unit.reason), 'the unit price reason follows');
  assert.deepEqual(validateRecord(r), []);
  assert.ok(Object.isFrozen(r));
  // An exact total says so without "exactly".
  assert.ok(unitTotal({ ...unit, value: 0.5 }, 2).reason.startsWith('2 × $0.50 per EA, rounded to cents: $1.00. The price per unit:'));
  // State and period carry over unchanged.
  assert.equal(unitTotal({ ...unit, state: 'estimated' }, 2).state, 'estimated');
  const derived = partBPerNadacUnit(FIXTUMAB);
  const d = unitTotal(derived, 4);
  assert.equal(d.state, 'derived');
  assert.equal(d.source_url, 'methodology.html#part-b-per-nadac-unit');
  assert.equal(d.period, derived.period);
  assert.equal(d.value, 605);
  assert.equal(d.per, '4 ML');
});

test('unitTotal: exact, half-up to cents', () => {
  const unit = METFORMIN.nadac;
  // Half-up at the half-cent: 4 × 0.00125 = 0.005 exactly → $0.01.
  assert.equal(unitTotal({ ...unit, value: 0.00125 }, 4).value, 0.01);
  assert.equal(unitTotal({ ...unit, value: 1.005 }, 1).value, 1.01);
  assert.equal(unitTotal({ ...unit, value: 29874.448 }, 9999).value, 298714605.55);
  assert.equal(unitTotal(unit, '2.5').per, '2.5 EA');
  assert.equal(unitTotal(unit, '2.5').value, 0.04); // 0.036275
  const { per, ...noPer } = unit;
  assert.equal(unitTotal(noPer, 3).per, undefined);
  assert.ok(!('per' in unitTotal(noPer, 3)), 'optional fields stay absent');
});

// Contract: "A non-zero total under half a cent shows as `<$0.01`."
test('unitTotal: a total under half a cent keeps its exact value and shows as <$0.01, never $0.00', () => {
  const unit = METFORMIN.nadac;
  const t = unitTotal({ ...unit, value: 0.00125 }, 3); // 0.00375
  assert.equal(t.missing, undefined);
  assert.equal(t.value, 0.00375);
  assert.equal(formatMoney(t.value), '<$0.01');
  assert.equal(t.state, 'filed');
  assert.match(t.reason, /^3 × \$0\.00125 per EA = \$0\.00375, which is under half a cent, so it is shown as <\$0\.01 rather than rounded to \$0\.00\./);
  assert.deepEqual(validateRecord(t), []);
  assert.equal(formatMoney(unitTotal({ ...unit, value: 0.00499 }, 1).value), '<$0.01');
  assert.equal(formatMoney(unitTotal({ ...unit, value: 0.00001 }, 0.001).value), '<$0.01');
});

test('unitTotal: Missing for unusable quantities; invalid records throw', () => {
  for (const q of [0, -1, 10000, 1.2345, NaN, 'abc', '', null]) {
    const r = unitTotal(METFORMIN.nadac, q);
    assert.equal(r.missing, true, String(q));
    assert.match(r.reason, /not usable/);
  }
  assert.throws(() => unitTotal({ ...METFORMIN.nadac, value: 0 }, 2), /not a valid record/);
  assert.throws(() => unitTotal({ ...METFORMIN.nadac, kind: 'count' }, 2), /kind usd/);
  assert.throws(() => unitTotal(null, 2), /not a valid record/);
});

test('partBPerNadacUnit: reconciled unit converts exactly', () => {
  const r = partBPerNadacUnit(ONDANSETRON);
  // $0.06 per 1 MG × 4 billing units per package ÷ (2 ML × 1) = $0.12 per ML
  assert.equal(r.value, 0.12);
  assert.equal(r.state, 'derived');
  assert.equal(r.per, 'ML');
  assert.equal(r.period, '2026-10-01/2026-12-31');
  assert.equal(r.effective_date, '2026-10-01');
  assert.equal(r.source_url, 'methodology.html#part-b-per-nadac-unit');
  assert.equal(r.source_file, 'fixture-asp-payment-limits-2026q4.csv + fixture-asp-ndc-hcpcs-crosswalk-2026q4.csv');
  assert.ok(r.reason.startsWith(RULES.find((x) => x.id === 'part-b-per-nadac-unit').summary), 'opens with the rule summary');
  assert.match(r.reason, /\$0\.06 per 1 MG \(J2405\) × 4 billing units per package ÷ \(2 ML × 1\) = \$0\.12 per ML/);
  assert.match(r.reason, /payment limit, Medicare Part B \$0\.06 per 1 MG/);
  assert.match(r.reason, /package size, Medicare Part B crosswalk 2 ML/);
  // A conversion that does not divide evenly: 0.1 × 3 ÷ 7.
  const odd = clone(ONDANSETRON);
  odd.part_b.payment_limit.value = 0.1;
  odd.part_b.bill_units_per_package.value = 3;
  odd.part_b.package_size.value = 7;
  assert.equal(partBPerNadacUnit(odd).value, 0.0428571429);
  // 60.5 × 10 ÷ (4 × 1)
  assert.equal(partBPerNadacUnit(FIXTUMAB).value, 151.25);
});

test('partBPerNadacUnit: Missing with the reason when it cannot convert', () => {
  const none = partBPerNadacUnit(APAP);
  assert.equal(none.missing, true);
  // The spec's slot reason.partb.not_in_crosswalk since the stage 2 review (F-K), with the quarter
  // when the caller knows it.
  assert.equal(none.reason, "This NDC is not in Medicare Part B's NDC-to-billing-code list for the current quarter.");
  assert.equal(partBPerNadacUnit(APAP, 'Oct 1 to Dec 31, 2026').reason, "This NDC is not in Medicare Part B's NDC-to-billing-code list for Oct 1 to Dec 31, 2026.");
  const nullUnit = partBPerNadacUnit(TESTOSTERONE);
  assert.equal(nullUnit.missing, true);
  assert.match(nullUnit.reason, /package unit for J1071 could not be matched to the NADAC unit \(ML\)/);
  assert.match(partBPerNadacUnit(HEPARIN).reason, /package unit for J1644 could not be matched/);
  const mismatch = clone(HEPARIN);
  mismatch.part_b.package_unit = 'EA';
  assert.match(partBPerNadacUnit(mismatch).reason, /in EA, but NADAC prices this NDC per ML/);
  const sizeUnit = clone(ONDANSETRON);
  sizeUnit.part_b.package_size.per = 'GM';
  assert.match(partBPerNadacUnit(sizeUnit).reason, /package size in GM, not in NADAC’s unit ML/);
  const asCount = clone(ONDANSETRON);
  asCount.part_b.package_size.kind = 'count';
  assert.match(partBPerNadacUnit(asCount).reason, /no usable package size/);
  for (const key of ['payment_limit', 'bill_units_per_package', 'package_size', 'package_qty']) {
    const gone = clone(ONDANSETRON);
    delete gone.part_b[key];
    assert.equal(partBPerNadacUnit(gone).missing, true, key);
    if (key !== 'payment_limit' && key !== 'package_size') {
      const zero = clone(ONDANSETRON);
      zero.part_b[key].value = 0;
      const z = partBPerNadacUnit(zero);
      assert.equal(z.missing, true, `${key} = 0`);
      assert.match(z.reason, /no usable/);
    }
  }
  assert.equal(partBPerNadacUnit(null).missing, true);
});

test('rules refuse unlinked v3 rows instead of reporting "no Part D"', () => {
  const raw = FIXTURE.rows.find((r) => r.ndc === METFORMIN.ndc);
  assert.throws(() => referencePrice(raw), /part_d is not linked; pass the doc through linkRows\(\)/);
  const rawB = FIXTURE.rows.find((r) => r.ndc === ONDANSETRON.ndc);
  assert.throws(() => partBPerNadacUnit(rawB), /part_b is not linked/);
  assert.throws(() => summarizeProduct([raw]), /not linked/);
});

test('partBCoinsurance', () => {
  const r = partBCoinsurance(ONDANSETRON);
  assert.equal(r.value, 0.012);
  assert.equal(r.per, '1 MG');
  assert.equal(r.state, 'derived');
  assert.equal(r.source_file, 'fixture-asp-payment-limits-2026q4.csv');
  assert.equal(r.source_url, 'methodology.html#part-b-coinsurance');
  // package_unit does not matter: coinsurance is per HCPCS billing unit.
  assert.equal(partBCoinsurance(TESTOSTERONE).value, 0.02);
  const pct = clone(ONDANSETRON);
  pct.part_b.coinsurance_pct.value = 18.4;
  assert.equal(partBCoinsurance(pct).value, 0.01104);
  const zero = clone(ONDANSETRON);
  zero.part_b.coinsurance_pct.value = 0;
  assert.match(partBCoinsurance(zero).reason, /0% coinsurance/);
  const noPct = clone(ONDANSETRON);
  delete noPct.part_b.coinsurance_pct;
  assert.match(partBCoinsurance(noPct).reason, /no usable coinsurance/);
  assert.equal(partBCoinsurance(APAP).missing, true);
});

// Contract (Rules the page applies, Reference price): Part D first, else Part B, else none.
test('referencePrice: Part D first, Part B as the alternate, both reasons when neither', () => {
  const d = referencePrice(METFORMIN);
  assert.equal(d.kind, 'part_d');
  assert.equal(d.tense, 'past');
  // F1, FX-06: label.partd names the figure CMS defines, gross cost, and its data year.
  assert.equal(d.label, 'Medicare Part D gross cost, 2024');
  assert.equal(d.record, METFORMIN.part_d.avg_per_unit);
  assert.equal(d.alternate, null);
  assert.deepEqual([...d.alternates], []);
  assert.match(d.part_b_reason, /^This NDC is not in Medicare Part B's NDC-to-billing-code list for the current quarter\.$/); // reason.partb.not_in_crosswalk (stage 2 review F-K)
  assert.match(d.reason, /gross cost per EA for “Metformin Hcl”, 2024-01-01 to 2024-12-31, matched to this NDC by its generic name\./);
  // Both usable: Part D on the card, Part B in the provenance panel with the coverage setting.
  const both = referencePrice(FIXTULIN);
  assert.equal(both.kind, 'part_d');
  assert.equal(both.record.value, 5);
  assert.equal(both.alternate.kind, 'part_b');
  assert.deepEqual(both.alternates.map((a) => a.kind), ['part_b']);
  assert.equal(both.alternate.label, 'Medicare Part B payment limit');
  assert.equal(both.alternate.tense, 'present');
  assert.equal(both.alternate.record.value, 6); // 3 × 20 ÷ (10 × 1)
  assert.equal(both.alternate.record.state, 'derived');
  assert.ok(both.alternate.reason.includes(PART_B_SETTING_NOTE));
  assert.match(both.alternate.reason, /payment limit for HCPCS J1817 \(per 50 UNITS\) for 2026-10-01 to 2026-12-31, converted to dollars per ML/);
  assert.equal(both.part_b_reason, undefined);
  assert.equal(both.part_d_reason, undefined);
  // Part B when there is no Part D.
  const b = referencePrice(FIXTUMAB);
  assert.equal(b.kind, 'part_b');
  assert.equal(b.tense, 'present');
  assert.equal(b.record.value, 151.25);
  assert.equal(b.alternate, null);
  // FX-11: a row with no builder code for its missing Part D figure says only reason.fallback,
  // which is true whatever the reason (it used to be one paragraph listing every reason).
  assert.equal(b.part_d_reason, say('reason.fallback'));
  assert.ok(b.reason.includes(PART_B_SETTING_NOTE));
  assert.equal(referencePrice(ONDANSETRON).kind, 'part_b');
  // Part B present but not convertible, no Part D: missing with both reasons, Part D first.
  const t = referencePrice(TESTOSTERONE);
  assert.equal(t.missing, true);
  assert.match(t.part_b_reason, /could not be matched/);
  assert.equal(t.part_d_reason, say('reason.fallback'));
  assert.match(t.reason, /^No Medicare figure\. Part D: .+ Part B: /);
  assert.equal(referencePrice(APAP).missing, true);
});

// FX-12 (OB-15): the card's working must reproduce its total. Part D's averages carry 10 decimals;
// at 5, DESCOVY's "30 × $72.19217" came to $2,165.77 beside a total of $2,165.76.
test('workingUnitPrice: the fewest decimals, from 5 (6 for a negotiated price) up to 10, that reproduce the total', () => {
  assert.equal(workingUnitPrice('part_d', 72.192166535, 30, 2165.76), '$72.1921665');
  assert.equal(workingUnitPrice('part_d', 1.5499398, 30, 46.5), '$1.54994', 'the usual 5 when they already agree');
  assert.equal(workingUnitPrice('mfp', 4.145072, 60, 248.7), '$4.145072', 'a negotiated price keeps its 6');
  assert.equal(workingUnitPrice('part_d', 0.6561663, 30, 19.68), '$0.656166', 'like ETHAMBUTOL: 30 × $0.65617 is $19.69');
  assert.equal(workingUnitPrice('part_d', 0.00397, 1, 0.00397), '$0.00397', 'a total under half a cent, as unitTotal() keeps it');
  // Every end of the working, multiplied out, gives the total shown beside it.
  const row = clone(METFORMIN);
  row.part_d = { ...row.part_d, avg_per_unit: { ...row.part_d.avg_per_unit, value: 72.192166535 } };
  const s = summarizeProduct([row], 30, { set: true });
  assert.equal(s.reference.kind, 'part_d');
  assert.equal(formatMoney(s.reference.pack.min.value), '$2,165.76');
  assert.equal(s.reference.arith, '30 × $72.1921665 per tablet, 2024 average');
});

// FX-12 (J11): a search result showed only NADAC per unit ("NADAC $331.99085 per ML"), which a
// reader could not set against the card's total ($995.70). It now leads with that total.
test('startingPrice: a search result leads with the total its card opens with, then unit prices in the card’s words', () => {
  const metformin = groupProducts(rowsNamed('METFORMIN HCL 500 MG TABLET'))[0];
  assert.deepEqual({ ...startingPrice(metformin.rows) }, { pack: '$0.44 – $0.48 for 30 tablets', unit: 'NADAC $0.01451 to $0.016 per tablet', state: 'filed' });
  let packs = 0;
  for (const p of groupProducts(LINKED)) {
    const sp = startingPrice(p.rows);
    const s = summarizeProduct(p.rows, defaultQuantity(p).qty);
    assert.doesNotMatch(sp.unit, /per (EA|ML|GM)\b/, `${p.name}: ${sp.unit}`);
    if (s.pack.missing) {
      assert.equal(sp.pack, null, p.name);
      continue;
    }
    packs += 1;
    const lo = formatMoney(s.pack.min.value);
    const hi = formatMoney(s.pack.max.value);
    assert.equal(sp.pack, `${lo === hi ? lo : `${lo} – ${hi}`} for ${s.quantity.vars.qty_phrase}`, `${p.name}: the card's opening total`);
  }
  assert.ok(packs > 10, `${packs} products with a total`);
  assert.throws(() => startingPrice([]), /at least one row/);
});

// Decision 82: one table of negotiation cycles (it was two copies, 2026 and 2027 only), and a cycle
// missing from it loses only CMS's estimate, never the warning that the gap is no saving.
test('mfpVsPartDText: the CMS estimate of each cycle from MFP_CYCLES, 2028 included; a missing cycle loses only that sentence', () => {
  assert.deepEqual(Object.keys(MFP_CYCLES), ['2026', '2027', '2028']);
  assert.deepEqual({ ...MFP_CYCLES[2028] }, { n_cycle: 'thirteen', cms_net: '45' });
  const v = { pd_year: '2024', partd_pack: '$578.22', qty_phrase: 'the 60 tablets you set', mfp_start: '2028-01-01' };
  const with2028 = mfpVsPartDText(v, 2028);
  assert.ok(with2028.includes('CMS estimated that the thirteen 2028 negotiated prices together would have meant 45% lower net spending.'), with2028);
  assert.ok(mfpVsPartDText(v, '2026').includes('the ten 2026 negotiated prices together would have meant 22% lower net spending.'));
  assert.ok(mfpVsPartDText(v, 2027).includes('the fifteen 2027 negotiated prices together would have meant 44% lower net spending.'));
  const unknown = mfpVsPartDText(v, 2029);
  assert.ok(!/CMS estimated|\{/.test(unknown), unknown);
  assert.ok(unknown.includes('Do not read the gap between the two as a saving'), 'the warning stays');
  assert.ok(unknown.endsWith(NOT_YOUR_PRICE), 'and the honesty line');
  assert.equal(unknown, with2028.replace(' CMS estimated that the thirteen 2028 negotiated prices together would have meant 45% lower net spending.', ''));
});

// F3: the negotiated price in force on the date leads; Part D's figure moves to the alternates.
test('referencePrice and mfpStatus: the Medicare negotiated price in force on a date comes first', () => {
  assert.equal(ELIQUIS.mfp.prices.length, 2, 'linkRows passes row.mfp through');
  const live = mfpStatus(ELIQUIS, '2026-11-08');
  assert.equal(live.status, 'live');
  assert.equal(live.price.unit_price.value, 4.145072);
  assert.equal(live.next.effective_date, '2027-01-01');
  assert.equal(live.next.unit_price.value, 4.257193);
  assert.equal(live.ends, false, 'a later row follows, so the drug stays in the program');
  assert.deepEqual(live.later.map((e) => e.effective_date), ['2027-01-01'], 'later: every future price, next first');
  // A 2028 price (CMS's file of 2026-11-25) is a future price on 2026-12-02: in later, never in force.
  const y2028 = clone(ELIQUIS);
  y2028.mfp.prices = [...y2028.mfp.prices.map((e, i) => (i === 1 ? { ...e, end_date: '2027-12-31' } : e)), { ...y2028.mfp.prices[1], effective_date: '2028-01-01', end_date: null, unit_price: { ...y2028.mfp.prices[1].unit_price, value: 4.40044 } }];
  const dec2 = mfpStatus(y2028, '2026-12-02');
  assert.deepEqual([dec2.status, dec2.price.unit_price.value, dec2.next.effective_date], ['live', 4.145072, '2027-01-01']);
  assert.deepEqual(dec2.later.map((e) => [e.effective_date, e.unit_price.value]), [['2027-01-01', 4.257193], ['2028-01-01', 4.40044]]);
  assert.deepEqual([mfpStatus(y2028, '2027-12-31').price.unit_price.value, mfpStatus(y2028, '2027-12-31').next.effective_date], [4.257193, '2028-01-01']);
  assert.deepEqual([mfpStatus(y2028, '2028-01-01').price.unit_price.value, mfpStatus(y2028, '2028-01-01').next, mfpStatus(y2028, '2028-01-01').later.length], [4.40044, null, 0]);
  assert.equal(referencePrice(y2028, { date: '2026-12-02' }).record.value, 4.145072, "the 2028 price is not today's");
  const r = referencePrice(ELIQUIS, { date: '2026-11-08' });
  assert.equal(r.kind, 'mfp');
  assert.equal(r.label, 'Medicare negotiated price, 2026');
  assert.equal(r.record.value, 4.145072);
  assert.equal(r.record.state, 'filed');
  assert.deepEqual(r.alternates.map((a) => a.kind), ['part_d']);
  assert.equal(r.alternate, null);
  // Static pages judge it on the NADAC file's date (2026-10-14 in the fixture).
  assert.equal(referencePrice(ELIQUIS).kind, 'mfp');
  // The next row on its first day, and the dates around the row's ends.
  assert.equal(mfpStatus(ELIQUIS, '2027-01-01').price.unit_price.value, 4.257193);
  assert.equal(mfpStatus(ELIQUIS, '2026-12-31').price.unit_price.value, 4.145072);
  assert.equal(mfpStatus(ELIQUIS, '2025-12-31').status, 'upcoming');
  assert.equal(referencePrice(ELIQUIS, { date: '2025-12-31' }).kind, 'part_d', 'before it starts, Part D');
  // A drug leaving the program: the row in force ends 2026-12-31 and nothing follows.
  const leaving = clone(ELIQUIS);
  leaving.mfp.prices = [leaving.mfp.prices[0]];
  assert.deepEqual([mfpStatus(leaving, '2026-11-08').ends, mfpStatus(leaving, '2026-11-08').leaves], [true, '2027-01-01']);
  assert.deepEqual([live.ends, live.leaves], [false, null], 'a staying drug leaves on no date');
  // After its last day the drug has left the program (decision 82): not stale data, and no
  // negotiated price is used. It used to be 'ended' with the out-of-date chip.
  const left = mfpStatus(leaving, '2027-02-01');
  assert.deepEqual([left.status, left.price.end_date, left.leaves, left.ends], ['left', '2026-12-31', '2027-01-01', false]);
  assert.equal(referencePrice(leaving, { date: '2027-02-01' }).kind, 'part_d');
  // In any year, not only 2026 (decision 82): a 2028 leaver's 2027 price ends 2027-12-31 with
  // nothing after it (Farxiga, Januvia, Janumet, Ofev, Pomalyst in CMS's file of 2026-11-25: mfp-51).
  const leaving2028 = clone(ELIQUIS);
  leaving2028.mfp.prices = leaving2028.mfp.prices.map((e, i) => (i === 1 ? { ...e, end_date: '2027-12-31' } : e));
  assert.deepEqual([mfpStatus(leaving2028, '2026-12-02').ends, mfpStatus(leaving2028, '2026-12-02').leaves], [false, null], 'in 2026 a 2027 price follows');
  assert.deepEqual([mfpStatus(leaving2028, '2027-06-01').ends, mfpStatus(leaving2028, '2027-06-01').leaves], [true, '2028-01-01']);
  assert.deepEqual([mfpStatus(leaving2028, '2028-01-01').status, mfpStatus(leaving2028, '2028-01-01').leaves], ['left', '2028-01-01']);
  // The data was not refreshed after a price that ended on another day: 'ended', no price used.
  const stale = clone(ELIQUIS);
  stale.mfp.prices = [{ ...stale.mfp.prices[0], end_date: '2026-09-30' }];
  const ended = mfpStatus(stale, '2026-11-08');
  assert.deepEqual([ended.status, ended.price.end_date, ended.leaves], ['ended', '2026-09-30', null]);
  assert.equal(referencePrice(stale, { date: '2026-11-08' }).kind, 'part_d');
  assert.equal(mfpStatus(stale, '2026-08-01').ends, false, 'an end on another day is not the drug leaving');
  // A selection with a start date and no price in the file: 'unpriced', whatever the year (no
  // CMS deadline is built in), on any date; a row with no dated entry at all is 'none'.
  const unpriced = clone(ELIQUIS);
  unpriced.mfp.prices = [{ effective_date: '2029-01-01', end_date: null }];
  for (const d of ['2026-11-08', '2026-12-02', '2029-06-01']) assert.equal(mfpStatus(unpriced, d).status, 'unpriced', d);
  assert.deepEqual([mfpStatus(unpriced, '2026-12-02').next, [...mfpStatus(unpriced, '2026-12-02').later]], [null, []]);
  unpriced.mfp.prices = [{ effective_date: null, end_date: null }];
  assert.equal(mfpStatus(unpriced, '2026-12-02').status, 'none');
  assert.equal(mfpStatus(METFORMIN, '2026-11-08').status, 'none');
  assert.throws(() => mfpStatus(ELIQUIS, '11/08/2026'), /YYYY-MM-DD/);
});

// Owner call 15: a pen under a pump-insulin code has no Part B figure; a pump cartridge keeps it.
test('isPenUnderPumpCode: a pen under a pump-insulin code gets no Part B figure', () => {
  assert.equal(FIXTULIN.part_b.hcpcs, 'J1817');
  const desc = 'Insulin for insulin pump use';
  const pen = clone(FIXTULIN);
  pen.name = 'FIXTULIN 100 UNIT/ML KWIKPEN';
  pen.part_b.short_description = desc;
  pen.part_d = null;
  assert.equal(isPenUnderPumpCode(pen), true);
  const r = referencePrice(pen);
  assert.equal(r.missing, true);
  assert.equal(r.part_b_reason, say('reason.partb.pen_insulin'));
  const s = summarizeProduct([pen], 1, { sources: FIXTURE.sources });
  assert.deepEqual({ ...s.medicare_reason }, { key: 'reason.partb.pen_insulin', text: say('reason.partb.pen_insulin') });
  for (const name of ['FIXTULIN FLEXPEN', 'FIXTULIN PENFILL CARTRIDGE', 'FIXTULIN SOLOSTAR', 'FIXTULIN FLEXTOUCH', 'FIXTULIN CARTRIDGE']) assert.equal(isPenUnderPumpCode({ ...pen, name }), true, name);
  for (const name of ['FIXTULIN PUMPCART', 'FIXTULIN 100 UNIT/ML VIAL']) assert.equal(isPenUnderPumpCode({ ...pen, name }), false, name);
  const pump = { ...pen, name: 'FIXTULIN PUMPCART 100 UNIT/ML' };
  assert.equal(referencePrice(pump).kind, 'part_b', 'a pump cartridge keeps the Part B limit');
  assert.equal(isPenUnderPumpCode({ ...pen, part_b: { ...pen.part_b, short_description: 'Injection, fixtumab, 10 mg' } }), false, 'not a pump code');
});

test('referencePrice: the Part D tests (outlier, blank flag, unit) and falling back to Part B', () => {
  // Outlier, no Part B: missing.
  const o = referencePrice(LEVO);
  assert.equal(o.missing, true);
  assert.match(o.reason, /flags this drug’s average spending per dosage unit as an outlier/);
  // Outlier with a usable Part B: Part B, saying why not Part D.
  const out = clone(FIXTULIN);
  out.part_d.outlier = true;
  const ob = referencePrice(out);
  assert.equal(ob.kind, 'part_b');
  assert.match(ob.part_d_reason, /outlier/);
  // A blank flag (null) counts as not flagged, and the reason says the flag is blank.
  assert.equal(SERTRALINE.part_d.outlier, null);
  const blank = referencePrice(SERTRALINE);
  assert.equal(blank.kind, 'part_d');
  assert.ok(blank.reason.includes(PART_D_BLANK_FLAG_NOTE), blank.reason);
  assert.ok(!referencePrice(METFORMIN).reason.includes(PART_D_BLANK_FLAG_NOTE));
  // Unit must equal the row's unit; a missing unit is not assumed.
  const unit = clone(METFORMIN);
  unit.part_d.avg_per_unit.per = 'ML';
  assert.match(referencePrice(unit).reason, /per ML, but NADAC prices this NDC per EA/);
  const noPer = clone(METFORMIN);
  delete noPer.part_d.avg_per_unit.per;
  assert.match(referencePrice(noPer).reason, /does not say which unit it is per/);
  const unitB = clone(FIXTULIN);
  unitB.part_d.avg_per_unit.per = 'EA';
  assert.equal(referencePrice(unitB).kind, 'part_b');
  const noAvg = clone(METFORMIN);
  delete noAvg.part_d.avg_per_unit;
  assert.match(referencePrice(noAvg).reason, /no usable average/);
});

test('spread: every Part B comparison is estimated (W05); a shared code says how many companies', () => {
  const s = spreadForRow(FIXTUMAB);
  assert.equal(s.kind, 'part_b');
  assert.equal(s.record.kind, 'ratio');
  assert.equal(s.record.value, 3.025);
  // The single-labeler rule is gone: the limit is built from sales prices after discounts, plus 6%.
  assert.equal(s.record.state, 'estimated');
  assert.ok(s.record.reason.includes(say('compare.partb.basis')), s.record.reason);
  assert.equal(s.record.source_url, 'methodology.html#spread');
  assert.equal(s.record.effective_date, '2026-09-23', 'oldest input');
  assert.equal(s.sentence, "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 3.0 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.equal(s.labelers, 1);
  assert.deepEqual(validateRecord(s.record), []);
  const shared = spreadForRow(ONDANSETRON);
  assert.equal(shared.record.state, 'estimated');
  assert.equal(shared.record.value, 0.24);
  assert.equal(shared.labelers, 2);
  assert.ok(shared.record.reason.includes("Part B sets one limit for code J2405, which covers products from 2 companies. It is not this product's own price."), shared.record.reason);
  assert.equal(shared.sentence, "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 76% below the average invoice price in the NADAC file of 2026-10-14.");
  const unknown = clone(FIXTUMAB);
  delete unknown.part_b.labelers;
  assert.match(spreadForRow(unknown).record.reason, /list of labelers for HCPCS J9990 is missing/);
  assert.equal(spreadForRow(unknown).record.state, 'estimated');
  const empty = clone(FIXTUMAB);
  empty.part_b.labelers = [];
  assert.equal(spreadForRow(empty).record.state, 'estimated');
});

// Review PARTB-8: CMS writes one company several ways on one code (J0717 "UCB, INC." and
// "UCB, Inc."; Q5099 "Celltrion USA, Inc." and "Celltrion USA, INC."). That is one labeler; the
// raw spellings stay in the explanation.
test('distinctLabelers: spellings of one company count once, and are quoted', () => {
  assert.equal(labelerKey('UCB, INC.'), labelerKey('UCB, Inc.'));
  assert.equal(labelerKey('Celltrion USA, Inc.  '), labelerKey('Celltrion USA, INC.'));
  assert.equal(labelerKey('Apollo Pharmaceuticals'), labelerKey('Apollo Pharmaceuticals Inc.'));
  assert.equal(labelerKey('Preferred Pharmaceuticals Inc'), labelerKey('PREFERRED PHARMACEUTICALS, INC.'));
  assert.equal(labelerKey('Hikma Pharmaceuticals USA Inc.'), 'hikma pharmaceuticals usa');
  assert.notEqual(labelerKey('Fresenius Kabi USA, LLC'), labelerKey('Fresenius Kabi'));
  assert.notEqual(labelerKey('Pfizer Inc'), labelerKey('Pfizer Laboratories Div Pfizer Inc'));
  assert.equal(distinctLabelers(undefined), null);
  assert.deepEqual(distinctLabelers([]), []);
  const d = distinctLabelers(['UCB, INC.', 'UCB, Inc.']);
  assert.equal(d.length, 1);
  assert.deepEqual([...d[0].spellings], ['UCB, INC.', 'UCB, Inc.']);
  // Single company, two spellings: one company, so no "shared" line (every Part B comparison is
  // estimated now, W05).
  const two = clone(FIXTUMAB);
  two.part_b.labelers = [two.part_b.labelers[0].toUpperCase(), two.part_b.labelers[0]];
  const sp = spreadForRow(two);
  assert.equal(sp.record.state, 'estimated');
  assert.equal(sp.labelers, 1);
  assert.doesNotMatch(sp.record.reason, /covers products from/);
  // Several companies, one written twice: counted once, and said.
  const shared = clone(ONDANSETRON);
  shared.part_b.labelers = [...shared.part_b.labelers, shared.part_b.labelers[0].toUpperCase()];
  const r = spreadForRow(shared).record;
  assert.equal(r.state, 'estimated');
  assert.match(r.reason, /covers products from 2 companies/);
  assert.match(r.reason, /Counted once each though written more than one way/);
  assert.ok(r.reason.includes(`“${shared.part_b.labelers[0]}” and “${shared.part_b.labelers[2]}”`), r.reason);
});

// Review BOUT-5: a product far dearer than the other products CMS averages under its Part D
// name says so, with both prices, ahead of the other Part D caveats. Only that direction.
test('nameOutlier: a product 20× the others under its Part D name says so', () => {
  const cheap = (name, ndc, v) => {
    const r = clone(METFORMIN);
    r.name = name;
    r.ndc = ndc;
    r.nadac = { ...r.nadac, value: v };
    return r;
  };
  const rows = [cheap('CHEAP A', '90001000101', 0.02), cheap('CHEAP A', '90001000102', 0.03), cheap('CHEAP B', '90001000201', 0.04), cheap('DEAR', '90001000301', 0.9), cheap('DEAR', '90001000302', 1.1)];
  const ctx = partDNameContext(rows);
  assert.equal(NAME_OUTLIER_FACTOR, 20);
  const o = nameOutlier(rows[3], ctx);
  // DEAR: lower median of 0.9 and 1.1 is 0.9; the others' lower medians are 0.02 and 0.04, whose lower median is 0.02.
  assert.equal(o.mine, 0.9);
  assert.equal(o.others, 0.02);
  assert.equal(o.ratio, 45);
  assert.equal(o.products, 2);
  assert.match(o.text, /^This product’s middle NADAC price, \$0\.90 per EA, is 45\.0× the middle NADAC price of the 2 other products CMS averages under .+ \(\$0\.02 per EA\), so the Part D average may mostly describe those products, not this one\.$/);
  assert.equal(nameOutlier(rows[0], ctx), null, 'the cheap product is not flagged (one direction only)');
  assert.equal(nameOutlier(rows[3]), null, 'no context, no caveat');
  assert.equal(nameOutlier(rows[3], partDNameContext([rows[3], rows[4]])), null, 'no other product to compare');
  const sp = spreadForRow(rows[3], ctx);
  assert.equal(sp.name_outlier, o.text);
  assert.ok(sp.record.reason.includes(`Estimated because: ${o.text}`), 'the first caveat');
  assert.equal(spreadForRow(rows[3]).name_outlier, null);
  const s = summarizeProduct([rows[3], rows[4]], 30, { partDContext: ctx });
  assert.deepEqual([...s.spread.name_outliers], [o.text]);
  assert.deepEqual([...summarizeProduct([rows[3], rows[4]], 30).spread.name_outliers], []);
  // Just under the factor: no caveat.
  assert.equal(nameOutlier(cheap('DEAR', '90001000301', 0.399), partDNameContext([...rows.slice(0, 3), cheap('DEAR', '90001000301', 0.399)])), null);
});

// INFRA-20: the exact values. `>=` to `>` on either rule changes what a reader is told.
test('nameOutlier: exactly the factor is flagged', () => {
  const row = (name, ndc, v) => {
    const r = clone(METFORMIN);
    r.name = name;
    r.ndc = ndc;
    r.nadac = { ...r.nadac, value: v };
    return r;
  };
  const other = row('CHEAP A', '90001000101', 0.02);
  const dear = (v) => row('DEAR', '90001000301', v);
  const flagged = (v) => nameOutlier(dear(v), partDNameContext([other, dear(v)]));
  assert.equal(flagged(0.4).ratio, NAME_OUTLIER_FACTOR, 'exactly 20× is an outlier');
  assert.equal(flagged(0.39998), null, 'just under is not');
});

// Owner call 6: what you were charged is set beside the average invoice price as a difference in
// dollars, never as a multiple. The ELIQUIS fixture: 60 × $9.87654 = $592.5924, shown $592.59.
test('what you paid: a difference in dollars from the unrounded total, to the cent', () => {
  const s = summarizeProduct(rowsNamed('ELIQUIS'), 60, { set: true });
  const at = (paid) => paidComparison(paid, s);
  const same = at(592.59);
  assert.equal(same.form, 'same');
  assert.equal(same.sentence, 'For the 60 tablets you set, $592.59 matches the average invoice price to the cent.');
  const more = at(600);
  assert.equal(more.form, 'more');
  assert.equal(more.diff.max, 7.4076, 'from the unrounded total');
  assert.equal(more.sentence, 'For the 60 tablets you set, $600.00 is $7.41 more than the average invoice price ($592.59).');
  assert.equal(at(500).sentence, 'For the 60 tablets you set, $500.00 is $92.59 less than the average invoice price ($592.59).');
  assert.equal(at(592.6).form, 'more', 'one cent over the rounded total is more');
  assert.equal(at(592.6).sentence, 'For the 60 tablets you set, $592.60 is $0.01 more than the average invoice price ($592.59).');
  for (const r of [same, more, at(500)]) {
    assert.doesNotMatch(r.sentence, /×| times /, 'never a multiple');
    assert.equal(r.context, say('paid.context'));
    assert.equal(r.check_rule, null, 'the reader set the quantity');
  }
  assert.equal(more.how, 'Your number, $600.00, minus $592.59 (CMS NADAC, filed). Worked out in this page.');
});

test('spreadForRow: Part D is always estimated with the caveats, quoting the Part D reason', () => {
  const s = spreadForRow(METFORMIN);
  assert.equal(s.kind, 'part_d');
  assert.equal(s.record.state, 'estimated');
  assert.equal(s.record.value, 4.900068918);
  assert.equal(s.sentence, "Medicare Part D's 2024 average gross cost per tablet is 4.9 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.equal(s.headline, null);
  const reason = s.record.reason;
  assert.match(reason, /every strength and form sold under “Metformin Hcl” into one figure, so it is not specific to any one product or package code \(NDC\)\./);
  assert.doesNotMatch(reason, /this NDC/, 'FX-12 (W24): no NDC the reader never chose');
  assert.match(reason, /covers 2024-01-01 to 2024-12-31; the NADAC price is from the file of 2026-10-14/);
  assert.ok(reason.includes(`Part D spending basis, as the Part D record states it: ${METFORMIN.part_d.avg_per_unit.reason}`));
  assert.ok(!reason.includes(PART_D_BLANK_FLAG_NOTE));
  assert.ok(spreadForRow(SERTRALINE).record.reason.includes(PART_D_BLANK_FLAG_NOTE), 'blank flag repeated on the spread');
  // Even a Part D figure per the same unit with a single maker is estimated.
  assert.equal(spreadForRow(FIXTULIN).record.state, 'estimated');
  assert.equal(spreadForRow(FIXTULIN).sentence, "Medicare Part D's 2024 average gross cost per mL is 1.3 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.equal(spreadForRow(LEVO).missing, true);
  assert.equal(spreadForRow(APAP).missing, true);
  // F3: never a multiple against a negotiated price.
  const m = spreadForRow(ELIQUIS, undefined, { date: '2026-11-08' });
  assert.equal(m.missing, true);
  assert.equal(m.negotiated, true);
  assert.equal(m.reason, say('compare.mfp.none'));
});

// Contract: "Any estimated spread at or above 20× or at or below 0.2× also carries the caveat that
// the two figures may not describe the same unit or product. The number is shown, never hidden."
test('spread: an estimated spread ≥ 20× or ≤ 0.2× carries the extreme-gap caveat', () => {
  const withAvg = (v) => {
    const r = clone(METFORMIN);
    r.part_d.avg_per_unit.value = v;
    return spreadForRow(r).record;
  };
  const caveat = /the two figures may not describe the same unit or product/;
  // NADAC is $0.01451: 0.2902 / 0.01451 = 20 exactly; 0.002902 / 0.01451 = 0.2 exactly.
  assert.equal(withAvg(0.2902).value, 20);
  assert.match(withAvg(0.2902).reason, caveat);
  // compare.extreme.record_reason, in words (F1).
  assert.match(withAvg(0.2902).reason, /At 20\.0 times, the Medicare figure is 20 or more times the average invoice price\. A gap that large means the two figures may not describe the same unit or product, or the price may have changed between their dates;/);
  assert.match(withAvg(0.002902).reason, /At 0\.20 times, the Medicare figure is 0\.2 times the average invoice price or less\. A gap that large/);
  assert.doesNotMatch(withAvg(0.29).reason, caveat); // 19.99×
  assert.equal(withAvg(0.002902).value, 0.2);
  assert.match(withAvg(0.002902).reason, caveat);
  assert.doesNotMatch(withAvg(0.00291).reason, caveat); // 0.2005×
  assert.match(withAvg(2.6118).reason, caveat); // 180×
  assert.equal(withAvg(2.6118).value, 180, 'the number is still given');
  assert.doesNotMatch(spreadForRow(METFORMIN).record.reason, caveat);
  // Every Part B comparison is estimated now (W05), so a single-labeler code past 20× has it too.
  const big = clone(FIXTUMAB);
  big.nadac.value = 7; // 151.25 / 7 = 21.6×
  const d = spreadForRow(big);
  assert.equal(d.record.state, 'estimated');
  assert.match(d.record.reason, caveat);
  assert.equal(d.headline, EXTREME_HEADLINE);
  assert.equal(d.sentence, "Part B's limit is 21.6 times the average invoice price. A gap this size can mean the two count different units or products.");
  const small = clone(ONDANSETRON);
  small.nadac.value = 0.6; // 0.12 / 0.6 = 0.2×
  assert.match(spreadForRow(small).record.reason, caveat);
  // Directly: an estimated input makes the spread estimated, and the caveat follows.
  const s = spread(METFORMIN.nadac, { ...METFORMIN.part_d.avg_per_unit, value: 1, state: 'estimated' }, { comparable: true });
  assert.equal(s.state, 'estimated');
  assert.match(s.reason, caveat);
});

test('spread: different units force estimated; bad calls throw', () => {
  const s = spread(METFORMIN.nadac, { ...METFORMIN.part_d.avg_per_unit, per: 'ML' }, { comparable: true });
  assert.equal(s.state, 'estimated');
  assert.match(s.reason, /The Medicare figure is per ML but NADAC is per EA/);
  assert.throws(() => spread(METFORMIN.nadac, METFORMIN.part_d.avg_per_unit, {}), /comparable/);
  assert.throws(() => spread(METFORMIN.nadac, METFORMIN.part_d.avg_per_unit, { comparable: false }), /caveat/);
  assert.throws(() => spread(METFORMIN.nadac, { ...METFORMIN.part_d.claims }, { comparable: true }), /kind usd/);
});

const PD = { pd_year: '2024', unit_word: 'tablet', nadac_asof: '2026-11-04' };
const PB = { kind: 'part_b', quarter: 'Oct 1 to Dec 31, 2026', unit_word: 'mL', nadac_asof: '2026-11-04' };
const pdLine = (rest) => `Medicare Part D's 2024 average gross cost per tablet is ${rest} the average invoice price in the NADAC file of 2026-11-04.`;

// F1, F2, FX-06: the "How the two compare" sentences, with the thresholds on the unrounded ratio.
test('describeSpread thresholds and wording', () => {
  assert.equal(describeSpread(13.067493138, PD), pdLine('13.1 times'), 'the showcase');
  assert.equal(describeSpread(4.9, PD), pdLine('4.9 times'));
  assert.equal(describeSpread(4.9, { ...PD, kind: 'part_d' }), pdLine('4.9 times'));
  assert.equal(describeSpread(1.05, PD), pdLine('1.1 times'));
  assert.equal(describeSpread(1.0499, PD), pdLine('about the same as'));
  assert.equal(describeSpread(1, PD), pdLine('about the same as'));
  assert.equal(describeSpread(0.95, PD), pdLine('about the same as'));
  assert.equal(describeSpread(0.9499, PD), pdLine('5% below'));
  assert.equal(describeSpread(0.92, PD), pdLine('8% below'));
  assert.equal(describeSpread(0.925, PD), pdLine('8% below')); // 7.5% half-up, exact
  assert.equal(describeSpread(0.2001, PD), pdLine('80% below'), 'at most 80%');
  assert.equal(describeSpread(19.97, PD), pdLine('19.97 times'), 'never shown as the threshold');
  assert.equal(describeSpread(20, PD), "Part D's 2024 figure is 20.0 times the average invoice price. Different units, averaged strengths or a price change can cause a gap that size.");
  assert.equal(describeSpread(167.2, PD), "Part D's 2024 figure is 167 times the average invoice price. Different units, averaged strengths or a price change can cause a gap that size.");
  assert.equal(describeSpread(0.2, PD), "Part D's 2024 figure is a fifth of the average invoice price or less. Different units, averaged strengths or a price change can cause a gap that size.");
  assert.equal(describeSpread(0.24, PB), "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 76% below the average invoice price in the NADAC file of 2026-11-04.");
  assert.equal(describeSpread(3, PB), "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 3.0 times the average invoice price in the NADAC file of 2026-11-04.");
  assert.equal(describeSpread(1, PB), "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is about the same as the average invoice price in the NADAC file of 2026-11-04.");
  assert.equal(describeSpread(0.1, PB), "Part B's limit is a fifth of the average invoice price or less. A gap this size can mean the two count different units or products.");
  assert.equal(describeSpread({ value: 4.9 }, PD), pdLine('4.9 times'));
  for (const bad of [0, -1, NaN, null, undefined, '4.9', {}]) assert.throws(() => describeSpread(bad, PD), TypeError, String(bad));
  assert.throws(() => describeSpread(4.9, { unit_word: 'tablet', nadac_asof: '2026-11-04' }), /no value for \{pd_year\}/, 'never a sentence with a hole');
  for (const r of [0.1, 0.5, 1, 4.9, 30]) for (const o of [PD, PB]) assert.doesNotMatch(describeSpread(r, o), /pharmac(y|ies) pay|Medicare paid|Medicare pays|×/i);
});

test('describeSpreadRange', () => {
  assert.equal(describeSpreadRange(4.9, 4.94, PD), pdLine('4.9 times'));
  assert.equal(describeSpreadRange(2.1, 4.9, PD), "Medicare Part D's 2024 average gross cost per tablet is 2.1 to 4.9 times the average invoice price in the NADAC file of 2026-11-04, depending on the NDC.");
  assert.equal(describeSpreadRange(0.97, 1.02, PB), "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is about the same as the average invoice price in the NADAC file of 2026-11-04.");
  // Ends below 0.95 are still written as multiples.
  assert.equal(describeSpreadRange({ value: 0.92 }, { value: 4.9 }, PD), "Medicare Part D's 2024 average gross cost per tablet is 0.92 to 4.9 times the average invoice price in the NADAC file of 2026-11-04, depending on the NDC.");
  assert.equal(describeSpreadRange(0.8, 1.3, PB), "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 0.80 to 1.3 times the average invoice price in the NADAC file of 2026-11-04, depending on the NDC.");
});

// FX-03: NADAC is stale from 15 days and out of date past 60; the lines are the spec's.
test('freshness: NADAC by file date, stale after 14 days, out of date after 60', () => {
  const rec = METFORMIN.nadac;
  const f = freshness(rec, SOURCE_INFO.nadac, '2026-10-17');
  assert.deepEqual({ stale: f.stale, tier: f.tier, chip: f.chip, age_days: f.age_days, date: f.date, basis: f.basis }, { stale: false, tier: 'ok', chip: null, age_days: 3, date: '2026-10-14', basis: 'as_of_date' });
  assert.equal(f.message, 'NADAC file of 2026-10-14: 3 days old. CMS posts a new file every week.');
  assert.equal(freshness(rec, SOURCE_INFO.nadac, '2026-10-28').stale, false); // exactly 14 days
  const s = freshness(rec, SOURCE_INFO.nadac, '2026-10-29');
  assert.deepEqual([s.stale, s.tier, s.chip, s.age_days], [true, 'stale', 'stale', 15]);
  assert.equal(s.message, 'The NADAC file of 2026-10-14 is 15 days old. CMS posts a new one every week, so this price may have changed.');
  assert.equal(freshness(rec, SOURCE_INFO.nadac, '2026-10-15').message, 'NADAC file of 2026-10-14: 1 day old. CMS posts a new file every week.');
  const sixty = freshness(rec, SOURCE_INFO.nadac, '2026-12-13');
  assert.deepEqual([sixty.age_days, sixty.tier], [60, 'stale'], 'exactly 60 days is still only stale');
  const out = freshness(rec, SOURCE_INFO.nadac, '2026-12-14');
  assert.deepEqual([out.stale, out.tier, out.chip, out.age_days], [true, 'out_of_date', 'out of date', 61]);
  assert.equal(out.message, 'The NADAC file of 2026-10-14 is 61 days old. Do not rely on this price.');
  for (const day of ['2026-10-15', '2026-10-29', '2026-12-14']) assert.doesNotMatch(freshness(rec, SOURCE_INFO.nadac, day).message, /this week/i);
  // Falls back to effective_date without as_of_date, and says so.
  const { as_of_date, ...noAsOf } = rec;
  const fb = freshness(noAsOf, SOURCE_INFO.nadac, '2026-10-17');
  assert.equal(fb.date, '2026-09-23');
  assert.equal(fb.age_days, 24);
  assert.equal(fb.tier, 'stale');
  assert.match(fb.message, /effective 2026-09-23 \(no file date given\)/);
});

// effective_date is the START of period data; age counts from the Part B quarter start and the
// Part D data-year end, never from effective_date.
test('freshness: Part D from the end of the data year, Part B from the start of the quarter', () => {
  const pd = METFORMIN.part_d.avg_per_unit;
  assert.equal(pd.effective_date, '2024-01-01');
  const d = freshness(pd, SOURCE_INFO.partd, '2026-10-17');
  assert.equal(d.date, '2024-12-31');
  assert.equal(d.age_days, 655);
  assert.equal(d.stale, false);
  // The fixture's Part D record has no file date: the plain sentence.
  assert.equal(d.message, 'Medicare Part D data year ending 2024-12-31: 655 days old. New Medicare Part D files come out once a year.');
  assert.equal(freshness(pd, SOURCE_INFO.partd, '2027-07-03').stale, true); // 914 days
  assert.equal(freshness(pd, SOURCE_INFO.partd, '2027-07-02').stale, false); // exactly 913
  // With the file's date, the spec's lines (fresh.partd, fresh.partd.stale with the file's own age).
  const filed = { ...pd, as_of_date: '2026-06-25' };
  assert.equal(freshness(filed, SOURCE_INFO.partd, '2026-10-17').message, "2024 is the newest data year in CMS's Part D Spending by Drug file of 2026-06-25.");
  const late = freshness(filed, SOURCE_INFO.partd, '2027-07-03');
  assert.equal(late.tier, 'stale');
  assert.equal(late.message, 'The Part D file of 2026-06-25 is 373 days old. CMS posts a new data year once a year, so this figure may have changed.');
  const pl = ONDANSETRON.part_b.payment_limit;
  const b = freshness(pl, SOURCE_INFO.asp_limits, '2026-10-17');
  assert.equal(b.date, '2026-10-01');
  assert.equal(b.age_days, 16);
  assert.equal(b.stale, false);
  assert.equal(b.message, 'Part B limits are set for one quarter. These are for Oct 1 to Dec 31, 2026.');
  assert.equal(freshness(pl, SOURCE_INFO.asp_limits, '2027-01-09').stale, false); // exactly 100
  const bs = freshness(pl, SOURCE_INFO.asp_limits, '2027-01-10');
  assert.equal(bs.stale, true);
  assert.equal(bs.message, 'Past its quarter: these Part B limits applied Oct 1 to Dec 31, 2026. A newer CMS file should be in use.');
  assert.equal(freshness(ONDANSETRON.part_b.bill_units_per_package, SOURCE_INFO.asp_crosswalk, '2026-10-17').age_days, 16);
  // `sources` entries work too.
  assert.equal(freshness(FIXTURE.sources.nadac, SOURCE_INFO.nadac, '2026-10-17').age_days, 3);
  assert.equal(freshness(FIXTURE.sources.partd, SOURCE_INFO.partd, '2026-10-17').date, '2024-12-31');
  assert.equal(freshness(FIXTURE.sources.asp_limits, SOURCE_INFO.asp_limits, '2026-10-17').date, '2026-10-01');
  // The new sources: the negotiated price file and the state fee table, by their file dates.
  assert.equal(freshness(FIXTURE.sources.mfp, SOURCE_INFO.mfp, '2026-11-08').age_days, 6);
  assert.equal(freshness(FIXTURE.sources.medicaid_fees, SOURCE_INFO.medicaid_fees, '2026-11-08').tier, 'ok');
  // FX-12 (W23): the FDA file's line says what OpenBill takes from it, not that a new file comes
  // out every day, which made a few days' age read as overdue. Past 30 days it is stale as before.
  const fda = { as_of_date: '2026-12-02', effective_date: '2026-12-02' };
  assert.equal(freshness(fda, SOURCE_INFO.fda_ndc, '2026-12-10').message, 'FDA NDC Directory file of 2026-12-02: 8 days old. OpenBill takes only names, forms and package sizes from it.');
  assert.equal(freshness(fda, SOURCE_INFO.fda_ndc, '2026-12-03').message, 'FDA NDC Directory file of 2026-12-02: 1 day old. OpenBill takes only names, forms and package sizes from it.');
  const fdaOld = freshness(fda, SOURCE_INFO.fda_ndc, '2027-01-02');
  assert.deepEqual([fdaOld.tier, fdaOld.stale], ['stale', true]);
  assert.match(fdaOld.message, /^Stale: FDA NDC Directory file dated 2026-12-02 is 31 days old/);
});

test('freshness: a date after today counts as 0 days and is never stale; the clock is blamed only for a day', () => {
  const future = freshness({ ...METFORMIN.nadac, as_of_date: '2026-10-20' }, SOURCE_INFO.nadac, '2026-10-17');
  assert.equal(future.age_days, 0);
  assert.equal(future.stale, false);
  assert.equal(future.date, '2026-10-20');
  assert.match(future.message, /0 days old\. That is 3 days after today \(2026-10-17\)\. It is counted as 0 days\./);
  assert.doesNotMatch(future.message, /clock/);
  // Exactly a day ahead: a device's clock or time zone can do that.
  const dayAhead = freshness({ ...METFORMIN.nadac, as_of_date: '2026-10-18' }, SOURCE_INFO.nadac, '2026-10-17');
  assert.match(dayAhead.message, /0 days old\. The date is after today \(2026-10-17\), which a device’s clock or time zone can cause, so it is counted as 0 days\./);
  const twoAhead = freshness({ ...METFORMIN.nadac, as_of_date: '2026-10-19' }, SOURCE_INFO.nadac, '2026-10-17');
  assert.doesNotMatch(twoAhead.message, /clock/);
  // A viewer a day behind UTC, on the first day of the quarter.
  const early = freshness(ONDANSETRON.part_b.payment_limit, SOURCE_INFO.asp_limits, '2026-09-30');
  assert.deepEqual([early.age_days, early.stale], [0, false]);
  assert.match(early.message, /clock or time zone/);
  // INFRA-09: a quarter that really has not started is not the device's fault.
  const posted = freshness(ONDANSETRON.part_b.payment_limit, SOURCE_INFO.asp_limits, '2026-09-20');
  assert.deepEqual([posted.age_days, posted.stale], [0, false]);
  assert.match(posted.message, /quarter starting 2026-10-01: 0 days old\. This quarter has not started: today is 2026-09-20\. It is counted as 0 days\./);
  assert.doesNotMatch(posted.message, /clock/);
});

test('freshness: no usable date is reported, not hidden; bad today throws', () => {
  const { period, ...noPeriod } = ONDANSETRON.part_b.payment_limit;
  const f = freshness(noPeriod, SOURCE_INFO.asp_limits, '2026-10-17');
  assert.equal(f.stale, true);
  assert.equal(f.age_days, null);
  assert.match(f.message, /can’t tell how old/);
  // Part D without its period is not aged from effective_date, which is the period start.
  const { period: p2, ...pdNoPeriod } = METFORMIN.part_d.avg_per_unit;
  assert.equal(freshness(pdNoPeriod, SOURCE_INFO.partd, '2026-10-17').age_days, null);
  assert.throws(() => freshness(METFORMIN.nadac, SOURCE_INFO.nadac, '2026-02-30'), RangeError);
  assert.throws(() => freshness(METFORMIN.nadac, undefined, '2026-10-17'), /SOURCE_INFO/);
});

// Real FDA NDC Directory package descriptions, copied from data/drugs.json (identity,
// package_description) on 2026-10-17. The expected amounts were worked out by hand from the text:
// the counts multiply down the levels to the innermost mL or g.
const REAL_PACKAGES = [
  // [unit, description, expected amount per NDC or null]
  ['ML', '1 SYRINGE in 1 CARTON (59148-102-80) / 2.4 mL in 1 SYRINGE', 2.4],
  ['ML', '1 VIAL, GLASS in 1 CARTON (0024-5927-00) / 10 mL in 1 VIAL, GLASS', 10],
  ['ML', '5 SYRINGE in 1 CARTON (72572-422-05) / 3 mL in 1 SYRINGE', 15],
  ['ML', '10 SYRINGE in 1 CARTON (70710-1762-6) / .8 mL in 1 SYRINGE (70710-1762-2)', 8],
  ['ML', '2 CARTON in 1 CARTON (78206-184-01) / 1 SYRINGE in 1 CARTON (78206-184-99) / .8 mL in 1 SYRINGE', 1.6],
  ['ML', '75 mL in 1 BOTTLE (65862-535-75)', 75],
  ['ML', '100 mL in 1 BOTTLE (57237-035-01)', 100],
  ['ML', '237 mL in 1 BOTTLE (16571-111-24)', 237],
  ['ML', '1 BOTTLE in 1 CARTON (16714-030-01) / 118 mL in 1 BOTTLE', 118],
  ['ML', '1 BOTTLE, PLASTIC in 1 BOX (83324-155-04) / 118 mL in 1 BOTTLE, PLASTIC', 118],
  ['ML', '1 BOTTLE, GLASS in 1 CARTON (31722-136-31) / 112 mL in 1 BOTTLE, GLASS', 112],
  ['ML', '1 BOTTLE, DROPPER in 1 CARTON (11980-228-10) / 10 mL in 1 BOTTLE, DROPPER', 10],
  ['ML', '1 BOTTLE in 1 CARTON (70710-1165-6) / 60 mL in 1 BOTTLE', 60],
  ['ML', '25 VIAL, MULTI-DOSE in 1 TRAY (68001-542-60) / 1 mL in 1 VIAL, MULTI-DOSE (68001-542-59)', 25],
  ['ML', '1 POUCH in 1 CARTON (0378-8270-52) / 25 AMPULE in 1 POUCH (0378-8270-62) / 3 mL in 1 AMPULE', 75],
  ['ML', '5 POUCH in 1 CARTON (0378-7057-52) / 5 VIAL in 1 POUCH (0378-7057-98) / 3 mL in 1 VIAL', 75],
  ['ML', '30 POUCH in 1 CARTON (0487-0301-01) / 1 VIAL, SINGLE-DOSE in 1 POUCH / 3 mL in 1 VIAL, SINGLE-DOSE', 90],
  ['ML', '6 POUCH in 1 CARTON (0093-6816-73) / 5 VIAL, SINGLE-DOSE in 1 POUCH (0093-6816-45) / 2 mL in 1 VIAL, SINGLE-DOSE (0093-6816-19)', 60],
  ['ML', '96 CARTON in 1 CARTON (42571-132-52) / 1 TRAY in 1 CARTON / 8 AMPULE in 1 TRAY / 5 mL in 1 AMPULE (42571-132-21)', 3840],
  ['ML', '2 PACKAGE in 1 CARTON (0169-1912-02) / 1 CONTAINER in 1 PACKAGE (0169-1912-12) / 1 SYRINGE, GLASS in 1 CONTAINER / .6 mL in 1 SYRINGE, GLASS', 1.2],
  ['ML', '4 L in 1 BOTTLE, PLASTIC (24338-236-01)', 4000],
  ['ML', '4 L in 1 JUG (64380-769-21)', 4000],
  ['GM', '1 TUBE in 1 CARTON (70000-0555-3) / 150 g in 1 TUBE', 150],
  ['GM', '226.8 g in 1 JAR (0536-1061-39)', 226.8],
  ['GM', '453.6 g in 1 JAR (0168-0015-16)', 453.6],
  ['GM', '60 TUBE in 1 CARTON (71656-086-60) / 60 g in 1 TUBE', 3600],
  ['GM', '1 TUBE, WITH APPLICATOR in 1 CARTON (0093-3541-43) / 42.5 g in 1 TUBE, WITH APPLICATOR', 42.5],
  ['GM', '1 TUBE in 1 CARTON (70677-1217-1) / 28.4 g in 1 TUBE', 28.4],
  ['GM', '1 TUBE in 1 CARTON (62559-299-15) / 15 g in 1 TUBE', 15],
  ['GM', '1 CAN in 1 CARTON (43538-530-10) / 100 g in 1 CAN', 100],
  ['GM', '1 TUBE in 1 CARTON (0168-0357-55) / 5 g in 1 TUBE (0168-0357-05)', 5],
  // No single amount in mL or g: metered sprays and inhalers, kits.
  ['ML', '1 BOTTLE, SPRAY in 1 CARTON (46122-385-76) / 120 SPRAY, METERED in 1 BOTTLE, SPRAY', null],
  ['ML', '1 BOTTLE, SPRAY in 1 PACKAGE (0113-1720-11) / 60 SPRAY, METERED in 1 BOTTLE, SPRAY', null],
  ['GM', '1 INHALER in 1 CARTON (0173-0716-20) / 120 AEROSOL, METERED in 1 INHALER', null],
  ['GM', '1 CARTRIDGE in 1 CARTON (0597-0100-61) / 60 SPRAY, METERED in 1 CARTRIDGE', null],
  ['ML', '1 KIT in 1 KIT (50419-773-01) * 100 mL in 1 BOTTLE, GLASS * 100 mL in 1 BOTTLE, GLASS', null],
  ['GM', '1 KIT in 1 CARTON (0378-8688-35) * 5 g in 1 BOTTLE, PLASTIC * 20 g in 1 JAR', null],
];

test('packageAmount: real FDA package descriptions', () => {
  assert.ok(new Set(REAL_PACKAGES.map((x) => x[1])).size >= 36, 'distinct descriptions');
  for (const [unit, desc, want] of REAL_PACKAGES) {
    const got = packageAmount(desc);
    if (want === null) assert.equal(got, null, desc);
    else assert.deepEqual(got, { amount: want, unit }, desc);
  }
  // Units that disagree with NADAC's are still read as what they say.
  assert.deepEqual(packageAmount('148 mL in 1 BOTTLE (35573-454-91)'), { amount: 148, unit: 'ML' });
  assert.deepEqual(packageAmount('212 g in 1 BOTTLE, PUMP (0536-1268-12)'), { amount: 212, unit: 'GM' });
});

test('packageAmount: anything that is not one plain chain gives null', () => {
  for (const bad of [
    null,
    undefined,
    '',
    '   ',
    42,
    '60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0894-21)', // a count, not mL or g
    '5 SYRINGE in 2 CARTON (0000-0000-00) / 3 mL in 1 SYRINGE', // in more than one container
    '5 SYRINGE in 1 CARTON (0000-0000-00) / 3 mL in 1 VIAL', // the chain does not connect
    '1,000 mL in 1 BAG (0000-0000-00)', // a separator OpenBill does not guess at
    '3 mg in 1 VIAL',
    '0 mL in 1 VIAL',
    'mL in 1 VIAL',
  ]) {
    assert.equal(packageAmount(bad), null, String(bad));
  }
  assert.deepEqual(packageAmount('1 VIAL in 1 CARTON (90012-001-10) / 10 mL in 1 VIAL'), { amount: 10, unit: 'ML' });
  assert.deepEqual(packageAmount('0.4 mL in 1 SYRINGE'), { amount: 0.4, unit: 'ML' });
});

function product(rows) {
  return groupProducts(rows)[0];
}

test('defaultQuantity: 30 per EA for an oral tablet or capsule; one package per ML or GM when every listed NDC agrees', () => {
  const ea = defaultQuantity(product(rowsNamed('METFORMIN')));
  // Stage 2: the start says which rule chose it, and the card's note is the spec's line (qty.reason.rule30).
  assert.deepEqual({ ...ea }, {
    qty: 30,
    unit: 'EA',
    start: 'rule30',
    // FX-01 (1): the 30 start is not a package, and offers no FDA chip.
    is_package: false,
    placeholder: false,
    placeholder_key: null,
    placeholder_line: null,
    package_qty: null,
    inner: null, // one inner unit of an FDA wholesale pack only (stage 2 review F-E)
    note: { key: 'qty.reason.rule30', text: say('qty.reason.rule30') },
    reason: ea.reason,
    chips: [30, 60, 90],
    fda_chip: null,
    form: ea.form,
    unit_words: ea.unit_words,
    // N4 (decision 94): an oral solid keeps 30 and would show Medicaid's average fill as a line; this
    // fixture has no State Drug Utilization Data, so there is none, and nothing is held.
    held: false,
    fill: ea.fill,
    fill_chip: null,
    fill_use: null,
  });
  assert.deepEqual({ ...ea.fill }, { missing: true, code: 'no_data', reason: say('fill.missing.no_data') });
  assert.equal(ea.note.text, '30 is a starting number, not your prescription. Change it to match your label.');
  assert.equal(ea.unit_words.plural, 'tablets');
  assert.equal(ea.chips, QUANTITY_CHIPS.oral);
  assert.equal(ea.reason, 'NADAC prices this product per EA, and the FDA NDC Directory lists 1 of its 2 NDCs (it does not list the other one) as an oral tablet (dosage form “TABLET”, route “ORAL”), so one EA is one tablet. The card starts at 30 tablets. 30 is a starting number, not your prescription. Change it to match your label.');
  assert.deepEqual(JSON.parse(JSON.stringify(ea.form)), {
    oral_solid: true,
    plain: true,
    some_oral: true,
    mouth: false,
    one: 'tablet',
    many: 'tablets',
    basis: 'fda',
    forms: ['TABLET'],
    routes: ['ORAL'],
    listed: 1,
    daily: { count: 1, forms: ['TABLET'], routes: ['ORAL'] },
    outliers: [],
    word: null,
  });
  assert.ok(Object.isFrozen(ea));
  assert.ok(Object.isFrozen(ea.form) && Object.isFrozen(ea.chips));
  const eliquis = defaultQuantity(product([ELIQUIS]));
  assert.match(eliquis.reason, /lists its NDC as an oral tablet \(dosage form “TABLET, FILM COATED”, route “ORAL”\)/);
  assert.equal(eliquis.qty, 30);
  const ond = defaultQuantity(product(rowsNamed('ONDANSETRON')));
  assert.deepEqual([ond.qty, ond.unit], [2, 'ML']);
  assert.match(ond.reason, /gives 2 mL in one package for this product’s NDC \(“2 mL in 1 VIAL \(90006-004-10\)”\), so the card starts at one package: 2 ML\./);
  assert.deepEqual([defaultQuantity(product([FIXTULIN])).qty, defaultQuantity(product([AMOX])).qty, defaultQuantity(product([FIXTUMAB])).qty], [10, 50, 4]);
  // ML and GM have no EA form. FX-01 (4): one agreed FDA package amount is offered as the one chip,
  // with its unit and FDA named (qty.chip.fda); it used to have no buttons.
  const tulin = defaultQuantity(product([FIXTULIN]));
  assert.deepEqual([[...tulin.chips], tulin.form, tulin.is_package, tulin.start], [[10], null, true, 'package']);
  // The accessible name starts with the visible text (WCAG 2.5.3; stage 2 review S2C-13).
  assert.deepEqual({ ...tulin.fda_chip }, { qty: 10, text: '10 mL (FDA package)', aria: '10 mL (FDA package): 10 mL, one package as FDA lists it' });
  // Grams; and the rows array works as well as a product.
  const gm = clone(AMOX);
  gm.unit = 'GM';
  gm.identity.package_description = '1 TUBE in 1 CARTON (90009-001-50) / 45 g in 1 TUBE';
  assert.deepEqual([defaultQuantity([gm]).qty, defaultQuantity([gm]).unit], [45, 'GM']);
  // Several NDCs that agree; NDCs without an identity do not count against it.
  const a = clone(FIXTULIN);
  const b = clone(FIXTULIN);
  b.ndc = '90012000111';
  b.identity.package_description = '1 CARTON in 1 CARTON (90012-001-11) / 1 VIAL in 1 CARTON / 10 mL in 1 VIAL';
  const c = clone(FIXTULIN);
  c.ndc = '90012000112';
  c.identity = null;
  const agree = defaultQuantity([a, b, c]);
  assert.equal(agree.qty, 10);
  assert.match(agree.reason, /for the 2 of this product’s 3 NDCs it lists/);
  assert.match(defaultQuantity([a, b]).reason, /for all 2 NDCs of this product/);
});

test('defaultQuantity: otherwise 1, with the reason', () => {
  const none = defaultQuantity(product([HEPARIN]));
  assert.deepEqual([none.qty, none.unit], [1, 'ML']);
  assert.match(none.reason, /None of this product’s NDCs is in the FDA NDC Directory.+ So the card starts at 1 ML; change it to match your prescription\./);
  const a = clone(FIXTULIN);
  const b = clone(FIXTULIN);
  b.ndc = '90012000111';
  b.identity.package_description = '1 VIAL in 1 CARTON (90012-001-11) / 3 mL in 1 VIAL';
  const disagree = defaultQuantity([a, b]);
  assert.equal(disagree.qty, 1);
  assert.match(disagree.reason, /give different amounts \(3 mL, 10 mL\)/);
  const spray = clone(FIXTULIN);
  spray.identity.package_description = '1 BOTTLE, SPRAY in 1 CARTON (90012-001-10) / 120 SPRAY, METERED in 1 BOTTLE, SPRAY';
  const unread = defaultQuantity([spray]);
  assert.equal(unread.qty, 1);
  assert.match(unread.reason, /package description of NDC 90012-0001-10 \(“1 BOTTLE, SPRAY in 1 CARTON/);
  const grams = clone(FIXTULIN);
  grams.identity.package_description = '212 g in 1 BOTTLE, PUMP (90012-001-10)';
  assert.match(defaultQuantity([grams]).reason, /does not give one amount in mL/);
  const huge = clone(FIXTULIN);
  huge.identity.package_description = '10 L in 1 BOTTLE (90012-001-10)';
  const h = defaultQuantity([huge]);
  assert.equal(h.qty, 1);
  assert.match(h.reason, /gives 10,000 mL per package, which is not a usable quantity/);
  const mixed = clone(METFORMIN);
  mixed.ndc = '90001000102';
  mixed.unit = 'GM';
  const m = defaultQuantity([METFORMIN, mixed]);
  assert.deepEqual([m.qty, m.unit], [1, null]);
  assert.match(m.reason, /priced per different units \(EA, GM\)/);
  assert.throws(() => defaultQuantity([]), /at least one row/);
  assert.throws(() => defaultQuantity(null), /at least one row/);
});

test('defaultQuantity is pure', () => {
  const rows = rowsNamed('ONDANSETRON');
  const before = JSON.stringify(rows);
  assert.deepEqual(defaultQuantity(rows), defaultQuantity(rows));
  assert.equal(JSON.stringify(rows), before);
});

test('summarizeProduct: two NDCs with different NADAC values, one with Part D', () => {
  const s = summarizeProduct(rowsNamed('METFORMIN'), 60);
  assert.equal(s.name, 'METFORMIN HCL 500 MG TABLET');
  assert.equal(s.unit, 'EA');
  assert.deepEqual(s.ndcs, ['90001000101', '90002000201']);
  assert.equal(s.nadac.min.value, 0.01451);
  assert.equal(s.nadac.max.value, 0.016);
  assert.equal(s.nadac.records.length, 2);
  assert.equal(s.nadac.same, false);
  assert.equal(s.nadac.state, 'filed');
  assert.equal(s.pack.qty, 60);
  assert.equal(s.pack.min.value, 0.87);
  assert.equal(s.pack.max.value, 0.96);
  assert.equal(s.pack.min.state, 'filed', 'a pack total keeps the unit price state');
  assert.equal(s.pack.min.source_name, 'CMS NADAC');
  assert.equal(s.reference.kind, 'part_d');
  assert.deepEqual(s.reference.ndcs, ['90001000101']);
  assert.equal(s.reference.without.length, 1);
  assert.equal(s.reference.without[0].ndc, '90002000201');
  assert.match(s.reference.without[0].reason, /^No Medicare figure\. Part D: .+ Part B: /);
  assert.equal(s.reference.alternate, null);
  assert.equal(s.spread.state, 'estimated');
  assert.equal(s.spread.range.min.value, 4.900068918);
  assert.equal(s.spread.sentence, "Medicare Part D's 2024 average gross cost per tablet is 4.9 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.equal(s.coinsurance, null);
  assert.equal(s.generic_nadac, null);
  assert.deepEqual(s.names, { proprietary: ['Metformin Hydrochloride'], nonproprietary: ['metformin hydrochloride'] });
  assert.deepEqual(s.explanation_codes, ['1', '5']);
  assert.equal(s.otc, false);
  assert.deepEqual(s.default_quantity, defaultQuantity(rowsNamed('METFORMIN')));
  assert.deepEqual(s.counts, {
    rows: 2,
    with_identity: 1,
    with_part_b: 0,
    with_part_d: 1,
    with_mfp: 0,
    with_reference: 1,
    with_spread: 1,
    carried_forward: 0,
    part_d_outliers: 0,
    part_d_outlier_flag_blank: 0,
  });
  assert.deepEqual(
    s.freshness_inputs.map((f) => f.source),
    ['nadac', 'partd'],
  );
  for (const f of s.freshness_inputs) assert.equal(typeof freshness(f.record, SOURCE_INFO[f.source], '2026-10-17').stale, 'boolean');
  assert.equal(s.per_ndc.length, 2);
  assert.equal(s.per_ndc[1].reference.missing, true);
  assert.equal(s.per_ndc[0].alternate_spread, null);
});

test('summarizeProduct: Part B products, both references, a brand, and products with nothing', () => {
  const b = summarizeProduct(rowsNamed('ONDANSETRON'), 2);
  assert.equal(b.reference.kind, 'part_b');
  assert.equal(b.reference.tense, 'present');
  assert.equal(b.reference.range.min.value, 0.12);
  assert.equal(b.spread.state, 'estimated', 'every Part B comparison is estimated (W05)');
  assert.equal(b.spread.sentence, "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 76% below the average invoice price in the NADAC file of 2026-10-14.");
  assert.deepEqual(b.compare.lines.map((l) => l.key), ['compare.partb.less', 'compare.partb.basis', 'compare.partb.shared', 'compare.below']);
  assert.equal(b.coinsurance.min.value, 0.012);
  assert.equal(b.pack.min.value, 1);
  assert.equal(b.pack.same, true);
  assert.deepEqual(b.freshness_inputs.map((f) => f.source), ['nadac', 'asp_limits', 'asp_crosswalk']);
  assert.deepEqual([b.default_quantity.qty, b.default_quantity.unit], [2, 'ML']);

  const x = summarizeProduct(rowsNamed('FIXTUMAB'), 4);
  assert.equal(x.spread.state, 'estimated', 'a single labeler too, now (W05)');
  assert.equal(x.spread.sentence, "Medicare Part B's payment limit per mL for Oct 1 to Dec 31, 2026 is 3.0 times the average invoice price in the NADAC file of 2026-10-14.");
  // Part B's own who-keeps line since the stage 2 review (F-F): Part B pays the provider, so no
  // plan or PBM is named.
  assert.deepEqual(x.compare.lines.map((l) => l.key), ['compare.partb.more', 'compare.partb.basis', 'compare.f2.partb']);
  assert.ok(x.compare.lines.every((l) => !/plan|PBM|pharmacy benefit/.test(l.text)), 'no Part D party on a Part B card');
  assert.equal(x.pack.min.value, 200);

  const both = summarizeProduct(rowsNamed('FIXTULIN'), 10);
  assert.equal(both.reference.kind, 'part_d');
  assert.equal(both.reference.range.min.value, 5);
  assert.equal(both.reference.alternate.kind, 'part_b');
  assert.equal(both.reference.alternate.range.min.value, 6);
  assert.deepEqual(both.reference.alternate.ndcs, ['90012000110']);
  assert.equal(both.per_ndc[0].alternate_spread.record.value, 1.5);
  assert.equal(both.per_ndc[0].alternate_spread.record.state, 'estimated', 'one labeler, still estimated (W05)');
  assert.equal(both.spread.sentence, "Medicare Part D's 2024 average gross cost per mL is 1.3 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.deepEqual(both.freshness_inputs.map((f) => f.source), ['nadac', 'partd', 'asp_limits', 'asp_crosswalk']);

  const e = summarizeProduct(rowsNamed('ELIQUIS'), 60);
  assert.equal(e.generic_nadac.min.value, 0.81234);
  // F3: the fixture's ELIQUIS has a negotiated price in force on its NADAC file's date, so no multiple.
  assert.equal(e.reference.kind, 'mfp');
  assert.equal(e.spread.missing, true);
  assert.equal(e.spread.reason, say('compare.mfp.none'));
  assert.equal(e.compare.form, 'mfp');
  assert.deepEqual(e.freshness_inputs.map((f) => f.source), ['nadac', 'partd', 'mfp']);
  assert.equal(e.pack.min.value, 592.59);

  const a = summarizeProduct(rowsNamed('ACETAMINOPHEN'), 100);
  assert.equal(a.otc, true);
  assert.equal(a.reference.missing, true);
  assert.equal(a.spread.missing, true);
  assert.match(a.reference.reason, /Part D: .+ Part B: /);
  assert.equal(a.pack.min.value, 2.21);

  const t = summarizeProduct(rowsNamed('TESTOSTERONE'), 1);
  assert.equal(t.reference.missing, true);
  assert.match(t.reference.reason, /could not be matched/);
  assert.equal(t.coinsurance.min.value, 0.02);

  const l = summarizeProduct(rowsNamed('LEVOTHYROXINE'), 30);
  assert.equal(l.counts.part_d_outliers, 1);
  assert.match(l.reference.reason, /outlier/);

  const z = summarizeProduct(rowsNamed('SERTRALINE'), 30);
  assert.equal(z.counts.part_d_outlier_flag_blank, 1);
  assert.equal(z.reference.kind, 'part_d');
});

test('summarizeProduct: mixed Part D and Part B NDCs use Part D and list the other', () => {
  const pd = clone(METFORMIN);
  pd.unit = 'ML';
  pd.name = ONDANSETRON.name;
  pd.ndc = '90006000499';
  pd.nadac.per = 'ML';
  pd.part_d.avg_per_unit.per = 'ML';
  const s = summarizeProduct([pd, ONDANSETRON], 1);
  assert.equal(s.reference.kind, 'part_d');
  assert.deepEqual(s.reference.ndcs, ['90006000499']);
  assert.equal(s.reference.without[0].ndc, ONDANSETRON.ndc);
  assert.equal(s.reference.without[0].reason, 'This NDC has only a Part B figure, which is not mixed with the Part D figures of the other NDCs; see this NDC’s own details.');
  assert.equal(s.counts.with_reference, 2);
});

test('summarizeProduct: quantity problems and bad input', () => {
  const rows = rowsNamed('METFORMIN');
  assert.equal(summarizeProduct(rows).pack.missing, true);
  assert.equal(summarizeProduct(rows).pack.reason, 'No quantity entered.');
  assert.match(summarizeProduct(rows, 0).pack.reason, /greater than 0/);
  assert.match(summarizeProduct(rows, 'x').pack.reason, /not usable/);
  assert.equal(summarizeProduct(rows, '30').pack.qty, 30);
  assert.throws(() => summarizeProduct([]), /at least one row/);
  assert.throws(() => summarizeProduct([METFORMIN, APAP]), /one product/);
  // Duplicate identical records collapse; count keeps every row.
  const twin = clone(METFORMIN);
  twin.ndc = '90001000102';
  const s = summarizeProduct([METFORMIN, twin], 1);
  assert.equal(s.nadac.records.length, 1);
  assert.equal(s.nadac.count, 2);
  assert.equal(s.nadac.same, true);
  assert.equal(s.spread.sentence, "Medicare Part D's 2024 average gross cost per tablet is 4.9 times the average invoice price in the NADAC file of 2026-10-14.");
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.counts) && Object.isFrozen(s.per_ndc));
});

// Review regression: 12 real products (e.g. MICONAZOLE 3 COMBO PACK: $0.41315 per GM and
// $7.427 per EA) mix NADAC units. Their NADAC "range" and pack totals compared EA with GM.
test('summarizeProduct: NDCs priced per different units give no cross-unit range or pack total', () => {
  const a = clone(METFORMIN);
  const b = clone(METFORMIN);
  b.ndc = '90001000102';
  b.unit = 'GM';
  b.nadac.per = 'GM';
  b.nadac.value = 0.5;
  b.part_d = null;
  const s = summarizeProduct([a, b], 30);
  assert.equal(s.unit, null);
  assert.deepEqual([...s.units], ['EA', 'GM']);
  assert.deepEqual([...s.nadac.units], ['EA', 'GM']);
  assert.equal(s.nadac.same, false);
  assert.equal(s.pack.missing, true);
  assert.match(s.pack.reason, /different units \(EA, GM\)/);
  assert.deepEqual([s.default_quantity.qty, s.default_quantity.unit], [1, null]);
  // one unit: units has one entry and pack totals are given
  const one = summarizeProduct([a], 30);
  assert.deepEqual([...one.nadac.units], ['EA']);
  assert.equal(one.nadac.same, true);
  assert.equal(one.pack.min.value, 0.44);
  // same value but different units is not "same"
  b.nadac.value = a.nadac.value;
  assert.equal(summarizeProduct([a, b], 30).nadac.same, false);
});

// Review regression: when the Part D brand and generic names are the same ("Metformin Hcl"),
// the caveat said 'sold under “Metformin Hcl” / “Metformin Hcl”'.
test('spreadForRow: the Part D caveat names a brand equal to its generic once', () => {
  const s = spreadForRow(METFORMIN);
  assert.match(s.record.reason, /sold under “Metformin Hcl” into one figure/);
  const r = clone(METFORMIN);
  r.part_d.brand_name = 'Glucophage';
  assert.match(spreadForRow(r).record.reason, /sold under “Glucophage” \/ “Metformin Hcl” into/);
});

// Every product of the real data (schema /4): the rules never throw, every number is a valid
// record, no pack total is zero, every comparison is estimated (W05), none is made against a
// negotiated price (F3), an extreme one leads with EXTREME_HEADLINE, and no line on the card uses
// a banned phrase.
const BANNED_RE = /pharmacies pay|pharmacy pays|part d paid|medicare paid|medicare pays|cost-plus|cost plus|\$5\.00 fee|this week['’]s|typical cash price|goodrx/i;
let REAL = null;
/** data/drugs.json at schema openbill.drugs/5 (decision 92), linked and grouped once for the tests that read it; else null (skipped). */
function realProducts(t) {
  if (REAL) return REAL;
  const path = new URL('../data/drugs.json', import.meta.url);
  if (!existsSync(path)) {
    t.skip('data/drugs.json does not exist yet');
    return null;
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    t.skip(`data/drugs.json is not readable JSON right now (${e.message}); it may be mid-write`);
    return null;
  }
  if (doc.schema !== 'openbill.drugs/5') {
    t.skip(`data/drugs.json is schema ${JSON.stringify(doc.schema)}, not openbill.drugs/5`);
    return null;
  }
  REAL = { doc, products: groupProducts(linkRows(doc)) };
  return REAL;
}
test('summarizeProduct over every product in data/drugs.json (schema openbill.drugs/5)', (t) => {
  const real = realProducts(t);
  if (!real) return;
  const { doc, products } = real;
  let partB = 0;
  let negotiated = 0;
  for (const p of products) {
    const s = summarizeProduct(p.rows, 1, { fees: doc.medicaid_dispensing_fees, sources: doc.sources });
    const q = s.default_quantity;
    assert.equal(quantityProblem(q.qty), null, `${p.name}: default quantity ${q.qty}`);
    assert.ok(q.reason.length > 20, p.name);
    assert.equal(q.unit, s.unit, p.name);
    if (!s.pack.missing) for (const r of [s.pack.min, s.pack.max]) assert.ok(r.value > 0 && validateRecord(r).length === 0, p.name);
    for (const x of s.per_ndc) {
      if (x.reference.kind === 'mfp') negotiated++;
      // A card on the negotiated price has no multiple at all; a card where only some NDCs have one
      // (note.mfp.partial) compares Part D or Part B, never the negotiated price.
      if (s.reference.kind === 'mfp') {
        assert.equal(x.spread.missing, true, x.ndc);
        assert.equal(x.spread.negotiated, true, x.ndc);
        continue;
      }
      if (x.spread.missing) continue;
      assert.notEqual(x.spread.kind, 'mfp', x.ndc);
      assert.deepEqual(validateRecord(x.spread.record), [], x.ndc);
      assert.equal(x.spread.record.state, 'estimated', x.ndc);
      if (x.spread.kind === 'part_b') partB++;
      const v = x.spread.record.value;
      if (v >= 20 || v <= 0.2) {
        assert.match(x.spread.record.reason, /may not describe the same unit or product/, x.ndc);
        // Contract: the card does not lead with a "% below" sentence for it.
        assert.equal(x.spread.headline, EXTREME_HEADLINE, x.ndc);
      } else {
        assert.equal(x.spread.headline, null, x.ndc);
      }
      if (s.spread.range && s.spread.range.records.includes(x.spread.record) && x.spread.extreme) assert.equal(s.spread.headline, EXTREME_HEADLINE, p.name);
    }
    if (s.reference.kind === 'mfp') assert.equal(s.spread.missing, true, p.name);
    const shown = [...(s.compare.lines || []), ...(s.reference.notes || []), ...(s.mfp.notes || [])].map((l) => l.text);
    for (const line of shown) assert.doesNotMatch(line, BANNED_RE, `${p.name}: ${line}`);
  }
  assert.ok(products.length > 1000 && partB > 0 && negotiated > 0, `${products.length} products, ${partB} Part B spreads, ${negotiated} NDCs at a negotiated price`);
});

// Static checks over src/core: DOM-free, and the module conventions build.js relies on.
const CORE = new URL('../src/core/', import.meta.url);
const coreFiles = readdirSync(CORE).filter((f) => f.endsWith('.js'));

test('src/core is DOM-free and reads no clock or randomness', () => {
  assert.ok(coreFiles.length >= 11, coreFiles.join(', '));
  for (const f of coreFiles) {
    const src = readFileSync(new URL(f, CORE), 'utf8');
    assert.doesNotMatch(src, /\bwindow\b|\bdocument\b|localStorage|\bfetch\(|Date\.now|Math\.random/, f);
  }
});

test('src/core follows the bundler conventions', () => {
  for (const f of coreFiles) {
    const lines = readFileSync(new URL(f, CORE), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const where = `${f}:${i + 1}: ${line}`;
      if (/^\s*import\b/.test(line)) assert.match(line, /^import \{ [\w, ]+ \} from '\.\/[\w-]+\.js';$/, where);
      if (/^\s*export\b/.test(line)) assert.match(line, /^export (function|async function|const|class) \w/, where);
      assert.doesNotMatch(line, /\bexport default\b|^export \{|^export \*/, where);
    });
  }
});

// Review regression: HONESTY and STATE_INFO used typographic apostrophes (’) where the
// owner's brief and docs/ARCHITECTURE.md, which say "copy these rules verbatim", use '.
// Stage 2: the `derived` summary is the wording spec's (method.state.derived), because the brief's
// example used a banned phrase. docs/ARCHITECTURE.md now gives the spec's line, so the todo that
// stood here until it did is a plain test.
const archLine = (contract, state, summary) => {
  const line = summary[0].toLowerCase() + summary.slice(1);
  return contract.includes(`- \`${state}\` — ${line}`) || contract.includes(`- \`${state}\` — ${summary}`);
};
test('HONESTY lines and state summaries appear verbatim in docs/ARCHITECTURE.md', async () => {
  const { STATE_INFO } = await import('../src/core/provenance.js');
  const contract = readFileSync(new URL('../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
  for (const h of HONESTY) assert.ok(contract.includes(`- ${h.markdown}\n`), h.markdown);
  for (const [state, info] of Object.entries(STATE_INFO)) {
    if (state === 'derived') continue;
    assert.ok(archLine(contract, state, info.summary), state);
  }
  assert.equal(STATE_INFO.derived.summary, say('method.state.derived'));
  assert.doesNotMatch(STATE_INFO.derived.summary, /Medicare pays/i);
});
test('docs/ARCHITECTURE.md gives the stage 2 derived summary', async () => {
  const { STATE_INFO } = await import('../src/core/provenance.js');
  const contract = readFileSync(new URL('../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
  assert.ok(archLine(contract, 'derived', STATE_INFO.derived.summary));
});

// Review regressions from running the rules over every real product (core-check, 2026-10-17).

// A Part B spread (ABILIFY ASIMTUFII, J0402) gave only the arithmetic and the inputs, so its
// reason never said why it was what it was. The contract requires the reason "in substance for
// derived and estimated". Stage 2 (W05): no Part B comparison is derived any more, even with one
// labeler, because the limit is built from sales prices after discounts, plus 6%; the reason says so.
test('spread: a single-labeler Part B spread is estimated, and its reason says why', () => {
  const s = spreadForRow(FIXTUMAB).record;
  assert.equal(s.state, 'estimated');
  assert.match(s.reason, /= 3\.0×\. Inputs:/);
  assert.ok(s.reason.includes(`Estimated because: ${say('compare.partb.basis')}`), s.reason);
  for (const r of [FIXTUMAB, ONDANSETRON, METFORMIN]) assert.doesNotMatch(spreadForRow(r).record.reason, /Derived because/);
});

// The Part B reference reason gave only the generic setting note; the code's own short
// description is what tells a reader the setting (J1817: "Insulin for insulin pump use").
test('referencePrice: a Part B reference quotes the code’s short description from the limit file, unless it is null (CPT)', () => {
  const b = referencePrice(FIXTUMAB);
  assert.equal(b.kind, 'part_b');
  assert.ok(b.reason.includes('The CMS payment limit file describes HCPCS J9990 as “Inj fixtumab, 10 mg (fixture)”.'), b.reason);
  assert.ok(b.reason.endsWith(PART_B_SETTING_NOTE));
  const alt = referencePrice(FIXTULIN).alternate;
  assert.ok(alt.reason.includes('describes HCPCS J1817 as “Insulin for insulin pump use (fixture)”'), alt.reason);
  const cpt = clone(FIXTUMAB);
  cpt.part_b.short_description = null;
  const c = referencePrice(cpt);
  assert.doesNotMatch(c.reason, /describes HCPCS/);
  assert.match(c.reason, /converted to dollars per ML for this NDC\. Medicare Part B pays/);
});

// ATORVASTATIN 20 MG TABLET listed the same "NADAC file dated 2026-10-14: 3 days old" input
// three times, once per NADAC effective date among its 69 NDCs.
test('summarizeProduct: one freshness input per date freshness() measures from', () => {
  const a = clone(METFORMIN);
  const b = clone(METFORMIN);
  b.ndc = '90001000102';
  b.nadac.effective_date = '2026-08-19';
  const s = summarizeProduct([a, b], 1);
  assert.deepEqual(s.freshness_inputs.map((f) => f.source), ['nadac', 'partd']);
  assert.equal(s.freshness_inputs[0].record.effective_date, '2026-09-23', 'the first NDC’s record');
  // A different file date is a different input.
  b.nadac.as_of_date = '2026-10-07';
  assert.deepEqual(summarizeProduct([a, b], 1).freshness_inputs.map((f) => [f.source, f.record.as_of_date || null]), [
    ['nadac', '2026-10-14'],
    ['partd', METFORMIN.part_d.avg_per_unit.as_of_date || null],
    ['nadac', '2026-10-07'],
  ]);
  // Without a file date, freshness() falls back to effective_date, so those stay distinct.
  delete a.nadac.as_of_date;
  delete b.nadac.as_of_date;
  assert.equal(summarizeProduct([a, b], 1).freshness_inputs.filter((f) => f.source === 'nadac').length, 2);
});

// "$4,284.54 (exactly $4284.544536 …)" mixed grouped and ungrouped figures in one sentence.
test('unitTotal: the exact total is written with thousands separators too', () => {
  const r = unitTotal({ ...METFORMIN.nadac, value: 1785.22689, per: 'ML' }, 2.4);
  assert.ok(r.reason.startsWith('2.4 × $1,785.22689 per ML, rounded to cents: $4,284.54 (exactly $4,284.544536, rounded half-up).'), r.reason);
});

// The other half of the quantity/per resolution: a package size with no unit never converts.
test('partBPerNadacUnit: a package size with no per (unit not stated) gives no Part B price', () => {
  const r = clone(FIXTUMAB);
  delete r.part_b.package_size.per;
  const b = partBPerNadacUnit(r);
  assert.equal(b.missing, true);
  assert.equal(b.reason, 'The Part B crosswalk does not state the unit of this NDC’s package size (J9990), so the payment limit cannot be converted to a price per ML.');
  assert.doesNotMatch(b.reason, /undefined/);
});

// ---------------------------------------------------------------------------------------------
// Review regressions, 2026-10-18 (NUM-2/UI-6/CORE-1/DOC-2, NUM-3/CORE-2/DOC-3, NUM-5, NUM-6,
// PARTB-8, PARTB-9).

// Contract: an extreme estimated spread's headline is EXTREME_HEADLINE, never a "% less" sentence;
// the multiple is still given. Stage 2: the headline is its own field and the sentence is the
// spec's extreme line (compare.partd.extreme.high/low, compare.partb.extreme.high/low).
test('spread: an extreme estimated spread leads with "These two figures may not measure the same thing"', () => {
  assert.equal(EXTREME_HEADLINE, 'These two figures may not measure the same thing');
  const withAvg = (v) => {
    const r = clone(METFORMIN);
    r.part_d.avg_per_unit.value = v;
    return r;
  };
  for (const v of [0.002902, 0.0001, 0.2902, 2.6118]) {
    const row = withAvg(v);
    const sp = spreadForRow(row);
    assert.equal(sp.extreme, true, String(v));
    assert.equal(sp.headline, EXTREME_HEADLINE, String(v));
    assert.equal(sp.sentence, describeSpread(sp.record.value, compareVars(row)), String(v));
    assert.match(sp.sentence, /^Part D's 2024 figure is .+ the average invoice price( or less)?\. Different units, averaged strengths or a price change can cause a gap that size\.$/);
    assert.equal(isExtremeSpread(sp.record), true);
    assert.doesNotMatch(sp.sentence, /less than|% less|% below|pharmacies pay/);
    const s = summarizeProduct([row], 30);
    assert.equal(s.spread.extreme, true);
    assert.equal(s.spread.headline, EXTREME_HEADLINE);
    assert.equal(s.spread.sentence, sp.sentence);
    assert.equal(s.compare.form, 'extreme');
    assert.ok(s.spread.range.min.value > 0, 'the multiple is still given');
  }
  // Just inside the limits: the plain sentence, no headline.
  assert.equal(spreadForRow(withAvg(0.00291)).sentence, "Medicare Part D's 2024 average gross cost per tablet is 80% below the average invoice price in the NADAC file of 2026-10-14.");
  assert.equal(spreadForRow(withAvg(0.00291)).headline, null);
  assert.equal(spreadForRow(withAvg(0.29)).extreme, false);
  // A single-labeler Part B spread is estimated now (W05), so past 20× it is extreme too.
  const big = clone(FIXTUMAB);
  big.nadac.value = 7;
  const d = spreadForRow(big);
  assert.equal(d.record.state, 'estimated');
  assert.equal(d.extreme, true);
  assert.equal(d.headline, EXTREME_HEADLINE);
  assert.equal(d.sentence, "Part B's limit is 21.6 times the average invoice price. A gap this size can mean the two count different units or products.");
  // A range with one extreme end takes the headline, and the sentence is that end's.
  const ok = clone(METFORMIN);
  const bad = withAvg(0.002902);
  bad.ndc = '90001000199';
  const s = summarizeProduct([ok, bad], 30);
  assert.equal(s.spread.range.records.length, 2);
  assert.equal(s.spread.headline, EXTREME_HEADLINE);
  assert.equal(s.spread.sentence, "Part D's 2024 figure is a fifth of the average invoice price or less. Different units, averaged strengths or a price change can cause a gap that size.");
  // The rule's own text says so, so methodology.html states it.
  const rule = RULES.find((r) => r.id === 'extreme-gap');
  assert.ok(rule.description.includes(`“${EXTREME_HEADLINE}”`));
  assert.ok(rule.formula.includes(EXTREME_HEADLINE));
});

// Review follow-up (g): the thresholds are tested on the unrounded ratio, and the multiple the
// page shows must agree with them: a spread that does not take the extreme headline is never
// shown as 0.20×, 20.0× or beyond (KENALOG-40 200 MG/5 ML VIAL, ratio 0.2046, was "0.20×").
test('formatSpreadMultiple: no spread without the extreme headline is shown at a threshold', (t) => {
  assert.equal(formatSpreadMultiple(0.204590319), '0.205×');
  assert.equal(formatSpreadMultiple(19.97), '19.97×');
  assert.equal(formatSpreadMultiple(0.2), '0.20×');
  assert.equal(formatSpreadMultiple(20), '20.0×');
  assert.equal(formatSpreadMultiple(4.9), '4.9×');
  assert.equal(describeSpreadRange(0.5, 19.97, PD), "Medicare Part D's 2024 average gross cost per tablet is 0.50 to 19.97 times the average invoice price in the NADAC file of 2026-11-04, depending on the NDC.");
  const real = realProducts(t);
  if (!real) return;
  const { products } = real;
  const looksExtreme = (shown) => shown.startsWith('<') || Number(shown.replace(/[×,]/g, '')) <= EXTREME_LOW || Number(shown.replace(/[×,]/g, '')) >= EXTREME_HIGH;
  let n = 0;
  for (const p of products) {
    for (const x of summarizeProduct(p.rows, 30).per_ndc) {
      for (const sp of [x.spread, x.alternate_spread]) {
        if (!sp || sp.missing) continue;
        n++;
        const shown = formatSpreadMultiple(sp.record.value);
        if (sp.record.state === 'estimated') assert.equal(looksExtreme(shown), isExtremeSpread(sp.record), `${p.name} ${x.ndc}: ${sp.record.value} shown ${shown}`);
      }
    }
  }
  assert.ok(n > 10000, `${n} spreads`);
});

// Contract: next to any calculated figure the card shows each input's own date or period,
// never the oldest date alone. deriveRecord keeps only the oldest, so the inputs are exposed.
test('inputDates: a spread lists each input with its own date or period', () => {
  const sp = spreadForRow(METFORMIN);
  assert.deepEqual(sp.inputs.map((x) => x.label), ['NADAC', 'Part D']);
  const dates = inputDates(sp.inputs);
  const n = METFORMIN.nadac;
  const d = METFORMIN.part_d.avg_per_unit;
  const [ps, pe] = d.period.split('/');
  assert.equal(dates[0].text, `NADAC eff. ${n.effective_date} (file of ${n.as_of_date}, retrieved ${n.retrieved_date})`);
  assert.equal(dates[1].text, `Part D ${ps} to ${pe} (${d.as_of_date ? `file of ${d.as_of_date}, ` : ''}retrieved ${d.retrieved_date})`);
  // The calculated record alone carries only one date per field.
  assert.equal(sp.record.effective_date, [n.effective_date, d.effective_date].sort()[0]);
  // The product summary carries the same, merged across NDCs.
  const s = summarizeProduct([METFORMIN], 30);
  assert.deepEqual(s.spread.inputs.map((x) => x.text), dates.map((x) => x.text));
  // Part B: the limit's quarter and the crosswalk's, and the reference itself is calculated too.
  const b = spreadForRow(FIXTUMAB);
  assert.deepEqual(inputDates(b.inputs).map((x) => x.label), ['NADAC', 'Part B limit', 'Part B crosswalk']);
  const sb = summarizeProduct([FIXTUMAB], 4);
  assert.deepEqual(sb.reference.inputs.map((x) => x.label), ['Part B limit', 'Part B crosswalk']);
  const lim = FIXTUMAB.part_b.payment_limit;
  assert.ok(sb.reference.inputs[0].text.startsWith(`Part B limit ${lim.period.replace('/', ' to ')}`), sb.reference.inputs[0].text);
  // Several effective dates are each listed; more than three are given as a span.
  const recs = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'].map((e) => ({ label: 'NADAC', record: { ...n, effective_date: e } }));
  assert.equal(inputDates(recs.slice(0, 2))[0].text, `NADAC eff. 2026-01-01, 2026-02-01 (file of ${n.as_of_date}, retrieved ${n.retrieved_date})`);
  assert.match(inputDates(recs)[0].text, /^NADAC eff\. between 2026-01-01 and 2026-04-01, 4 dates \(/);
  assert.throws(() => inputDates([{ label: 'NADAC', record: { ...n, source_url: 'javascript:alert(1)' } }]), /not a valid record/);
  assert.throws(() => inputDates([{ record: n }]), /label/);
});

// Review NUM-6: the Part B price per unit is kept to 10 decimals, so a pack total computed from
// it could fall just under a half cent. Raw NDC 00487-0301-01 (Nephron, J7613): limit $0.066
// per 1 MG, BILLUNITSPKG 19, PKG SIZE 3 mL, PKG QTY 30: 0.066 × 19 × 75 ÷ 90 = $1.045 exactly,
// which rounds half-up to $1.05 (the rounded per-unit figure gave 1.0449999975, so $1.04).
test('partBPackTotal: works from the filed inputs exactly before rounding to cents', () => {
  const r = clone(ONDANSETRON);
  r.part_b.payment_limit.value = 0.066;
  r.part_b.payment_limit.per = '1 MG';
  r.part_b.hcpcs_dosage = '1 MG';
  r.part_b.bill_units_per_package.value = 19;
  r.part_b.package_size.value = 3;
  r.part_b.package_qty.value = 30;
  const per = partBPerNadacUnit(r);
  assert.equal(per.value, 0.0139333333);
  assert.equal(unitTotal(per, 75).value, 1.04, 'the old path, from the rounded unit price');
  const t = partBPackTotal(r, 75);
  assert.equal(t.value, 1.05);
  assert.equal(formatMoney(t.value), '$1.05');
  assert.equal(t.state, per.state);
  assert.equal(t.source_url, per.source_url);
  assert.equal(t.per, '75 ML');
  assert.match(
    t.reason,
    /^75 ML × \$0\.066 per 1 MG \(J2405\) × 19 billing units per package ÷ \(3 ML × 30\) = \$94\.05 ÷ 90, worked out exactly and rounded half-up to cents: \$1\.05\. The price per unit: /,
  );
  assert.deepEqual(validateRecord(t), []);
  // The product summary's Medicare total uses it.
  const s = summarizeProduct([r], 75);
  assert.equal(s.reference.kind, 'part_b');
  assert.equal(s.reference.pack.min.value, 1.05);
  // Part D totals are unitTotal() of the filed average.
  const sd = summarizeProduct([METFORMIN], 60);
  assert.deepEqual(sd.reference.pack.min, unitTotal(METFORMIN.part_d.avg_per_unit, 60));
  assert.equal(summarizeProduct([METFORMIN]).reference.pack.missing, true);
  assert.equal(partBPackTotal(r, 'abc').missing, true);
  assert.equal(partBPackTotal(METFORMIN, 3).missing, true);
});

// Review NUM-5: a product priced per several units listed only four prices, and merged units.
test('rangesByUnit: one range per pricing unit, the most common unit first', () => {
  const a = clone(METFORMIN);
  const b = clone(METFORMIN);
  b.ndc = '90001000102';
  b.nadac.value = 0.02;
  const c = clone(METFORMIN);
  c.ndc = '90001000103';
  c.unit = 'GM';
  c.nadac.per = 'GM';
  c.nadac.value = 1.5;
  const g = rangesByUnit([a.nadac, b.nadac, c.nadac]);
  assert.deepEqual(
    g.map((x) => [x.unit, x.ndcs, x.range.min.value, x.range.max.value]),
    [
      ['EA', 2, 0.01451, 0.02],
      ['GM', 1, 1.5, 1.5],
    ],
  );
  const s = summarizeProduct([a, b, c], 30);
  assert.equal(s.pack.missing, true);
  assert.deepEqual(s.nadac_by_unit.map((x) => x.unit), ['EA', 'GM']);
});

// Review PARTB-8: a single-labeler code whose limit the payment limit file marks "lesser of" or
// as including a reference product add-on is not that company's own price, so not derived.
test('spread: a single-labeler Part B code noted "lesser of" or "reference add-on" is estimated', () => {
  for (const note of ['"lesser of" methodology applied', '8% of reference add-on applied', '"lesser of" methodology applied; 8% of reference add-on applied']) {
    const r = clone(FIXTUMAB);
    r.part_b.payment_limit.reason += ` Notes column for this code: '${note}'.`;
    const s = spreadForRow(r);
    assert.equal(s.record.state, 'estimated', note);
    assert.ok(s.record.reason.includes(`Notes for the code say “${note}”`), note);
    assert.doesNotMatch(s.record.reason, /Derived because/);
  }
  // Any other note: estimated too now (W05), with no "Only one company" sentence.
  const other = clone(FIXTUMAB);
  other.part_b.payment_limit.reason += " Notes column for this code: 'Payment limit updated'.";
  assert.equal(spreadForRow(other).record.state, 'estimated');
  assert.doesNotMatch(spreadForRow(other).record.reason, /Only one company/);
  // Extreme and noted: the caveat and the headline follow.
  const low = clone(FIXTUMAB);
  low.part_b.payment_limit.reason += " Notes column for this code: '8% of reference add-on applied'.";
  low.nadac.value = 1000;
  const sl = spreadForRow(low);
  assert.equal(sl.extreme, true);
  assert.match(sl.record.reason, /may not describe the same unit or product/);
});

// Review PARTB-9: oral and inhaled Part B drugs were told they are "given in a clinic".
test('partBSettingNote: oral, inhalation and other Part B codes get their own setting note', () => {
  assert.equal(partBSettingKind(FIXTUMAB), 'other');
  const oral = clone(FIXTUMAB);
  oral.identity.route = 'ORAL';
  assert.equal(partBSettingKind(oral), 'oral');
  assert.ok(referencePrice(oral).reason.endsWith(PART_B_SETTING_NOTES.oral));
  assert.equal(referencePrice(oral).setting_note, PART_B_SETTING_NOTES.oral);
  const desc = clone(FIXTUMAB);
  desc.identity = null;
  desc.part_b.short_description = 'Ondansetron hcl 8 mg oral';
  assert.equal(partBSettingKind(desc), 'oral');
  const inh = clone(FIXTUMAB);
  inh.identity.route = 'RESPIRATORY (INHALATION)';
  assert.equal(partBSettingKind(inh), 'inhalation');
  assert.ok(referencePrice(inh).reason.endsWith(PART_B_SETTING_NOTES.inhalation));
  assert.equal(PART_B_SETTING_NOTES.other, PART_B_SETTING_NOTE);
  assert.ok(referencePrice(FIXTUMAB).reason.endsWith(PART_B_SETTING_NOTE));
  for (const n of Object.values(PART_B_SETTING_NOTES)) assert.match(n, /Part D\.$/);
  assert.deepEqual(summarizeProduct([oral], 4).reference.setting_notes, [PART_B_SETTING_NOTES.oral]);
});

// ---- F4: NADAC plus the median Medicaid dispensing fee, and "what you were charged" ----
// Stage 2 deletes the cost-plus estimate (COST_PLUS, costPlusEstimate, costPlusFormula,
// COST_PLUS_WHAT): it took a fee from a company's website. F4 adds the median of the state
// Medicaid fees in CMS's table instead (owner call 2), always estimated, and compares nothing with it.

// The fixture carries the real table (data/drugs.json → medicaid_dispensing_fees, the quarter
// ending September 2026, posted 2026-10-22).
const FEES = FIXTURE.medicaid_dispensing_fees;

// ARIPIPRAZOLE 10 MG TABLET's NADAC per tablet in the file of 2026-11-04 ($0.11861), in a
// hand-made record: only the value is from the data; the reason says so and the file name is the
// fixture's.
const ARIPIPRAZOLE_NADAC = Object.freeze({
  value: 0.11861,
  kind: 'usd',
  state: 'filed',
  reason: 'The NADAC price per EA of ARIPIPRAZOLE 10 MG TABLET in the file of 2026-11-04; a test record, not read from a file here.',
  source_name: 'CMS NADAC',
  source_url: 'https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704',
  source_file: 'fixture-nadac-20261104.csv',
  effective_date: '2026-10-29',
  retrieved_date: '2026-11-08',
  as_of_date: '2026-11-04',
  per: 'EA',
});
const packOf = (rec, qty) => ({ qty, min: unitTotal(rec, qty), max: unitTotal(rec, qty), same: true });

test('the cost-plus estimate is gone from the core', async () => {
  const rules = await import('../src/core/rules.js');
  for (const name of ['COST_PLUS', 'COST_PLUS_CAVEATS', 'COST_PLUS_WHAT', 'costPlusEstimate', 'costPlusFormula']) assert.equal(rules[name], undefined, name);
  assert.equal(RULES.find((r) => r.id === 'cost-plus'), undefined);
  const s = summarizeProduct(rowsNamed('METFORMIN'), 60);
  assert.equal(s.cost_plus, undefined);
});

test('medicaidFeeMedian: the median of 50 lowest-tier state fees is $10.50, with its counts and range (owner call 2)', () => {
  assert.deepEqual([...MEDICAID_FEE_TYPES], ['state', 'DC']);
  assert.equal(MEDICAID_FEE_TIER, 'fee_low');
  const f = medicaidFeeMedian(FEES);
  assert.ok(Object.isFrozen(f));
  assert.equal(f.value, 10.5);
  assert.equal(f.text, '$10.50');
  assert.equal(f.filed_value, true, 'both middle fees are $10.50');
  assert.deepEqual([...f.middle], ['Kansas', 'South Carolina', 'South Dakota']);
  assert.deepEqual({ ...f.counts, nadac_named: { ...f.counts.nadac_named } }, {
    entries: 53,
    used: 50,
    at_or_below: 27,
    at_or_above: 26,
    equal: 3,
    tiered: 14,
    nadac_named: { yes: 46, no: 6, partial: 1 },
  });
  assert.deepEqual([f.range.low.value, f.range.low_jurisdiction, f.range.high.value, f.range.high_jurisdiction], [8.3, 'Ohio', 12.83, 'Montana']);
  // The highest tier of each tiered state instead: $10.755 exactly, shown $10.76 (owner call 20).
  assert.deepEqual({ ...f.other_tier }, { value: 10.755, text: '$10.76 (exactly $10.755)' });
  assert.deepEqual({ ...f.top_tier }, { jurisdiction: 'Alaska', value: 22.17 });
  // Texas gives only a formula; Guam and Puerto Rico are territories.
  assert.deepEqual(f.excluded.map((x) => [x.jurisdiction, x.reason]), [
    ['Guam', 'a territory, not one of the 50 states or DC'],
    ['Puerto Rico', 'a territory, not one of the 50 states or DC'],
    ['Texas', 'the table gives its fee only as a formula, with no dollar values'],
  ]);
  assert.deepEqual(validateRecord(f.record), []);
  assert.equal(f.record.state, 'derived');
  assert.equal(f.record.per, 'prescription');
  assert.equal(f.record.source_url, 'methodology.html#medicaid-fee-estimate');
  assert.match(f.record.reason, /the two middle fees are \$10\.50 and \$10\.50, so the median is \$10\.50, a fee Kansas, South Carolina, South Dakota set exactly/);
  // An even count with two different middle fees: their exact half, and no state sets it.
  const two = Object.fromEntries(['Alabama', 'Alaska'].map((k, i) => [k, { ...FEES[k], fee_low: { ...FEES[k].fee_low, value: [10, 10.75][i] }, fee_high: null }]));
  const m = medicaidFeeMedian(two);
  assert.equal(m.value, 10.375);
  assert.equal(m.text, '$10.38');
  assert.equal(m.filed_value, false);
  assert.deepEqual([...m.middle], []);
  for (const bad of [null, [], 'x']) assert.throws(() => medicaidFeeMedian(bad), TypeError);
  assert.throws(() => medicaidFeeMedian({}), /no usable fee/);
  assert.throws(() => medicaidFeeMedian({ Texas: FEES.Texas }), /no usable fee/);
});

test('medicaidFormula: aripiprazole 10 mg × 30 is $3.56 + $10.50 = $14.06, estimated, with the spec’s lines', () => {
  const pack = packOf(ARIPIPRAZOLE_NADAC, 30);
  assert.equal(pack.min.value, 3.56); // 30 × $0.11861 = $3.5583
  const r = medicaidFormula(pack, FEES);
  assert.ok(Object.isFrozen(r));
  assert.equal(r.held, false);
  assert.equal(r.qty, 30);
  assert.equal(r.min.value, 14.06);
  assert.equal(r.max, r.min);
  assert.equal(r.same, true);
  assert.deepEqual(validateRecord(r.min), []);
  assert.equal(r.min.state, 'estimated');
  assert.equal(r.min.source_url, 'methodology.html#medicaid-fee-estimate');
  assert.equal(r.min.per, '30 EA');
  assert.ok(r.min.reason.includes('$3.56 + $10.50 = $14.06'), r.min.reason);
  assert.ok(r.min.reason.includes(say('note.f4.hero')));
  assert.equal(r.formula, '$3.56 NADAC + $10.50 median Medicaid dispensing fee = $14.06');
  assert.deepEqual(r.lines.map((l) => [l.key, l.text]), [
    ['label.f4', 'NADAC + median Medicaid fee'],
    ['f4.formula', '$3.56 NADAC + $10.50 median Medicaid dispensing fee = $14.06'],
    ['note.f4.hero', 'Our estimate for one fill. Not a cash price and not a quote.'],
    ['note.f4.per_fill', 'The fee is added once, whatever quantity you set, because states pay it per fill.'],
    ['fresh.fees', 'State fee table for the quarter ending September 2026, posted by CMS on 2026-10-22.'],
  ]);
  // The same fill on the lowest and the highest lowest-tier fee: $3.56 + $8.30 and + $12.83.
  assert.deepEqual([r.state_range.lo, r.state_range.hi], [11.86, 16.39]);
  assert.deepEqual(r.panel.map((l) => l.key), ['panel.f4', 'panel.f4.range']);
  assert.equal(r.panel[1].text, "On each state's lowest standard tier, fees run from $8.30 to $12.83, so the same fill would come to $11.86 to $16.39 by this method.");
  assert.ok(r.panel[0].text.startsWith('How this estimate is built. We add $10.50 once to the NADAC total'));
  // Never a multiple, and never called a cash price except to say it is not one.
  for (const l of [...r.lines, ...r.panel]) assert.doesNotMatch(l.text, /×| times |typical cash price|cost.plus|goodrx/i, l.key);
});

test('medicaidFormula: a range by NDC, withheld on a placeholder quantity, Missing with the pack’s reason', () => {
  const s = summarizeProduct(rowsNamed('METFORMIN'), 60, { fees: FEES }); // pack $0.87 to $0.96
  const f = s.medicaid_fee;
  assert.equal(f.held, false);
  assert.deepEqual([f.min.value, f.max.value, f.same], [11.37, 11.46, false]);
  assert.equal(f.formula, '$0.87 to $0.96 NADAC + $10.50 median Medicaid dispensing fee = $11.37 to $11.46');
  assert.equal(f.lines[1].key, 'f4.formula.range');
  assert.deepEqual(f, medicaidFormula(s.pack, FEES));
  // Owner call 12: on a placeholder quantity the figure is withheld; the fee and its panel stay.
  const held = medicaidFormula(s.pack, FEES, { placeholder: true });
  assert.equal(held.held, true);
  assert.equal(held.value, "We don't know yet");
  assert.equal(held.held_line, 'We need the amount on your label to make this estimate.');
  assert.equal(held.min, undefined);
  assert.deepEqual(held.lines.map((l) => l.key), ['label.f4', 'f4.held']);
  assert.deepEqual(held.panel.map((l) => l.key), ['panel.f4']);
  assert.equal(held.fee.value, 10.5);
  // HEPARIN's package is unknown, so its card starts at a placeholder: held there too.
  const hep = summarizeProduct(rowsNamed('HEPARIN'), 1, { fees: FEES });
  assert.equal(hep.quantity.placeholder, true);
  assert.equal(hep.medicaid_fee.held, true);
  // A quantity the reader set is not a placeholder.
  assert.equal(summarizeProduct(rowsNamed('HEPARIN'), 1, { fees: FEES, set: true }).medicaid_fee.held, false);
  // No pack total: Missing with the same reason; no table: Missing.
  const none = summarizeProduct(rowsNamed('METFORMIN'), undefined, { fees: FEES });
  assert.equal(none.medicaid_fee.missing, true);
  assert.equal(none.medicaid_fee.reason, none.pack.reason);
  assert.equal(summarizeProduct(rowsNamed('METFORMIN'), 60).medicaid_fee.reason, 'No state fee table was given.');
  assert.throws(() => medicaidFormula({ qty: 1, min: { value: 1 }, max: { value: 1 }, same: true }, FEES), /not a valid record/);
  // Every product of the fixture gets the estimate or a reason; none is compared with it.
  for (const p of groupProducts(LINKED)) {
    const x = summarizeProduct(p.rows, 1, { fees: FEES, set: true });
    if (x.medicaid_fee.missing) assert.equal(x.medicaid_fee.reason, x.pack.reason, p.name);
    else assert.equal(x.medicaid_fee.min.state, 'estimated', p.name);
  }
});

test('RULES medicaid-fee-estimate and what-you-paid: the spec’s method text, honest about what they are', () => {
  const byId = Object.fromEntries(RULES.map((r) => [r.id, r]));
  const f4 = byId['medicaid-fee-estimate'];
  assert.equal(f4.title, 'NADAC plus the median Medicaid dispensing fee');
  const fee = medicaidFeeMedian(FEES);
  assert.equal(f4.description, say('panel.f4', { fee: fee.text }));
  assert.match(f4.summary, /\$10\.50 once per fill/);
  assert.match(f4.summary, /Always estimated\. Not a cash price\. Nothing is compared with it as a multiple\./);
  assert.match(f4.formula, /\+ \$10\.50 per fill$/);
  // The numbers in the method text are the ones the table gives.
  assert.ok(f4.description.includes(`${fee.counts.at_or_below} of the ${fee.counts.used} are $10.50 or less and ${fee.counts.at_or_above} are $10.50 or more`));
  assert.ok(f4.description.includes(`a median of ${fee.other_tier.text}`));
  assert.ok(f4.description.includes(`from ${formatMoney(fee.range.low.value)} (${fee.range.low_jurisdiction},`));
  assert.ok(f4.description.includes(`to ${formatMoney(fee.range.high.value)} (${fee.range.high_jurisdiction})`));
  assert.ok(f4.description.includes(`reach ${formatMoney(fee.top_tier.value)} (${fee.top_tier.jurisdiction},`));
  const wp = byId['what-you-paid'];
  assert.equal(wp.description, say('method.rule.paid'));
  assert.ok(wp.description.includes(PAID_PRIVACY), 'the privacy sentence, as on the card');
  assert.match(PAID_PRIVACY, /browser’s history keeps it/, 'says the browser history keeps the amount (history.replaceState)');
  // The spec's method text no longer states the upper limit; parsePaid's own tests pin PAID_MAX_USD.
  assert.match(wp.description, /no multiple/);
  assert.match(wp.formula, /no multiple$/);
  for (const r of [f4, wp]) assert.doesNotMatch(`${r.summary} ${r.formula} ${r.description}`, /typical cash price|cash price is|cost.plus|pharmacies pay/i);
});

// parsePaid: every failure says paid.unreadable, which never repeats what was typed; `code` says why.
test('parsePaid: a positive amount in dollars and cents, up to $100,000.00, else paid.unreadable with a code', () => {
  const ok = (x, v) => assert.deepEqual(parsePaid(x), { valid: true, value: v }, JSON.stringify(x));
  ok('12', 12);
  ok('12.50', 12.5);
  ok('12.5', 12.5);
  ok('12.', 12);
  ok('.5', 0.5);
  ok('$12.00', 12);
  ok('$ 12.00', 12);
  ok('  7.99  ', 7.99);
  ok('1,234.56', 1234.56);
  ok('100,000', 100000);
  ok('100000.00', 100000);
  ok('0.01', 0.01);
  ok(12.5, 12.5);
  ok(100000, 100000);
  assert.equal(PAID_MAX_USD, 100000);
  const UNREADABLE = 'That amount could not be read. Type what you were charged in dollars and cents, like 12.50.';
  assert.equal(say('paid.unreadable'), UNREADABLE);
  const bad = (x, code) => {
    const r = parsePaid(x);
    assert.equal(r.valid, false, JSON.stringify(x));
    assert.equal(r.problem, UNREADABLE, JSON.stringify(x));
    assert.equal(r.code, code, JSON.stringify(x));
    assert.ok(Object.isFrozen(r));
  };
  bad('', 'empty');
  bad('   ', 'empty');
  bad(undefined, 'empty');
  bad(null, 'empty');
  bad('0', 'not_positive');
  bad('0.00', 'not_positive');
  bad(0, 'not_positive');
  bad('-5', 'not_positive');
  bad('-$5', 'not_positive');
  bad('$-5', 'not_positive');
  bad(-5, 'not_positive');
  bad('100000.01', 'too_large');
  bad('1,000,000', 'too_large');
  bad(1e21, 'too_large');
  bad('12.345', 'decimals');
  bad(12.345, 'decimals');
  bad('0.004', 'decimals');
  for (const x of ['abc', '12abc', '1e3', '0x10', 'Infinity', 'NaN', '12,34', '1,2345', '$', '.', '12 50', '€12', '$$12', '12$', true, {}, [], NaN, Infinity]) {
    bad(x, 'not_amount');
  }
  assert.doesNotMatch(parsePaid('<script>').problem, /script/);
});

test('parsePaid: a crafted, very long amount (e.g. a link’s &paid=) is refused at once, before any arithmetic', () => {
  // Regression: '9'.repeat(1e6) used to reach the decimal maths, which took ~1 s in V8 and threw a
  // BigInt RangeError in WebKit and Firefox, taking the whole card and search box down.
  for (const x of ['9'.repeat(1e6), '0'.repeat(1e6) + '1', `${'1'.repeat(400000)}.00`, `$${' '.repeat(5e5)}1`, '0'.repeat(PAID_MAX_CHARS) + '1']) {
    // The fastest of three: the question is whether the parse is linear, not whether the machine paused.
    const times = [];
    let r;
    for (let i = 0; i < 3; i += 1) {
      const t = performance.now();
      r = parsePaid(x);
      times.push(performance.now() - t);
    }
    const took = Math.min(...times);
    assert.equal(r.valid, false, `${x.length} characters`);
    assert.ok(['too_long', 'too_large'].includes(r.code), `${x.length} characters: ${r.code}`);
    assert.ok(took < 50, `${x.length} characters took ${took.toFixed(1)} ms at best of 3`);
  }
  // Zero-padding cannot slip a value past the limit or be read as an amount it is not.
  assert.equal(parsePaid('0000001').value, 1);
  assert.equal(parsePaid('0012.50').value, 12.5);
  assert.equal(parsePaid('0001000000').code, 'too_large');
  assert.equal(parsePaid('9999999999').code, 'too_large');
  assert.equal(parsePaid('0.50').value, 0.5);
  // The longest plain amount a person types still works.
  assert.equal(parsePaid('$100,000.00').value, 100000);
  assert.equal(parsePaid(`  $100,000.00  `).value, 100000);
  // paidComparison goes through the same check.
  const s = summarizeProduct(rowsNamed('ELIQUIS'), 60, { set: true });
  assert.deepEqual({ ...paidComparison('9'.repeat(1e6), s) }, { valid: false, problem: say('paid.unreadable'), code: 'too_long' });
});

test('paidComparison: ranges by NDC, the starting-number check, and withheld on a placeholder', () => {
  const s = summarizeProduct(rowsNamed('METFORMIN'), 60, { set: true }); // 60 × $0.01451 = $0.8706; 60 × $0.016 = $0.96
  const r = paidComparison('3.48', s);
  assert.ok(Object.isFrozen(r));
  assert.equal(r.form, 'range');
  assert.deepEqual({ ...r.diff }, { min: 2.52, max: 2.6094 });
  assert.equal(r.sentence, 'For the 60 tablets you set, $3.48 is $2.52 to $2.61 more than the average invoice price, which runs $0.87 to $0.96 by NDC.');
  assert.equal(r.how, 'Your number, $3.48, minus $0.87 to $0.96 (CMS NADAC, filed). Worked out in this page.');
  assert.deepEqual(r.lines.map((l) => l.key), ['paid.range', 'paid.context']);
  const less = paidComparison('0.50', s);
  assert.equal(less.form, 'range_less');
  assert.equal(less.sentence, 'For the 60 tablets you set, $0.50 is $0.37 to $0.46 less than the average invoice price, which runs $0.87 to $0.96 by NDC.');
  const span = paidComparison('0.90', s);
  assert.equal(span.form, 'span');
  assert.equal(span.sentence, 'For the 60 tablets you set, $0.90 is between $0.06 less and $0.03 more than the average invoice price, depending on the NDC.');
  for (const x of [r, less, span]) assert.doesNotMatch(x.sentence, /×| times |cost.plus|pharmacies pay/);
  // Two NDCs whose packs round to the same cent ($0.8706 and $0.8712 → $0.87) give one sentence.
  const twin = clone(METFORMIN);
  twin.ndc = '90001000199';
  twin.nadac.value = 0.01452;
  const near = summarizeProduct([clone(METFORMIN), twin], 60, { set: true });
  assert.equal(near.pack.same, false);
  assert.equal(paidComparison('0.87', near).form, 'same');
  // The card's own starting number of 30: the sentence, then the check (paid.check_rule).
  const start = summarizeProduct(rowsNamed('ELIQUIS'), 30);
  assert.equal(start.quantity.start, 'rule30');
  const c = paidComparison('300', start);
  assert.equal(c.check_rule, 'This compares with 30 tablets, our starting number. Is that how many you got?');
  assert.deepEqual(c.lines.map((l) => l.key), ['paid.more', 'paid.check_rule', 'paid.context']);
  // A placeholder quantity: nothing is compared, and the card says what it needs.
  const hep = summarizeProduct(rowsNamed('HEPARIN'), 1);
  assert.equal(hep.quantity.placeholder, true);
  const h = paidComparison('12', hep);
  assert.equal(h.valid, true);
  assert.equal(h.held, true);
  assert.equal(h.form, null);
  assert.equal(h.diff, null);
  assert.equal(h.sentence, hep.quantity.placeholder_line);
  assert.equal(h.sentence, "We don't know how much one package holds. Enter the amount on your label, in mL, to compare.");
  // No quantity: held with the pack's reason.
  const none = summarizeProduct(rowsNamed('METFORMIN'), undefined, { set: true });
  const n = paidComparison('12', none);
  assert.equal(n.held, true);
  assert.equal(n.sentence, 'No quantity entered.');
  // Invalid input: no comparison at all; a call without the card's summary is refused.
  assert.deepEqual({ ...paidComparison('0', s) }, { valid: false, problem: say('paid.unreadable'), code: 'not_positive' });
  assert.equal(paidComparison('200000', s).valid, false);
  assert.throws(() => paidComparison('12', s.pack), /needs summarizeProduct\(\) of the card/);
});

// ---- F3: the Medicare negotiated price on the card ----

test('summarizeProduct: a negotiated price in force leads the card, with no multiple (F3)', () => {
  const at = (rows, date, qty = 60) => summarizeProduct(rows, qty, { date, set: true, sources: FIXTURE.sources });
  const s = at(rowsNamed('ELIQUIS'), '2026-11-08');
  assert.equal(s.reference.kind, 'mfp');
  assert.equal(s.reference.label, 'Medicare negotiated price, 2026');
  assert.equal(s.reference.range.min.value, 4.145072);
  assert.equal(s.reference.pack.min.value, 248.7); // 60 × $4.145072 = $248.70432
  assert.equal(s.reference.arith, '60 × $4.145072 per tablet', 'six decimals, as CMS files it');
  assert.deepEqual(s.reference.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.hero', "A Part D plan's price cannot be more than this, plus any dispensing fee."],
    ['honesty.not_your_price', NOT_YOUR_PRICE],
  ]);
  // Part D's figure moves to the panel.
  assert.deepEqual(s.reference.alternates.map((a) => [a.kind, a.label]), [['part_d', 'Medicare Part D gross cost, 2024']]);
  assert.equal(s.reference.alternate, null);
  assert.equal(s.counts.with_mfp, 1);
  assert.deepEqual([s.mfp.status, s.mfp.live, s.mfp.ndcs, s.mfp.chip], ['live', 1, 1, null]);
  assert.deepEqual(s.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.next', "Medicare's negotiated price from 2027-01-01: $4.257193 per tablet, $255.43 for the 60 tablets you set."],
    ['note.mfp.partd_moved', "Part D's 2024 figure is in Sources and method. It is from before this negotiated price began on 2026-01-01."],
  ]);
  // No multiple, ever: the hero says so, and the lines say which side NADAC is on.
  assert.equal(s.spread.missing, true);
  assert.equal(s.spread.negotiated, true);
  assert.deepEqual([s.compare.form, s.compare.shown, s.compare.multiple, s.compare.words], ['mfp', false, null, null]);
  assert.equal(s.compare.hero, say('value.not_compared'));
  assert.deepEqual(s.compare.lines.map((l) => [l.key, l.text]), [
    ['compare.mfp.none', 'We show no multiple against a negotiated price.'],
    ['compare.mfp.below', 'The average invoice price is above the negotiated price. That does not show a loss.'],
    ['compare.mfp.below.why', 'The maker must make this price available to the pharmacy, either up front or as a refund after the fill. A refund is off the invoice, so NADAC leaves it out.'],
  ]);
  for (const x of s.per_ndc) assert.equal(x.spread.negotiated, true);
  assert.ok(s.freshness_inputs.some((f) => f.source === 'mfp'));
  // NADAC at or under the negotiated price: the ceiling line instead.
  const cheap = clone(ELIQUIS);
  cheap.nadac.value = 3;
  assert.deepEqual(at([cheap], '2026-11-08').compare.lines.map((l) => l.key), ['compare.mfp.none', 'compare.mfp.ceiling']);
  // A drug leaving the program: the row in force ends 2026-12-31 and nothing follows.
  const leaving = clone(ELIQUIS);
  leaving.mfp.prices = [leaving.mfp.prices[0]];
  assert.deepEqual(at([leaving], '2026-11-08').mfp.notes.map((n) => [n.key, n.text])[0], [
    'note.mfp.ends',
    "This drug leaves Medicare's negotiation program on 2027-01-01, so this price applies only through 2026-12-31.",
  ]);
  // The same line names its own dates in any year (decision 82; it named only 2026-12-31): a 2028
  // leaver, whose 2027 price ends 2027-12-31 with nothing after it (mfp-51).
  const leaving2028 = clone(ELIQUIS);
  leaving2028.mfp.prices = leaving2028.mfp.prices.map((e, i) => (i === 1 ? { ...e, end_date: '2027-12-31' } : e));
  assert.deepEqual(at([leaving2028], '2027-06-01').mfp.notes.map((n) => [n.key, n.text])[0], [
    'note.mfp.ends',
    "This drug leaves Medicare's negotiation program on 2028-01-01, so this price applies only through 2027-12-31.",
  ]);
  assert.equal(at([leaving2028], '2027-06-01').mfp.ends, true);
  // In 2026 its 2027 price is still to come, said as a future price, not as the drug leaving.
  assert.deepEqual(at([leaving2028], '2026-12-02').mfp.notes.map((n) => n.key), ['note.mfp.next', 'note.mfp.partd_moved']);
  // After it left: Part D on the card and a plain line, with no out-of-date chip (decision 82). It
  // used to say "Out of date ... A newer CMS file is needed." about a drug that left on schedule.
  const left = at([leaving], '2027-02-01');
  assert.equal(left.reference.kind, 'part_d');
  assert.deepEqual([left.mfp.status, left.mfp.chip], ['left', null]);
  assert.deepEqual(left.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.left', "This drug left Medicare's negotiation program on 2027-01-01. Its negotiated price applied through 2026-12-31."],
  ]);
  assert.deepEqual(at([leaving2028], '2028-03-01').mfp.notes.map((n) => n.text), [
    "This drug left Medicare's negotiation program on 2028-01-01. Its negotiated price applied through 2027-12-31.",
  ]);
  // The data was not refreshed after a price that ended on another day: Part D on the card, and
  // the out-of-date chip.
  const stale = clone(ELIQUIS);
  stale.mfp.prices = [{ ...stale.mfp.prices[0], end_date: '2026-09-30' }];
  const ended = at([stale], '2026-11-08');
  assert.equal(ended.reference.kind, 'part_d');
  assert.deepEqual([ended.mfp.status, ended.mfp.chip], ['ended', 'out of date']);
  assert.deepEqual(ended.mfp.notes.map((n) => n.text), ['Out of date: this negotiated price ended on 2026-09-30. A newer CMS file is needed.']);
  // The default date is the NADAC file's (static pages): 2026-10-14 in the fixture.
  assert.equal(summarizeProduct(rowsNamed('ELIQUIS'), 60).reference.kind, 'mfp');
  assert.equal(summarizeProduct(rowsNamed('ELIQUIS'), 60).mfp.date, '2026-10-14');
  assert.throws(() => summarizeProduct(rowsNamed('ELIQUIS'), 60, { date: '11/08/2026' }), /YYYY-MM-DD/);
});

test('summarizeProduct: a negotiated price on only some NDCs, not yet started, or with no price in the file', () => {
  const at = (rows, date) => summarizeProduct(rows, 60, { date, set: true, sources: FIXTURE.sources });
  // Only when every NDC on the card has a live row (note.mfp.partial).
  const other = clone(ELIQUIS);
  other.ndc = '90003000399';
  other.mfp = null;
  const partial = at([ELIQUIS, other], '2026-11-08');
  assert.equal(partial.reference.kind, 'part_d');
  assert.equal(partial.compare.form, 'plain', 'the multiple is against Part D, never the negotiated price');
  assert.deepEqual([partial.mfp.status, partial.mfp.live, partial.mfp.ndcs], ['partial', 1, 2]);
  assert.deepEqual(partial.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.partial', "Only 1 of this product's 2 NDCs has a Medicare negotiated price, so the card shows Part D's figure."],
  ]);
  assert.ok(partial.reference.alternates.some((a) => a.kind === 'mfp'), 'the negotiated price is in the panel');
  // With no Part D or Part B figure, the line says who is left without, in the singular when one
  // NDC is (W22: it said "The others have none." of one NDC).
  const bare = (r) => ({ ...clone(r), part_d: null, part_b: null });
  const one = at([bare(ELIQUIS), bare(other)], '2026-11-08');
  assert.equal(one.reference.missing, true);
  assert.deepEqual(one.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.partial.none.other', "Only 1 of this product's 2 NDCs has a Medicare negotiated price. The other has none."],
  ]);
  const third = { ...bare(other), ndc: '90003000398' };
  assert.deepEqual(at([bare(ELIQUIS), bare(other), third], '2026-11-08').mfp.notes.map((n) => n.text), [
    "Only 1 of this product's 3 NDCs has a Medicare negotiated price. The others have none.",
  ]);
  const twin = { ...bare(ELIQUIS), ndc: '00003089431' };
  assert.deepEqual(at([bare(ELIQUIS), twin, bare(other)], '2026-11-08').mfp.notes.map((n) => n.key), ['note.mfp.partial.none.many.other']);
  // Before it starts. The price after the first one (2027's) is a future price too, so it follows,
  // said the way note.mfp.next says it (it used to be left out).
  const soon = at([ELIQUIS], '2025-12-31');
  assert.equal(soon.reference.kind, 'part_d');
  assert.deepEqual(soon.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.upcoming', "Medicare's negotiated price for this drug starts on 2026-01-01: $4.145072 per tablet. Until then the card shows Part D's 2024 figure."],
    ['note.mfp.later', "Medicare's negotiated price from 2027-01-01: $4.257193 per tablet, $255.43 for the 60 tablets you set."],
  ]);
  // Selected with a start date but no price in the file (CMS's 2026-11-25 file prices every 2028
  // selection it kept, so no real row says this on 2026-12-02): one line, the same on every date,
  // with no CMS deadline built in. It used to switch on 2026-11-30 and say the 2028 prices were
  // not posted; they are, so that line and its date are gone.
  const unpriced = clone(ELIQUIS);
  unpriced.mfp.prices = [{ effective_date: '2029-01-01', end_date: null }];
  for (const d of ['2026-11-30', '2026-12-02', '2027-12-01']) {
    const u = at([unpriced], d);
    assert.equal(u.mfp.status, 'unpriced', d);
    assert.deepEqual(u.mfp.notes.map((n) => [n.key, n.text]), [
      ['note.mfp.unpriced', "Medicare picked this drug for a negotiated price that starts on 2029-01-01. Our copy of CMS's file does not have the price yet."],
    ], d);
  }
  // A 2028 price, as CMS's file of 2026-11-25 gives it, is a future price on 2026-12-02: after the
  // next (2027) line and said the same way, each naming itself ("Medicare's negotiated price from
  // 2027-01-01: ...", then "... from 2028-01-01: ..."; decision 82), and the card's price stays 2026's.
  const y2028 = clone(ELIQUIS);
  y2028.mfp.prices = [...y2028.mfp.prices.map((e, i) => (i === 1 ? { ...e, end_date: '2027-12-31' } : e)), { ...y2028.mfp.prices[1], effective_date: '2028-01-01', end_date: null, unit_price: { ...y2028.mfp.prices[1].unit_price, value: 4.40044 } }];
  const dec2 = at([y2028], '2026-12-02');
  assert.deepEqual([dec2.reference.kind, dec2.reference.label, dec2.reference.range.min.value], ['mfp', 'Medicare negotiated price, 2026', 4.145072]);
  assert.deepEqual(dec2.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.next', "Medicare's negotiated price from 2027-01-01: $4.257193 per tablet, $255.43 for the 60 tablets you set."],
    ['note.mfp.later', "Medicare's negotiated price from 2028-01-01: $4.40044 per tablet, $264.03 for the 60 tablets you set."],
    ['note.mfp.partd_moved', "Part D's 2024 figure is in Sources and method. It is from before this negotiated price began on 2026-01-01."],
  ]);
  assert.ok(!dec2.mfp.notes.some((n) => /not (yet )?(posted|published)|2026-11-30|don't know/.test(n.text)), 'nothing says a posted price is missing');
  // In 2027 the 2028 price is the next one; from 2028-01-01 it is the card's price.
  assert.deepEqual(at([y2028], '2027-06-01').mfp.notes.map((n) => n.key), ['note.mfp.next', 'note.mfp.partd_moved']);
  assert.match(at([y2028], '2027-06-01').mfp.notes[0].text, /^Medicare's negotiated price from 2028-01-01: \$4\.40044 per tablet/);
  const in2028 = at([y2028], '2028-01-01');
  assert.deepEqual([in2028.reference.label, in2028.reference.range.min.value, in2028.mfp.notes.map((n) => n.key)], ['Medicare negotiated price, 2028', 4.40044, ['note.mfp.partd_moved']]);
  // Not started yet, with a renegotiated price after the first (Tradjenta: 2027, then 2028): the
  // upcoming line names the first; the later one follows, said the same way as note.mfp.next.
  const reneg = clone(y2028);
  reneg.mfp.prices = reneg.mfp.prices.slice(1);
  assert.deepEqual(at([reneg], '2026-12-02').mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.upcoming', "Medicare's negotiated price for this drug starts on 2027-01-01: $4.257193 per tablet. Until then the card shows Part D's 2024 figure."],
    ['note.mfp.later', "Medicare's negotiated price from 2028-01-01: $4.40044 per tablet, $264.03 for the 60 tablets you set."],
  ]);
  // Selected for 2028 only (Trulicity, Rexulti): before 2028 it is upcoming, as a 2027 drug was.
  const only2028 = clone(y2028);
  only2028.mfp.prices = only2028.mfp.prices.slice(2);
  assert.deepEqual(at([only2028], '2026-12-02').mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.upcoming', "Medicare's negotiated price for this drug starts on 2028-01-01: $4.40044 per tablet. Until then the card shows Part D's 2024 figure."],
  ]);
  assert.equal(at([only2028], '2026-12-02').reference.kind, 'part_d');
  // No negotiated price at all: nothing said.
  const none = at(rowsNamed('METFORMIN'), '2026-11-08');
  assert.deepEqual([none.mfp.status, [...none.mfp.notes]], ['none', []]);
  // Every card that shows a Medicare figure says the honesty line.
  for (const p of groupProducts(LINKED)) {
    const x = summarizeProduct(p.rows, 1, { date: '2026-11-08' });
    if (!x.reference.missing) assert.ok(x.reference.notes.some((n) => n.text === NOT_YOUR_PRICE), p.name);
  }
});

// ---- FX-01, FX-02: where the starting quantity came from ----

test('packageCount and the FDA package start: fewer than 30 tablets in every listed package (FX-02)', () => {
  assert.equal(packageCount('60 TABLET, FILM COATED in 1 BOTTLE, PLASTIC (0003-0894-21)'), 60);
  assert.equal(packageCount('14 TABLET in 1 BLISTER PACK (0000-0000-00)'), 14);
  assert.equal(packageCount('1 BLISTER PACK in 1 CARTON (0000-0000-01) / 14 TABLET in 1 BLISTER PACK'), 14);
  assert.equal(packageCount('3 BLISTER PACK in 1 CARTON (0000-0000-01) / 10 TABLET in 1 BLISTER PACK'), 30);
  assert.equal(packageCount('30 CAPSULE in 1 BOTTLE (0000-0000-02)'), 30);
  assert.equal(packageCount('4 FILM in 1 POUCH (0000-0000-03)'), 4);
  assert.equal(packageCount('6 LOZENGE in 1 BOX'), 6);
  for (const bad of ['10 mL in 1 VIAL', null, undefined, '', 42]) assert.equal(packageCount(bad), null, String(bad));
  const withPack = (desc) => {
    const r = clone(METFORMIN);
    r.identity.package_description = desc;
    return r;
  };
  const dq = defaultQuantity([withPack('14 TABLET in 1 BLISTER PACK (90001-001-01)')]);
  assert.deepEqual([dq.qty, dq.start, dq.package_qty, [...dq.chips], dq.placeholder], [14, 'package', 14, [14, 30, 60, 90], false]);
  assert.deepEqual({ ...dq.note }, { key: 'qty.reason.fda_count', text: "FDA's NDC Directory lists 14 tablets in one package, so the card starts there. Change it to match your label." });
  assert.match(dq.reason, /gives 14 tablets in one package for this product’s NDC \(“14 TABLET in 1 BLISTER PACK \(90001-001-01\)”\), fewer than 30, so the card starts at one package: 14\./);
  // 30 or more in a package, or NDCs that disagree: the starting number of 30.
  assert.equal(defaultQuantity([withPack('30 TABLET in 1 BOTTLE (90001-001-01)')]).start, 'rule30');
  const other = withPack('28 TABLET in 1 BLISTER PACK (90001-001-02)');
  other.ndc = '90001000102';
  assert.equal(defaultQuantity([withPack('14 TABLET in 1 BLISTER PACK (90001-001-01)'), other]).start, 'rule30');
  // On the card: the kicker and the phrase say it is one package.
  const s = summarizeProduct([withPack('14 TABLET in 1 BLISTER PACK (90001-001-01)')], 14);
  assert.equal(s.quantity.start, 'package');
  assert.equal(s.quantity.kicker, 'For 1 package: 14 tablets');
  assert.equal(s.quantity.vars.qty_phrase, '1 package (14 tablets)');
  assert.equal(summarizeProduct([withPack('14 TABLET in 1 BLISTER PACK (90001-001-01)')], 30).quantity.kicker, 'For the 30 tablets you set');
});

test('summarizeProduct: the quantity says where it came from; a placeholder holds the comparisons back (FX-01)', () => {
  const e30 = summarizeProduct(rowsNamed('ELIQUIS'), 30);
  assert.deepEqual([e30.quantity.start, e30.quantity.kicker], ['rule30', 'For 30 tablets, our starting number']);
  assert.deepEqual({ ...e30.quantity.note }, { key: 'qty.reason.rule30', text: '30 is a starting number, not your prescription. Change it to match your label.' });
  const e60 = summarizeProduct(rowsNamed('ELIQUIS'), 60);
  assert.deepEqual([e60.quantity.start, e60.quantity.kicker, e60.quantity.note], ['reader', 'For the 60 tablets you set', null]);
  assert.equal(summarizeProduct(rowsNamed('ELIQUIS'), 30, { set: true }).quantity.start, 'reader', 'the reader typed 30');
  // No package size: a placeholder, said on the card; no comparison and no F4 figure.
  const f = clone(FIXTULIN);
  f.identity = null;
  const p = summarizeProduct([f], 1, { fees: FEES });
  assert.deepEqual([p.quantity.start, p.quantity.placeholder, p.quantity.placeholder_key], ['placeholder', true, 'qty.placeholder']);
  assert.equal(p.quantity.kicker, 'For 1 mL, not a package');
  assert.equal(p.quantity.placeholder_line, "We don't know how much one package holds. Enter the amount on your label, in mL, to compare.");
  assert.equal(p.compare.form, 'placeholder');
  assert.deepEqual(p.compare.lines.map((l) => l.key), ['qty.placeholder']);
  assert.equal(p.compare.multiple, null);
  assert.equal(p.medicaid_fee.held, true);
  // Owner call 14: no multiple anywhere on a placeholder, not even the per-unit one. The spread
  // and each NDC's own spread are Missing with the card's line (they used to carry the plain
  // sentence and its multiple, which a page could still show).
  assert.equal(p.compare.kind, 'part_d');
  assert.deepEqual({ ...p.spread }, { missing: true, reason: p.quantity.placeholder_line, suppressed: 'placeholder' });
  assert.deepEqual(p.per_ndc.map((x) => [x.spread.missing, x.spread.suppressed]), [[true, 'placeholder']]);
  assert.equal(p.counts.with_spread, 1, 'the count still says the NDC has a comparison');
  assert.doesNotMatch(JSON.stringify([p.compare, p.spread, p.per_ndc.map((x) => [x.spread, x.alternate_spread])]), /times|×/);
  // Counted forms: the count line.
  const kit = clone(METFORMIN);
  kit.identity.dosage_form = 'KIT';
  kit.identity.package_description = '1 KIT in 1 CARTON (90001-001-01)';
  kit.ndc = '90001000101';
  const k = summarizeProduct([kit], 1);
  assert.deepEqual([k.quantity.start, k.quantity.placeholder_key], ['placeholder', 'qty.placeholder.count']);
  assert.equal(k.quantity.placeholder_line, "We don't know how much one package holds. Enter the count on your label to compare.");
  assert.deepEqual([k.spread.missing, k.spread.suppressed, k.spread.reason], [true, 'placeholder', k.quantity.placeholder_line]);
  // The reader's own number is held too, with the same line, and no figure of any kind.
  const kPaid = paidComparison(400, k);
  assert.deepEqual([kPaid.held, kPaid.form, kPaid.diff, kPaid.how, kPaid.sentence], [true, null, null, null, k.quantity.placeholder_line]);
  // Under a cent for the amount set: compare one unit instead (qty.tiny).
  const tiny = summarizeProduct(rowsNamed('METFORMIN'), 0.1, { set: true });
  assert.equal(tiny.compare.form, 'tiny');
  assert.match(tiny.compare.lines[0].text, /^This total is under 1 cent\. Compare the price for 1 tablet instead: \$0\.016/);
  assert.deepEqual([tiny.spread.missing, tiny.spread.suppressed, tiny.spread.reason], [true, 'tiny', tiny.compare.lines[0].text]);
  assert.ok(tiny.per_ndc.every((x) => x.spread.missing));
});

// ---- FX-11: why a card has no Medicare figure ----

test('summarizeProduct: why there is no Medicare figure, in the spec’s words (FX-11)', () => {
  const why = (rows) => {
    const s = summarizeProduct(rows, 1, { sources: FIXTURE.sources });
    return s.medicare_reason && [s.medicare_reason.key, s.medicare_reason.text];
  };
  assert.equal(why(rowsNamed('METFORMIN')), null, 'a card with a figure needs no reason');
  assert.deepEqual(why(rowsNamed('LEVOTHYROXINE')), ['reason.partd.outlier', 'CMS flags its 2024 Part D average per unit for this name as an outlier, so we do not use that average.']);
  assert.deepEqual(why(rowsNamed('TESTOSTERONE')), ['reason.partb.unit', 'Part B bills it per 1 MG. We could not turn that into a price per mL.']);
  // The crosswalk's "PER 1000 UNITS" is not written "per PER".
  assert.deepEqual(why(rowsNamed('HEPARIN')), ['reason.partb.unit', 'Part B bills it per 1000 UNITS. We could not turn that into a price per mL.']);
  const apap = (fields) => [{ ...clone(APAP), ...fields }];
  assert.deepEqual(why(apap({})), ['reason.fallback', 'We could not safely match this to a Medicare figure. The details are in Sources and method.']);
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'otc_no_exact_name' } })), ['reason.partd.otc', "Sold without a prescription. Part D's file leaves those drugs out."]);
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'otc_monograph', name: 'Acetaminophen' } }))[0], 'reason.partd.otc_rx_row');
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'mixed_units', name: 'Apap', units: { EA: 4, ML: 2 } } })), [
    'reason.partd.mixed_units',
    "Products under Part D's name Apap are priced in different units (EA, ML), and tablet is not the clear majority, so we do not use it.",
  ]);
  // 141 characters with the units, past the cap of 140: the units stay in the panel.
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'mixed_units', name: 'Acetaminophen', units: { EA: 4, ML: 2 } } })), [
    'reason.partd.mixed_units',
    "Products under Part D's name Acetaminophen are priced in different units, and tablet is not the clear majority, so we do not use it.",
  ]);
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'no_brand_name', name: 'Acetaminophen ER' } })), [
    'reason.partd.other_form',
    "Medicare Part D's 2024 file has Acetaminophen ER only in another form or release, such as extended-release, so we do not use it.",
  ]);
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'no_generic_name' } }))[0], 'reason.partd.no_row');
  assert.deepEqual(why(apap({ part_d_unmatched: { code: 'not_in_data_year', start: '2025-03-01' } })), [
    'reason.partd.not_in_year',
    "FDA lists this product as first marketed on 2025-03-01, after 2024, so Part D's 2024 figure cannot include it.",
  ]);
  assert.deepEqual(why(apap({ part_b_unmatched: 'ambiguous_crosswalk' })), ['reason.partb.ambiguous', 'This NDC is listed under more than one Part B billing code, so no single limit applies.']);
  assert.deepEqual(why(apap({ part_b_unmatched: 'not_in_crosswalk' })), [
    'reason.partb.not_in_crosswalk',
    "This NDC is not in Medicare Part B's NDC-to-billing-code list for Oct 1 to Dec 31, 2026.",
  ]);
  // A long Part D name keeps the line within its cap: the units go first, then the wording shortens.
  const long = why(apap({ part_d_unmatched: { code: 'mixed_units', name: 'Acetaminophen-Codeine Phosphate', units: { EA: 4, ML: 2 } } }));
  assert.equal(long[0], 'reason.partd.mixed_units');
  assert.ok(long[1].length <= 140, long[1]);
  assert.doesNotMatch(long[1], /\(EA, ML\)/);
  assert.equal(long[1], "Products under Part D's name Acetaminophen-Codeine Phosphate mix units, and tablet is not the clear majority, so we do not use it.");
});

// ---- The showcase cards on the real data (data/drugs.json of 2026-12-02) ----

// The figures of the NADAC file of 2026-12-02 and CMS's negotiated price file of 2026-11-25, on
// 2026-12-02. Moved since the 2026-11-04 build (the same core over that file still gives its
// figures: $3.56, 13.1×, $14.06; Eliquis $331.29): aripiprazole's NADAC rose from $0.11861 to
// $0.12366 a tablet (eff. 2026-11-18), so $3.71, 12.5× and $14.21; Eliquis's from $5.52144 to
// $5.52099, so $331.26. The 2026-11-25 file adds Eliquis's 2028 price, a future price after the
// 2027 one (note.mfp.later), never the card's.
test('the showcase cards on the real data: aripiprazole 10 mg × 30 and Eliquis 5 mg × 60', (t) => {
  const real = realProducts(t);
  if (!real) return;
  const { doc, products } = real;
  if (doc.sources.nadac.as_of_date !== '2026-12-02' || doc.sources.mfp.as_of_date !== '2026-11-25') {
    t.skip(`data/drugs.json is the NADAC file of ${doc.sources.nadac.as_of_date}, not the 2026-12-02 build these figures are from`);
    return;
  }
  real.context = real.context || partDNameContext(products.flatMap((p) => p.rows));
  const card = (name, qty) => {
    const p = products.find((x) => x.name === name);
    assert.ok(p, name);
    return summarizeProduct(p.rows, qty, { partDContext: real.context, date: '2026-12-02', fees: doc.medicaid_dispensing_fees, sources: doc.sources });
  };
  const a = card('ARIPIPRAZOLE 10 MG TABLET', 30);
  assert.deepEqual([a.quantity.start, a.quantity.kicker], ['rule30', 'For 30 tablets, our starting number']);
  assert.deepEqual([a.pack.label, a.pack.min.value, a.pack.arith], ['Average invoice price (NADAC)', 3.71, '30 × $0.12366 per tablet']);
  assert.deepEqual([a.reference.label, a.reference.pack.min.value, a.reference.arith], ['Medicare Part D gross cost, 2024', 46.5, '30 × $1.54994 per tablet, 2024 average']);
  assert.deepEqual(a.reference.notes.map((n) => n.key), ['note.partd.hero', 'note.partd.full', 'honesty.not_your_price']);
  assert.deepEqual([a.compare.form, a.compare.hero, a.compare.words], ['plain', '12.5×', '12.5 times']);
  assert.deepEqual(a.compare.lines.map((l) => [l.key, l.text]), [
    ['compare.partd.plain.more', "Medicare Part D's 2024 average gross cost per tablet is 12.5 times the average invoice price in the NADAC file of 2026-12-02."],
    ['compare.partd.years', "Part D's 2024 figure and this 2026 NADAC are from different years, and only Part D's includes dispensing fees and tax."],
    ['compare.f2', 'No public file says who keeps the difference. It could be the pharmacy, the plan or its pharmacy benefit manager (PBM).'],
    ['compare.f2.rebates', 'Drug-maker rebates are in neither figure.'],
  ]);
  assert.equal(a.medicaid_fee.formula, '$3.71 NADAC + $10.50 median Medicaid dispensing fee = $14.21');
  assert.equal(a.medicaid_fee.min.value, 14.21);
  const e = card('ELIQUIS 5 MG TABLET', 60);
  assert.deepEqual([e.pack.min.value, e.pack.arith], [331.26, '60 × $5.52099 per tablet']);
  assert.deepEqual([e.reference.kind, e.reference.label, e.reference.pack.min.value, e.reference.arith], ['mfp', 'Medicare negotiated price, 2026', 248.7, '60 × $4.145072 per tablet']);
  assert.deepEqual(e.reference.alternates.map((x) => [x.label, x.pack.min.value]), [['Medicare Part D gross cost, 2024', 578.22]]);
  assert.deepEqual(e.mfp.notes.map((n) => [n.key, n.text]), [
    ['note.mfp.next', "Medicare's negotiated price from 2027-01-01: $4.257193 per tablet, $255.43 for the 60 tablets you set."],
    ['note.mfp.later', "Medicare's negotiated price from 2028-01-01: $4.40044 per tablet, $264.03 for the 60 tablets you set."],
    ['note.mfp.partd_moved', "Part D's 2024 figure is in Sources and method. It is from before this negotiated price began on 2026-01-01."],
  ]);
  assert.deepEqual(e.compare.lines.map((l) => l.key), ['compare.mfp.none', 'compare.mfp.below', 'compare.mfp.below.why']);
  assert.equal(e.medicaid_fee.formula, '$331.26 NADAC + $10.50 median Medicaid dispensing fee = $341.76');
});

// ---- FX-05: one Part D average across a name's products; FX-04: NADAC that moved a lot ----

// Products under METFORMIN's Part D name ("Metformin Hcl", $0.0711 per EA), each a clone with its
// own NADAC description and price.
const underMetformin = (name, ndc, nadac, part_d = {}) => {
  const r = clone(METFORMIN);
  r.name = name;
  r.ndc = ndc;
  r.nadac.value = nadac;
  Object.assign(r.part_d, part_d);
  return r;
};

test('nameWideTests: a Part D name is flagged when its products read both ways, sit 3× apart, or its makers do (FX-05)', () => {
  assert.equal(NAME_WIDE_PRODUCT_FACTOR, 3);
  assert.equal(NAME_WIDE_MAKER_FACTOR, 1.5);
  const key = METFORMIN.part_d.key;
  const test1 = (rows) => nameWideTests(rows).get(key);
  // Rule a: $0.0711 is 1.42 times one product's $0.05 and 0.89 times the other's $0.08.
  const flip = test1([underMetformin('A 500 MG TABLET', '90001000301', 0.05), underMetformin('B 500 MG TABLET', '90001000401', 0.08)]);
  assert.deepEqual([flip.flagged, flip.test, flip.flip, flip.apart, flip.maker, flip.products, flip.lo, flip.hi], [true, 'flip', true, false, false, 2, 0.05, 0.08]);
  assert.equal(flip.partd_name, 'Metformin Hcl');
  // Rule b: both read above, but $0.01 and $0.03 are exactly 3 times apart.
  const apart = test1([underMetformin('A 500 MG TABLET', '90001000301', 0.01), underMetformin('B 500 MG TABLET', '90001000401', 0.03)]);
  assert.deepEqual([apart.flagged, apart.test, apart.flip, apart.apart], [true, 'apart', false, true]);
  assert.equal(test1([underMetformin('A 500 MG TABLET', '90001000301', 0.01), underMetformin('B 500 MG TABLET', '90001000401', 0.0299)]).flagged, false, 'just under 3 times');
  // A product's median is the lower median of its own NDCs.
  const med = test1([
    underMetformin('A 500 MG TABLET', '90001000301', 0.01),
    underMetformin('A 500 MG TABLET', '90001000302', 0.02),
    underMetformin('A 500 MG TABLET', '90001000303', 0.5),
    underMetformin('B 500 MG TABLET', '90001000401', 0.03),
  ]);
  assert.deepEqual([med.lo, med.hi, med.products], [0.02, 0.03, 2]);
  // Rule d, one product: makers sorted by average, the one where claims first reach half.
  const makers = [['Maker Y', 40, 0.2], ['Maker X', 60, 0.04]];
  const one = test1([underMetformin('A 500 MG TABLET', '90001000301', 0.02, { makers })]);
  assert.deepEqual([one.flagged, one.test, one.flip, one.apart, one.maker], [true, 'maker', false, false, true]);
  assert.deepEqual({ ...one.median_maker }, { name: 'Maker X', claims: 60, avg: 0.04 });
  assert.equal(one.maker_ratio, 0.0711 / 0.04);
  // Exactly 1.5 times is flagged; half the claims exactly is enough.
  const exact = (avg) => test1([underMetformin('A 500 MG TABLET', '90001000301', 0.5, { avg_per_unit: { ...METFORMIN.part_d.avg_per_unit, value: avg }, makers: [['P', 50, 0.5], ['Q', 50, 3]] })]);
  assert.equal(exact(0.75).maker, true);
  assert.equal(exact(0.75).median_maker.name, 'P');
  assert.equal(exact(0.7499).maker, false);
  // No makers, one product: nothing to test.
  assert.equal(test1([underMetformin('A 500 MG TABLET', '90001000301', 0.02)]).flagged, false);
  // Rows without a usable Part D figure (the outlier flag, another unit) are left out.
  const out = underMetformin('B 500 MG TABLET', '90001000401', 0.08, { outlier: true });
  assert.equal(test1([underMetformin('A 500 MG TABLET', '90001000301', 0.05), out]).products, 1);
  assert.equal(nameWideTests([APAP, HEPARIN]).size, 0);
  // Read from a partDNameContext(); a hand-made context, or none, gives no test.
  const rows = [underMetformin('A 500 MG TABLET', '90001000301', 0.05), underMetformin('B 500 MG TABLET', '90001000401', 0.08)];
  assert.equal(nameWide(rows[0], partDNameContext(rows)).test, 'flip');
  assert.equal(nameWide(rows[0], new Map()), null);
  assert.equal(nameWide(rows[0]), null);
  assert.equal(nameWide(APAP, partDNameContext(rows)), null);
});

test('summarizeProduct: a flagged Part D name shows both figures and no multiple, and says which test applied', () => {
  const a = underMetformin('A 500 MG TABLET', '90001000301', 0.05);
  const b = underMetformin('B 500 MG TABLET', '90001000401', 0.08);
  const context = partDNameContext([a, b]);
  const s = summarizeProduct([a], 30, { partDContext: context });
  assert.equal(s.compare.form, 'name_wide');
  assert.equal(s.compare.headline, 'One Part D average covers every strength and form of Metformin Hcl');
  assert.deepEqual(s.compare.lines.map((l) => [l.key, l.text]), [
    ['compare.name_wide.flip', 'Set against that one average, some products under this name come out above their average invoice price and some below.'],
    // Spec: compare.no_multiple comes after the name-wide reason line, then compare.partd.years.
    ['compare.no_multiple', 'So we show both figures, but no multiple.'],
    ['compare.partd.years', "Part D's 2024 figure and this 2026 NADAC are from different years, and only Part D's includes dispensing fees and tax."],
  ]);
  assert.deepEqual([s.compare.shown, s.compare.hero, s.compare.words], [false, say('value.not_compared'), null]);
  assert.equal(s.compare.multiple.min.value, divideMoney(0.0711, 0.05, 10), 'the multiple stays for Sources and method');
  assert.equal(s.compare.name_wide.test, 'flip');
  // No plain sentence anywhere on the summary.
  assert.equal(s.spread.suppressed, 'name_wide');
  assert.equal(s.spread.sentence, s.compare.lines[0].text);
  assert.equal(s.spread.headline, s.compare.headline);
  assert.doesNotMatch(JSON.stringify([s.compare.lines, s.spread.sentence]), / times the average invoice price/);
  // Without the context there is no test, so the plain sentence (and the page must pass it).
  assert.equal(summarizeProduct([a], 30).compare.form, 'plain');
  assert.equal(summarizeProduct([a], 30).spread.suppressed, null);
  // The other tests' lines.
  const lo = underMetformin('A 500 MG TABLET', '90001000301', 0.01);
  const hi = underMetformin('B 500 MG TABLET', '90001000401', 0.03);
  assert.deepEqual(summarizeProduct([lo], 30, { partDContext: partDNameContext([lo, hi]) }).compare.lines[0], {
    key: 'compare.name_wide.apart',
    text: 'The products under this name have average invoice prices from $0.01 to $0.03 per tablet.',
  });
  const m = underMetformin('A 500 MG TABLET', '90001000301', 0.02, { makers: [['Maker Y', 40, 0.2], ['Maker X', 60, 0.04]] });
  assert.deepEqual(summarizeProduct([m], 30, { partDContext: partDNameContext([m]) }).compare.lines[0], {
    key: 'compare.name_wide.maker',
    text: "At least half of this name's 2024 Part D claims were at makers averaging a third or more below the overall average.",
  });
  // An extreme gap leads: extreme, then name-wide, then time gap, then plain.
  const x = underMetformin('A 500 MG TABLET', '90001000301', 0.001);
  assert.equal(summarizeProduct([x], 30, { partDContext: partDNameContext([x, b]) }).compare.form, 'extreme');
});

// The weekly history the builder keeps on each row (row.nadac_history: the first week, the lowest
// and the highest filed value, and on some NDCs the weekly values as runs).
const history = (low, lowWeek, high, highWeek, series) => ({
  from: '2026-01-07',
  low: { ...METFORMIN.nadac, value: low, as_of_date: lowWeek, effective_date: lowWeek },
  high: { ...METFORMIN.nadac, value: high, as_of_date: highWeek, effective_date: highWeek },
  ...(series ? { series } : {}),
});
const WEEKS = { nadac: { history: { weeks: ['2026-01-07', '2026-01-14', '2026-01-21', '2026-01-28'] } } };

test('timeGap: any NDC, or the product’s weekly lower median, moved 3 times or more (FX-04)', () => {
  assert.equal(TIME_GAP_FACTOR, 3);
  const withHistory = (ndc, h) => ({ ...clone(METFORMIN), ndc, nadac_history: h });
  const moved = timeGap([withHistory('90001000101', history(0.01, '2026-05-20', 0.0301, '2026-01-07'))], WEEKS);
  assert.deepEqual(
    { ...moved, lo: { ...moved.lo }, hi: { ...moved.hi } },
    { moved: 'ndc', ndc: '90001000101', one_ndc: false, ratio: 0.0301 / 0.01, lo: { value: 0.01, date: '2026-05-20' }, hi: { value: 0.0301, date: '2026-01-07' }, span_start: '2026-01-07', ndcs_moved: 1 },
  );
  assert.equal(timeGap([withHistory('90001000101', history(0.01, '2026-05-20', 0.03, '2026-01-07'))]).ratio, 3, 'exactly 3 times');
  assert.equal(timeGap([withHistory('90001000101', history(0.01, '2026-05-20', 0.0299, '2026-01-07'))]), null);
  assert.equal(timeGap([METFORMIN]), null, 'no history');
  // Of two NDCs, one moved: "one of its NDCs".
  const two = timeGap([withHistory('90001000101', history(0.01, '2026-05-20', 0.04, '2026-01-07')), withHistory('90001000102', history(0.02, '2026-05-20', 0.021, '2026-01-07'))]);
  assert.deepEqual([two.moved, two.ndc, two.one_ndc], ['ndc', '90001000101', true]);
  // The weekly lower median moved although no NDC did: NDCs that stop and start being priced.
  const series = [
    withHistory('90001000101', history(0.1, '2026-01-07', 0.1, '2026-01-07', [[0, 1, 0.1]])),
    withHistory('90001000102', history(0.1, '2026-01-07', 0.1, '2026-01-07', [[0, 1, 0.1]])),
    withHistory('90001000103', history(0.5, '2026-01-21', 0.5, '2026-01-21', [[2, 3, 0.5]])),
  ];
  const med = timeGap(series, WEEKS);
  assert.deepEqual([med.moved, med.ndc, med.one_ndc, med.ratio, med.ndcs_moved], ['median', null, false, 5, 0]);
  assert.deepEqual([{ ...med.lo }, { ...med.hi }], [{ value: 0.1, date: '2026-01-07' }, { value: 0.5, date: '2026-01-21' }]);
  assert.equal(timeGap(series).lo.date, null, 'without the weeks there are no dates for the median');
});

test('summarizeProduct: NADAC that moved a lot shows both figures and no multiple against Part D', () => {
  const r = { ...clone(METFORMIN), nadac_history: history(0.01, '2026-05-20', 0.0301, '2026-01-07') };
  const s = summarizeProduct([r], 30, { sources: { ...FIXTURE.sources, nadac: { ...FIXTURE.sources.nadac, ...WEEKS.nadac } } });
  assert.equal(s.compare.form, 'time_gap');
  assert.equal(s.compare.headline, 'This average invoice price changed a lot in 2026');
  assert.deepEqual(s.compare.lines.map((l) => [l.key, l.text]), [
    ['compare.time.body', "In NADAC files from 2026-01-07 to 2026-10-14, it ran from $0.01 to $0.0301 per tablet. Part D's figure is from 2024, so we do not compare them."],
  ]);
  assert.deepEqual([s.compare.shown, s.compare.hero, s.compare.time_gap.moved], [false, say('value.not_compared'), 'ndc']);
  assert.equal(s.spread.suppressed, 'time_gap');
  assert.equal(s.spread.sentence, s.compare.lines[0].text);
  // One NDC of two moved.
  const other = { ...clone(METFORMIN), ndc: '90001000199', nadac_history: history(0.014, '2026-05-20', 0.015, '2026-01-07') };
  const oneOf = summarizeProduct([r, other], 30).compare.lines[0];
  assert.equal(oneOf.key, 'compare.time.body.one');
  assert.match(oneOf.text, /, one of its NDCs ran from \$0\.01 to \$0\.0301 per tablet\./);
  // Name-wide comes first; an extreme gap before both.
  const b = underMetformin('B 500 MG TABLET', '90001000401', 0.08);
  const flip = { ...underMetformin('A 500 MG TABLET', '90001000301', 0.05), nadac_history: history(0.01, '2026-05-20', 0.0301, '2026-01-07') };
  assert.equal(summarizeProduct([flip], 30, { partDContext: partDNameContext([flip, b]) }).compare.form, 'name_wide');
  const big = { ...underMetformin('A 500 MG TABLET', '90001000301', 0.001), nadac_history: history(0.001, '2026-05-20', 0.0301, '2026-01-07') };
  assert.equal(summarizeProduct([big], 30).compare.form, 'extreme');
  // Part B is not tested against a past year.
  const pb = { ...clone(FIXTUMAB), nadac_history: history(10, '2026-05-20', 50, '2026-01-07') };
  assert.equal(summarizeProduct([pb], 4).compare.kind, 'part_b');
  assert.equal(summarizeProduct([pb], 4).compare.form, summarizeProduct([FIXTUMAB], 4).compare.form);
  assert.notEqual(summarizeProduct([pb], 4).compare.form, 'time_gap');
});

test('FX-04 and FX-05 on the real data: 39 products moved, and the named cards', (t) => {
  const real = realProducts(t);
  if (!real) return;
  const { doc, products } = real;
  if (doc.sources.nadac.as_of_date !== '2026-12-02') {
    t.skip(`data/drugs.json is the NADAC file of ${doc.sources.nadac.as_of_date}, not the 2026-12-02 build these counts are from`);
    return;
  }
  real.context = real.context || partDNameContext(products.flatMap((p) => p.rows));
  // The stage 2 measurement on the 2026-11-04 build was 34 products moved 3 times or more (3 only
  // by the weekly median); the same core over that file still gives 34. The yearly file of
  // 2026-12-02 stacks 48 weeks, not 44, and 5 more products moved within them (Eslicarbazepine
  // 600 mg, Isotretinoin 40 mg, Prednisolone 5 mg/5 mL, Verapamil ER and SR 240 mg): 39, none lost.
  const moved = products.filter((p) => timeGap(p.rows, doc.sources));
  assert.equal(moved.length, 39);
  assert.equal(moved.filter((p) => timeGap(p.rows, doc.sources).moved === 'median' && timeGap(p.rows, doc.sources).ndcs_moved === 0).length, 3);
  const card = (name) => summarizeProduct(products.find((p) => p.name === name).rows, 30, { partDContext: real.context, set: true, sources: doc.sources, date: '2026-12-02' });
  const tresiba = card('TRESIBA FLEXTOUCH 100 UNIT/ML');
  assert.equal(tresiba.compare.form, 'time_gap');
  assert.equal(tresiba.compare.lines[0].text, "In NADAC files from 2026-01-07 to 2026-12-02, it ran from $9.02986 to $32.51903 per mL. Part D's figure is from 2024, so we do not compare them.");
  assert.deepEqual([card('COLCHICINE 0.6 MG TABLET').compare.form, card('COLCHICINE 0.6 MG TABLET').compare.name_wide.test], ['name_wide', 'flip']);
  const carb = card('CARBINOXAMINE MALEATE 4 MG TAB').compare;
  assert.deepEqual([carb.form, carb.name_wide.test, carb.name_wide.maker_ratio], ['name_wide', 'maker', 6.0146310192087675]);
  assert.equal(card('ARIPIPRAZOLE 10 MG TABLET').compare.form, 'plain');
});

// tools/sweep_rules.mjs over the real data. The counts were first pinned to the stage 2
// measurement of the 2026-11-04 build (measure.json, "fresh"); they are now the 2026-12-02 build's
// (NADAC file of 2026-12-02, FDA directory of 2026-12-02, negotiated price file of 2026-11-25). The
// same core over the 2026-11-04 file still gives every 2026-11-04 count below, so each move is the
// data's, not a rule's. Moved with the 2026-12-02 data (+325 rows, -270; 43 product names gone, 38
// new): FX-01 placeholders 1,170 (EA 658 -> 659, ML 284 -> 283), ML or GM package readings 1,211 ->
// 1,213; FX-02 package-count starts 229 -> 223 (10 left: 8 are names gone from NADAC, such as
// STROMECTOL 3 MG TABLET and SUTAB 1.479-0.225-0.188 GM TAB, now SUTAB TABLET; DUAL ACTION PAIN
// 250-125 MG gained an NDC and GNP SLEEP AID 25 MG CAPLET's second NDC an FDA listing of 100, so
// both start at 30. 4 came, among them XOCOVA 125 MG at 7); FX-04 34 -> 39 products and 13 -> 14
// time-gap cards (48 weekly files, not 44); FX-05 267 -> 269 names, 1,052 -> 1,057 products,
// 7,500 -> 7,442 rows, 978 cards both (Diazepam* is a new maker-only name); FX-11 2,513 -> 2,504
// cards with no Medicare figure. The negotiated price counts on the NADAC file's date did not move
// (76 NDCs, 39 and 37 products): the 2026-11-25 file adds 2028 prices, which start after it.
// The notes from the 2026-11-04 build, kept:
// - FX-05: measured 255 names, 985 products, 7,248 rows, 918 cards. On the rows whose Part D key
//   and spread are what they were then, the core flags 252 names, 980 products and 7,240 rows,
//   and agrees name by name on 1,392 of the 1,395 names; the other 3 (Ciprofloxacin HCl*,
//   Metronidazole*, Prednisolone Sodium Phosphate*: 5 products, 8 rows) lost every Part D row to
//   the later join checks (multi_route_minority, mixed_units). Those joins added 696 rows and 95
//   names, so 267 names, 1,052 products and 7,500 rows on 2026-11-04. Cards: 909 of the 918 are still
//   name-wide; Ciprofloxacin (3) and Metronidazole (1) have no Medicare figure now, and Xarelto (5)
//   is a negotiated-price card; 69 more are new, mostly cards that had no Part D figure then.
// - FX-04: 34 products, as measured; of the 16 that showed a plain Part D sentence then, 13 are
//   time-gap cards, Bimatoprost is name-wide (the lead order puts FX-05 first) and the two Fiasp
//   cards are negotiated-price cards.
test('sweep_rules: the stage 2 rules over every product of the real data, as measured', async (t) => {
  const real = realProducts(t);
  if (!real) return;
  const { doc, products } = real;
  if (doc.sources.nadac.as_of_date !== '2026-12-02' || doc.sources.mfp.as_of_date !== '2026-11-25') {
    t.skip(`data/drugs.json is the NADAC file of ${doc.sources.nadac.as_of_date}, not the 2026-12-02 build these counts are from`);
    return;
  }
  const { sweep } = await import('../tools/sweep_rules.mjs');
  const s = sweep(doc);
  // FX-01: 189 placeholder starts; none shows a multiple, and the reader's number is held on every one.
  // 1,170 (EA 659, GM 216, ML 283, mixed 12) before decision 94: 981 of them now start at Medicaid's
  // average fill, held the same way (982 until decision 99 refused VOQUEZNA DUAL PAK's, whose
  // fee-for-service and managed care averages are 7.7 times apart).
  assert.deepEqual([s.fx01.placeholder, s.fx01.placeholder_by_unit], [189, { EA: 131, GM: 8, ML: 38, mixed: 12 }]);
  assert.deepEqual([s.fx01.multiple_shown_on_placeholder, s.fx01.paid_held_on_placeholder], [0, 189]);
  assert.deepEqual([s.fx01.fill, s.fx01.fill_by_unit, s.fx01.multiple_shown_on_fill, s.fx01.paid_held_on_fill], [981, { EA: 528, GM: 208, ML: 245 }, 0, 981]);
  assert.equal(s.fx01.paid_held_at_start, 189 + 981);
  assert.equal(s.fx01.is_package, 223 + 1213, 'FX-02 counts and the 1,213 ML or GM package readings');
  // FX-02: 223 oral solids start at one FDA package count, with this build's spread of counts.
  assert.equal(s.fx02.package_count_starts, 223);
  assert.deepEqual(s.fx02.by_count, { 1: 9, 2: 1, 3: 4, 4: 9, 6: 8, 7: 1, 8: 5, 9: 6, 10: 8, 12: 11, 14: 13, 15: 2, 16: 10, 18: 4, 20: 31, 21: 3, 24: 71, 25: 11, 28: 16 });
  assert.deepEqual(s.fx02.fda_chip_over_cap, []);
  for (const want of ['XOFLUZA 80 MG TABLET: 1', 'XOFLUZA 40 MG TABLET: 1', 'NURTEC ODT 75 MG TABLET: 8', 'DIFICID 200 MG TABLET: 20', 'METHYLPREDNISOLONE 4 MG DOSEPK: 21', 'XOCOVA 125 MG TABLET: 7']) assert.ok(s.fx02.list.includes(want), want);
  // FX-04: 39 products; every Part D comparison still names its data year.
  assert.equal(s.fx04.products, 39);
  assert.equal(s.fx04.cards_time_gap_set, 14);
  assert.deepEqual(s.fx04.part_d_cards_without_a_year, []);
  for (const name of ['TRESIBA FLEXTOUCH 100 UNIT/ML', 'DAPAGLIFLOZIN-METFORMIN ER 10-1,000 MG TABLET']) assert.ok(s.fx04.list.includes(`${name}: part_d:time_gap`), name);
  assert.ok(s.fx04.list.includes('BIMATOPROST 0.03% EYE DROPS: part_d:name_wide'));
  // FX-05 today (see above for the measured 255 / 985 / 7,248 / 918, and 267 / 1,052 / 7,500 / 978 on 2026-11-04).
  // 269 / 1,057 / 7,442 / 978 before decision 91: the names CMS cut at 30 characters join, and one is flagged.
  assert.deepEqual([s.fx05.names_flagged, s.fx05.products_flagged, s.fx05.rows_flagged, s.fx05.cards_name_wide_set], [270, 1060, 7475, 981]);
  assert.ok(s.fx05.maker_only.includes('Carbinoxamine Maleate'));
  // MFP: 76 NDCs in force on the NADAC file's date, 39 products with one on some NDC, 37 with one
  // on every NDC (the two dapagliflozin products have NDCs outside the negotiated price).
  assert.deepEqual([s.mfp.rows_live, s.mfp.products_some_ndc_live, s.mfp.cards_negotiated], [76, 39, 37]);
  // FX-11: every card with no Medicare figure says a specific reason; none falls back. 2,504 before
  // decision 91: 13 cards gain a Part D figure through a cut name, and the clotrimazole cream loses one.
  assert.equal(s.fx11.cards_without_medicare, 2492);
  assert.deepEqual(s.fx11.fallback, []);
  // The named cards.
  real.context = real.context || partDNameContext(products.flatMap((p) => p.rows));
  const rowsOf = (name) => products.find((p) => p.name === name).rows;
  const at = (name, qty, set) => summarizeProduct(rowsOf(name), qty, { partDContext: real.context, set, sources: doc.sources, date: '2026-12-02' });
  // ADVAIR 250-50 DISKUS was a placeholder (priced per EA, one blister). Since decision 94 it starts at
  // Medicaid's average fill, 30,670,978 EA over 457,464 prescriptions = 67.0 each (about one Diskus
  // of 60), and $400 is held the same way until a count is set.
  const dqAdvair = defaultQuantity(rowsOf('ADVAIR 250-50 DISKUS'));
  assert.deepEqual([dqAdvair.start, dqAdvair.qty, dqAdvair.fill.value], ['fill', 67, 30670978 / 457464]);
  const advair = at('ADVAIR 250-50 DISKUS', dqAdvair.qty, false);
  assert.deepEqual([advair.quantity.start, advair.compare.form, advair.compare.shown, advair.spread.suppressed], ['fill', 'fill', false, 'fill']);
  const held = paidComparison(400, advair);
  assert.deepEqual([held.held, held.diff, held.sentence], [true, null, say('qty.fill.held')]);
  // ASMANEX TWISTHALER 220 MCG #30 stays a placeholder: the rebate program counts its prescriptions
  // in another unit than NADAC's EA.
  const dqAsmanex = defaultQuantity(rowsOf('ASMANEX TWISTHALER 220 MCG #30'));
  assert.deepEqual([dqAsmanex.start, dqAsmanex.fill.code], ['placeholder', 'units_disagree']);
  const asmanex = at('ASMANEX TWISTHALER 220 MCG #30', dqAsmanex.qty, false);
  assert.deepEqual([asmanex.quantity.start, asmanex.compare.form, asmanex.compare.shown, asmanex.spread.suppressed], ['placeholder', 'placeholder', false, 'placeholder']);
  const heldP = paidComparison(400, asmanex);
  assert.deepEqual([heldP.held, heldP.diff, heldP.sentence], [true, null, "We don't know how much one package holds. Enter the count on your label to compare."]);
  // At 60: a dollar difference against the NADAC total of 60 × $3.12138 = $187.2828, no multiple
  // ($3.12178 in the 2026-11-04 file).
  const advair60 = at('ADVAIR 250-50 DISKUS', 60, true);
  const paid60 = paidComparison(400, advair60);
  assert.equal(paid60.sentence, 'For the 60 each you set, $400.00 is $212.72 more than the average invoice price ($187.28).');
  assert.equal(paid60.diff.min, 212.7172);
  assert.equal(advair60.compare.form, 'name_wide');
  assert.doesNotMatch(JSON.stringify(paid60), /times|×/);
  // Amoxicillin 250 mg/5 mL at 100 mL: $12 against NADAC totals of $2.439 to $3.033, from the
  // unrounded totals (12 − 3.033 = 8.967, 12 − 2.439 = 9.561); $2.446 to $3.053 on 2026-11-04.
  const amox = paidComparison(12, at('AMOXICILLIN 250 MG/5 ML SUSP', 100, true));
  assert.deepEqual({ ...amox.diff }, { min: 8.967, max: 9.561 });
  assert.equal(amox.sentence, 'For the 100 mL you set, $12.00 is $8.97 to $9.56 more than the average invoice price, which runs $2.44 to $3.03 by NDC.');
  // XOFLUZA: FDA lists one tablet in one package, so the card starts there, with FDA's chip first.
  const xof = defaultQuantity(rowsOf('XOFLUZA 80 MG TABLET'));
  assert.deepEqual([xof.qty, xof.start, xof.is_package, [...xof.chips], xof.fda_chip.text, xof.note.text], [1, 'package', true, [1, 30, 60, 90], '1 (FDA package)', "FDA's NDC Directory lists 1 tablet in one package, so the card starts there. Change it to match your label."]);
  assert.equal(at('XOFLUZA 80 MG TABLET', 1, false).quantity.kicker, 'For 1 package: 1 tablet');
  for (const [name, qty] of [['NURTEC ODT 75 MG TABLET', 8], ['DIFICID 200 MG TABLET', 20], ['METHYLPREDNISOLONE 4 MG DOSEPK', 21]]) {
    assert.deepEqual([defaultQuantity(rowsOf(name)).qty, defaultQuantity(rowsOf(name)).start], [qty, 'package'], name);
  }
});

// FX-11: each row with no Part D figure says its own reason, from the builder's code (W11, J14).
// The old card said one paragraph listing every reason (PART_D_UNMATCHED_REASON); decision 47 left
// storing the per-row reason for a schema change, which openbill.drugs/4 made.
test('FX-11: every Part D code the builder writes has its own reason line, and a refused row is never "no row"', () => {
  // The builder's codes (PART_D_UNMATCHED in tools/build_drugs.py) and the core's agree, so no
  // code the build writes falls through to reason.fallback.
  const py = readFileSync(new URL('../tools/build_drugs.py', import.meta.url), 'utf8');
  const at = py.indexOf('PART_D_UNMATCHED = {');
  const block = py.slice(at).split(/\r?\n\}\r?\n/)[0];
  const codes = [...block.matchAll(/^    "([a-z_]+)":/gm)].map((m) => m[1]).sort();
  assert.ok(codes.length >= 19, `read ${codes.length} codes`);
  assert.deepEqual([...PART_D_REASON_CODES], codes);
  const sources = { partd: { period: '2024-01-01/2024-12-31' }, asp_limits: { period: '2026-10-01/2026-12-31' } };
  const why = (u, extra = {}) => referencePrice({ ...clone(METFORMIN), part_d: null, part_b: null, part_d_unmatched: u, ...extra }, { sources }).part_d_reason;
  // Regression (decision 47): amoxicillin 500 mg capsules have a Part D row that the builder
  // refused for mixed units; the line names that row and never says there is none.
  const amox = why({ code: 'mixed_units', name: 'Amoxicillin', units: { EA: 40, ML: 31 } });
  assert.equal(amox, "Products under Part D's name Amoxicillin are priced in different units (EA, ML), and tablet is not the clear majority, so we do not use it.");
  assert.doesNotMatch(amox, /no row/);
  // no_brand_name / no_generic_name: "another form" when the builder names a Part D row of that
  // name in another form or release, "no row" only when it names none.
  assert.equal(why({ code: 'no_generic_name', name: 'Nifedipine ER' }), "Medicare Part D's 2024 file has Nifedipine ER only in another form or release, such as extended-release, so we do not use it.");
  // Reworded after the stage 2 review (F-B, decision 75): CMS files some names cut at 30 characters,
  // so the line no longer says the file has no row, or that the drug is OTC or under 11 claims.
  assert.equal(why({ code: 'no_brand_name' }), "We found no row under this name in Medicare Part D's 2024 file. CMS shortens some long names, and leaves out drugs with under 11 claims.");
  assert.equal(why({ code: 'otc_no_exact_name' }), say('reason.partd.otc'));
  assert.equal(why({ code: 'not_in_data_year', start: '2025-03-01' }), "FDA lists this product as first marketed on 2025-03-01, after 2024, so Part D's 2024 figure cannot include it.");
  assert.equal(why({ code: 'no_value' }), "Part D's row for this drug has no per-unit figure for 2024.");
  // A code whose words are missing (no Part D name for a route code) or a code the core does not
  // know says reason.fallback, never a guess.
  assert.equal(why({ code: 'multi_route_tie' }), say('reason.fallback'));
  assert.equal(why({ code: 'a_new_code' }), say('reason.fallback'));
  assert.equal(why(undefined), say('reason.fallback'));
  // A long Part D name keeps mixed_units under its cap: the units go, then "mix units".
  const long = why({ code: 'mixed_units', name: 'Ipratropium Bromide/Albuterol Sulfate', units: { EA: 1, GM: 2, ML: 3 } });
  assert.ok(long.length <= 140, long);
  assert.doesNotMatch(long, /\(EA, GM, ML\)/);
  for (const code of PART_D_REASON_CODES) {
    const text = why({ code, name: 'Amoxicillin', units: { EA: 1, ML: 2 }, start: '2025-03-01' });
    assert.notEqual(text, say('reason.fallback'), code);
    assert.ok(text.length <= 160, code);
  }
});

// Decision 48: kits, pens, syringes, patches and anything not plainly an oral tablet or capsule
// start at 1, with 1 / 2 / 3 buttons and a reason that names the form.
const eaRow = (fields) => {
  const r = clone(METFORMIN);
  r.name = fields.name || r.name;
  if (fields.identity === null) r.identity = null;
  else Object.assign(r.identity, fields.identity || {});
  if (fields.ndc) r.ndc = fields.ndc;
  return r;
};

test('defaultQuantity: oral solids by FDA start at 30, whatever kind of tablet or capsule', () => {
  for (const form of ['TABLET', 'TABLET, FILM COATED', 'TABLET, ORALLY DISINTEGRATING', 'TABLET, CHEWABLE', 'TABLET, FILM COATED, EXTENDED RELEASE', 'CAPSULE', 'CAPSULE, DELAYED RELEASE', 'CAPSULE, LIQUID FILLED', 'LOZENGE', 'TROCHE']) {
    const d = defaultQuantity([eaRow({ identity: { dosage_form: form, route: 'ORAL' } })]);
    assert.equal(d.qty, DEFAULT_EA_QUANTITY, form);
    assert.equal(d.form.oral_solid, true, form);
    assert.deepEqual([...d.chips], [30, 60, 90], form);
  }
  // FDA sometimes repeats the route ("ORAL; ORAL"); still only by mouth.
  assert.equal(defaultQuantity([eaRow({ identity: { dosage_form: 'TABLET', route: 'ORAL; ORAL' } })]).qty, 30);
  assert.equal(defaultQuantity([eaRow({ identity: { dosage_form: 'LOZENGE', route: 'ORAL' } })]).form.one, 'lozenge');
});

test('defaultQuantity: anything else priced per EA starts at 1, and the reason names the form', () => {
  const kit = defaultQuantity([eaRow({ name: 'AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK)', identity: { dosage_form: 'KIT', route: 'INTRAMUSCULAR' } })]);
  assert.deepEqual([kit.qty, kit.unit, [...kit.chips]], [DEFAULT_EA_OTHER_QUANTITY, 'EA', [1, 2, 3]]);
  assert.equal(kit.chips, QUANTITY_CHIPS.other);
  assert.deepEqual([kit.form.oral_solid, kit.form.one, kit.form.many], [false, 'unit (EA)', 'units (EA)']);
  assert.equal(
    kit.reason,
    'NADAC prices this product per EA, and the FDA NDC Directory lists its NDC as dosage form “KIT” with route “INTRAMUSCULAR”. Only a tablet, capsule, lozenge or troche with route “ORAL”, or a tablet or film with route “SUBLINGUAL” or “BUCCAL”, starts at 30, and this is not one. NADAC’s EA for it may be the whole kit or one item in it, and the files do not say which. So the card starts at 1 unit (EA) rather than guess how many make up a fill; change it to match your prescription.',
  );
  // A kit with no route at all (FDA leaves it blank for many kits).
  assert.match(defaultQuantity([eaRow({ identity: { dosage_form: 'KIT', route: null } })]).reason, /dosage form “KIT” with no route\./);
  // Injections, inhaled powders, sprays: NADAC's EA may be a package or one dose, so no noun is claimed.
  for (const [form, route] of [
    ['INJECTION, POWDER, FOR SOLUTION', 'INTRAMUSCULAR; INTRAVENOUS'],
    ['POWDER', 'RESPIRATORY (INHALATION)'],
    ['SPRAY', 'NASAL'],
    ['INJECTION, SOLUTION', 'SUBCUTANEOUS'],
  ]) {
    const d = defaultQuantity([eaRow({ identity: { dosage_form: form, route } })]);
    assert.deepEqual([d.qty, d.form.one], [1, 'unit (EA)'], form);
    assert.ok(d.reason.includes(`dosage form “${form}” with route “${route}”`), d.reason);
    assert.match(d.reason, /may be a whole package \(such as a kit, pen, syringe, vial or inhaler\) or one dose inside it, and the files do not say which\. So the card starts at 1 unit \(EA\)/);
  }
  // A unit that is the thing itself is named: one patch, priced per patch.
  for (const [form, route, one] of [
    ['PATCH, EXTENDED RELEASE', 'TRANSDERMAL', 'patch'],
    ['SUPPOSITORY', 'RECTAL', 'suppository'],
    ['RING', 'VAGINAL', 'ring'],
    // A film taken by mouth, gum (even buccal), a capsule under the tongue, a vaginal tablet: under
    // the tongue or against the cheek, only tablets and films count (decision 49).
    ['FILM', 'ORAL', 'film'],
    ['GUM, CHEWING', 'ORAL', 'piece of gum'],
    ['GUM, CHEWING', 'BUCCAL', 'piece of gum'],
    ['TABLET', 'VAGINAL', 'tablet'],
    ['TABLET', 'SUBLINGUAL; VAGINAL', 'tablet'],
    ['CAPSULE', 'SUBLINGUAL', 'capsule'],
    ['CAPSULE', 'ORAL; RESPIRATORY (INHALATION)', 'capsule'],
    ['LOZENGE', 'ORAL; TOPICAL', 'lozenge'],
  ]) {
    const d = defaultQuantity([eaRow({ identity: { dosage_form: form, route } })]);
    assert.deepEqual([d.qty, d.form.oral_solid, d.form.one], [1, false, one], `${form} ${route}`);
    assert.ok(d.reason.endsWith(`So the card starts at 1 ${one}, priced per ${one}, rather than guess how many make up a fill; change it to match your prescription.`), d.reason);
  }
});

test('defaultQuantity: every listed NDC must be an oral solid; mixed forms start at 1 and say so', () => {
  const a = eaRow({ identity: { dosage_form: 'TABLET', route: 'ORAL' } });
  const b = eaRow({ ndc: '90001000109', identity: { dosage_form: 'FILM', route: 'ORAL' } });
  const d = defaultQuantity([a, b]);
  assert.deepEqual([d.qty, d.form.oral_solid, d.form.some_oral, d.form.one], [1, false, true, 'unit (EA)']);
  assert.match(d.reason, /lists its 2 NDCs as dosage forms “FILM”, “TABLET” with route “ORAL”\. Only a tablet, capsule, lozenge or troche with route “ORAL”, or a tablet or film with route “SUBLINGUAL” or “BUCCAL”, starts at 30, and not all of its NDCs are one\. Its NDCs are listed as different dosage forms, so the card does not name what one EA is and starts at 1 unit \(EA\)/);
  // Not the kit, pen or vial wording for a product whose NDCs are partly tablets (decision 49).
  assert.doesNotMatch(d.reason, /kit, pen, syringe/);
  // Two kinds of tablet are still tablets.
  const c = eaRow({ ndc: '90001000109', identity: { dosage_form: 'TABLET, FILM COATED', route: 'ORAL' } });
  const t = defaultQuantity([a, c]);
  assert.deepEqual([t.qty, t.form.one], [30, 'tablet']);
  assert.match(t.reason, /all 2 of its NDCs as an oral tablet \(dosage forms “TABLET”, “TABLET, FILM COATED”, route “ORAL”\)/);
  // A tablet and a capsule under one name: oral solids, but no one noun.
  const cap = eaRow({ ndc: '90001000109', identity: { dosage_form: 'CAPSULE', route: 'ORAL' } });
  const tc = defaultQuantity([a, cap]);
  assert.deepEqual([tc.qty, tc.form.one, tc.form.many], [30, 'unit (EA)', 'units (EA)']);
  assert.match(tc.reason, /as oral tablets or capsules .+ so one EA is one tablet or capsule\. The card starts at 30 units \(EA\)/);
  // An NDC FDA does not list does not count against the ones it does.
  assert.equal(defaultQuantity([a, eaRow({ ndc: '90001000109', identity: null })]).qty, 30);
});

test('defaultQuantity: with no FDA listing, the NADAC name decides; when it cannot, 1 and the reason says so', () => {
  const by = (name) => defaultQuantity([eaRow({ name, identity: null })]);
  for (const [name, one] of [
    ['LEVO-T 100 MCG TABLET', 'tablet'],
    ['FT AD ALLERGY (LORAT) 10 MG TB', 'tablet'],
    ['ED-SPAZ 0.125 MG ODT', 'tablet'],
    ['DOXEPIN 150 MG CAPSULE', 'capsule'],
    ['IBUPROFEN COLD-SINUS CPLT', 'caplet'],
    ['GAS RELIEF 180 MG SOFTGEL', 'softgel'],
    ['CALCIUM ACETATE 667 MG GELCAP', 'gelcap'],
    ['GNP NASAL DECONG PE 10 MG TAB', 'tablet'],
  ]) {
    const d = by(name);
    assert.deepEqual([d.qty, d.form.basis, d.form.oral_solid, d.form.one], [30, 'name', true, one], name);
    assert.ok(d.reason.includes(`its NADAC name (“${name}”) says`), d.reason);
  }
  assert.equal(
    by('LEVO-T 100 MCG TABLET').reason,
    'NADAC prices this product per EA. The FDA NDC Directory does not list its NDC, but its NADAC name (“LEVO-T 100 MCG TABLET”) says “TABLET”, an oral tablet, so one EA is one tablet. The card starts at 30 tablets. 30 is a starting number, not your prescription. Change it to match your label.',
  );
  for (const [name, word, one] of [
    ['PERSERIS ER 120 MG SYRINGE KIT', 'SYRINGE', 'unit (EA)'],
    ['SANDOSTATIN LAR DEPOT 30 MG VL', 'VL', 'unit (EA)'],
    ['BASAGLAR 100 UNIT/ML KWIKPEN', 'KWIKPEN', 'unit (EA)'],
    ['ZOMIG 5 MG NASAL SPRAY', 'SPRAY', 'unit (EA)'],
    ['ANLIDO 4% PATCH', 'PATCH', 'patch'],
    ['FLEET GLYCERIN 2 GM ADULT SUPP', 'SUPP', 'suppository'],
    ['ESTRADIOL 10 MCG VAGINAL TABLET', 'VAGINAL', 'tablet'],
    ['FOO 2 MG SL TABLET KIT', 'SL', 'tablet'],
    ['NICOTINE 2 MG BUCCAL GUM', 'BUCCAL', 'unit (EA)'],
  ]) {
    const d = by(name);
    assert.deepEqual([d.qty, d.form.basis, d.form.oral_solid, d.form.one, d.form.word], [1, 'name', false, one, word], name);
    assert.ok(d.reason.includes(`its NADAC name (“${name}”) says “${word}”, and only an oral tablet or capsule (or a tablet or film taken under the tongue or against the cheek) starts at 30.`), d.reason);
  }
  for (const name of ['COMPLETE NATAL DHA', 'VITAFOL GUMMIES', 'IMVEXXY 10 MCG STARTER PACK', '8 HOUR ACETAMINOPHEN ER 650 MG']) {
    const d = by(name);
    assert.deepEqual([d.qty, d.form.basis, d.form.oral_solid, [...d.chips]], [1, 'none', false, [1, 2, 3]], name);
    assert.equal(d.reason, `NADAC prices this product per EA. The FDA NDC Directory does not list its NDC, and its NADAC name (“${name}”) does not say whether it is an oral tablet or capsule, so the card starts at 1 rather than guess a month’s supply; change it to match your prescription.`);
  }
  // eaForm reads only; it never changes the rows.
  const rows = [eaRow({ identity: { dosage_form: 'KIT', route: null } })];
  const before = JSON.stringify(rows);
  assert.deepEqual(eaForm(rows), eaForm(rows));
  assert.equal(JSON.stringify(rows), before);
});

test('defaultQuantity on the real data: kits, pens and syringes priced per EA no longer start at 30', (t) => {
  // A regression for the kit that opened at "Pharmacies pay $263,287.57 for 30 kits".
  const file = new URL('../data/drugs.json', import.meta.url);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!text || text.startsWith('version https://git-lfs')) {
    t.skip('data/drugs.json is not here (or is a Git LFS pointer)');
    return;
  }
  const products = groupProducts(linkRows(JSON.parse(text)));
  const byName = new Map(products.map((p) => [p.name, p]));
  const kit = byName.get('AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK)');
  if (kit) {
    const avonex = defaultQuantity(kit);
    assert.deepEqual([avonex.qty, avonex.form.oral_solid], [1, false]);
    assert.match(avonex.reason, /dosage form “KIT”/);
    // Decision 94: Medicaid counts it per syringe where NADAC prices the kit of four, which its
    // dollars show (a quarter of NADAC's price for the units), so it has no fill and stays at 1.
    assert.deepEqual([avonex.start, avonex.fill.code], ['placeholder', 'dollars_disagree']);
  } else t.diagnostic('AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK) has left the data, so its check did not run');
  assert.equal(defaultQuantity(byName.get('ARIPIPRAZOLE 10 MG TABLET')).qty, 30);
  // Since decision 94 they start at Medicaid's average fill when it is known (start 'fill'), else at 1.
  let fills = 0;
  for (const p of products) {
    const d = defaultQuantity(p);
    if (d.unit !== 'EA') continue;
    const forms = p.rows.filter((r) => r.identity).map((r) => String(r.identity.dosage_form));
    if (forms.some((f) => /^(KIT|INJECTION|PATCH|SUPPOSITORY|RING|POWDER|SPRAY|INHALANT|AEROSOL|SOLUTION)\b/.test(f))) {
      if (d.start === 'fill') fills += 1;
      else assert.equal(d.qty, 1, p.name);
    }
    if (d.qty === 30 && d.start !== 'fill') assert.ok(d.form.oral_solid, p.name);
  }
  assert.ok(fills > 300, `${fills} start at Medicaid's average fill`);
});

// What decision 49 records of the 2026-10-14 build, kept here so this does not stop being checked
// when the data moves on (INFRA-06). The full recount runs while that build is the data.
const DECISION_49_COUNTS = { ea30: 3565, eaFda30: 3503, eaName30: 62, ea1: 656, mlgm: 1703, mixed: 12, ML: { pkg: 890, inner: 85, one: 281 }, GM: { pkg: 227, inner: 6, one: 214 } };
// The rows of that build's products the decision names, trimmed to what defaultQuantity reads.
const DECISION_49 = JSON.parse(readFileSync(new URL('./fixtures/decision49.rows.json', import.meta.url), 'utf8'));

/** data/drugs.json when it is the build decision 49 describes, else null. */
function decision49Build() {
  const file = new URL('../data/drugs.json', import.meta.url);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!text || text.startsWith('version https://git-lfs')) return null;
  const doc = JSON.parse(text);
  return doc.sources.nadac.as_of_date === DECISION_49.build ? doc : null;
}

test('decision 49 states the starting-quantity counts of the 2026-10-14 build correctly', (t) => {
  // A regression for the counts decision 49 records (decision 48's were once "The 1,715 products
  // priced per ML or GM", which counted the 12 mixed-unit products twice).
  const count = DECISION_49_COUNTS;
  const build = decision49Build();
  if (build) {
    const live = { ea30: 0, eaFda30: 0, eaName30: 0, ea1: 0, mlgm: 0, mixed: 0, ML: { pkg: 0, inner: 0, one: 0 }, GM: { pkg: 0, inner: 0, one: 0 } };
    for (const p of groupProducts(linkRows(build))) {
      const d = defaultQuantity(p);
      if (d.unit === 'EA') {
        if (d.qty === 30) {
          live.ea30 += 1;
          live[d.form.basis === 'fda' ? 'eaFda30' : 'eaName30'] += 1;
        } else live.ea1 += 1;
      } else if (d.unit === 'ML' || d.unit === 'GM') {
        live.mlgm += 1;
        const kind = /wholesale pack/.test(d.reason) ? 'inner' : /So the card starts at 1 (ML|GM); change it/.test(d.reason) ? 'one' : 'pkg';
        live[d.unit][kind] += 1;
      } else if (d.unit === null) live.mixed += 1;
    }
    assert.deepEqual(live, count, 'the stored counts are that build\'s');
  } else t.diagnostic('The data has moved on from the 2026-10-14 build: checking the decision against the stored counts');
  const decisions = readFileSync(new URL('../docs/DECISIONS.md', import.meta.url), 'utf8');
  const d49 = decisions.slice(decisions.indexOf('## 49. ')).replace(/\s+/g, ' ');
  const fmt = (n) => n.toLocaleString('en-US');
  const has = (s, what) => assert.ok(d49.includes(s), `${what}: ${s}`);
  has(`Of the ${fmt(count.ea30 + count.ea1)} products priced per EA, ${fmt(count.ea30)} start at 30 (${fmt(count.eaFda30)} by FDA's listing, ${fmt(count.eaName30)} by their NADAC name) and ${fmt(count.ea1)} start at 1.`, 'EA');
  const { ML, GM } = count;
  has(
    `Of the ${fmt(count.mlgm)} products priced per ML or GM, ${fmt(ML.pkg + GM.pkg)} start at one package (${fmt(ML.pkg)} per ML, ${fmt(GM.pkg)} per GM), ${fmt(ML.inner + GM.inner)} at one inner unit of a wholesale pack (${fmt(ML.inner)} per ML, ${fmt(GM.inner)} per GM) and ${fmt(ML.one + GM.one)} at 1 (${fmt(ML.one)} per ML, ${fmt(GM.one)} per GM); the ${fmt(count.mixed)} priced in mixed units are unchanged.`,
    'ML/GM',
  );
});

// Decision 49: every product of the 2026-10-14 build whose starting quantity changed, as
// [name, unit, before, after]. 45 priced per EA (sublingual and buccal tablets and films; three
// products whose FDA listing has an outlier) and 87 priced per ML or GM (wholesale cases and
// multi-packs, which now start at one inner unit).
const DECISION_49_CHANGES = [
  ['ADRENALIN 1 MG/ML VIAL', 'ML', 25, 1],
  ['AMIKACIN SULF 500 MG/2 ML VIAL', 'ML', 20, 2],
  ['AMIODARONE 150 MG/3 ML VIAL', 'ML', 75, 3],
  ['ASENAPINE 10 MG TABLET SL', 'EA', 1, 30],
  ['ASENAPINE 2.5 MG TABLET SL', 'EA', 1, 30],
  ['ASENAPINE 5 MG TABLET SL', 'EA', 1, 30],
  ['ATOVAQUONE 750 MG/5 ML SUSPENSION CUP', 'ML', 210, 30],
  ['BACTERIOSTATIC SALINE VIAL', 'ML', 500, 20],
  ['BACTERIOSTATIC WATER VIAL', 'ML', 750, 30],
  ['BELBUCA 150 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 300 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 450 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 600 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 75 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 750 MCG FILM', 'EA', 1, 30],
  ['BELBUCA 900 MCG FILM', 'EA', 1, 30],
  ['BUPRENORPHINE 2 MG TABLET SL', 'EA', 1, 30],
  ['BUPRENORPHINE 8 MG TABLET SL', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 12-3 MG SL FILM', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 2-0.5 MG SL FILM', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 2-0.5 MG SL TABLET', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 4-1 MG SL FILM', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 8-2 MG SL FILM', 'EA', 1, 30],
  ['BUPRENORPHINE-NALOXONE 8-2 MG SL TABLET', 'EA', 1, 30],
  ['CALCIUM CARB 1,250 MG/5 ML SUS', 'ML', 5676, 473],
  ['CYANOCOBALAMIN 10,000 MCG/10 ML', 'ML', 1, 10],
  ['DESMOPRESSIN AC 4 MCG/ML VIAL', 'ML', 10, 1],
  ['DESOXIMETASONE 0.05% CREAM', 'GM', 1, 60],
  ['DEXAMETHASONE 10 MG/ML VIAL', 'ML', 25, 1],
  ['DEXAMETHASONE 100 MG/10 ML VL', 'ML', 100, 10],
  ['DEXAMETHASONE 20 MG/5 ML VIAL', 'ML', 1, 5],
  ['DEXAMETHASONE 4 MG/ML VIAL', 'ML', 25, 1],
  ['DIAPER RASH 40% OINTMENT', 'GM', 8136, 113],
  ['EPOGEN 10,000 UNIT/ML VIAL', 'ML', 10, 1],
  ['EPOGEN 2,000 UNITS/ML VIAL', 'ML', 10, 1],
  ['EPOGEN 4,000 UNIT/ML VIAL', 'ML', 10, 1],
  ['ESTRACE 0.01% CREAM', 'GM', 1530, 42.5],
  ['FAMOTIDINE 20 MG/2 ML VIAL', 'ML', 50, 2],
  ['FEBUXOSTAT 40 MG TABLET', 'EA', 1, 30],
  ['FEBUXOSTAT 80 MG TABLET', 'EA', 1, 30],
  ['FENTANYL 100 MCG/2 ML VIAL', 'ML', 50, 2],
  ['FENTANYL 250 MCG/5 ML VIAL', 'ML', 50, 5],
  ['FLUMAZENIL 0.5 MG/5 ML VIAL', 'ML', 50, 5],
  ['FUROSEMIDE 100 MG/10 ML VIAL', 'ML', 100, 10],
  ['FUROSEMIDE 20 MG/2 ML VIAL', 'ML', 50, 2],
  ['FUROSEMIDE 40 MG/4 ML ORAL SOLUTION CUP', 'ML', 120, 40],
  ['FUROSEMIDE 40 MG/4 ML VIAL', 'ML', 100, 4],
  ['GENTAMICIN 80 MG/2 ML VIAL', 'ML', 50, 2],
  ['GRASTEK 2,800 BAU SL TABLET', 'EA', 1, 30],
  ['HALOPERIDOL LAC 5 MG/ML VIAL', 'ML', 25, 1],
  ['HEPARIN SOD 10,000 UNIT/ML VL', 'ML', 25, 1],
  ['HEPARIN SOD 5,000 UNIT/ML VIAL', 'ML', 25, 1],
  ['HEPARIN SODIUM 10,000 UNIT/ML VIAL', 'ML', 25, 1],
  ['HEPARIN SODIUM 5,000 UNIT/ML VIAL', 'ML', 25, 1],
  ['HYDROMORPHONE 2 MG/ML VIAL', 'ML', 25, 1],
  ['HYDROMORPHONE 50 MG/5 ML VIAL', 'ML', 50, 5],
  ['HYOSCYAMINE 0.125 MG TAB SL', 'EA', 1, 30],
  ['INFED 100 MG/2 ML VIAL', 'ML', 20, 2],
  ['KETALAR 500 MG/10 ML VIAL', 'ML', 100, 10],
  ['KETAMINE 500 MG/10 ML VIAL', 'ML', 100, 10],
  ['KETAMINE 500 MG/5 ML VIAL', 'ML', 50, 5],
  ['KETOROLAC 30 MG/ML VIAL', 'ML', 25, 1],
  ['KETOROLAC 60 MG/2 ML VIAL', 'ML', 50, 2],
  ['KIONEX 15 GM/60 ML SUSPENSION', 'ML', 600, 60],
  ['LACTULOSE 20 GM/30 ML SOLUTION CUP', 'ML', 1200, 300],
  ['LIDOCAINE 1%-EPI 1:100,000', 'ML', 200, 20],
  ['LIDOCAINE 2% VISCOUS SOLN', 'ML', 1, 100],
  ['LIDOCAINE HCL 1% 100 MG/10 ML', 'ML', 250, 10],
  ['LIDOCAINE HCL 1% 20 MG/2 ML VL', 'ML', 1, 2],
  ['LIDOCAINE HCL 1% 200 MG/20 ML', 'ML', 500, 20],
  ['LIDOCAINE HCL 1% 50 MG/5 ML VIAL', 'ML', 50, 5],
  ['LIDOCAINE HCL 1% 50 MG/5 ML VL', 'ML', 50, 5],
  ['LIDOCAINE HCL 1% 500 MG/50 ML', 'ML', 1250, 50],
  ['LIDOCAINE HCL 2% 1,000 MG/50 ML', 'ML', 500, 50],
  ['LIDOCAINE HCL 2% 100 MG/5 ML', 'ML', 50, 5],
  ['LIDOCAINE HCL 2% 40 MG/2 ML VL', 'ML', 50, 2],
  ['LIDOCAINE HCL 2% 400 MG/20 ML', 'ML', 500, 20],
  ['LIDOCAINE HCL 2% JEL UROJET AC', 'ML', 125, 5],
  ['LORAZEPAM 2 MG/ML VIAL', 'ML', 25, 1],
  ['METOCLOPRAMIDE 10 MG/2 ML VIAL', 'ML', 50, 2],
  ['MIDAZOLAM HCL 10 MG/2 ML VIAL', 'ML', 1, 2],
  ['MIDAZOLAM HCL 2 MG/2 ML VIAL', 'ML', 50, 2],
  ['MIDAZOLAM HCL 5 MG/ML VIAL', 'ML', 10, 1],
  ['MIDAZOLAM HCL 50 MG/10 ML VIAL', 'ML', 100, 10],
  ['MORPHINE SULFATE 10 MG/ML VIAL', 'ML', 25, 1],
  ['MORPHINE SULFATE 4 MG/ML VIAL', 'ML', 25, 1],
  ['NALBUPHINE 10 MG/ML AMPUL', 'ML', 10, 1],
  ['NALOXONE 0.4 MG/ML VIAL', 'ML', 10, 1],
  ['NEUPOGEN 300 MCG/ML VIAL', 'ML', 10, 1],
  ['NITROGLYCERIN 0.3 MG TABLET SL', 'EA', 1, 30],
  ['NITROGLYCERIN 0.4 MG TABLET SL', 'EA', 1, 30],
  ['NITROGLYCERIN 0.6 MG TABLET SL', 'EA', 1, 30],
  ['OCTREOTIDE ACET 100 MCG/ML VL', 'ML', 10, 1],
  ['OCTREOTIDE ACET 50 MCG/ML VIAL', 'ML', 10, 1],
  ['ODACTRA 12 SQ-HDM SL TABLET', 'EA', 1, 30],
  ['ONDANSETRON HCL 4 MG/2 ML VIAL', 'ML', 50, 2],
  ['OSCIMIN SL 0.125 MG TABLET', 'EA', 1, 30],
  ['PROMETHAZINE 25 MG/ML AMPUL', 'ML', 25, 1],
  ['PROMETHAZINE 25 MG/ML VIAL', 'ML', 25, 1],
  ['PROMETHAZINE 50 MG/ML AMPUL', 'ML', 25, 1],
  ['PROPOFOL 200 MG/20 ML VIAL', 'ML', 500, 20],
  ['PROPOFOL 500 MG/50 ML VIAL', 'ML', 500, 50],
  ['RAGWITEK SUBLINGUAL TABLET', 'EA', 1, 30],
  ['RETACRIT 10,000 UNIT/ML VIAL', 'ML', 10, 1],
  ['RETACRIT 2,000 UNIT/ML VIAL', 'ML', 10, 1],
  ['RETACRIT 20,000 UNIT/ML VIAL', 'ML', 10, 1],
  ['SAPHRIS 10 MG TAB SUBLINGUAL', 'EA', 1, 30],
  ['SAPHRIS 2.5 MG TAB SUBLINGUAL', 'EA', 1, 30],
  ['SAPHRIS 5 MG TAB SUBLINGUAL', 'EA', 1, 30],
  ['SEVELAMER HCL 800 MG TABLET', 'EA', 1, 30],
  ['SODIUM BICARBONATE 8.4% VIAL', 'ML', 1, 50],
  ['SODIUM CHLORIDE 0.9% VIAL', 'ML', 250, 10],
  ['SUBOXONE 12 MG-3 MG SL FILM', 'EA', 1, 30],
  ['SUBOXONE 2 MG-0.5 MG SL FILM', 'EA', 1, 30],
  ['SUBOXONE 4 MG-1 MG SL FILM', 'EA', 1, 30],
  ['SUBOXONE 8 MG-2 MG SL FILM', 'EA', 1, 30],
  ['TACLONEX 0.005%-0.064% SUSPENSION', 'GM', 2400, 60],
  ['TESTIM 1% (50 MG) GEL', 'GM', 150, 5],
  ['TESTOSTERONE 50 MG/5 GRAM GEL', 'GM', 150, 5],
  ['TESTOSTERONE CYP 2,000 MG/10 ML', 'ML', 1, 10],
  ['THIAMINE 200 MG/2 ML VIAL', 'ML', 50, 2],
  ['TONMYA 2.8 MG TABLET SL', 'EA', 1, 30],
  ['VALPROIC ACID 250 MG/5 ML SOLN', 'ML', 1, 473],
  ['WATER FOR INJECTION VIAL', 'ML', 250, 10],
  ['ZOLPIDEM TART 1.75 MG TAB SL', 'EA', 1, 30],
  ['ZOLPIDEM TART 3.5 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 0.7-0.18 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 1.4-0.36 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 11.4-2.9 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 2.9-0.71 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 5.7-1.4 MG TABLET SL', 'EA', 1, 30],
  ['ZUBSOLV 8.6-2.1 MG TABLET SL', 'EA', 1, 30],
];

test('defaultQuantity on real rows: the products decision 49 changes, before and after', (t) => {
  assert.equal(DECISION_49_CHANGES.length, 132);
  assert.equal(DECISION_49_CHANGES.filter((x) => x[1] === 'EA').length, 45);
  const byName = new Map(Object.entries(DECISION_49.rows).map(([name, rows]) => [name, { name, rows }]));
  // The stored rows are that build's, field for field, while it is the data.
  const build = decision49Build();
  if (build) {
    const live = new Map(groupProducts(linkRows(build)).map((p) => [p.name, p]));
    for (const [name, { rows }] of byName) {
      assert.deepEqual(
        rows.map((r) => [r.ndc, r.unit, r.identity ? r.identity.dosage_form : undefined, r.identity ? r.identity.route : undefined, r.identity ? r.identity.package_description : undefined]),
        live.get(name).rows.map((r) => [r.ndc, r.unit, r.identity ? r.identity.dosage_form ?? null : undefined, r.identity ? r.identity.route ?? null : undefined, r.identity ? r.identity.package_description ?? null : undefined]),
        name,
      );
    }
  } else t.diagnostic('The data has moved on from the 2026-10-14 build: checking decision 49 on its stored rows');
  for (const [name, unit, before, after] of DECISION_49_CHANGES) {
    assert.ok(byName.has(name), name);
    const d = defaultQuantity(byName.get(name));
    assert.deepEqual([d.unit, d.qty], [unit, after], `${name}: was ${before} ${unit}`);
    if (unit === 'EA') {
      assert.equal(before, 1, name);
      assert.deepEqual([d.form.oral_solid, d.form.plain, [...d.chips]], [true, false, [30, 60, 90]], name);
      assert.ok(d.form.mouth || d.form.outliers.length > 0, name);
    } else {
      assert.match(d.reason, /a wholesale pack of identical units|are wholesale packs of identical units/, name);
    }
  }
  // The cases the owner named.
  const tac = defaultQuantity(byName.get('TACLONEX 0.005%-0.064% SUSPENSION'));
  assert.equal(
    tac.reason,
    'NADAC prices this product per GM. In the FDA NDC Directory, NDC 50222-0501-06 (“40 CARTON in 1 CASE (50222-501-06) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE”) is a shipping case of 40 cartons, 2,400 g in all: a wholesale pack of identical units, so OpenBill counts one carton of it. So the card starts at one carton: 60 GM. Change it to match your prescription.',
  );
  for (const name of ['BUPRENORPHINE 8 MG TABLET SL', 'BUPRENORPHINE-NALOXONE 8-2 MG SL FILM', 'ZUBSOLV 5.7-1.4 MG TABLET SL', 'ASENAPINE 5 MG TABLET SL', 'ZOLPIDEM TART 3.5 MG TABLET SL']) {
    const d = defaultQuantity(byName.get(name));
    assert.deepEqual([d.qty, d.form.basis, d.form.mouth], [30, 'fda', true], name);
    assert.match(d.reason, /taken under the tongue/, name);
  }
  const feb = defaultQuantity(byName.get('FEBUXOSTAT 40 MG TABLET'));
  assert.deepEqual([feb.qty, feb.form.one, feb.form.outliers.map((o) => o.ndc)], [30, 'tablet', ['33342027407']]);
  assert.match(feb.reason, /It lists the other one, NDC 33342-0274-07, as dosage form “FILM” with route “ORAL”\. That matches neither the NADAC name nor the product’s other NDCs and looks like an error in the listing/);
  assert.doesNotMatch(feb.reason, /kit, pen, syringe|NDCs it has/);
  const sev = defaultQuantity(byName.get('SEVELAMER HCL 800 MG TABLET'));
  assert.deepEqual([sev.qty, sev.form.outliers.map((o) => o.route)], [30, ['PARENTERAL', 'PARENTERAL']]);
  // Vaginal tablets still start at 1; the patient packs stay whole.
  assert.ok(DECISION_49.vaginal.length > 0);
  for (const name of DECISION_49.vaginal) assert.equal(defaultQuantity(byName.get(name)).qty, 1, name);
  assert.equal(defaultQuantity(byName.get('SUPREP BOWEL PREP KIT')).qty, 354.8, 'two bottles in a carton: one prep, not a wholesale pack');
  assert.equal(defaultQuantity(byName.get('LANTUS SOLOSTAR 100 UNIT/ML')).qty, 15, 'a carton of five pens stays whole');
});

test('packageStart: a shipping case or a big carton of identical units counts one of them', () => {
  const start = (d) => {
    const s = packageStart(d);
    return s && { amount: s.amount, unit: s.unit, pack: s.pack && { ...s.pack } };
  };
  assert.deepEqual(start('40 CARTON in 1 CASE (50222-501-06) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE'), { amount: 60, unit: 'GM', pack: { count: 40, inner: 'CARTON', outer: 'CASE', whole: 2400 } });
  assert.deepEqual(start('12 BOTTLE in 1 CASE (0121-0766-16) / 473 mL in 1 BOTTLE'), { amount: 473, unit: 'ML', pack: { count: 12, inner: 'BOTTLE', outer: 'CASE', whole: 5676 } });
  // A case of trays of cups: one tray.
  assert.deepEqual(start('7 TRAY in 1 CASE (0121-1016-42) / 6 CUP, UNIT-DOSE in 1 TRAY / 5 mL in 1 CUP, UNIT-DOSE (0121-1016-05)'), { amount: 30, unit: 'ML', pack: { count: 7, inner: 'TRAY', outer: 'CASE', whole: 210 } });
  // A case of any size, even 2.
  assert.equal(start('2 JAR in 1 CASE (90000-001-01) / 454 g in 1 JAR').amount, 454);
  // Cartons, boxes, packages and trays of at least WHOLESALE_MIN_UNITS bottles, tubes, vials, jars or ampules.
  assert.equal(WHOLESALE_MIN_UNITS, 10);
  for (const [desc, amount] of [
    ['25 VIAL in 1 CARTON (42023-159-25) / 1 mL in 1 VIAL (42023-159-01)', 1],
    ['25 VIAL, SINGLE-DOSE in 1 TRAY (0409-2721-01) / 1 mL in 1 VIAL, SINGLE-DOSE (0409-2721-30)', 1],
    ['10 VIAL in 1 PACKAGE (55513-144-10) / 1 mL in 1 VIAL (55513-144-01)', 1],
    ['25 VIAL in 1 BOX (0143-9501-25) / 1 mL in 1 VIAL', 1],
    ['60 TUBE in 1 CARTON (71656-086-60) / 60 g in 1 TUBE', 60],
    ['10 AMPULE in 1 TRAY (0409-1463-01) / 1 mL in 1 AMPULE (0409-1463-71)', 1],
    ['10 BOTTLE, UNIT-DOSE in 1 CARTON (46287-006-60) / 60 mL in 1 BOTTLE, UNIT-DOSE', 60],
    ['12 JAR in 1 CARTON (90000-001-12) / 100 g in 1 JAR', 100],
  ]) {
    const s = start(desc);
    assert.ok(s.pack, desc);
    assert.equal(s.amount, amount, desc);
  }
  // Everything else is the whole package, as packageAmount() reads it.
  for (const [desc, amount] of [
    ['5 SYRINGE in 1 CARTON (0024-5925-05) / 3 mL in 1 SYRINGE (0024-5925-01)', 15], // pens
    ['30 PACKET in 1 CARTON (68025-067-30) / 1 g in 1 PACKET', 30], // a month of packets
    ['2 BOTTLE, PLASTIC in 1 CARTON (10572-012-01) / 177.4 mL in 1 BOTTLE, PLASTIC', 354.8], // one bowel prep
    ['4 BOTTLE in 1 CARTON (70954-264-10) / 75 mL in 1 BOTTLE', 300], // four weekly doses
    ['9 VIAL in 1 CARTON (90000-001-09) / 2 mL in 1 VIAL', 18], // fewer than WHOLESALE_MIN_UNITS
    ['25 BOX in 1 BOX (0641-6182-25) / 10 VIAL in 1 BOX (0641-6182-10) / 2 mL in 1 VIAL (0641-6182-01)', 500], // boxes of boxes
    ['30 POUCH in 1 CARTON (0487-0301-01) / 1 VIAL, SINGLE-DOSE in 1 POUCH / 3 mL in 1 VIAL, SINGLE-DOSE', 90], // pouches
    ['10 CARTON in 1 BOX (43066-008-10) / 1 VIAL, SINGLE-DOSE in 1 CARTON / 10 mL in 1 VIAL, SINGLE-DOSE (43066-008-01)', 100], // the vials are not on the next level
    ['1 BOTTLE in 1 CARTON (90000-001-01) / 60 g in 1 BOTTLE', 60],
    ['60 g in 1 BOTTLE (90000-001-01)', 60],
  ]) {
    const s = start(desc);
    assert.deepEqual([s.amount, s.pack], [amount, null], desc);
    assert.deepEqual({ amount: s.amount, unit: s.unit }, { ...packageAmount(desc) }, desc);
  }
  // No amount at all: null, as packageAmount().
  assert.equal(packageStart('40 CARTON in 1 CASE (90000-001-01) / 1 KIT in 1 CARTON * 5 mL in 1 VIAL'), null);
  assert.equal(packageStart(null), null);
  assert.ok(Object.isFrozen(packageStart('12 BOTTLE in 1 CASE (0121-0766-16) / 473 mL in 1 BOTTLE')));
});

test('defaultQuantity: a wholesale case or multi-pack starts at one inner unit, and the reason says so', () => {
  const gm = (ndc, desc) => {
    const r = clone(AMOX);
    r.ndc = ndc;
    r.name = 'FIXTONEX 0.005% SUSPENSION';
    r.unit = 'GM';
    r.identity.package_description = desc;
    return r;
  };
  const caseRow = gm('90050000106', '40 CARTON in 1 CASE (90050-001-06) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE');
  const one = defaultQuantity([caseRow]);
  // FX-01 (4): the inner unit FDA's description gives is the package reading, offered as the one chip.
  // Since the stage 2 review (F-E) its words name that inner unit, not "1 package", and the chip's
  // accessible name starts with its visible text (S2C-13).
  assert.deepEqual([one.qty, one.unit, [...one.chips], one.form, one.fda_chip.text], [60, 'GM', [60], null, '60 g (1 carton)']);
  assert.equal(one.fda_chip.aria, '60 g (1 carton): 60 grams, one carton of an FDA pack');
  assert.deepEqual({ ...one.inner }, { word: 'carton', plural: 'cartons', count: 40 });
  assert.deepEqual({ ...one.note }, { key: 'qty.reason.fda_amount.inner', text: "FDA's NDC Directory lists 40 cartons in one package, so the card starts at one carton: 60 grams. Change it to match your label." });
  const atStart = summarizeProduct([caseRow], 60);
  assert.deepEqual([atStart.quantity.start, atStart.quantity.kicker, atStart.quantity.vars.qty_phrase], ['package', 'For 1 carton: 60 grams', '1 carton (60 grams)']);
  assert.equal(
    one.reason,
    'NADAC prices this product per GM. In the FDA NDC Directory, NDC 90050-0001-06 (“40 CARTON in 1 CASE (90050-001-06) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE”) is a shipping case of 40 cartons, 2,400 g in all: a wholesale pack of identical units, so OpenBill counts one carton of it. So the card starts at one carton: 60 GM. Change it to match your prescription.',
  );
  // With a single bottle of the same amount, the two now agree (2,400 g and 60 g did not).
  const bottle = gm('90050000107', '1 BOTTLE in 1 CARTON (90050-001-07) / 60 g in 1 BOTTLE');
  const both = defaultQuantity([caseRow, bottle]);
  assert.equal(both.qty, 60);
  assert.match(
    both.reason,
    /is a shipping case of 40 cartons, 2,400 g in all: a wholesale pack of identical units, so OpenBill counts one carton of it\. Its package description of the other NDC gives 60 g in one package \(“1 BOTTLE in 1 CARTON \(90050-001-07\) \/ 60 g in 1 BOTTLE”\)\. So the card starts at one carton: 60 GM\./,
  );
  // Several packs, and an NDC FDA does not list.
  const caseB = gm('90050000108', '40 CARTON in 1 CASE (90050-001-08) / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE');
  const unlisted = gm('90050000109', '');
  unlisted.identity = null;
  const many = defaultQuantity([caseRow, caseB, unlisted]);
  assert.equal(many.qty, 60);
  assert.match(many.reason, /2 of this product’s NDCs are wholesale packs of identical units, so OpenBill counts one unit of each; for example, NDC 90050-0001-06 .+ It does not list one of this product’s NDCs\. So the card starts at one unit: 60 GM\./);
  // Counting inner units must give one amount; otherwise the whole packages decide, as before.
  const cups = gm('90050000110', '42 CUP, UNIT-DOSE in 1 CARTON (90050-001-10) / 5 g in 1 CUP, UNIT-DOSE');
  const trays = gm('90050000111', '7 TRAY in 1 CASE (90050-001-11) / 6 CUP, UNIT-DOSE in 1 TRAY / 5 g in 1 CUP, UNIT-DOSE');
  const whole = defaultQuantity([cups, trays]);
  assert.equal(whole.qty, 210, 'one tray (30 g) and a carton of 42 cups disagree; both packages are 210 g');
  assert.match(whole.reason, /gives 210 g in one package for all 2 NDCs of this product/);
  assert.doesNotMatch(whole.reason, /wholesale/);
  const differ = defaultQuantity([caseRow, gm('90050000112', '1 BOTTLE in 1 CARTON (90050-001-12) / 30 g in 1 BOTTLE')]);
  assert.equal(differ.qty, 1);
  assert.match(differ.reason, /give different amounts \(30 g, 2,400 g\)/);
});

test('defaultQuantity: tablets and films under the tongue or against the cheek start at 30', () => {
  for (const [form, route, one, place] of [
    ['TABLET', 'SUBLINGUAL', 'tablet', 'under the tongue'],
    ['TABLET, ORALLY DISINTEGRATING', 'SUBLINGUAL', 'tablet', 'under the tongue'],
    ['TABLET', 'ORAL; SUBLINGUAL', 'tablet', 'under the tongue'],
    ['TABLET', 'BUCCAL', 'tablet', 'against the cheek'],
    ['FILM', 'BUCCAL; SUBLINGUAL', 'film', 'under the tongue or against the cheek'],
    ['FILM, SOLUBLE', 'BUCCAL', 'film', 'against the cheek'],
  ]) {
    const d = defaultQuantity([eaRow({ name: 'FIXTORPHINE 8 MG SL TABLET', identity: { dosage_form: form, route } })]);
    assert.deepEqual([d.qty, [...d.chips], d.form.oral_solid, d.form.mouth, d.form.plain, d.form.one], [30, [30, 60, 90], true, true, false, one], `${form} ${route}`);
    assert.equal(
      d.reason,
      `NADAC prices this product per EA, and the FDA NDC Directory lists its NDC as a ${one} taken ${place} (dosage form “${form}”, route “${route}”), so one EA is one ${one}. OpenBill counts a tablet or film taken under the tongue or against the cheek as an oral solid, like one that is swallowed. The card starts at 30 ${one}s. 30 is a starting number, not your prescription. Change it to match your label.`,
    );
  }
  // Swallowed and sublingual tablets under one name: still tablets, still 30.
  const a = eaRow({ identity: { dosage_form: 'TABLET', route: 'ORAL' } });
  const b = eaRow({ ndc: '90001000109', identity: { dosage_form: 'TABLET', route: 'SUBLINGUAL' } });
  assert.deepEqual([defaultQuantity([a, b]).qty, defaultQuantity([a, b]).form.mouth], [30, true]);
  // A swallowed tablet stays plain: no note under the quantity.
  assert.equal(defaultQuantity([a]).form.plain, true);
  // With no FDA listing, the NADAC name's SL, SUBLINGUAL or BUCCAL next to a tablet or film.
  const by = (name) => defaultQuantity([eaRow({ name, identity: null })]);
  for (const [name, word, one, place] of [
    ['GRASTEK 2,800 BAU SL TABLET', 'SL', 'tablet', 'under the tongue'],
    ['RAGWITEK SUBLINGUAL TABLET', 'SUBLINGUAL', 'tablet', 'under the tongue'],
    ['FIXTORPHINE 75 MCG BUCCAL FILM', 'BUCCAL', 'film', 'against the cheek'],
    ['FIXTORPHINE 8 MG SL FILM', 'SL', 'film', 'under the tongue'],
  ]) {
    const d = by(name);
    assert.deepEqual([d.qty, d.form.basis, d.form.mouth, d.form.one, d.form.word], [30, 'name', true, one, word], name);
    assert.ok(d.reason.includes(`its NADAC name (“${name}”) says “${word}”, a ${one} taken ${place}, so one EA is one ${one}.`), d.reason);
  }
  for (const name of ['FIXTORPHINE SL', 'FIXTORPHINE 8 MG SL TABLET KIT', 'FIXTRADIOL 10 MCG VAGINAL TABLET', 'FIXTINE 2 MG BUCCAL GUM', 'FIXTORPHINE 8 MG SL CAPSULE']) {
    assert.equal(by(name).qty, 1, name);
  }
});

test('defaultQuantity: an outlier FDA listing does not decide when most NDCs and the NADAC name agree', () => {
  const name = 'FIXTOSTAT 40 MG TABLET';
  const tab = (ndc, form = 'TABLET', route = 'ORAL') => eaRow({ name, ndc, identity: { dosage_form: form, route } });
  const rows = [tab('90001000101'), tab('90001000102', 'TABLET, FILM COATED'), tab('90001000103', 'FILM'), eaRow({ name, ndc: '90001000104', identity: null })];
  const d = defaultQuantity(rows);
  assert.deepEqual([d.qty, [...d.chips], d.form.oral_solid, d.form.plain, d.form.one, d.form.word], [30, [30, 60, 90], true, false, 'tablet', 'TABLET']);
  assert.deepEqual(JSON.parse(JSON.stringify(d.form.outliers)), [{ ndc: '90001000103', dosage_form: 'FILM', route: 'ORAL' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(d.form.daily)), { count: 2, forms: ['TABLET', 'TABLET, FILM COATED'], routes: ['ORAL'] });
  assert.equal(
    d.reason,
    'NADAC prices this product per EA, and its NADAC name (“FIXTOSTAT 40 MG TABLET”) says “TABLET”. The FDA NDC Directory lists 3 of its 4 NDCs (it does not list the other one), 2 of them as oral tablets (dosage forms “TABLET”, “TABLET, FILM COATED”, route “ORAL”), so one EA is one tablet. It lists the other one, NDC 90001-0001-03, as dosage form “FILM” with route “ORAL”. That matches neither the NADAC name nor the product’s other NDCs and looks like an error in the listing, so OpenBill goes by the majority. The card starts at 30 tablets. 30 is a starting number, not your prescription. Change it to match your label.',
  );
  // Two outliers, each named.
  const two = defaultQuantity([tab('90001000101'), tab('90001000102'), tab('90001000105'), tab('90001000103', 'TABLET', 'PARENTERAL'), tab('90001000104', 'TABLET', 'PARENTERAL')]);
  assert.equal(two.qty, 30);
  assert.match(two.reason, /It lists the other 2 differently: NDC 90001-0001-03 as dosage form “TABLET” with route “PARENTERAL”; NDC 90001-0001-04 as dosage form “TABLET” with route “PARENTERAL”\. Those match neither/);
  // Exactly half is not a majority.
  const half = defaultQuantity([tab('90001000101'), tab('90001000103', 'FILM')]);
  assert.deepEqual([half.qty, half.form.oral_solid, [...half.form.outliers]], [1, false, []]);
  assert.match(half.reason, /and not all of its NDCs are one\. Its NDCs are listed as different dosage forms/);
  // A majority, but a name that does not say tablet or capsule.
  const unnamed = [tab('90001000101'), tab('90001000102'), tab('90001000103', 'FILM')].map((r) => Object.assign(r, { name: 'FIXTOSTAT 40 MG' }));
  const u = defaultQuantity(unnamed);
  assert.equal(u.qty, 1);
  assert.match(u.reason, /not all of its NDCs are one; most are, but its NADAC name does not say tablet or capsule, so OpenBill does not set the others aside\./);
  // A lozenge name is not a tablet or capsule word.
  const loz = [tab('90001000101', 'LOZENGE'), tab('90001000102', 'LOZENGE'), tab('90001000103', 'PASTILLE')].map((r) => Object.assign(r, { name: 'FIXTOL 7.6 MG LOZENGE' }));
  assert.equal(defaultQuantity(loz).qty, 1);
  // Pure: the rows are not changed.
  const before = JSON.stringify(rows);
  defaultQuantity(rows);
  assert.equal(JSON.stringify(rows), before);
});

// ---- Stage 2 review: one regression test per finding fixed, and the surviving mutants ----

test('stage 2 review: multiples under 0.01 are said in words, never with a "<" sign (behaviour F-E)', () => {
  assert.equal(formatSpreadMultiple(0.004), '<0.01×', 'the hero value keeps its sign');
  assert.equal(multipleWords(0.004), 'less than 0.01 times');
  assert.equal(multipleWords(13.067), '13.1 times');
  assert.doesNotMatch(multipleWords(0.0001), /</);
});

test('stage 2 review: Part D names as CMS files them, brand first; source names without "file file" (claims F-C, F-I)', () => {
  assert.equal(partDName({ brand_name: 'Abilify', generic_name: 'Aripiprazole' }), 'Abilify');
  assert.equal(partDName({ brand_name: null, generic_name: ' Aripiprazole ' }), 'Aripiprazole');
  assert.equal(partDName({ brand_name: 'Ciprofloxacin HCl*', generic_name: 'Ciprofloxacin HCl*' }), 'Ciprofloxacin HCl*', 'CMS’s * (more than one route) stays');
  assert.equal(partDName(null), '');
  assert.equal(sourceName(SOURCE_INFO.mfp), 'CMS Medicare negotiated price');
  assert.equal(sourceName(SOURCE_INFO.nadac), 'CMS NADAC');
  const rec = ELIQUIS.mfp.prices[0].unit_price;
  const f = freshness(rec, SOURCE_INFO.mfp, '2026-11-08');
  // The cadence agrees with "files" (stage 2 leftover): it read "files come out as CMS updates it".
  assert.equal(f.message, 'CMS Medicare negotiated price file dated 2026-11-02: 6 days old. New CMS Medicare negotiated price files come out when CMS adds, changes or ends a price.');
  assert.doesNotMatch(freshness(rec, SOURCE_INFO.mfp, '2027-03-01').message, /file file|files files/);
});

test('every source’s plain freshness line agrees in number: no "files … it" (stage 2 leftover)', () => {
  // The line every source without its own slot gets: an age, then when new files come out.
  for (const [id, info] of Object.entries(SOURCE_INFO)) {
    const m = freshness({ as_of_date: '2026-11-02', effective_date: '2026-11-02' }, { ...info, age_from: 'as_of_date', id: `plain-${id}` }, '2026-11-08').message;
    assert.match(m, /^.+: 6 days old\. New .+ files come out .+\.$/, `${id}: ${m}`);
    assert.doesNotMatch(m, /files come out\b[^.]*\bit\./, `${id}: ${m}`);
  }
});

test('stage 2 review: a negotiated price prints as CMS files it, to 6 decimals (claims F-J, numbers F-A)', () => {
  assert.equal(NEGOTIATED_PRICE_DP, 6);
  const mfp = ELIQUIS.mfp.prices[0].unit_price;
  assert.deepEqual([unitDecimals(mfp), formatRecordPrice(mfp), formatValue(mfp)], [6, '$4.145072', '$4.145072 per unit']);
  assert.deepEqual([unitDecimals(METFORMIN.nadac), formatRecordPrice(METFORMIN.nadac)], [5, '$0.01451']);
  const s = summarizeProduct([ELIQUIS], 60, { set: true, date: '2026-11-08' });
  assert.equal(s.reference.arith, '60 × $4.145072 per tablet');
});

test('stage 2 review: the negotiated price as an alternate says why there is no multiple (claims F-D)', () => {
  // One NDC of the card has a negotiated price, the other not: the card compares Part D, and the
  // negotiated price in Sources and method carries its own lines instead of a multiple.
  const other = clone(ELIQUIS);
  other.ndc = '90003000399';
  delete other.mfp;
  const s = summarizeProduct([ELIQUIS, other], 60, { date: '2026-11-08' });
  assert.equal(s.reference.kind, 'part_d');
  const alt = s.reference.alternates.find((a) => a.kind === 'mfp');
  assert.deepEqual(alt.compare_lines.map((l) => l.key), ['compare.mfp.none', 'compare.mfp.below', 'compare.mfp.below.why']);
  assert.ok(Object.isFrozen(alt.compare_lines));
  assert.equal(summarizeProduct([ELIQUIS], 60, { date: '2026-11-08' }).reference.alternates[0].compare_lines, null, 'a Part D alternate has none');
});

test('stage 2 review: Part B names no plan or PBM in the who-keeps line (claims F-F)', () => {
  const s = summarizeProduct([FIXTUMAB], 4);
  assert.equal(s.compare.kind, 'part_b');
  const keys = s.compare.lines.map((l) => l.key);
  assert.ok(keys.includes('compare.f2.partb'), keys.join(' '));
  assert.ok(!keys.includes('compare.f2') && !keys.includes('compare.f2.rebates'), keys.join(' '));
  assert.doesNotMatch(JSON.stringify(s.compare.lines), /plan|PBM/);
});

test('stage 2 review: an OTC product’s F4 estimate says the Rx fee median leaves out OTC fees (claims F-L)', () => {
  // Minnesota's prescribed-OTC fee, as the fee table transcribes CMS's PDF.
  const csv = readFileSync(new URL('../tools/sources/medicaid_dispensing_fees.csv', import.meta.url), 'utf8');
  const mn = csv.split(/\r?\n/).find((l) => l.startsWith('Minnesota,'));
  assert.match(mn, /prescribed over-the-counter drugs that are not ""covered outpatient drugs"" is \$3\.65\./);
  const otc = { ...clone(METFORMIN), otc: true };
  const s = summarizeProduct([otc], 30, { fees: FEES });
  assert.deepEqual({ ...s.medicaid_fee.otc_line }, { key: 'note.f4.otc', text: "Sold without a prescription. The $10.50 median leaves out fees for over-the-counter drugs, which can be lower: Minnesota's is $3.65." });
  assert.deepEqual(s.medicaid_fee.lines.map((l) => l.key), ['label.f4', 'f4.formula', 'note.f4.hero', 'note.f4.per_fill', 'note.f4.otc', 'fresh.fees']);
  assert.equal(summarizeProduct([METFORMIN], 30, { fees: FEES }).medicaid_fee.otc_line, null);
});

test('stage 2 review: a typed FDA package amount is still the package start (S2C-01, S2C-08)', () => {
  const pack = clone(METFORMIN);
  pack.identity.package_description = '14 TABLET in 1 BLISTER PACK (90001-001-01)';
  const typed = summarizeProduct([pack], 14, { set: true });
  assert.deepEqual([typed.quantity.start, typed.quantity.kicker, typed.quantity.is_package], ['package', 'For 1 package: 14 tablets', true]);
  assert.equal(paidComparison(5, typed).sentence, 'For 1 package (14 tablets), $5.00 is $4.80 more than the average invoice price ($0.20).');
  const plusOne = summarizeProduct([pack], 15, { set: true });
  assert.deepEqual([plusOne.quantity.start, plusOne.quantity.kicker, plusOne.quantity.is_package], ['reader', 'For the 15 tablets you set', false]);
  // is_package is true on a package start only.
  assert.equal(summarizeProduct(rowsNamed('ELIQUIS'), 30).quantity.is_package, false, 'rule30');
  assert.equal(summarizeProduct(rowsNamed('ELIQUIS'), 60).quantity.is_package, false, 'reader');
});

test('stage 2 review: the few-claims line under 100 claims, on plain and name-wide cards (S2C-02)', () => {
  assert.equal(FEW_CLAIMS, 100);
  const claims = (n) => ({ claims: { ...METFORMIN.part_d.claims, value: n } });
  const keys = (s) => s.compare.lines.map((l) => l.key);
  const plain = (n) => summarizeProduct([underMetformin('A 500 MG TABLET', '90001000301', 0.05, claims(n))], 30);
  assert.equal(plain(99).compare.form, 'plain');
  assert.deepEqual(keys(plain(99)), ['compare.partd.plain.more', 'compare.partd.years', 'compare.partd.few_claims', 'compare.f2', 'compare.f2.rebates']);
  assert.equal(plain(99).compare.lines[2].text, "Medicare's 2024 figure for this name rests on only 99 Part D claims.");
  assert.ok(!keys(plain(100)).includes('compare.partd.few_claims'), 'exactly 100 claims is enough');
  const wide = (n) => {
    const a = underMetformin('A 500 MG TABLET', '90001000301', 0.05, claims(n));
    const b = underMetformin('B 500 MG TABLET', '90001000401', 0.08, claims(n));
    return summarizeProduct([a], 30, { partDContext: partDNameContext([a, b]) });
  };
  assert.equal(wide(99).compare.form, 'name_wide');
  assert.deepEqual(keys(wide(99)), ['compare.name_wide.flip', 'compare.no_multiple', 'compare.partd.years', 'compare.partd.few_claims']);
  assert.deepEqual(keys(wide(100)), ['compare.name_wide.flip', 'compare.no_multiple', 'compare.partd.years']);
});

test('stage 2 review: the who-keeps line follows the high end of a multiple range (S2C-03)', () => {
  // NDCs at 0.90 and 1.2 times: some of the card is above, so F2 and the rebates line, not compare.below.
  const s = summarizeProduct([underMetformin('A 500 MG TABLET', '90001000301', 0.0711 / 0.9), underMetformin('A 500 MG TABLET', '90001000302', 0.0711 / 1.2)], 30);
  assert.deepEqual([s.compare.form, s.compare.hero], ['plain', '0.90× to 1.2×']);
  assert.deepEqual(s.compare.lines.map((l) => l.key), ['compare.partd.plain.range', 'compare.partd.years', 'compare.f2', 'compare.f2.rebates']);
  const below = summarizeProduct([underMetformin('A 500 MG TABLET', '90001000301', 0.0711 / 0.9), underMetformin('A 500 MG TABLET', '90001000302', 0.0711 / 1.04)], 30);
  assert.equal(below.compare.lines.at(-1).key, 'compare.below');
});

test('stage 2 review: the FX-04 and FX-05 thresholds, exactly on and just past them (S2C-09)', () => {
  // FX-04: the weekly lower median moving exactly 3 times is flagged; 2.99 times is not.
  const withHistory = (ndc, h) => ({ ...clone(METFORMIN), ndc, nadac_history: h });
  const medianMoving = (high) => [
    withHistory('90001000101', history(1, '2026-01-07', 1, '2026-01-07', [[0, 1, 1]])),
    withHistory('90001000102', history(1, '2026-01-07', 1, '2026-01-07', [[0, 1, 1]])),
    withHistory('90001000103', history(high, '2026-01-21', high, '2026-01-21', [[2, 3, high]])),
  ];
  assert.deepEqual([timeGap(medianMoving(3)).moved, timeGap(medianMoving(3)).ratio], ['median', 3]);
  assert.equal(timeGap(medianMoving(2.99)), null);
  // FX-05 rule a: exactly 1.05 times reads above; exactly 0.95 does not read below.
  const key = METFORMIN.part_d.key;
  const avg = (v) => ({ avg_per_unit: { ...METFORMIN.part_d.avg_per_unit, value: v } });
  const atHigh = nameWideTests([underMetformin('A 500 MG TABLET', '90001000301', 1, avg(1.05)), underMetformin('B 500 MG TABLET', '90001000401', 2, avg(1.05))]).get(key);
  assert.deepEqual([atHigh.flagged, atHigh.test, atHigh.apart, atHigh.maker], [true, 'flip', false, false]);
  const atLow = nameWideTests([underMetformin('A 500 MG TABLET', '90001000301', 1, avg(0.95)), underMetformin('B 500 MG TABLET', '90001000401', 0.5, avg(0.95))]).get(key);
  assert.deepEqual([atLow.flagged, atLow.flip, atLow.apart, atLow.maker], [false, false, false, false]);
});

test('stage 2 review: the FX-01 and FX-02 guards no other test reaches (S2C-10)', () => {
  // A pack range from $0.004 to $0.02 is not "under a cent": only a whole range under it is.
  const range = summarizeProduct([underMetformin('A 500 MG TABLET', '90001000301', 0.004), underMetformin('A 500 MG TABLET', '90001000302', 0.02)], 1, { set: true });
  assert.deepEqual([range.pack.min.value, range.pack.max.value, range.compare.form], [0.004, 0.02, 'plain']);
  // A NADAC unit OpenBill has no start for: a placeholder at 1, with everything held.
  const odd = { ...clone(METFORMIN), unit: 'XX' };
  const dq = defaultQuantity([odd]);
  assert.deepEqual([dq.qty, dq.start, dq.placeholder], [1, 'placeholder', true]);
  assert.equal(dq.reason, 'NADAC prices this product per XX, a unit OpenBill has no starting quantity for, so the card starts at 1 XX.');
  const s = summarizeProduct([odd], 1, { fees: FEES });
  assert.deepEqual([s.quantity.start, s.quantity.placeholder, s.compare.shown, s.medicaid_fee.held, paidComparison(5, s).held], ['placeholder', true, false, true, true]);
  // FX-02 counts tablets, capsules, lozenges, troches and films only, each level in one container.
  assert.equal(packageCount('1 KIT in 1 CARTON (0000-0000-01)'), null);
  assert.equal(packageCount('1 BLISTER PACK in 1 CARTON (0000-0000-01)'), null);
  assert.equal(packageCount('10 TABLET in 2 BLISTER PACK (0000-0000-01)'), null);
  assert.equal(packageCount('2 BLISTER PACK in 1 CARTON (0000-0000-01) / 4 TABLET in 1 BLISTER PACK'), 8);
});

test('stage 2 review: five choices the spec makes that no real product reaches today (S2C-11)', () => {
  // C09: of two NDCs that moved, the card names the one that moved most.
  const withHistory = (ndc, h) => ({ ...clone(METFORMIN), ndc, nadac_history: h });
  const two = timeGap([withHistory('90001000101', history(0.01, '2026-05-20', 0.04, '2026-01-07')), withHistory('90001000102', history(0.01, '2026-05-20', 0.06, '2026-01-07'))]);
  assert.deepEqual([two.ndc, two.ratio, two.ndcs_moved], ['90001000102', 6, 2]);
  // D10: a maker with no claims, or a zero average, is not a maker for rule d.
  const key = METFORMIN.part_d.key;
  const noClaims = nameWideTests([underMetformin('A 500 MG TABLET', '90001000301', 0.02, { makers: [['Zero', 0, 0.01]] })]).get(key);
  assert.deepEqual([noClaims.median_maker, noClaims.maker, noClaims.flagged], [null, false, false]);
  const zeroAvg = nameWideTests([underMetformin('A 500 MG TABLET', '90001000301', 0.06, { makers: [['Free', 50, 0], ['X', 50, 0.06]] })]).get(key);
  assert.deepEqual([zeroAvg.median_maker.name, zeroAvg.maker, zeroAvg.flagged], ['X', false, false]);
  // D21: any Part D name on the card can flag it, not only the first NDC's.
  const a = underMetformin('A 500 MG TABLET', '90001000301', 0.05);
  const other = { key: 'Other Name|Other Name', brand_name: null, generic_name: 'Other Name' };
  const b = underMetformin('A 500 MG TABLET', '90001000302', 0.05, other);
  const c = underMetformin('B 500 MG TABLET', '90001000401', 0.08, other);
  const context = partDNameContext([a, b, c]);
  assert.equal(nameWide(a, context).flagged, false);
  const card = summarizeProduct([a, b], 30, { partDContext: context });
  assert.deepEqual([card.per_ndc[0].ndc, card.compare.form, card.compare.headline], ['90001000301', 'name_wide', 'One Part D average covers every strength and form of Other Name']);
  // E05: when both ends are extreme, the card names the high one.
  const both = summarizeProduct([underMetformin('A 500 MG TABLET', '90001000301', 0.711), underMetformin('A 500 MG TABLET', '90001000302', 0.0711 / 25)], 30);
  assert.equal(both.compare.form, 'extreme');
  assert.deepEqual(both.compare.lines[0], { key: 'compare.partd.extreme.high', text: "Part D's 2024 figure is 25.0 times the average invoice price. Different units, averaged strengths or a price change can cause a gap that size." });
  // F04: of two negotiated prices in force on a date, the one that took effect last applies.
  const overlap = clone(ELIQUIS);
  const first = overlap.mfp.prices[0];
  overlap.mfp.prices = [first, { ...first, effective_date: '2026-06-01', unit_price: { ...first.unit_price, value: 4.1, effective_date: '2026-06-01' } }];
  assert.deepEqual([mfpStatus(overlap, '2026-11-08').price.effective_date, mfpStatus(overlap, '2026-11-08').price.unit_price.value], ['2026-06-01', 4.1]);
  assert.equal(mfpStatus(overlap, '2026-05-31').price.unit_price.value, 4.145072);
});

// Re-pinned to the 2026-12-02 build: the OTC counts (1,209 / 962 / 247 on 2026-11-04) and
// XOFLUZA's NADAC ($161.90 then, $161.88 now) moved with the data; every other line is unchanged.
test('stage 2 review on the real data: the named cards (claims F-B, F-C, F-D, F-L; S2C-01, S2C-02, S2C-08)', (t) => {
  const real = realProducts(t);
  if (!real) return;
  const { doc, products } = real;
  if (doc.sources.nadac.as_of_date !== '2026-12-02' || doc.sources.mfp.as_of_date !== '2026-11-25') {
    t.skip(`data/drugs.json is the NADAC file of ${doc.sources.nadac.as_of_date}, not the 2026-12-02 build these cards are from`);
    return;
  }
  real.context = real.context || partDNameContext(products.flatMap((p) => p.rows));
  const rowsOf = (name) => products.find((p) => p.name === name).rows;
  const at = (name, qty, set) => summarizeProduct(rowsOf(name), qty, { partDContext: real.context, set, sources: doc.sources, date: '2026-12-02', fees: doc.medicaid_dispensing_fees });
  // F-C: Abilify's Part D figure is CMS's Abilify row, and the note says so.
  const abilify = at('ABILIFY 10 MG TABLET', 30, false).reference.notes.find((n) => n.key === 'note.partd.full');
  assert.match(abilify.text, /every strength, form and route sold as Abilify, so it is not this product's own price\.$/);
  // F-B: a name CMS files cut at 30 characters. Since decision 91 it is matched by its cut name, and
  // the line gives the real reason, the unit mix of CMS's one average; it never says OTC or rare.
  const amox = at('AMOX-CLAV 875-125 MG TABLET', 20, true).medicare_reason;
  assert.deepEqual([amox.key, amox.text], ['reason.partd.mixed_units', "Products under Part D's name Amoxicillin-Clavulanate Potass mix units, and tablet is not the clear majority, so we do not use it."]);
  assert.doesNotMatch(amox.text, /prescription|11 claims/);
  // Decision 91: a combination CMS cut at 30 characters now has its Part D figure.
  const tri = at('TRIAMTERENE-HYDROCHLOROTHIAZIDE 37.5-25 MG TB', 30, false);
  assert.deepEqual([tri.reference.kind, tri.reference.range.records.map((r) => [r.value, r.per])], ['part_d', [[0.1220538304, 'EA']]]);
  assert.match(tri.reference.range.records[0].reason, /Triamterene-Hydrochlorothiazid \/ Triamterene\/Hydrochlorothiazid/);
  assert.ok(tri.per_ndc.every((x) => !x.reference.missing), 'all 12 NDCs join the cut name');
  // F-D: the Prasco dapagliflozin NDCs: a Part D card whose negotiated-price alternate is a ceiling.
  for (const name of ['DAPAGLIFLOZIN 10 MG TABLET', 'DAPAGLIFLOZIN 5 MG TABLET']) {
    const s = at(name, 30, false);
    assert.equal(s.reference.kind, 'part_d', name);
    assert.deepEqual(s.reference.alternates.map((a) => [a.kind, a.compare_lines.map((l) => l.key)]), [['mfp', ['compare.mfp.none', 'compare.mfp.ceiling']]], name);
  }
  // F-L: 1,203 products have an OTC NDC; the 953 with an F4 figure all say the fee median leaves OTC out.
  const otc = products.filter((p) => p.rows.some((r) => r.otc === true));
  const f4 = otc.map((p) => summarizeProduct(p.rows, defaultQuantity(p.rows).qty, { fees: doc.medicaid_dispensing_fees, sources: doc.sources }).medicaid_fee);
  assert.deepEqual([otc.length, f4.filter((f) => !f.held && f.otc_line && f.otc_line.key === 'note.f4.otc').length, f4.filter((f) => f.held).length], [1203, 953, 250]);
  // S2C-01 and S2C-08: XOFLUZA typed at its FDA package of 1 is still the package start.
  const xof = at('XOFLUZA 80 MG TABLET', 1, true);
  assert.deepEqual([xof.quantity.start, xof.quantity.kicker, xof.quantity.is_package], ['package', 'For 1 package: 1 tablet', true]);
  assert.equal(paidComparison(165, xof).sentence, 'For 1 package (1 tablet), $165.00 is $3.12 more than the average invoice price ($161.88).');
  assert.deepEqual([at('XOFLUZA 80 MG TABLET', 2, true).quantity.start, at('XOFLUZA 80 MG TABLET', 2, true).quantity.is_package], ['reader', false]);
  assert.deepEqual([at('ARIPIPRAZOLE 10 MG TABLET', 30, false).quantity.start, at('ARIPIPRAZOLE 10 MG TABLET', 30, false).quantity.is_package], ['rule30', false]);
  // S2C-02: ZOMACTON's name rests on 46 claims; the name-wide card says so.
  const zom = at('ZOMACTON 10 MG VIAL', 1, true).compare;
  assert.equal(zom.form, 'name_wide');
  assert.equal(zom.lines.at(-1).text, "Medicare's 2024 figure for this name rests on only 46 Part D claims.");
});

test('stage 2 review: each name-wide test is worked out when a card asks, and equals the full set (behaviour F-B)', (t) => {
  // Fixture: the context answers the same as nameWideTests, before and after a first call.
  const rows = [underMetformin('A 500 MG TABLET', '90001000301', 0.05), underMetformin('B 500 MG TABLET', '90001000401', 0.08), APAP, HEPARIN];
  const context = partDNameContext(rows);
  const all = nameWideTests(rows);
  assert.deepEqual(nameWide(rows[0], context), all.get(rows[0].part_d.key));
  assert.equal(nameWide(rows[1], context), nameWide(rows[0], context), 'one test per name, kept');
  assert.equal(nameWide(APAP, context), null);
  // Real data: every row with a Part D name gets the test nameWideTests gives over all rows.
  const real = realProducts(t);
  if (!real) return;
  const linked = real.products.flatMap((p) => p.rows);
  const fresh = partDNameContext(linked);
  const tests = nameWideTests(linked);
  let rowsChecked = 0;
  for (const r of linked) {
    if (!r.part_d || !r.part_d.key) continue;
    rowsChecked++;
    assert.deepEqual(nameWide(r, fresh), tests.get(r.part_d.key) || null, r.ndc);
  }
  assert.ok(rowsChecked > 10000, `${rowsChecked} rows`);
});
