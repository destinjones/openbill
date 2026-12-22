import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ALIAS_SOURCES, SEARCH_TEXT, SEARCH_TEXT_MAX, SUGGEST_MIN_LENGTH, SUGGEST_TWO_EDITS, SYNONYMS, buildIndex, editDistance, enterChoice, groupProducts, normalizeQuery, search, searchScreen, searchTables, searchText, suggest } from '../src/core/search.js';
import { DRUGS_SCHEMA, linkRows } from '../src/core/pack.js';
import { clipText } from '../src/core/hash.js';
import { issueUrl } from '../src/core/report.js';

// The search tests read the sample's rows; which schema labels them is tests/pack.test.js's
// concern. So the sample is linked as the schema pack.js reads, whichever file holds it now.
const FIXTURE_FILE = ['drugs.v3.sample.json', 'drugs.v4.sample.json'].map((f) => new URL(`./fixtures/${f}`, import.meta.url)).find((u) => existsSync(u));
const FIXTURE = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
const LINKED = linkRows({ ...FIXTURE, schema: DRUGS_SCHEMA });
const products = groupProducts(LINKED);
const index = buildIndex(products);
const names = (results) => results.map((r) => r.product.name);

test('normalizeQuery', () => {
  assert.equal(normalizeQuery(' Metformin  hydrochloride, 500mg '), 'METFORMIN HCL 500 MG');
  assert.equal(normalizeQuery('metformin hcl'), 'METFORMIN HCL');
  assert.equal(normalizeQuery('Amoxicillin 400 mg/5 mL susp.'), 'AMOXICILLIN 400 MG 5 ML SUSP');
  assert.equal(normalizeQuery('amoxicillin suspension'), 'AMOXICILLIN SUSP');
  assert.equal(normalizeQuery('0.5 MG'), '0.5 MG');
  assert.equal(normalizeQuery('12HR nasal'), '12 HR NASAL');
  assert.equal(normalizeQuery('tabs'), 'TABLET');
  assert.equal(normalizeQuery('HYDROCHLORIDE', { synonyms: false }), 'HYDROCHLORIDE');
  assert.equal(normalizeQuery('  '), '');
  assert.equal(normalizeQuery('!!!'), '');
  assert.equal(normalizeQuery(null), '');
  assert.equal(normalizeQuery(42), '');
  assert.equal(SYNONYMS.HYDROCHLORIDE, 'HCL');
});

test('groupProducts groups by name, sorted, with searchable names', () => {
  assert.equal(products.length, 11);
  assert.deepEqual(names(products.map((p) => ({ product: p }))), [...names(products.map((p) => ({ product: p })))].sort());
  const m = products.find((p) => p.name === 'METFORMIN HCL 500 MG TABLET');
  assert.deepEqual(m.ndcs, ['90001000101', '90002000201']);
  assert.equal(m.rows.length, 2);
  assert.equal(m.unit, 'EA');
  // FDA's nonproprietary name repeats the proprietary one; then the linked Part D name.
  assert.deepEqual(m.names, ['METFORMIN HCL 500 MG TABLET', 'Metformin Hydrochloride', 'Metformin Hcl']);
  const e = products.find((p) => p.name === 'ELIQUIS 5 MG TABLET');
  assert.deepEqual(e.names, ['ELIQUIS 5 MG TABLET', 'Eliquis', 'apixaban']); // Part D "Eliquis" / "Apixaban" repeat them
  const f = products.find((p) => p.name.startsWith('FIXTULIN'));
  assert.deepEqual(f.names, ['FIXTULIN 100 UNIT/ML VIAL', 'Fixtulin', 'insulin fixtulin']);
  // Unlinked rows (part_d = { key, basis }) contribute no Part D names.
  assert.deepEqual(groupProducts(FIXTURE.rows).find((p) => p.name === m.name).names, ['METFORMIN HCL 500 MG TABLET', 'Metformin Hydrochloride']);
  const a = products.find((p) => p.name.startsWith('ACETAMINOPHEN'));
  assert.deepEqual(a.names, ['ACETAMINOPHEN 500 MG TABLET']); // identity null
  const mixed = groupProducts([
    { name: 'X', ndc: '2', unit: 'EA' },
    { name: 'X', ndc: '1', unit: 'ML' },
  ]);
  assert.equal(mixed[0].unit, null);
  assert.deepEqual(mixed[0].ndcs, ['1', '2']);
});

test('search by name: exact, prefix, synonyms, FDA names', () => {
  assert.deepEqual(names(search(index, 'metformin')), ['METFORMIN HCL 500 MG TABLET']);
  const exact = search(index, 'Metformin HCl 500 mg tablet');
  assert.equal(exact[0].match, 'exact');
  assert.equal(search(index, 'metformin hydrochloride')[0].product.name, 'METFORMIN HCL 500 MG TABLET');
  assert.equal(search(index, 'metformin hydrochloride 500 mg tab')[0].match, 'exact'); // TAB → TABLET, HYDROCHLORIDE → HCL
  assert.equal(search(index, 'metformin hydrochloride 500')[0].match, 'prefix');
  const apix = search(index, 'apixaban');
  assert.equal(apix[0].product.name, 'ELIQUIS 5 MG TABLET');
  assert.equal(apix[0].match, 'exact');
  assert.equal(apix[0].matched, 'apixaban');
  assert.equal(search(index, 'eliq')[0].product.name, 'ELIQUIS 5 MG TABLET');
  assert.equal(search(index, 'sertraline hydro')[0].product.name, 'SERTRALINE HCL 50 MG TABLET'); // raw prefix of "Sertraline Hydrochloride"
  assert.equal(search(index, 'amoxicillin suspension')[0].product.name, 'AMOXICILLIN 400 MG/5 ML SUSP');
  assert.deepEqual(search(index, 'zzz'), []);
  assert.deepEqual(search(index, ''), []);
  assert.deepEqual(search(index, '   '), []);
  assert.deepEqual(search(index, '!!'), []);
  assert.deepEqual(search(index, null), []);
});

// This test used to pin ZABC and XABCX as 'substring' matches of "abc". That is how "statin" found
// NYSTATIN and "lopid" found CLOPIDOGREL (OB-06), so nothing matches inside a word any more.
test('search ranks exact > prefix > all-tokens-prefix, never inside a word; ties alphabetical', () => {
  const rows = ['XABCX', 'XYZ ABC', 'ABC DEF', 'ABC', 'ABD ABC', 'ABC DE', 'ZABC'].map((name, i) => ({ name, ndc: String(i).padStart(11, '0'), unit: 'EA' }));
  const idx = buildIndex(groupProducts(rows));
  const r = search(idx, 'abc');
  assert.deepEqual(
    r.map((x) => [x.product.name, x.match]),
    [
      ['ABC', 'exact'],
      ['ABC DE', 'prefix'],
      ['ABC DEF', 'prefix'],
      ['ABD ABC', 'tokens'],
      ['XYZ ABC', 'tokens'],
    ],
  );
  assert.equal(search(idx, 'abc', { limit: 2 }).length, 2);
  // Every word must start a word of the name, in any order.
  assert.deepEqual(names(search(idx, 'def abc')), ['ABC DEF']);
});

test('search: tokens rank across products; each product appears once', () => {
  const r = search(index, '500 mg');
  // This test used to pin the alphabetical order. The product with more NDCs comes first now (OB-13).
  assert.deepEqual(names(r), ['METFORMIN HCL 500 MG TABLET', 'ACETAMINOPHEN 500 MG TABLET']);
  assert.ok(r.every((x) => x.match === 'tokens'));
  const all = search(index, 'tablet', { limit: 100 });
  assert.equal(new Set(names(all)).size, all.length);
});

test('search by NDC resolves to the exact product', () => {
  for (const q of ['90001000101', '90001-0001-01', ' 90001-0001-01 ', 'NDC 90001-0001-01']) {
    const r = search(index, q);
    assert.deepEqual(names(r), ['METFORMIN HCL 500 MG TABLET'], q);
    assert.equal(r[0].match, 'ndc');
    assert.equal(r[0].matched, '90001000101');
  }
  // FDA 10-digit forms.
  assert.deepEqual(names(search(index, '90006-004-10')), ['ONDANSETRON 4 MG/2 ML VIAL']); // 5-3-2
  assert.deepEqual(names(search(index, '90007-0005-1')), ['SERTRALINE HCL 50 MG TABLET']); // 5-4-1
  // Unhyphenated 10 digits: every padding is tried.
  assert.deepEqual(names(search(index, '9000600410')), ['ONDANSETRON 4 MG/2 ML VIAL']);
  assert.deepEqual(search(index, '12345678901'), []);
});

function synthetic(nProducts, perProduct) {
  const words = ['ALPHA', 'BETA', 'GAMMA', 'DELTA', 'OMEGA', 'SIGMA', 'KAPPA', 'THETA', 'ZETA', 'IOTA', 'LAMBDA', 'RHO', 'TAU', 'PHI', 'CHI', 'PSI'];
  const forms = ['TABLET', 'CAPSULE', 'ER TABLET', 'VIAL', 'SOLN', 'CREAM', 'SUSP', 'DR CAPSULE'];
  const rows = [];
  for (let p = 0; p < nProducts; p++) {
    const name = `${words[p % 16]}${words[(p >> 4) % 16]}${p % 7 ? 'INE' : 'OL'} HCL ${(p % 50) * 5 + 5} MG ${forms[p % 8]}`;
    for (let k = 0; k < perProduct; k++) rows.push({ name: `${name} ${p}`, ndc: String(p * perProduct + k).padStart(11, '0'), unit: 'EA', identity: k === 0 ? { proprietary_name: `Brand${p}`, nonproprietary_name: `generic${p % 900}` } : null });
  }
  return rows;
}

function timeSearches(idx, queries) {
  // Run every query once untimed first. Otherwise the timings measure V8 compiling search() on
  // its first calls, slowed further by the other test files node --test runs in parallel (a
  // cold median of 13 ms under load, about 2.5 ms warm), rather than how fast search is.
  for (const q of queries) search(idx, q);
  // Three rounds. The median is of the first; the slowest is each query's best of three, so one
  // pause on a shared machine is not counted, and a query that is slow every time is (decision 55).
  const rounds = [0, 1, 2].map(() =>
    queries.map((q) => {
      const t0 = performance.now();
      search(idx, q);
      return performance.now() - t0;
    }),
  );
  const first = [...rounds[0]].sort((a, b) => a - b);
  const best = queries.map((_, i) => Math.min(...rounds.map((r) => r[i])));
  const slowest = Math.max(...best);
  return { median: first[Math.floor(first.length / 2)], max: slowest, slowestQuery: queries[best.indexOf(slowest)] };
}

