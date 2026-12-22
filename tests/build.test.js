// build.js: the generated files are in sync with their inputs, every page carries a CSP whose
// hashes match its own inline script and style, nothing loads from outside, and the inline data
// unpacks to exactly data/drugs.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import vm from 'node:vm';
import {
  buildAll,
  bundle,
  computeBuildId,
  deflateRaw,
  huffmanLengths,
  stripComments,
  pageScript,
  parseModule,
  pruneModule,
  declaresMore,
  PRUNED,
  codeLineStarts,
  cspFor,
  DEFAULT_PRODUCT,
  TRY_PRODUCTS,
  TRY_FALLBACKS,
  tryProducts,
  SIZE_LIMIT,
  OG_IMAGE,
  socialMeta,
  showcaseDescription,
  pageDoc,
  pageFills,
  pageTimes,
} from '../build.js';
import { unpackDrugs, linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { RULES, summarizeProduct, partDNameContext, defaultQuantity, medicaidFill } from '../src/core/rules.js';
import { formatMoney } from '../src/core/money.js';
import { SITE_URL, FAVICON } from '../src/core/config.js';
import { say } from '../src/core/words.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const built = buildAll();
const PAGES = ['openbill.html', 'methodology.html'];

function unescapeAttr(s) {
  return s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#96;/g, '`').replace(/&amp;/g, '&');
}

function inlineScripts(html) {
  // Executable inline scripts only: <script> with no type, or a JavaScript type.
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const type = /\btype="([^"]*)"/.exec(attrs);
    if (!type || /^(text|application)\/javascript$|^module$/.test(type[1])) out.push({ attrs, body: m[2] });
  }
  return out;
}

function inlineStyles(html) {
  return [...html.matchAll(/<style(\s[^>]*)?>([\s\S]*?)<\/style>/g)].map((m) => m[2]);
}

function hash(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

function cspOf(html) {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  return m ? unescapeAttr(m[1]) : null;
}

function directives(csp) {
  const out = {};
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out[name] = values;
  }
  return out;
}

function withoutScriptsAndStyles(html) {
  return html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '').replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
}

test('buildAll() output equals the committed generated files', () => {
  for (const rel of ['openbill.html', 'methodology.html', 'docs/DATA-QUALITY.md']) {
    assert.ok(built.files[rel], `buildAll() produces ${rel}`);
    const committed = read(rel);
    assert.ok(committed === built.files[rel], `${rel} is out of date: run node build.js`);
  }
  assert.deepEqual(Object.keys(built.files).sort(), ['docs/DATA-QUALITY.md', 'methodology.html', 'openbill.html']);
});

test('buildAll() is deterministic and has no timestamp', () => {
  const again = buildAll();
  for (const [rel, text] of Object.entries(built.files)) assert.ok(again.files[rel] === text, `${rel} differs between two builds`);
  assert.match(built.buildId, /^[0-9a-f]{12}$/);
  assert.equal(built.buildId, computeBuildId());
});

test('every page has a CSP meta whose hashes match its own inline script and style', () => {
  for (const rel of PAGES) {
    const html = built.files[rel];
    const csp = cspOf(html);
    assert.ok(csp, `${rel} has a CSP meta tag`);
    assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.indexOf('<style'), `${rel}: the CSP comes before the style`);
    const d = directives(csp);
    // openbill.html also names the website's service worker and manifest, its own files only (decision 90).
    const app = rel === 'openbill.html';
    assert.deepEqual(Object.keys(d), ['default-src', 'script-src', 'style-src', 'font-src', 'img-src', ...(app ? ['worker-src', 'manifest-src'] : []), 'base-uri', 'form-action']);
    if (app) {
      assert.deepEqual(d['worker-src'], ["'self'"]);
      assert.deepEqual(d['manifest-src'], ["'self'"]);
    }
    assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp), `${rel}: no unsafe-inline, unsafe-eval or wildcard`);
    assert.deepEqual(d['default-src'], ["'none'"]);
    assert.deepEqual(d['font-src'], ['data:']);
    assert.deepEqual(d['img-src'], ['data:']);
    assert.deepEqual(d['base-uri'], ["'none'"]);
    assert.deepEqual(d['form-action'], ["'none'"]);
    const scripts = inlineScripts(html).map((s) => s.body);
    const styles = inlineStyles(html);
    assert.equal(styles.length, 1, `${rel} has one inline style`);
    assert.deepEqual(d['style-src'], styles.map(hash), `${rel}: style-src hash matches the inline style`);
    assert.deepEqual(d['script-src'], scripts.length ? scripts.map(hash) : ["'none'"], `${rel}: script-src matches the inline scripts`);
    assert.equal(csp, cspFor(scripts, styles, { offline: app }));
  }
  assert.equal(inlineScripts(built.files['openbill.html']).length, 1, 'openbill.html runs one inline script');
  assert.equal(inlineScripts(built.files['methodology.html']).length, 0, 'methodology.html runs no script');
});

