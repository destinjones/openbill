// The press kit, press/index.html (decision 51): the wordmark, screenshots of the card, the reveal
// clip, the headline numbers, a paragraph a journalist can paste, the DOIs, how to get in touch
// and the honesty lines. tools/site.mjs writes it on every deploy, with the pictures it lists
// rendered from the same build (PRESS_MEDIA), so nothing on it goes stale.
//
// DOM-free and pure, like drugpage.js, whose page parts it shares: no fs, no clock, no network.
// Every number comes from data/drugs.json through src/core (drugFacts(), the figures the showcase's
// drug page shows, and the model's own counts); the DOIs come from CITATION.cff, which
// tools/site.mjs reads and passes in. The page has no script at all.

import { html, joinHtml, link, chip, honestyLine, honestyList, provTexts, sourceList, headHtml, masthead, footer, crumbs, page, quantityKicker, appHash, ogImagePath, drugFacts } from './drugpage.js';
import { revealFacts, revealQuery, REVEAL_LAYOUTS, REVEAL_DURATION_CS } from './reveal.js';
import { formatCount, formatUnitPrice } from '../core/money.js';
import { formatSpreadMultiple } from '../core/rules.js';
import { say, fill, swap, SLOTS, NOT_YOUR_PRICE } from '../core/words.js';
import { SITE_URL, APP_NAME, REPO_URL } from '../core/config.js';

/** The press page sits one folder below the site root. */
const UP = '../';

export const PRESS_PATH = 'press/';

/**
 * Screenshots of the app's default card (the showcase), taken from the built openbill.html by
 * tools/shots.mjs: the same three the README shows from docs/img/.
 */
export const PRESS_SHOTS = Object.freeze([
  Object.freeze({ file: 'card-360.png', viewport: Object.freeze({ width: 360, height: 780 }), colorScheme: 'light', isMobile: true, what: 'on a 360px-wide phone screen, light theme' }),
  Object.freeze({ file: 'card-360-dark.png', viewport: Object.freeze({ width: 360, height: 780 }), colorScheme: 'dark', isMobile: true, what: 'on a 360px-wide phone screen, dark theme' }),
  Object.freeze({ file: 'card-desktop.png', viewport: Object.freeze({ width: 1280, height: 800 }), colorScheme: 'light', isMobile: false, what: 'on a 1280×800 desktop screen, light theme' }),
]);

/** The wordmark (the stamp), on a transparent background: dark ink for light backgrounds, light ink for dark ones. */
export const WORDMARK = Object.freeze({ width: 240, height: 80, scale: 4 });
export const PRESS_WORDMARKS = Object.freeze([
  Object.freeze({ file: 'openbill-wordmark.png', ink: 'dark', what: 'dark ink, for light backgrounds' }),
  Object.freeze({ file: 'openbill-wordmark-on-dark.png', ink: 'light', what: 'light ink, for dark backgrounds' }),
]);

/** Every file the image step writes into press/ (tools/site.mjs; skipped with --no-og). */
export function pressMediaFiles() {
  return [
    ...PRESS_WORDMARKS.map((w) => w.file),
    ...PRESS_SHOTS.map((s) => s.file),
    ...Object.values(REVEAL_LAYOUTS).flatMap((l) => [l.file, l.still].filter(Boolean)),
  ];
}

/**
 * The wordmark as a whole page, for tools/site.mjs to screenshot with a transparent background.
 * `css` is src/site/reveal.css (its stamp) with the fonts as data: URIs.
 * @param {{ css: string, ink: 'dark'|'light' }} opts
 * @returns {string}
 */