const QUERIES = ['a', 'al', 'alpha', 'alphabeta', 'betagamma hcl', 'hydrochloride 50', '25 mg tab', 'xyz', 'brand12', 'generic', 'omega 100 mg er', 'lambda', 'cream', 'zzzzzz', '00000012345', 'ine hcl', 'mg', 'tablet'];

test('search is fast on ~6,000 products / 30,000 rows', (t) => {
  const rows = synthetic(6000, 5);
  const t0 = performance.now();
  const idx = buildIndex(groupProducts(rows));
  const build = performance.now() - t0;
  assert.equal(idx.products.length, 6000);
  search(idx, 'warm up');
  const { median, max, slowestQuery } = timeSearches(idx, QUERIES);
  assert.ok(median < 10, `median search ${median.toFixed(2)} ms`);
  assert.ok(max < 50, `slowest query "${slowestQuery}", best of three: ${max.toFixed(2)} ms`);
  t.diagnostic(`slowest query's best of three ${max.toFixed(2)} ms, median ${median.toFixed(2)} ms`);
  assert.ok(build < 2000, `index build ${build.toFixed(0)} ms`);
  assert.equal(search(idx, '00000012345')[0].product.ndcs.includes('00000012345'), true);
});

test('search on data/drugs.json when present', (t) => {
  const path = new URL('../data/drugs.json', import.meta.url);
  if (!existsSync(path)) {
    t.skip('data/drugs.json not built yet');
    return;
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    t.skip(`data/drugs.json is not readable JSON right now (${e.message}); another step may be writing it`);
    return;
  }
  if (doc.schema !== DRUGS_SCHEMA) {
    t.skip(`data/drugs.json is schema ${JSON.stringify(doc.schema)}, not ${DRUGS_SCHEMA}`);
    return;
  }
  // As the page builds it: with FDA's names and the negotiated-price table (FX-09).
  const idx = buildIndex(groupProducts(linkRows(doc)), searchTables(doc));
  search(idx, 'warm up');
  const { median } = timeSearches(idx, [...QUERIES, 'metformin', 'atorvastatin 20', 'insulin', 'eliquis']);
  assert.ok(median < 10, `median search ${median.toFixed(2)} ms over ${idx.products.length} products`);
  const any = doc.rows[0];
  const hit = search(idx, any.ndc);
  assert.equal(hit[0].product.name, any.name);
  assert.equal(search(idx, any.name)[0].product.name, any.name);
  // Misspellings people type, against the real vocabulary.
  suggest(idx, 'warm upp');
  const cases = [
    ['metfromin', 'METFORMIN'],
    ['atorvastatn', 'ATORVASTATIN'],
    ['lisinoprl', 'LISINOPRIL'],
    ['insullin glargine', 'INSULIN GLARGINE'],
  ];
  for (const [q, want] of cases) {
    // The fastest of three, so a pause on a loaded machine does not count as the code being slow.
    const times = [];
    let s;
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now();
      s = suggest(idx, q);
      times.push(performance.now() - t0);
    }
    const ms = Math.min(...times);
    assert.equal(s[0] && s[0].query, want, `${q} → ${JSON.stringify(s)}`);
    assert.ok(search(idx, s[0].query).length > 0);
    assert.ok(ms < 150, `suggest(${q}) took ${ms.toFixed(1)} ms at best of 3`);
  }
  assert.deepEqual(suggest(idx, 'qqqqzzzz'), []);
  assert.deepEqual(suggest(idx, 'metformin'), [], 'a query with results gets no suggestion');
});

test('editDistance counts insertions, deletions, substitutions and adjacent swaps', () => {
  assert.equal(editDistance('METFROMIN', 'METFORMIN'), 1); // swap
  assert.equal(editDistance('METFORMIN', 'METFORMIN'), 0);
  assert.equal(editDistance('METFORMN', 'METFORMIN'), 1); // insertion
  assert.equal(editDistance('METTFORMIN', 'METFORMIN'), 1); // deletion
  assert.equal(editDistance('MXTFORMIN', 'METFORMIN'), 1); // substitution
  assert.equal(editDistance('MXTFORMIX', 'METFORMIN'), 2);
  assert.equal(editDistance('', 'ABC'), 3);
  assert.equal(editDistance('ABCDEFG', 'A', 2), 3, 'stops early past max');
  assert.equal(editDistance('XXXXXXXX', 'METFORMI', 2), 3);
});

test('suggest: "metfromin" → METFORMIN, only for queries that find nothing', () => {
  assert.deepEqual(search(index, 'metfromin'), []);
  const s = suggest(index, 'metfromin');
  // These pins used to be { query, distance }. A suggestion now says which line labels it (FX-09):
  // 'close' for a misspelling, 'different' for a name NADAC lacks that is spelled like another.
  assert.deepEqual(s, [{ query: 'METFORMIN', distance: 1, kind: 'close' }]);
  assert.deepEqual(names(search(index, s[0].query)), ['METFORMIN HCL 500 MG TABLET']);
  // Two edits are allowed for words of SUGGEST_TWO_EDITS letters or more (it was 5; ADVIL is two
  // edits from ADVAIR); the other words are kept.
  assert.deepEqual(suggest(index, 'metfrmn 500 mg')[0], { query: 'METFORMIN 500 MG', distance: 2, kind: 'close' });
  assert.deepEqual(suggest(index, 'eliqus'), [{ query: 'ELIQUIS', distance: 1, kind: 'close' }]);
  assert.deepEqual(suggest(index, 'apixibin')[0], { query: 'APIXABAN', distance: 2, kind: 'close' });
  // A Part D name of a linked row is in the vocabulary too.
  assert.ok(index.vocab.has('FIXTULIN'));
  assert.equal(suggest(index, 'fixtullin')[0].query, 'FIXTULIN');
  // Nothing to suggest: more than 2 edits, short words, numbers, NDCs, blank, or results already.
  assert.deepEqual(suggest(index, 'mtfrmnx'), []);
  assert.deepEqual(suggest(index, 'zzz'), []);
  assert.deepEqual(suggest(index, 'metformin'), []);
  assert.deepEqual(suggest(index, '12345678901'), []);
  assert.deepEqual(suggest(index, '   '), []);
  assert.deepEqual(suggest(index, null), []);
  assert.equal(SUGGEST_MIN_LENGTH, 3);
  assert.ok([...index.vocab.keys()].every((w) => /^\p{L}+$/u.test(w) && w.length >= SUGGEST_MIN_LENGTH));
  assert.ok(suggest(index, 'metfromin', { limit: 1 }).length <= 1);
});

// Review regression: NADAC writes strengths with thousands separators ("5,000 UNIT/ML",
// "1,000 MG"; 136 real product names), and people type "5000". "heparin 5000" and
// "metformin 1000" found nothing.
test('search folds thousands separators in names and queries', () => {
  assert.equal(normalizeQuery('Heparin 5,000 unit/mL'), 'HEPARIN 5000 UNIT ML');
  assert.equal(normalizeQuery('1,000,000 units'), '1000000 UNITS');
  assert.equal(normalizeQuery('10-12.5 mg'), '10 12.5 MG'); // not a separator: unchanged
  assert.equal(normalizeQuery('5,10 mg'), '5 10 MG'); // not three digits: still split
  assert.deepEqual(names(search(index, 'heparin 5000')), ['HEPARIN 5,000 UNIT/ML VIAL']);
  assert.deepEqual(names(search(index, 'heparin 5,000')), ['HEPARIN 5,000 UNIT/ML VIAL']);
  assert.equal(search(index, 'heparin 5,000 unit/ml vial')[0].match, 'exact');
});

// Review regression (core-check, real data): "rosuvastatin", "citalopram" and "tacrolimus" listed
// CRESTOR, CELEXA and ASTAGRAF XL first, because those brands match through FDA's generic name
// and the tie went to the shorter matched name. A product whose own NADAC name matches now
// comes first within the same rank.
test('search: within a rank, products whose own name matches come before alias-only matches', () => {
  const rows = [
    { name: 'CRESTOR 10 MG TABLET', ndc: '00000000001', unit: 'EA', identity: { proprietary_name: 'Crestor', nonproprietary_name: 'rosuvastatin calcium' } },
    { name: 'ROSUVASTATIN CALCIUM 10 MG TAB', ndc: '00000000002', unit: 'EA', identity: { proprietary_name: 'Rosuvastatin Calcium', nonproprietary_name: 'rosuvastatin calcium' } },
  ];
  const idx = buildIndex(groupProducts(rows));
  const r = search(idx, 'rosuvastatin');
  assert.deepEqual(names(r), ['ROSUVASTATIN CALCIUM 10 MG TAB', 'CRESTOR 10 MG TABLET']);
  assert.deepEqual(r.map((x) => x.match), ['prefix', 'prefix']);
  // The brand name still finds the brand first.
  assert.deepEqual(names(search(idx, 'crestor')), ['CRESTOR 10 MG TABLET']);
  // The product's own name wins, even over an exact alias. This test used to pin the reverse, which
  // is what put KATERZIA above amlodipine and VIVITROL above naltrexone tablets (OB-04).
  const idx2 = buildIndex(groupProducts([
    { name: 'APIXABAN 5 MG TABLET', ndc: '00000000003', unit: 'EA' },
    { name: 'ELIQUIS 5 MG TABLET', ndc: '00000000004', unit: 'EA', identity: { proprietary_name: 'Eliquis', nonproprietary_name: 'apixaban' } },
  ]));
  assert.deepEqual(names(search(idx2, 'apixaban')), ['APIXABAN 5 MG TABLET', 'ELIQUIS 5 MG TABLET']);
});

const row = (name, ndc, extra = {}) => ({ name, ndc: String(ndc).padStart(11, '0'), unit: 'EA', ...extra });
/** One NADAC name listed under `n` NDCs, each with its own number. */
const listed = (name, n, from) => Array.from({ length: n }, (_, i) => row(name, from + i));
const named = (rows, q, opts) => names(search(buildIndex(groupProducts(rows)), q, opts));

test('ranking: NDC count, then Part D claims, then numeric strength', () => {
  const rows = [...listed('ZED 5 MG TABLET', 9, 100), ...listed('ABC DRUG 5 MG TABLET', 3, 200), ...listed('ABC OTHER 5 MG TABLET', 3, 300)];
  rows[9].part_d = { claims: { value: 50 } };
  rows[12].part_d = { claims: { value: 900 } };
  assert.deepEqual(named(rows, '5 mg'), ['ZED 5 MG TABLET', 'ABC OTHER 5 MG TABLET', 'ABC DRUG 5 MG TABLET']);
});

test('strengths read as numbers, common ones first; a rare strength waits', () => {
  const rows = [...listed('SERT 100 MG TABLET', 40, 100), ...listed('SERT 25 MG TABLET', 30, 200), ...listed('SERT 50 MG TABLET', 40, 300), ...listed('SERT 1,000 MG TABLET', 20, 400), ...listed('SERT 12.5 MG TABLET', 2, 500)];
  assert.deepEqual(named(rows, 'sert'), ['SERT 25 MG TABLET', 'SERT 50 MG TABLET', 'SERT 100 MG TABLET', 'SERT 1,000 MG TABLET', 'SERT 12.5 MG TABLET']);
});

