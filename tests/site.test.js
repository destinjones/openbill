// The static site (tools/site.mjs, src/build/drugpage.js): a sample of about 40 real products,
// chosen from data/drugs.json to cover every case a page can be in, plus the showcase, is built
// into a temporary folder without preview images, and every page is checked against the core:
// its numbers, their states and source lines, its prose, its metadata, its JSON-LD and its links.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSite, readData, slugCollisions, missingAnchors, parseArgs, prepareOut, siteDates, gitLastmod, appBuildId, webManifest, ROOT, MARKER } from '../tools/site.mjs';
import { SITE_CSP, PAGES_REWRITTEN, SHOWCASE, METHODOLOGY_ANCHORS, SITEMAP_CLASS_MIN, TITLE_TARGET, TITLE_GENERIC_MAX, META_MAX, OG_IMAGE_TYPE, NDC_OPEN_LIMIT, sitemapXml, letterOf, renderOgHtml, renderDrugPage, ogImagePath, linkedAnchors, provTexts, appHash, addHash } from '../src/build/drugpage.js';
import { pageShingles, measure, summarize } from '../src/build/uniqueness.js';
import { siteSlugs, slugify } from '../src/core/slug.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, defaultQuantity, partDNameContext, formatSpreadMultiple, paidLadder, productWeeklyMove, SINCE_JANUARY_FACTOR } from '../src/core/rules.js';
import { HONESTY, EXTREME_HEADLINE, NOT_YOUR_PRICE, say, strongParts } from '../src/core/words.js';
import { citeNumber } from '../src/core/cite.js';
import { listView } from '../src/core/list.js';
import { parseHash } from '../src/core/hash.js';
import { formatMoney, formatUnitPrice } from '../src/core/money.js';
import { siblings, classStanding, SIBLING_LIMIT, genericOption, cmpNatural } from '../src/core/related.js';
import { esc } from '../src/core/esc.js';
import { SITE_URL, OFFLINE_WORKER, MANIFEST_FILE, FAVICON } from '../src/core/config.js';
import { isInsulin, insulinView, INSULIN_LINE } from '../src/core/help.js';
import { ldProblems } from './schemaorg.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'drugs.v3.sample.json');

// ---------------------------------------------------------------- the sample

const { doc } = readData();
const rows = linkRows(doc);
const products = groupProducts(rows);
const context = partDNameContext(rows);
const summaries = new Map();
function sum(p) {
  // The options drugFacts() (src/build/drugpage.js) gives it: the fee table for F4 (mcd-25), and the
  // sources; and a static page keeps its start, never Medicaid's average fill, which it shows as a
  // second total (decision 94), so fill: false and fillStart: false.
  if (!summaries.has(p.name)) summaries.set(p.name, summarizeProduct(p.rows, defaultQuantity(p, { fill: false }).qty, { partDContext: context, fees: doc.medicaid_dispensing_fees, sources: doc.sources, fillStart: false }));
  return summaries.get(p.name);
}