export function renderWordmarkHtml({ css, ink }) {
  if (typeof css !== 'string' || /<\/style/i.test(css)) throw new Error('renderWordmarkHtml needs the CSS as a string');
  if (ink !== 'dark' && ink !== 'light') throw new Error(`no wordmark ink ${JSON.stringify(ink)}`);
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<style>${css}</style>\n</head>\n<body class="wordmark ink-${ink}">\n<span class="stamp"><span class="stamp-name">${APP_NAME}</span><span class="stamp-sub">drug price receipt</span></span>\n</body>\n</html>\n`;
}

/**
 * The DOIs in CITATION.cff's `identifiers`: [{ doi, description }], in its order.
 * @param {string} cff the text of CITATION.cff
 * @returns {{ doi: string, description: string }[]}
 */
export function citationDois(cff) {
  const out = [];
  const block = /^identifiers:\s*\n((?:[ \t]+.*\n?)+)/m.exec(String(cff));
  if (!block) return out;
  for (const item of block[1].split(/^\s*-\s+/m).slice(1)) {
    const field = (name) => {
      const m = new RegExp(`(?:^|\\n)\\s*${name}:\\s*"?([^"\\n]+?)"?\\s*(?:\\n|$)`).exec(item);
      return m ? m[1].trim() : null;
    };
    if (field('type') !== 'doi') continue;
    const doi = field('value');
    if (!doi || !/^10\.\d{4,9}\/[A-Za-z0-9._;()/:-]+$/.test(doi)) throw new Error(`CITATION.cff: ${JSON.stringify(doi)} is not a DOI`);
    out.push({ doi, description: field('description') || doi });
  }
  return out;
}

// ---------------------------------------------------------------- the numbers

/**
 * The press page's figures and counts, from the model: drugFacts() for the showcase and the
 * counts of the whole build. Counting the products with a Medicare figure reads every product's
 * facts; tools/site.mjs renders the page after the class and A–Z pages, which have worked them out.
 *
 * The base rate (press.base_rate, W06) is computed from the same facts: every product whose drug
 * page shows a Part D multiple, each counted once at its starting quantity by the lower end of its
 * multiple (a range across NDCs is rare), their median, and how high the showcase ranks. The
 * negotiated-price example (press.mfp_example) is ELIQUIS 5 MG TABLET, the spec's example, when
 * its page shows a negotiated price, else the first such product by name.
 * @param {object} model buildModel()
 * @param {{ name: string, rows: object[] }} product the showcase
 */
export function pressFacts(model, product) {
  const f = revealFacts(model, product);
  const ndcs = new Set(model.rows.map((r) => r.ndc)).size;
  const all = model.products.map((p) => drugFacts(model, p));
  const withMedicare = all.filter((x) => !x.medicare.missing).length;
  return { f, products: model.products.length, ndcs, withMedicare, baseRate: baseRate(all, f), mfp: mfpExample(model, all) };
}

/** The middle of a list of numbers. */
function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** press.base_rate's three figures, or null when the showcase has no Part D multiple. */
function baseRate(all, f) {
  const shown = all.filter((x) => x.compare.shown && x.compare.kind === 'part_d');
  const mine = f.compare.shown && f.compare.kind === 'part_d' ? f.compare.multiple.min.value : null;
  if (!shown.length || mine === null) return null;
  const values = shown.map((x) => x.compare.multiple.min.value);
  const rank = values.filter((v) => v > mine).length + 1;
  return { n: shown.length, median: formatSpreadMultiple(median(values)), topPct: Math.ceil((100 * rank) / shown.length) };
}

/** How many selected drugs have a negotiated price starting in a year, from the data (rows, and selected drugs NADAC lacks). */
function selectedDrugs(doc, year) {
  const names = new Set();
  for (const r of doc.rows) if (r.mfp && r.mfp.ipay === year) names.add(r.mfp.selected_drug);
  for (const x of Object.values(doc.mfp_without_nadac || {})) if (x.ipay === year) names.add(x.selected_drug);
  return names.size;
}

/** The negotiated-price example for press.mfp_example, or null. */
function mfpExample(model, all) {
  const live = all.filter((x) => !x.medicare.missing && x.medicare.kind === 'mfp' && x.medicare.pack && x.pharmacy.kind === 'pack');
  const pick = live.find((x) => x.name === 'ELIQUIS 5 MG TABLET') || [...live].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))[0];
  if (!pick) return null;
  const year = Number(pick.medicare.year);
  return { f: pick, year, n: selectedDrugs(model.doc, year) };
}