test('a name’s own start beats an FDA name; no release word prefers no release word; oral solid over vial', () => {
  const alias = { identity: { proprietary_name: 'Katerzia', nonproprietary_name: 'amlodipine' } };
  assert.deepEqual(named([...listed('KATERZIA 1 MG/ML SUSP', 30, 100).map((r) => ({ ...r, ...alias })), row('AMLODIPINE 5 MG TABLET', 200)], 'amlodipine'), ['AMLODIPINE 5 MG TABLET', 'KATERZIA 1 MG/ML SUSP']);

  const forms = [...listed('DRUG ER 500 MG TABLET', 20, 100), ...listed('DRUG 500 MG TABLET', 10, 200), ...listed('DRUG 500 MG VIAL', 40, 300), ...listed('DRUG 5% CREAM', 15, 400)];
  assert.deepEqual(named(forms, 'drug'), ['DRUG 500 MG TABLET', 'DRUG 5% CREAM', 'DRUG ER 500 MG TABLET', 'DRUG 500 MG VIAL']);
  assert.equal(named(forms, 'drug er')[0], 'DRUG ER 500 MG TABLET', 'a release word in the query finds that form');
  // Held back, not hidden; and with nothing plain to prefer, or only something rare, it stays.
  assert.deepEqual(named([...listed('OME DR 20 MG CAPSULE', 30, 100), row('OME 2 MG/ML SUSP', 200)], 'ome')[0], 'OME DR 20 MG CAPSULE');
  // A liquid does not outrank a release-form tablet by being the only immediate-release form.
  assert.deepEqual(named([...listed('POT ER 8 MEQ TABLET', 10, 100), ...listed('POT 10% LIQUID', 10, 200)], 'pot'), ['POT ER 8 MEQ TABLET', 'POT 10% LIQUID']);
});

test('a combination waits for the ingredient alone, unless there is none', () => {
  const single = [...listed('OXYC HCL 5 MG TABLET', 10, 100), ...listed('OXYC-ACETAMINOPHEN 5-325 MG TAB', 30, 200)];
  assert.deepEqual(named(single, 'oxyc'), ['OXYC HCL 5 MG TABLET', 'OXYC-ACETAMINOPHEN 5-325 MG TAB']);
  const none = [...listed('HYDRO BIT ER 10 MG CAPSULE', 10, 100), ...listed('HYDRO-ACETAMINOPHEN 5-325 MG TAB', 30, 200)];
  assert.equal(named(none, 'hydro')[0], 'HYDRO-ACETAMINOPHEN 5-325 MG TAB');
});

test('synonyms match whole words only, and nothing matches inside a word', () => {
  const rows = [row('SENNA 8.8 MG/5 ML SYRUP', 1), row('ENOX 40 MG/0.4 ML SYR', 2), row('NYSTATIN 100,000 UNIT/ML SUSP', 3), row('CLOPIDOGREL 75 MG TABLET', 4), row('BIKTARVY 50-200-25 MG TAB', 5, { identity: { nonproprietary_name: 'bictegravir sodium, emtricitabine, and tenofovir alafenamide' } })];
  assert.deepEqual(named(rows, 'syringe'), ['ENOX 40 MG/0.4 ML SYR']);
  assert.deepEqual(named(rows, 'syr'), ['SENNA 8.8 MG/5 ML SYRUP', 'ENOX 40 MG/0.4 ML SYR'].sort());
  assert.deepEqual(named(rows, 'suspension'), ['NYSTATIN 100,000 UNIT/ML SUSP']);
  assert.deepEqual(named(rows, 'statin'), []);
  assert.deepEqual(named(rows, 'lopid'), []);
  assert.deepEqual(named(rows, 'b12'), [], 'a B-word and a strength starting 12 are not "b12"');
});

test('a word started somewhere other than the name’s start is labelled partial; typing a strength is not', () => {
  const rows = [row('GRISEO ULTRA 125 MG TAB', 1, { identity: { nonproprietary_name: 'Ultramicrosize griseo' } }), row('AMLO BESYLATE 5 MG TAB', 2), row('SERT 50 MG TABLET', 3), row('ELIQ 5 MG TABLET', 4, { identity: { nonproprietary_name: 'apixaban' } })];
  const idx = buildIndex(groupProducts(rows));
  const match = (q) => search(idx, q)[0].match;
  assert.equal(match('besyl'), 'partial');
  assert.equal(match('ultram'), 'partial');
  assert.equal(match('apix'), 'partial');
  assert.equal(match('apixaban'), 'exact');
  assert.equal(match('sert 5'), 'prefix');
  assert.equal(match('sert'), 'prefix');
  assert.equal(match('besylate'), 'tokens');
});

// R09: rules of search.js that no test reached. Each case is built so that the rule, and only it,
// decides the answer.
test('isPartial: a loose word before the last is partial; a strength still being typed is not', () => {
  const idx = buildIndex(groupProducts([row('AMLO BESYLATE 5 MG TAB', 1), row('SERTRALINE HCL 50 MG TABLET', 2)]));
  // "besyl" only starts a word other than the name's first, and is not the word being typed.
  assert.equal(search(idx, 'besyl 5')[0].match, 'partial');
  // The doc comment's own example: someone still typing "sertraline 5", which Enter opens.
  const typing = search(idx, 'sertraline 5');
  assert.equal(typing[0].match, 'tokens');
  assert.equal(enterChoice(typing).product.name, 'SERTRALINE HCL 50 MG TABLET');
});

test('within a tier a whole-word match comes first, and among other names the closer match', () => {
  // SERT 5 is listed by fewer NDCs, so only "every word whole" puts it before SERT 50 for "sert 5".
  assert.deepEqual(named([...listed('SERT 50 MG TABLET', 40, 100), ...listed('SERT 5 MG TABLET', 2, 200)], 'sert 5'), ['SERT 5 MG TABLET', 'SERT 50 MG TABLET']);
  // Found only through FDA's names: "zeta" exactly beats a name that starts with it, whatever the rank.
  const rows = [...listed('AAA 5 MG TABLET', 10, 100).map((r) => ({ ...r, identity: { nonproprietary_name: 'zeta drug' } })), row('BBB 5 MG TABLET', 200, { identity: { nonproprietary_name: 'zeta' } })];
  assert.deepEqual(named(rows, 'zeta'), ['BBB 5 MG TABLET', 'AAA 5 MG TABLET']);
});

test('a family is one family however NADAC shortens its form, and fewer strength numbers come first', () => {
  // TB is TABLET in a family's key: ABC 25 MG TB is a rare strength of the ABC tablets, after them.
  const rows = [...listed('ABC 25 MG TB', 2, 100), ...listed('ABC 50 MG TABLET', 40, 200), ...listed('ABD 10 MG TABLET', 20, 300)];
  assert.deepEqual(named(rows, 'mg'), ['ABC 50 MG TABLET', 'ABC 25 MG TB', 'ABD 10 MG TABLET']);
  // [10] before [10, 5], although "X 10 5" sorts before "X 10 M" by name.
  assert.deepEqual(named([...listed('X 10 5 MG TABLET', 5, 100), ...listed('X 10 MG TABLET', 5, 200)], 'x'), ['X 10 MG TABLET', 'X 10 5 MG TABLET']);
});

test('a query that names a release form keeps release forms level; an injectable by FDA’s route alone is held back', () => {
  // Both found only through FDA's name "drug er"; ZZZ ER is listed more, so it leads when the
  // query's own ER is honoured. Were it ignored, the plain YYY would be preferred.
  const fda = { identity: { nonproprietary_name: 'drug er' } };
  const rows = [...listed('ZZZ ER 5 MG TABLET', 10, 100).map((r) => ({ ...r, ...fda })), ...listed('YYY 5 MG TABLET', 5, 200).map((r) => ({ ...r, ...fda }))];
  assert.deepEqual(named(rows, 'drug er'), ['ZZZ ER 5 MG TABLET', 'YYY 5 MG TABLET']);
  // No vial or INJ in the name, only FDA's route: still behind the tablet and the release tablet.
  const im = { identity: { route: 'INTRAMUSCULAR', dosage_form: 'SOLUTION' } };
  const forms = [...listed('DRUGX 40 MG/ML', 10, 100).map((r) => ({ ...r, ...im })), ...listed('DRUGX 10 MG TABLET', 10, 200), ...listed('DRUGX ER 20 MG TABLET', 10, 300)];
  assert.deepEqual(named(forms, 'drugx'), ['DRUGX 10 MG TABLET', 'DRUGX ER 20 MG TABLET', 'DRUGX 40 MG/ML']);
});

test('a synonym starts a name only as a whole word, and the word being typed counts as typed', () => {
  // SYRINGE is SYR, which ENOX SYRUP starts with only as letters.
  assert.deepEqual(named([row('ENOX SYRUP 5 MG/5 ML', 1)], 'enox syringe'), []);
  // "cap" is still being typed: CAPLET starts with it, though its synonym CAPSULE does not.
  assert.equal(search(buildIndex(groupProducts([row('DRUG HYDROCHLORIDE 5 MG CAPLET', 1)])), 'drug hcl 5 mg cap')[0].match, 'prefix');
});

test('a package NDC that is not in the file is never read as a name, and suggest() leaves an NDC alone', () => {
  const idx = buildIndex(groupProducts([row('ZZ 12345 6789 01 TABLET', 1), row('ADC 12345 6789 01 TABLET', 2)]));
  assert.ok(search(idx, 'zz 12345 6789 01').length, 'the name itself is found');
  assert.deepEqual(search(idx, '12345-6789-01'), []);
  // NDC is one edit from ADC, and "ADC 12345 6789 01" finds something: an NDC is still not corrected.
  assert.deepEqual(suggest(idx, 'NDC 12345-6789-01'), []);
});

