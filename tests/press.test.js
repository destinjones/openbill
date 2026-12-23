// The press kit (press/index.html, src/build/presspage.js) and the reveal clip's frames
// (src/build/reveal.js), decision 51. The site is built for the showcase alone, without images,
// and the page is checked against the core: every number on it is the one core computes from
// data/drugs.json, the DOIs are CITATION.cff's, the honesty lines are verbatim, and every link
// resolves. The pictures themselves are rendered and checked in tests/browser/press.spec.js.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildSite, readData, ROOT, appDefault } from '../tools/site.mjs';
import { SITE_CSP, SHOWCASE, METHODOLOGY_ANCHORS } from '../src/build/drugpage.js';
import { PRESS_PATH, PRESS_SHOTS, PRESS_WORDMARKS, pressMediaFiles, citationDois, renderPressPage, renderWordmarkHtml } from '../src/build/presspage.js';
import { REVEAL_LAYOUTS, REVEAL_DURATION_CS, REVEAL_FRAME_CS, revealFacts, revealTimeline, revealQuery, renderRevealHtml } from '../src/build/reveal.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, defaultQuantity, partDNameContext, formatSpreadMultiple, multipleWords, multipleBaseRate } from '../src/core/rules.js';
import { HONESTY, NOT_YOUR_PRICE, say } from '../src/core/words.js';
import { formatMoney, formatCount } from '../src/core/money.js';
import { esc } from '../src/core/esc.js';
import { SITE_URL, REPO_URL, FAVICON } from '../src/core/config.js';
import { showcaseFigures, readmeCheck, showcaseSummary } from '../tools/showcase.mjs';

const { doc } = readData();
const rows = linkRows(doc);
const products = groupProducts(rows);
const context = partDNameContext(rows);
const miss = (x) => !x || x.missing === true;
const show = products.find((p) => p.name === SHOWCASE.drug);
// The options the static pages give summarizeProduct() (drugFacts() in src/build/drugpage.js): the
// fee table for F4 (mcd-25) and the sources for its provenance.
const OPTS = { partDContext: context, fees: doc.medicaid_dispensing_fees, sources: doc.sources };
const s = summarizeProduct(show.rows, defaultQuantity(show).qty, OPTS);
const CFF = fs.readFileSync(path.join(ROOT, 'CITATION.cff'), 'utf8');

let tmp;
let site;
let html;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openbill-press-'));
  site = await buildSite({ out: path.join(tmp, 'site'), only: [SHOWCASE.drug], og: false, checkAnchors: false, log: () => {} });
  html = fs.readFileSync(path.join(site.out, 'press', 'index.html'), 'utf8');
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