/** "a generic drug" or "a brand-name drug", from NADAC's rate-setting classes (G, B). */
function drugKind(f) {
  const rc = f.s.rate_classes;
  if (rc.length && rc.every((c) => c === 'G')) return 'a generic drug';
  if (rc.length && rc.every((c) => c === 'B')) return 'a brand-name drug';
  return 'a drug';
}


/** "aripiprazole 10 mg tablets": the showcase's name in running text, plural for a tablet or capsule. */
function runningName(name) {
  const n = name.toLowerCase();
  return /\b(tablet|capsule)$/.test(n) ? `${n}s` : n;
}

/**
 * The paragraph a journalist can paste as it stands (press.paragraph). Every number and date in
 * it is the build's; the showcase has a Part D figure and a multiple (revealFacts() checks).
 * @param {object} model
 * @param {object} pf pressFacts()
 * @param {{ doi: string }[]} dois
 * @returns {string}
 */
export function pressParagraph(model, pf, dois) {
  const { f } = pf;
  const v = f.s.quantity.vars;
  let template = SLOTS['press.paragraph'].text;
  if (!dois[0]) template = swap(template, ' (DOI {doi})', '');
  return fill(template, {
    site: SITE_URL,
    products: formatCount(pf.products),
    ndcs: formatCount(pf.ndcs),
    nadac_asof: model.doc.sources.nadac.as_of_date,
    showcase_name: runningName(f.name),
    qty_phrase: v.qty_phrase,
    nadac_pack: f.pharmacy.text,
    pd_year: f.medicare.year,
    unit_word: v.unit_word,
    partd_pack: f.medicare.text,
    multiple_words: f.compare.words,
    fee: f.f4.fee,
    f4_total: f.f4.text,
    doi: dois[0] ? dois[0].doi : 'none',
  });
}

/** press.base_rate, directly after the paragraph, or null (open question 2: it ships only when computed). */
export function pressBaseRate(pf) {
  const b = pf.baseRate;
  if (!b) return null;
  return say('press.base_rate', { n_partd: formatCount(b.n), median_multiple: b.median, top_pct: `${b.topPct}%` });
}

/** press.mfp_example, the second paragraph, or null. */
export function pressMfpExample(pf) {
  const x = pf.mfp;
  if (!x) return null;
  const f = x.f;
  // "Eliquis 5 mg" (the slot's sample): FDA's brand name, which NADAC and FDA write in capitals, in
  // title case, with the strength from the NADAC name. Without a brand name, the NADAC name alone.
  const raw = f.s.names.proprietary[0];
  const brand = raw ? (/[a-z]/.test(raw) ? raw : raw.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase())) : null;
  const strength = (/\d[\d.,]*\s*(MG|MCG|ML|UNIT)\b/i.exec(f.name) || [''])[0].toLowerCase();
  return say('press.mfp_example', {
    mfp_name: brand ? (strength ? `${brand} ${strength}` : brand) : f.name,
    n_mfp: formatCount(x.n),
    mfp_year: String(x.year),
    mfp_unit: formatUnitPrice(f.medicare.records[0].value, 6),
    unit_word: f.s.unit_words.word,
    mfp_pack: f.medicare.text,
    qty: f.s.quantity.vars.qty,
    nadac_pack: f.pharmacy.text,
  });
}

// ---------------------------------------------------------------- the page

function provBlock(key, lines) {
  return joinHtml(
    lines.map((t) => html`<p class="prov mono" data-prov="${key}">${t}</p>`),
    '\n',
  );
}