test('enterChoice opens only one result or an exact name', () => {
  const rows = [row('ABC 5 MG TABLET', 1), row('ABC 10 MG TABLET', 2), row('XYZ 1 MG TABLET', 3), row('MULTI 1 MG TABLET', 4, { identity: { nonproprietary_name: 'Vitamin A, Iron Sulfate, Zinc' } }), row('ULT 1 MG TABLET', 5, { identity: { nonproprietary_name: 'Ultramicrosize ult' } })];
  const idx = buildIndex(groupProducts(rows));
  const enter = (q) => {
    const c = enterChoice(search(idx, q, { limit: 1000 }));
    return c && c.product.name;
  };
  assert.equal(enter('abc'), null, 'several results');
  assert.equal(enter('abc 5'), 'ABC 5 MG TABLET', 'one result');
  assert.equal(enter('abc 5 mg tablet'), 'ABC 5 MG TABLET', 'an exact name');
  assert.equal(enter('iron sulfate'), null, 'only from another name’s list of ingredients');
  assert.equal(enter('ultram'), null, 'a partial match');
  assert.equal(enter('nothing here'), null);
  assert.equal(enterChoice([]), null);
  assert.equal(enterChoice(null), null);
  assert.equal(enter('00000000001'), 'ABC 5 MG TABLET', 'one exact NDC');
  // Two names that read the same without their punctuation: the name typed does not settle it.
  const twins = buildIndex(groupProducts([row('ABC-5 MG TABLET', 1), row('ABC 5 MG TABLET', 2)]));
  assert.equal(enterChoice(search(twins, 'abc 5 mg tablet')), null);
});

test('NDC results say what they are, and Enter opens only a sure one', () => {
  const rows = [
    row('ONE 5 MG TABLET', '00378718505', { identity: { package_ndc: '0378-7185-05' } }),
    row('TWO 5 MG TABLET', '03787018505'),
    row('THREE 5 MG TABLET', '16714061101', { identity: { package_ndc: '16714-611-01' } }),
    row('THREE 5 MG TABLET', '16714061103'),
    row('ONLY 5 MG TABLET', '55555666601'),
  ];
  const idx = buildIndex(groupProducts(rows));
  const bare = search(idx, '0378718505');
  assert.deepEqual(names(bare), ['ONE 5 MG TABLET', 'TWO 5 MG TABLET'], 'FDA’s own form of a reading comes first; every reading is listed');
  assert.ok(bare.every((r) => r.match === 'ndc' && r.ambiguous && r.entered === r.matched));
  assert.equal(bare[0].printed, '0378-7185-05');
  assert.equal(enterChoice(bare), null);
  // Not in the file, but the same labeler and product is.
  const other = search(idx, '16714-611-02');
  assert.equal(other.length, 1);
  assert.equal(other[0].match, 'ndc-package');
  assert.equal(other[0].entered, '16714061102');
  assert.equal(other[0].matched, '16714061101');
  assert.equal(enterChoice(other), null);
  // Labeler and product only.
  const code = search(idx, '16714-611');
  assert.equal(code[0].match, 'ndc-product');
  assert.equal(code[0].entered, null);
  assert.equal(enterChoice(code).product.name, 'THREE 5 MG TABLET');
  // A 12-digit number is a guess, whatever it finds.
  const long = search(idx, '300378718505');
  assert.equal(long[0].product.name, 'ONE 5 MG TABLET');
  assert.equal(long[0].guess, true);
  assert.equal(enterChoice(long), null);
  assert.deepEqual(search(idx, '99999-9999-99'), []);
  assert.deepEqual(search(idx, '399999999999'), []);
});

test('an alias table plugs in where nothing else fits, and marks what it returns', () => {
  const rows = [row('METFORMIN HCL 500 MG TABLET', 1), row('METFORMIN HCL 850 MG TABLET', 2), row('LOPINAVIR 100 MG TABLET', 3)];
  const entry = { name: 'Glucophage', generic: 'metformin', source: 'a test table' };
  const idx = buildIndex(groupProducts(rows), { aliases: [entry] });
  const r = search(idx, 'glucophage');
  assert.deepEqual(names(r), ['METFORMIN HCL 500 MG TABLET', 'METFORMIN HCL 850 MG TABLET']);
  assert.equal(r[0].alias, entry);
  assert.equal(enterChoice(r.slice(0, 1)), null, 'a generic’s price is not the brand’s; the reader chooses');
  // A name that finds something itself never reaches the table.
  assert.equal(search(buildIndex(groupProducts(rows), { aliases: [{ name: 'metformin', generic: 'lopinavir', source: 'x' }] }), 'metformin')[0].alias, undefined);
  assert.equal(search(buildIndex(groupProducts(rows)), 'glucophage').length, 0, 'no table, no answer');
});

test('suggest does not offer a longer word that merely holds the query, or two edits off the first letter', () => {
  const rows = [row('NYSTATIN 100,000 UNIT/ML SUSP', 1), row('RAPID 5 MG TABLET', 2), row('METFORMIN 500 MG TABLET', 3), row('LOPIDOX 5 MG TABLET', 4)];
  const idx = buildIndex(groupProducts(rows));
  assert.deepEqual(suggest(idx, 'statin'), []);
  assert.deepEqual(suggest(idx, 'lapid'), [{ query: 'RAPID', distance: 1, kind: 'close' }], 'one edit may change the first letter');
  assert.deepEqual(suggest(idx, 'tapis'), [], 'two edits may not (and a 5-letter word gets one)');
  // "tapis" no longer reaches the first-letter rule, so a 7-letter word checks it: two edits from
  // LOPIDOX keeping the L is offered, two edits that change it are not.
  assert.deepEqual(suggest(idx, 'lopidaz'), [{ query: 'LOPIDOX', distance: 2, kind: 'close' }]);
  assert.deepEqual(suggest(idx, 'topidoz'), [], 'two edits may not change the first letter');
  assert.deepEqual(suggest(idx, 'etformin'), [{ query: 'METFORMIN', distance: 1, kind: 'close' }]);
  assert.deepEqual(suggest(idx, 'metfromn'), [{ query: 'METFORMIN', distance: 2, kind: 'close' }]);
});

// ---------------------------------------------------------------------------------------------
// The real data: what the audit's table asked for (OB-04, OB-06, OB-13, OB-08, J15).

let real;
let realDoc = null;
/** The index the page builds from data/drugs.json, with its tables (searchTables), or a skip. */
function realIndex(t) {
  if (real !== undefined) {
    if (!real) t.skip('data/drugs.json is not here');
    return real;
  }
  real = null;
  const path = new URL('../data/drugs.json', import.meta.url);
  try {
    const doc = JSON.parse(readFileSync(path, 'utf8'));
    if (doc.schema === DRUGS_SCHEMA) {
      realDoc = doc;
      real = buildIndex(groupProducts(linkRows(doc)), searchTables(doc));
    }
  } catch {
    real = null;
  }
  if (!real) t.skip('data/drugs.json is not here');
  return real;
}

// A product or a package can leave NADAC in any week, and a refresh must not need a test edit
// (decision 55). A check about one named thing says so and steps aside; the others still run.
const hasName = (idx, name) => idx.products.some((p) => p.name === name);
const hasNdc = (idx, ndc) => idx.products.some((p) => p.rows.some((r) => r.ndc === ndc));

test('real data: the first result of a plain name is the plain tablet', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  const first = (q) => search(idx, q)[0].product.name;
  for (const [q, want] of [
    ['amlodipine', /^AMLODIPINE BESYLATE [\d.]+ MG TAB$/],
    ['metformin', /^METFORMIN HCL [\d,]+ MG TABLET$/],
    ['meloxicam', /^MELOXICAM [\d.]+ MG TABLET$/],
    ['naltrexone', /^NALTREXONE [\d.]+ MG TABLET$/],
    ['diazepam', /^DIAZEPAM [\d.]+ MG TABLET$/],
    ['metformin 500', /^METFORMIN HCL 500 MG TABLET$/],
    ['metformin 1000', /^METFORMIN HCL 1,000 MG TABLET$/],
    ['metoprolol 25', /^METOPROLOL TARTRATE 25 MG TAB$/],
    ['metoprolol succinate', /^METOPROLOL SUCC ER 25 MG TAB$/],
    ['pantoprazole sodium 40 mg', /^PANTOPRAZOLE SOD DR 40 MG TAB$/],
    ['hydrocodone', /^HYDROCODONE-ACETAMINOPHEN 5-325 MG TABLET$/],
    ['xarelto', /^XARELTO 2\.5 MG TABLET$/],
    ['omeprazole', /^OMEPRAZOLE DR /],
    ['oxycodone', /^OXYCODONE HCL /],
    ['estradiol', /^ESTRADIOL [\d.]+ MG TABLET$/],
  ]) {
    if (!idx.products.some((p) => want.test(p.name))) {
      t.diagnostic(`${q}: no product named ${want} in this data`);
      continue;
    }
    assert.match(first(q), want, q);
  }
  // The rows those lists held at the top before, still found, further down.
  for (const [q, name] of [
    ['naltrexone', 'VIVITROL 380 MG VIAL-DILUENT'],
    ['metformin', 'METFORMIN ER 1,000 MG OSM-TAB'],
  ]) {
    if (hasName(idx, name)) assert.ok(names(search(idx, q)).includes(name), q);
    else t.diagnostic(`${name}: not in this data`);
  }
});

test('real data: strengths in natural order', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  const strengths = (q, re) => names(search(idx, q, { limit: 100 })).map((n) => re.exec(n)).filter(Boolean).map((m) => Number(m[1].replace(',', '')));
  const ascending = (list) => list.every((v, i) => i === 0 || list[i - 1] < v);
  // Every strength still listed, in this order: an ascending check alone would miss one dropped.
  const listed = (make, list) => list.filter((n) => hasName(idx, make(n)));
  assert.deepEqual(strengths('sertraline', /^SERTRALINE HCL ([\d,]+) MG TABLET$/), listed((n) => `SERTRALINE HCL ${n} MG TABLET`, [25, 50, 100]));
  assert.deepEqual(strengths('metformin', /^METFORMIN HCL (500|850|1,000) MG TABLET$/), listed((n) => `METFORMIN HCL ${n.toLocaleString('en-US')} MG TABLET`, [500, 850, 1000]));
  assert.ok(ascending(strengths('atorvastatin', /^ATORVASTATIN ([\d,]+) MG TABLET$/)));
});

test('real data: a word inside a longer word finds nothing, and a synonym does not start a word', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  for (const [q, wrong] of [
    ['lopid', /^CLOPIDOGREL/],
    ['statin', /^NYSTATIN/],
    ['ranexa', /^TRANEXAMIC/],
    ['oxacillin', /^DICLOXACILLIN/],
    ['chlorothiazide', /^HYDROCHLOROTHIAZIDE/],
    ['cortisone', /^HYDROCORTISONE/],
    ['b12', /^BIKTARVY/],
  ]) {
    const r = search(idx, q, { limit: 1000 });
    assert.ok(!r.some((x) => wrong.test(x.product.name) && x.match !== 'partial'), `${q} → ${names(r).slice(0, 3)}`);
  }
  assert.ok(!names(search(idx, 'syringe', { limit: 1000 })).some((n) => /SYRUP/.test(n)), 'SYRINGE is SYR, which does not start SYRUP');
  assert.ok(search(idx, 'syringe').length > 0);
  assert.ok(search(idx, 'ultram').every((r) => r.match === 'partial'));
});