function unesc(t) {
  return String(t)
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

function meta(page, attr, key) {
  const m = new RegExp(`<meta ${attr}="${key}" content="([^"]*)">`).exec(page);
  return m ? unesc(m[1]) : null;
}

function figure(page, key) {
  // The multiple is drawn with ×, hidden from screen readers, which hear its words instead.
  const m = new RegExp(`<span class="[^"]*" data-figure="${key}"(?: aria-hidden="true")?>([^<]*)</span>`).exec(page);
  return m ? unesc(m[1]) : null;
}

function count(page, key) {
  const m = new RegExp(`data-count="${key}">([^<]*)</span>`).exec(page);
  return m ? m[1] : null;
}

/** Every URL the page refers to: href, src and srcset. */
function urls(page) {
  return [...page.matchAll(/\s(?:href|src|srcset)="([^"]*)"/g)].map((m) => unesc(m[1]));
}

/** The core's own figures for the showcase, worked out here from summarizeProduct(). */
const want = {
  pharmacy: formatMoney(s.pack.min.value),
  medicare: formatMoney(s.reference.pack.min.value),
  spread: formatSpreadMultiple(s.spread.range.min.value),
  year: s.reference.range.min.period.slice(0, 4),
  // F4, NADAC + the median Medicaid dispensing fee (stage 2, mcd-25), in place of the cost-plus figure.
  f4: formatMoney(s.medicaid_fee.min.value),
};
/** The multiple in words, as a screen reader and running text say it ("13.1 times"). */
const WORDS = s.compare.words;
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

// ---------------------------------------------------------------- the page

test('the showcase still suits the press kit: one pack total, a Part D figure, a multiple that is not extreme', () => {
  assert.ok(!miss(s.pack) && s.pack.same, 'one pack total');
  assert.ok(!miss(s.reference) && s.reference.kind === 'part_d' && s.reference.pack.same, 'one Part D figure');
  assert.ok(!miss(s.spread) && !s.spread.extreme && s.spread.range.min.value === s.spread.range.max.value, 'one multiple, not extreme');
  // Stage 2's comparison (summarizeProduct().compare) shows that same multiple, on the plain form.
  assert.equal(s.compare.kind, 'part_d');
  assert.ok(s.compare.shown, 'the card shows a multiple');
  assert.equal(s.compare.form, 'plain');
  assert.equal(s.compare.hero, want.spread);
  assert.match(WORDS, /^\d+(\.\d)? times$/);
  assert.ok(!miss(s.medicaid_fee) && !s.medicaid_fee.held && s.medicaid_fee.same, 'one F4 figure');
  // A refresh moves these figures. Their shape is held here, the figures themselves come from the
  // core, and tools/showcase.mjs prints them into the refresh pull request for a person to re-check
  // (decisions 45 and 55).
  assert.match(want.pharmacy, /^\$[\d,]+\.\d{2}$/);
  assert.match(want.medicare, /^\$[\d,]+\.\d{2}$/);
  assert.match(want.spread, /^\d+(\.\d)?×$/);
  assert.match(want.year, /^20\d{2}$/);
  assert.match(want.f4, /^\$[\d,]+\.\d{2}$/);
});

test('tools/showcase.mjs reports the core’s figures, the same ones this page shows', () => {
  const f = showcaseFigures(doc);
  assert.deepEqual({ pharmacy: f.pharmacy, medicare: f.medicare, spread: f.spread, year: f.year, f4: f.f4 }, want);
  assert.equal(f.drug, SHOWCASE.drug);
  assert.equal(f.qty, defaultQuantity(show).qty);
  assert.equal(f.asOf, doc.sources.nadac.as_of_date);
  const text = showcaseSummary(doc, README);
  for (const v of Object.values(want)) assert.ok(text.includes(v), `the pull request summary has ${v}`);
});

test('the README, when it claims this data’s NADAC week, states this data’s showcase figures', (t) => {
  const f = showcaseFigures(doc);
  const c = readmeCheck(README, f);
  assert.ok(c.week, 'the README says which NADAC week it describes: "NADAC week of YYYY-MM-DD"');
  if (!c.current) {
    // A refresh pull request: the README describes the week before, which is true of that week.
    t.diagnostic(`The README describes NADAC week ${c.week}; this data is ${f.asOf}. Update it for this refresh: ${f.pharmacy}, ${f.medicare}, ${f.spread}.`);
  } else assert.deepEqual(c.missing, [], `the README says NADAC week ${c.week} but lacks these figures`);
  // The check itself: a README that claims the week with last week's numbers is caught.
  const stale = `NADAC week of ${f.asOf}. Average invoice price $0.01. Medicare Part D gross cost $0.02: 2.0 times.`;
  const bad = readmeCheck(stale, f);
  assert.equal(bad.current, true);
  assert.deepEqual(bad.missing, [f.pharmacy, f.medicare, f.spreadWords]);
  assert.equal(readmeCheck('NADAC week of 2001-01-01.', f).current, false);
});

test('press/index.html: static, no script at all, the site CSP and stylesheet, canonical and preview tags', () => {
  assert.ok(html.startsWith('<!doctype html>\n<html lang="en">'));
  assert.equal(meta(html, 'http-equiv', 'Content-Security-Policy'), SITE_CSP);
  assert.doesNotMatch(html, /<script/i, 'no script, not even JSON-LD');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no event handler attribute');
  assert.doesNotMatch(html, /\sstyle\s*=|<style|javascript:/i, 'no inline style or javascript: URL');
  assert.match(html, /<link rel="stylesheet" href="\.\.\/assets\/site\.css">/);
  assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}press/">`));
  assert.equal(meta(html, 'property', 'og:url'), `${SITE_URL}press/`);
  assert.equal(meta(html, 'property', 'og:image'), `${SITE_URL}og/site.png`);
  assert.equal(unesc(/<title>([^<]*)<\/title>/.exec(html)[1]), 'Press kit | OpenBill');
  assert.ok(html.includes('<h1 class="page-title">Press kit</h1>'));
  const sitemap = fs.readFileSync(path.join(site.out, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, new RegExp(`<url><loc>${SITE_URL}press/</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod></url>`));
  assert.equal(site.press.file, `${PRESS_PATH}index.html`);
});

test('the headline numbers are core’s: figures, states, the Part D year, and every source line', () => {
  assert.equal(figure(html, 'pharmacy'), want.pharmacy);
  assert.equal(figure(html, 'medicare'), want.medicare);
  assert.equal(figure(html, 'spread'), want.spread);
  assert.equal(figure(html, 'f4'), want.f4);
  // The multiple is heard in words (decision 59), and F4 follows the comparison (decision 70).
  assert.ok(html.includes(`data-figure="spread" aria-hidden="true">${want.spread}</span><span class="visually-hidden">${esc(WORDS)}</span>`));
  const chips = [...html.matchAll(/data-figure="(pharmacy|medicare|spread|f4)"(?: aria-hidden="true")?>[^<]*<\/span>(?:<span class="visually-hidden">[^<]*<\/span>)? <span class="chip chip-([a-z]+)">/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(chips, [
    ['pharmacy', s.pack.min.state],
    ['medicare', s.reference.range.state],
    ['spread', s.compare.multiple.state],
    ['f4', 'estimated'],
  ]);
  assert.equal(s.compare.multiple.state, 'estimated');
  // The stage 2 labels (press.card.labels, label.f4).
  assert.ok(html.includes(`<h3 id="press-ph" class="fig-label">${esc(say('press.card.labels', {}, 0))}</h3>`));
  assert.ok(html.includes(`<h3 id="press-md" class="fig-label">${esc(s.reference.label)}</h3>`));
  assert.ok(html.includes(`<h3 id="press-sp" class="fig-label">${esc(say('press.card.labels', {}, 1))}</h3>`));
  assert.ok(html.includes(`<h3 id="press-f4" class="fig-label">${esc(say('label.f4'))}</h3>`));
  const text = textOf(html);
  assert.ok(text.includes(`The ${want.year} average across every strength and form sold under the name`), 'the Part D figure is a name-level average');
  assert.ok(text.includes(say('press.card_note_partd', { pd_year: want.year })), 'press.card_note_partd, whole');
  // Every line of the comparison, from core, with its key; who keeps the difference among them.
  for (const l of s.compare.lines) assert.ok(html.includes(`data-line="${l.key}">${esc(l.text)}</p>`), `the comparison line ${l.key}`);
  assert.ok(s.compare.lines.some((l) => l.key === 'compare.f2'), 'the who-keeps line (compare.f2)');
  assert.ok(text.includes(say('note.f4.hero')), 'the F4 note');
  assert.ok(text.includes(s.medicaid_fee.formula), 'the F4 formula');
  assert.match(html, /data-prov="pharmacy">CMS NADAC · nadac-[^<]+\.csv · eff\. \d{4}-\d{2}-\d{2}/);
  assert.match(html, /data-prov="medicare">Medicare Part D · DSD_PTD_[^<]+ · eff\. /);
  assert.match(html, /data-prov="spread">OpenBill calculation · /);
  assert.match(html, /data-prov="f4">OpenBill calculation · nadac-[^<]+ \+ medicaid-[^<]+/);
  assert.ok(html.includes(`<p class="prov mono" data-prov="f4-fees">${esc(say('fresh.fees'))}</p>`));
  // The order on the card: the two figures, the comparison, then F4.
  const at = (k) => html.indexOf(`data-figure="${k}"`);
  assert.ok(at('pharmacy') < at('medicare') && at('medicare') < at('spread') && at('spread') < at('f4'), 'pharmacy, Medicare, the comparison, F4');
  assert.ok(html.includes('<strong>Medicare&#39;s price is not your price.</strong>'), 'not your price, next to the Medicare figure');
  // The links to the showcase's own page and card.
  const slug = site.model.slugs.get(SHOWCASE.drug);
  assert.ok(html.includes(`href="../drug/${slug}/"`));
  assert.ok(html.includes(`href="../#drug=${esc(encodeURIComponent(SHOWCASE.drug))}&amp;qty=${SHOWCASE.qty}"`));
});

test('the counts are the build’s: products, NDCs and products with a Medicare figure', () => {
  assert.equal(count(html, 'products'), formatCount(products.length));
  assert.equal(count(html, 'ndcs'), formatCount(new Set(rows.map((r) => r.ndc)).size));
  const all = products.map((p) => summarizeProduct(p.rows, defaultQuantity(p).qty, OPTS));
  const withMedicare = all.filter((x) => !miss(x.reference)).length;
  assert.equal(count(html, 'medicare'), formatCount(withMedicare));
  // press.base_rate (W06, decision 86), worked out here: every product whose card shows a Part D
  // multiple, its middle multiple, the share at or above the showcase's, and how many are below 0.95.
  const values = all.filter((x) => x.compare.shown && x.compare.kind === 'part_d').map((x) => x.compare.multiple.min.value);
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const mine = s.compare.multiple.min.value;
  const atOrAbove = Math.ceil((100 * values.filter((v) => v >= mine).length) / values.length);
  const below = values.filter((v) => v < 0.95).length;
  const rate = say('press.base_rate', { n_partd: formatCount(values.length), median_multiple: multipleWords(mid), at_or_above_pct: `${atOrAbove}%`, showcase_multiple: multipleWords(mine), n_below: formatCount(below) });
  assert.ok(html.includes(`<p data-line="press.base_rate">${esc(rate)}</p>`), rate);
  const core = multipleBaseRate(all, s);
  assert.deepEqual([core.n, core.median, core.mine, core.at_or_above_pct, core.below], [values.length, mid, mine, atOrAbove, below], 'the core works it out the same way');
  assert.ok(below > 0 && below < values.length, `some cards are below 0.95 times, not all: ${below}`);
  assert.doesNotMatch(html, /not so large that the two may not measure the same thing/, 'W06: the line is gone');
  // Source dates: every source in the build with its file and dates.
  for (const src of Object.values(doc.sources)) {
    assert.ok(html.includes(esc(src.source_file)), `${src.source_file} is listed`);
    if (src.as_of_date) assert.ok(html.includes(`as of ${src.as_of_date}`));
    assert.ok(html.includes(`retrieved ${src.retrieved_date}`));
  }
});

test('the paragraph to paste: one paragraph, every number and date in it from the build, the DOI from CITATION.cff', () => {
  const m = /<blockquote class="paste"><p>([^<]*)<\/p><\/blockquote>/.exec(html);
  assert.ok(m, 'one plain paragraph, no markup inside');
  const p = unesc(m[1]);
  assert.equal(p, site.press.paragraph);
  for (const bit of [
    SITE_URL,
    `${formatCount(products.length)} drug products`,
    `${formatCount(rows.length)} National Drug Codes`,
    `NADAC) file of ${doc.sources.nadac.as_of_date}`,
    `Take aripiprazole 10 mg tablets: for ${s.quantity.vars.qty_phrase}, the average invoice price is ${want.pharmacy}.`,
    `Medicare Part D's ${want.year} gross cost per ${s.quantity.vars.unit_word},`,
    `comes to ${want.medicare} for ${s.quantity.vars.qty_phrase}, ${WORDS} the average invoice price, a comparison OpenBill labels estimated.`,
    'No public file says who keeps the difference.',
    `Adding the median state Medicaid dispensing fee of ${s.medicaid_fee.fee.text} to NADAC gives ${want.f4}, an estimate, not a cash price.`,
    NOT_YOUR_PRICE,
    `(DOI ${citationDois(CFF)[0].doi})`,
  ]) {
    assert.ok(p.includes(bit), `the paragraph says ${JSON.stringify(bit)}`);
  }
  // Every number in it is one of the build's, a date, or the DOI: none typed by hand.
  const multiple = /^(\d+(?:\.\d)?) times$/.exec(WORDS)[1];
  const allowed = new Set([want.pharmacy, want.medicare, multiple, want.year, want.f4, s.medicaid_fee.fee.text, formatCount(products.length), formatCount(rows.length), '30', '10']);
  const scrubbed = p
    .replace(SITE_URL, '')
    .replace(/\d{4}-\d{2}-\d{2}/g, '')
    .replace(/10\.5281\/zenodo\.\d+/g, '');
  for (const n of scrubbed.match(/\$?\d[\d,]*(\.\d+)?×?/g) || []) assert.ok(allowed.has(n), `${n} in the paragraph is not one of the build's numbers`);
  // press.mfp_example: the negotiated-price example names FDA's brand as the slot's sample does
  // ("Eliquis 5 mg"), never the NADAC name twice over, and sets no multiple against the price.
  const mfp = /<p data-line="press\.mfp_example">([^<]*)<\/p>/.exec(html);
  assert.ok(mfp, 'the negotiated-price example');
  const mfpText = unesc(mfp[1]);
  assert.match(mfpText, /^Eliquis 5 mg is one of \d+ drugs with a Medicare negotiated price in \d{4}: \$\d+\.\d+ per tablet, or \$[\d,]+\.\d{2} for \d+\./);
  assert.doesNotMatch(mfpText, /×|\btimes\b/);
  assert.ok(mfpText.endsWith(NOT_YOUR_PRICE));
});

test('the DOIs are CITATION.cff’s, each linked at doi.org', () => {
  const dois = citationDois(CFF);
  assert.deepEqual(
    dois.map((d) => d.doi),
    ['10.5281/zenodo.23457871', '10.5281/zenodo.23457872'],
  );
  assert.match(CFF, new RegExp(`^doi: "${dois[0].doi.replace(/\./g, '\\.')}"$`, 'm'), 'the first listed DOI is the all-versions DOI');
  for (const d of dois) {
    assert.ok(html.includes(`<a href="https://doi.org/${d.doi}" rel="noopener">${d.doi}</a>`), d.doi);
    assert.ok(textOf(html).includes(`${d.description}: ${d.doi}`), `${d.doi} with its description`);
  }
  assert.deepEqual(citationDois('title: "x"\n'), []);
  assert.throws(() => citationDois('identifiers:\n  - type: doi\n    value: "not-a-doi"\n'), /not a DOI/);
});

test('contact through GitHub issues; the five honesty lines verbatim', () => {
  assert.ok(html.includes(`<a href="${REPO_URL}/issues" rel="noopener">`), 'issues link');
  // SITE-13 (decision 97): blank issues are off, so "go through GitHub issues" needs a form to go
  // through: question.yml. No address is invented.
  assert.ok(html.includes(`<a href="${REPO_URL}/issues/new?template=question.yml" rel="noopener">`), 'the question form');
  assert.ok(textOf(html).includes('It needs a free GitHub account, and anyone can read what you write'));
  assert.doesNotMatch(html, /mailto:|tel:|@[a-z0-9-]+\.[a-z]{2,}/i, 'no address or phone number');
  assert.ok(html.includes(`<a href="${REPO_URL}/blob/main/SECURITY.md" rel="noopener">`), 'security goes privately');
  const text = textOf(html);
  for (const h of HONESTY) assert.ok(text.includes(h.text), `honesty line ${h.id}`);
  assert.ok(text.includes('holds every page to these five rules, written by the project’s owner and quoted word for word:'));
});

test('pictures: every one the image step writes is shown and offered for download, and nothing else is referenced', () => {
  const files = pressMediaFiles();
  assert.deepEqual([...files].sort(), [
    'card-360-dark.png',
    'card-360.png',
    'card-desktop.png',
    'openbill-reveal-9x16.gif',
    'openbill-reveal.gif',
    'openbill-reveal.png',
    'openbill-wordmark-on-dark.png',
    'openbill-wordmark.png',
  ]);
  const local = urls(html).filter((u) => /\.(png|gif)$/.test(u));
  assert.deepEqual([...new Set(local)].sort(), [...files].sort());
  for (const f of files) assert.ok(html.includes(`<a href="${f}" download>`), `${f} can be downloaded`);
  // Sizes stated on the page are the layouts' own.
  for (const l of Object.values(REVEAL_LAYOUTS)) assert.ok(html.includes(`<img src="${l.file}" width="${l.width}" height="${l.height}"`), l.file);
  for (const sh of PRESS_SHOTS) assert.ok(html.includes(`<img src="${sh.file}" width="${sh.viewport.width}" height="${sh.viewport.height}"`), sh.file);
  // Alt text carries the figures, and the clip has a still for readers who ask for less motion.
  for (const m of html.matchAll(/<img [^>]*alt="([^"]*)"/g)) assert.ok(unesc(m[1]).length > 40, `alt text: ${m[1]}`);
  // The clip and the card screenshots draw both prices and the comparison, and not F4 (the clip
  // never has; the screenshots end above it, decision 70), so their alt text says those and not F4.
  const alts = [...html.matchAll(/<img src="([^"]*)" [^>]*alt="([^"]*)"/g)].map((m) => [m[1], unesc(m[2])]);
  const drawn = [...Object.values(REVEAL_LAYOUTS).map((l) => l.file), ...PRESS_SHOTS.map((sh) => sh.file)];
  for (const file of drawn) {
    const alt = (alts.find(([src]) => src === file) || [])[1];
    assert.ok(alt, `${file} has alt text`);
    for (const bit of [`average invoice price (NADAC) ${want.pharmacy}`, `${s.reference.label} ${want.medicare}`, `how the two compare, ${WORDS} (estimated)`, NOT_YOUR_PRICE]) assert.ok(alt.includes(bit), `${file}: ${bit}`);
    assert.ok(!alt.includes('Medicaid fee'), `${file}: no F4 in a picture that does not show it`);
  }
  assert.ok(html.includes(`<source media="(prefers-reduced-motion: reduce)" srcset="${REVEAL_LAYOUTS.wide.still}">`));
  // --no-og writes none of them.
  assert.ok(!fs.existsSync(path.join(site.out, 'press', REVEAL_LAYOUTS.wide.file)));
  assert.equal(site.press.media, null);
});

test('every link on the press page resolves in the built site, or is a picture the image step writes, or an https page', () => {
  const media = new Set(pressMediaFiles());
  let n = 0;
  for (const href of urls(html)) {
    n += 1;
    if (href === FAVICON) continue; // the site's icon, inline (SITE-03, decision 97)
    if (/^https:\/\//.test(href)) {
      assert.doesNotThrow(() => new URL(href), href);
      continue;
    }
    if (href === '#main') continue;
    assert.ok(!/^(javascript|data|http):/i.test(href), `unsafe link ${href}`);
    const [pathPart, frag] = href.split('#');
    const target = path.posix.normalize(path.posix.join('press', pathPart));
    assert.ok(!target.startsWith('..'), `${href} leaves the site`);
    const file = target.endsWith('/') || target === '.' ? `${target === '.' ? '' : target}index.html` : target;
    if (frag !== undefined && file === 'methodology.html') assert.ok(METHODOLOGY_ANCHORS.includes(frag), `methodology.html has no #${frag}`);
    if (frag !== undefined && file === 'index.html') assert.match(frag, /^drug=[^&]+&qty=\d+$/, href);
    if (file.startsWith('press/') && media.has(file.slice('press/'.length))) continue;
    assert.ok(fs.existsSync(path.join(site.out, file)), `${href} resolves to ${file}, which is not in the site`);
  }
  assert.ok(n > 30, `checked ${n} links`);
  // Every static page's footer links the press kit.
  const drug = fs.readFileSync(path.join(site.out, 'drug', site.model.slugs.get(SHOWCASE.drug), 'index.html'), 'utf8');
  assert.ok(drug.includes('<a href="../../press/">Press kit</a>'));
});

test('the press page is deterministic and stops the build for a showcase it cannot show', () => {
  const dois = citationDois(CFF);
  const a = renderPressPage(site.model, site.model.byName.get(SHOWCASE.drug), { dois });
  assert.equal(a.html, html, 'the same inputs give the same bytes');
  assert.throws(() => renderPressPage(site.model, site.model.byName.get(SHOWCASE.drug), { dois: [] }), /DOIs/);
  const extreme = site.model.products.find((p) => {
    const x = summarizeProduct(p.rows, defaultQuantity(p).qty, OPTS);
    return x.compare.form === 'extreme' && !miss(x.pack);
  });
  assert.ok(extreme, 'the data has a product with an extreme multiple');
  assert.throws(() => renderPressPage(site.model, extreme, { dois }), /extreme.+Choose another showcase \(decision 45\)/);
  // Nor one whose card shows no multiple, such as a negotiated price (decision 36).
  const unshown = site.model.products.find((p) => {
    const x = summarizeProduct(p.rows, defaultQuantity(p).qty, OPTS);
    return !miss(x.reference) && !x.compare.shown && !miss(x.pack);
  });
  assert.ok(unshown, 'the data has a product with a Medicare figure and no multiple');
  assert.throws(() => renderPressPage(site.model, unshown, { dois }), /shows no multiple.+Choose another showcase \(decision 45\)/);
  const none = site.model.products.find((p) => miss(summarizeProduct(p.rows, defaultQuantity(p).qty, OPTS).reference));
  assert.throws(() => revealFacts(site.model, none), /no Medicare figure/);
});

test('the app opens on the showcase, so the press screenshots show the press page’s numbers', () => {
  const d = appDefault(fs.readFileSync(path.join(ROOT, 'openbill.html'), 'utf8'));
  assert.deepEqual({ drug: d.drug, qty: Number(d.qty) }, { drug: SHOWCASE.drug, qty: SHOWCASE.qty });
  assert.throws(() => appDefault('<html></html>'), /no openbill-build/);
});

// ---------------------------------------------------------------- the reveal clip's frames

test('the reveal timeline: 6 seconds, typed a letter a frame, each beat in order, settling on core’s multiple and holding', () => {
  const f = revealFacts(site.model, site.model.byName.get(SHOWCASE.drug));
  const tl = revealTimeline(f);
  assert.equal(tl.reduce((a, x) => a + x.delay, 0), REVEAL_DURATION_CS);
  assert.ok(tl.slice(0, -1).every((x) => x.delay === REVEAL_FRAME_CS));
  assert.ok(tl.at(-1).delay >= 100, 'it holds for at least a second');
  const q = revealQuery(SHOWCASE.drug);
  assert.equal(q, 'aripiprazole');
  const typed = [...new Set(tl.map((x) => x.state.typed))];
  assert.deepEqual(typed, ['', ...Array.from(q, (_, i) => q.slice(0, i + 1))]);
  // The beats, in the order the brief gives: card, the average invoice price, rule, Medicare, the multiple, sources.
  const firstFull = (key) => tl.findIndex((x) => x.state[key] >= 1);
  const firstSpread = tl.findIndex((x) => x.state.spread !== null);
  const settled = tl.findIndex((x) => x.state.settled);
  const order = [tl.findIndex((x) => x.state.typed === q), firstFull('head'), firstFull('pharmacy'), firstFull('rule'), firstFull('medicare'), firstSpread, settled, firstFull('sources')];
  assert.deepEqual([...order].sort((a, b) => a - b), order, `beats in order: ${order}`);
  // The count-up: from 1.0× to core's multiple, never down, and only the last value carries the chip.
  const values = tl.filter((x) => x.state.spread !== null).map((x) => x.state.spread);
  assert.equal(values[0], '1.0×');
  assert.equal(values.at(-1), want.spread);
  const nums = values.map((v) => Number(v.replace('×', '')));
  for (let i = 1; i < nums.length; i++) assert.ok(nums[i] >= nums[i - 1], `the count-up never goes down: ${values}`);
  assert.equal(tl.filter((x) => x.state.settled).at(0).state.spread, want.spread);
  assert.ok(tl.filter((x) => !x.state.settled).every((x) => x.state.sources === 0), 'the sources come after the multiple settles');
});

test('the reveal frames: core’s figures, states, source lines and the honesty line; nothing shown early', () => {
  const f = revealFacts(site.model, site.model.byName.get(SHOWCASE.drug));
  const tl = revealTimeline(f);
  const css = '.x{}';
  for (const layout of Object.keys(REVEAL_LAYOUTS)) {
    const last = renderRevealHtml(site.model, f, { css, layout, state: tl.at(-1).state });
    assert.doesNotMatch(last, /<script|\son[a-z]+=/i);
    assert.ok(last.includes(`<body class="${layout}">`));
    assert.ok(last.includes(`data-reveal="pharmacy">${want.pharmacy}</span> <span class="chip chip-${s.pack.min.state}">`));
    assert.ok(last.includes(`data-reveal="medicare">${want.medicare}</span> <span class="chip chip-${s.reference.range.state}">`));
    assert.ok(last.includes(`data-reveal="spread">${want.spread}</span> <span><span class="chip chip-estimated">`), 'the settled multiple shows its chip');
    assert.ok(last.includes(`data-reveal="typed">aripiprazole</span>`));
    assert.ok(last.includes('Medicare&#39;s price is not your price.'));
    // The comparison's lead line, then who keeps the difference (compare.f2), both from core.
    assert.ok(last.includes(`<p class="sentence">${esc(s.compare.lines[0].text)}</p>`));
    assert.ok(last.includes(`<p class="caveat">${esc(s.compare.lines.find((l) => l.key === 'compare.f2').text)}</p>`));
    // The stage 2 labels (reveal.labels) and the Medicare figure's own name with its year.
    assert.ok(last.includes(`<h2 class="label">${esc(say('reveal.labels', {}, 0))}</h2>`));
    assert.ok(last.includes(`<h2 class="label">${esc(s.reference.label)}</h2>`));
    assert.ok(last.includes(`<h2 class="label">${esc(say('reveal.labels', {}, 1))}</h2>`));
    assert.match(last, /<p class="prov">CMS NADAC · nadac-[^<]+ · eff\. /);
    assert.match(last, /<p class="prov">Medicare Part D · DSD_PTD_/);
    assert.ok(last.includes(`Data year ${want.year}, every strength and form together`));
    assert.ok(last.includes(esc(HONESTY.find((h) => h.id === 'range').text)));
    assert.doesNotMatch(last, /style="[^"]*opacity/, 'everything is fully shown at the end');
    const first = renderRevealHtml(site.model, f, { css, layout, state: tl[0].state });
    assert.equal((first.match(/style="opacity:0"/g) || []).length, 5, 'the card head, both figures, the multiple and the source lines start hidden');
    assert.match(first, /<div class="rule" style="transform:scale[XY]\(0\)">/, 'the rule starts undrawn');
    assert.match(first, /<div class="sources" style="opacity:0">/);
  }
  assert.throws(() => renderRevealHtml(site.model, f, { css: '</style>', layout: 'wide', state: tl[0].state }), /CSS/);
  assert.throws(() => renderRevealHtml(site.model, f, { css, layout: 'square', state: tl[0].state }), /layout/);
  assert.deepEqual(
    Object.values(REVEAL_LAYOUTS).map((l) => [l.width, l.height]),
    [
      [1200, 675],
      [540, 960],
    ],
    '16:9 and 9:16',
  );
});

test('the wordmark markup: the stamp alone, no script', () => {
  for (const w of PRESS_WORDMARKS) {
    const page = renderWordmarkHtml({ css: '.x{}', ink: w.ink });
    assert.ok(page.includes(`<body class="wordmark ink-${w.ink}">`));
    assert.ok(page.includes('<span class="stamp-name">OpenBill</span><span class="stamp-sub">drug price receipt</span>'));
    assert.doesNotMatch(page, /<script/);
  }
  assert.throws(() => renderWordmarkHtml({ css: '.x{}', ink: 'red' }), /ink/);
});