test('no external scripts, styles or fonts; no style= attributes, inline handlers or eval', () => {
  for (const rel of PAGES) {
    const html = built.files[rel];
    assert.doesNotMatch(html, /<script[^>]*\ssrc=/i, `${rel}: no <script src>`);
    assert.doesNotMatch(html, /<link[^>]*rel="?stylesheet/i, `${rel}: no stylesheet link`);
    assert.doesNotMatch(html, /<link[^>]*rel="?(preload|prefetch|preconnect|dns-prefetch|modulepreload)/i, `${rel}: no preloads`);
    for (const css of inlineStyles(html)) {
      assert.doesNotMatch(css, /@import/i, `${rel}: no @import`);
      for (const m of css.matchAll(/url\(\s*['"]?([^'")\s]+)/g)) assert.match(m[1], /^data:/, `${rel}: CSS url() must be data:, got ${m[1].slice(0, 40)}`);
    }
    const icons = [...html.matchAll(/<link[^>]*rel="icon"[^>]*href="([^"]*)"/g)].map((m) => m[1]);
    // The site's icon is inline (SITE-03, decision 97): one, and a data: URI, so it asks the network for nothing.
    assert.deepEqual(icons, [FAVICON], `${rel}: the site's icon`);
    assert.match(FAVICON, /^data:image\/svg\+xml,[A-Za-z0-9%._~!*()-]+$/, 'an SVG data: URI with nothing to escape in an attribute');
    const markup = withoutScriptsAndStyles(html);
    assert.doesNotMatch(markup, /\sstyle\s*=/i, `${rel}: no style= attributes`);
    assert.doesNotMatch(markup, /<[^>]+\son[a-z]+\s*=/i, `${rel}: no inline event handlers`);
    assert.doesNotMatch(markup, /href="javascript:/i, `${rel}: no javascript: links`);
    assert.doesNotMatch(markup, /<(img|iframe|object|embed|audio|video|source)\b/i, `${rel}: no embedded resources`);
  }
  const code = inlineScripts(built.files['openbill.html'])[0].body;
  assert.doesNotMatch(code, /\beval\s*\(|new Function\s*\(|setTimeout\s*\(\s*['"`]/, 'the bundle uses no eval');
  assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, 'the bundle makes no network calls');
  // "What were you charged?" is never stored or logged: the page keeps no browser storage at all
  // and writes nothing to the console.
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|caches\.open|console\.(log|info|debug|warn|error)\s*\(/, 'the bundle stores and logs nothing');
});

// Schema /5 (decision 92): the page carries data/drugs.json less the part_d_totals entries no card
// and no search screen shows, and each kept entry as its spending record alone (pageDoc()). The rest
// of the doc is byte for byte the data file's.
test('the inline data unpacks to exactly pageDoc(data/drugs.json)', () => {
  const html = built.files['openbill.html'];
  const m = /<script type="application\/json" id="openbill-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'openbill.html has the openbill-data block');
  assert.doesNotMatch(m[1], /</, '< is escaped in the data block');
  const desc = JSON.parse(m[1]);
  assert.equal(desc.format, 'openbill.inline/1');
  assert.equal(desc.encoding, 'deflate-raw+base64');
  // The descriptor has exactly the fields the contract lists (review DOC-5).
  assert.deepEqual(Object.keys(desc), ['format', 'encoding', 'json_bytes', 'sha256', 'data']);
  const text = zlib.inflateRawSync(Buffer.from(desc.data, 'base64'));
  assert.equal(text.length, desc.json_bytes);
  assert.equal(crypto.createHash('sha256').update(text).digest('hex'), desc.sha256);
  const full = JSON.parse(read('data/drugs.json'));
  const doc = pageDoc(full);
  const back = unpackDrugs(JSON.parse(text.toString('utf8')));
  // Compare as text first: a deep diff of two 80 MB docs runs out of memory before it can report.
  assert.ok(JSON.stringify(back) === JSON.stringify(doc), 'the inline data is pageDoc(data/drugs.json), same key order');
  const { part_d_totals: kept, rows: backRows, ...rest } = back;
  const { part_d_totals: all, rows: fullRows, ...fullRest } = full;
  // N5 (decision 95): sources.nadac_same_year gains page_blocks, so a product without a block shows
  // no same-year check rather than a reason it does not have; nothing else in sources changes.
  assert.equal(rest.sources.nadac_same_year.page_blocks, true);
  const { page_blocks: _pb, ...sameYearSource } = rest.sources.nadac_same_year;
  rest.sources = { ...rest.sources, nadac_same_year: sameYearSource };
  assert.ok(JSON.stringify(rest) === JSON.stringify(fullRest), 'everything but part_d_totals, the rows and the page_blocks marker is as in the data file');
  assert.ok(Object.keys(kept).length > 0 && Object.keys(kept).length < Object.keys(all).length, 'the page keeps some totals, not all');
  // outlier only where CMS flags the name's average (decision 99): the card says so beside the total.
  for (const [k, e] of Object.entries(kept)) assert.ok(JSON.stringify(e) === JSON.stringify({ spending: all[k].spending, ...(all[k].outlier === true ? { outlier: true } : {}) }), k);
  // N4 (decision 94): each row is the data file's without medicaid_use; a product's lowest NDC adds
  // medicaid_fill when its card shows Medicaid's average fill or says why it has none. N5 (decision
  // 95): without nadac_same_year and nadac_history.weekly either; the lowest NDC adds same_year and
  // since_january as pageTimes() gives them.
  const products = groupProducts(linkRows(full));
  const fills = pageFills(products);
  const times = pageTimes(products, full);
  assert.equal(backRows.length, fullRows.length);
  let withFill = 0;
  const withTime = { same_year: 0, since_january: 0 };
  for (let i = 0; i < fullRows.length; i += 1) {
    const r = Object.fromEntries(Object.entries(fullRows[i]).filter(([k]) => k !== 'medicaid_use' && k !== 'nadac_same_year'));
    if (r.nadac_history) r.nadac_history = Object.fromEntries(Object.entries(r.nadac_history).filter(([k]) => k !== 'weekly'));
    const { medicaid_fill: fill, same_year: sameYear, since_january: since, ...b } = backRows[i];
    assert.ok(JSON.stringify(b) === JSON.stringify(r), `${r.ndc}: as in the data file, less medicaid_use, nadac_same_year and the weekly runs`);
    for (const k of ['medicaid_use', 'nadac_same_year']) assert.ok(!(k in backRows[i]), `${r.ndc}: ${k}`);
    assert.ok(!backRows[i].nadac_history || !('weekly' in backRows[i].nadac_history), `${r.ndc}: weekly`);
    assert.ok(JSON.stringify(fill) === JSON.stringify(fills.get(r.ndc)), r.ndc);
    const t = times.get(r.ndc) || {};
    assert.ok(JSON.stringify(sameYear) === JSON.stringify(t.same_year), `${r.ndc}: same_year`);
    assert.ok(JSON.stringify(since) === JSON.stringify(t.since_january), `${r.ndc}: since_january`);
    if (fill !== undefined) withFill += 1;
    if (sameYear !== undefined) withTime.same_year += 1;
    if (since !== undefined) withTime.since_january += 1;
  }
  assert.equal(withFill, fills.size);
  assert.ok(withFill > 4000, `${withFill} products carry a fill or its reason`);
  assert.equal(withTime.same_year + withTime.since_january, [...times.values()].reduce((n, t) => n + Boolean(t.same_year) + Boolean(t.since_january), 0));
  assert.ok(withTime.same_year > 1500, JSON.stringify(withTime));
  // NADAC's yearly file starts again in January: 0 lines from one week, 1,005 from 2026's 48 (decision 99).
  if (full.sources.nadac.history.weeks.length >= 30) assert.ok(withTime.since_january > 500, JSON.stringify(withTime));
});

// N4 (decision 94): the page's medicaid_fill gives each card the very fill the full data gives it:
// the same value, state, reason and inputs, or the same "We don't know yet" and why.
test('every product: Medicaid’s average fill from the page’s data equals the one from data/drugs.json', () => {
  const full = JSON.parse(read('data/drugs.json'));
  const page = pageDoc(full);
  const byName = (doc) => new Map(groupProducts(linkRows(doc)).map((p) => [p.name, p]));
  const a = byName(full);
  const b = byName(page);
  assert.equal(a.size, b.size);
  const tally = { start: 0, info: 0, missing: 0 };
  for (const [name, p] of a) {
    const q = b.get(name);
    const da = defaultQuantity(p);
    const db = defaultQuantity(q);
    assert.equal(db.start, da.start, name);
    assert.equal(db.qty, da.qty, name);
    assert.equal(db.fill_use, da.fill_use, name);
    if (!da.fill) {
      assert.equal(db.fill, da.fill, name);
      continue;
    }
    const oralSolid = Boolean(da.form && da.form.oral_solid);
    const fa = medicaidFill(p.rows, { oralSolid });
    const fb = medicaidFill(q.rows, { oralSolid });
    if (fa.missing) {
      tally.missing += 1;
      assert.ok(fb.missing, name);
      assert.equal(fb.reason, fa.reason, name);
      assert.equal(fb.code, fa.code, name);
      continue;
    }
    tally[da.fill_use] += 1;
    assert.deepEqual(fb, fa, name);
    assert.deepEqual(db.fill, da.fill, name);
  }
  assert.ok(tally.start > 900 && tally.info > 3000 && tally.missing > 300, JSON.stringify(tally));
});

test('the build block carries the build id, the source dates, the default card and the Try list', () => {
  const html = built.files['openbill.html'];
  const m = /<script type="application\/json" id="openbill-build">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m);
  const info = JSON.parse(m[1]);
  assert.equal(info.build_id, built.buildId);
  const doc = JSON.parse(read('data/drugs.json'));
  for (const [id, s] of Object.entries(doc.sources)) {
    assert.equal(info.sources[id].source_file, s.source_file);
    assert.equal(info.sources[id].retrieved_date, s.retrieved_date);
    assert.equal(info.sources[id].as_of_date, s.as_of_date ?? null);
    assert.equal(info.sources[id].period, s.period ?? null);
  }
  const names = new Set(doc.rows.map((r) => r.name));
  assert.deepEqual(info.default, { drug: DEFAULT_PRODUCT.drug, qty: DEFAULT_PRODUCT.qty });
  assert.ok(names.has(info.default.drug));
  assert.deepEqual(info.try, tryProducts(names, () => {}));
  assert.equal(info.try.length, 4);
  for (const n of info.try) assert.ok(names.has(n), `${n} is a product in the data`);
  assert.ok(html.includes(`build ${built.buildId}`), 'the footer shows the build id');
  // FX-12 (W20, SITE-17): both pages say who runs OpenBill and what it does not do, in the footer.
  for (const rel of PAGES) {
    const foot = built.files[rel].slice(built.files[rel].indexOf('<footer'));
    assert.ok(foot.includes(`<p class="footer-who">${say('footer.who')}</p>`), `${rel}: the footer says who runs OpenBill`);
  }
});

// docs/ARCHITECTURE.md, "Showcase", and the owner's decision of 2026-10-18.
test('the default card is the showcase, ARIPIPRAZOLE 10 MG TABLET at 30; metformin stays in the Try list', () => {
  assert.deepEqual({ ...DEFAULT_PRODUCT }, { drug: 'ARIPIPRAZOLE 10 MG TABLET', qty: 30 });
  assert.ok(TRY_PRODUCTS.includes('METFORMIN HCL 500 MG TABLET'));
  assert.ok(!TRY_PRODUCTS.includes(DEFAULT_PRODUCT.drug), 'the Try list does not repeat the default card');
  assert.equal(new Set(TRY_PRODUCTS).size, TRY_PRODUCTS.length);
});

test('a Try name that has left the data is replaced from the fallbacks with a warning, and never invented', () => {
  const said = [];
  const warn = (m) => said.push(m);
  const all = new Set([...TRY_PRODUCTS, ...TRY_FALLBACKS]);
  assert.deepEqual(tryProducts(all, warn), [...TRY_PRODUCTS]);
  assert.deepEqual(said, [], 'nothing to say when every name is there');
  const lost = new Set(all);
  lost.delete(TRY_PRODUCTS[1]);
  assert.deepEqual(tryProducts(lost, warn), [TRY_PRODUCTS[0], TRY_FALLBACKS[0], TRY_PRODUCTS[2], TRY_PRODUCTS[3]]);
  assert.equal(said.length, 1);
  assert.match(said[0], /WARNING: the Try link "ELIQUIS 5 MG TABLET" is not in data\/drugs\.json; using "LISINOPRIL 10 MG TABLET" instead/);
  assert.deepEqual(tryProducts(new Set([TRY_PRODUCTS[0]]), warn), [TRY_PRODUCTS[0]], 'fewer links rather than a name that is not in the data');
});

function metaContent(html, attr, name) {
  const m = new RegExp(`<meta ${attr}="${name.replace(/[.:]/g, (c) => `\\${c}`)}" content="([^"]*)">`).exec(html);
  return m ? unescapeAttr(m[1]) : null;
}

test('both pages carry a canonical URL and link-preview tags; og:description is built from the showcase’s own figures', () => {
  const doc = JSON.parse(read('data/drugs.json'));
  const pages = { 'openbill.html': SITE_URL, 'methodology.html': `${SITE_URL}methodology.html` };
  assert.equal(OG_IMAGE, `${SITE_URL}og/site.png`);
  assert.match(SITE_URL, /^https:\/\/[^/]+\/.*\/$/);
  for (const [rel, url] of Object.entries(pages)) {
    const html = built.files[rel];
    const head = html.slice(0, html.indexOf('</head>'));
    const canon = [...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => unescapeAttr(m[1]));
    assert.deepEqual(canon, [url], `${rel}: one canonical URL`);
    assert.equal(metaContent(head, 'property', 'og:url'), url, `${rel}: og:url`);
    assert.equal(metaContent(head, 'property', 'og:image'), OG_IMAGE, `${rel}: og:image`);
    assert.equal(metaContent(head, 'property', 'og:image:type'), 'image/png', `${rel}: og:image:type`);
    assert.equal(metaContent(head, 'property', 'og:type'), 'website');
    assert.equal(metaContent(head, 'name', 'twitter:card'), 'summary_large_image');
    // SEO-13: the same image and alt text for every preview service.
    assert.equal(metaContent(head, 'name', 'twitter:image'), OG_IMAGE, `${rel}: twitter:image`);
    assert.ok(metaContent(head, 'property', 'og:image:alt'), `${rel}: og:image:alt`);
    assert.equal(metaContent(head, 'name', 'twitter:image:alt'), metaContent(head, 'property', 'og:image:alt'), `${rel}: twitter:image:alt`);
    const title = unescapeAttr(/<title>([^<]*)<\/title>/.exec(head)[1]);
    assert.equal(metaContent(head, 'property', 'og:title'), title, `${rel}: og:title is the page title`);
    assert.ok(metaContent(head, 'property', 'og:description'), `${rel}: og:description`);
    // The tags are inert: the CSP still allows no image, and nothing is preloaded.
    assert.match(cspOf(html), /img-src data:;/);
  }
  const desc = metaContent(built.files['openbill.html'], 'property', 'og:description');
  assert.equal(desc, showcaseDescription(doc));
  // Every number in it is the card's own, worked out here from the core.
  const linked = linkRows(doc);
  const s = summarizeProduct(
    linked.filter((r) => r.name === DEFAULT_PRODUCT.drug),
    DEFAULT_PRODUCT.qty,
    { partDContext: partDNameContext(linked), fees: doc.medicaid_dispensing_fees, sources: doc.sources },
  );
  // Stage 2's words (build.showcase_text): the average invoice price, the Medicare figure under its
  // one name with its year (FX-06), the comparison in words, and F4 in place of the cost-plus estimate.
  assert.ok(desc.startsWith(`${DEFAULT_PRODUCT.drug}, for ${s.quantity.vars.qty_phrase}: `), desc);
  const [pdFrom, pdTo] = s.reference.range.min.period.split('/');
  for (const part of [
    `average invoice price ${formatMoney(s.pack.min.value)} (CMS NADAC, file of ${doc.sources.nadac.as_of_date}, ${s.pack.min.state})`,
    `${s.reference.label} ${formatMoney(s.reference.pack.min.value)} (${pdFrom} to ${pdTo}, ${s.reference.pack.min.state})`,
    `compared, ${s.compare.words} (${s.compare.multiple.state})`,
    `NADAC + median Medicaid fee ${formatMoney(s.medicaid_fee.min.value)} (estimated)`,
  ]) {
    assert.ok(desc.includes(part), `og:description has "${part}": ${desc}`);
  }
  // The required line sits mid-sentence in build.showcase_text, so it ends with ";" there, not ".".
  assert.ok(desc.includes("Medicare's price is not your price;"), 'a summary that shows the Medicare figure says it is not your price');
  // SEO-2: both pages link the static A–Z index in their HTML, so crawlers can reach the drug pages.
  for (const rel of Object.keys(pages)) assert.ok(built.files[rel].includes(`href="${SITE_URL}drugs/"`), `${rel}: a static link to the A–Z index`);
  // Owner decision 2026-10-18: the estimate is never called a cash price.
  for (const rel of Object.keys(pages)) assert.doesNotMatch(built.files[rel].slice(0, built.files[rel].indexOf('</head>')), /cash price/i);
  assert.throws(() => socialMeta({ title: 't', description: 'd', url: 'http://example.com/' }), /https/);
  assert.throws(() => socialMeta({ title: 't', description: 'd', url: SITE_URL, image: 'og/site.png' }), /https/);
  assert.throws(() => showcaseDescription(doc, { drug: 'NOT A DRUG', qty: 30 }), /not in data/);
});

test('openbill.html stays under the size budget', () => {
  assert.ok(built.sizes['openbill.html'] < SIZE_LIMIT, `${built.sizes['openbill.html']} bytes`);
});

test('methodology.html has an anchor for every rule and links back to the page', () => {
  const html = built.files['methodology.html'];
  for (const r of RULES) assert.match(html, new RegExp(`id="${r.id}"`), `anchor #${r.id}`);
  assert.match(html, /href="openbill\.html"/);
});

// The encoder (A23, decision 78): dynamic Huffman codes, deterministic, read back by zlib exactly as
// the browser's DecompressionStream('deflate-raw') reads it.
function encoderCases() {
  const cases = [Buffer.alloc(0), Buffer.from('a'), Buffer.from('ab'), Buffer.from('abc'), Buffer.alloc(1000, 0x41), Buffer.alloc(300000, 0)];
  cases.push(Buffer.from('abcabcabcabcxyzabcab'.repeat(50)), Buffer.from('“quoted” × 4.9 — ünïcödé '.repeat(400)));
  // Every byte value, in order and then scrambled, so all 256 literals are coded.
  const all = Buffer.alloc(256 * 4);
  for (let i = 0; i < all.length; i++) all[i] = i < 256 ? i : (i * 167 + 13) & 255;
  cases.push(all);
  const noise = Buffer.alloc(200000);
  let x = 12345;
  for (let i = 0; i < noise.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    noise[i] = x >>> 24;
  }
  // Incompressible: stored blocks, one over 65,535 bytes.
  cases.push(noise);
  // A match just inside the 32 KB window, and one just outside it.
  cases.push(Buffer.concat([Buffer.from('needle-in-a-haystack'), noise.subarray(0, 32700), Buffer.from('needle-in-a-haystack')]));
  cases.push(Buffer.concat([Buffer.from('needle-in-a-haystack'), noise.subarray(0, 32760), Buffer.from('needle-in-a-haystack')]));
  // Text with many repeats over more than 32 KB, then noise, then text again: blocks of each kind.
  const text = Buffer.from(Array.from({ length: 3000 }, (_, i) => `{"ndc":"${String(10000000000 + i * 7919)}","value":${(i % 97) * 0.013},"state":"filed"}`).join(','));
  cases.push(text, Buffer.concat([text, noise.subarray(0, 5000), text.subarray(0, 40000)]));
  return { cases, text };
}

// Review CT-3: the needle cases above sit in noise, so the planner stores them and no distance is
// ever written. Here the filler compresses, so the block is coded and the second needle's match at
// the window's edge is written: 32,768 bytes back is the farthest DEFLATE allows, 32,769 is not.
test('deflateRaw: a match exactly at the 32 KB window edge is used, one byte beyond it never is', () => {
  const needle = Buffer.from('needle-in-a-haystack');
  const filler = (len) => Buffer.from('0123456789'.repeat(Math.ceil(len / 10)).slice(0, len));
  const at = (d) => Buffer.concat([needle, filler(d - needle.length), needle]);
  const size = {};
  for (const d of [32767, 32768, 32769, 32770]) {
    const c = at(d);
    const z = Buffer.from(deflateRaw(c));
    assert.equal((z[0] >> 1) & 3, 2, `distance ${d}: the first block is coded with dynamic codes, not stored`);
    assert.ok(zlib.inflateRawSync(z).equals(c), `distance ${d}: round trip`);
    size[d] = z.length;
  }
  // Within the window the second needle is one match, a few bytes; beyond it, 20 literals.
  assert.ok(size[32768] + 8 <= size[32769], `the match at 32,768 is written (${size[32768]} bytes against ${size[32769]})`);
  assert.ok(size[32767] + 8 <= size[32770], `the match at 32,767 is written (${size[32767]} bytes against ${size[32770]})`);
});

test('deflateRaw round-trips through zlib and is deterministic, edge cases included', () => {
  const { cases, text } = encoderCases();
  for (const c of cases) {
    const z = deflateRaw(c);
    assert.ok(zlib.inflateRawSync(Buffer.from(z)).equals(c), `round trip of ${c.length} bytes`);
    assert.deepEqual(deflateRaw(c), z, 'deterministic');
  }
  // Incompressible input costs a few bytes per 64 KB, not more.
  const noise = cases.find((c) => c.length === 200000 && c[0] !== 0);
  assert.ok(deflateRaw(noise).length <= noise.length + 30, 'stored blocks for noise');
  // As small as zlib's own level 9 on JSON like the page's, give or take 2%.
  const ours = deflateRaw(text).length;
  const zlib9 = zlib.deflateRawSync(text, { level: 9 }).length;
  assert.ok(ours <= zlib9 * 1.02, `deflateRaw ${ours} bytes, zlib level 9 ${zlib9}`);
});

test('huffmanLengths gives complete codes within the length limit', () => {
  const kraft = (lens, max) => lens.reduce((s, l) => s + (l ? 2 ** (max - l) : 0), 0);
  assert.deepEqual([...huffmanLengths([0, 0, 0], 15)], [0, 0, 0]);
  assert.deepEqual([...huffmanLengths([0, 5, 0], 15)], [0, 1, 0]);
  assert.deepEqual([...huffmanLengths([1, 1], 15)], [1, 1]);
  // Frequencies in a Fibonacci run would need 24-bit codes: the limit holds and the code is complete.
  const fib = [1, 1];
  while (fib.length < 25) fib.push(fib[fib.length - 1] + fib[fib.length - 2]);
  for (const max of [7, 15]) {
    const lens = huffmanLengths(fib, max);
    assert.ok(Math.max(...lens) <= max, `at most ${max} bits`);
    assert.equal(kraft(lens, max), 2 ** max, 'complete');
  }
  // Without a binding limit it is Huffman's code: 1, 2, 3, 3 for 8, 4, 2, 2.
  assert.deepEqual([...huffmanLengths([8, 4, 2, 2], 15)], [1, 2, 3, 3]);
  assert.deepEqual([...huffmanLengths([2, 2, 4, 8], 15)], [3, 3, 2, 1], 'ties broken by symbol, the same everywhere');
});

test('the page script has no comments and runs; literals are kept byte for byte', () => {
  const page = inlineScripts(built.files['openbill.html'])[0].body;
  const { code } = bundle();
  assert.equal(page, pageScript(code), 'the page carries the stripped bundle');
  assert.ok(page.length < code.length * 0.8, `stripped ${page.length} of ${code.length} characters`);
  assert.doesNotMatch(page, /^\s*\/\//m, 'no line comments');
  assert.doesNotMatch(page, /^\s*\/\*/m, 'no block comments');
  const bs = '\\';
  const cases = [
    [`const a = 4 / 2 / 1; // c\nconst r = /${bs}/${bs}/x/g; /* b */ const s = '// not' + "/* no */";\n`, `const a = 4 / 2 / 1;\nconst r = /${bs}/${bs}/x/g; const s = '// not' + "/* no */";\n`],
    ['const t = `line1 // keep\n   /* keep */ ${a /* gone */ + `n${b}`} x`;\n', 'const t = `line1 // keep\n   /* keep */ ${a + `n${b}`} x`;\n'],
    ['a\n/*\n x\n*/\nb\n', 'a\nb\n'],
    ['x = y /* one line */ / z // div\nw = /re/.test(q) ? 1 : 2\n', 'x = y / z\nw = /re/.test(q) ? 1 : 2\n'],
    [`const s = 'a${bs}\n   b';\n`, `const s = 'a${bs}\n   b';\n`],
    ['if (a) {\n    return /[/]/.test(b); // c\n}\n\n\n', 'if (a) {\nreturn /[/]/.test(b);\n}\n'],
    ['let a = b\n/* next line starts a new statement */\n++c\n', 'let a = b\n++c\n'],
  ];
  for (const [input, want] of cases) assert.equal(stripComments(input), want, input);
  assert.throws(() => stripComments('const s = `open\n'), /unterminated template literal/);
  assert.throws(() => stripComments('/* open\n'), /unterminated block comment/);
  assert.throws(() => stripComments("const s = 'open\n"), /unterminated string/);
  // Every page module still runs once stripped; a planted fault in the stripped code fails the build.
  assert.throws(() => pageScript('const a = 1;\nconst a = 2;\n'), /already been declared|Identifier 'a'/);
});

test('the bundler follows the import/export convention and fails loudly otherwise', () => {
  const files = {
    'a/entry.js': "import { b } from './b.js';\nimport { c, d } from './c.js';\nconsole.log(b(), c, d);\n",
    'a/b.js': "import { c } from './c.js';\nexport function b() {\n  return c;\n}\n",
    'a/c.js': 'export const c = 1;\nexport class d {}\n',
  };
  const reader = (map) => (rel) => {
    if (!(rel in map)) throw new Error('no such file');
    return map[rel];
  };
  const { code, modules } = bundle('a/entry.js', reader(files));
  assert.deepEqual(modules, ['a/c.js', 'a/b.js', 'a/entry.js'], 'dependencies first');
  assert.doesNotMatch(code, /^\s*(import|export)\b/m);
  assert.match(code, /const \{ c \} = __m0;/);
  assert.match(code, /return \{ c, d \};/);

  const bad = (extra, msg) => assert.throws(() => bundle('a/entry.js', reader({ ...files, ...extra })), msg);
  bad({ 'a/c.js': 'export default 1;\n' }, /only export function/);
  bad({ 'a/c.js': 'const c = 1;\nexport { c };\n' }, /only export function/);
  bad({ 'a/c.js': "export * from './b.js';\n" }, /only export function/);
  bad({ 'a/b.js': "import c from './c.js';\nexport function b() {}\n" }, /single-line named imports/);
  bad({ 'a/b.js': "import { c as e } from './c.js';\nexport function b() {}\n" }, /single-line named imports/);
  bad({ 'a/b.js': "import { c } from 'c';\nexport function b() {}\n" }, /single-line named imports/);
  bad({ 'a/b.js': "import {\n  c,\n} from './c.js';\nexport function b() {}\n" }, /single-line named imports/);
  bad({ 'a/b.js': "export function b() { return import('./c.js'); }\n" }, /dynamic import/);
  bad({ 'a/c.js': "import { b } from './b.js';\nexport const c = 1;\nexport class d {}\n" }, /import cycle/);
  bad({ 'a/b.js': "import { nope } from './c.js';\nexport function b() {}\n" }, /does not export nope/);
  bad({ 'a/b.js': "import { c } from './missing.js';\nexport function b() {}\n" }, /cannot be read/);
  bad({ 'a/b.js': "import { c } from './c.js';\nconst c = 2;\nexport function b() {}\n" }, /already been declared|Identifier 'c'/);
  bad({ 'a/c.js': "export const c = '</script>';\nexport class d {}\n" }, /<\/script/);
  assert.throws(() => parseModule('x.js', '  export const a = 1;\n'), /column 0/);
});

// Review BLD-1: parseModule worked line by line, so `export` or `import` at column 0 inside a
// template literal or a block comment was taken as code. The build succeeded and the page broke
// (ReferenceError), or a string silently changed. Imports outside src/ were bundled although the
// build id hashes only src/**.
test('the bundler ignores import/export text inside template literals, strings and comments', () => {
  const reader = (map) => (rel) => {
    if (!(rel in map)) throw new Error('no such file');
    return map[rel];
  };
  const entry = "import { help, old, msg, re, quote, t2 } from './m.js';\nconsole.log(help, old, msg, re, quote, t2);\n";
  const m = [
    'export const help = `Usage:',
    'export const PRICE = 5',
    '`;',
    '/*',
    'export function gone() {}',
    '*/',
    'function f() {}',
    'export const msg = `Copy this:',
    'export function f() {}',
    "import { zz } from './zz.js';",
    'end ${f.name} and ${`nested',
    'export const deep = 1`} done`;',
    "export const re = /[`'\"/]/g;",
    'const ratio = 4 / 2 / 1;',
    "export const quote = 'it\\'s `fine`';",
    'export const t2 = `${{ a: 1 }.a}`;',
    'export function old() {',
    '  return f;',
    '}',
    '',
  ].join('\n');
  const { code } = bundle('a/entry.js', reader({ 'a/entry.js': entry, 'a/m.js': m }));
  const parsed = parseModule('a/m.js', m);
  assert.deepEqual(parsed.exports, ['help', 'msg', 're', 'quote', 't2', 'old']);
  assert.deepEqual(parsed.imports, []);
  // The template literals are byte-for-byte unchanged in the bundle.
  assert.ok(code.includes('const help = `Usage:\nexport const PRICE = 5\n`;'), 'help text kept');
  assert.ok(code.includes("export function f() {}\nimport { zz } from './zz.js';\nend ${f.name}"), 'msg text kept');
  assert.ok(code.includes('/*\nexport function gone() {}\n*/'), 'the comment is kept');
  // The bundle runs: the module's exports are the declared ones.
  const vmCode = code.replace('console.log(help, old, msg, re, quote, t2);', 'globalThis.out = { help, old: typeof old, msg, re: String(re), quote, t2 };');
  const ctx = vm.createContext({ console: { log() {} }, performance: { now: () => 0 } });
  new vm.Script(vmCode).runInContext(ctx);
  assert.equal(ctx.out.help, 'Usage:\nexport const PRICE = 5\n');
  assert.equal(ctx.out.old, 'function');
  assert.ok(ctx.out.msg.startsWith('Copy this:\nexport function f() {}\nimport { zz }'));
  assert.equal(ctx.out.quote, "it's `fine`");
  assert.equal(ctx.out.t2, '1');
  // Lines inside a literal are text: codeLineStarts says which lines start in code.
  const starts = codeLineStarts(m);
  assert.deepEqual(
    m.split('\n').map((_, i) => starts[i]),
    [true, false, false, true, false, false, true, true, false, false, false, false, true, true, true, true, true, true, true, true],
  );
  assert.throws(() => codeLineStarts('const s = `open\n'), /unterminated template literal/);
  assert.throws(() => codeLineStarts('/* open\n'), /unterminated block comment/);
  assert.throws(() => codeLineStarts("const s = 'open\n"), /unterminated string/);
});

test('the bundler refuses imports outside the entry folder and a bundle that fails when it runs', () => {
  const reader = (map) => (rel) => {
    if (!(rel in map)) throw new Error('no such file');
    return map[rel];
  };
  assert.throws(
    () => bundle('a/entry.js', reader({ 'a/entry.js': "import { x } from '../tools/x.js';\nconsole.log(x);\n", 'tools/x.js': 'export const x = 1;\n' })),
    /outside a\//,
  );
  assert.throws(() => bundle('a/entry.js', reader({ 'a/entry.js': 'undefinedName();\n' })), /the bundle fails when it runs: .*undefinedName/);
  // The real page bundle runs against an empty page without throwing.
  assert.ok(bundle().code.length > 1000);
});

// Decision 84: the card uses siblings() and genericOption() from src/core/related.js, which also
// holds the drug pages' class tables; the page carries only what the card reaches. Decision 94: the
// card reaches genericOption() through cardGeneric().
test('a pruned module keeps only the declarations its importers reach', () => {
  const reader = (map) => (rel) => {
    if (!(rel in map)) throw new Error('no such file');
    return map[rel];
  };
  const lib = [
    '// A header comment, kept.',
    "import { c } from './c.js';",
    'const TABLE = [1, 2];',
    '',
    '/** Used by a(). */',
    'function helper(x) {',
    '  return x + TABLE.length + c;',
    '}',
    '',
    'export function a(x) {',
    '  return helper(x);',
    '}',
    '',
    '// big is named here, in a comment only',
    'export function unused() {',
    '  return big.n;',
    '}',
    'export const big = Object.freeze({',
    '  n: 1,',
    '});',
    '',
  ].join('\n');
  const files = { 'a/entry.js': "import { a } from './lib.js';\nglobalThis.out = a(1);\n", 'a/lib.js': lib, 'a/c.js': 'export const c = 10;\n' };
  const { code } = bundle('a/entry.js', reader(files), ['a/lib.js']);
  assert.match(code, /return \{ a \};/);
  assert.match(code, /function helper\(x\)/);
  assert.match(code, /const TABLE = /);
  assert.match(code, /A header comment, kept\./);
  assert.doesNotMatch(code, /function unused|const big/);
  const ctx = vm.createContext({});
  new vm.Script(code).runInContext(ctx);
  assert.equal(ctx.out, 13, 'the pruned module still runs');
  assert.match(bundle('a/entry.js', reader(files), []).code, /function unused/, 'a module not listed is kept whole');

  const parsed = parseModule('a/lib.js', lib);
  assert.deepEqual(pruneModule(parsed, ['unused']).dropped, ['TABLE', 'helper', 'a'], 'unused reaches big, and nothing else');
  assert.throws(() => pruneModule(parsed, ['nope']), /nope is imported but not declared/);
  const withStatement = (extra) => () => bundle('a/entry.js', reader({ ...files, 'a/lib.js': lib + extra }), ['a/lib.js']);
  assert.throws(withStatement('console.log(TABLE);\n'), /not a declaration: console\.log/);
  assert.throws(withStatement('const { d } = big;\n'), /not a declaration/, 'one name per declaration');
  assert.throws(withStatement('function a() {}\n'), /a is declared twice/);
  // Decision 89: a name used only through a spread is kept, and a declaration of two names is
  // refused rather than dropped with its first.
  const spread = ["const DEFAULTS = Object.freeze(['a', 'b']);", 'const OTHER = 1;', '', 'export function keys(extra) {', '  return [...DEFAULTS, ...extra];', '}', ''].join('\n');
  const spreadFiles = { 'a/entry.js': "import { keys } from './lib.js';\nglobalThis.out = keys(['c']).join();\n", 'a/lib.js': spread };
  assert.deepEqual(pruneModule(parseModule('a/lib.js', spread), ['keys']).dropped, ['OTHER']);
  const spreadCtx = vm.createContext({});
  new vm.Script(bundle('a/entry.js', reader(spreadFiles), ['a/lib.js']).code).runInContext(spreadCtx);
  assert.equal(spreadCtx.out, 'a,b,c');
  assert.deepEqual(pruneModule(parseModule('a/lib.js', 'const NAME = 1;\nexport function f(o) {\n  return o.NAME;\n}\n'), ['f']).dropped, ['NAME'], 'a property of that name is not a use');
  assert.throws(() => pruneModule(parseModule('a/lib.js', 'const A = 1, B = [2];\nexport function f() {\n  return B;\n}\n'), ['f']), /more than one name: const A = 1, B = \[2\];/);
  for (const [code, more] of [
    ['const A = 1, B = [2];', true],
    ['let a = 1,\n  b = 2;', true],
    ['const RE = /a,b/, X = 1;', true],
    ['const t = `x${f(1, 2)}y`, U = 1;', true],
    ['const A = Object.freeze({ a: 1, b: 2 });', false],
    ['const f = (a, b) => a + b;', false],
    ['const r = /[,;]/g;', false],
    ["const s = 'a, b';", false],
    ['const t = `x${f(1, 2)}y`;', false],
  ]) assert.equal(declaresMore(code), more, code);

  // The page: related.js without the drug pages' class tables.
  assert.deepEqual(PRUNED, ['src/core/related.js']);
  const page = bundle().code;
  const from = page.indexOf('// ---- src/core/related.js');
  const rel = page.slice(from, page.indexOf('\n// ---- src/', from + 1));
  // SIBLING_LIMIT is kept since the card lists other strengths up to it (J17, decision 86).
  for (const kept of ['function siblings(', 'function genericOption(', 'function cardGeneric(', 'function exactGenericSiblings(', 'function cmpNatural(', 'const SIBLING_LIMIT']) assert.ok(rel.includes(kept), kept);
  for (const gone of ['function classStanding(', 'function related(', 'function classIndex(', 'function partDClaims(']) assert.ok(!rel.includes(gone), gone);
  assert.match(rel, /return \{ cmpNatural, epcName, siblings, SIBLING_LIMIT, exactGenericSiblings, genericOption, cardGeneric \};/);
});

// Decision 53: one lookbehind stopped the whole page from parsing in Safari below 16.4, which then
// sat on "Loading" instead of saying it cannot unpack the data.
test('the bundle refuses a regular expression lookbehind', () => {
  const reader = (map) => (rel) => map[rel];
  for (const planted of ['const r = /(?<=a)b/;\n', 'const r = /(?<!a)b/;\n', "const r = new RegExp('(?<=a)b');\n"]) {
    assert.throws(() => bundle('a/entry.js', reader({ 'a/entry.js': planted })), /lookbehind/, planted);
  }
  // A named group is not one, and every engine this page can run in reads it.
  assert.ok(bundle('a/entry.js', reader({ 'a/entry.js': 'const r = /(?<year>a)b/;\n' })).code.length > 0);
  assert.doesNotMatch(bundle().code, /\(\?<[=!]/, 'the page has none');
  assert.doesNotMatch(built.files['openbill.html'], /\(\?<[=!]/, 'nor has the built page');
});

// Decision 53: what the page says before, and instead of, the script drawing a card.
test('the static card has a way out that needs no script, and the search box is not disabled', () => {
  const html = built.files['openbill.html'];
  const az = `${SITE_URL}drugs/`;
  const static_ = withoutScriptsAndStyles(html);
  const card = /<article id="card"[^>]*>([\s\S]*?)<\/article>/.exec(static_);
  assert.ok(card, 'the card is in the page');
  assert.match(card[0], /^<article id="card" class="card card-pending" aria-labelledby="card-title">/, 'aria-busy comes from the script, so it cannot stick');
  assert.match(card[1], /<h2 id="card-title"[^>]*tabindex="-1"/, "aria-labelledby points at a heading from the start: an h2 under the stamp's h1 (SITE-03, decision 97)");
  assert.match(card[1], new RegExp(`card-loading-script">Loading[^<]*<a href="${az}">`), 'the loading line links the plain pages');
  assert.match(card[1], new RegExp(`<noscript><p class="card-loading">[^<]*<a href="${az}">`), 'so does the no-script line');
  assert.doesNotMatch(card[1], /data\/drugs\.json/, 'never the 38 MB file');
  assert.doesNotMatch(card[1], /data-figure|\$\d/, 'no figure before the data is checked');
  const q = /<input id="q"[^>]*>/.exec(static_)[0];
  assert.doesNotMatch(q, /\bdisabled\b/);
  assert.match(q, /placeholder="[^"]+"/);
});

test('the stamp stays on the page from the page, and goes to it from anywhere else', () => {
  assert.match(built.files['openbill.html'], /<a class="stamp" href="#"/);
  assert.match(built.files['methodology.html'], /<a class="stamp" href="openbill\.html"/);
});