const miss = (x) => !x || x.missing === true;
const CASES = [
  ['Part D reference, ordinary spread', (p, s) => !miss(s.reference) && s.reference.kind === 'part_d' && !miss(s.spread) && !s.spread.extreme, 3],
  // Stage 2 labels every comparison estimated (method.rule.compare), so no Part B multiple is
  // derived any more; the case it covered, Part B beside its own extreme gap, is held instead.
  ['Part B, extreme multiple', (p, s) => s.compare.kind === 'part_b' && s.compare.form === 'extreme', 1],
  ['Part B, estimated spread', (p, s) => !miss(s.spread) && s.spread.kind === 'part_b' && s.spread.state === 'estimated' && !s.spread.extreme],
  ['Part D with Part B too (alternate)', (p, s) => !miss(s.reference) && s.reference.alternate],
  ['no Medicare reference', (p, s) => miss(s.reference)],
  ['extreme high spread', (p, s) => !miss(s.spread) && s.spread.extreme && s.spread.range.max.value >= 20],
  ['extreme low spread', (p, s) => !miss(s.spread) && s.spread.extreme && s.spread.range.min.value <= 0.2],
  ['every NDC carried forward', (p, s) => s.counts.carried_forward > 0 && s.counts.carried_forward === s.counts.rows],
  ['some NDCs carried forward', (p, s) => s.counts.carried_forward > 0 && s.counts.carried_forward < s.counts.rows],
  ['OTC', (p, s) => s.otc === true],
  ['OTC on some NDCs only', (p, s) => s.otc === null, 1],
  ['priced per EA, an oral solid by its NADAC name (no FDA listing)', (p, s) => s.unit === 'EA' && s.default_quantity.form.oral_solid && s.default_quantity.form.basis === 'name', 1],
  ['priced per EA, not an oral solid: starts at 1 of a named unit', (p, s) => s.unit === 'EA' && !s.default_quantity.form.oral_solid && s.default_quantity.form.one !== 'unit (EA)', 1],
  ['priced per EA, not an oral solid: starts at 1 unit (EA)', (p, s) => s.unit === 'EA' && !s.default_quantity.form.oral_solid && s.default_quantity.form.one === 'unit (EA)' && s.default_quantity.form.basis === 'fda', 1],
  ['priced per EA, the form undecided', (p, s) => s.unit === 'EA' && s.default_quantity.form.basis === 'none', 1],
  ['priced per ML, one package', (p, s) => s.unit === 'ML' && s.default_quantity.qty !== 1],
  ['priced per ML, starts at 1', (p, s) => s.unit === 'ML' && s.default_quantity.qty === 1],
  ['priced per GM', (p, s) => s.unit === 'GM'],
  ['NDCs priced in different units', (p, s) => s.unit === null],
  ['several NDCs at different prices', (p, s) => !s.nadac.same && s.nadac.units.length === 1],
  ['one NDC', (p, s) => s.counts.rows === 1, 1],
  ['brand with a generic sibling', (p, s) => s.rate_classes.includes('B') && siblings(p, products).some((q) => q.rows.some((r) => r.rate_class === 'G'))],
  ['generic NADAC on a brand row', (p, s) => s.generic_nadac !== null, 1],
  ['no FDA identity', (p, s) => s.counts.with_identity === 0],
  // One NDC without it, so the singular of W22 ("the other does not") is on a page in the sample.
  ['some NDCs without the Medicare figure', (p, s) => !miss(s.reference) && s.reference.without.length === 1, 1],
  ['name with characters to escape', (p) => /[&'"()%/]/.test(p.name), 1],
];

const sample = new Map(); // name → cases
// A product can leave NADAC in any week, and that must not turn these tests red: a named product
// that has left is noted, and its own checks do not run (decision 55).
const inData = new Set(products.map((p) => p.name));
function add(name, why) {
  if (!inData.has(name)) return;
  if (!sample.has(name)) sample.set(name, []);
  sample.get(name).push(why);
}
const stillHere = (t, name) => {
  if (pages.has(name)) return true;
  t.diagnostic(`${name} has left the data, so its check did not run`);
  return false;
};
const uncovered = [];
for (const [why, pred, n = 2] of CASES) {
  let k = 0;
  for (const p of products) {
    if (k >= n) break;
    // A product not picked yet, so the sample spreads across as many products as it can.
    if (!sample.has(p.name) && pred(p, sum(p))) {
      add(p.name, why);
      k += 1;
    }
  }
  if (k === 0) uncovered.push(why);
}
add(SHOWCASE.drug, 'showcase');
add('ELIQUIS 5 MG TABLET', 'the contract’s example row');
// Products the phase 2 review named, pinned so their fixes stay fixed.
const PINNED = {
  'MICONAZOLE 7 CREAM': 'shares a slug with MICONAZOLE-7 CREAM (decision 46)',
  'MICONAZOLE-7 CREAM': 'shares a slug with MICONAZOLE 7 CREAM (decision 46)',
  'AMBIEN CR 12.5 MG TABLET': 'H1: no immediate-release generic named',
  'GRALISE ER 600 MG TABLET': 'H1: only the extended-release generic named',
  'BASAGLAR 100 UNIT/ML KWIKPEN': 'H1: no other-concentration insulin named; decision 79: an insulin glargine (LANTUS’s class) carries Medicare’s insulin line',
  'ABILIFY 10 MG TABLET': 'H1: the exact generic is named',
  'AMOXICILLIN 500 MG CAPSULE': 'H2: Part D has a row with its name',
  'AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK)': 'H8/SEO-4: a kit priced per EA',
  'BUPRENORPHINE 8 MG TABLET SL': 'decision 49: a sublingual tablet starts at 30, and the page says why',
  // TACLONEX 0.005%-0.064% SUSPENSION held this case until it left NADAC; its check then ran on nothing.
  'ESTRACE 0.01% CREAM': 'decision 49: a shipping case starts at one inner unit',
  'ALL DAY RELIEF 220 MG CAPLET': 'SEO-7: the NADAC name lacks the generic name',
  'PNV-SELECT TABLET': 'SEO-7: a twenty-ingredient generic name stays out of the title',
  'MOUNJARO 5 MG/0.5 ML PEN': 'decision 79: a GIP agonist is not an insulin and has no insulin line',
  // Decision 95: the price moved too much to compare, the same-year check about 0.99 times, a since-January line.
  'TRESIBA FLEXTOUCH 100 UNIT/ML': 'decision 95: Not compared for time, the same-year check, since January',
  // Decision 84: the generic row's class B, and a class C page whose sibling FDA's names match is
  // not named. ABILIFY and GRALISE above hold class A, ELIQUIS and BASAGLAR class C.
  'ADVAIR 250-50 DISKUS': 'decision 84: class B, CMS’s figure for a generic with no link',
  'ARMOUR THYROID 30 MG TABLET': 'decision 84: class C; a sibling FDA’s names match is not named',
};
for (const [n, why] of Object.entries(PINNED)) add(n, why);
const collisions = slugCollisions(products.map((p) => p.name));
for (const [, list] of collisions) for (const n of list) add(n, 'shares a slug with another product (decision 46)');
// The comparison's stage 2 forms (summarizeProduct().compare.form), none of which shows a multiple.
// A product already in the sample covers a form when it has it (ELIQUIS 5 MG TABLET a negotiated
// price, AVONEX a placeholder start); otherwise the first product not picked yet joins.
const byName = new Map(products.map((p) => [p.name, p]));
// NADAC's yearly file starts again in January with one week, so a price that has moved since January,
// or too much to compare, may not be in the data for months. Those forms are needed on a real page only
// once the file holds 30 weeks; tests/time.test.js and tests/rules.test.js cover them on fixtures (decision 99).
const FULL_ENOUGH = doc.sources.nadac.history.weeks.length >= 30;
const NEEDS_WEEKS = new Set();
const needsWeeks = (why) => {
  NEEDS_WEEKS.add(why);
  return why;
};
const FORMS = [
  ['one Part D average across the name, not compared (FX-05)', (p, s) => s.compare.form === 'name_wide'],
  [needsWeeks('the NADAC price moved too much to compare (FX-04)'), (p, s) => s.compare.form === 'time_gap'],
  ['a Medicare negotiated price, not compared', (p, s) => s.compare.form === 'mfp'],
  ['a placeholder start: not compared, F4 held (FX-01)', (p, s) => s.compare.form === 'placeholder' && s.medicaid_fee.held],
  // Decision 95: price over time.
  ['the same-year check (decision 95)', (p, s) => !miss(s.same_year)],
  ['the same-year check, "We don\'t know yet" (decision 95)', (p, s) => Boolean(s.same_year) && miss(s.same_year)],
  ['the same-year check leads the comparison (decision 95)', (p, s) => Boolean(s.compare.lead)],
  [needsWeeks('a since-January line (decision 95)'), (p, s) => Boolean(s.since_january)],
  [needsWeeks('every week of the year, drawn and listed (decision 95)'), (p) => productWeeklyMove(p.rows, doc.sources.nadac.history.weeks.length) >= SINCE_JANUARY_FACTOR],
];
for (const [why, pred] of FORMS) {
  let found = [...sample.keys()].find((name) => pred(byName.get(name), sum(byName.get(name))));
  if (!found) {
    const p = products.find((x) => !sample.has(x.name) && pred(x, sum(x)));
    if (p) found = p.name;
  }
  if (found) add(found, why);
  else if (FULL_ENOUGH || !NEEDS_WEEKS.has(why)) uncovered.push(why);
}

let tmp;
let site;
const pages = new Map(); // name → { rel, html }

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openbill-site-'));
  site = await buildSite({
    out: path.join(tmp, 'site'),
    only: [...sample.keys()],
    og: false,
    // The committed methodology.html may lag a rule until `node build.js` runs; the anchors the pages
    // link to are checked against the rules methodology.html is generated from instead (below).
    checkAnchors: false,
    log: () => {},
  });
  for (const name of sample.keys()) {
    const rel = `drug/${site.model.slugs.get(name)}/index.html`;
    pages.set(name, { rel, html: fs.readFileSync(path.join(site.out, rel), 'utf8') });
  }
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

function unesc(s) {
  return String(s)
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#96;/g, '`')
    .replace(/&amp;/g, '&');
}

function textOf(fragment) {
  return unesc(String(fragment).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function meta(html, attr, key) {
  const re = new RegExp(`<meta ${attr}="${key}" content="([^"]*)">`);
  const m = re.exec(html);
  return m ? unesc(m[1]) : null;
}

/** The text of the element carrying data-figure="key", or null. A multiple is drawn with ×,
 * hidden from screen readers (aria-hidden), which hear its words instead. */
function figure(html, key) {
  const m = new RegExp(`<span class="[^"]*" data-figure="${key}"(?: aria-hidden="true")?>([^<]*)</span>`).exec(html);
  return m ? unesc(m[1]) : null;
}

const UNKNOWN = say('value.unknown');
// The phrases the stage 2 brief bans from every page, matched with either apostrophe.
const BANNED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
const bannedIn = (text) => {
  const t = String(text).toLowerCase().replace(/[’‘]/g, "'");
  return BANNED.filter((b) => t.includes(b));
};

/** The section of the card that holds a figure: from its <section> to the next </section>. */
function figureSection(html, key) {
  const at = html.indexOf(`data-figure="${key}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf('<section', at);
  return html.slice(start, html.indexOf('</section>', at));
}

function chipAfter(section) {
  const m = /<span class="chip chip-([a-z]+)">/.exec(section);
  return m ? m[1] : null;
}

function rangeText(min, max, same, fmt) {
  const a = fmt(min.value);
  const b = fmt(max.value);
  return same || a === b ? a : `${a} – ${b}`;
}

function sectionText(html, id) {
  const at = html.indexOf(`id="${id}"`);
  assert.ok(at >= 0, `no section ${id}`);
  return textOf(html.slice(at, html.indexOf('</section>', at)).replace(/^[^>]*>/, ''));
}

function sentences(text) {
  return (String(text).match(/[.!?](?=\s|$)/g) || []).length;
}

function jsonLd(html) {
  const blocks = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  return blocks;
}

function hrefs(html) {
  return [...html.matchAll(/<(?:a|link)\s[^>]*href="([^"]*)"/g)].map((m) => unesc(m[1]));
}

// The ids of the committed methodology.html, which `node build.js --check` keeps current in CI.
const METHODOLOGY_IDS = new Set([...fs.readFileSync(path.join(ROOT, 'methodology.html'), 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

const knownDrugSlugs = () => new Set(site.model.slugs.values());
const knownClassSlugs = () => new Set(site.model.classSlugs.values());

/** A link resolves to a file in the built site, or is a well-formed link to a page of the full site. */
function checkLink(fromRel, href) {
  if (href === FAVICON) return; // <link rel="icon">: the site's icon, inline (SITE-03, decision 97)
  // The help page's phone numbers (decision 79): a US number or the 711 relay, nothing else.
  if (href.startsWith('tel:')) {
    assert.equal(fromRel, 'help/index.html', `${fromRel}: a phone link off the help page`);
    assert.match(href, /^tel:(?:\+1\d{10}|711)$/, `${fromRel}: phone link ${href}`);
    return;
  }
  if (/^https:\/\//.test(href)) {
    assert.doesNotThrow(() => new URL(href), `${fromRel}: bad URL ${href}`);
    return;
  }
  assert.ok(!/^(javascript|data|http):/i.test(href), `${fromRel}: unsafe link ${href}`);
  const [pathPart, frag] = href.split('#');
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), pathPart));
  assert.ok(!target.startsWith('..'), `${fromRel}: ${href} leaves the site`);
  const file = target.endsWith('/') || target === '.' ? `${target === '.' ? '' : target}index.html` : target;
  if (frag !== undefined && file === 'methodology.html') assert.ok(METHODOLOGY_ANCHORS.includes(frag) || METHODOLOGY_IDS.has(frag), `${fromRel}: methodology.html has no #${frag}`);
  if (frag !== undefined && file === 'index.html') assert.match(frag, /^drug=[^&]+&qty=\d+(\.\d+)?$/, `${fromRel}: app link ${href}`);
  if (fs.existsSync(path.join(site.out, file))) return;
  const m = /^(drug|class)\/([a-z0-9-]+)\/index\.html$/.exec(file);
  assert.ok(m, `${fromRel}: ${href} resolves to ${file}, which is not in the site`);
  assert.ok((m[1] === 'drug' ? knownDrugSlugs() : knownClassSlugs()).has(m[2]), `${fromRel}: ${href} names no known ${m[1]}`);
}

// ---------------------------------------------------------------- tests

// J21 (decision 90): the page's offline helper and its manifest, at the site's root, where the page
// asks for them; the app itself is still the built page, byte for byte.
test('the site has sw.js and manifest.webmanifest at its root, and the app byte for byte', () => {
  const at = (rel) => fs.readFileSync(path.join(site.out, rel));
  assert.ok(at(OFFLINE_WORKER).equals(fs.readFileSync(path.join(ROOT, 'src/site/sw.js'))), 'sw.js is src/site/sw.js');
  assert.equal(at(MANIFEST_FILE).toString('utf8'), webManifest());
  const app = fs.readFileSync(path.join(ROOT, 'openbill.html'));
  for (const rel of ['index.html', 'openbill.html']) assert.ok(at(rel).equals(app), `${rel} is openbill.html`);
  // The page names the worker and the manifest by the same names, and its CSP allows them from the site only.
  const html = app.toString('utf8');
  assert.match(html, /worker-src &#39;self&#39;; manifest-src &#39;self&#39;/);
  assert.ok(html.includes(`'${OFFLINE_WORKER}'`) || html.includes(`"${OFFLINE_WORKER}"`), 'the page names sw.js');
  assert.ok(html.includes(`'${MANIFEST_FILE}'`) || html.includes(`"${MANIFEST_FILE}"`), 'the page names the manifest');
});

test('the sample covers every case', () => {
  assert.deepEqual(uncovered, [], `no product in data/drugs.json for: ${uncovered.join(', ')}`);
  // 62 since decision 84 pinned two pages for the generic row (60 before); 64 since decision 95
  // pinned TRESIBA FLEXTOUCH 100 UNIT/ML and its forms may add one.
  assert.ok(sample.size >= 35 && sample.size <= 64, `sample has ${sample.size} products`);
  assert.equal(site.pages.drug, sample.size);
});

test('every drug page: CSP meta, no script but one JSON-LD block, no inline style or handlers', () => {
  for (const [name, { rel, html }] of pages) {
    assert.ok(html.startsWith('<!doctype html>\n<html lang="en">'), rel);
    assert.equal(meta(html, 'http-equiv', 'Content-Security-Policy'), SITE_CSP, `${rel}: CSP`);
    const scripts = jsonLd(html);
    assert.equal(scripts.length, 1, `${rel}: one <script>`);
    assert.equal(scripts[0][1], ' type="application/ld+json"', `${rel}: the only script is JSON-LD data`);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${rel}: event handler attribute`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${rel}: style attribute`);
    assert.doesNotMatch(html, /<style|javascript:/i, `${rel}: inline style or javascript: URL`);
    assert.match(html, /<link rel="stylesheet" href="\.\.\/\.\.\/assets\/site\.css">/, rel);
    assert.ok(html.includes(`<h1 class="page-title">${esc(name)}</h1>`), `${rel}: the name, escaped`);
  }
});

test('every drug page: unique title and description from its own numbers, canonical, og and twitter tags', () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const [name, { rel, html }] of pages) {
    const title = unesc(/<title>([^<]*)<\/title>/.exec(html)[1]);
    const description = meta(html, 'name', 'description');
    assert.ok(title.includes(name), `${rel}: title names the product`);
    assert.ok(description.includes(name), `${rel}: description names the product`);
    assert.ok(!titles.has(title), `${rel}: duplicate title`);
    assert.ok(!descriptions.has(description), `${rel}: duplicate description`);
    titles.add(title);
    descriptions.add(description);
    const s = sum(site.model.byName.get(name));
    const f = site.model.facts.get(name);
    const ph = miss(s.pack) ? null : rangeText(s.pack.min, s.pack.max, s.pack.same, formatMoney);
    // SEO-4, decision 48: the card's own pack total, for the quantity the card starts at, worded as
    // stage 2 does (static.title, static.title.range, static.meta.*): "$3.56 average invoice price
    // for 30 tablets". On a placeholder start (FX-01) the title gives the price per unit
    // (static.title.unit), since 1 of it is not a package.
    if (ph) {
      const v = s.quantity.vars;
      const alt = meta(html, 'property', 'og:image:alt');
      assert.equal(f.pharmacy.text, ph, `${rel}: the card's own pack total`);
      if (s.quantity.placeholder) assert.ok(title.includes(` average invoice price per ${s.unit_words.word}`) && title.includes(formatUnitPrice(s.nadac.min.value)), `${rel}: a placeholder's title gives the price per unit: ${title}`);
      else assert.ok(title.includes(`: ${ph.replace(' – ', ' to ')} average invoice price for ${v.qty} ${v.unit_plural}`), `${rel}: title carries the pack total ${ph} for ${v.qty} ${v.unit_plural}: ${title}`);
      assert.ok(description.includes(`${ph} average invoice price for ${f.qtyText}`), `${rel}: description carries the pack total ${ph} for ${f.qtyText}: ${description}`);
      const kicker = /<p class="card-kicker">([^<]*)<\/p>/.exec(html)[1];
      assert.ok(alt.startsWith(`${name}, ${unesc(kicker).replace(/^F/, 'f')}: average invoice price (NADAC) ${ph}, ${f.pharmacy.state}; `), `${rel}: alt text carries the kicker and the pack total: ${alt}`);
    }
    // No summary carries the F4 estimate as a price, nor any banned phrase.
    assert.deepEqual(bannedIn(`${title} ${description} ${meta(html, 'property', 'og:image:alt')}`), [], rel);
    if (s.unit === 'EA') {
      // Stage 2 (FX-02): a package FDA lists, as one, is the start; else 30 for an oral solid
      // (the stated rule) and a placeholder 1 for anything else.
      const want = { rule30: 30, placeholder: 1, package: s.default_quantity.qty }[s.quantity.start];
      assert.equal(f.qty, want, `${rel}: starting quantity (${s.quantity.start})`);
      if (s.quantity.start === 'rule30') assert.ok(s.default_quantity.form.oral_solid, `${rel}: 30 only for an oral solid`);
      if (s.quantity.start === 'package') assert.ok(title.includes(`for ${s.quantity.vars.qty} ${s.quantity.vars.unit_plural}`), `${rel}: the package's own count in the title`);
      assert.ok(!/for 30 (kits|units \(EA\)|patches|syringes|pens|vials)/.test(title + description), `${rel}: never 30 of something that is not an oral solid`);
    }
    // SEO-6: the site name only when the title still fits.
    if (title.endsWith(' | OpenBill')) assert.ok(title.length <= TITLE_TARGET, `${rel}: ${title.length} characters`);
    // H4: a summary that shows the Medicare figure says that it is not your price, then names the
    // figure with its year (static.meta.partd, .partb, .mfp). The figure's sentence is the one
    // dropped to keep the description within META_MAX, and only when even the shortest form with it
    // would not fit.
    if (!miss(s.reference)) {
      const m = f.medicare;
      assert.ok(description.includes(NOT_YOUR_PRICE), `${rel}: description says not your price`);
      assert.ok(meta(html, 'property', 'og:image:alt').includes(NOT_YOUR_PRICE), `${rel}: alt text says not your price`);
      const tail = m.kind === 'part_d' ? `Part D ${m.year} gross cost: ${m.text}.` : m.kind === 'part_b' ? `Part B payment limit: ${m.text}.` : `${m.year} negotiated price: ${m.text}.`;
      const head = f.pharmacy.kind === 'pack' ? `${name}: ${f.pharmacy.text} average invoice price for ${f.qtyText} (NADAC).` : `${name}: average invoice price ${f.pharmacy.text} (NADAC).`;
      if (`${head} ${NOT_YOUR_PRICE} ${tail}`.length <= META_MAX) assert.ok(description.endsWith(` ${NOT_YOUR_PRICE} ${tail}`), `${rel}: the Medicare figure with its year: ${description}`);
      else assert.ok(description.endsWith(NOT_YOUR_PRICE), `${rel}: too long for the figure, so the required line ends it: ${description}`);
      if (m.kind === 'part_d') assert.ok(!/Part D [^.]*\bpaid\b/.test(description), `${rel}: Part D's figure is a gross cost, not a payment`);
    }
    const slug = site.model.slugs.get(name);
    const canonical = `${SITE_URL}drug/${slug}/`;
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`), `${rel}: canonical`);
    assert.equal(meta(html, 'property', 'og:url'), canonical);
    assert.equal(meta(html, 'property', 'og:image'), `${SITE_URL}og/${slug}.png`);
    assert.equal(meta(html, 'property', 'og:image:type'), 'image/png');
    assert.equal(meta(html, 'name', 'twitter:image'), `${SITE_URL}og/${slug}.png`);
    assert.equal(ogImagePath(slug), `og/${slug}.png`);
    assert.equal(meta(html, 'name', 'twitter:card'), 'summary_large_image');
    assert.equal(meta(html, 'property', 'og:title'), title);
    assert.ok(meta(html, 'property', 'og:image:alt'), `${rel}: og:image:alt`);
  }
});

test('every figure: the number core computes, its state chip, and a source line (or the reason it is unknown)', () => {
  for (const [name, { rel, html }] of pages) {
    const s = sum(site.model.byName.get(name));
    // The average invoice price (NADAC)
    const ph = figureSection(html, 'pharmacy');
    assert.ok(ph.includes(`<h2 id="fig-ph" class="fig-label">${esc(say('label.nadac'))}</h2>`), `${rel}: the NADAC label`);
    if (miss(s.pack)) assert.ok(figure(html, 'pharmacy').startsWith(formatUnitPrice(s.nadac_by_unit[0].range.min.value)), `${rel}: per-unit price`);
    else assert.equal(figure(html, 'pharmacy'), rangeText(s.pack.min, s.pack.max, s.pack.same, formatMoney), `${rel}: pharmacy`);
    assert.equal(chipAfter(ph), miss(s.pack) || s.pack.min.state !== s.pack.max.state ? s.nadac.state : s.pack.min.state, `${rel}: pharmacy chip`);
    assert.match(html, /data-prov="pharmacy">CMS NADAC · nadac-[^<]+\.csv · eff\. \d{4}-\d{2}-\d{2}/, `${rel}: pharmacy source line`);
    // Medicare
    const md = figureSection(html, 'medicare');
    if (miss(s.reference)) {
      assert.equal(figure(html, 'medicare'), UNKNOWN, `${rel}: medicare unknown`);
      // FX-11: one reason, never a list of them.
      assert.equal((md.match(/<p class="why">[^<]{20,}<\/p>/g) || []).length, 1, `${rel}: one reason Medicare is unknown`);
      assert.ok(md.includes(`<h2 id="fig-md" class="fig-label">${esc(say('label.medicare_missing'))}</h2>`), `${rel}: the unknown figure's label`);
      assert.ok(!md.includes(NOT_YOUR_PRICE), `${rel}: no Medicare figure, no required line beside it`);
    } else {
      const refPack = miss(s.reference.pack) ? null : s.reference.pack;
      if (refPack) assert.equal(figure(html, 'medicare'), rangeText(refPack.min, refPack.max, refPack.same, formatMoney), `${rel}: medicare`);
      else assert.ok(figure(html, 'medicare').startsWith(formatUnitPrice(s.reference.range.min.value)), `${rel}: medicare per unit`);
      assert.equal(chipAfter(md), s.reference.range.state, `${rel}: medicare chip`);
      // The figure under its one name, with its year (FX-06), from core.
      const label = textOf(/<h2 id="fig-md" class="fig-label">([^<]*)<\/h2>/.exec(md)[1]);
      assert.ok([s.reference.label, s.reference.label_unit].includes(label), `${rel}: the Medicare label ${label}`);
      assert.match(md, /data-prov="medicare">(Medicare Part D|Medicare Part B|CMS Medicare negotiated price file|OpenBill calculation) · /, `${rel}: medicare source line`);
      assert.ok(md.includes('<strong>Medicare&#39;s price is not your price.</strong>'), `${rel}: not your price, next to the figure`);
    }
    // How the two compare (s.compare): a multiple only on the plain and extreme forms, always
    // estimated, heard as words; every other form says "Not compared" and why, with no multiple.
    const c = s.compare;
    // The same-year check sits inside this section with its own chip and source line (decision 95);
    // it is checked on its own below, so the comparison's own value is read without it.
    const spAll = figureSection(html, 'spread');
    const sp = spAll.replace(/<div class="same-year"[\s\S]*?<\/div>\n/, '');
    assert.ok(sp.includes(`<h2 id="fig-sp" class="fig-label">${esc(say('static.h2.compare'))}</h2>`), `${rel}: the comparison's label`);
    assert.equal(figure(html, 'spread'), c.hero, `${rel}: the comparison's value`);
    if (c.shown) {
      const [lo, hi] = [formatSpreadMultiple(c.multiple.min.value), formatSpreadMultiple(c.multiple.max.value)];
      assert.equal(c.hero, c.multiple.same || lo === hi ? lo : `${lo} to ${hi}`, `${rel}: the multiple is core's ratio`);
      assert.ok(sp.includes(`aria-hidden="true">${esc(c.hero)}</span><span class="visually-hidden">${esc(c.words)}</span>`), `${rel}: the multiple is heard in words`);
      assert.doesNotMatch(c.words, /×/, `${rel}: "times", never ×`);
      assert.equal(chipAfter(sp), 'estimated', `${rel}: the multiple is estimated`);
      assert.equal(c.multiple.state, 'estimated');
      assert.match(sp, /data-prov="spread">OpenBill calculation · /, `${rel}: the multiple's source line`);
      // F2: wherever the Medicare figure is the higher, the card says no file shows who keeps the difference.
      // Part B has its own line (stage 2 review F-F): Part B pays the provider, with no plan or PBM.
      if (c.form === 'plain' && c.multiple.max.value >= 1.05) assert.ok(c.lines.some((l) => l.key === (c.kind === 'part_b' ? 'compare.f2.partb' : 'compare.f2')), `${rel}: the who-keeps line`);
      if (c.kind === 'part_b') assert.doesNotMatch(sp, /pharmacy benefit manager|the plan or its/, `${rel}: no Part D party on a Part B card`);
    } else {
      assert.equal(c.hero, 'Not compared', `${rel}: not compared`);
      assert.equal(chipAfter(sp), null, `${rel}: no chip on a comparison not made`);
      assert.doesNotMatch(sp, /\d×|data-prov="spread"/, `${rel}: no multiple and no calculation`);
      assert.ok(c.lines.length >= 1, `${rel}: it says why it is not compared`);
    }
    if (c.form === 'extreme') assert.equal(c.headline, EXTREME_HEADLINE, `${rel}: the extreme-gap headline`);
    if (!c.headline && c.lead) assert.ok(sp.includes(`<p class="spread-sentence spread-headline" data-line="${c.lead.key}">${esc(c.lead.text)}</p>`), `${rel}: the same-year lead`);
    if (c.headline) assert.ok(sp.includes(`<p class="spread-sentence spread-headline">${esc(c.headline)}</p>`), `${rel}: the headline`);
    // Every line is core's, with its key, in core's order.
    let at = -1;
    for (const l of c.lines) {
      const i = sp.indexOf(`data-line="${l.key}">${esc(l.text)}</p>`);
      assert.ok(i > at, `${rel}: the comparison line ${l.key}, in order`);
      at = i;
    }
    // F4, NADAC + the median Medicaid fee: always estimated, never compared, held on a placeholder.
    const f4 = s.medicaid_fee;
    const cp = figureSection(html, 'f4');
    assert.ok(cp.includes(`<h2 id="fig-f4" class="fig-label">${esc(say('label.f4'))}</h2>`), `${rel}: the F4 label`);
    if (miss(f4) || f4.held) {
      assert.equal(figure(html, 'f4'), UNKNOWN, `${rel}: F4 unknown`);
      assert.equal((cp.match(/<p class="why">[^<]{20,}<\/p>/g) || []).length, 1, `${rel}: why F4 is unknown`);
      if (f4.held) assert.ok(cp.includes(`<p class="why">${esc(f4.held_line)}</p>`), `${rel}: F4 held on a placeholder`);
    } else {
      assert.equal(figure(html, 'f4'), rangeText(f4.min, f4.max, f4.same, formatMoney), `${rel}: F4`);
      assert.equal(chipAfter(cp), 'estimated', `${rel}: F4 is estimated`);
      assert.ok(cp.includes(`<p class="arith mono">${esc(f4.formula)}</p>`), `${rel}: F4's formula`);
      assert.ok(cp.includes(esc(say('note.f4.hero'))), `${rel}: F4's note`);
      assert.match(cp, /data-prov="f4">OpenBill calculation · nadac-[^<]+ \+ medicaid-/, `${rel}: F4's source line`);
      assert.ok(cp.includes(`<p class="prov mono" data-prov="f4-fees">${esc(say('fresh.fees'))}</p>`), `${rel}: the fee table's date`);
      // By hand: the pack total plus the one fee, to the cent (mcd-25).
      if (!miss(s.pack)) assert.equal(Math.round(f4.min.value * 100), Math.round(s.pack.min.value * 100) + Math.round(f4.fee.value * 100), `${rel}: F4 = pack + fee`);
    }
    assert.doesNotMatch(cp, /×|\btimes\b/, `${rel}: nothing is compared with F4`);
    // The card's order: the two figures, the comparison, then F4 (decision 70).
    const order = ['pharmacy', 'medicare', 'spread', 'f4'].map((k) => html.indexOf(`data-figure="${k}"`));
    assert.deepEqual([...order].sort((a, b) => a - b), order, `${rel}: figures in order`);
    // Every figure that shows a number has a source line; every unknown one says why.
    for (const key of ['pharmacy', 'medicare', 'f4']) {
      const section = figureSection(html, key);
      if (figure(html, key) === UNKNOWN) assert.match(section, /<p class="why">/, `${rel}: ${key} reason`);
      else assert.ok(section.includes(`data-prov="${key}"`), `${rel}: ${key} source line`);
    }
  }
});

// N1 (decision 84): a brand's page opens its card with the generic row, as the interactive card does,
// with a plain link to the generic's page and no script; the questions name a generic only when the
// row links it; the generic-gap multiple sits with the pharmacy prose, derived, with its source line.
test('the generic row: the first thing in a brand’s card, core’s figure and words, a plain link, no script', () => {
  const seen = { linked: 0, filed: 0, none: 0, none_row: 0 };
  for (const [name, { rel, html }] of pages) {
    const p = site.model.byName.get(name);
    const f = site.model.facts.get(name);
    const g = genericOption(p, siblings(p, site.model.products), f.qty, { vars: f.s.quantity.vars, words: f.s.unit_words, placeholder: f.placeholder });
    const card = html.slice(html.indexOf('<section class="card"'));
    const at = card.indexOf('data-generic=');
    const ask = sectionText(html, 'h-ask');
    if (!g) {
      seen.none_row += 1;
      assert.equal(at, -1, `${rel}: a generic or a biologic has no generic row`);
      assert.doesNotMatch(ask, /Is a generic version available/, rel);
      continue;
    }
    seen[g.kind] += 1;
    assert.ok(at > 0 && at < card.indexOf('class="card-kicker"'), `${rel}: the row comes first in the card, under the title`);
    if (g.kind === 'none') {
      assert.ok(card.includes(`<p class="generic generic-none" data-generic="none">${esc(g.text)}</p>`), `${rel}: class C`);
      assert.match(g.text, /^The NADAC file of \d{4}-\d{2}-\d{2} lists no corresponding generic for this product\. That does not prove none exists\.$/);
      assert.doesNotMatch(ask, /Is a generic version available/, `${rel}: no sibling named without CMS's figure`);
      continue;
    }
    const row = new RegExp(`<div class="generic generic-${g.kind}" data-generic="${g.kind}">([\\s\\S]*?)</div>`).exec(card);
    assert.ok(row, `${rel}: the row`);
    const body = row[1];
    assert.ok(body.includes(`<span class="generic-figure">${esc(g.figure)}</span> <span class="chip chip-${g.state}">`), `${rel}: core's figure and its chip`);
    assert.ok(body.includes(`<p class="generic-ask">${esc(say('generic.ask'))}</p>`), `${rel}: do not switch on your own`);
    assert.match(body, /data-prov="generic">CMS NADAC · nadac-[^<]+\.csv · eff\. /, `${rel}: the figure's source line`);
    if (g.lower_line) assert.ok(body.includes(esc(g.lower_line)), `${rel}: the brand is lower`);
    assert.doesNotMatch(body, /<script|\son[a-z]+=/i, rel);
    const plain = textOf(body).toLowerCase();
    for (const w of ['same medicine', 'equivalent', 'interchangeable', 'switch to', 'cheaper option']) assert.ok(!plain.includes(w), `${rel}: ${w}`);
    assert.doesNotMatch(plain, /\bsave\b/, rel);
    if (g.kind === 'linked') {
      const href = `../../drug/${site.model.slugs.get(g.sibling.name)}/`;
      assert.ok(body.includes(`<a href="${href}" class="generic-link"><span class="generic-lead">${esc(g.lead)}</span>`), `${rel}: one plain link to ${g.sibling.name}'s page`);
      assert.ok(ask.includes(`by FDA: ${g.sibling.name}.`), `${rel}: the questions name the linked generic`);
    } else {
      assert.doesNotMatch(body, /<a\b/, `${rel}: class B links nothing`);
      assert.ok(body.includes(esc(g.why)), `${rel}: why there is no link`);
      assert.doesNotMatch(ask, /Is a generic version available/, rel);
    }
    const pharmacy = html.slice(html.indexOf('id="h-pharmacy"'), html.indexOf('id="h-medicare"'));
    if (g.gap) {
      assert.ok(pharmacy.includes(`<p class="generic-gap">${esc(g.gap_line)} <span class="chip chip-derived">`), `${rel}: the generic-gap multiple, derived`);
      assert.match(pharmacy, /data-prov="generic-gap">OpenBill calculation · nadac-[^<]+ · NADAC eff\. [^<]+ · Corresponding generic NADAC eff\. /, `${rel}: its source line, each input's own date`);
    } else assert.doesNotMatch(pharmacy, /data-prov="generic-gap"/, rel);
    assert.ok(pharmacy.includes('methodology.html#generic-gap'), `${rel}: how the row is chosen`);
  }
  for (const k of ['linked', 'filed', 'none', 'none_row']) assert.ok(seen[k] > 0, `the sample has a page with ${k}`);
});

test('the pharmacy arithmetic says "the NDCs differ" once at most: core writes it, the page does not add it again', () => {
  let ranged = 0;
  for (const [name, { rel, html }] of pages) {
    const s = sum(site.model.byName.get(name));
    const ph = figureSection(html, 'pharmacy');
    const notes = (ph.match(/NDCs differ\)/g) || []).length;
    assert.ok(notes <= 1, `${rel}: the NDCs-differ note ${notes} times`);
    if (!miss(s.pack) && !s.pack.same && !s.nadac.same) {
      ranged += 1;
      assert.equal(notes, 1, `${rel}: a range of prices says why, once`);
    }
  }
  assert.ok(ranged > 0, 'the sample holds a product priced in a range');
});

// Stage 2 review S2C-06: the questions to ask come from the n2.q.* slots, not the page's own copies
// (one had drifted to "through my insurance" on every page). N2 (decision 85): they are core's
// askAtCounter(), the interactive card's own list, numbered, right after the card.
test('every drug page asks the questions in the spec’s words', () => {
  const cash = say('n2.q.cash', { qty_phrase: '\u0000' }).split('\u0000');
  const medicareQ = [say('n2.q.partd.average'), say('n2.q.partb'), say('n2.q.partd')].map(esc);
  for (const [name, { rel, html }] of pages) {
    const ask = html.slice(html.indexOf('<ol class="ask">'), html.indexOf('</ol>', html.indexOf('<ol class="ask">')));
    assert.ok(ask.length > 0, `${rel}: the questions`);
    const first = ask.match(/<li>([^]*?)<\/li>/)[1];
    assert.ok(first === esc(say('n2.q.cash.placeholder')) || (first.startsWith(esc(cash[0])) && first.endsWith(esc(cash[1]))), `${rel}: ${first}`);
    assert.doesNotMatch(ask, /through my insurance/, rel);
    const s = site.model.facts.get(name).s;
    const kind = miss(s.reference) ? null : s.reference.kind;
    if (kind === 'mfp') assert.match(ask, /This drug has a Medicare negotiated price for \d{4}\. If you have Medicare Part D, is my cost sharing based on it\?/, rel);
    else if (kind) assert.ok(medicareQ.some((q) => ask.includes(q)), `${rel}: the Medicare question`);
    // Without a Medicare figure, only an insulin's $35 question names Medicare (help.js isInsulin).
    else assert.doesNotMatch(ask.replace(esc(say('n2.q.insulin')), ''), /Medicare/, `${rel}: no Medicare question without a Medicare figure`);
    // Directly after the card, in the counter's own words; no button, since the page runs no script.
    const cardEnd = html.indexOf('</section>', html.indexOf('<p class="card-cta">'));
    const next = html.slice(cardEnd + '</section>'.length).trimStart();
    assert.ok(next.startsWith('<section class="prose ask-section" aria-labelledby="h-ask">'), `${rel}: the questions follow the card`);
    assert.doesNotMatch(ask, /<button/, rel);
    // How the questions are chosen: methodology.html#what-to-ask (decision 85).
    assert.ok(next.slice(0, next.indexOf('</section>')).includes('methodology.html#what-to-ask">How the questions are chosen</a>'), `${rel}: the rule's link`);
  }
});

// N8 (decision 87): "Use this number", closed after the questions: citeNumber()'s sentences, claims,
// citations and "Check it yourself" links as plain text and links, naming openbill.html's build.
// No button and nothing that runs. What every page would say alike is a link (decision 52): the
// claims "You cannot say" without their reasons, and no NADAC definition.
test('every drug page: "Use this number" is core’s citeNumber() as plain text and links, closed, with no button or script', () => {
  const build = appBuildId(fs.readFileSync(path.join(site.out, 'openbill.html'), 'utf8'));
  assert.equal(site.model.buildId, build, 'the build of the app the site carries');
  let medicare = 0;
  let checks = 0;
  for (const [name, { rel, html }] of pages) {
    const f = site.model.facts.get(name);
    const x = citeNumber(f.s, { build_id: build, page_url: `${SITE_URL}${f.path}` });
    const at = html.indexOf('<details class="cite" id="use-this-number">');
    assert.ok(at > html.indexOf('id="h-ask"') && html.indexOf('id="h-ask"') > 0, `${rel}: closed, after the questions`);
    const block = html.slice(at, html.indexOf('</details>', at) + '</details>'.length);
    const text = textOf(block);
    assert.doesNotMatch(block, /<button|<script|<form|<input|<textarea|\son[a-z]+\s*=|\sopen[\s>]/i, `${rel}: nothing to press and nothing that runs`);
    assert.ok(block.includes(`<summary><h2 id="h-cite">${esc(say('cite.summary'))}</h2></summary>`), `${rel}: its heading`);
    for (const l of x.quote.lines) assert.ok(block.includes(`<p>${esc(l.text)}</p>`), `${rel}: ${l.key}`);
    for (const l of x.can) assert.equal(block.includes(`<li>${esc(l.text)}</li>`), l.key !== 'note.nadac.full', `${rel}: ${l.key}`);
    for (const l of x.cannot) {
      const parts = strongParts(l.text);
      assert.ok(block.includes(`<li><strong>${esc(parts[0].text)}</strong></li>`), `${rel}: the claim ${l.key}`);
      assert.ok(!text.includes(parts[1].text.trim()), `${rel}: ${l.key}'s reason is a link`);
    }
    assert.ok(block.includes('<a href="../../methodology.html#use-this-number">Why each of these cannot be said</a>'), `${rel}: the reasons`);
    for (const part of [x.link.url, x.link.note, x.footnote, x.apa]) assert.ok(block.includes(`>${esc(part)}</p>`), `${rel}: ${part.slice(0, 40)}`);
    assert.ok(block.includes(`<pre class="cite-text cite-bibtex">${esc(x.bibtex)}</pre>`), `${rel}: BibTeX`);
    assert.ok(x.footnote.includes(`build ${build}`) && x.bibtex.includes(`url          = {${SITE_URL}${f.path}}`), `${rel}: the build and the page`);
    for (const c of x.checks) {
      assert.ok(block.includes(`<li><a href="${esc(c.href)}" rel="noopener">${esc(c.text)}</a> <span class="cite-says">${esc(c.says)}</span></li>`), `${rel}: ${c.kind}`);
      checkLink(rel, c.href);
      checks += 1;
    }
    if (!miss(f.s.reference)) {
      medicare += 1;
      assert.ok(text.includes(NOT_YOUR_PRICE), `${rel}: a Medicare figure, and Medicare's price is not your price`);
    }
    assert.deepEqual(bannedIn(text), [], rel);
  }
  assert.ok(medicare > 0 && checks > pages.size, `${medicare} with a Medicare figure, ${checks} links`);
});

// N3 (decision 88): a plain 44px "Add to my list" link to the app with #add=<name>&qty=<n>, and the
// page on paper: a one-medicine sheet outside <main>, the row the list prints, with the two blank
// columns. The page runs no script for either. Decision 90: an amount on a list is the reader's,
// so a stand-in start goes with no amount (#add=<name>), and the sheet calls it a stand-in.
test('every drug page: "Add to my list" links to the app with the page’s drug and amount, and prints a sheet with blank columns', () => {
  let medicare = 0;
  let standins = 0;
  const cols = ['Medicine', 'Amount', 'Average invoice price (NADAC)', 'Medicare figure', 'Cash price they quote', "My plan's copay"];
  for (const [name, { rel, html }] of pages) {
    const f = site.model.facts.get(name);
    const href = `../../${addHash(name, f.placeholder ? null : f.qty)}`;
    assert.ok(html.includes(`<p class="card-cta card-add"><a href="${esc(href)}" class="button">${esc(say('list.add'))}</a></p>`), `${rel}: the link`);
    // The app reads it as this drug at this amount, or, for a stand-in, at its card's start.
    const h = parseHash(href.slice('../../'.length));
    assert.deepEqual({ ...h }, { kind: 'add', add: name, qty: f.placeholder ? null : String(f.qty) }, rel);
    const end = html.indexOf('</main>');
    const at = html.indexOf('<div class="print-sheet">');
    assert.ok(end > 0 && at > end && at < html.indexOf('<footer class="site-footer">'), `${rel}: the sheet, after <main>`);
    const sheet = html.slice(at, html.indexOf('</div>', at));
    assert.doesNotMatch(sheet, /<script|<form|<input|\son[a-z]+\s*=/i, rel);
    assert.deepEqual([...sheet.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]), cols.map((c) => esc(c)), `${rel}: the columns`);
    assert.equal((sheet.match(/<td class="list-blank"><\/td>/g) || []).length, 2, `${rel}: two blank columns`);
    const v = listView([{ name, qty: f.placeholder ? null : String(f.qty) }], { find: () => f.product, summarize: () => f.s, asOf: doc.sources.nadac.as_of_date, buildId: site.model.buildId });
    const r = v.rows[0];
    assert.equal(Boolean(r.standin), Boolean(f.placeholder && r.nadac.total), `${rel}: a stand-in amount is said to be one`);
    if (r.standin) {
      standins += 1;
      assert.ok(sheet.includes(esc(say('list.qty.standin'))), `${rel}: the sheet says the amount is a stand-in`);
    }
    assert.ok(sheet.includes(`<th scope="row">${esc(name)}</th>`), rel);
    assert.ok(sheet.includes(`<span class="mono">${esc(r.nadac.text)}</span> <span class="chip chip-${r.nadac.state}">`), `${rel}: the average invoice price`);
    assert.ok(sheet.includes(esc(r.medicare.label)) && sheet.includes(esc(r.medicare.text)), `${rel}: Medicare's figure`);
    assert.ok(sheet.includes(esc(say('list.sheet.note'))), rel);
    assert.ok(sheet.includes(esc(v.build)), `${rel}: the build`);
    assert.equal(sheet.includes(NOT_YOUR_PRICE.replace("'", '&#39;')), !miss(f.s.reference), `${rel}: Medicare's price is not your price, with a Medicare figure`);
    if (!miss(f.s.reference)) medicare += 1;
    assert.deepEqual(bannedIn(textOf(sheet)), [], rel);
  }
  assert.ok(medicare > 0, `${medicare} sheets with a Medicare figure`);
  assert.ok(standins > 0, `${standins} sheets at a stand-in amount`);
  // On paper only: hidden on screen, shown in print in place of the page's prose.
  const css = fs.readFileSync(path.join(site.out, 'assets', 'site.css'), 'utf8');
  assert.match(css, /\.print-sheet \{\s*display: none;/);
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /\.print-sheet \{\s*display: block;/);
  assert.match(print, /main > :not\(\.page-title\)/);
  assert.match(print, /@page list-sheet \{\s*size: letter;/);
  // FX-17 (decision 97): on paper, every static page leaves off the links that only move around the site.
  assert.match(print, /^\s*\.skip,\s*\.crumbs,\s*\.letters,\s*\.jump,\s*\.footer-links \{\s*display: none;/m);
});

// N2 (decision 85): the card's ladder without the reader's row, core's rows in core's order, and a
// 44px link to the interactive card at the same quantity, where the reader's number joins them. On
// a placeholder there are no rows (FX-01), only the link. The page runs no script for any of it.
test('every drug page: the ladder without the reader’s row, and "Check a price you were told" to the card', () => {
  const seen = { ladder: 0, held: 0, generic: 0, medicare: 0 };
  for (const [name, { rel, html }] of pages) {
    const p = site.model.byName.get(name);
    const f = site.model.facts.get(name);
    const g = genericOption(p, siblings(p, site.model.products), f.qty, { vars: f.s.quantity.vars, words: f.s.unit_words, placeholder: f.placeholder });
    const L = paidLadder(null, f.s, g);
    const card = html.slice(html.indexOf('<section class="card"'), html.indexOf('<p class="card-cta">'));
    const href = esc(`../../${appHash(name, f.qty)}`);
    assert.ok(card.includes(`<p class="ladder-cta"><a href="${href}" class="button">${esc(say('n2.static_link'))}</a></p>`), `${rel}: the link to check a price`);
    assert.doesNotMatch(card, /your number|chip-yours|paid=/, `${rel}: no reader's row, no amount`);
    assert.doesNotMatch(card, /<script|\son[a-z]+=/i, rel);
    if (L.held) {
      seen.held += 1;
      assert.doesNotMatch(card, /class="ladder"/, `${rel}: no rows on a placeholder`);
      continue;
    }
    seen.ladder += 1;
    const ladder = card.slice(card.indexOf('<section class="ladder"'));
    assert.ok(ladder.includes(`<h2 id="h-ladder" class="fig-label">${esc(L.title.text)}</h2>`), rel);
    assert.deepEqual([...ladder.matchAll(/<li class="ladder-row" data-row="(\w+)">/g)].map((m) => m[1]), L.rows.map((r) => r.id), rel);
    for (const r of L.rows) assert.ok(ladder.includes(`<span class="ladder-label">${esc(r.label)}</span> <span class="ladder-value">${esc(r.text)}</span> <span class="chip chip-${r.state}">`), `${rel}: ${r.id}`);
    for (const m of L.missing) assert.ok(ladder.includes(esc(m.text)), `${rel}: ${m.id} missing`);
    if (L.rows.some((r) => r.id === 'generic')) seen.generic += 1;
    if (L.rows.some((r) => r.id === 'medicare')) {
      seen.medicare += 1;
      assert.ok(ladder.includes(esc(NOT_YOUR_PRICE)), `${rel}: the Medicare row says it is not your price`);
    }
    // Each row is a figure the card gives above with its source line; the key says so (decision 85).
    assert.ok(ladder.includes(`<p class="prov ladder-prov">${esc(say('n2.static.sources'))}</p>`), `${rel}: the sources, keyed to the card`);
    const above = card.slice(0, card.indexOf('<section class="ladder"'));
    const PROV_KEY = { generic: 'generic', nadac: 'pharmacy', f4: 'f4', medicare: 'medicare' };
    for (const r of L.rows) {
      assert.ok(r.records.length > 0, `${rel}: ${r.id} has a source`);
      // The F4 row names the fee table among its inputs; the card gives that table on a line of its own.
      if (r.id === 'f4') assert.ok(above.includes(`<p class="prov mono" data-prov="f4-fees">${esc(say('fresh.fees'))}</p>`), `${rel}: the fee table`);
      for (const line of provTexts(r.records, r.id === 'f4' ? f.f4.inputs : r.inputs || [])) assert.ok(above.includes(`<p class="prov mono" data-prov="${PROV_KEY[r.id]}">${esc(line)}</p>`), `${rel}: ${r.id}: ${line}`);
    }
  }
  assert.ok(seen.ladder > 0 && seen.held > 0 && seen.generic > 0 && seen.medicare > 0, JSON.stringify(seen));
});

test('every drug page: prose generated from its data; shared explanations are links, not paragraphs (decision 52)', () => {
  const openings = new Set();
  const honesty = (id) => HONESTY.find((h) => h.id === id).text;
  for (const [name, { rel, html }] of pages) {
    const s = sum(site.model.byName.get(name));
    const what = sectionText(html, 'h-what');
    const pharmacy = sectionText(html, 'h-pharmacy');
    const medicare = sectionText(html, 'h-medicare');
    const ask = sectionText(html, 'h-ask');
    const text = textOf(html);
    assert.ok(sentences(what) >= 3, `${rel}: what it is (${what})`);
    assert.ok(sentences(pharmacy) >= 2, `${rel}: the average invoice price`);
    assert.ok(sentences(medicare) >= 1, `${rel}: what Medicare's files show`);
    assert.ok(sentences(ask) >= 2, `${rel}: what to ask`);
    assert.ok(what.includes(name), `${rel}: what it is names the product`);
    assert.ok(ask.includes('not medical advice'), `${rel}: the counter questions say they are not medical advice`);
    assert.ok(ask.includes(say('n2.context')), `${rel}: the counter section says a price is a question for the pharmacy, not proof of a mistake (N2)`);
    if (s.counts.carried_forward) assert.match(pharmacy, /carried over from an earlier file/, `${rel}: carried-over note`);
    // static.nadac_sentence, or static.nadac_sentence.range: "{nadac_lo} to {nadac_hi}, depending on the NDC".
    if (!miss(s.pack)) assert.ok(pharmacy.includes(rangeText(s.pack.min, s.pack.max, s.pack.same, formatMoney).replace(' – ', ' to ')), `${rel}: the pack total in prose`);
    assert.ok(pharmacy.includes('not what a pharmacy charges you'), `${rel}: NADAC is not what you are charged`);
    if (miss(s.reference)) assert.ok(medicare.startsWith(`${say('static.h2.medicare')} ${UNKNOWN}; the card above says why.`), `${rel}: unknown Medicare in prose, its reason only on the card`);
    else assert.ok(!medicare.includes(s.reference.range.min.reason), `${rel}: no record reason repeated in prose`);
    // The explanations every page shares are links into methodology.html, not repeated paragraphs.
    assert.ok(!text.includes('The national average price retail pharmacies pay to buy a drug'), `${rel}: NADAC's definition is a link`);
    assert.ok(!text.includes('The two figures measure different things'), `${rel}: what each figure measures is a link`);
    assert.ok(!text.includes('OpenBill copies no price from Cost Plus Drugs'), `${rel}: no cost-plus method`);
    // How F4 is built is the same on every page, so it is a link too (decisions 52 and 71).
    assert.ok(!text.includes('How this estimate is built.'), `${rel}: F4's method is a link`);
    assert.ok(!text.includes('NADAC is published every week, so a newer price may exist'), `${rel}: no build boilerplate`);
    assert.ok(html.includes('<a href="../../methodology.html#source-nadac">What NADAC measures</a>'), `${rel}: links what NADAC measures`);
    assert.ok(html.includes('<a href="../../methodology.html#medicaid-fee-estimate">How the estimate is worked out</a>'), `${rel}: links the F4 rule`);
    // The F4 section: this fill's estimate and its range across states, from core (static.f4_sentence, panel.f4.range).
    const f4Text = sectionText(html, 'h-f4');
    if (!miss(s.medicaid_fee) && !s.medicaid_fee.held) {
      assert.ok(f4Text.includes(`NADAC plus the median Medicaid dispensing fee: ${rangeText(s.pack.min, s.pack.max, s.pack.same, formatMoney)} + ${s.medicaid_fee.fee.text} = ${rangeText(s.medicaid_fee.min, s.medicaid_fee.max, s.medicaid_fee.same, formatMoney)} for one fill of ${s.quantity.vars.qty_phrase}.`), `${rel}: the F4 sentence: ${f4Text}`);
      const range = s.medicaid_fee.panel.find((x) => x.key === 'panel.f4.range');
      if (range) assert.ok(f4Text.includes(range.text), `${rel}: the range across states`);
    } else assert.ok(f4Text.includes(miss(s.medicaid_fee) ? s.medicaid_fee.reason : s.medicaid_fee.held_line), `${rel}: why there is no F4 figure`);
    assert.ok(f4Text.includes('It is not a cash price') || miss(s.medicaid_fee) || s.medicaid_fee.held, `${rel}: F4 is not a cash price`);
    if (!miss(s.reference)) assert.ok(html.includes(`href="../../methodology.html#${{ part_d: 'source-partd', part_b: 'source-asp_limits', mfp: 'source-mfp' }[s.reference.kind]}"`), `${rel}: links what the Medicare figure is`);
    // The honesty rules: the reader-facing ones stay where they apply (next to the Medicare figure,
    // in the footer); the list of rules, an instruction to the site, is a link (decision 52).
    if (!miss(s.reference)) assert.ok(text.includes('Medicare\'s price is not your price.'), `${rel}: not your price`);
    assert.ok(text.includes(honesty('range')), `${rel}: a price is a range`);
    assert.ok(text.includes('Disclaimer: not medical advice, no warranty'), `${rel}: the disclaimer`);
    assert.ok(html.includes('<a href="../../methodology.html#honesty">'), `${rel}: links the rules`);
    assert.ok(!text.includes('holds every page to these five rules'), `${rel}: the rules are not listed on the page`);
    assert.doesNotMatch(text, /typical cash price/i, `${rel}: never "typical cash price"`);
    assert.deepEqual(bannedIn(text), [], `${rel}: no banned phrase`);
    for (const id of ['h-costplus', 'h-honesty']) assert.ok(!html.includes(`id="${id}"`), `${rel}: no ${id} section`);
    assert.ok(html.includes(`<h2 id="h-f4">${esc(say('static.h2.f4'))}</h2>`), `${rel}: the F4 section`);
    openings.add(`${what.slice(0, 200)}|${pharmacy.slice(0, 120)}`);
  }
  assert.equal(openings.size, pages.size, 'no two pages open with the same words');
  // Every methodology.html anchor a drug page may link to is one the committed page has.
  assert.deepEqual(missingAnchors(fs.readFileSync(path.join(ROOT, 'methodology.html'), 'utf8')), [], 'methodology.html has every linked anchor (run node build.js)');
  assert.ok(linkedAnchors().length >= 10);
});

test('every drug page: the FAQ answers only what the rest of the page does not say (decision 52)', () => {
  let withFaq = 0;
  for (const [name, { rel, html }] of pages) {
    const f = site.model.facts.get(name);
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    const at = main.indexOf('id="h-faq"');
    const faqs = [...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)].map((m) => [unesc(m[1]), unesc(m[2])]);
    if (at < 0) {
      assert.equal(faqs.length, 0, rel);
      continue;
    }
    withFaq += 1;
    const sectionStart = main.lastIndexOf('<section', at);
    const rest = textOf(main.slice(0, sectionStart) + main.slice(main.indexOf('</section>', at)));
    for (const [q, a] of faqs) {
      // No sentence of an answer (beyond its lead-in) is said elsewhere on the page.
      for (const sentence of a.split(/(?<=[.!?])\s+(?=[A-Z“"])/)) {
        if (sentence.length >= 40 && !/^Beyond what the card shows/.test(sentence)) assert.ok(!rest.includes(sentence), `${rel}: "${q}" repeats "${sentence}"`);
      }
    }
    if (f.compare.shown) {
      const q = faqs.find(([x]) => x.startsWith('Why is the comparison with Medicare'));
      if (q) for (const l of f.compare.lines) assert.ok(!q[1].includes(l.text), `${rel}: the card's line ${l.key} is not repeated`);
    } else assert.ok(!faqs.some(([x]) => x.startsWith('Why is the comparison with Medicare')), `${rel}: no question about a comparison the card does not make`);
    if (f.pharmacy.kind === 'pack' && !f.plainStart) assert.ok(faqs.some(([x, a]) => x === `Why does this page start at ${f.qtyText}?` && a === f.s.default_quantity.reason), `${rel}: the starting quantity's own reason`);
    for (const [q] of faqs) assert.ok(!/^What (do pharmacies pay|did Medicare pay|would a cost-plus)/.test(q), `${rel}: no question the card answers`);
  }
  assert.ok(withFaq >= 10 && withFaq < pages.size, `some pages have questions and some none (${withFaq})`);
});

test('the other strengths and forms: every row is core’s own figures, with state and source (decision 52)', () => {
  let tables = 0;
  for (const [name, { rel, html }] of pages) {
    const product = site.model.byName.get(name);
    const sibs = siblings(product, products);
    if (!sibs.length) {
      assert.ok(!html.includes('id="h-siblings"'), `${rel}: no table without siblings`);
      continue;
    }
    tables += 1;
    const at = html.indexOf('id="h-siblings"');
    assert.ok(at > 0, `${rel}: a table of siblings`);
    const section = html.slice(at, html.indexOf('</section>', at));
    const rows = [...section.matchAll(/<tr( class="self")?><th scope="row">([\s\S]*?)<\/tr>/g)];
    assert.equal(rows.length, Math.min(sibs.length + 1, SIBLING_LIMIT), `${rel}: rows`);
    assert.equal(rows.filter((r) => r[1]).length, 1, `${rel}: one row is this page`);
    assert.ok(rows.find((r) => r[1])[2].includes(`<strong>${esc(name)}</strong> <span class="item-flag">this page</span>`), `${rel}: this page is marked`);
    const shown = new Set([product, ...sibs.slice(0, SIBLING_LIMIT - 1)]);
    for (const p of shown) {
      const row = rows.find((r) => r[2].includes(`>${esc(p.name)}</`));
      assert.ok(row, `${rel}: a row for ${p.name}`);
      const ps = sum(p);
      const cells = row[2].split('</td>');
      assert.ok(cells[0].includes(esc(formatUnitPrice(ps.nadac_by_unit[0].range.min.value))), `${rel}: ${p.name} NADAC per unit`);
      assert.equal(chipAfter(cells[0].slice(cells[0].indexOf('<td>'))), ps.nadac.state, `${rel}: ${p.name} NADAC chip`);
      if (miss(ps.reference)) assert.ok(cells[1].includes(esc(UNKNOWN)), `${rel}: ${p.name} Medicare unknown`);
      else {
        assert.ok(cells[1].includes(esc(formatUnitPrice(ps.reference.range.min.value))), `${rel}: ${p.name} Medicare per unit`);
        assert.equal(chipAfter(cells[1]), ps.reference.range.state, `${rel}: ${p.name} Medicare chip`);
      }
    }
    assert.match(section, /data-prov="siblings">CMS NADAC · nadac-/, `${rel}: the table's source line`);
    if (rows.some((r) => /Part D gross cost per unit/.test(r[2]))) assert.match(section, /data-prov="siblings">Medicare Part D · /, `${rel}: the Part D source line`);
    assert.ok(section.includes(`<th scope="col">${esc(say('static.th.nadac'))}</th><th scope="col">${esc(say('static.th.medicare'))}</th>`), `${rel}: the table's headings`);
    if (sibs.length + 1 > SIBLING_LIMIT) assert.ok(section.includes('search <a href="../../">OpenBill</a> for the rest'), `${rel}: says some are left out`);
  }
  assert.ok(tables >= 20, `${tables} sampled pages have a sibling table`);
});

test('compared with its class: core’s classStanding(), the middle product’s filed price, state and source (decision 52)', () => {
  let compared = 0;
  for (const [name, { rel, html }] of pages) {
    const f = site.model.facts.get(name);
    const items = f.classes.map((c) => ({ c, st: classStanding(f.product, site.model.classes.get(c.key)) })).filter((x) => x.st);
    const at = html.indexOf('id="h-class"');
    if (!items.length) {
      assert.equal(at, -1, `${rel}: no comparison`);
      continue;
    }
    compared += 1;
    const section = html.slice(at, html.indexOf('</section>', at));
    const text = textOf(section);
    for (const { c, st } of items) {
      assert.equal(st.lower + st.higher + st.same, st.others);
      assert.ok(text.includes(`Of the ${st.others.toLocaleString('en-US')} other products in FDA’s ${c.name} class priced per ${st.unit}, ${st.higher.toLocaleString('en-US')} `), `${rel}: ${c.name} counts`);
      assert.ok(text.includes(`The one in the middle is ${st.middleName}, at ${formatUnitPrice(st.middle.value)} per ${st.unit} ${st.middle.state} (eff. ${st.middle.effective_date})`), `${rel}: ${c.name} middle`);
    }
    assert.ok(text.includes(formatUnitPrice(items[0].st.mine.value)), `${rel}: its own middle price`);
    assert.match(section, /data-prov="class">CMS NADAC · nadac-/, `${rel}: source line`);
    assert.ok(text.includes('a class is not a list of substitutes'), `${rel}: not substitutes`);
  }
  assert.ok(compared >= 15, `${compared} sampled pages compare with a class`);
});

test('a product with many NDCs: its labelers in a table, the NDCs behind a closed list', () => {
  let n = 0;
  for (const [name, { rel, html }] of pages) {
    const s = sum(site.model.byName.get(name));
    const many = s.counts.rows > NDC_OPEN_LIMIT;
    assert.equal(html.includes('<th scope="col">Labeler</th>'), many, rel);
    assert.equal(html.includes('<details class="ndcs">'), many, rel);
    if (!many) continue;
    n += 1;
    const at = html.indexOf('<th scope="col">Labeler</th>');
    const table = html.slice(at, html.indexOf('</table>', at));
    const counts = [...table.matchAll(/<td class="num">([\d,]+)<\/td>/g)].map((m) => Number(m[1].replace(/,/g, '')));
    assert.equal(counts.reduce((a, b) => a + b, 0), s.counts.rows, `${rel}: every NDC is under one labeler`);
  }
  assert.ok(n >= 3, `${n} sampled pages have more than ${NDC_OPEN_LIMIT} NDCs`);
});

// Every drug page rendered once from the real data, for the whole-site checks below: its shingles
// (decision 52) and whether its body shows a Medicare figure without Medicare's line (review C3).
let everyPage = null;
// A Medicare figure in a page's text: an amount, its state chip, then the figure's name, as the
// "Other strengths, forms and brands" table prints it; or the name, then the amount, as the figure
// card and the prose print it.
const MEDICARE_SHOWN = /\$[\d,]+\.\d+(?: per [a-z ()]+)? (?:filed|published|derived|estimated) (?:Medicare Part D gross cost|Part D gross cost per unit|Medicare Part B payment limit|Medicare negotiated price)|(?:Medicare Part D gross cost|Part D gross cost per unit|Medicare Part B payment limit|Medicare negotiated price)[^$]{0,40}\$[\d,]+\.\d+/;
function renderEveryPage() {
  if (!everyPage) {
    everyPage = site.model.products.map((p) => {
      const { html, description, facts } = renderDrugPage(site.model, p);
      const body = textOf(html.slice(html.indexOf('<body>')));
      return { name: p.name, shingles: pageShingles(html), medicare: MEDICARE_SHOWN.test(body), notYours: body.includes(NOT_YOUR_PRICE), sibling: /<h2 id="h-siblings">/.test(html), description, ownMedicare: !facts.medicare.missing };
    });
  }
  return everyPage;
}

// SITE-06 (stage 2, PR #11; checked on every page in decision 97): the audit found the required line
// past character 160 of all 3,255 descriptions that carried a Medicare figure, where a search result
// cuts it. Every page whose own product has a Medicare figure says it within the first 160.
test('every drug page with a Medicare figure says Medicare’s price is not your price within the first 160 characters of its description', () => {
  const all = renderEveryPage();
  const own = all.filter((x) => x.ownMedicare);
  assert.ok(own.length > 3000, `${own.length} pages have their own Medicare figure`);
  const late = own.filter((x) => {
    const at = [...x.description].join('').indexOf(NOT_YOUR_PRICE);
    return at < 0 || [...x.description.slice(0, at + NOT_YOUR_PRICE.length)].length > 160;
  });
  assert.deepEqual(late.map((x) => `${x.name}: ${x.description}`).slice(0, 5), [], `${late.length} descriptions without the line in their first 160 characters`);
  assert.deepEqual(all.filter((x) => [...x.description].length > META_MAX).map((x) => x.name).slice(0, 5), [], `no description over ${META_MAX}`);
});

// Review C3: 991 pages (976 by the review's pattern) whose own product has no Medicare figure
// showed a sibling's in the "Other strengths, forms and brands" table, and only their <head> said
// Medicare's price is not your price.
test('every drug page that shows a Medicare figure says, in its body, that Medicare’s price is not your price', () => {
  const all = renderEveryPage();
  const shown = all.filter((x) => x.medicare);
  assert.ok(shown.length > 1000, `${shown.length} pages show a Medicare figure`);
  const viaSiblings = all.filter((x) => x.medicare && x.sibling && miss(sum(site.model.byName.get(x.name)).reference));
  assert.ok(viaSiblings.length > 100, `${viaSiblings.length} pages show a Medicare figure only through the sibling table`);
  assert.deepEqual(shown.filter((x) => !x.notYours).map((x) => x.name).slice(0, 10), []);
});

test('unique prose: every drug page, rendered from the real data, clears the floor (decision 52)', () => {
  // The measure tools/uniqueness.mjs prints: a page's words not covered by a five-word shingle
  // that is on at least 1% of the pages. Before decision 52 the median page was 10.2% its own
  // (10th percentile 7.2%) with 137 such words; the floors leave room for weekly data changes.
  const all = renderEveryPage().map(({ name, shingles }) => ({ name, shingles }));
  const r = summarize(measure(all));
  assert.equal(r.pages, site.model.products.length);
  assert.ok(r.share.median >= 0.17, `median unique share ${r.share.median}`);
  assert.ok(r.share.p10 >= 0.11, `10th percentile unique share ${r.share.p10}`);
  assert.ok(r.specific.median >= 180, `median page-specific words ${r.specific.median}`);
  assert.ok(r.specific.p10 >= 95, `10th percentile page-specific words ${r.specific.p10}`);
});

// SITE-04 (decision 97, amending 42): schema.org's Drug has no cost property, so the page is a
// WebPage whose mainEntity is the Drug and which mentions the DrugCost items; the shape is checked
// type by type and property by property (tests/schemaorg.js).
test('every drug page: JSON-LD parses; WebPage about the Drug, mentioning DrugCost, BreadcrumbList, FAQPage when it has questions; its numbers equal the page’s', () => {
  for (const [name, { rel, html }] of pages) {
    const ld = JSON.parse(jsonLd(html)[0][2]);
    assert.equal(ld['@context'], 'https://schema.org');
    assert.deepEqual(ldProblems(ld), [], `${rel}: JSON-LD shape`);
    const types = ld['@graph'].map((x) => x['@type']);
    const hasFaq = html.includes('id="h-faq"');
    assert.deepEqual(types, hasFaq ? ['WebPage', 'BreadcrumbList', 'Drug', 'FAQPage'] : ['WebPage', 'BreadcrumbList', 'Drug'], rel);
    const [webPage, crumbs, drug, faq = { mainEntity: [] }] = ld['@graph'];
    const slug = site.model.slugs.get(name);
    const canonical = `${SITE_URL}drug/${slug}/`;
    assert.equal(webPage['@id'], canonical);
    assert.equal(webPage.url, canonical);
    assert.equal(webPage.name, unesc(/<title>([^<]*)<\/title>/.exec(html)[1]), `${rel}: the WebPage's name is the page's title`);
    assert.equal(webPage.description, meta(html, 'name', 'description'), `${rel}: and its description the page's`);
    assert.deepEqual(webPage.mainEntity, { '@id': `${canonical}#drug` });
    assert.equal(drug['@id'], `${canonical}#drug`);
    assert.deepEqual(webPage.breadcrumb, { '@id': crumbs['@id'] });
    assert.equal(webPage.isPartOf.url, SITE_URL);
    assert.equal(webPage.dateModified, site.dates.pages, `${rel}: dateModified is the sitemap's lastmod`);
    assert.ok(html.includes(`Page updated ${site.dates.pages}.`), `${rel}: and the page says it`);
    assert.ok(!('cost' in drug), `${rel}: no Drug.cost, which schema.org does not have`);
    assert.equal(crumbs.itemListElement.at(-1).item, canonical);
    assert.equal(crumbs.itemListElement[1].item, `${SITE_URL}drugs/${letterOf(name)}/`);
    assert.equal(drug.name, name);
    const text = textOf(html.slice(html.indexOf('<body>')));
    const s = sum(site.model.byName.get(name));
    const costs = webPage.mentions;
    assert.ok(Array.isArray(costs) && costs.length >= 1, `${rel}: DrugCost entries`);
    for (const c of costs) {
      assert.equal(c['@type'], 'DrugCost');
      assert.equal(c.costCurrency, 'USD');
      assert.ok(typeof c.costOrigin === 'string' && c.costOrigin.length > 20, `${rel}: costOrigin`);
      // SITE-24: every figure's origin names the file it was read from and the day it was retrieved.
      assert.match(c.costOrigin, /\.(csv|xlsx?|zip|json|txt)\b.*retrieved \d{4}-\d{2}-\d{2}/, `${rel}: costOrigin names its file and retrieved date: ${c.costOrigin}`);
      if (c.costCategory !== undefined) assert.equal(c.costCategory, 'https://schema.org/ReimbursementCap', `${rel}: a Medicare limit is a reimbursement cap`);
      assert.ok(!/Offer|PriceSpecification/.test(JSON.stringify(c)), `${rel}: not an offer`);
      const n = c.costPerUnit;
      assert.ok(typeof n === 'number' || n === '<$0.01', `${rel}: costPerUnit ${n}`);
      if (typeof n === 'number') assert.ok(text.includes(formatUnitPrice(n)) || text.includes(formatMoney(n)), `${rel}: JSON-LD ${n} is on the page`);
    }
    const nadacMin = Number(formatUnitPrice(s.nadac_by_unit[0].range.min.value).slice(1).replace(/,/g, ''));
    // jsonld.nadac: CMS NADAC, its file by date, the price's effective date and its state.
    const nadacRec = s.nadac_by_unit[0].range.min;
    const nadacOrigin = say('jsonld.nadac', { file_date: nadacRec.as_of_date || nadacRec.effective_date, eff: nadacRec.effective_date, state: nadacRec.state, source_file: nadacRec.source_file, retrieved: nadacRec.retrieved_date });
    assert.ok(costs.some((c) => c.costPerUnit === nadacMin && c.costOrigin.endsWith(nadacOrigin)), `${rel}: NADAC cost names its file: ${nadacOrigin}`);
    if (!miss(s.pack)) assert.ok(costs.some((c) => formatMoney(c.costPerUnit) === formatMoney(s.pack.min.value)), `${rel}: pack total in JSON-LD`);
    if (!miss(s.reference)) {
      const refMin = Number(formatUnitPrice(s.reference.range.min.value, s.reference.kind === 'mfp' ? 6 : undefined).slice(1).replace(/,/g, ''));
      const c = costs.find((x) => x.costPerUnit === refMin && /Medicare/.test(x.costOrigin));
      assert.ok(c, `${rel}: Medicare cost`);
      // Its period as its own slot words it: Part D's data year (jsonld.partd), Part B's quarter,
      // a negotiated price's dates in force.
      const pr = s.reference.range.min.period;
      if (s.reference.kind === 'part_d') assert.ok(c.costOrigin.startsWith(`Medicare Part D gross cost per unit, ${pr.slice(0, 4)}, `), `${rel}: Part D cost carries its year`);
      else if (s.reference.kind === 'mfp' && pr) assert.ok(c.costOrigin.includes(pr.replace('/', ' to ')), `${rel}: Medicare cost carries its period`);
      assert.ok(c.costOrigin.includes(NOT_YOUR_PRICE.replace(/\.$/, '')), `${rel}: Medicare cost says it is not your price`);
    } else assert.ok(!costs.some((c) => /Medicare/.test(c.costOrigin)), `${rel}: no Medicare cost when unknown`);
    assert.equal(faq.mainEntity.length > 0, hasFaq, `${rel}: FAQ`);
    const dds = [...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)].map((m) => [unesc(m[1]), unesc(m[2])]);
    assert.deepEqual(
      faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]),
      dds,
      `${rel}: the FAQ answers are the page's own visible text`,
    );
  }
});

// FX-12 (W20, SITE-17): every page says who runs OpenBill, that it is not a government site, and
// that it has no account, ads, tracking or paywall and sells no leads, in its footer.
test('every static page’s footer says who runs OpenBill (W20, SITE-17)', () => {
  const all = [];
  for (const { rel, html } of pages.values()) all.push([rel, html]);
  for (const dir of ['class', 'drugs']) {
    // Each class and letter page, and the folder's own index (SITE-16, decision 97).
    for (const ent of fs.readdirSync(path.join(site.out, dir))) {
      const rel = ent === 'index.html' ? `${dir}/index.html` : `${dir}/${ent}/index.html`;
      all.push([rel, fs.readFileSync(path.join(site.out, rel), 'utf8')]);
    }
  }
  for (const rel of ['help/index.html', 'press/index.html']) {
    if (fs.existsSync(path.join(site.out, rel))) all.push([rel, fs.readFileSync(path.join(site.out, rel), 'utf8')]);
  }
  const who = esc(say('footer.who'));
  assert.ok(who.includes('an independent open-source project by Destin Jones, not a government site'));
  for (const [rel, html] of all) {
    const foot = html.slice(html.indexOf('<footer'));
    assert.ok(foot.includes(`<p class="footer-who">${who}</p>`), `${rel}: the footer says who runs OpenBill`);
  }
  assert.ok(all.length > 50, `${all.length} pages`);
});

test('every link on every page resolves in the built site or is a well-formed link to a page of the full site', () => {
  const all = [];
  for (const { rel, html } of pages.values()) all.push([rel, html]);
  for (const dir of ['class', 'drugs']) {
    // Each class and letter page, and the folder's own index (SITE-16, decision 97).
    for (const ent of fs.readdirSync(path.join(site.out, dir))) {
      const rel = ent === 'index.html' ? `${dir}/index.html` : `${dir}/${ent}/index.html`;
      all.push([rel, fs.readFileSync(path.join(site.out, rel), 'utf8')]);
    }
  }
  all.push(['help/index.html', fs.readFileSync(path.join(site.out, 'help', 'index.html'), 'utf8')]);
  let n = 0;
  for (const [rel, html] of all) {
    for (const href of hrefs(html)) {
      checkLink(rel, href);
      n += 1;
    }
  }
  assert.ok(n > 1000, `checked ${n} links`);
  // The app links carry the product and its starting quantity.
  const show = pages.get(SHOWCASE.drug).html;
  assert.ok(show.includes(`href="../../#drug=${esc(encodeURIComponent(SHOWCASE.drug))}&amp;qty=${SHOWCASE.qty}"`), 'the showcase links to its app card');
});

test('class and A–Z pages: complete, counted, with CSP and canonical', () => {
  assert.equal(site.pages.class, site.model.classes.size);
  assert.equal(site.pages.letter, site.model.letters.size);
  let listed = 0;
  for (const [key, list] of site.model.classes) {
    const rel = `class/${site.model.classSlugs.get(key)}/index.html`;
    const html = fs.readFileSync(path.join(site.out, rel), 'utf8');
    assert.equal(meta(html, 'http-equiv', 'Content-Security-Policy'), SITE_CSP, rel);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}class/${site.model.classSlugs.get(key)}/">`), rel);
    assert.equal((html.match(/<li><a href="\.\.\/\.\.\/drug\//g) || []).length, list.length, `${rel}: lists every product`);
    assert.match(html, /data-prov="list">Prices per unit: CMS NADAC · /, `${rel}: source line for the prices`);
    const ld = JSON.parse(jsonLd(html)[0][2]);
    assert.deepEqual(ldProblems(ld), [], `${rel}: JSON-LD shape`);
    assert.deepEqual(ld['@graph'].map((x) => x['@type']), ['CollectionPage', 'BreadcrumbList', 'DrugClass'], rel);
    assert.deepEqual(ld['@graph'][2].drug.map((d) => d.name), list.map((p) => p.name).sort(cmpNatural), `${rel}: the class's products, in reading order`);
  }
  for (const [letter, list] of site.model.letters) {
    const html = fs.readFileSync(path.join(site.out, 'drugs', letter, 'index.html'), 'utf8');
    assert.equal((html.match(/<li><a href="\.\.\/\.\.\/drug\//g) || []).length, list.length, `drugs/${letter}`);
    const ld = JSON.parse(jsonLd(html)[0][2]);
    assert.deepEqual(ldProblems(ld), [], `drugs/${letter}: JSON-LD shape`);
    assert.deepEqual(ld['@graph'].map((x) => x['@type']), ['CollectionPage', 'BreadcrumbList'], `drugs/${letter}`);
    // SITE-21: names in reading order, numbers by value ("… 500 MG" before "… 1,000 MG").
    const shown = [...html.matchAll(/<li><a href="\.\.\/\.\.\/drug\/[^"]*">([^<]*)<\/a>/g)].map((m) => unesc(m[1]));
    assert.deepEqual(shown, [...shown].sort(cmpNatural), `drugs/${letter}: in reading order`);
    listed += list.length;
  }
  assert.equal(listed, site.model.products.length, 'the A–Z pages list every product once');
});

// SITE-16 (decision 97): /drugs/ and /class/ were 404s; the links to "every drug A–Z" opened the A page.
test('the two indexes: drugs/ lists every letter and class/ every class, with counts, titles and JSON-LD', () => {
  const az = fs.readFileSync(path.join(site.out, 'drugs', 'index.html'), 'utf8');
  const cl = fs.readFileSync(path.join(site.out, 'class', 'index.html'), 'utf8');
  for (const [rel, html, n] of [['drugs/index.html', az, site.model.letters.size], ['class/index.html', cl, site.model.classes.size]]) {
    assert.equal(meta(html, 'http-equiv', 'Content-Security-Policy'), SITE_CSP, rel);
    const title = unesc(/<title>([^<]*)<\/title>/.exec(html)[1]);
    assert.ok([...title].length <= TITLE_TARGET && title.endsWith(' | OpenBill'), `${rel}: title ${title}`);
    const description = meta(html, 'name', 'description');
    assert.ok([...description].length <= META_MAX && description.endsWith(NOT_YOUR_PRICE), `${rel}: description ${description}`);
    const ld = JSON.parse(jsonLd(html)[0][2]);
    assert.deepEqual(ldProblems(ld), [], `${rel}: JSON-LD shape`);
    assert.deepEqual(ld['@graph'].map((x) => x['@type']), ['CollectionPage', 'BreadcrumbList'], rel);
    const items = [...html.matchAll(/<li><a href="([^"]+)">([^<]*)<\/a> <span class="item-meta">([\d,]+) products?<\/span><\/li>/g)];
    assert.equal(items.length, n, `${rel}: one line for each`);
    for (const [, href] of items) checkLink(rel, href);
    assert.ok(html.includes('<a href="../">Search all drugs</a>'), `${rel}: the way to the search`);
  }
  const counts = [...az.matchAll(/<li><a href="([^"/]+)\/">[^<]*<\/a> <span class="item-meta">([\d,]+) products?<\/span>/g)].map((m) => [m[1], Number(m[2].replace(/,/g, ''))]);
  assert.deepEqual(counts, site.model.letterOrder.map((l) => [l, site.model.letters.get(l).length]), 'drugs/: each letter with its count, in order');
  assert.equal(counts.reduce((a, [, k]) => a + k, 0), site.model.products.length);
  assert.ok(az.includes(`<p class="lede">${esc(say('index.az.lede', { n_az: site.model.products.length.toLocaleString('en-US'), k_az: renderEveryPage().filter((x) => x.ownMedicare).length.toLocaleString('en-US'), nadac_asof: doc.sources.nadac.as_of_date }))}</p>`), 'drugs/: its counts are the data’s');
  // Every A–Z and class page's trail goes through its index; every footer links both.
  const letter = fs.readFileSync(path.join(site.out, 'drugs', 'a', 'index.html'), 'utf8');
  assert.ok(letter.includes('<li><a href="../../drugs/">Drugs A–Z</a></li><li aria-current="page">A</li>'), 'drugs/a/: the trail');
  for (const html of [az, cl, letter, pages.get(SHOWCASE.drug).html]) {
    assert.match(html, /<ul class="footer-links">[\s\S]*<a href="(\.\.\/)+drugs\/">Drugs A–Z<\/a>[\s\S]*<a href="(\.\.\/)+class\/">Drug classes<\/a>/);
  }
});

// J18 (decision 97): a page reached from a search result had no way on but the stamp.
test('every drug page: a row under the card links its main sections and the search of every drug', () => {
  for (const [name, { rel, html }] of pages) {
    const nav = /<nav class="jump" aria-label="On this page"><ul>([\s\S]*?)<\/ul><\/nav>/.exec(html);
    assert.ok(nav, `${rel}: the row`);
    // After the card and its questions, which follow the card directly (N2).
    assert.ok(html.indexOf(nav[0]) > html.indexOf('aria-labelledby="h-ask"') && html.indexOf('aria-labelledby="h-ask"') > 0, `${rel}: after the card and its questions`);
    const links = [...nav[1].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], unesc(m[2])]);
    assert.deepEqual(links.at(-1), ['../../', say('index.search')], `${rel}: last, the search`);
    for (const [href, text] of links.slice(0, -1)) {
      const id = href.slice(1);
      assert.ok(html.includes(`<h2 id="${id}">${esc(text)}</h2>`), `${rel}: ${href} is the heading ${text}`);
    }
    for (const id of ['h-what', 'h-pharmacy', 'h-medicare', 'h-f4']) assert.ok(links.some(([h]) => h === `#${id}`), `${rel}: links #${id}`);
    assert.equal(links.some(([h]) => h === '#h-faq'), html.includes('id="h-faq"'), `${rel}: the questions when there are some (${name})`);
  }
});

test('the rest of the site: app pages, data, assets, sitemap', () => {
  const app = fs.readFileSync(path.join(ROOT, 'openbill.html'));
  assert.ok(fs.readFileSync(path.join(site.out, 'index.html')).equals(app), 'index.html is openbill.html');
  assert.ok(fs.readFileSync(path.join(site.out, 'openbill.html')).equals(app));
  assert.equal(fs.statSync(path.join(site.out, 'data', 'drugs.json')).size, fs.statSync(path.join(ROOT, 'data', 'drugs.json')).size);
  const css = fs.readFileSync(path.join(site.out, 'assets', 'site.css'), 'utf8');
  for (const m of css.matchAll(/url\(([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(site.out, 'assets', m[1])), `site.css font ${m[1]}`);
  assert.ok(fs.existsSync(path.join(site.out, 'assets', 'fonts', 'OFL.txt')), 'the font licence travels with the fonts');
  const xml = fs.readFileSync(path.join(site.out, 'sitemap.xml'), 'utf8');
  const locs = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod><\/url>/g)];
  // SEO-9: class pages of fewer than SITEMAP_CLASS_MIN products are published but not listed.
  const listedClasses = [...site.model.classes.values()].filter((l) => l.length >= SITEMAP_CLASS_MIN).length;
  assert.equal(site.pages.class - site.pages.classUnlisted, listedClasses);
  assert.ok(site.pages.classUnlisted > 0, 'some classes are too small to list');
  // The home page, methodology.html, the press kit (decision 51), the help page (decision 79) and
  // the two indexes, drugs/ and class/ (SITE-16, decision 97), then the data pages.
  assert.equal(locs.length, 6 + site.pages.drug + listedClasses + site.pages.letter);
  for (const loc of ['drugs/', 'class/']) assert.ok(xml.includes(`<loc>${SITE_URL}${loc}</loc><lastmod>${site.dates.pages}</lastmod>`), `the sitemap lists ${loc}`);
  // SITE-02 (decision 97): the site is a folder of its host, where no crawler reads a robots.txt,
  // and no verification token is set, so neither is written.
  assert.equal(site.discovery.robots, null);
  assert.ok(!fs.existsSync(path.join(site.out, 'robots.txt')), 'no robots.txt inside a project site');
  assert.deepEqual(site.discovery.verification, []);
  assert.deepEqual(fs.readdirSync(site.out).filter((f) => /^google.*\.html$|^BingSiteAuth\.xml$/.test(f)), []);
  assert.ok(xml.includes(`<loc>${SITE_URL}help/</loc>`), 'the sitemap lists the help page');
  for (const [key, list] of site.model.classes) {
    const loc = `<loc>${SITE_URL}class/${site.model.classSlugs.get(key)}/</loc>`;
    assert.equal(xml.includes(loc), list.length >= SITEMAP_CLASS_MIN, loc);
  }
  // 404.html: absolute links (it is served at any missing path), noindex, the site CSP, not listed.
  const nf = fs.readFileSync(path.join(site.out, '404.html'), 'utf8');
  assert.equal(meta(nf, 'http-equiv', 'Content-Security-Policy'), SITE_CSP);
  assert.equal(meta(nf, 'name', 'robots'), 'noindex');
  for (const href of hrefs(nf)) assert.ok(href === FAVICON || href.startsWith(SITE_URL), `404.html: ${href} is absolute`);
  assert.ok(nf.includes(`href="${SITE_URL}drugs/"`), '404.html links the A–Z index');
  assert.ok(!xml.includes('404.html'));
  // SEC-4: the marker that lets a later build empty this folder.
  assert.ok(fs.existsSync(path.join(site.out, MARKER)));
  for (const { rel } of pages.values()) assert.ok(xml.includes(`<loc>${SITE_URL}${rel.replace(/index\.html$/, '')}</loc>`), `sitemap lists ${rel}`);
  assert.ok(xml.includes(`<loc>${SITE_URL}</loc>`) && xml.includes(`<loc>${SITE_URL}methodology.html</loc>`));
  assert.ok(!fs.existsSync(path.join(site.out, 'og')), '--no-og writes no images');
});

// SITE-08 (decision 55): a commit that only changes code must move neither date.
test('"Data changed" and lastmod follow the data and PAGES_REWRITTEN, never a code commit', () => {
  const asked = [];
  const code = '2099-01-01';
  // A data commit later than PAGES_REWRITTEN (2026-12-22 since decision 99), so the data date leads.
  const at = { 'data/drugs.json': '2026-12-30', 'CITATION.cff': '2026-01-01' };
  const dates = siteDates((rel) => {
    asked.push(rel);
    return at[rel] ?? code;
  });
  assert.deepEqual(asked.sort(), ['CITATION.cff', 'data/drugs.json'], 'no code path is asked for its date');
  assert.deepEqual(dates, { data: '2026-12-30', pages: '2026-12-30', press: '2026-12-30' });
  // A person's rewrite of the pages moves lastmod, and not "Data changed".
  const older = siteDates((rel) => (rel === 'data/drugs.json' ? '2001-01-01' : '2001-01-02'));
  assert.deepEqual(older, { data: '2001-01-01', pages: PAGES_REWRITTEN, press: PAGES_REWRITTEN });
  // New DOIs move the press page alone.
  assert.equal(siteDates((rel) => (rel === 'CITATION.cff' ? '2098-01-01' : '2001-01-01')).press, '2098-01-01');
  assert.match(PAGES_REWRITTEN, /^\d{4}-\d{2}-\d{2}$/);
  // This build: the footer and stale notes carry the data date, the sitemap the pages date.
  assert.equal(site.model.dataDate, site.dates.data);
  for (const [, { rel, html }] of pages) assert.ok(html.includes(`Data changed ${site.dates.data}.`), rel);
  const sitemap = fs.readFileSync(path.join(site.out, 'sitemap.xml'), 'utf8');
  const lastmods = new Set([...sitemap.matchAll(/<loc>([^<]*)<\/loc><lastmod>([^<]*)<\/lastmod>/g)].filter(([, loc]) => !loc.endsWith('/press/')).map((m) => m[2]));
  assert.deepEqual([...lastmods], [site.dates.pages]);
});

test('a code-only commit in a real history leaves the dates where they were', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'openbill-dates-'));
  const git = (args, date) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: 'pipe' });
  try {
    try {
      git(['init', '-q'], '2030-01-01T00:00:00Z');
    } catch (e) {
      t.skip(`git is not available: ${e.message}`);
      return;
    }
    const commit = (file, date) => {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), date);
      git(['add', '-A'], date);
      git(['commit', '-q', '-m', file], date);
    };
    commit('data/drugs.json', '2030-01-01T12:00:00Z');
    commit('CITATION.cff', '2030-01-01T12:00:00Z');
    const lastmod = (rel) => gitLastmod(rel, repo).date;
    const before = siteDates(lastmod);
    assert.equal(before.data, '2030-01-01');
    commit('src/site/site.css', '2030-06-01T12:00:00Z');
    commit('src/build/drugpage.js', '2030-06-02T12:00:00Z');
    commit('openbill.html', '2030-06-03T12:00:00Z');
    assert.deepEqual(siteDates(lastmod), before, 'code commits did not move a date');
    commit('data/drugs.json', '2030-07-01T12:00:00Z');
    assert.deepEqual(siteDates(lastmod), { data: '2030-07-01', pages: '2030-07-01', press: '2030-07-01' }, 'a data commit does');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('the build is deterministic: the same inputs give the same bytes', async () => {
  const second = [...sample.keys()].find((n) => n !== SHOWCASE.drug);
  const again = await buildSite({ out: path.join(tmp, 'again'), only: [SHOWCASE.drug, second], og: false, checkAnchors: false, log: () => {} });
  for (const rel of [pages.get(SHOWCASE.drug).rel, pages.get(second).rel, 'drugs/a/index.html']) {
    assert.equal(fs.readFileSync(path.join(again.out, rel), 'utf8'), fs.readFileSync(path.join(site.out, rel), 'utf8'), rel);
  }
});

test('names that share a slug each get their own suffixed page (decision 46); an LFS pointer, a stale methodology.html, or an unsafe --out stop the build', async (t) => {
  // Regression (SEO-1, SEC-1): real pairs used to stop the deploy. A pair can leave the data and a
  // new one can arrive in any week, so what is held is the rule, for every pair in this data.
  t.diagnostic(`names sharing a slug in this data: ${collisions.map(([slug]) => slug).join(', ') || 'none'}`);
  const pair = siteSlugs(['MICONAZOLE 7 CREAM', 'MICONAZOLE-7 CREAM']);
  assert.notEqual(pair.get('MICONAZOLE 7 CREAM'), pair.get('MICONAZOLE-7 CREAM'));
  for (const slug of pair.values()) assert.match(slug, /^miconazole-7-cream-[0-9a-f]{8}$/);
  for (const [plain, names] of collisions) {
    const slugs = names.map((name) => site.model.slugs.get(name));
    assert.equal(new Set(slugs).size, names.length, `${plain}: each name has its own page`);
    names.forEach((name, i) => {
      const slug = slugs[i];
      assert.ok(slug.startsWith(`${plain}-`) && /-[0-9a-f]{8}$/.test(slug), `${name}: ${slug}`);
      assert.equal(slug, siteSlugs([...names].reverse()).get(name), 'the suffix depends on the name alone');
      const html = fs.readFileSync(path.join(site.out, 'drug', slug, 'index.html'), 'utf8');
      assert.ok(html.includes(`<h1 class="page-title">${esc(name)}</h1>`), `${slug} is ${name}'s page`);
      assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}drug/${slug}/">`));
    });
    assert.ok(!fs.existsSync(path.join(site.out, 'drug', plain)), `${plain}: neither keeps the plain slug`);
  }
  // Every product has a slug, all different; unshared names keep their plain slug.
  const all = siteSlugs(products.map((p) => p.name));
  assert.equal(new Set(all.values()).size, products.length);
  assert.equal(all.get(SHOWCASE.drug), slugify(SHOWCASE.drug));
  assert.equal(slugCollisions(['A-B C', 'A B C', 'D']).length, 1);

  const pointer = path.join(tmp, 'pointer.json');
  fs.writeFileSync(pointer, 'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n');
  assert.throws(() => readData(pointer), /Git LFS pointer/);

  assert.deepEqual(missingAnchors(linkedAnchors().map((a) => `<section id="${a}">`).join('')), []);
  assert.ok(missingAnchors('<section id="spread">').includes('medicaid-fee-estimate'));
  assert.ok(!missingAnchors('<section id="spread">').includes('spread'));
  assert.ok(METHODOLOGY_ANCHORS.includes('medicaid-fee-estimate'), 'the rule the pages link to is one methodology.html is generated from');
  assert.ok(!METHODOLOGY_ANCHORS.includes('cost-plus') && !linkedAnchors().includes('cost-plus'), 'the cost-plus rule is gone (stage 2)');

  assert.throws(() => prepareOut(ROOT), /repository/);
  assert.throws(() => prepareOut(path.join(ROOT, 'src')), /inside the repository/);
  const busy = path.join(tmp, 'busy');
  fs.mkdirSync(busy);
  fs.writeFileSync(path.join(busy, 'notes.txt'), 'mine');
  assert.throws(() => prepareOut(busy), /not empty/);
  // SEC-4: a folder that merely has index.html and sitemap.xml (any static-site project) is not
  // emptied; nor is one with .git, even if it has the marker.
  const victim = path.join(tmp, 'victim-project');
  fs.mkdirSync(path.join(victim, '.git'), { recursive: true });
  for (const f of ['index.html', 'sitemap.xml', 'precious-notes.txt']) fs.writeFileSync(path.join(victim, f), 'x');
  assert.throws(() => prepareOut(victim), /\.git/);
  fs.rmSync(path.join(victim, '.git'), { recursive: true });
  assert.throws(() => prepareOut(victim), /no \.openbill-site marker/);
  assert.ok(fs.existsSync(path.join(victim, 'precious-notes.txt')));
  fs.mkdirSync(path.join(victim, '.git'));
  fs.writeFileSync(path.join(victim, MARKER), fs.readFileSync(path.join(site.out, MARKER)));
  assert.throws(() => prepareOut(victim), /\.git/);
  assert.ok(fs.existsSync(path.join(victim, 'precious-notes.txt')));
  // A site this tool wrote is emptied and rebuilt.
  const ours = path.join(tmp, 'ours');
  prepareOut(ours);
  fs.writeFileSync(path.join(ours, 'old.html'), 'x');
  prepareOut(ours);
  assert.deepEqual(fs.readdirSync(ours), [MARKER]);
});

test('phase 2 review regressions: honest counter questions, Part D wording, quantities, dates, framing', (t) => {
  const page = (name) => pages.get(name).html;
  const ask = (name) => sectionText(page(name), 'h-ask');
  // H1: a generic is named only when FDA lists the same forms, routes and strengths and the names agree.
  if (stillHere(t, 'AMBIEN CR 12.5 MG TABLET')) assert.doesNotMatch(ask('AMBIEN CR 12.5 MG TABLET'), /ZOLPIDEM TARTRATE 10 MG TABLET|such as/);
  if (stillHere(t, 'GRALISE ER 600 MG TABLET')) {
    assert.match(ask('GRALISE ER 600 MG TABLET'), /same ingredient, strength and dosage form by FDA: GABAPENTIN ER 600 MG TABLET\./);
    assert.doesNotMatch(ask('GRALISE ER 600 MG TABLET'), /GABAPENTIN 600 MG TABLET/);
  }
  if (stillHere(t, 'BASAGLAR 100 UNIT/ML KWIKPEN')) assert.doesNotMatch(ask('BASAGLAR 100 UNIT/ML KWIKPEN'), /Is a generic version available/);
  if (stillHere(t, 'ABILIFY 10 MG TABLET')) assert.match(ask('ABILIFY 10 MG TABLET'), /by FDA: ARIPIPRAZOLE 10 MG TABLET\./);
  // H2: never "no Part D row matched" (amoxicillin's Part D row exists; it was refused for mixed units).
  for (const [name, { rel, html }] of pages) assert.doesNotMatch(html, /No Medicare Part D spending row matched/, rel);
  if (stillHere(t, 'AMOXICILLIN 500 MG CAPSULE')) {
    // Stage 2 (FX-11): the card's one reason, core's, says why the Part D row is not used.
    const amoxS = sum(site.model.byName.get('AMOXICILLIN 500 MG CAPSULE'));
    assert.ok(amoxS.medicare_reason, 'core gives the one reason');
    assert.match(amoxS.medicare_reason.text, /Part D's name Amoxicillin are priced in different units/);
    assert.ok(page('AMOXICILLIN 500 MG CAPSULE').includes(`<p class="why">${esc(amoxS.medicare_reason.text)}</p>`));
  }
  for (const [name, { rel, html }] of pages) {
    const text = textOf(html);
    // H9: a static page names its NADAC file's date, never "this week's".
    assert.doesNotMatch(text, /this week’s NADAC/i, rel);
    // H3: the brief's sentence "Say so on every screen that shows it." is an instruction to the
    // site, not to the reader: drug pages link to the rules instead (decision 52).
    assert.ok(!text.includes('Say so on every screen that shows it.'), `${rel}: no instruction sentence`);
    const f = site.model.facts.get(name);
    // H8: "once-a-day medicine" only for oral tablets and capsules.
    if (/once-a-day medicine/.test(text)) assert.ok(f.oralSolid, `${rel}: once-a-day for a non-oral-solid`);
    // SEO-10, SEO-12
    assert.match(html, /<a href="https:\/\/github\.com\/[^"]+issues\/new[^"]*" rel="nofollow noopener">Wrong\? Tell us<\/a>/, rel);
    assert.ok(html.includes('<a href="../../data/drugs.json" rel="nofollow">'), rel);
    if (!f.f4.missing) assert.ok(html.includes('<a href="../../methodology.html#medicaid-fee-estimate">How it is worked out</a>'), rel);
  }
  // H8 / SEO-4, decision 48: a kit starts at 1, and its title, card and preview say so; its page
  // names FDA's form and does not say what one EA of a kit is. Stage 2 (FX-01): that 1 is a
  // placeholder, so the title gives the price per unit (static.title.unit), the card says so beside
  // the kicker, and neither shows a multiple or F4.
  const avonexName = 'AVONEX 30 MCG/0.5 ML SYRINGE KIT (4 PACK)';
  if (stillHere(t, avonexName)) {
  const avonex = pages.get(avonexName);
  const avonexS = sum(site.model.byName.get(avonexName));
  const avonexPack = formatMoney(avonexS.pack.min.value);
  assert.equal(avonexS.pack.qty, 1);
  assert.equal(avonexPack, formatMoney(Math.round(avonexS.nadac.min.value * 100) / 100), 'the 1-unit total is the unit price to the cent');
  const avonexTitle = unesc(/<title>([^<]*)<\/title>/.exec(avonex.html)[1]);
  assert.ok(avonexS.quantity.placeholder, 'a kit with no package count starts at a placeholder 1');
  assert.ok(avonexTitle.startsWith(say('static.title.unit', { name: avonexName, nadac_unit: formatUnitPrice(avonexS.nadac.min.value), unit_word: avonexS.unit_words.word })), `the title gives the price per unit: ${avonexTitle}`);
  assert.ok(avonex.html.includes(`<p class="card-kicker">${esc(say('qty.kicker.placeholder', { unit_word: avonexS.unit_words.word }))}</p>`));
  // FX-01's line is in "How the two compare" on every placeholder card (decision 86), not over the figures.
  assert.doesNotMatch(avonex.html, /qty-placeholder/);
  assert.match(avonex.html, new RegExp(`<p class="(spread-sentence|caveat)" data-line="qty\.placeholder\.count">${esc(say('qty.placeholder.count')).replace(/[.?]/g, '\$&')}</p>`), 'the placeholder line in the comparison');
  assert.equal(figure(avonex.html, 'pharmacy'), avonexPack, 'the card shows the 1-unit total');
  assert.equal(figure(avonex.html, 'spread'), 'Not compared');
  assert.equal(figure(avonex.html, 'f4'), UNKNOWN);
  assert.doesNotMatch(avonex.html, /for 30 |30 units/);
  assert.match(sectionText(avonex.html, 'h-faq'), /Why does this page start at 1 each\?.+lists its NDC as dosage form “KIT” with route “INTRAMUSCULAR”\..+NADAC’s EA for it may be the whole kit or one item in it, and the files do not say which\. So the card starts at 1 unit \(EA\)/);
  assert.doesNotMatch(textOf(avonex.html), /once-a-day/);
  const og = renderOgHtml(site.model, site.model.byName.get(avonexName), { css: '.og{}' });
  assert.ok(og.includes(`<p class="qty">${esc(say('qty.kicker.placeholder', { unit_word: avonexS.unit_words.word }))}</p>`), 'the preview card shows the 1-unit start');
  assert.doesNotMatch(og, /\d×/, 'and no multiple');
  }
  // Decision 48: JPEG made these flat-colour cards 14.4% larger, so they are PNG again.
  assert.equal(OG_IMAGE_TYPE, 'image/png');
  assert.equal(ogImagePath('site'), 'og/site.png');
  // SEO-7: the generic name the NADAC name lacks is under the heading, and in the title whenever
  // the title still fits TITLE_TARGET with it (static.title's cap). Stage 2's title is longer, so
  // for ALL DAY RELIEF it no longer fits: 72 characters without the generic name.
  if (stillHere(t, 'ALL DAY RELIEF 220 MG CAPLET')) {
    const allDay = pages.get('ALL DAY RELIEF 220 MG CAPLET').html;
    const adS = sum(site.model.byName.get('ALL DAY RELIEF 220 MG CAPLET'));
    const words = { nadac_pack: formatMoney(adS.pack.min.value), qty: adS.quantity.vars.qty, unit_plural: adS.quantity.vars.unit_plural };
    const named = say('static.title', { name: 'ALL DAY RELIEF 220 MG CAPLET (naproxen sodium)', ...words });
    const adTitle = unesc(/<title>([^<]*)<\/title>/.exec(allDay)[1]);
    if (named.length <= TITLE_TARGET) assert.ok(adTitle.startsWith(named), adTitle);
    else assert.equal(adTitle, say('static.title', { name: 'ALL DAY RELIEF 220 MG CAPLET', ...words }));
    assert.ok(allDay.includes('<p class="page-generic">FDA nonproprietary name: naproxen sodium</p>'));
  }
  if (stillHere(t, 'PNV-SELECT TABLET')) {
    const pnv = pages.get('PNV-SELECT TABLET').html;
    assert.match(pnv, /<title>PNV-SELECT TABLET: \$[0-9.,]+ average invoice price for 30 tablets/, 'a long multi-ingredient generic name is not in the title');
    assert.match(pnv, /<p class="page-generic">FDA nonproprietary name: [^<]*cupric oxide<\/p>/, 'but it is under the heading');
  }
  for (const [name, { html }] of pages) {
    const t = unesc(/<title>([^<]*)<\/title>/.exec(html)[1]);
    const g = site.model.facts.get(name).genericName;
    if (g && t.startsWith(`${name} (`)) assert.ok(g.length <= TITLE_GENERIC_MAX && !g.includes(','), t);
  }
  // H4: the Part D DrugCost says it is a name-level average, not this NDC's price.
  const ld = JSON.parse(jsonLd(page(SHOWCASE.drug))[0][2]);
  const pd = ld['@graph'][0].mentions.filter((c) => /Medicare Part D/.test(c.costOrigin));
  assert.ok(pd.length >= 1);
  for (const c of pd) assert.match(c.costOrigin, /across every strength and form sold under “Aripiprazole”, before rebates, not specific to these NDCs; Medicare's price is not your price/);
});

test('decision 49: a sublingual tablet starts at 30 and its page gives the reason; a shipping case starts at one inner unit', (t) => {
  if (stillHere(t, 'BUPRENORPHINE 8 MG TABLET SL')) {
    const bup = pages.get('BUPRENORPHINE 8 MG TABLET SL').html;
    assert.match(unesc(/<title>([^<]*)<\/title>/.exec(bup)[1]), /: \$[0-9.,]+ average invoice price for 30 tablets/);
    const why = sectionText(bup, 'h-faq');
    assert.match(why, /as a tablet taken under the tongue \(dosage form “TABLET”, route “SUBLINGUAL”\)/);
    assert.match(why, /OpenBill counts a tablet or film taken under the tongue or against the cheek as an oral solid/);
  }
  // A shipping case of 36 cartons of one 42.5 g tube each (NDC 00430-3754-14 in FDA's NDC Directory).
  if (!stillHere(t, 'ESTRACE 0.01% CREAM')) return;
  const est = pages.get('ESTRACE 0.01% CREAM').html;
  const estSum = sum(site.model.byName.get('ESTRACE 0.01% CREAM'));
  assert.equal(estSum.quantity.qty, 42.5, 'one carton, not the case');
  const estPack = formatMoney(estSum.pack.min.value);
  assert.ok(unesc(/<title>([^<]*)<\/title>/.exec(est)[1]).includes(`: ${estPack} average invoice price for 42.5 grams`), 'the title quotes the pack, from the core');
  assert.match(sectionText(est, 'h-faq'), /is a shipping case of 36 cartons, 1,530 g in all: a wholesale pack of identical units, so OpenBill counts one carton of it\. So the card starts at one carton: 42\.5 GM\./);
});

// W22: one NDC without the Medicare figure is "the other", in the singular, never "the other 1 do
// not"; and one NDC with it "has" the figure.
test('W22: the Medicare section counts the NDCs with and without the figure in the right number', () => {
  let one = 0;
  for (const [name, { rel, html }] of pages) {
    const ref = sum(site.model.byName.get(name)).reference;
    if (miss(ref) || !ref.without.length) continue;
    const text = sectionText(html, 'h-medicare');
    assert.ok(!/the other 1 do not|\b1 of the product’s [\d,]+ NDCs have\b/.test(text), `${rel}: ${text}`);
    if (ref.without.length === 1) {
      one += 1;
      assert.match(text, /NDCs (has|have) this Medicare figure; the other does not, and the interactive card says why\./, rel);
    } else {
      assert.match(text, /; the other [\d,]+ do not, and the interactive card says why for each\./, rel);
    }
  }
  assert.ok(one >= 1, 'the sample has a product with one NDC without the figure');
});

test('decision 79: every drug page links the help page; an insulin page carries Medicare’s insulin line, no other page does', (t) => {
  let insulin = 0;
  for (const [name, { rel, html }] of pages) {
    const links = html.slice(html.indexOf('aria-labelledby="h-links"'), html.indexOf('</section>', html.indexOf('aria-labelledby="h-links"')));
    assert.ok(links.includes('href="../../help/"'), `${rel}: the links section links the help page`);
    assert.ok(html.slice(html.indexOf('<footer')).includes('href="../../help/"'), `${rel}: the footer links the help page`);
    const has = html.includes('data-help="insulin_35"');
    assert.equal(has, isInsulin(site.model.byName.get(name)), `${rel}: the insulin line follows FDA's class`);
    if (!has) continue;
    insulin += 1;
    const box = html.slice(html.indexOf('<div class="help-insulin-box">'), html.indexOf('</div>', html.indexOf('<div class="help-insulin-box">')));
    assert.ok(textOf(box).includes(INSULIN_LINE), `${rel}: the line in the spec's words`);
    assert.ok(textOf(box).includes(NOT_YOUR_PRICE), `${rel}: Medicare's price is not your price`);
    assert.match(box, /<span class="chip chip-published">/, `${rel}: the figure's state`);
    assert.ok(textOf(box).includes(provTexts([insulinView(site.model.dataDate).record])[0]), `${rel}: its source line: Medicare.gov, the page, its year, the date read`);
    assert.ok(box.includes('href="../../help/#insulin"'), `${rel}: the help page's insulin route`);
    assert.ok(bannedIn(textOf(box)).length === 0, rel);
  }
  // BASAGLAR is insulin glargine, LANTUS’s class (the browser test opens LANTUS itself); one pin
  // fewer keeps the sample inside its bound.
  if (stillHere(t, 'BASAGLAR 100 UNIT/ML KWIKPEN')) assert.ok(pages.get('BASAGLAR 100 UNIT/ML KWIKPEN').html.includes('data-help="insulin_35"'), 'an insulin glargine has the line');
  if (stillHere(t, 'MOUNJARO 5 MG/0.5 ML PEN')) assert.ok(!pages.get('MOUNJARO 5 MG/0.5 ML PEN').html.includes('data-help="insulin_35"'), 'a GIP agonist does not');
  assert.ok(insulin >= 1, 'the sample has an insulin page');
  // The help page itself: built, no script, the site CSP, and in the sitemap (above).
  const help = fs.readFileSync(path.join(site.out, 'help', 'index.html'), 'utf8');
  assert.equal(meta(help, 'http-equiv', 'Content-Security-Policy'), SITE_CSP);
  assert.ok(!/<script/i.test(help), 'no script on the help page');
  assert.equal(meta(help, 'name', 'robots'), null, 'the help page is indexed');
  assert.deepEqual(bannedIn(textOf(help)), []);
});

test('every sampled page: its preview card opens with the same quantity line as the page’s card', () => {
  // The verifier's sweep found "Per unit: no single pack total" on the page and "Per unit; no
  // single pack total" on the preview card of the 12 products priced in different units.
  let perUnit = 0;
  for (const [name, { html }] of pages) {
    const kicker = /<p class="card-kicker">([^<]*)<\/p>/.exec(html)[1];
    const og = renderOgHtml(site.model, site.model.byName.get(name), { css: '.og{}' });
    assert.equal(/<p class="qty">([^<]*)<\/p>/.exec(og)[1], kicker, name);
    if (kicker === 'Per unit: no single pack total') perUnit += 1;
  }
  assert.ok(perUnit >= 1, 'the sample has a product priced in different units');
});

// SITE-22 (decision 97): the site's card, shared by the home page, the lists, the press kit and the
// help page, showed the showcase's prices; it shows what OpenBill is and no drug's figures.
test('the site’s own preview card shows no drug and no figure', () => {
  const card = renderOgHtml(site.model, site.model.byName.get(SHOWCASE.drug), { css: '.og{}', site: true });
  const text = textOf(card.slice(card.indexOf('<body>')));
  assert.doesNotMatch(text, /\$|\d\.\d|×/, `no price or multiple: ${text}`);
  assert.ok(!text.includes(SHOWCASE.drug), 'no drug name');
  assert.ok(text.includes(say('og.site_head')));
  assert.ok(text.includes(NOT_YOUR_PRICE));
  assert.ok(text.includes(`NADAC file of ${doc.sources.nadac.as_of_date}`));
  assert.ok(text.includes(`${site.model.products.length.toLocaleString('en-US')} drug products`));
  assert.doesNotMatch(card, /<script|\son[a-z]+=/i);
});

test('the preview cards render with no script able to run and no request allowed (SEC-6)', () => {
  const html = renderOgHtml(site.model, site.model.byName.get(SHOWCASE.drug), { css: '.og{}' });
  assert.doesNotMatch(html, /<script|\son[a-z]+=/i);
  // JavaScript is off in the rendering context, every request is aborted, and a dialog stops the
  // build. (No CSP meta in the card markup: on one reused page it made each card slower than the
  // last, 6 s to 15 s per 100 cards within 500, measured on 2026-10-18.)
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'site.mjs'), 'utf8');
  assert.match(src, /javaScriptEnabled: false/);
  assert.match(src, /page\.on\('dialog'/);
});

test('sitemapXml and the command line', () => {
  assert.equal(
    sitemapXml([
      { path: 'drug/b/', lastmod: '2026-10-18' },
      { path: '', lastmod: '2026-10-17' },
    ]),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>${SITE_URL}</loc><lastmod>2026-10-17</lastmod></url>\n<url><loc>${SITE_URL}drug/b/</loc><lastmod>2026-10-18</lastmod></url>\n</urlset>\n`,
  );
  assert.throws(() => sitemapXml([{ path: 'x/', lastmod: 'today' }]), /lastmod/);
  assert.deepEqual(parseArgs(['--out', 'x', '--limit', '3', '--no-og', '--only', 'A']), { out: 'x', limit: 3, og: false, only: ['A'] });
  assert.throws(() => parseArgs(['--limit', '3']), /usage/);
  assert.throws(() => parseArgs(['--out', 'x', '--bogus']), /unknown option/);
});

// ---------------------------------------------------------------- decision 95: price over time

const CAUSE_WORDS = /\b(because|due to|caused|owing|thanks to|result of|led to|after|shortage|competition|launch|patent|discontinu\w*)\b/i;

test('decision 95: the same-year check where core gives one, the since-January line, and every week drawn and listed', () => {
  const weeks = doc.sources.nadac.history.weeks;
  const seen = { shown: 0, missing: 0, lead: 0, since: 0, chart: 0 };
  for (const [name, { rel, html }] of pages) {
    const p = site.model.byName.get(name);
    const s = sum(p);
    // The same-year check: its sentence, its chip and the required line in one paragraph, its source.
    const y = s.same_year;
    const block = /<div class="same-year" data-same="(shown|missing)">([\s\S]*?)<\/div>\n/.exec(html);
    if (!y) assert.equal(block, null, `${rel}: no same-year check`);
    else if (miss(y)) {
      seen.missing += 1;
      assert.equal(block[1], 'missing', rel);
      assert.ok(block[2].includes(`<span class="unknown">${esc(UNKNOWN)}</span>`) && block[2].includes(`>${esc(y.reason)}</p>`), `${rel}: "We don't know yet" and why`);
      assert.doesNotMatch(block[2], /chip|data-prov/, `${rel}: no figure, no chip, no source`);
    } else {
      seen.shown += 1;
      assert.equal(block[1], 'shown', rel);
      assert.ok(block[2].includes(`<p class="same-line"><span data-figure="same-year">${esc(y.text)}</span> <span class="chip chip-estimated">`), `${rel}: the sentence and its estimated chip`);
      assert.ok(block[2].includes(`<strong class="same-not-yours">${esc(NOT_YOUR_PRICE)}</strong></p>`), `${rel}: Medicare's price is not your price, in the same paragraph`);
      assert.match(block[2], /<p class="prov mono" data-prov="same-year">OpenBill calculation · [^<]+ \+ nadac-[^<]+-2024\.csv · Part D 2024-01-01 to 2024-12-31 [^<]+ · NADAC eff\. 2024-\d\d-\d\d \(file of 2024-07-03, retrieved [^<]+\)<\/p>/, `${rel}: the source line names both files and the mid-year week`);
      assert.doesNotMatch(y.text, /×/, `${rel}: "times", never ×`);
      assert.match(y.text, / times$/, rel);
      if (s.compare.lead) seen.lead += 1;
    }
    // The since-January line: filed, two NADAC figures, no cause.
    const t = s.since_january;
    const since = figureSection(html, 'since-january');
    if (!t) assert.equal(since, null, `${rel}: no since-January line`);
    else {
      seen.since += 1;
      assert.ok(since.includes(`data-figure="since-january">${esc(t.text)} <span class="chip chip-filed">`), `${rel}: the line and its filed chip`);
      assert.ok(since.includes(esc(t.note)), `${rel}: what it does not say`);
      assert.match(t.text, /^Since 20\d\d-01-\d\d: \$/, `${rel}: ${t.text}`);
      assert.equal((since.match(/data-prov="since-january"/g) || []).length, 2, `${rel}: both figures' source lines`);
      assert.doesNotMatch([t.text, t.note, t.ndcs_line || ''].join(' '), CAUSE_WORDS, `${rel}: no cause words`);
    }
    // Every weekly file of the year, drawn and listed, on a product whose weekly NADAC moved enough.
    const moved = productWeeklyMove(p.rows, weeks.length) >= SINCE_JANUARY_FACTOR;
    const svg = /<svg class="weekly-chart"[\s\S]*?<\/svg>/.exec(html);
    const table = /<table class="compare weekly-table" data-weeks="(\d+)">[\s\S]*?<tbody>\n([\s\S]*?)\n<\/tbody>/.exec(html);
    assert.equal(Boolean(svg), moved, `${rel}: a chart only where the price moved ${SINCE_JANUARY_FACTOR} times`);
    assert.equal(Boolean(table), moved, `${rel}: a table with the chart`);
    if (!moved) continue;
    seen.chart += 1;
    // The chart passes the page's CSP as it is: presentation attributes, no style, script, link or URL.
    assert.doesNotMatch(svg[0], /\sstyle\s*=|<style|<script|\son[a-z]+\s*=|href|url\(|<image|<foreignObject/i, `${rel}: the chart needs nothing the CSP does not allow`);
    assert.match(svg[0], /^<svg class="weekly-chart" viewBox="0 0 \d+ \d+" role="img" aria-label="[^"]+" focusable="false">/, `${rel}: an image with a text alternative`);
    assert.match(svg[0], /<path d="M[\d. HVM]+" fill="none" stroke="currentColor" stroke-width="2"\/>/, `${rel}: one step path`);
    // No text in the drawing, which shrinks to a phone's width: its edges are the page's own text (decision 99).
    assert.doesNotMatch(svg[0], /<text/, `${rel}: no text in the chart`);
    assert.match(html, /<p class="weekly-edge" aria-hidden="true">Highest: \$[\d,.]+<\/p>\n<svg class="weekly-chart"[\s\S]*?<\/svg>\n<p class="weekly-edge" aria-hidden="true">Lowest: \$[\d,.]+<\/p>/, `${rel}: the highest and lowest beside the chart`);
    // One table row per weekly file of the year, in order.
    const trs = table[2].split('\n');
    assert.equal(Number(table[1]), weeks.length, `${rel}: data-weeks`);
    assert.equal(trs.length, weeks.length, `${rel}: one row per weekly file`);
    trs.forEach((tr, i) => assert.ok(tr.startsWith(`<tr><th scope="row">${weeks[i]}</th>`), `${rel}: row ${i} is ${weeks[i]}`));
    assert.ok(html.includes(esc(say('static.weekly.note'))), `${rel}: what the chart does not say`);
  }
  for (const [k, v] of Object.entries(seen)) if (FULL_ENOUGH || (k !== 'since' && k !== 'chart')) assert.ok(v > 0, `${k}: ${JSON.stringify(seen)}`);
});

test('decision 95: TRESIBA FLEXTOUCH 100 UNIT/ML is Not compared for time, its same-year check about 0.99 times, and a since-January line', (t) => {
  const NAME = 'TRESIBA FLEXTOUCH 100 UNIT/ML';
  if (!stillHere(t, NAME)) return;
  if (!FULL_ENOUGH || !doc.sources.nadac.history.weeks[0].startsWith('2026-')) {
    t.diagnostic(`${NAME}'s price moved during 2026; this file's first week is ${doc.sources.nadac.history.weeks[0]}, so its checks did not run`);
    return;
  }
  const { rel, html } = pages.get(NAME);
  const s = sum(site.model.byName.get(NAME));
  assert.equal(s.compare.form, 'time_gap', rel);
  assert.equal(s.compare.hero, 'Not compared');
  assert.ok(Math.abs(s.same_year.record.value - 0.99) < 0.02, `${s.same_year.record.value}`);
  assert.match(s.same_year.text, /^Same year: 2024 Part D \$[\d.]+ per mL over NADAC \$[\d.]+ per mL in the file of 2024-07-03 = 0\.9\d times$/);
  assert.ok(html.includes(esc(s.same_year.text)), rel);
  // The time line stays: the comparison's own reason it is not made.
  assert.ok(s.compare.lines.some((l) => l.key.startsWith('compare.time')), JSON.stringify(s.compare.lines.map((l) => l.key)));
  assert.match(s.since_january.text, /^Since 2026-01-07: \$[\d,.]+ to \$[\d,.]+ for /);
});