function headline(f) {
  const m = f.medicare;
  const c = f.compare;
  const [nadacLabel, compareLabel] = [say('press.card.labels', {}, 0), say('press.card.labels', {}, 1)];
  return html`<section class="card press-card" aria-label="The showcase figures">
<p class="card-kicker">${quantityKicker(f)} · ${f.name}</p>
<section class="fig fig-pharmacy" aria-labelledby="press-ph">
<h3 id="press-ph" class="fig-label">${nadacLabel}</h3>
<p class="fig-value"><span class="amount" data-figure="pharmacy">${f.pharmacy.text}</span> ${chip(f.pharmacy.state)}</p>
<p class="arith mono">${f.pharmacy.arith}</p>
${f.pharmacy.hero ? html`<p class="fig-note">${f.pharmacy.hero}</p>` : ''}
${provBlock('pharmacy', provTexts(f.pharmacy.records))}
</section>
<section class="fig fig-medicare" aria-labelledby="press-md">
<h3 id="press-md" class="fig-label">${m.label}</h3>
<p class="fig-value"><span class="amount" data-figure="medicare">${m.text}</span> ${chip(m.state)}</p>
<p class="arith mono">${m.arith}</p>
${m.kind === 'part_d' ? html`<p class="why">${say('press.card_note_partd', { pd_year: m.year })}</p>` : m.hero ? html`<p class="fig-note">${m.hero}</p>` : ''}
<p class="not-yours">${honestyLine('not-your-price', { firstSentenceOnly: true })}</p>
${provBlock('medicare', provTexts(m.records, m.inputs))}
</section>
<hr class="rule">
<section class="spread" aria-labelledby="press-sp">
<h3 id="press-sp" class="fig-label">${compareLabel}</h3>
<p class="fig-value"><span class="multiple" data-figure="spread" aria-hidden="true">${c.hero}</span><span class="visually-hidden">${c.words}</span> ${chip(c.multiple.state)}</p>
${joinHtml(
    c.lines.map((l, i) => html`<p class="${i === 0 ? 'spread-sentence' : 'caveat'}" data-line="${l.key}">${l.text}</p>`),
    '\n',
  )}
${provBlock('spread', provTexts(f.s.spread.range.records, f.s.spread.inputs))}
</section>
<section class="fig fig-f4" aria-labelledby="press-f4">
<h3 id="press-f4" class="fig-label">${say('label.f4')}</h3>
<p class="fig-value"><span class="amount" data-figure="f4">${f.f4.text}</span> ${chip(f.f4.state)}</p>
<p class="arith mono">${f.f4.formula}</p>
<p class="fig-note">${say('note.f4.hero')}</p>
${provBlock('f4', provTexts(f.f4.records, f.f4.inputs))}
<p class="prov mono" data-prov="f4-fees">${say('fresh.fees')}</p>
</section>
<p class="card-cta">${link(`${UP}${f.path}`, `${f.name}: its drug page`, ' class="button"')} ${link(`${UP}${appHash(f.name, f.qty)}`, 'The interactive card')}</p>
</section>`;
}

function figure({ src, width, height, alt, caption, downloads, cls = '', reduced = null }) {
  const img = html`<img src="${src}" width="${String(width)}" height="${String(height)}" alt="${alt}" loading="lazy" decoding="async">`;
  const picture = reduced ? html`<picture><source media="(prefers-reduced-motion: reduce)" srcset="${reduced}">${img}</picture>` : img;
  return html`<figure class="press-media${cls}">
${picture}
<figcaption>${caption}<span class="press-get">Download: ${joinHtml(
    downloads.map((d) => link(d.href, d.text, ' download')),
    ' · ',
  )}</span></figcaption>
</figure>`;
}

/**
 * The figures as words, for the pictures' alt text (press.figures_words). The card screenshots and
 * the clip draw the comparison, so they add press.figures_words.compare before the last sentence.
 * Alt text says what the picture shows, so `f4: false` leaves out the NADAC + median Medicaid fee
 * clause for a picture that does not draw it: the clip never has, and the screenshots end above it
 * since the card puts the comparison first (decision 70).
 */
export function figuresInWords(f, { compare = false, f4 = true } = {}) {
  const m = f.medicare;
  let template = SLOTS['press.figures_words'].text;
  if (!f4) template = swap(template, '; NADAC + median Medicaid fee {f4_total} (estimated)', '');
  const text = fill(template, { nadac_pack: f.pharmacy.text, qty_text: f.qtyText, nadac_state: f.pharmacy.state, medicare_label: m.label, medicare_pack: m.text, medicare_state: m.state, f4_total: f.f4.text });
  if (!compare || !f.compare.shown) return text;
  const last = text.lastIndexOf('. ');
  return `${text.slice(0, last)}${say('press.figures_words.compare', { multiple_words: f.compare.words, compare_state: f.compare.multiple.state })}${text.slice(last)}`;
}

