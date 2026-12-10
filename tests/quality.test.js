// Quality floors CI holds on data/drugs.json (brief, "Testing"; ARCHITECTURE.md, "Tests"):
// at least 70% of rows filed, every source with an https source_url, every record with a
// source_url, no usd record at or below 0, and every record valid; and, on the cards (stage 2),
// no multiple on a placeholder quantity, a data year in every Part D comparison and a reason on
// every card with no Medicare figure. Each data floor is checked directly on the data here, and
// every floor again through src/build/quality.js, which writes the same floors into
// docs/DATA-QUALITY.md, so the published table cannot say PASS while this fails.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRecord } from '../src/core/provenance.js';
import { isoDate } from '../src/core/dates.js';
import { PAID_MAX_USD, distinctLabelers, formatSpreadMultiple, summarizeProduct, defaultQuantity, paidComparison, paidLadder, medicaidFeeMedian } from '../src/core/rules.js';
import { EXTREME_HEADLINE, HONESTY, PAID_PRIVACY, NOT_YOUR_PRICE, say, choices, tableRows } from '../src/core/words.js';
import { formatMoney } from '../src/core/money.js';
import { renderMethodology, BROWSER_FLOOR, notLiveWhy, exampleGeneric } from '../src/build/methodology.js';
import { CANNOT_KEYS } from '../src/core/cite.js';
import {
  analyzeDoc,
  checkFloors,
  cardFloors,
  collectRecords,
  renderDataQuality,
  pct,
  plural,
  FLOOR_FILED_PERCENT,
  PART_D_UNMATCHED_REASONS,
  PART_B_UNMATCHED_REASONS,
  PART_B_RECONCILED_BY,
  MFP_WITHOUT_NADAC_REASONS,
  RECORD_TABLES,
} from '../src/build/quality.js';

const DOC = JSON.parse(readFileSync(new URL('../data/drugs.json', import.meta.url), 'utf8'));
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));

const HTTPS_RE = /^https:\/\/[^\s/]+\.[^\s]*$/;
const METHODOLOGY_RE = /^methodology\.html#[a-z0-9][a-z0-9-]*$/;

// The worked examples' product, computed the way methodology.js does: the showcase, at the
// quantity its card starts at, with the same Part D name context, sources, date and fee table
// (analyzeDoc's summaryOpts). A refresh moves the numbers; the sentences around them stay.
function showcaseExample(doc) {
  const a = analyzeDoc(doc);
  const product = a.productList.find((p) => p.name === 'ARIPIPRAZOLE 10 MG TABLET');
  const dq = defaultQuantity(product.rows);
  return { dq, s: summarizeProduct(product.rows, dq.qty, a.summaryOpts) };
}

// Every record position the schema defines (ARCHITECTURE.md, schema openbill.drugs/5), listed
// by hand, so a record in an unexpected place shows up as a count mismatch with collectRecords.
// /4 added the year's lowest and highest NADAC on a row, the negotiated prices on a row and for
// NDC-9s NADAC does not list, and the state fee table. /5 added Part D's totals under a name.
function schemaRecords(doc) {
  const out = [];
  const put = (path, rec) => {
    if (rec !== undefined && rec !== null) out.push({ path, record: rec });
  };
  const prices = (at, list) => {
    (Array.isArray(list) ? list : []).forEach((p, i) => {
      put(`${at}.prices[${i}].unit_price`, p.unit_price);
      put(`${at}.prices[${i}].price_30day`, p.price_30day);
    });
  };
  for (const r of doc.rows) {
    const at = `rows[ndc ${r.ndc}]`;
    put(`${at}.nadac`, r.nadac);
    put(`${at}.generic_nadac`, r.generic_nadac);
    if (r.part_b) {
      for (const k of ['bill_units_per_package', 'package_size', 'package_qty']) put(`${at}.part_b.${k}`, r.part_b[k]);
    }
    if (r.nadac_history) {
      put(`${at}.nadac_history.low`, r.nadac_history.low);
      put(`${at}.nadac_history.high`, r.nadac_history.high);
    }
    if (r.mfp) prices(`${at}.mfp`, r.mfp.prices);
    // N4 (decision 94): State Drug Utilization Data's three sums.
    if (r.medicaid_use) for (const k of ['units', 'prescriptions', 'reimbursed']) put(`${at}.medicaid_use.${k}`, r.medicaid_use[k]);
    // N5 (decision 95): the row's NADAC in the mid-year weekly file of Part D's data year. The weekly
    // runs of nadac_history are arrays of numbers and dates, not records.
    put(`${at}.nadac_same_year`, r.nadac_same_year);
  }
  for (const [k, e] of Object.entries(doc.part_d_names || {})) {
    put(`part_d_names[${JSON.stringify(k)}].avg_per_unit`, e.avg_per_unit);
    put(`part_d_names[${JSON.stringify(k)}].claims`, e.claims);
  }
  for (const [k, e] of Object.entries(doc.part_b_codes || {})) {
    put(`part_b_codes[${JSON.stringify(k)}].payment_limit`, e.payment_limit);
    put(`part_b_codes[${JSON.stringify(k)}].coinsurance_pct`, e.coinsurance_pct);
  }
  for (const [k, e] of Object.entries(doc.mfp_without_nadac || {})) prices(`mfp_without_nadac[${JSON.stringify(k)}]`, e.prices);
  for (const [k, e] of Object.entries(doc.medicaid_dispensing_fees || {})) {
    put(`medicaid_dispensing_fees[${JSON.stringify(k)}].fee_low`, e.fee_low);
    put(`medicaid_dispensing_fees[${JSON.stringify(k)}].fee_high`, e.fee_high);
  }
  for (const [k, e] of Object.entries(doc.part_d_totals || {})) {
    for (const f of ['spending', 'claims', 'beneficiaries', 'per_claim', 'per_beneficiary']) put(`part_d_totals[${JSON.stringify(k)}].${f}`, e[f]);
  }
  return out;
}