test('real data: a bare 10-digit number lists every reading, FDA’s own first, and Enter never guesses', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  let printedTen = 0;
  let several = 0;
  for (const p of idx.products) {
    for (const r of p.rows) {
      const printed = r.identity && r.identity.package_ndc;
      if (typeof printed !== 'string') continue;
      const digits = printed.replace(/-/g, '');
      if (digits.length !== 10) continue;
      printedTen++;
      const found = search(idx, digits);
      assert.equal(found[0].product.name, p.name, `${printed} (bare) lists ${found[0].product.name} first`);
      assert.equal(found[0].matched, r.ndc, printed);
      if (found.length > 1) {
        several++;
        assert.equal(enterChoice(found), null, `${printed} (bare) has ${found.length} readings`);
      }
      // With its hyphens, it is one package, and Enter may open it.
      const sure = search(idx, printed);
      assert.equal(sure.length, 1, printed);
      assert.equal(enterChoice(sure).product.name, p.name, printed);
    }
  }
  assert.ok(printedTen > 1000, `${printedTen} rows carry FDA’s 10-digit form`);
  assert.ok(several > 0, 'the data has numbers that read several ways, or this test tests nothing');
});

test('real data: the audit’s NDC forms', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  // J15: not in NADAC; its sibling is, and the result says it is a different package.
  if (!hasNdc(idx, '16714061102') && hasNdc(idx, '16714061101')) {
    const other = search(idx, '16714-611-02');
    assert.equal(other[0].match, 'ndc-package');
    assert.equal(other[0].product.name, 'SERTRALINE HCL 25 MG TABLET');
    assert.equal(other[0].entered, '16714061102');
    assert.notEqual(other[0].matched, other[0].entered);
    assert.equal(enterChoice(other), null);
  } else t.diagnostic('J15: 16714-611-02 is in this data, or its sibling is not');
  // OB-08's first example: FDA's digits, read FDA's way first, with no opening on Enter.
  if (hasNdc(idx, '83301001001')) {
    const bare = search(idx, '8330100101');
    assert.ok(bare.length > 1);
    assert.match(bare[0].product.name, /^METFORMIN/);
    assert.equal(enterChoice(bare), null);
  } else t.diagnostic('OB-08: 83301-0010-1 is not in this data');
  if (!hasNdc(idx, '00378718505')) {
    t.diagnostic('OB-12: 00378-7185-05 is not in this data');
    return;
  }
  // OB-12: other ways to write 00378-7185-05, whichever package data the file holds for them.
  const want = search(idx, '00378-7185-05');
  assert.equal(want[0].match, 'ndc');
  for (const q of ['00378.7185.05', '00378/7185/05', '378-7185-05', '00378-718-505', 'NDC 00378 7185 05']) {
    assert.equal(search(idx, q)[0].product.name, want[0].product.name, q);
    assert.equal(search(idx, q)[0].match, 'ndc', q);
  }
  const code = search(idx, '0378-7185');
  assert.equal(code[0].match, 'ndc-product');
  assert.equal(code[0].product.name, want[0].product.name);
  // Neither 12-digit form is opened on Enter, or claims to be sure.
  for (const q of ['300378718505', '303787185053']) {
    const r = search(idx, q);
    assert.ok(r.length > 0, q);
    assert.ok(r.every((x) => x.guess), q);
    assert.equal(enterChoice(r), null, q);
  }
});

// ---------------------------------------------------------------------------------------------
// FX-09: a brand NADAC does not price finds its generic through FDA's names; a name NADAC does
// not have says so; and the search screen's words (the stage 2 wording spec, area "Search").

const FDA_DATE = '2026-11-06';
const NADAC_DATE = '2026-11-04';
const fdaRow = (name, ...generics) => ({ name, generics, source: 'fda_ndc', date: FDA_DATE });
const mfpRow = (name, ingredient, ...prices) => ({ names: [name], ingredient, prices: prices.map(([effective_date, end_date, priced]) => ({ effective_date, end_date, priced })) });

// Invented products, with the shapes the real ones have.
const TABLE_ROWS = [
  ...listed('FLUOXETINE HCL 20 MG CAPSULE', 20, 100),
  ...listed('FLUOXETINE HCL 10 MG CAPSULE', 10, 200),
  row('OLANZAPINE-FLUOXETINE 6-25 MG CAP', 300, { identity: { nonproprietary_name: 'olanzapine and fluoxetine hydrochloride' } }),
  row('SULFAMETHOXAZOLE-TMP DS TABLET', 400, { identity: { nonproprietary_name: 'Sulfamethoxazole and Trimethoprim' } }),
  row('METFORMIN HCL 500 MG TABLET', 500),
  row('GRISEO 125 MG TAB', 600, { identity: { nonproprietary_name: 'Ultramicrosize griseo' } }),
  row('PREMARIN 0.625 MG TABLET', 700),
  row('ADVAIR DISKUS 100-50 INH', 800),
  row('DOSE PACK 5 MG TABLET', 900),
  row('EPINEPHRINE 0.3 MG AUTO-INJECT', 1000),
  row('EPOGEN 2,000 UNIT/ML VIAL', 1100, { identity: { nonproprietary_name: 'epoetin alfa' } }),
];
const TABLES = {
  aliases: [
    fdaRow('PROZAC', 'Fluoxetine Hydrochloride'),
    fdaRow('SARAFEM', 'Fluoxetine HCl'),
    fdaRow('BACTRIM', 'Sulfamethoxazole and Trimethoprim'),
    fdaRow('BACTRIM DS', 'Sulfamethoxazole and Trimethoprim'),
    fdaRow('EPIPEN', 'Epinephrine'),
    fdaRow('TWOFER', 'Fluoxetine Hydrochloride', 'Metformin Hydrochloride'),
    fdaRow('PREMARIN', 'Estrogens, Conjugated'),
    fdaRow('REVLIMID', 'lenalidomide'),
    fdaRow('ULTRAM', 'tramadol hydrochloride'),
    fdaRow('PRIMAXIN', 'imipenem and cilastatin'),
    fdaRow('COMBOTRIO', 'fluoxetine and zzzumab'),
  ],
  negotiated: [
    mfpRow('IMBRUVICA', 'ibrutinib', ['2026-01-01', '2026-12-31', true]),
    mfpRow('XTANDI', 'enzalutamide', ['2028-01-01', null, false]), // IPAY 2028: dates, no price yet
    mfpRow('POMALYST', 'pomalidomide', ['2026-01-01', '2026-06-30', true]),
  ],
  nadacAsOf: NADAC_DATE,
};
const tableIndex = buildIndex(groupProducts(TABLE_ROWS), TABLES);
const bareIndex = buildIndex(groupProducts(TABLE_ROWS));
const keys = (screen) => screen.lines.map((l) => l.key);

/** Phrases the reader-facing text must never use (stage 2 house rules). */
const BANNED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
const banned = (text) => BANNED.filter((b) => text.toLowerCase().replace(/’/g, "'").includes(b));

test('searchTables reads FDA’s names and the negotiated prices without NADAC, and invents nothing', () => {
  const doc = {
    sources: { fda_ndc: { as_of_date: FDA_DATE }, nadac: { as_of_date: NADAC_DATE } },
    fda_names: { PROZAC: ['Fluoxetine Hydrochloride'], 'BACTRIM DS': ['Sulfamethoxazole and Trimethoprim'], EMPTY: [], WRONG: 'fluoxetine', BLANKS: ['', '  ', 7] },
    mfp_without_nadac: {
      '00003-0894': { ndc9: '00003-0894', selected_drug: 'ELIQUIS; ELIQUIS SPRINKLE', ingredient: 'apixaban', ipay: 2026, prices: [{ effective_date: '2026-01-01', end_date: '2026-12-31', unit_price: { value: 1.23, kind: 'usd' } }] },
      '00003-0895': { ndc9: '00003-0895', selected_drug: 'ELIQUIS; ELIQUIS SPRINKLE', ingredient: 'apixaban', ipay: 2026, prices: [{ effective_date: '2027-01-01', end_date: null }] },
      '50242-0040': { ndc9: '50242-0040', selected_drug: 'XOLAIR', ingredient: 'OMALIZUMAB', ipay: 2028, prices: [{ effective_date: '2028-01-01', end_date: null }] },
      broken: null,
      unnamed: { selected_drug: ' ', prices: [] },
    },
  };
  const t = searchTables(doc);
  assert.deepEqual(t.aliases, [
    { name: 'PROZAC', generics: ['Fluoxetine Hydrochloride'], source: 'fda_ndc', date: FDA_DATE },
    { name: 'BACTRIM DS', generics: ['Sulfamethoxazole and Trimethoprim'], source: 'fda_ndc', date: FDA_DATE },
  ]);
  // Every alias row names the file it comes from, in words the screen can show.
  assert.ok(t.aliases.every((a) => typeof ALIAS_SOURCES[a.source] === 'string'));
  assert.deepEqual(t.negotiated, [
    {
      names: ['ELIQUIS', 'ELIQUIS SPRINKLE'],
      ingredient: 'apixaban',
      prices: [
        { effective_date: '2026-01-01', end_date: '2026-12-31', priced: true },
        { effective_date: '2027-01-01', end_date: null, priced: false },
      ],
    },
    { names: ['XOLAIR'], ingredient: 'OMALIZUMAB', prices: [{ effective_date: '2028-01-01', end_date: null, priced: false }] },
  ]);
  assert.equal(t.nadacAsOf, NADAC_DATE);
  // Schema /5 (decision 92): the totals table is passed on as the data has it, or null.
  assert.equal(t.totals, null);
  const totals = { Revlimid: { spending: { value: 4179511486.3, kind: 'usd' } } };
  assert.equal(searchTables({ ...doc, part_d_totals: totals }).totals, totals);
  assert.equal(searchTables({ ...doc, part_d_totals: [] }).totals, null);
  const empty = { aliases: [], negotiated: [], nadacAsOf: null, totals: null };
  for (const d of [null, undefined, {}, { fda_names: [], mfp_without_nadac: 'x', sources: [] }]) assert.deepEqual(searchTables(d), empty, JSON.stringify(d));
  // No date is null, never a guess.
  assert.deepEqual(searchTables({ fda_names: { A: ['a'] }, sources: { fda_ndc: { as_of_date: 7 } } }).aliases, [{ name: 'A', generics: ['a'], source: 'fda_ndc', date: null }]);
});