function pictures(f) {
  const wide = REVEAL_LAYOUTS.wide;
  const tall = REVEAL_LAYOUTS.tall;
  const secs = REVEAL_DURATION_CS / 100;
  // The figures in the order the clip shows them, then the source lines; the required line ends it.
  const shown = figuresInWords(f, { compare: true, f4: false });
  const figuresOnly = shown.slice(0, shown.lastIndexOf(`. ${NOT_YOUR_PRICE}`));
  const clipAlt = (shape) =>
    `A ${secs}-second ${shape} clip of the ${APP_NAME} card: the search box types “${revealQuery(f.name)}”, the card for ${f.name} resolves, then ${figuresOnly}, then the source lines appear. ${NOT_YOUR_PRICE}`;
  const shots = PRESS_SHOTS.map((s) =>
    figure({
      src: s.file,
      width: s.viewport.width,
      height: s.viewport.height,
      alt: `The ${APP_NAME} card for ${f.name} ${s.what}: ${figuresInWords(f, { compare: true, f4: false })}`,
      caption: html`The card ${s.what}, ${String(s.viewport.width)}×${String(s.viewport.height)}.`,
      downloads: [{ href: s.file, text: 'PNG' }],
      cls: s.isMobile ? ' press-phone' : '',
    }),
  );
  const marks = PRESS_WORDMARKS.map((w) =>
    figure({
      src: w.file,
      width: WORDMARK.width,
      height: WORDMARK.height,
      alt: `The ${APP_NAME} wordmark, a rubber stamp reading “${APP_NAME}, drug price receipt”, in ${w.what}.`,
      caption: html`The wordmark in ${w.what}, ${String(WORDMARK.width * WORDMARK.scale)}×${String(WORDMARK.height * WORDMARK.scale)}, transparent background.`,
      downloads: [{ href: w.file, text: 'PNG' }],
      cls: w.ink === 'light' ? ' press-wordmark press-on-dark' : ' press-wordmark',
    }),
  );
  return html`<section class="prose" aria-labelledby="h-pictures">
<h2 id="h-pictures">Pictures and the clip</h2>
<p>Every picture here is rendered from this build of the site when it is deployed, so it shows the numbers on this page. Where you ask your browser to reduce motion, the clips show a still instead.</p>
<h3>The reveal clip</h3>
${figure({
  src: wide.file,
  width: wide.width,
  height: wide.height,
  alt: clipAlt('16:9'),
  caption: html`16:9, ${String(wide.width)}×${String(wide.height)}, ${String(secs)} seconds, loops, for the README and most feeds. Its last frame is also a still.`,
  downloads: [
    { href: wide.file, text: 'GIF' },
    { href: wide.still, text: 'Still (PNG)' },
  ],
  cls: ' press-clip',
  reduced: wide.still,
})}
${figure({
  src: tall.file,
  width: tall.width,
  height: tall.height,
  alt: clipAlt('9:16'),
  caption: html`9:16, ${String(tall.width)}×${String(tall.height)}, for stories.`,
  downloads: [{ href: tall.file, text: 'GIF' }],
  cls: ' press-clip press-tall',
  reduced: PRESS_SHOTS[0].file,
})}
<h3>Screenshots of the card</h3>
<div class="press-grid">
${joinHtml(shots, '\n')}
</div>
<h3>The wordmark</h3>
<div class="press-grid">
${joinHtml(marks, '\n')}
</div>
</section>`;
}

/**
 * press/index.html.
 * @param {object} model buildModel()
 * @param {{ name: string, rows: object[] }} product the showcase
 * @param {{ dois: { doi: string, description: string }[] }} opts
 * @returns {{ path: string, file: string, html: string, title: string, description: string, facts: object, paragraph: string }}
 */