const RECORDS = schemaRecords(DOC);

function listSome(items, n = 10) {
  return items.slice(0, n).join('\n  ') + (items.length > n ? `\n  … and ${items.length - n} more` : '');
}

// Stage 2 moved the schema to /4 (decision 57); stage 4 to /5 (decision 92: part_d_totals). The /4
// pin was the old truth.
test('data/drugs.json is schema openbill.drugs/5 with rows', () => {
  assert.equal(DOC.schema, 'openbill.drugs/5');
  assert.ok(Array.isArray(DOC.rows) && DOC.rows.length > 0, 'data/drugs.json has no rows');
  assert.deepEqual(RECORD_TABLES, ['part_d_names', 'part_b_codes', 'mfp_without_nadac', 'medicaid_dispensing_fees', 'part_d_totals']);
});

test(`floor: at least ${FLOOR_FILED_PERCENT}% of rows are filed`, () => {
  const n = DOC.rows.length;
  const filed = DOC.rows.filter((r) => r.nadac && r.nadac.state === 'filed').length;
  assert.ok(
    filed * 100 >= FLOOR_FILED_PERCENT * n,
    `only ${filed} of ${n} rows (${pct(filed, n)}) are filed (a row's state is its NADAC price's state); the floor is ${FLOOR_FILED_PERCENT}%`,
  );
});

test('floor: every source has an https source_url', () => {
  const ids = Object.keys(DOC.sources || {});
  assert.ok(ids.length > 0, 'data/drugs.json lists no sources');
  const bad = ids.filter((id) => !(typeof DOC.sources[id].source_url === 'string' && HTTPS_RE.test(DOC.sources[id].source_url)));
  assert.deepEqual(bad, [], `sources without an https:// source_url: ${bad.map((id) => `${id} (${JSON.stringify(DOC.sources[id].source_url)})`).join(', ')}`);
});

test('floor: every record has a source_url', () => {
  const bad = RECORDS.filter(({ record }) => {
    const u = record.source_url;
    return !(typeof u === 'string' && (HTTPS_RE.test(u) || METHODOLOGY_RE.test(u)));
  });
  assert.equal(
    bad.length,
    0,
    `${bad.length} of ${RECORDS.length} records have no https:// or methodology.html# source_url:\n  ${listSome(bad.map((x) => `${x.path}: ${JSON.stringify(x.record.source_url)}`))}`,
  );
});

test('floor: no usd record is 0 or less', () => {
  const usd = RECORDS.filter(({ record }) => record.kind === 'usd');
  assert.ok(usd.length > 0, 'no usd records found');
  const bad = usd.filter(({ record }) => !(typeof record.value === 'number' && Number.isFinite(record.value) && record.value > 0));
  assert.equal(bad.length, 0, `${bad.length} of ${usd.length} usd records are 0, negative or not a number:\n  ${listSome(bad.map((x) => `${x.path}: ${JSON.stringify(x.record.value)}`))}`);
});

test('every record validates', () => {
  const bad = [];
  for (const { path, record } of RECORDS) {
    const p = validateRecord(record);
    if (p.length) bad.push(`${path}: ${p.join('; ')}`);
  }
  assert.equal(bad.length, 0, `${bad.length} of ${RECORDS.length} records fail validateRecord():\n  ${listSome(bad)}`);
});

test('no record hides outside the places the schema puts records', () => {
  const found = collectRecords(DOC);
  const expected = new Set(RECORDS.map((x) => x.path));
  const extra = found.filter((x) => !expected.has(x.path)).map((x) => x.path);
  assert.deepEqual(extra, [], `records outside the schema's record fields:\n  ${listSome(extra)}`);
  assert.equal(found.length, RECORDS.length);
});