test('a brand NADAC does not price finds its generic, says so, and Enter never opens it', () => {
  const s = searchScreen(tableIndex, 'Prozac');
  assert.equal(s.kind, 'alias');
  assert.deepEqual(s.lines, [
    { key: 'search.alias', text: 'PROZAC is not priced under that name in NADAC. FDA lists its generic name as fluoxetine hydrochloride.' },
    { key: 'search.alias.source', text: "Name match from FDA's NDC Directory, file of 2026-11-06." },
    // The guard is the last line, directly above the first result.
    { key: 'search.alias.guard', text: 'The prices below are for fluoxetine hydrochloride, not for PROZAC.' },
  ]);
  assert.deepEqual(s.suggestions, []);
  // The generic's own products, in the generic's own order (decision 54), without the combination.
  const generic = search(tableIndex, 'fluoxetine hydrochloride', { limit: 100 }).filter((r) => r.product.name !== 'OLANZAPINE-FLUOXETINE 6-25 MG CAP');
  assert.deepEqual(names(s.results), names(generic));
  assert.deepEqual(names(s.results).sort(), ['FLUOXETINE HCL 10 MG CAPSULE', 'FLUOXETINE HCL 20 MG CAPSULE']);
  assert.ok(s.results.every((r) => r.alias.name === 'PROZAC' && r.generic === 'Fluoxetine Hydrochloride' && r.alias.source === 'fda_ndc'));
  assert.ok(names(search(tableIndex, 'fluoxetine', { limit: 100 })).includes('OLANZAPINE-FLUOXETINE 6-25 MG CAP'), 'the generic itself still lists the combination');
  // A brand's other words narrow by the product's names; one result is still not opened on Enter.
  const one = searchScreen(tableIndex, 'prozac 20 mg cap');
  assert.deepEqual(names(one.results), ['FLUOXETINE HCL 20 MG CAPSULE']);
  assert.equal(one.kind, 'alias');
  assert.equal(enterChoice(one.results), null, 'a generic’s price is not the brand’s; the reader chooses');
  assert.deepEqual(names(search(tableIndex, 'prozac 20')), ['FLUOXETINE HCL 20 MG CAPSULE']);
  assert.deepEqual(search(tableIndex, 'prozac 40'), []);
  // A combination brand finds the combination, by FDA's name for it, with or without its suffix.
  for (const q of ['bactrim', 'Bactrim DS', 'bactrim, ds']) {
    const b = searchScreen(tableIndex, q);
    assert.deepEqual(names(b.results), ['SULFAMETHOXAZOLE-TMP DS TABLET'], q);
    assert.match(b.lines[0].text, /^BACTRIM( DS)? is not priced under that name in NADAC\. FDA lists its generic name as sulfamethoxazole and trimethoprim\.$/, q);
  }
  // FDA's spelling in lower case, but an abbreviation as FDA writes it; several generics, joined.
  assert.equal(searchScreen(tableIndex, 'sarafem').lines[0].text, 'SARAFEM is not priced under that name in NADAC. FDA lists its generic name as fluoxetine HCl.');
  const two = searchScreen(tableIndex, 'twofer');
  assert.equal(two.lines[2].text, 'The prices below are for fluoxetine hydrochloride or metformin hydrochloride, not for TWOFER.');
  assert.deepEqual(names(two.results).sort(), ['FLUOXETINE HCL 10 MG CAPSULE', 'FLUOXETINE HCL 20 MG CAPSULE', 'METFORMIN HCL 500 MG TABLET']);
  // EPIPEN is epinephrine, never EPOGEN (two edits from it).
  assert.deepEqual(names(searchScreen(tableIndex, 'epipen').results), ['EPINEPHRINE 0.3 MG AUTO-INJECT']);
  assert.deepEqual(suggest(bareIndex, 'epipen'), [], 'without the table, a 6-letter word is not corrected by two edits');
  // A brand NADAC prices under its own name never reaches the table.
  const own = searchScreen(tableIndex, 'premarin');
  assert.equal(own.kind, 'name');
  assert.equal(own.results[0].alias, undefined);
  // With no date for the table, no line claims one.
  const undated = buildIndex(groupProducts(TABLE_ROWS), { ...TABLES, aliases: [{ ...fdaRow('PROZAC', 'Fluoxetine Hydrochloride'), date: null }] });
  assert.deepEqual(keys(searchScreen(undated, 'prozac')), ['search.alias', 'search.alias.guard']);
  // A row from another file names that file.
  const ob = buildIndex(groupProducts(TABLE_ROWS), { aliases: [{ ...fdaRow('PROZAC', 'Fluoxetine Hydrochloride'), source: 'orange_book' }] });
  assert.equal(searchScreen(ob, 'prozac').lines[1].text, "Name match from FDA's Orange Book, file of 2026-11-06.");
});

test('a name NADAC does not have says so, lists nothing else, and links the missing-drug form', () => {
  const s = searchScreen(tableIndex, ' Revlimid ', { today: '2026-11-08' });
  assert.equal(s.kind, 'missing');
  assert.deepEqual(s.results, []);
  assert.deepEqual(keys(s), ['search.absent', 'search.absent.scope', 'search.absent.report']);
  assert.equal(s.lines[0].text, "REVLIMID is not in the NADAC file of 2026-11-04, under its own name or its generic's, so we have no average invoice price for it.");
  assert.equal(s.lines[1].text, 'One reason a drug can be missing: CMS surveys retail pharmacies only, not closed-door or specialty pharmacies that fill mainly by mail.');
  assert.equal(s.lines[2].text, 'Tell us it is missing (needs a free GitHub account)');
  assert.equal(s.lines[2].href, issueUrl({ template: 'missing-drug.yml', title: 'Missing drug: REVLIMID', fields: { drug_name: 'Revlimid' } }));
  assert.ok(s.lines.slice(0, 2).every((l) => l.href === undefined));
  // By the generic name, and with a strength after the name.
  assert.match(searchScreen(tableIndex, 'lenalidomide').lines[0].text, /^LENALIDOMIDE is not in the NADAC file of 2026-11-04,/);
  assert.equal(searchScreen(tableIndex, 'revlimid 10 mg').kind, 'missing');
  // ULTRAM (tramadol) starts "Ultramicrosize", a word of GRISEO's FDA name. That partial match is
  // another medicine, so a known missing name lists nothing; without the table it is the partial line.
  assert.deepEqual(search(tableIndex, 'ultram'), []);
  assert.equal(searchScreen(tableIndex, 'ultram').kind, 'missing');
  const partial = searchScreen(bareIndex, 'ultram');
  assert.equal(partial.kind, 'partial');
  assert.deepEqual(partial.lines, [{ key: 'search.partial', text: 'No drug is named “ultram”. These names contain it, so check the spelling.' }]);
  assert.deepEqual(names(partial.results), ['GRISEO 125 MG TAB']);
  // Never called missing while a product's names have a word of it (FLUOXETINE here).
  assert.equal(searchScreen(tableIndex, 'combotrio').kind, 'none');
  // No NADAC date, no claim about the NADAC file.
  const undated = buildIndex(groupProducts(TABLE_ROWS), { ...TABLES, nadacAsOf: null });
  assert.equal(searchScreen(undated, 'revlimid').kind, 'none');
  // A name no table knows is no claim either.
  assert.equal(searchScreen(tableIndex, 'zzqx').kind, 'none');
});

test('a negotiated price in force is named for a drug NADAC lacks; no price, no date or a past one is not', () => {
  const live = searchScreen(tableIndex, 'imbruvica', { today: '2026-11-08' });
  assert.deepEqual(keys(live), ['search.absent', 'search.mfp_no_nadac', 'search.absent.scope', 'search.absent.report']);
  assert.equal(live.lines[1].text, 'IMBRUVICA has a Medicare negotiated price for 2026, but the NADAC file has no average invoice price to set beside it.');
  assert.match(searchScreen(tableIndex, 'ibrutinib', { today: '2026-11-08' }).lines[1].text, /^IBRUTINIB has a Medicare negotiated price for 2026,/);
  for (const [q, today, why] of [
    ['imbruvica', null, 'no date to tell by'],
    ['imbruvica', 'November 8', 'not an ISO date'],
    ['imbruvica', '2025-12-31', 'not yet in force'],
    ['imbruvica', '2027-01-01', 'ended'],
    ['xtandi', '2028-06-01', 'IPAY 2028: no price in the file yet'],
    ['pomalyst', '2026-11-08', 'ended 2026-06-30'],
  ]) {
    const s = searchScreen(tableIndex, q, { today });
    assert.equal(s.kind, 'missing', `${q} ${why}`);
    assert.ok(!keys(s).includes('search.mfp_no_nadac'), `${q} on ${today}: ${why}`);
  }
  assert.ok(keys(searchScreen(tableIndex, 'pomalyst', { today: '2026-06-30' })).includes('search.mfp_no_nadac'), 'in force on its last day');
});

test('nothing found: search.no_match and the hint, or a suggestion labelled for what it is', () => {
  assert.deepEqual(searchScreen(tableIndex, 'zzqx'), {
    kind: 'none',
    results: [],
    lines: [
      { key: 'search.no_match', text: 'No drug matches “zzqx”. Check the spelling, or type the package code (NDC) on your label.' },
      { key: 'search.hint', text: 'Type a drug name, brand or generic, or the 10- or 11-digit NDC printed on the package.' },
    ],
    suggestions: [],
  });
  assert.deepEqual(searchScreen(tableIndex, '   '), { kind: 'none', results: [], lines: [], suggestions: [] });
  assert.deepEqual(searchScreen(tableIndex, null), { kind: 'none', results: [], lines: [], suggestions: [] });
  // An NDC that is not in the file is never a missing name, and is not corrected.
  const ndc = searchScreen(tableIndex, '12345-6789-01');
  assert.deepEqual([ndc.kind, keys(ndc), ndc.suggestions], ['none', ['search.no_match', 'search.hint'], []]);
  // With a suggestion, the suggestion row stands where search.no_match would (its slot is for
  // "no match and no suggestion"), and the hint stays.
  const typo = searchScreen(tableIndex, 'metfromin');
  assert.deepEqual(keys(typo), ['search.hint']);
  assert.deepEqual(typo.suggestions, [{ query: 'METFORMIN', distance: 1, kind: 'close', text: 'METFORMIN: close in spelling. Check it is your medicine.' }]);
  // A misspelled brand is offered as itself, and then finds its generic.
  assert.deepEqual(suggest(tableIndex, 'prozak'), [{ query: 'PROZAC', distance: 1, kind: 'close' }]);
  assert.equal(searchScreen(tableIndex, 'PROZAC').kind, 'alias');
  // A misspelled missing name is offered as itself, and then says it is missing.
  assert.deepEqual(suggest(tableIndex, 'revlimd'), [{ query: 'REVLIMID', distance: 1, kind: 'close' }]);
  // A word that only starts a table's name finds nothing, so it is spelled out.
  assert.deepEqual(suggest(tableIndex, 'lenalidomid'), [{ query: 'LENALIDOMIDE', distance: 1, kind: 'close' }]);
  // A known name NADAC lacks is spelled right: what is spelled like it is another medicine.
  const diff = searchScreen(tableIndex, 'primaxin');
  assert.equal(diff.kind, 'missing');
  assert.deepEqual(diff.suggestions, [{ query: 'PREMARIN', distance: 2, kind: 'different', text: 'PREMARIN: spelled like “primaxin”, a different medicine' }]);
});