export function renderPressPage(model, product, { dois }) {
  if (!Array.isArray(dois) || !dois.length) throw new Error('the press page needs the DOIs from CITATION.cff');
  const pf = pressFacts(model, product);
  const { f } = pf;
  const m = f.medicare;
  const canonical = `${SITE_URL}${PRESS_PATH}`;
  const paragraph = pressParagraph(model, pf, dois);
  const title = `Press kit | ${APP_NAME}`;
  const description = say('press.meta', { secs: REVEAL_DURATION_CS / 100, nadac_asof: model.doc.sources.nadac.as_of_date });
  const baseRateLine = pressBaseRate(pf);
  const mfpLine = pressMfpExample(pf);
  const crumbList = [
    { name: APP_NAME, href: UP, url: SITE_URL },
    { name: 'Press kit', href: '', url: canonical },
  ];
  const repoHost = REPO_URL.replace(/^https:\/\//, '');
  const body = html`<a class="skip" href="#main">Skip to the press kit</a>
${masthead(model, UP)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">Press kit</h1>
<p class="lede">${say('press.lede')} This page has what you need to write about it. Every number on it is computed from the data in this build of the site, by the same code as the drug pages.</p>
<section class="prose" aria-labelledby="h-numbers">
<h2 id="h-numbers">The headline numbers</h2>
<p>The example ${APP_NAME} leads with is ${f.name}, ${f.qtyText}: ${drugKind(f)} whose gap between the two figures is large, but not so large that the two may not measure the same thing.</p>
${headline(f)}
<h3>In this build</h3>
<ul class="press-facts">
<li><span class="press-count" data-count="products">${formatCount(pf.products)}</span> drug products, as the CMS NADAC file names them</li>
<li><span class="press-count" data-count="ndcs">${formatCount(pf.ndcs)}</span> NDCs (National Drug Codes, the numbers on the packages)</li>
<li><span class="press-count" data-count="medicare">${formatCount(pf.withMedicare)}</span> of the products with a Medicare figure</li>
</ul>
<h3>Source dates</h3>
<ul class="footer-sources">
${sourceList(model)}
</ul>
</section>
<section class="prose" aria-labelledby="h-paste">
<h2 id="h-paste">A paragraph you can paste</h2>
<p class="why">Written to be quoted as it stands. Its numbers are this build’s.</p>
<blockquote class="paste"><p>${paragraph}</p></blockquote>
${baseRateLine ? html`<p data-line="press.base_rate">${baseRateLine}</p>` : ''}
${mfpLine ? html`<p data-line="press.mfp_example">${mfpLine}</p>` : ''}
</section>
${pictures(f)}
<section class="prose" aria-labelledby="h-cite">
<h2 id="h-cite">Cite it</h2>
<p>Each release is archived on Zenodo with its data.</p>
<ul class="link-list">${joinHtml(
    dois.map((d) => html`<li>${d.description}: ${link(`https://doi.org/${d.doi}`, d.doi, ' rel="noopener"')}</li>`),
    '',
  )}</ul>
<p>GitHub’s “Cite this repository” gives the same citation from ${link(`${REPO_URL}/blob/main/CITATION.cff`, 'CITATION.cff', ' rel="noopener"')}.</p>
</section>
<section class="prose" aria-labelledby="h-contact">
<h2 id="h-contact">Contact</h2>
<p>Questions and interview requests go through GitHub issues: ${link(`${REPO_URL}/issues`, `${repoHost}/issues`, ' rel="noopener"')}. Anyone can read them, so leave out anything private.</p>
<p>A number you think is wrong: “Wrong? Tell us” on its card or drug page opens an issue with the product, the figure and its source file filled in. A security problem: report it privately, as ${link(`${REPO_URL}/blob/main/SECURITY.md`, 'SECURITY.md', ' rel="noopener"')} explains.</p>
</section>
<section class="prose" aria-labelledby="h-honesty">
<h2 id="h-honesty">How to read these prices</h2>
${honestyList()}
</section>
</main>
${footer(model, UP)}`;
  const head = headHtml({
    title,
    description,
    canonical,
    ogImage: `${SITE_URL}${ogImagePath('site')}`,
    ogAlt: say('press.og_alt'),
    up: UP,
  });
  return {
    path: PRESS_PATH,
    file: `${PRESS_PATH}index.html`,
    html: page({ head: head.s, body: body.s, ld: '' }),
    title,
    description,
    facts: pf,
    paragraph,
  };
}