test('the builder counts records and rows by state as the data has them', () => {
  const byState = {};
  for (const { record } of RECORDS) byState[record.state] = (byState[record.state] || 0) + 1;
  assert.deepEqual(DOC.counts.records_by_state, byState, 'counts.records_by_state disagrees with the records');
  const rowState = {};
  for (const r of DOC.rows) rowState[r.nadac.state] = (rowState[r.nadac.state] || 0) + 1;
  assert.deepEqual(DOC.counts.rows_by_state, rowState, 'counts.rows_by_state disagrees with the rows');
  assert.equal(DOC.counts.rows, DOC.rows.length);
});

test('every count DATA-QUALITY.md recomputes matches counts in data/drugs.json', () => {
  const { mismatches } = analyzeDoc(DOC);
  assert.deepEqual(mismatches, [], `recomputed counts disagree with counts:\n  ${listSome(mismatches.map((m) => `${m.key}: builder ${JSON.stringify(m.builder)}, recomputed ${JSON.stringify(m.recomputed)}`))}`);
});

test('every null join is accounted for and described', () => {
  const c = DOC.counts;
  const sum = (m) => Object.values(m).reduce((a, n) => a + n, 0);
  assert.equal(sum(c.part_d_unmatched) + c.part_d_matched, DOC.rows.length, 'Part D: matched + unmatched reasons must add up to the rows');
  assert.equal(sum(c.part_b_unmatched) + c.part_b_matched, DOC.rows.length, 'Part B: matched + unmatched reasons must add up to the rows');
  const undescribedD = Object.keys(c.part_d_unmatched).filter((k) => !Object.hasOwn(PART_D_UNMATCHED_REASONS, k));
  const undescribedB = Object.keys(c.part_b_unmatched).filter((k) => !Object.hasOwn(PART_B_UNMATCHED_REASONS, k));
  assert.deepEqual(undescribedD, [], 'Part D reason codes with no description in src/build/quality.js');
  assert.deepEqual(undescribedB, [], 'Part B reason codes with no description in src/build/quality.js');
  // Stage 2: every negotiated price with no NADAC row is counted under a described reason, and
  // the description is the one the data carries on the entry.
  assert.equal(sum(c.mfp_without_nadac_by_reason), Object.keys(DOC.mfp_without_nadac).length);
  for (const [k, e] of Object.entries(DOC.mfp_without_nadac)) {
    const code = Object.keys(MFP_WITHOUT_NADAC_REASONS).find((r) => MFP_WITHOUT_NADAC_REASONS[r] === e.reason);
    assert.ok(code && Object.hasOwn(c.mfp_without_nadac_by_reason, code), `mfp_without_nadac[${k}]: reason not described: ${e.reason}`);
  }
});

// Stage 2 added three floors on the cards (decisions 63, 65 and 68), so four became seven; the
// four data floors are unchanged.
test('the floors in DATA-QUALITY.md pass, and say so', () => {
  const floors = checkFloors(DOC);
  assert.deepEqual(
    floors.map((f) => f.id),
    ['rows-filed', 'source-urls', 'record-urls', 'usd-positive', 'placeholder-no-multiple', 'part-d-year', 'medicare-reason'],
  );
  const failed = floors.filter((f) => !f.pass);
  assert.deepEqual(failed, [], `failing floors:\n  ${failed.map((f) => `${f.label}: ${f.detail}`).join('\n  ')}`);
  const md = renderDataQuality(DOC);
  const floorTable = md.slice(md.indexOf('## Floors'));
  assert.equal((floorTable.match(/\| PASS \|/g) || []).length, 7);
  assert.doesNotMatch(md, /FAIL/);
});

// The card floors themselves, so they cannot pass by never failing.
test('the card floors fail when a card breaks them', () => {
  const good = cardFloors({ placeholders: 3, placeholderMultiples: 0, reasons: { no_part_d_name: 2 }, noReason: 0 }, { noYear: [] });
  assert.ok(good.every((f) => f.pass));
  const bad = Object.fromEntries(
    cardFloors({ placeholders: 3, placeholderMultiples: 1, reasons: { no_part_d_name: 2 }, noReason: 1 }, { noYear: ['X 1 MG TABLET'] }).map((f) => [f.id, f]),
  );
  assert.equal(bad['placeholder-no-multiple'].pass, false);
  assert.match(bad['placeholder-no-multiple'].detail, /^3 cards start on a placeholder quantity; 1 of them show a multiple\.$/);
  assert.equal(bad['part-d-year'].pass, false);
  assert.match(bad['part-d-year'].detail, /X 1 MG TABLET/);
  assert.equal(bad['medicare-reason'].pass, false);
  assert.match(bad['medicare-reason'].detail, /^1 of 3 cards with no Medicare figure give no reason line\.$/);
});

