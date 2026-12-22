// N8 (decision 87): "Use this number", citeNumber() and asofView() in src/core/cite.js, on the
// real data (data/drugs.json): the sentences carry a state and a date, a multiple only where the
// card shows one, "Medicare's price is not your price." with every Medicare figure; the citations
// carry the files, dates, build and DOI, with BibTeX escaped; the "Check it yourself" links are
// well-formed government addresses with their values encoded; a dated link that names another file
// says so. The card's rendering is in tests/browser/openbill.spec.js; the drug pages' in
// tests/site.test.js. The links were opened live for decision 87; no test here goes online.
//
// A named product can leave NADAC in any week: its checks are then noted and skipped (decision 55).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readData } from '../tools/site.mjs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, defaultQuantity, partDNameContext, multipleNumber } from '../src/core/rules.js';
import { citeNumber, asofView, bibtexEscape, bibtexKey, queryValue, nadacQueryUrl, fdaNdcUrl, partDRowUrl, datedLink, CANNOT_KEYS } from '../src/core/cite.js';
import { nadacFileDate } from '../src/core/counter.js';
import { say, SLOTS, EXTREME_HEADLINE, NOT_YOUR_PRICE } from '../src/core/words.js';
import { NADAC_DATASETS, PARTD_API_DATASETS } from '../src/core/sources.js';
import { CITATION, SITE_URL } from '../src/core/config.js';
import { parseHash } from '../src/core/hash.js';
import { formatNdc } from '../src/core/ndc.js';

const { doc } = readData();
const LINKED = linkRows(doc);
const REAL = groupProducts(LINKED);
const byName = new Map(REAL.map((p) => [p.name, p]));
const OPTS = { partDContext: partDNameContext(LINKED), fees: doc.medicaid_dispensing_fees, sources: doc.sources, date: doc.sources.nadac.retrieved_date };
const BUILD = '1dd9031f9303';

const HOUSE_BANNED = Object.freeze(['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx']);
const norm = (t) => String(t).toLowerCase().replace(/[‘’]/g, "'");
const bannedIn = (t) => HOUSE_BANNED.filter((w) => norm(t).includes(w));
// A multiple in words or as a hero value: "12.5 times", "0.86 to 2.8 times", "12.5×".
const MULTIPLE = /\d times\b|×/;

function card(p, qty) {
  const q = qty === undefined ? defaultQuantity(p).qty : qty;
  return summarizeProduct(p.rows, q, OPTS);
}

function stillHere(t, name) {
  if (byName.has(name)) return true;
  t.diagnostic(`${name} is no longer in the NADAC file of ${doc.sources.nadac.as_of_date}; its checks did not run`);
  return false;
}

/** Every word a cite block puts on a card or a page, as text. */
function allText(c) {
  return [c.summary, c.intro, c.quote.text, ...c.can.map((l) => l.text), ...c.cannot.map((l) => l.text), c.link.url, c.link.note, c.footnote, c.apa, c.bibtex, ...c.checks.flatMap((x) => [x.text, x.says])].join('\n');
}