test('suggest never offers a different medicine as a near spelling of a short name, or a word from inside a name', () => {
  assert.equal(SUGGEST_TWO_EDITS, 7);
  // ADVIL is two edits from ADVAIR (FX-09); a 5-letter word gets one.
  assert.deepEqual(suggest(tableIndex, 'advil'), []);
  assert.deepEqual(keys(searchScreen(tableIndex, 'advil')), ['search.no_match', 'search.hint']);
  // ZPACK is one edit from PACK, which only appears inside DOSE PACK: the first word offered begins a name.
  assert.deepEqual(suggest(tableIndex, 'zpack'), []);
  assert.deepEqual(suggest(tableIndex, 'dose pakc'), [{ query: 'DOSE PACK', distance: 1, kind: 'close' }], 'a later word may be any word');
});

test('searchText fills a slot, keeps the reader’s words to 80 characters and the names within the cap', () => {
  assert.equal(searchText('search.alias.guard', { generic: 'fluoxetine hydrochloride', brand: 'PROZAC' }), 'The prices below are for fluoxetine hydrochloride, not for PROZAC.');
  assert.equal(searchText('search.hint'), SEARCH_TEXT['search.hint']);
  assert.throws(() => searchText('search.nope'), /no search text "search.nope"/);
  assert.throws(() => searchText('search.alias', { brand: 'PROZAC' }), /search.alias needs \{generic\}/);
  assert.throws(() => searchText('search.no_match', { query: '' }), /needs \{query\}/);
  // FX-15: the query as typed, cut to 80 characters, and no further (so a long query can pass the cap).
  const long = 'q'.repeat(200);
  assert.equal(clipText(long), `${'q'.repeat(80)}…`);
  assert.equal(searchText('search.no_match', { query: long }), `No drug matches “${'q'.repeat(80)}…”. Check the spelling, or type the package code (NDC) on your label.`);
  // A long name from the data is cut, the longest first, until the line fits.
  const generic = `${'a'.repeat(100)} and ${'b'.repeat(100)}`;
  const brand = 'B'.repeat(60);
  const alias = searchText('search.alias', { brand, generic });
  assert.ok([...alias].length <= SEARCH_TEXT_MAX['search.alias'], alias);
  assert.ok(alias.startsWith(`${brand} is not priced under that name in NADAC. FDA lists its generic name as aaa`), alias);
  assert.ok(alias.endsWith('….'), alias);
  const guard = searchText('search.alias.guard', { generic, brand: 'C'.repeat(150) });
  assert.ok([...guard].length <= SEARCH_TEXT_MAX['search.alias.guard'], guard);
  // Every slot, filled with long but likely values, keeps its cap.
  const values = { brand: 'ABACAVIR-LAMIVUDINE-ZIDOVUDINE', generic: 'abacavir sulfate, lamivudine and zidovudine or abacavir sulfate and lamivudine', alias_source: ALIAS_SOURCES.orange_book, alias_date: FDA_DATE, name: 'LIDOCAINE HYDROCHLORIDE AND EPINEPHRINE BITARTRATE', nadac_asof: NADAC_DATE, mfp_year: '2027', suggestion: 'METFORMIN HCL ER 500 MG OSMOTIC TABLET', query: 'q'.repeat(10), pd_year: '2024', amount: '$20,774,929,225.00', state: 'filed', file: 'DSD_PTD_RY26_P04_V10_DY24_BGM.csv', pd_asof: '2026-06-25' };
  for (const key of Object.keys(SEARCH_TEXT)) {
    const text = searchText(key, values);
    assert.ok([...text].length <= SEARCH_TEXT_MAX[key], `${key}: ${[...text].length} > ${SEARCH_TEXT_MAX[key]}: ${text}`);
    assert.doesNotMatch(text, /\{\w+\}/, key);
  }
});

test('SEARCH_TEXT and SEARCH_TEXT_MAX are the search.* slots of words.js, every one of them (S2C-07)', async () => {
  const { SLOTS } = await import('../src/core/words.js');
  const keys = Object.keys(SLOTS).filter((k) => k.startsWith('search.'));
  assert.deepEqual(Object.keys(SEARCH_TEXT).sort(), [...keys].sort());
  for (const k of keys) {
    assert.equal(SEARCH_TEXT[k], SLOTS[k].text, k);
    assert.equal(SEARCH_TEXT_MAX[k], SLOTS[k].max, k);
  }
});

test('the search lines are the wording spec’s, with its caps, and use no banned phrase', () => {
  // The stage 2 wording spec, area "Search (FX-09)", as written there.
  assert.deepEqual(SEARCH_TEXT, {
    'search.alias': '{brand} is not priced under that name in NADAC. FDA lists its generic name as {generic}.',
    'search.alias.guard': 'The prices below are for {generic}, not for {brand}.',
    'search.alias.source': 'Name match from {alias_source}, file of {alias_date}.',
    'search.absent': "{name} is not in the NADAC file of {nadac_asof}, under its own name or its generic's, so we have no average invoice price for it.",
    'search.absent.scope': 'One reason a drug can be missing: CMS surveys retail pharmacies only, not closed-door or specialty pharmacies that fill mainly by mail.',
    'search.absent.report': 'Tell us it is missing (needs a free GitHub account)',
    'search.mfp_no_nadac': '{name} has a Medicare negotiated price for {mfp_year}, but the NADAC file has no average invoice price to set beside it.',
    'search.suggest.different': '{suggestion}: spelled like “{query}”, a different medicine',
    'search.suggest.close': '{suggestion}: close in spelling. Check it is your medicine.',
    'search.no_match': 'No drug matches “{query}”. Check the spelling, or type the package code (NDC) on your label.',
    'search.partial': 'No drug is named “{query}”. These names contain it, so check the spelling.',
    'search.hint': 'Type a drug name, brand or generic, or the 10- or 11-digit NDC printed on the package.',
    // Stage 4, N7 (decision 92): what Part D spent under the name, on the screen for a name NADAC does not have.
    'search.total': "Medicare Part D total cost in {pd_year}, under the name {name}: {amount} ({state}). Medicare's price is not your price.",
    // Decision 99: every claim of the year, not the cost of one fill; and CMS's outlier flag, where set.
    'search.total.note': 'All strengths and forms under the name {name}, every claim in {pd_year}. It is not the cost of any one fill. Gross, before rebates. Includes what patients paid.',
    'search.total.outlier': 'CMS flags its {pd_year} average per unit under this name as an outlier. The claims behind that average are in this total.',
    'search.total.source': 'CMS Medicare Part D Spending by Drug, {file}, data year {pd_year}, published {pd_asof}.',
  });
  assert.deepEqual(SEARCH_TEXT_MAX, { 'search.alias': 160, 'search.alias.guard': 140, 'search.alias.source': 80, 'search.absent': 160, 'search.absent.scope': 140, 'search.absent.report': 60, 'search.mfp_no_nadac': 140, 'search.suggest.different': 80, 'search.suggest.close': 80, 'search.no_match': 140, 'search.partial': 100, 'search.hint': 140, 'search.total': 160, 'search.total.note': 200, 'search.total.outlier': 160, 'search.total.source': 160 });
  assert.deepEqual(ALIAS_SOURCES, { fda_ndc: "FDA's NDC Directory", orange_book: "FDA's Orange Book" });
  for (const text of [...Object.values(SEARCH_TEXT), ...Object.values(ALIAS_SOURCES)]) assert.deepEqual(banned(text), [], text);
  // And every line the screens above produce.
  for (const q of ['prozac', 'bactrim', 'revlimid', 'imbruvica', 'ultram', 'primaxin', 'metfromin', 'zzqx', 'advil']) {
    const s = searchScreen(tableIndex, q, { today: '2026-11-08' });
    for (const text of [...s.lines.map((l) => l.text), ...s.suggestions.map((x) => x.text)]) assert.deepEqual(banned(text), [], `${q}: ${text}`);
  }
});

/** An alias table as large as FDA's (4,032 rows): half name a generic the products have, half one they do not. */
function syntheticTables(n) {
  const letters = (k) => {
    let s = '';
    for (let v = k + 1; v > 0; v = Math.floor((v - 1) / 26)) s = String.fromCharCode(65 + ((v - 1) % 26)) + s;
    return s;
  };
  const aliases = Array.from({ length: n }, (_, k) => ({ name: `TRADE${letters(k)}`, generics: [k % 2 ? `generic${k % 900}` : `ABSENT${letters(k)}`], source: 'fda_ndc', date: FDA_DATE }));
  return { aliases, negotiated: [mfpRow('TRADEZZ', 'absentzz', ['2026-01-01', null, true])], nadacAsOf: NADAC_DATE };
}

test('search stays within its budget with FDA’s names in the index', (t) => {
  const rows = synthetic(6000, 5);
  const plain = buildIndex(groupProducts(rows));
  const t0 = performance.now();
  const idx = buildIndex(groupProducts(rows), syntheticTables(4032));
  const build = performance.now() - t0;
  assert.equal(idx.aliases.size, 4032);
  // TRADEB names generic1, which products have; TRADEA names a generic they do not.
  assert.equal(searchScreen(idx, 'tradeb').kind, 'alias');
  assert.equal(searchScreen(idx, 'tradea').kind, 'missing');
  const queries = [...QUERIES, 'tradeb', 'tradea', 'tradeab', 'trade', 'tradezz', 'tradeb 25 mg', 'tradex hcl'];
  search(idx, 'warm up');
  const { median, max, slowestQuery } = timeSearches(idx, queries);
  assert.ok(median < 10, `median search ${median.toFixed(2)} ms`);
  assert.ok(max < 50, `slowest query "${slowestQuery}", best of three: ${max.toFixed(2)} ms`);
  t.diagnostic(`with 4,032 alias rows: slowest best of three ${max.toFixed(2)} ms, median ${median.toFixed(2)} ms; build ${build.toFixed(0)} ms; ${idx.known.size} known names, ${idx.extra.size} table words (index without the table: ${plain.vocab.size} words)`);
  assert.ok(build < 2000, `index build ${build.toFixed(0)} ms`);
});

// ---------------------------------------------------------------------------------------------
// The real data: FX-09's findings and D12's names (decision 55: a refresh needs no test edit, so a
// case whose premise no longer holds says so and steps aside).

const realScreen = (idx, q) => searchScreen(idx, q, { today: '2026-11-08', limit: 1000 });
/** Whether NADAC names a product with the brand itself; then the alias table is not consulted. */
const ownName = (idx, brand) => search(idx, brand, { limit: 1000 }).some((r) => !r.alias && r.match !== 'partial');