test('DATA-QUALITY.md starts with the do-not-edit note and is deterministic', () => {
  const md = renderDataQuality(DOC);
  assert.equal(md.split('\n')[0], '<!-- generated by build.js from data/drugs.json — do not edit -->');
  assert.ok(md.endsWith('\n') && !md.endsWith('\n\n'));
  assert.doesNotMatch(md, /\r/);
  assert.equal(renderDataQuality(structuredClone(DOC)), md, 'the same data must give the same bytes');
});

// The floor logic itself, on the small v3 fixture, so a floor cannot pass by never failing.
test('floors fail when the data breaks them', () => {
  assert.ok(checkFloors(FIXTURE).every((f) => f.pass), 'the fixture passes every floor');
  const bad = structuredClone(FIXTURE);
  const n = bad.rows.length;
  const estimated = Math.ceil(n * 0.31);
  for (const r of bad.rows.slice(0, estimated)) r.nadac.state = 'estimated';
  bad.rows[n - 1].nadac.value = 0;
  bad.sources.nadac.source_url = 'http://data.medicaid.gov/x';
  delete bad.rows[n - 2].nadac.source_url;
  const byId = Object.fromEntries(checkFloors(bad).map((f) => [f.id, f]));
  assert.equal(byId['rows-filed'].pass, false);
  assert.match(byId['rows-filed'].detail, new RegExp(`^${n - estimated} of ${n} rows`));
  assert.equal(byId['source-urls'].pass, false);
  assert.match(byId['source-urls'].detail, /nadac/);
  assert.equal(byId['record-urls'].pass, false);
  assert.equal(byId['usd-positive'].pass, false);
  const md = renderDataQuality(bad);
  assert.equal((md.match(/\*\*FAIL\*\*/g) || []).length, 4);
});

test('counts.part_b_unit_reconciled_by is described and must add up to the reconciled rows', () => {
  const by = DOC.counts.part_b_unit_reconciled_by;
  assert.ok(by && typeof by === 'object', 'data/drugs.json has no counts.part_b_unit_reconciled_by');
  const undescribed = Object.keys(by).filter((k) => !Object.hasOwn(PART_B_RECONCILED_BY, k));
  assert.deepEqual(undescribed, [], 'reconcile methods with no description in src/build/quality.js');
  // A breakdown that does not add up is reported as a mismatch, not published as a statistic.
  const bad = structuredClone(FIXTURE);
  const reconciled = bad.rows.filter((r) => r.part_b && r.part_b.package_unit !== null && r.part_b.package_unit !== undefined).length;
  bad.counts.part_b_unit_reconciled_by = { fda_amount: reconciled + 1 };
  assert.ok(analyzeDoc(bad).mismatches.some((m) => m.key === 'part_b_unit_reconciled_by (sum)'));
  const good = structuredClone(FIXTURE); // analyzeDoc caches per doc object, so a fresh one
  good.counts.part_b_unit_reconciled_by = { fda_amount: reconciled };
  assert.ok(!analyzeDoc(good).mismatches.some((m) => m.key === 'part_b_unit_reconciled_by (sum)'));
});

// methodology.html must describe what the page and the data do (reviews NUM-10, DOC-6, DOC-1).
test('methodology.html describes the multi-route rule, the extreme headline, the browser floor and UTC ages', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = bodyHtml.replace(/<[^>]+>/g, '');
  // Every Part D reason the data records is described, the multi-route ones included.
  assert.doesNotMatch(text, /not yet described on this page/);
  for (const k of Object.keys(DOC.counts.part_d_unmatched)) assert.ok(text.includes(PART_D_UNMATCHED_REASONS[k]), `reason ${k} is not on the page`);
  assert.match(bodyHtml, /<li id="multi-route">/);
  // The card leads with the headline for an extreme spread; the test is made before rounding.
  assert.ok(text.includes(`“${EXTREME_HEADLINE}”`), 'the extreme-gap headline is not quoted');
  assert.match(text, /tested on the ratio at full precision, before it is rounded/);
  // A blank Part D outlier flag is explained in the provenance panel's reason, not on the card.
  // Stage 2's placeholder rule (FX-01, method.qty.placeholder) does say "the card says so", and
  // truly, so the check is now on the flag's own sentence rather than on the phrase anywhere.
  for (const sentence of text.split(/(?<=\.)\s+/)) {
    if (/outlier flag|blank flag/.test(sentence)) assert.doesNotMatch(sentence, /the card says so/);
  }
  assert.match(text, /a blank flag counts as not flagged, and the provenance panel says so/);
  // The browser floor, from the same constant the docs test checks.
  for (const [name, version] of BROWSER_FLOOR) assert.ok(text.includes(`${name} ${version}`), `${name} ${version} missing`);
  // Ages count from today's UTC date: no claim that the viewer's time zone matters.
  assert.match(text, /today’s UTC date/);
  assert.doesNotMatch(text, /time zone behind UTC/);
});