/** A BibTeX entry's braces balance, outside escapes. */
function balanced(bib) {
  let depth = 0;
  for (let i = 0; i < bib.length; i++) {
    if (bib[i] === '\\') {
      i++;
      continue;
    }
    if (bib[i] === '{') depth++;
    if (bib[i] === '}') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** The well-formed government addresses a "Check it yourself" link may have, by kind. */
function checkLink(x, s) {
  const u = new URL(x.href);
  assert.equal(u.protocol, 'https:', x.href);
  assert.equal(u.hash, '', x.href);
  assert.doesNotMatch(x.href, /[\s"<>`\\]/, x.href);
  const q = u.searchParams;
  if (x.kind === 'nadac') {
    assert.equal(u.host, 'data.medicaid.gov');
    assert.match(u.pathname, /^\/api\/1\/datastore\/query\/[0-9a-f-]{36}\/0$/);
    const ndc = q.get('conditions[0][value]');
    assert.equal(q.get('conditions[0][property]'), 'ndc');
    assert.equal(q.get('conditions[1][property]'), 'as_of_date');
    assert.ok(s.ndcs.includes(ndc), `${x.href}: one of the card's NDCs`);
    assert.equal(q.get('conditions[1][value]'), nadacFileDate(s));
    assert.ok(x.text.includes(formatNdc(ndc)));
    assert.doesNotMatch(x.href.split('?')[1], /[[\]]/, 'brackets encoded');
  } else if (x.kind === 'fda') {
    assert.equal(u.host, 'api.fda.gov');
    assert.equal(u.pathname, '/drug/ndc.json');
    assert.match(q.get('search'), /^packaging\.package_ndc:"\d{4,5}-\d{3,4}-\d{1,2}"$/);
    assert.doesNotMatch(x.href.split('?')[1], /[:"]/, 'the colon and quotes are encoded');
  } else if (x.kind === 'partd') {
    assert.equal(u.host, 'data.cms.gov');
    assert.match(u.pathname, /^\/data-api\/v1\/dataset\/[0-9a-f-]{36}\/data$/);
    assert.equal(q.get('filter[Mftr_Name]'), 'Overall');
    assert.ok(q.get('filter[Brnd_Name]') && q.get('filter[Gnrc_Name]'));
    assert.doesNotMatch(x.href.split('?')[1], /[[\]*()!' ,/]/, 'every reserved character in a name is encoded');
    assert.ok(x.says.includes(NOT_YOUR_PRICE));
  } else if (x.kind === 'mfp' || x.kind === 'partb') {
    assert.equal(u.host, 'www.cms.gov');
    assert.equal(u.search, '');
    assert.ok(x.says.includes(NOT_YOUR_PRICE));
  } else assert.fail(`unknown link kind ${x.kind}`);
}

// ---------------------------------------------------------------- the helpers

test('bibtexEscape: & % { } $ # _ ~ ^ \\ and quotes, in one pass; white space as one space', () => {
  assert.equal(bibtexEscape('A & B 2% {x} $5 #2 a_b ~ ^ \\ "q"'), 'A \\& B 2\\% \\{x\\} \\$5 \\#2 a\\_b \\textasciitilde{} \\textasciicircum{} \\textbackslash{} {"}q{"}');
  assert.equal(bibtexEscape('ACETIC ACID 2% EAR SOLUTION'), 'ACETIC ACID 2\\% EAR SOLUTION');
  assert.equal(bibtexEscape('ACETAMINOPHEN-COD #2 TABLET'), 'ACETAMINOPHEN-COD \\#2 TABLET');
  assert.equal(bibtexEscape('  two\n\tlines  '), 'two lines');
  // An escape is never escaped again: the backslash goes first in the same pass.
  assert.equal(bibtexEscape('\\&'), '\\textbackslash{}\\&');
  assert.equal(bibtexKey('ACETIC ACID 2% EAR SOLUTION', '2026-12-02'), 'openbill-acetic-acid-2-ear-solution-2026-12-02');
  assert.match(bibtexKey('#'.repeat(5), 'no date'), /^openbill-drug-undated$/);
});

test('the check links: built from checked parts only, with every value encoded', () => {
  assert.equal(queryValue('Acetic Acid*'), 'Acetic%20Acid%2A');
  assert.equal(queryValue("Avonex (4 Pack)!'"), 'Avonex%20%284%20Pack%29%21%27');
  assert.equal(queryValue('Estradiol/Norethindrone, Acet & Co'), 'Estradiol%2FNorethindrone%2C%20Acet%20%26%20Co');
  const id = NADAC_DATASETS[2026];
  assert.equal(
    nadacQueryUrl(id, '00904736806', '2026-12-02'),
    `https://data.medicaid.gov/api/1/datastore/query/${id}/0?conditions%5B0%5D%5Bproperty%5D=ndc&conditions%5B0%5D%5Bvalue%5D=00904736806&conditions%5B1%5D%5Bproperty%5D=as_of_date&conditions%5B1%5D%5Bvalue%5D=2026-12-02`,
  );
  assert.throws(() => nadacQueryUrl(id, '0904-7368-06', '2026-12-02'), /11-digit/);
  assert.throws(() => nadacQueryUrl(id, '00904736806', '2026-02-30'), /not a date/);
  assert.throws(() => nadacQueryUrl('../../x', '00904736806', '2026-12-02'), /dataset id/);
  assert.equal(fdaNdcUrl('0904-7368-06'), 'https://api.fda.gov/drug/ndc.json?search=packaging.package_ndc%3A%220904-7368-06%22');
  assert.throws(() => fdaNdcUrl('0904-7368-06" OR "1'), /package NDC/);
  const pd = partDRowUrl(PARTD_API_DATASETS[2024], 'Acetic Acid*', 'Acetic Acid');
  assert.equal(new URL(pd).searchParams.get('filter[Brnd_Name]'), 'Acetic Acid*');
  assert.ok(pd.endsWith('filter%5BBrnd_Name%5D=Acetic%20Acid%2A&filter%5BGnrc_Name%5D=Acetic%20Acid&filter%5BMftr_Name%5D=Overall'));
  assert.throws(() => partDRowUrl(PARTD_API_DATASETS[2024], '', 'x'), /brand and a generic/);
});

test('the dataset ids: the data year’s Part D API id is the one the spot checks were verified through; NADAC’s year is the data’s', (t) => {
  const year = String(doc.sources.partd.data_year);
  const id = PARTD_API_DATASETS[year];
  assert.match(id || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, `PARTD_API_DATASETS has data year ${year}: add it from tools/reverify_spotchecks.py's catalog lookup`);
  const checks = JSON.parse(readFileSync(new URL('./spotchecks.json', import.meta.url), 'utf8'));
  const via = (Array.isArray(checks) ? checks : checks.checks || []).map((c) => c.verified_via || '').filter((v) => v.includes('data.cms.gov/data-api'));
  assert.ok(via.length >= 3, 'Part D spot checks read through the data API');
  for (const v of via) assert.ok(v.includes(`/dataset/${id}/data`), v);
  const nadacId = /\/dataset\/([0-9a-f-]{36})$/.exec(doc.sources.nadac.source_url)[1];
  // The fetcher finds each year's file by its title, and citeNumber() takes the held year's id from
  // the record itself, so a new year's file needs no edit here: only its dated links do, once the
  // next year's file replaces it (decision 99).
  const heldYear = doc.sources.nadac.as_of_date.slice(0, 4);
  if (Object.hasOwn(NADAC_DATASETS, heldYear)) assert.equal(NADAC_DATASETS[heldYear], nadacId, `NADAC_DATASETS has the data's ${heldYear} file`);
  else t.diagnostic(`NADAC_DATASETS (src/core/sources.js) has no ${heldYear} yet: add '${heldYear}': '${nadacId}' before the ${Number(heldYear) + 1} file replaces it`);
  assert.ok(Object.keys(NADAC_DATASETS).every((y) => y <= heldYear || y === String(Number(heldYear) + 1)), 'no year far ahead of the data');
  for (const [y, v] of Object.entries(NADAC_DATASETS)) assert.match(`${y} ${v}`, /^20\d\d [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

// ---------------------------------------------------------------- the two cards of the spec

test('ARIPIPRAZOLE 10 MG TABLET × 30: a state and a date in every sentence, the Part D year, the multiple the card shows', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 30);
  const c = citeNumber(s, { build_id: BUILD, page_url: `${SITE_URL}drug/aripiprazole-10-mg-tablet/` });
  const asOf = nadacFileDate(s);
  const [nadac, medicare, compare, sameYear] = c.quote.lines;
  // N5 (decision 95): the card shows the same-year multiple under its own, so the quote carries it too.
  assert.deepEqual(c.quote.lines.map((l) => l.key), ['cite.quote.nadac', 'cite.quote.partd', 'cite.quote.compare', 'cite.quote.same_year']);
  assert.ok(sameYear.text.includes(`${multipleNumber(s.same_year.record.value)} times NADAC in NADAC's file of ${s.same_year.mid_week}`), sameYear.text);
  assert.ok(sameYear.text.endsWith(NOT_YOUR_PRICE), sameYear.text);
  assert.doesNotMatch(sameYear.text, /×/);
  assert.ok(nadac.text.startsWith(`The average invoice price (NADAC) of ${NAME} is `), nadac.text);
  assert.ok(nadac.text.includes(`for 30 tablets (${s.pack.min.state}; CMS NADAC file of ${asOf}, effective ${s.nadac.min.effective_date}).`), nadac.text);
  const year = s.reference.range.min.period.slice(0, 4);
  assert.ok(medicare.text.includes(`in ${year}, one average over every strength and form`), medicare.text);
  assert.ok(sameYear.text.startsWith(`In the same year, ${year}, `), sameYear.text);
  assert.ok(medicare.text.includes(`(${s.reference.range.min.state}; CMS Part D Spending by Drug, published ${s.reference.range.min.as_of_date})`), medicare.text);
  assert.ok(medicare.text.endsWith(NOT_YOUR_PRICE));
  assert.equal(s.compare.form, 'plain');
  assert.ok(compare.text.startsWith(s.compare.lines[0].text), 'the card’s own comparison sentence');
  assert.ok(compare.text.includes(s.compare.words), `the multiple the card shows, ${s.compare.words}`);
  assert.ok(c.can.some((l) => l.key === 'cite.can.compare' && l.text.includes(s.compare.words)));
  assert.deepEqual(
    c.cannot.map((l) => l.key),
    ['cite.cannot.pay', 'cite.cannot.cash', 'cite.cannot.fill.partd', 'cite.cannot.strength', 'cite.cannot.keep', 'cite.cannot.f4'],
  );
  // "spent on your fill", never the retired wording.
  assert.ok(c.cannot.find((l) => l.key === 'cite.cannot.fill.partd').text.includes('This is what Medicare spent on your fill.'));
  // The dated link: the card, its quantity and the NADAC file's date; never an amount.
  assert.equal(c.link.url, `${SITE_URL}#drug=ARIPIPRAZOLE%2010%20MG%20TABLET&qty=30&asof=${asOf}`);
  assert.deepEqual(c.checks.map((x) => x.kind), ['nadac', 'fda', 'partd']);
  for (const x of c.checks) checkLink(x, s);
  assert.equal(c.checks[0].says, `Look for nadac_per_unit ${s.nadac.min.value.toFixed(5)}, pricing_unit EA and effective_date ${s.nadac.min.effective_date}.`);
  assert.ok(c.checks[2].says.startsWith(`Look for Avg_Spnd_Per_Dsg_Unt_Wghtd_${year} ${String(s.reference.range.min.value)}.`), c.checks[2].says);
});

test('ELIQUIS 5 MG TABLET × 60: the negotiated price with its year, "Not compared", no multiple anywhere', (t) => {
  const NAME = 'ELIQUIS 5 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 60);
  if (s.reference.missing || s.reference.kind !== 'mfp') {
    t.diagnostic(`${NAME} has no negotiated price in force on ${OPTS.date} in this data`);
    return;
  }
  const c = citeNumber(s, { build_id: BUILD });
  assert.deepEqual(c.quote.lines.map((l) => l.key), ['cite.quote.nadac', 'cite.quote.mfp', 'cite.quote.not_compared']);
  const mfp = c.quote.lines[1].text;
  const rec = s.reference.range.min;
  assert.ok(mfp.includes(`in ${rec.effective_date.slice(0, 4)} is $${rec.value.toFixed(6)} per tablet`), mfp);
  assert.ok(mfp.includes(`(${rec.state}; CMS negotiated price file of ${rec.as_of_date}, in force from ${rec.effective_date}).`), mfp);
  assert.ok(mfp.endsWith(NOT_YOUR_PRICE));
  assert.equal(c.quote.lines[2].text, `Not compared: ${say('compare.mfp.none')}`);
  assert.doesNotMatch(c.quote.text, MULTIPLE, 'no multiple against a negotiated price');
  assert.doesNotMatch(c.can.map((l) => l.text).join(' '), MULTIPLE);
  assert.ok(c.cannot.some((l) => l.key === 'cite.cannot.multiple'));
  assert.ok(c.cannot.some((l) => l.key === 'cite.cannot.fill.mfp'));
  const m = c.checks.find((x) => x.kind === 'mfp');
  assert.ok(m, 'the negotiated price file’s page');
  assert.equal(m.href, doc.sources.mfp.source_url);
  // The price in force on the data's day: 2026's ($4.145072) through 2026-12-31, then 2027's.
  const [y, mo, da] = rec.effective_date.split('-').map(Number);
  assert.ok(m.says.startsWith(`In the ZIP file's CSV, find NDC-9 00003-0894 with MFP Effective Date ${mo}/${da}/${y}: NDC-9 MFP per Unit Price $${rec.value.toFixed(6)}. `), m.says);
  if (OPTS.date <= '2026-12-31') assert.deepEqual([rec.effective_date, rec.value], ['2026-01-01', 4.145072]);
  for (const x of c.checks) checkLink(x, s);
});

test('the citations: files, effective, as-of and retrieved dates, the build and the DOI; BibTeX escaped and balanced', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 30);
  const page = `${SITE_URL}drug/aripiprazole-10-mg-tablet/`;
  const c = citeNumber(s, { build_id: BUILD, page_url: page });
  const n = s.nadac.min;
  const r = s.reference.range.min;
  for (const text of [c.footnote, c.apa]) {
    for (const part of [n.source_file, n.effective_date, n.as_of_date, n.retrieved_date, r.source_file, r.as_of_date, r.retrieved_date, BUILD, CITATION.doi, c.link.url]) assert.ok(text.includes(part), `${part} in ${text}`);
  }
  assert.ok(c.footnote.startsWith('Destin Jones, “ARIPIPRAZOLE 10 MG TABLET: average invoice price (NADAC) and Medicare figure,” OpenBill version 0.1.0, build 1dd9031f9303, '));
  assert.ok(c.apa.startsWith(`Jones, D. (${n.as_of_date.slice(0, 4)}). ARIPIPRAZOLE 10 MG TABLET: average invoice price (NADAC) and Medicare figure [Data set]. `));
  assert.ok(c.apa.includes(`https://doi.org/${CITATION.doi}`));
  const bib = c.bibtex;
  assert.ok(bib.startsWith(`@misc{openbill-aripiprazole-10-mg-tablet-${n.as_of_date},\n`), bib);
  assert.ok(balanced(bib), bib);
  assert.match(bib, /^ {2}author {7}= \{Jones, Destin\},$/m);
  assert.match(bib, new RegExp(`^ {2}doi {10}= \\{${CITATION.doi.replace(/[.]/g, '\\.')}\\},$`, 'm'));
  assert.match(bib, new RegExp(`^ {2}url {10}= \\{${page.replace(/[./]/g, '\\$&')}\\},$`, 'm'));
  // The dated link's # % & are escaped in the note; the file names' underscores too.
  assert.ok(bib.includes(`openbill/\\#drug=ARIPIPRAZOLE\\%2010\\%20MG\\%20TABLET\\&qty=30\\&asof=${n.as_of_date}`), bib);
  assert.ok(bib.includes(r.source_file.replace(/_/g, '\\_')), bib);
  assert.ok(bib.includes('howpublished = {OpenBill, version 0.1.0, build 1dd9031f9303}'));
  // Without a build id, the citations say so rather than inventing one.
  const none = citeNumber(s, {});
  assert.ok(none.footnote.includes(`build ${say('cite.build.none')}`));
  assert.doesNotMatch(none.bibtex, /^ {2}url /m, 'no drug page, no url field');
});

test('a product whose name carries TeX specials: the title is escaped, the dated link encodes the name', (t) => {
  const p = REAL.find((x) => /[%#&]/.test(x.name));
  if (!p) {
    t.diagnostic('no product name with % # or & in this data');
    return;
  }
  const s = card(p);
  const c = citeNumber(s, { build_id: BUILD });
  assert.ok(balanced(c.bibtex), c.bibtex);
  const title = /^ {2}title {8}= \{\{(.*)\}\},$/m.exec(c.bibtex)[1];
  assert.equal(title, bibtexEscape(say('cite.title', { name: p.name }, s.reference.missing ? 1 : 0)));
  assert.doesNotMatch(title.replace(/\\[%#&$_{}]|\\textasciitilde\{\}|\\textasciicircum\{\}|\\textbackslash\{\}|\{"\}/g, ''), /[%#&$_~^\\"]/, title);
  assert.equal(parseHash(c.link.url.slice(SITE_URL.length)).drug, p.name, 'the dated link opens the same card');
});

// ---------------------------------------------------------------- every product

test('every product: a state and a date, no multiple the card does not show, the honesty line, no banned phrase, links well-formed', () => {
  const seen = { plain: 0, extreme: 0, mfp: 0, name_wide: 0, partb: 0, links: 0, placeholder: 0, fill: 0, same_year: 0, extreme_same_year: 0 };
  for (const p of REAL) {
    const s = card(p);
    const c = citeNumber(s, { build_id: BUILD });
    const first = c.quote.lines[0].text;
    assert.match(first, /\((filed|published|derived|estimated); CMS NADAC file of 20\d\d-\d\d-\d\d, effective 20\d\d-\d\d-\d\d/, `${p.name}: ${first}`);
    const form = s.compare.form;
    if (form === 'plain') seen.plain += 1;
    // N5 (decision 95): the same-year multiple is quoted where the card shows it (plain and
    // time_gap), as the card's own number; any other multiple outside the plain form is not shown.
    // On the extreme form it is not quoted: the sentence before says OpenBill gives no multiple to
    // cite, and the same doubt about units holds for it (decision 99).
    const sameLines = c.quote.lines.filter((l) => l.key === 'cite.quote.same_year');
    if (s.same_year && !s.same_year.missing && form === 'extreme') {
      seen.extreme_same_year += 1;
      assert.equal(sameLines.length, 0, `${p.name}: no same-year line on an extreme card's quote`);
      assert.doesNotMatch(c.quote.text, MULTIPLE, `${p.name}: "gives no multiple" and none after it`);
      assert.ok(!c.quote.lines.some((l) => l.key.startsWith('cite.quote.same_year')), p.name);
    } else if (s.same_year && !s.same_year.missing) {
      seen.same_year += 1;
      assert.ok(['plain', 'time_gap'].includes(form), `${p.name}: same year on ${form}`);
      assert.equal(sameLines.length, 1, `${p.name}: one same-year line`);
      assert.ok(sameLines[0].text.includes(`${multipleNumber(s.same_year.record.value)} times NADAC`), `${p.name}: the card's same-year multiple`);
      assert.ok(sameLines[0].text.endsWith(NOT_YOUR_PRICE), `${p.name}: Medicare's price is not your price.`);
    } else assert.equal(sameLines.length, 0, `${p.name}: no same-year line when the card shows none`);
    if (form !== 'plain') {
      const rest = c.quote.lines.filter((l) => l.key !== 'cite.quote.same_year').map((l) => l.text).join(' ');
      assert.doesNotMatch(rest + c.can.map((l) => l.text).join(' '), MULTIPLE, `${p.name} (${form}): no multiple`);
    }
    if (form === 'extreme') {
      seen.extreme += 1;
      assert.ok(c.quote.text.includes(`${EXTREME_HEADLINE}.`), `${p.name}: the extreme headline`);
    }
    if (!s.reference.missing) {
      assert.ok(c.quote.text.includes(NOT_YOUR_PRICE), `${p.name}: Medicare's price is not your price.`);
      assert.ok(c.can.some((l) => l.text.includes(NOT_YOUR_PRICE)), `${p.name}: in "You can say" too`);
      if (s.reference.kind === 'mfp') {
        seen.mfp += 1;
        assert.doesNotMatch(c.quote.text, MULTIPLE);
      }
      if (s.reference.kind === 'part_b') seen.partb += 1;
    } else {
      assert.ok(c.quote.text.includes(s.reference.reason), `${p.name}: why there is no Medicare figure`);
      assert.doesNotMatch(c.quote.text, /Medicare's price is not your price/, `${p.name}: no Medicare figure, no line about one`);
    }
    if (form === 'name_wide') seen.name_wide += 1;
    if (s.quantity.placeholder) {
      seen.placeholder += 1;
      assert.doesNotMatch(c.link.url, /[&]qty=/, `${p.name}: a placeholder quantity stays out of the dated link`);
    }
    // Medicaid's average fill (decision 94) is not the reader's amount either: no total for it is
    // quoted, it stays out of the link, and the quote says why it compares nothing.
    if (s.quantity.start === 'fill') {
      seen.fill += 1;
      assert.doesNotMatch(c.link.url, /[&]qty=/, `${p.name}: the fill stays out of the dated link`);
      assert.ok(form !== 'plain' && form !== 'extreme', `${p.name}: ${form}, never a multiple at the fill`);
      if (form === 'fill') assert.ok(c.quote.text.includes(say('qty.fill.held')), `${p.name}: why it is not compared`);
      assert.doesNotMatch(c.quote.lines[0].text, / for \d/, `${p.name}: no total at the fill`);
    }
    // F4 is never quoted as a figure, and never a multiple. (The one sentence about the fill above
    // names Medicaid too; it is not the estimate.)
    assert.doesNotMatch(c.quote.text.split(say('qty.fill.held')).join(''), /Medicaid/, `${p.name}: the estimate is not quoted`);
    assert.deepEqual(bannedIn(allText(c)), [], p.name);
    assert.ok(balanced(c.bibtex), `${p.name}: ${c.bibtex}`);
    assert.doesNotMatch(c.link.url, /paid=/);
    assert.equal(parseHash(c.link.url.slice(SITE_URL.length)).asof, nadacFileDate(s));
    for (const x of c.checks) {
      checkLink(x, s);
      seen.links += 1;
    }
  }
  for (const [k, v] of Object.entries(seen)) assert.ok(v > 0, `${k}: ${JSON.stringify(seen)}`);
});

// ---------------------------------------------------------------- the dated link

test('asofView: the file this page holds; another file, with both dates and that file’s record; not a date', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 30);
  const held = nadacFileDate(s);
  assert.equal(asofView(s, null), null);
  assert.equal(asofView(s, ''), null);
  const same = asofView(s, held);
  assert.equal(same.kind, 'same');
  assert.deepEqual(same.lines.map((l) => l.text), [say('cite.asof.same', { asof: held })]);
  assert.equal(same.link, null);

  // A week earlier, in the same year: both dates, "We don't know yet", that file's row.
  const before = new Date(Date.parse(`${held}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
  const v = asofView(s, before);
  assert.equal(v.kind, 'differs');
  assert.deepEqual(v.lines.map((l) => l.text), [say('cite.asof.differs', { asof: before, held }), "We don't know yet what this file said."]);
  const u = new URL(v.link.href);
  assert.equal(u.host, 'data.medicaid.gov');
  assert.equal(u.searchParams.get('conditions[1][value]'), before);
  assert.ok(s.ndcs.includes(u.searchParams.get('conditions[0][value]')));
  assert.ok(u.pathname.includes(before.slice(0, 4) === held.slice(0, 4) ? NADAC_DATASETS[held.slice(0, 4)] : NADAC_DATASETS[before.slice(0, 4)]));

  // Another year: that year's dataset; a year with none: the data's own dataset page.
  const old = asofView(s, '2024-12-04');
  assert.ok(old.link.href.includes(`/query/${NADAC_DATASETS[2024]}/0?`), old.link.href);
  const far = asofView(s, '2019-01-02');
  assert.equal(far.link.href, s.nadac.min.source_url);
  assert.equal(far.link.text, say('cite.asof.link.none'));
  assert.ok(far.lines.some((l) => l.text === say('cite.asof.unknown')));

  // Not a date: left out, and the text shown back is cut short.
  const bad = asofView(s, `x${'y'.repeat(200)}`);
  assert.equal(bad.kind, 'bad');
  assert.equal(bad.asof, null);
  assert.ok(bad.lines[0].text.length <= SLOTS['cite.asof.bad'].max, bad.lines[0].text);
  assert.equal(asofView(s, '2026-02-30').kind, 'bad', 'not a real date');
});

test('the dated link round-trips through the address, and never carries an amount', (t) => {
  const NAME = 'ELIQUIS 5 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 60);
  const url = datedLink(s);
  assert.ok(url.startsWith(SITE_URL));
  const h = parseHash(url.slice(SITE_URL.length));
  assert.deepEqual({ drug: h.drug, qty: h.qty, paid: h.paid, ndc: h.ndc, asof: h.asof }, { drug: NAME, qty: '60', paid: null, ndc: null, asof: nadacFileDate(s) });
});

test('"You cannot say": CANNOT_KEYS is every cite.cannot claim, each a quoted claim and its reason with no placeholder', () => {
  const slots = Object.keys(SLOTS).filter((k) => /^cite\.cannot\./.test(k) && !['cite.cannot.intro', 'cite.cannot.why'].includes(k));
  assert.deepEqual([...CANNOT_KEYS].sort(), slots.sort(), 'methodology.html lists every claim a card can list');
  for (const k of CANNOT_KEYS) {
    // No placeholder, so methodology.html and a drug page's link give the reason as the card words it.
    const text = say(k);
    assert.match(text, /^<strong>“[^”]+”<\/strong> \S/, k);
    assert.deepEqual(bannedIn(text), [], k);
  }
  // Every claim a card lists is one of them, in this order.
  const seen = new Set();
  for (const p of REAL) {
    const at = citeNumber(card(p, undefined)).cannot.map((l) => CANNOT_KEYS.indexOf(l.key));
    assert.ok(at.every((i, j) => i >= 0 && (j === 0 || i > at[j - 1])), `${p.name}: ${at}`);
    for (const i of at) seen.add(CANNOT_KEYS[i]);
  }
  assert.ok(seen.size >= 8, [...seen].join(', '));
});

// ---- The final stage 3 review (decision 89)

test('a negotiated price the file ends: "You can say" gives its last day, so the sentence never outlives the price', (t) => {
  let through = 0;
  for (const p of REAL) {
    const s = card(p, undefined);
    if (!s.reference || s.reference.missing || s.reference.kind !== 'mfp') continue;
    const c = citeNumber(s);
    const can = c.can.find((l) => l.key.startsWith('cite.can.mfp'));
    assert.ok(can, p.name);
    const ends = s.per_ndc.filter((x) => s.reference.ndcs.includes(x.ndc)).map((x) => x.c.status.price && x.c.status.price.end_date).filter(Boolean).sort();
    if (ends.length) {
      through += 1;
      assert.equal(can.key, 'cite.can.mfp.through', p.name);
      assert.ok(can.text.includes(` through ${ends[0]}. `), `${p.name}: ${can.text}`);
    } else assert.equal(can.key, 'cite.can.mfp', p.name);
    assert.ok(can.text.endsWith(NOT_YOUR_PRICE), p.name);
  }
  const inForce = (x) => x.effective_date <= OPTS.date && x.end_date && x.end_date >= OPTS.date;
  const some = REAL.some((p) => p.rows.some((r) => r.mfp && r.mfp.prices.some((x) => x.unit_price && inForce(x))));
  if (some) assert.ok(through > 0, `${through} negotiated prices with an end date`);
  const NAME = 'ENTRESTO 24 MG-26 MG TABLET';
  if (!stillHere(t, NAME)) return;
  if (OPTS.date > '2026-12-31') {
    t.diagnostic(`${NAME}'s last negotiated price ended on 2026-12-31, before this data's day (${OPTS.date})`);
    assert.notEqual(card(byName.get(NAME), undefined).reference.kind, 'mfp', 'a price that ended is not in force');
    return;
  }
  const s = card(byName.get(NAME), undefined);
  assert.equal(s.mfp.ends, true, `${NAME} leaves the program after this price`);
  const can = citeNumber(s).can.find((l) => l.key.startsWith('cite.can.mfp'));
  assert.match(can.text, /^Medicare's negotiated price for ENTRESTO 24 MG-26 MG TABLET is \$[\d.]+ per tablet from \d{4}-\d{2}-\d{2} through 2026-12-31\. /);
});

test('"This is a cash price": a claim about OpenBill’s own files only (decision 89)', () => {
  const text = say('cite.cannot.cash');
  assert.equal(text, '<strong>“This is a cash price.”</strong> None of these figures is one: none of the files OpenBill uses publishes cash prices.');
  assert.doesNotMatch(text, /No government file/);
});

test('a time-gap card lists "cannot say" for a multiple; the checks write values as their files do', (t) => {
  const gap = REAL.find((p) => {
    const s = card(p, undefined);
    return s.compare && s.compare.form === 'time_gap' && s.reference && !s.reference.missing;
  });
  if (gap) assert.ok(citeNumber(card(gap, undefined)).cannot.some((l) => l.key === 'cite.cannot.multiple'), gap.name);
  else t.diagnostic('no time-gap card with a Medicare figure on this data');
  // NADAC's datastore writes five decimals, trailing zeros kept: 0.29470, never 0.2947.
  const zero = REAL.find((p) => {
    const v = card(p, undefined).nadac.min.value;
    return Math.round(v * 1e5) % 10 === 0 && Math.round(v * 1e5) % 100 !== 0;
  });
  const s0 = card(zero, undefined);
  const nadacCheck = citeNumber(s0).checks.find((x) => x.kind === 'nadac' && x.says.includes(s0.nadac.min.value.toFixed(5)));
  assert.ok(nadacCheck, `${zero.name}: ${s0.nadac.min.value.toFixed(5)}`);
  // The negotiated price file groups thousands: "$8,979.645026".
  const big = REAL.find((p) => {
    const s = card(p, undefined);
    return s.reference && s.reference.kind === 'mfp' && s.reference.range.min.value >= 1000;
  });
  if (!big) {
    t.diagnostic('no negotiated price of $1,000 or more on this data');
    return;
  }
  const sb = card(big, undefined);
  const mfpCheck = citeNumber(sb).checks.find((x) => x.kind === 'mfp');
  assert.ok(mfpCheck, big.name);
  assert.match(mfpCheck.says, /\$\d{1,3}(,\d{3})+\.\d{6}\b/, mfpCheck.says);
});

test('a page address or build id that is not one of ours is left out of the citation, never written into BibTeX', (t) => {
  const NAME = 'ARIPIPRAZOLE 10 MG TABLET';
  if (!stillHere(t, NAME)) return;
  const s = card(byName.get(NAME), 30);
  for (const page_url of ['javascript:alert(1)}, title = {x', 'https://example.org/a}b', 'http://destinjones.github.io/openbill/', 'https://x/{y}']) {
    const c = citeNumber(s, { page_url, build_id: 'x}, note = {y' });
    assert.doesNotMatch(c.bibtex, /^\s+url\s+=/m, page_url);
    assert.ok(c.bibtex.includes(say('cite.build.none')), page_url);
    assert.ok(c.footnote.includes(say('cite.build.none')), page_url);
    assert.ok(balanced(c.bibtex), page_url);
  }
  const ok = citeNumber(s, { page_url: 'https://destinjones.github.io/openbill/drugs/aripiprazole-10-mg-tablet/', build_id: BUILD });
  assert.match(ok.bibtex, /^ {2}url {10}= \{https:\/\/destinjones\.github\.io\/openbill\/drugs\/aripiprazole-10-mg-tablet\/\}/m);
  assert.ok(ok.bibtex.includes(BUILD));
});

// M3's fixtures (decision 89): four branches the shipped data does not reach. A plain comparison the
// card does not show is not quoted as a multiple (X4); a fee estimate held back has no "cannot" line
// about it (X6); a Part D figure with more than three name pairs gives three checks (X9); a long
// name gives a BibTeX key of at most 60 letters (X10). Each summary is a real card's, changed in one
// field.
test('fixtures: a comparison not shown, a held estimate, many Part D names and a long name', () => {
  const plain = REAL.find((p) => /^[A-Z]/.test(p.name) && card(p).compare.form === 'plain' && card(p).compare.shown && !card(p).medicaid_fee.missing && !card(p).medicaid_fee.held);
  assert.ok(plain, 'a card with a plain comparison and a fee estimate');
  const s = card(plain);
  const keys = (c) => c.quote.lines.map((l) => l.key);
  assert.ok(keys(citeNumber(s, { build_id: BUILD })).includes('cite.quote.compare'));
  const hidden = { ...s, compare: { ...s.compare, shown: false } };
  const h = citeNumber(hidden, { build_id: BUILD });
  assert.ok(!keys(h).includes('cite.quote.compare'), 'a multiple the card does not show is not quoted');
  assert.ok(citeNumber(s, { build_id: BUILD }).cannot.some((l) => l.key === 'cite.cannot.f4'));
  const held = { ...s, medicaid_fee: { ...s.medicaid_fee, held: true } };
  assert.ok(!citeNumber(held, { build_id: BUILD }).cannot.some((l) => l.key === 'cite.cannot.f4'), 'no estimate shown, nothing to say it is not');

  const partD = REAL.find((p) => p.rows.length >= 4 && p.rows.every((r) => r.part_d && r.part_d.avg_per_unit) && card(p).reference.kind === 'part_d');
  assert.ok(partD, 'a Part D card with four or more NDCs');
  const many = { name: partD.name, rows: partD.rows.map((r, i) => ({ ...r, part_d: { ...r.part_d, brand_name: `BRAND ${i}`, generic_name: `GENERIC ${i}` } })) };
  const checks = citeNumber(card(many), { build_id: BUILD }).checks.filter((x) => x.kind === 'partd');
  assert.equal(checks.length, 3);

  const key = bibtexKey(`${'LONGNAME '.repeat(10)}10 MG TABLET`, '2026-12-02');
  const slug = key.slice('openbill-'.length, -'-2026-12-02'.length);
  assert.ok(slug.length <= 60, slug);
  assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'no hyphen at either end');
});