test('real data: every alias row names its source file and date', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  const { aliases, nadacAsOf } = searchTables(realDoc);
  assert.ok(aliases.length > 1000, `${aliases.length} alias rows`);
  const date = realDoc.sources.fda_ndc.as_of_date;
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(aliases.every((a) => ALIAS_SOURCES[a.source] && a.date === date && a.generics.length > 0));
  assert.equal(nadacAsOf, realDoc.sources.nadac.as_of_date);
  t.diagnostic(`${aliases.length} rows from ${ALIAS_SOURCES.fda_ndc}, file of ${date}; ${idx.known.size} known names; ${idx.extra.size} words only the tables use`);
});

test('real data: FX-09’s brands find their generic, under the alias lines', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  // Each result is that ingredient by one of its names: its own, or FDA's for its NDCs (a store
  // brand such as ACID REDUCER is famotidine by FDA's name).
  for (const [q, want] of [
    ['prozac', /\bFLUOXETINE\b/],
    ['pepcid', /\bFAMOTIDINE\b/],
    ['zithromax', /\bAZITHROMYCIN\b/],
    ['bactrim', /\bSULFAMETHOXAZOLE\b/],
    ['ativan', /\bLORAZEPAM\b/],
    ['valium', /\bDIAZEPAM\b/],
    ['augmentin', /\bAMOX(ICILLIN)?\b/],
    ['norco', /\bHYDROCODONE\b/],
    ['epipen', /\bEPINEPHRINE\b/],
  ]) {
    if (ownName(idx, q)) {
      t.diagnostic(`${q}: NADAC names it now`);
      continue;
    }
    if (!idx.aliases.has(normalizeQuery(q))) {
      t.diagnostic(`${q}: not in FDA's names in this data`);
      continue;
    }
    const s = realScreen(idx, q);
    assert.equal(s.kind, 'alias', q);
    assert.ok(s.results.length > 0, q);
    for (const r of s.results) assert.ok(r.product.names.some((n) => want.test(n.toUpperCase())), `${q} → ${r.product.name}: ${r.product.names.join(' / ')}`);
    assert.deepEqual(keys(s), ['search.alias', 'search.alias.source', 'search.alias.guard'], q);
    assert.match(s.lines[0].text, new RegExp(`^${q.toUpperCase()} is not priced under that name in NADAC\\. FDA lists its generic name as `), q);
    assert.equal(s.lines[1].text, `Name match from FDA's NDC Directory, file of ${realDoc.sources.fda_ndc.as_of_date}.`);
    assert.equal(enterChoice(s.results), null, q);
  }
  // EPIPEN never opens EPOGEN, nor lists it.
  assert.ok(!names(realScreen(idx, 'epipen').results).some((n) => /EPOGEN/.test(n)));
  assert.ok(!suggest(idx, 'epipen').some((s) => /EPOGEN/.test(s.query)));
  // A strength after the brand narrows to it.
  if (idx.aliases.has('PROZAC') && !ownName(idx, 'prozac')) {
    const r = realScreen(idx, 'prozac 20 mg cap').results;
    assert.ok(r.length > 0 && r.every((x) => /^FLUOXETINE HCL 20 MG CAP/.test(x.product.name)), names(r).join(' | '));
  }
});

test('real data: names NADAC does not have say so (D12), and are never another medicine', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  for (const q of ['revlimid', 'lenalidomide', 'xtandi', 'ibrance', 'vyndamax', 'imbruvica', 'pomalyst', 'ofev', 'jakafi']) {
    if (ownName(idx, q)) {
      t.diagnostic(`${q}: NADAC names it now`);
      continue;
    }
    const known = idx.known.get(normalizeQuery(q));
    if (!known) {
      t.diagnostic(`${q}: no table knows it in this data`);
      continue;
    }
    const s = realScreen(idx, q);
    if (s.kind === 'alias') {
      // FDA's generic name for it has NADAC products of its own (OFEV is nintedanib): those, labelled.
      const generics = new Set(idx.aliases.get(normalizeQuery(q)).generics);
      assert.ok(s.results.every((r) => generics.has(r.generic)), q);
      t.diagnostic(`${q}: NADAC has its generic: ${names(s.results).slice(0, 2).join(', ')}`);
      continue;
    }
    assert.equal(s.kind, 'missing', q);
    assert.deepEqual(s.results, [], q);
    assert.equal(s.lines[0].text, `${known.name} is not in the NADAC file of ${realDoc.sources.nadac.as_of_date}, under its own name or its generic's, so we have no average invoice price for it.`);
    assert.ok(s.suggestions.every((x) => x.kind === 'different'), `${q}: ${JSON.stringify(s.suggestions)}`);
    assert.ok(s.lines.at(-1).href.includes('template=missing-drug.yml'), q);
    // N7 (decision 92): a total only under the brand's own name, exactly as CMS files it.
    const total = s.lines.find((l) => l.key === 'search.total');
    if (total) {
      assert.ok(s.total && Object.hasOwn(realDoc.part_d_totals, s.total.key), q);
      assert.equal(s.total.key.toUpperCase(), known.name.toUpperCase(), `${q}: the total is under the name typed`);
      assert.ok(total.text.endsWith("Medicare's price is not your price."), total.text);
    }
  }
  // IMBRUVICA has a negotiated price in force on 2026-11-08 (doc.mfp_without_nadac).
  const imb = Object.values(realDoc.mfp_without_nadac || {}).find((e) => /IMBRUVICA/.test(e.selected_drug));
  if (imb && !ownName(idx, 'imbruvica') && imb.prices.some((p) => p.unit_price && p.effective_date <= '2026-11-08' && (!p.end_date || p.end_date >= '2026-11-08'))) {
    const s = realScreen(idx, 'imbruvica');
    const total = s.total ? ['search.total', 'search.total.note', 'search.total.source'] : [];
    assert.deepEqual(keys(s), ['search.absent', 'search.mfp_no_nadac', ...total, 'search.absent.scope', 'search.absent.report']);
    assert.equal(s.lines[1].text, 'IMBRUVICA has a Medicare negotiated price for 2026, but the NADAC file has no average invoice price to set beside it.');
  } else t.diagnostic('IMBRUVICA: no negotiated price in force on 2026-11-08 in this data, or NADAC has it');
});

test('real data: brands NADAC names stay as they were; names no table has get no other medicine', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  for (const brand of ['lipitor', 'zoloft', 'synthroid', 'ozempic']) {
    if (!idx.products.some((p) => p.name.startsWith(brand.toUpperCase()))) {
      t.diagnostic(`${brand}: NADAC has no product of that name in this data`);
      continue;
    }
    const s = realScreen(idx, brand);
    assert.equal(s.kind, 'name', brand);
    assert.ok(s.results[0].product.name.startsWith(brand.toUpperCase()), `${brand} → ${s.results[0].product.name}`);
    assert.equal(s.results[0].alias, undefined);
  }
  // FX-09's names that neither NADAC nor this alias table has: over-the-counter brands (TYLENOL,
  // ADVIL), and brands FDA no longer lists (GLUCOPHAGE, FLOMAX). Stage 1 offered ADVAIR for advil
  // and MOTION for motrin; now nothing, or the generic once a table has the name.
  for (const q of ['tylenol', 'advil', 'motrin', 'benadryl', 'claritin', 'zyrtec', 'flonase', 'glucophage', 'flomax', 'cymbalta', 'mobic', 'keflex', 'coumadin', 'elavil', 'namenda']) {
    const s = realScreen(idx, q);
    if (s.kind !== 'none') {
      t.diagnostic(`${q}: ${s.kind} in this data (${names(s.results).slice(0, 2).join(', ')})`);
      assert.notEqual(s.kind, 'partial', q);
      continue;
    }
    assert.deepEqual(s.suggestions, [], `${q}: ${JSON.stringify(s.suggestions)}`);
    assert.deepEqual(keys(s), ['search.no_match', 'search.hint'], q);
  }
});

test('real data: misspellings find the medicine meant, within suggest’s budget', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  suggest(idx, 'warm upp');
  for (const [q, want, kind] of [
    ['amoxicilin', 'AMOXICILLIN', 'name'],
    ['gabapentine', 'GABAPENTIN', 'name'],
    ['flouxetine', 'FLUOXETINE', 'name'],
    ['prozak', 'PROZAC', 'alias'],
    ['zithromx', 'ZITHROMAX', 'alias'],
    ['lipitorr', 'LIPITOR', 'name'],
    ['ozempik', 'OZEMPIC', 'name'],
    ['synthroyd', 'SYNTHROID', 'name'],
    ['revlimd', 'REVLIMID', 'missing'],
    ['imbruvca', 'IMBRUVICA', 'missing'],
  ]) {
    const times = [];
    let s;
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now();
      s = suggest(idx, q);
      times.push(performance.now() - t0);
    }
    const ms = Math.min(...times);
    assert.ok(ms < 150, `suggest(${q}) took ${ms.toFixed(1)} ms at best of 3`);
    const screen = realScreen(idx, want);
    if (screen.kind !== kind) {
      t.diagnostic(`${want}: ${screen.kind} in this data, not ${kind}`);
      continue;
    }
    assert.deepEqual(s[0], { query: want, distance: 1, kind: 'close' }, `${q} → ${JSON.stringify(s)}`);
  }
  // A word from inside a name is not offered (stage 1 offered PACK for zpack).
  assert.ok(!suggest(idx, 'zpack').some((s) => s.query === 'PACK'));
});

test('real data: search with the tables stays within its budget', (t) => {
  const idx = realIndex(t);
  if (!idx) return;
  const queries = [...QUERIES, 'metformin', 'atorvastatin 20', 'insulin', 'eliquis', 'prozac', 'prozac 20 mg', 'bactrim ds', 'epipen', 'revlimid', 'imbruvica', 'tylenol', 'advil', 'lipitor', 'ultram', 'zzqx'];
  search(idx, 'warm up');
  const { median, max, slowestQuery } = timeSearches(idx, queries);
  assert.ok(median < 10, `median search ${median.toFixed(2)} ms`);
  assert.ok(max < 50, `slowest query "${slowestQuery}", best of three: ${max.toFixed(2)} ms`);
  // The whole screen, suggestions included, for queries that find nothing.
  let slowScreen = 0;
  for (const q of ['revlimid', 'tylenol', 'advil', 'zzqx', 'metfromin', 'primaxin']) {
    const best = Math.min(
      ...[0, 1, 2].map(() => {
        const t0 = performance.now();
        realScreen(idx, q);
        return performance.now() - t0;
      }),
    );
    slowScreen = Math.max(slowScreen, best);
    assert.ok(best < 150, `searchScreen(${q}) took ${best.toFixed(1)} ms at best of 3`);
  }
  t.diagnostic(`real data with the tables: search median ${median.toFixed(2)} ms, slowest "${slowestQuery}" ${max.toFixed(2)} ms best of 3; slowest screen with suggestions ${slowScreen.toFixed(1)} ms`);
});