// The page counts a code's labelers as companies (distinctLabelers, review PARTB-8) and shows a
// spread just inside a threshold with enough digits (formatSpreadMultiple); methodology.html said
// the opposite of both (final pass).
test('methodology.html counts labelers as the page does and shows 0.2046 as the page does', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = bodyHtml.replace(/<[^>]+>/g, '');
  const codes = Object.values(DOC.part_b_codes);
  const single = codes.filter((c) => distinctLabelers(c.labelers).length === 1).length;
  assert.equal(analyzeDoc(DOC).singleLabelerCodes, single);
  assert.ok(text.includes(`${single} of the ${codes.length} codes have a single labeler`), 'single-labeler count differs from the page');
  assert.doesNotMatch(text, /does not merge/);
  assert.doesNotMatch(text, /0\.2046 is shown as 0\.20×/);
  assert.ok(text.includes(`card shows it as ${formatSpreadMultiple(0.2046)}`));
  // The builder's own count stays a count of names, and still agrees with the data.
  assert.ok(!analyzeDoc(DOC).mismatches.some((m) => m.key === 'part_b_single_labeler_codes'));
});

// Stage 2 (decisions 59 and 61, F2 and F4): the cost-plus estimate is gone. These two tests
// replace the cost-plus one (decision 39, superseded) and the cost-plus form of the paid one:
// methodology.html now describes NADAC + the median Medicaid fee from the slots in words.js and
// the fee table in the data, says who keeps a difference, and gives the honesty lines verbatim.
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

// The reader-facing phrases stage 2 retired (F1, F4), straight or curly apostrophe.
const BANNED = [
  'pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays',
  'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx',
];
const bannedIn = (text) => {
  const t = text.toLowerCase().replace(/’/g, "'");
  return BANNED.filter((p) => t.includes(p));
};

// Stage 2 review S2C-04: the raw files, not only their visible text. The bundler copies source
// comments into the page's inline script, where view-source and any text search find them.
test('the built pages carry no retired phrase anywhere in their source, comments and data included', () => {
  for (const rel of ['openbill.html', 'methodology.html']) {
    const raw = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.deepEqual(bannedIn(raw), [], rel);
  }
});

test('methodology.html describes NADAC + the median Medicaid fee from the slots, with its table and what it is not', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = plain(bodyHtml);
  for (const id of ['medicaid-fee-estimate', 'what-you-paid', 'what-to-ask', 'drug-pages', 'limit-medicaid-fee', 'who-keeps', 'join-mfp', 'negotiated-price', 'name-wide-average', 'time-gap']) {
    assert.match(bodyHtml, new RegExp(`id="${id}"`), `#${id}`);
  }
  // What to ask (N2, decision 85): each question's condition, and the counter's own context line.
  for (const [k, v] of tableRows('method.ask.when')) assert.ok(text.includes(k + v), `what to ask: ${k}`);
  assert.ok(text.includes(say('n2.context')), 'the context line, from the counter’s slot');
  for (const gone of ['cost-plus', 'limit-cost-plus']) assert.doesNotMatch(bodyHtml, new RegExp(`id="${gone}"`), `#${gone} is gone`);
  assert.deepEqual(bannedIn(text), [], 'phrases stage 2 retired');
  for (const [k, v] of tableRows('method.f4.params')) assert.ok(text.includes(k + v), `parameter ${k}`);
  for (const c of choices('method.f4.not')) assert.ok(text.includes(c), `what it is not: ${c}`);
  assert.ok(bodyHtml.includes(`href="${DOC.sources.medicaid_fees.source_url}"`), 'the fee table is linked');
  assert.ok(text.includes(plain(say('method.who_keeps'))), 'who keeps the difference');
  assert.ok(text.includes(NOT_YOUR_PRICE), 'the Medicare line');
  // The showcase is the worked example: NADAC total + fee = estimate, in cents.
  const a = analyzeDoc(DOC);
  const { dq, s } = showcaseExample(DOC);
  const f4 = s.medicaid_fee;
  assert.equal(f4.held, false);
  assert.equal(f4.min.state, 'estimated');
  const [pack, fee, total] = [s.pack.min.value, f4.fee.value, f4.min.value].map((v) => Math.round(v * 100));
  assert.equal(pack + fee, total, 'the estimate is the rounded NADAC total plus the fee, to the cent');
  assert.ok(
    text.includes(
      say('method.f4.worked', {
        qty: dq.qty,
        unit_plural: s.quantity.vars.unit_plural,
        name: 'ARIPIPRAZOLE 10 MG TABLET',
        nadac_pack: formatMoney(pack / 100),
        fee: f4.fee.text,
        f4_total: formatMoney(total / 100),
      }),
    ),
    'the worked example',
  );
  assert.ok(text.includes(`${f4.formula}`), 'the card formula in the example');
  assert.ok(text.includes(say('method.f4.coverage', { n_f4: a.f4.products.toLocaleString('en-US'), n_products: a.products.toLocaleString('en-US') })), 'coverage');
  assert.ok(a.f4.products > 0 && a.f4.products + a.f4.held <= a.products);
});

// The F4 slots carry the fee table's figures as written text (wording.md). They must be this
// data's figures: a refresh that changes the table fails here until the words are updated.
test('the fee figures written into the slots are the fee table’s', () => {
  const m = medicaidFeeMedian(DOC.medicaid_dispensing_fees);
  const src = DOC.sources.medicaid_fees;
  const panel = say('panel.f4', { fee: m.text });
  const has = (key, part, txt = say(key, { fee: m.text, decision_link: 'decision 61', f4_lo: 'LO', f4_hi: 'HI' })) => assert.ok(txt.includes(part), `${key} should say ${part}`);
  for (const key of ['method.rule.f4.summary', 'method.rule.f4.formula', 'method.shows.f4', 'readme.f4']) has(key, m.text);
  has('method.f4.params', `${m.text}, once per fill`, tableRows('method.f4.params').flat().join(' '));
  has('method.f4.params', `quarter ending ${src.quarter_ending} (page updated ${src.as_of_date})`, tableRows('method.f4.params').flat().join(' '));
  has('fresh.fees', `quarter ending ${src.quarter_ending}, posted by CMS on ${src.as_of_date}`);
  assert.ok(panel.includes(`which leaves ${m.counts.used} fees`));
  assert.ok(panel.includes(`${m.counts.at_or_below} of the ${m.counts.used} are ${m.text} or less and ${m.counts.at_or_above} are ${m.text} or more`));
  assert.deepEqual([...m.middle], ['Kansas', 'South Carolina', 'South Dakota']);
  assert.ok(panel.includes(`because ${m.middle.slice(0, -1).join(', ')} and ${m.middle.at(-1)} each set exactly`));
  assert.equal(m.counts.tiered, 14);
  assert.ok(panel.includes('Fourteen entries set tiers'));
  assert.ok(panel.includes(`a median of ${m.other_tier.text}`));
  assert.ok(panel.includes(`from ${formatMoney(m.range.low.value)} (${m.range.low_jurisdiction},`));
  assert.ok(panel.includes(`to ${formatMoney(m.range.high.value)} (${m.range.high_jurisdiction})`));
  assert.ok(panel.includes(`reach ${formatMoney(m.top_tier.value)} (${m.top_tier.jurisdiction},`));
  assert.deepEqual(m.excluded.map((x) => x.jurisdiction).sort(), ['Guam', 'Puerto Rico', 'Texas']);
  const named = m.counts.nadac_named;
  assert.ok(panel.includes(`${named.yes + named.partial} of the table's ${m.counts.entries} entries name NADAC`));
  assert.ok(panel.includes(`and ${named.no} do not name NADAC at all`));
  for (const key of ['panel.f4.range', 'method.limit.f4']) has(key, `${formatMoney(m.range.low.value)} to ${formatMoney(key === 'panel.f4.range' ? m.range.high.value : m.top_tier.value)}`);
  has('method.rule.f4.summary', `${m.counts.used} state Medicaid fees (49 states and DC`);
});

// N8 (decision 87): "Use this number" in methodology.html, from the slots: its parts, every claim
// "You cannot say" with its reason (the drug pages list the claims and link here, decision 52), and
// what a dated link does.
test('methodology.html says how "Use this number" is written: its parts, every claim with its reason, the dated link', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = plain(bodyHtml);
  assert.match(bodyHtml, /<section id="use-this-number"/);
  assert.ok(bodyHtml.indexOf('id="what-to-ask"') < bodyHtml.indexOf('id="use-this-number"'), 'after what to ask');
  assert.ok(text.includes(plain(say('method.cite.intro'))));
  for (const [k, v] of tableRows('method.cite.parts')) assert.ok(text.includes(k + plain(v)), `part ${k}`);
  assert.ok(text.includes(plain(say('method.cite.cannot'))));
  for (const k of CANNOT_KEYS) assert.ok(text.includes(plain(say(k))), `the claim and reason ${k}`);
  assert.ok(text.includes(plain(say('method.cite.after'))));
  assert.ok(text.includes(say('cite.asof.unknown')), 'the dated link: what the page says of another file');
  assert.ok(text.includes(NOT_YOUR_PRICE));
  assert.deepEqual(bannedIn(text), []);
});

// N3 (decision 88): "My list" in methodology.html, from the slots: where the list lives, what a link
// may hold, a name no longer in the file, the one sum and its rule, the sheet, and the drug pages' link.
test('methodology.html says how "My list" works: the address, its bounds, the one sum and its rule, the sheet', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = plain(bodyHtml);
  assert.match(bodyHtml, /<section id="my-list"/);
  assert.ok(bodyHtml.indexOf('id="use-this-number"') < bodyHtml.indexOf('id="my-list"'), 'after "Use this number"');
  const section = plain(bodyHtml.slice(bodyHtml.indexOf('<section id="my-list"'), bodyHtml.indexOf('</section>', bodyHtml.indexOf('<section id="my-list"'))));
  assert.ok(section.includes(plain(say('method.list.intro'))));
  for (const [k, v] of tableRows('method.list.parts')) assert.ok(section.includes(k + plain(v)), `part ${k}`);
  assert.ok(section.includes(plain(say('method.list.static'))));
  assert.ok(bodyHtml.includes('<a href="#list-total">'), 'the rule of the sum');
  assert.match(bodyHtml, /id="list-total"/);
  assert.ok(text.includes(plain(say('method.rule.list'))), 'the rule, in "The rules"');
  for (const words of ['20 medicines', '6,000 characters', 'never asks for them', 'never added up']) assert.ok(section.includes(words), words);
  assert.deepEqual(bannedIn(text), []);
});

test('methodology.html says what happens to what you were charged, and gives the honesty lines verbatim', () => {
  const { bodyHtml } = renderMethodology({ doc: DOC });
  const text = plain(bodyHtml);
  assert.ok(text.includes(`at most ${formatMoney(PAID_MAX_USD)}`), 'the upper limit');
  assert.ok(text.includes(PAID_PRIVACY), 'the privacy sentence, as on the card');
  assert.match(text, /your browser’s history keeps it/);
  assert.doesNotMatch(text, /stored, logged or sent|stays only in/, 'no claim that the amount leaves no trace');
  assert.match(text, /A link you share carries your amount/);
  // The worked example: a difference in dollars, never a multiple, and the check on the starting
  // number of 30 (FX-01). The quote is the card's own sentence: paidLadder() with the card's
  // generic row (decision 85, F1), not the older paidComparison() wording the card no longer shows.
  const ex = showcaseExample(DOC);
  const a = analyzeDoc(DOC);
  const p = a.productList.find((x) => x.name === 'ARIPIPRAZOLE 10 MG TABLET');
  const L = paidLadder(12, ex.s, exampleGeneric(a, { p, dq: ex.dq, s: ex.s }));
  assert.equal(L.valid, true);
  assert.equal(L.held, false);
  assert.match(L.sentence.text, /^For 30 tablets, \$12\.00 is (\$\d+\.\d\d (more|less) than|the same, to the cent, as) this product['’]s average invoice price\.$/);
  assert.doesNotMatch(L.sentence.text, /×|times/);
  assert.ok(text.includes(`“${L.sentence.text}”`), 'the worked example sentence, as the card says it');
  assert.ok(text.includes(`“${L.check_rule.text}”`), 'the check on the starting number');
  const old = paidComparison(12, ex.s);
  assert.ok(!text.includes(`“${old.sentence}”`), 'not the sentence the card no longer shows');
  for (const h of HONESTY) assert.ok(text.includes(h.text), `honesty line: ${h.text}`);
});

test('pharmacologic class coverage is recomputed from the rows and checked against counts', () => {
  const a = analyzeDoc(DOC);
  assert.equal(a.pharmClasses.rows, DOC.counts.identity_with_pharm_classes);
  assert.equal(a.pharmClasses.epcClasses, DOC.counts.epc_classes);
  assert.ok(a.pharmClasses.epcRows <= a.pharmClasses.rows && a.pharmClasses.rows <= a.identity);
  assert.ok(a.pharmClasses.productsWithEpc > 0 && a.pharmClasses.productsWithEpc <= a.products);
  // The F4 line replaced the cost-plus line (decision 61).
  assert.ok(a.f4.products > 0 && a.f4.products <= a.products);
  const md = renderDataQuality(DOC);
  assert.ok(md.includes('| FDA pharmacologic classes (`identity.pharm_classes`) |'), 'coverage row in DATA-QUALITY.md');
  assert.match(md, /^NADAC \+ median Medicaid fee estimates \(\[the rule\]\(\.\.\/methodology\.html#medicaid-fee-estimate\)\)/m);
  assert.deepEqual(bannedIn(md), [], 'phrases stage 2 retired');
  const bad = structuredClone(FIXTURE);
  bad.counts.epc_classes = analyzeDoc(FIXTURE).pharmClasses.epcClasses + 1;
  assert.ok(analyzeDoc(bad).mismatches.some((m) => m.key === 'epc_classes'), 'a wrong epc_classes count is reported');
  const none = structuredClone(FIXTURE);
  delete none.counts.epc_classes;
  delete none.counts.identity_with_pharm_classes;
  assert.ok(!analyzeDoc(none).mismatches.some((m) => m.key === 'epc_classes' || m.key === 'identity_with_pharm_classes'), 'a doc without the counts is not a mismatch');
});

// The page takes today from isoDate(new Date()): the UTC calendar date whatever the time zone
// (decision 29), which is what ARCHITECTURE.md and methodology.html say.
test('isoDate gives the UTC calendar date, so the time zone never changes an age', () => {
  assert.equal(isoDate(new Date('2026-10-18T02:00:00Z')), '2026-10-18'); // 19:00 on the 17th in Los Angeles
  assert.equal(isoDate(new Date('2026-10-17T23:30:00-10:00')), '2026-10-18');
  assert.equal(isoDate(new Date('2026-10-18T09:00:00+14:00')), '2026-10-17'); // Kiritimati
});

test('pct and plural never show a real count as nothing', () => {
  assert.equal(pct(27083, 30031), '90.2%');
  assert.equal(pct(30031, 30031), '100.0%');
  assert.equal(pct(0, 30031), '0.0%');
  assert.equal(pct(3, 30031), '<0.1%');
  assert.equal(pct(1, 0), 'n/a');
  assert.equal(pct(1, 8), '12.5%');
  assert.equal(plural(1, 'day'), '1 day');
  assert.equal(plural(14, 'day'), '14 days');
  assert.equal(plural(undefined, 'row'), 'an unrecorded number of rows');
});

// Review NUM-02: methodology.html said the joined NDCs without a price in force "start later, have
// ended, or are not published yet" whatever the data held. It now names only the reasons that
// occur, from mfpStatus() on the NADAC file's date, and the counts add up.
test('negotiated prices not in force: methodology names only the reasons this build has', () => {
  const m = analyzeDoc(DOC).mfp;
  const n = m.notLive;
  assert.equal(n.upcoming + n.left + n.ended + n.unpriced + n.none, m.rows - m.live, 'every joined row that is not live has one reason');
  const { bodyHtml: html } = renderMethodology({ doc: DOC });
  const text = html.replace(/<[^>]+>/g, '');
  const sentence = text.match(/more NDCs join CMS’s file by NDC-9 with a price that is not in force on that date[^.]*\./);
  assert.ok(sentence, 'the sentence is on the page');
  assert.equal(sentence[0].includes('not published'), n.unpriced > 0, sentence[0]);
  assert.equal(sentence[0].includes('ended'), n.ended > 0, sentence[0]);
  assert.equal(sentence[0].includes('left the negotiation program'), n.left > 0, sentence[0]);
  assert.equal(sentence[0].includes('start'), n.upcoming > 0 || n.unpriced > 0, sentence[0]);
  // The sentence for each mix of reasons.
  assert.equal(notLiveWhy({ rows: 186, live: 76, notLive: { upcoming: 110, ended: 0, unpriced: 0, none: 0 } }), ': it starts later');
  assert.equal(notLiveWhy({ rows: 20, live: 5, notLive: { upcoming: 10, ended: 5, unpriced: 0, none: 0 } }), ': 10 start later and 5 have ended');
  assert.equal(
    notLiveWhy({ rows: 20, live: 2, notLive: { upcoming: 10, ended: 5, unpriced: 3, none: 0 } }),
    ': 10 start later, 5 have ended and 3 have a start date in CMS’s file but no price',
  );
  assert.equal(notLiveWhy({ rows: 5, live: 5, notLive: { upcoming: 0, ended: 0, unpriced: 0, none: 0 } }), '');
  // Decision 82: a drug whose last price ended on a 31 December left the program; it is not "ended".
  assert.equal(notLiveWhy({ rows: 9, live: 4, notLive: { upcoming: 0, left: 5, ended: 0, unpriced: 0, none: 0 } }), ': the drug has left the negotiation program');
  assert.equal(
    notLiveWhy({ rows: 20, live: 5, notLive: { upcoming: 10, left: 5, ended: 0, unpriced: 0, none: 0 } }),
    ': 10 start later and 5 are for drugs that have left the negotiation program',
  );
});

// Decision 76 left code 4 the only carried-forward code, and methodology.html then read "Codes 4
// mean the price was carried forward" (FX-12, W15). One code is said in the singular.
test('methodology: the carried-forward explanation code is named in the right number', () => {
  const text = renderMethodology({ doc: DOC }).bodyHtml.replace(/<[^>]+>/g, '');
  assert.ok(text.includes('Code 4 means the price was carried forward from an earlier file rather than set by the latest survey'), 'the singular');
  assert.ok(!/Codes \d+ mean/.test(text), 'no "Codes 4 mean"');
});
