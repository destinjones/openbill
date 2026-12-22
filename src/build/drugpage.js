// The static pages of the website (docs/ARCHITECTURE.md, "Drug pages"): one page per product,
// one per FDA pharmacologic class, an A–Z index, the preview-card markup and the sitemap.
// tools/site.mjs reads the files, calls these renderers and writes what they return.
//
// DOM-free and pure: no fs, no clock, no network. Every number comes from src/core (the same
// summarizeProduct() the interactive card uses), every value written into HTML goes through esc()
// (the html`` tag below escapes every interpolation that is not itself an html`` fragment), and
// the pages have no JavaScript: only a JSON-LD data block, which browsers do not run.

import { esc } from '../core/esc.js';
import { linkRows } from '../core/pack.js';
import { groupProducts } from '../core/search.js';
import { summarizeProduct, partDNameContext, defaultQuantity, freshness, inputDates, distinctLabelers, labelerKey, rangesByUnit, unitRangeWords, unitGroupsWords, mfpVsPartDText, paidLadder, RULES, medicaidFill, fillInputRecords, formatFillAmount, productWeeklyMove, SINCE_JANUARY_FACTOR } from '../core/rules.js';
import { say, fill, swap, choices, strongParts, SLOTS, HONESTY, NOT_YOUR_PRICE, quarterText } from '../core/words.js';
import { formatMoney, formatUnitPrice, formatCount, formatPercent, formatFiledTotal, roundHalfUp } from '../core/money.js';
import { STATE_INFO, weakestState, formatRecordPrice } from '../core/provenance.js';
import { formatNdc, isNdc11 } from '../core/ndc.js';
import { SOURCE_INFO, NADAC_EXPLANATION_CODES } from '../core/sources.js';
import { uniqueSlugs, siteSlugs } from '../core/slug.js';
import { epcClasses, classIndex, siblings, related, epcName, classStanding, SIBLING_LIMIT, cmpNatural, genericOption } from '../core/related.js';
// exactGenericSiblings() moved to src/core/related.js with the card's generic row (decision 84); drug
// pages and tools still import it from here. src/build is not bundled into the page, so the
// bundler's rule against re-exports (docs/ARCHITECTURE.md, src/core) does not apply to this file.
export { exactGenericSiblings } from '../core/related.js';
import { SITE_URL, APP_NAME, REPO_URL, FAVICON } from '../core/config.js';
import { parsePeriod } from '../core/dates.js';
import { issueUrl } from '../core/report.js';
import { SECTIONS } from './methodology.js';
import { isInsulin, insulinNames, insulinView } from '../core/help.js';
import { askAtCounter } from '../core/counter.js';
import { citeNumber } from '../core/cite.js';
import { listView } from '../core/list.js';

/**
 * The date a person last rewrote what the static pages say. A page's sitemap lastmod is the later of
 * this and the last commit touching data/drugs.json (tools/site.mjs, siteDates). Bump it by hand in
 * a commit that changes the pages' content; a commit that only tidies code leaves it, so it does not
 * tell search engines every page changed (decision 55).
 */
export const PAGES_REWRITTEN = '2026-12-22'; // decision 99: what the name's Part D total covers, the chart's prices as text, the since-January heading with its year (decision 92); before, 2026-12-03: the generic row (decision 84), "Use this number" (decision 87) and "Add to my list" with its printed sheet (decision 88)

/** The CSP of every static page (docs/ARCHITECTURE.md): no script at all, styles and fonts from the site. */
export const SITE_CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

/** The showcase product (docs/ARCHITECTURE.md, "Showcase"): the site's own preview card. */
export const SHOWCASE = Object.freeze({ drug: 'ARIPIPRAZOLE 10 MG TABLET', qty: 30 });

/** Most related products linked from a drug page (the contract: up to 5). */
export const RELATED_LIMIT = 5;


/** NDCs listed openly on a drug page; more go inside a closed <details>. */
export const NDC_OPEN_LIMIT = 6;

/** The preview card's size in CSS pixels (rendered at device scale 1). */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/**
 * Preview cards are PNG files: og/<slug>.png and og/site.png. JPEG was tried and measured larger
 * for these flat-colour text cards, so it was reverted (decision 48).
 */
export const OG_IMAGE_EXT = 'png';
export const OG_IMAGE_TYPE = 'image/png';

/** A preview card's path under the site root: ogImagePath('aripiprazole-10-mg-tablet') → 'og/aripiprazole-10-mg-tablet.png'. */
export function ogImagePath(slug) {
  return `og/${slug}.${OG_IMAGE_EXT}`;
}

/** Every path below the site root is two folders deep (drug/<slug>/, class/<slug>/, drugs/<letter>/). */
const UP = '../../';

const CALCULATION = 'OpenBill calculation';

// ---------------------------------------------------------------- tiny HTML builder

class Html {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

function part(v) {
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
}

/** Template tag: every interpolation is escaped with esc(), except fragments made by html`` itself. */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    out += part(v) + strings[i + 1];
  });
  return new Html(out);
}

export function joinHtml(list, sep) {
  return new Html(list.map(part).join(sep));
}

// Links: relative paths inside the site, https:// pages, or a fragment. Anything else stops the build.
const HREF_RE = /^(?:https:\/\/[A-Za-z0-9.-]+(?:[/?#][^\s"<>`\\]*)?|#[A-Za-z0-9-]+|(?:\.\.\/)*(?:[a-z0-9][a-z0-9._-]*\/)*(?:[a-z0-9][a-z0-9._-]*)?(?:#[A-Za-z0-9=&%._~+!*'()-]*)?)$/;

function checkHref(href) {
  const h = String(href);
  if (!HREF_RE.test(h) || /^javascript:/i.test(h)) throw new Error(`drugpage: refusing link ${JSON.stringify(h)}`);
  return h;
}

export function link(href, text, attrs = '') {
  return html`<a href="${checkHref(href)}"${new Html(attrs)}>${text}</a>`;
}

/** Every methodology.html anchor a drug page links to (linkedAnchors(), checked by tools/site.mjs). */
const LINKED_ANCHORS = Object.freeze([
  'medicaid-fee-estimate',
  'negotiated-price',
  'honesty',
  'drug-pages',
  'source-nadac',
  'default-quantity',
  'explanation-codes',
  'limit-carried-forward',
  'reference-price',
  'join-part-d',
  'join-part-b',
  'source-partd',
  'source-asp_limits',
  'source-mfp',
  'part-b-per-nadac-unit',
  'spread',
  'generic-gap',
  'what-to-ask',
  'use-this-number',
]);

/**
 * Links into methodology.html, where the explanations every drug page shares live, so a page
 * links to them instead of repeating them (decision 52): [[anchor, text]], nulls skipped.
 */
function methodLinks(list) {
  const items = list.filter(Boolean).map(([anchor, text]) => {
    if (!LINKED_ANCHORS.includes(anchor)) throw new Error(`drugpage: methodology.html#${anchor} is not in LINKED_ANCHORS`);
    return link(`${UP}methodology.html#${anchor}`, text);
  });
  return items.length ? html`<p class="more-link">${joinHtml(items, ' · ')}</p>` : '';
}

// ---------------------------------------------------------------- small text helpers

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function uniqueCaseless(list) {
  const out = [];
  const seen = new Set();
  for (const s of list) {
    if (typeof s !== 'string' || !s.trim()) continue;
    const k = s.trim().toUpperCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(s.trim());
    }
  }
  return out;
}

/** Each item in curly quotes, for FDA terms that contain commas ("tablet, film coated"). */
function quoted(xs) {
  return xs.map((x) => `“${x}”`);
}

/** End a sentence with one full stop, also after a name that ends in one ("Inc."). */
function sentenceEnd(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** "a", "a and b", "a, b and c" */
function andList(xs) {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

function plural(n, one, many = `${one}s`) {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

function showNdc(ndc) {
  return isNdc11(ndc) ? formatNdc(ndc) : String(ndc);
}

function periodWords(period) {
  const p = parsePeriod(period);
  return p ? `${p.start} to ${p.end}` : '';
}

function isMissing(x) {
  return !x || x.missing === true;
}

function unitPrice(rec) {
  return `${formatRecordPrice(rec)}${rec.per ? ` per ${rec.per}` : ''}`;
}

function moneyRange(min, max, same) {
  const a = formatMoney(min.value);
  const b = formatMoney(max.value);
  return same || a === b ? a : `${a} – ${b}`;
}

/** The unit price alone, for a template that writes its own "per {unit_word}": "$0.11861", "$0.10 to $0.12". */
function unitAmount(range, dp = 5) {
  const a = formatUnitPrice(range.min.value, dp);
  const b = formatUnitPrice(range.max.value, dp);
  return a === b ? a : `${a} to ${b}`;
}

/** The year a Medicare record is for: "2024" for Part D's data year, "2026" for a negotiated price. */
function recordYear(rec) {
  const p = parsePeriod(rec && rec.period);
  if (p) return p.end.slice(0, 4);
  return rec && /^\d{4}-/.test(String(rec.effective_date)) ? String(rec.effective_date).slice(0, 4) : null;
}

/**
 * A template of `; `-joined parts (wrong.shown_value), with the parts that are absent left out
 * ("Drop absent parts", wording spec), as the card does: `parts` maps each part's index to its
 * variables, or to a string that replaces the part, or to null to drop it.
 */
function joinParts(key, parts) {
  return SLOTS[key].text
    .split('; ')
    .map((t, i) => {
      const p = parts[i];
      if (p === null || p === undefined) return null;
      return typeof p === 'string' ? p : fill(t, p);
    })
    .filter((x) => x !== null)
    .join('; ');
}

/**
 * Shorten a filled template to `max` characters by the spec's fallbacks, in order: each step is a
 * function from the text to a shorter one, applied only while the text is still too long.
 */
function fitTo(max, text, steps) {
  let t = text;
  for (const step of steps) {
    if (t.length <= max) break;
    t = step(t);
  }
  return t;
}

/** Cut a name at a word and add '…' so that `text` (which contains it once) fits `max`. */
function cutName(name, text, max) {
  const over = text.length - max;
  if (over <= 0) return text;
  const room = name.length - over - 1;
  const words = name.split(' ');
  let cut = '';
  for (const w of words) {
    const next = cut ? `${cut} ${w}` : w;
    if (next.length > room) break;
    cut = next;
  }
  // A first word longer than the room left is cut inside the word.
  return text.replace(name, `${cut || name.slice(0, Math.max(1, room))}…`);
}

/** A displayed amount as a JSON-LD number ("$3.35" → 3.35); "<$0.01" stays text. */
function shownNumber(text) {
  const t = String(text).replace(/^\$/, '').replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : String(text);
}

export function chip(state) {
  const info = STATE_INFO[state];
  return html`<span class="chip chip-${state}">${info ? info.label : state}</span>`;
}

/** A freshness chip (freshness().chip): "stale", or "out of date" for the second tier (owner call 8). */
function freshChip(x) {
  if (!x || !x.chip) return '';
  return html`<span class="chip ${x.tier === 'out_of_date' ? 'chip-out-of-date' : 'chip-stale'}">${x.chip}</span>`;
}

const TIER_RANK = Object.freeze({ ok: 0, stale: 1, out_of_date: 2 });

/** The chip of the oldest of a figure's sources, after a space, or ''. */
function freshChips(list) {
  const worst = list.reduce((w, x) => (!w || TIER_RANK[x.tier] > TIER_RANK[w.tier] ? x : w), null);
  return worst && worst.chip ? html` ${freshChip(worst)}` : '';
}

export function honestyLine(id, { firstSentenceOnly = false } = {}) {
  const line = HONESTY.find((h) => h.id === id);
  if (!line) throw new Error(`HONESTY has no line ${id}`);
  const parts = firstSentenceOnly ? line.parts.filter((p) => p.strong).slice(0, 1) : line.parts;
  return joinHtml(
    parts.map((p) => (p.strong ? html`<strong>${p.text}</strong>` : html`${p.text}`)),
    '',
  );
}

export function honestyText(id, opts) {
  const line = HONESTY.find((h) => h.id === id);
  if (!line) throw new Error(`HONESTY has no line ${id}`);
  return opts && opts.firstSentenceOnly ? line.parts.filter((p) => p.strong)[0].text : line.text;
}

/**
 * The five honesty lines, verbatim from the owner's brief, introduced as what they are: the rules
 * OpenBill holds its pages to (as methodology.html introduces them), not instructions to the reader.
 */
export function honestyList() {
  return html`<p>${APP_NAME} holds every page to these five rules, written by the project’s owner and quoted word for word:</p>
<ul class="honesty">${joinHtml(
    HONESTY.map((h) => html`<li>${honestyLine(h.id)}</li>`),
    '\n',
  )}</ul>`;
}

/** The disclaimer, from HONESTY "disclaimer" without its "Disclaimer footer:" label (as build.js does). */
function disclaimerText() {
  const t = honestyText('disclaimer');
  const m = /^Disclaimer footer:\s*(.+)$/.exec(t);
  return m ? `Disclaimer: ${m[1]}` : t;
}

// ---------------------------------------------------------------- provenance lines (as on the card)

function isCalculated(rec) {
  return rec.source_name === CALCULATION;
}

/** "CMS NADAC · file.csv · eff. 2026-09-23 · as of 2026-10-14 · retrieved 2026-10-17" */
function provText(rec) {
  const bits = [rec.source_name, rec.source_file];
  const p = parsePeriod(rec.period);
  bits.push(p && p.start === rec.effective_date ? `eff. ${p.start} to ${p.end}` : `eff. ${rec.effective_date}${p ? ` (period ${p.start} to ${p.end})` : ''}`);
  if (rec.as_of_date) bits.push(`as of ${rec.as_of_date}`);
  bits.push(`retrieved ${rec.retrieved_date}`);
  return bits.join(' · ');
}

/** The source lines of a figure: one per distinct source file and dates; calculated records list each input's own date. */
export function provTexts(records, inputs) {
  const out = [];
  const calc = records.filter(isCalculated);
  const groups = new Map();
  for (const r of records) {
    if (isCalculated(r)) continue;
    const k = [r.source_name, r.source_file, r.period || '', r.as_of_date || '', r.retrieved_date].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const recs of groups.values()) {
    const dates = [...new Set(recs.map((r) => r.effective_date))].sort();
    if (dates.length === 1) {
      out.push(provText(recs[0]));
      continue;
    }
    const r = recs[0];
    const when = dates.length <= 3 ? dates.join(', ') : `between ${dates[0]} and ${dates[dates.length - 1]} (${formatCount(dates.length)} dates)`;
    const bits = [r.source_name, r.source_file, `eff. ${when}${r.period ? ` (period ${periodWords(r.period)})` : ''}`];
    if (r.as_of_date) bits.push(`as of ${r.as_of_date}`);
    bits.push(`retrieved ${r.retrieved_date}`);
    out.push(bits.join(' · '));
  }
  if (calc.length) {
    const files = [];
    for (const r of calc) for (const f of String(r.source_file).split(' + ')) if (!files.includes(f)) files.push(f);
    out.push([CALCULATION, files.join(' + '), ...(inputs || []).map((i) => i.text)].join(' · '));
  }
  return out;
}

function provLines(key, records, inputs) {
  return joinHtml(
    provTexts(records, inputs).map((t) => html`<p class="prov mono" data-prov="${key}">${t}</p>`),
    '\n',
  );
}

/** What a calculated record's reason lists after "Estimated because:", verbatim, or null. */
function estimatedBecause(rec) {
  const reason = String((rec && rec.reason) || '');
  const at = reason.indexOf('Estimated because: ');
  return at >= 0 ? reason.slice(at + 'Estimated because: '.length).trim() || null : null;
}

// ---------------------------------------------------------------- the model

/**
 * The first character group of a name, for the A–Z pages: "a" … "z", or "0-9" for a name that
 * starts with a digit, "other" for anything else.
 * @param {string} name
 * @returns {string}
 */
export function letterOf(name) {
  const c = String(name).trim().charAt(0).toLowerCase();
  if (c >= 'a' && c <= 'z') return c;
  if (c >= '0' && c <= '9') return '0-9';
  return 'other';
}

function letterLabel(letter) {
  return letter === '0-9' ? '0–9' : letter === 'other' ? 'Other' : letter.toUpperCase();
}

/**
 * Everything the pages are rendered from, computed once from data/drugs.json:
 * linked rows, products (groupProducts), their slugs (siteSlugs: names that share a slug each
 * get a suffix from their own name; class slugs use uniqueSlugs, where a collision throws), the
 * Part D name context, the EPC class index and slugs, and
 * the A–Z letters. `dataDate` (ISO) is the date the page's data was last changed (git, or the NADAC
 * file date when history is unavailable); stale labels are judged on it, never on a clock.
 * @param {object} doc data/drugs.json, parsed
 * @param {{ dataDate?: string, buildId?: string }} [opts]
 * @returns {object}
 */
export function buildModel(doc, opts = {}) {
  if (!doc || !Array.isArray(doc.rows) || !doc.sources || !doc.sources.nadac) throw new Error('buildModel needs data/drugs.json with rows and a nadac source');
  const rows = linkRows(doc);
  const products = groupProducts(rows);
  const slugs = siteSlugs(products.map((p) => p.name));
  const byName = new Map(products.map((p) => [p.name, p]));
  const classes = classIndex(products);
  const classSlugByName = uniqueSlugs([...classes.keys()].map(epcName));
  const classSlugs = new Map([...classes.keys()].map((k) => [k, classSlugByName.get(epcName(k))]));
  const letters = new Map();
  for (const p of products) {
    const l = letterOf(p.name);
    if (!letters.has(l)) letters.set(l, []);
    letters.get(l).push(p);
  }
  const letterOrder = [...letters.keys()].sort((a, b) => rankLetter(a) - rankLetter(b) || cmp(a, b));
  // An A–Z page and a class page list names in reading order, numbers by value ("… 500 MG" before
  // "… 1,000 MG", SITE-21, decision 97); classIndex() keeps its own order for related() and the tables.
  for (const [l, list] of letters) letters.set(l, list.sort((a, b) => cmpNatural(a.name, b.name)));
  const classLists = new Map([...classes].map(([k, list]) => [k, Object.freeze(list.slice().sort((a, b) => cmpNatural(a.name, b.name)))]));
  const dataDate = opts.dataDate || doc.sources.nadac.as_of_date;
  // The date the pages' content last changed: the sitemap's lastmod and each page's dateModified
  // (tools/site.mjs, siteDates; decision 55). No code commit moves it.
  const pagesDate = opts.pagesDate || [dataDate, PAGES_REWRITTEN].sort().at(-1);
  return {
    doc,
    rows,
    products,
    byName,
    slugs,
    partDContext: partDNameContext(rows),
    classes,
    classLists,
    classSlugs,
    letters,
    letterOrder,
    dataDate,
    pagesDate,
    insulinNames: insulinNames(products), // for a product FDA lists with no class (help.js isInsulin)
    // openbill.html's build id (tools/site.mjs reads it), named in each page's citations; null
    // when the pages are built without the app (they then say "not recorded").
    buildId: typeof opts.buildId === 'string' && opts.buildId ? opts.buildId : null,
    facts: new Map(),
  };
}

function rankLetter(l) {
  return l === '0-9' ? 0 : l === 'other' ? 2 : 1;
}

function drugPath(model, name) {
  const slug = model.slugs.get(name);
  if (!slug) throw new Error(`no slug for ${JSON.stringify(name)}`);
  return `drug/${slug}/`;
}

function classPath(model, key) {
  const slug = model.classSlugs.get(key);
  if (!slug) throw new Error(`no class slug for ${JSON.stringify(key)}`);
  return `class/${slug}/`;
}

function letterPath(letter) {
  return `drugs/${letter}/`;
}

/** The app card for a product: "#drug=<name>&qty=<n>" on the site root. */
export function appHash(name, qty) {
  return `#drug=${encodeURIComponent(name)}${qty === undefined || qty === null ? '' : `&qty=${encodeURIComponent(String(qty))}`}`;
}

/** "Add to my list" (N3, decision 88): "#add=<name>&qty=<n>" on the site root opens the list with it. */
export function addHash(name, qty) {
  return `#add=${encodeURIComponent(name)}${qty === undefined || qty === null ? '' : `&qty=${encodeURIComponent(String(qty))}`}`;
}

// ---------------------------------------------------------------- one product's facts

/** FDA's nonproprietary name when the NADAC name does not contain it ("naproxen sodium"), else null. */
function missingGenericName(f) {
  const generic = uniqueCaseless(f.s.names.nonproprietary).map((x) => x.toLowerCase());
  if (!generic.length) return null;
  const first = generic[0].split(/[\s,/-]+/)[0];
  if (!first || f.name.toLowerCase().includes(first)) return null;
  return generic[0];
}

// Which freshness sources stand behind each kind of Medicare figure.
const REF_SOURCES = Object.freeze({ part_b: ['asp_limits', 'asp_crosswalk'], part_d: ['partd'], mfp: ['mfp'] });

function staleList(model, s, sources) {
  return s.freshness_inputs
    .filter((f) => sources.includes(f.source) && SOURCE_INFO[f.source])
    .map((f) => ({ source: f.source, ...freshness(f.record, SOURCE_INFO[f.source], model.dataDate) }))
    .filter((f) => f.stale);
}

/** The Part D names a product's Part D rows carry (“Aripiprazole”), or null. */
function partDNamesOf(s, product) {
  const ndcs = new Set(s.reference.ndcs || []);
  const pd = product.rows.find((r) => ndcs.has(r.ndc) && r.part_d);
  if (!pd) return null;
  return uniqueCaseless([pd.part_d.brand_name, pd.part_d.generic_name]);
}

/** The Part D figure a negotiated-price card keeps for its panel (reference.alternates), or null. */
function partDAlternate(s) {
  const ref = s.reference;
  if (isMissing(ref) || ref.kind !== 'mfp') return null;
  return (ref.alternates || []).find((a) => a && a.kind === 'part_d' && !isMissing(a.range)) || null;
}

/** The Medicare figure for the page: the summary's reference, in the card's words. */
function medicareFacts(s, product) {
  const ref = s.reference;
  if (isMissing(ref)) return { missing: true, reason: s.medicare_reason ? s.medicare_reason.text : ref.reason };
  const refPack = !isMissing(ref.pack) ? ref.pack : null;
  const dp = ref.kind === 'mfp' ? 6 : 5;
  const unitText = ref.kind === 'mfp' ? unitRangeWords(s, ref.range, dp) : unitGroupsWords(s, rangesByUnit(ref.range.records));
  const hero = ref.notes.find((n) => n.key !== 'honesty.not_your_price' && !/\.full$/.test(n.key));
  return {
    missing: false,
    kind: ref.kind,
    label: refPack ? ref.label : ref.label_unit || ref.label,
    text: refPack ? moneyRange(refPack.min, refPack.max, refPack.same) : unitText,
    unitText,
    unitAmount: unitAmount(ref.range, dp),
    perUnitOnly: !refPack,
    state: ref.range.state,
    period: periodWords(ref.range.min.period),
    year: recordYear(ref.range.min),
    quarter: ref.kind === 'part_b' ? quarterText(ref.range.min.period) : null,
    arith: ref.arith,
    hero: hero ? hero.text : null,
    notes: ref.notes,
    records: ref.range.records,
    inputs: ref.inputs,
    pack: refPack,
    partDNames: ref.kind === 'part_d' ? partDNamesOf(s, product) : null,
  };
}

/** F4, "NADAC + median Medicaid fee" (s.medicaid_fee): our estimate for one fill, withheld on a placeholder quantity. */
function f4Facts(s) {
  const m = s.medicaid_fee;
  if (isMissing(m)) return { missing: true, held: false, reason: m.reason, panel: [] };
  if (m.held) return { missing: true, held: true, reason: m.held_line, fee: m.fee ? m.fee.text : null, panel: m.panel || [] };
  const recs = s.nadac.same ? [s.nadac.min] : [s.nadac.min, s.nadac.max];
  return {
    missing: false,
    held: false,
    text: moneyRange(m.min, m.max, m.same),
    state: m.min.state === m.max.state ? m.min.state : 'estimated',
    formula: m.formula,
    fee: m.fee.text,
    records: m.same ? [m.min] : [m.min, m.max],
    inputs: inputDates(recs.map((record) => ({ label: 'NADAC', record }))),
    panel: m.panel || [],
    otc: m.otc_line ? m.otc_line.text : null,
  };
}

/**
 * The figures and words for one product, computed once: the summary from summarizeProduct() at the
 * product's starting quantity (defaultQuantity()), with the state Medicaid fee table and the source
 * dates, and the text every renderer shares, so the page, its JSON-LD, its title and its preview
 * card can never disagree. There is no clock: a negotiated price is judged on the NADAC file date
 * (summarizeProduct's default), and so is which of a drug's prices are future prices
 * (note.mfp.next, note.mfp.later; decision 80).
 * @param {object} model buildModel()
 * @param {{ name: string, rows: object[] }} product
 * @returns {object}
 */
export function drugFacts(model, product) {
  if (model.facts.has(product.name)) return model.facts.get(product.name);
  // A static page keeps its start and shows Medicaid's average fill as a second total beside it
  // (decision 94): it runs no script, so its figures stay where its title and preview put them.
  const dq = defaultQuantity(product, { fill: false });
  const sumOpts = { partDContext: model.partDContext, fees: model.doc.medicaid_dispensing_fees, sources: model.doc.sources, totals: model.doc.part_d_totals, fillStart: false };
  const s = summarizeProduct(product.rows, dq.qty, sumOpts);
  const qty = dq.qty;
  const vars = s.quantity.vars;
  const qtyText = vars ? vars.qty_phrase : formatCount(qty);
  const nadacAsOf = uniqueCaseless(s.nadac.records.map((r) => r.as_of_date || '')).sort().join(', ') || null;
  const nadacEff = [...new Set(s.nadac.records.map((r) => r.effective_date))].sort();

  let pharmacy;
  if (isMissing(s.pack)) {
    pharmacy = { kind: 'unit', text: unitGroupsWords(s, s.nadac_by_unit), state: s.nadac.state, reason: s.pack.reason, records: s.nadac.records };
  } else {
    const hero = s.pack.notes.find((n) => n.key === 'note.nadac.hero');
    pharmacy = {
      kind: 'pack',
      text: moneyRange(s.pack.min, s.pack.max, s.pack.same),
      state: s.pack.min.state === s.pack.max.state ? s.pack.min.state : s.nadac.state,
      arith: s.pack.arith,
      hero: hero ? hero.text : null,
      notes: s.pack.notes,
      records: s.nadac.records,
    };
  }
  const ref = s.reference;
  const f = {
    product,
    name: product.name,
    slug: model.slugs.get(product.name),
    path: drugPath(model, product.name),
    s,
    qty,
    qtyText,
    placeholder: s.quantity.placeholder,
    nadacAsOf,
    nadacEff,
    pharmacy,
    medicare: medicareFacts(s, product),
    compare: s.compare,
    f4: f4Facts(s),
    stale: {
      nadac: staleList(model, s, ['nadac']),
      medicare: isMissing(ref) ? [] : staleList(model, s, REF_SOURCES[ref.kind] || []),
      total: s.partd_total ? [freshness(s.partd_total.record, SOURCE_INFO.partd, model.dataDate)].filter((x) => x.stale).map((x) => ({ source: 'partd', ...x })) : [],
    },
    // N7 (decision 92): the name's Part D total and its years (part_d_totals[key].years), or null.
    total: s.partd_total ? { ...s.partd_total, years: (model.doc.part_d_totals[s.partd_total.key] || {}).years || [] } : null,
    classes: epcClasses(product),
    // An oral tablet or capsule by FDA (or its NADAC name): the products that start at 30, a plain
    // one-month supply of a once-a-day medicine. Everything else priced per EA starts at 1 or at
    // FDA's package count (defaultQuantity(), decision 48), so every title can quote the card's own
    // pack total.
    oralSolid: Boolean(dq.form && dq.form.oral_solid),
    // A tablet or capsule that is swallowed, with no outlier FDA listing (eaForm().plain): the
    // page then needs no more than the one-month sentence; otherwise it gives the full reason
    // (sublingual and buccal tablets and films, an outlier NDC; decision 49).
    plainStart: Boolean(dq.form && dq.form.plain),
    fill: fillFacts(product, dq, sumOpts),
  };
  f.genericName = missingGenericName(f);
  model.facts.set(product.name, f);
  return f;
}

// ---------------------------------------------------------------- title, description

/** Longest title that keeps " | OpenBill" (search results cut titles at about 60–70 characters; static.title's cap). */
export const TITLE_TARGET = 70;

/** Longest FDA generic name added to a title or description (SEO-7). */
export const TITLE_GENERIC_MAX = 32;

/** Longest meta description (static.meta.*, class.meta, az.meta). */
export const META_MAX = 160;

/** The pack total's ends, for a template that writes "{nadac_lo} to {nadac_hi}". */
function packEnds(pack) {
  return { lo: formatMoney(pack.min.value), hi: formatMoney(pack.max.value) };
}

/**
 * The title before the site name: static.title, static.title.range when the NDCs' totals differ,
 * static.title.unit on a placeholder quantity (no pack total, nadac-25). NDCs priced per different
 * units have no pack total and no single unit word, so their title names the per-unit prices.
 */
function titleBase(f, name) {
  const s = f.s;
  if (f.pharmacy.kind === 'unit') return `${name}: average invoice price ${f.pharmacy.text}`;
  if (f.placeholder) return say('static.title.unit', { name, nadac_unit: unitAmount(s.nadac), unit_word: s.unit_words.word });
  const v = s.quantity.vars;
  if (s.pack.same || formatMoney(s.pack.min.value) === formatMoney(s.pack.max.value)) return say('static.title', { name, nadac_pack: f.pharmacy.text, qty: v.qty, unit_plural: v.unit_plural });
  const e = packEnds(s.pack);
  return say('static.title.range', { name, nadac_lo: e.lo, nadac_hi: e.hi, qty: v.qty, unit_plural: v.unit_plural });
}

/** The figure a static meta description quotes for a Medicare figure: the pack total, else the per-unit price. */
function metaMedicare(m) {
  return m.text;
}

/**
 * The page title and meta description, from the page's own numbers (static.title, static.meta.*).
 * Title: ' | OpenBill' is appended when the whole stays at or under TITLE_TARGET, and the FDA
 * generic name is added after the name only when it still fits. Meta: the required line comes
 * before any Medicare figure; while over META_MAX, ' (NADAC, {as_of})' becomes ' (NADAC)', then
 * the last sentence (the Medicare figure) is dropped, then the name is cut at a word with '…'.
 * @param {object} f drugFacts()
 * @returns {{ title: string, description: string }}
 */
export function drugMeta(f) {
  // A long multi-ingredient name (a prenatal vitamin lists twenty) stays on the page, not in the title.
  const named = f.genericName && f.genericName.length <= TITLE_GENERIC_MAX && !f.genericName.includes(',') ? `${f.name} (${f.genericName})` : f.name;
  const site = ` | ${APP_NAME}`;
  const plain = titleBase(f, f.name);
  const withGeneric = titleBase(f, named);
  let title;
  if (`${plain}${site}`.length <= TITLE_TARGET) title = `${withGeneric}${site}`.length <= TITLE_TARGET ? `${withGeneric}${site}` : `${plain}${site}`;
  else title = withGeneric.length <= TITLE_TARGET ? withGeneric : plain;
  return { title, description: metaDescription(f) };
}

function metaDescription(f) {
  const s = f.s;
  const m = f.medicare;
  const asOf = f.nadacAsOf;
  const key = m.missing ? 'static.meta.none' : m.kind === 'part_b' ? 'static.meta.partb' : m.kind === 'mfp' ? 'static.meta.mfp' : 'static.meta.partd';
  let template = SLOTS[key].text;
  // NDCs priced per different units: no pack total, so the per-unit prices take its place.
  if (f.pharmacy.kind === 'unit') template = swap(template, '{nadac_pack} average invoice price for {qty_text}', 'average invoice price {nadac_pack}');
  const vars = { name: f.name, nadac_pack: f.pharmacy.text, qty_text: f.qtyText, as_of: asOf };
  if (!m.missing) {
    if (m.kind === 'part_d') Object.assign(vars, { pd_year: m.year, partd_pack: metaMedicare(m) });
    else if (m.kind === 'part_b') vars.partb_pack = metaMedicare(m);
    else Object.assign(vars, { mfp_year: m.year, mfp_pack: metaMedicare(m) });
  }
  const text = fill(template, vars);
  const lastSentence = (t) => (m.missing ? t : t.slice(0, t.lastIndexOf(NOT_YOUR_PRICE) + NOT_YOUR_PRICE.length));
  return fitTo(META_MAX, text, [
    (t) => t.replace(m.missing ? `, ${asOf})` : ` (NADAC, ${asOf})`, m.missing ? ')' : ' (NADAC)'),
    lastSentence,
    // Only NDCs priced per different units can still be over: their per-unit prices are long, so
    // the gloss of NADAC goes before the name is cut.
    (t) => (m.missing ? t.replace(/\), a CMS survey average of retail pharmacies' invoice prices\.$/, ').') : t),
    (t) => cutName(f.name, t, META_MAX),
  ]);
}

/**
 * The line above the figures on the page's card and on its preview card, so the two never differ:
 * the card's own kicker ("For 30 tablets, our starting number", "For 1 package: 28 tablets", "For 1
 * patch, not a package"), or the per-unit line when the NDCs are priced in different units.
 */
export function quantityKicker(f) {
  return f.pharmacy.kind === 'unit' || !f.s.quantity.kicker ? 'Per unit: no single pack total' : f.s.quantity.kicker;
}

// ---------------------------------------------------------------- the card (figures)

function figPharmacy(f) {
  const p = f.pharmacy;
  const fresh = freshChips(f.stale.nadac);
  const label = say('label.nadac');
  if (p.kind === 'unit') {
    return html`<section class="fig fig-pharmacy" aria-labelledby="fig-ph">
<h2 id="fig-ph" class="fig-label">${label}</h2>
<p class="fig-value"><span class="amount amount-unit" data-figure="pharmacy">${p.text}</span> ${chip(p.state)}${fresh}</p>
<p class="why">${p.reason}</p>
${provLines('pharmacy', p.records)}
</section>`;
  }
  return html`<section class="fig fig-pharmacy" aria-labelledby="fig-ph">
<h2 id="fig-ph" class="fig-label">${label}</h2>
<p class="fig-value"><span class="amount" data-figure="pharmacy">${p.text}</span> ${chip(p.state)}${fresh}</p>
<p class="arith mono">${p.arith}</p>
${p.hero ? html`<p class="fig-note">${p.hero}</p>` : ''}
${provLines('pharmacy', p.records)}
</section>`;
}

function figMedicare(f) {
  const m = f.medicare;
  if (m.missing) {
    // FX-11: "We don't know yet" and exactly one reason line.
    return html`<section class="fig fig-medicare fig-missing" aria-labelledby="fig-md">
<h2 id="fig-md" class="fig-label">${say('label.medicare_missing')}</h2>
<p class="fig-value"><span class="unknown" data-figure="medicare">${say('value.unknown')}</span></p>
<p class="why">${m.reason}</p>
</section>`;
  }
  const ended = m.kind === 'mfp' && f.s.mfp.chip ? html` <span class="chip chip-out-of-date">${f.s.mfp.chip}</span>` : '';
  // Every future negotiated price goes with today's (review NUM-03): note.mfp.next, then each note.mfp.later.
  const future = m.kind === 'mfp' ? f.s.mfp.notes.filter((n) => n.key === 'note.mfp.next' || n.key === 'note.mfp.later') : [];
  return html`<section class="fig fig-medicare" aria-labelledby="fig-md">
<h2 id="fig-md" class="fig-label">${m.label}</h2>
<p class="fig-value"><span class="amount${m.perUnitOnly ? ' amount-unit' : ''}" data-figure="medicare">${m.text}</span> ${chip(m.state)}${freshChips(f.stale.medicare)}${ended}</p>
${m.arith ? html`<p class="arith mono">${m.arith}</p>` : ''}
${m.hero ? html`<p class="fig-note">${m.hero}</p>` : ''}
${future.map((n) => html`<p class="fig-note fig-note-small" data-note="${n.key}">${n.text}</p>`)}
<p class="not-yours">${honestyLine('not-your-price', { firstSentenceOnly: true })}</p>
${provLines('medicare', m.records, m.inputs)}
</section>`;
}

/**
 * Medicare Part D's total under the product's name (N7, decision 92), the block the app's card
 * shows (totalBlock in src/app/app.js), after the product's own figures on every page, with or
 * without a Medicare figure: a figure for the whole name is never set in this product's place.
 * Its own data-figure, never "medicare"; never in the JSON-LD.
 */
function figTotal(f) {
  const t = f.total;
  if (!t) return '';
  return html`<section class="fig fig-total" aria-labelledby="fig-tot">
<h2 id="fig-tot" class="fig-label">${t.label}</h2>
<p class="fig-value"><span class="amount amount-total" data-figure="partd-total">${t.amount}</span> ${chip(t.record.state)}${freshChips(f.stale.total)}</p>
<p class="not-yours">${honestyLine('not-your-price', { firstSentenceOnly: true })}</p>
${t.lines.map((l) => html`<p class="fig-note" data-note="${l.key}">${l.text}</p>`)}
${provLines('total', [t.record])}
</section>`;
}

/**
 * The name's totals for each data year the Part D file carries (N7, static pages only): year,
 * total cost, claims and people with a claim, as CMS files them, "not filed" where CMS leaves a
 * cell blank; then what the table is not, and its one source file.
 */
function totalsTable(f) {
  const t = f.total;
  if (!t || !t.years.length) return '';
  const cell = (v, money) => (typeof v === 'number' ? (money ? formatFiledTotal(v) : formatCount(v)) : say('static.td.blank'));
  const rows = t.years.map(([y, spend, claims, benes]) => html`<tr><th scope="row">${String(y)}</th><td class="num">${cell(spend, true)}</td><td class="num">${cell(claims)}</td><td class="num">${cell(benes)}</td></tr>`);
  const rec = t.record;
  return html`<table class="compare totals">
<caption>${say('static.total.caption', { name: t.name })}</caption>
<thead><tr><th scope="col">${say('static.th.year')}</th><th scope="col">${say('static.th.total')}</th><th scope="col">${say('static.th.claims')}</th><th scope="col">${say('static.th.benes')}</th></tr></thead>
<tbody>
${joinHtml(rows, '\n')}
</tbody>
</table>
<p>${say('static.total.note')}</p>
<p class="prov mono" data-prov="total-years">${say('static.total.source', { file: rec.source_file, pd_asof: rec.as_of_date || rec.effective_date, retrieved: rec.retrieved_date })}</p>`;
}

/**
 * F4, "NADAC + median Medicaid fee": our estimate for one fill, always estimated, never a cash
 * price; nothing is compared with it as a multiple. Withheld on a placeholder quantity (f4.held).
 */
/**
 * Medicaid's average fill on a static page (decision 94), or null: the fill record, the NADAC total
 * at it (one decimal, as the card's chip), and that total's arithmetic and records. Only for a
 * product whose fill is known and whose pack has one unit.
 */
function fillFacts(product, dq, sumOpts) {
  const rec = dq.fill || medicaidFill(product.rows, { oralSolid: Boolean(dq.form && dq.form.oral_solid) });
  if (!rec || rec.missing || !dq.unit) return null;
  const qty = roundHalfUp(rec.value, 1);
  const s = summarizeProduct(product.rows, qty, { ...sumOpts, set: true });
  if (isMissing(s.pack)) return null;
  const plural = dq.form && dq.form.oral_solid ? dq.unit_words.plural : undefined;
  return {
    record: rec,
    inputs: inputDates(fillInputRecords(rec).map((record, i) => ({ label: i === 0 ? 'units reimbursed' : 'prescriptions', record }))),
    amount: formatFillAmount(rec.value, dq.unit, plural),
    text: moneyRange(s.pack.min, s.pack.max, s.pack.same),
    state: s.pack.min.state === s.pack.max.state ? s.pack.min.state : s.nadac.state,
    arith: s.pack.arith,
    records: s.nadac.records,
  };
}

/**
 * The second total (decision 94): the average invoice price at Medicaid's average fill, beside the
 * card's own, each with its provenance, and the fill's own line, chip and sources.
 */
function figFill(f) {
  const x = f.fill;
  if (!x) return '';
  return html`<section class="fig fig-fill" aria-labelledby="fig-fill">
<h2 id="fig-fill" class="fig-label">${say('static.fill.label', { amount: x.amount })}</h2>
<p class="fig-value"><span class="amount" data-figure="fill-total">${x.text}</span> ${chip(x.state)}</p>
<p class="arith mono">${x.arith}</p>
<p class="fig-note">${say('qty.reason.fill')}</p>
${provLines('fill-total', x.records)}
<p class="fig-note" data-figure="fill">${say('qty.fill.info', { amount: x.amount })} ${chip(x.record.state)}</p>
${provLines('fill', [x.record], x.inputs)}
</section>`;
}

function figF4(f) {
  const c = f.f4;
  const label = say('label.f4');
  if (c.missing) {
    return html`<section class="fig fig-f4 fig-missing" aria-labelledby="fig-f4">
<h2 id="fig-f4" class="fig-label">${label}</h2>
<p class="fig-value"><span class="unknown" data-figure="f4">${say('value.unknown')}</span></p>
<p class="why">${c.reason}</p>
</section>`;
  }
  return html`<section class="fig fig-f4" aria-labelledby="fig-f4">
<h2 id="fig-f4" class="fig-label">${label}</h2>
<p class="fig-value"><span class="amount" data-figure="f4">${c.text}</span> ${chip(c.state)}</p>
<p class="arith mono">${c.formula}</p>
<p class="fig-note">${say('note.f4.hero')} ${link(`${UP}methodology.html#medicaid-fee-estimate`, 'How it is worked out')}</p>
${c.otc ? html`<p class="why" data-line="note.f4.otc">${c.otc}</p>` : ''}
${provLines('f4', c.records, c.inputs)}
<p class="prov mono" data-prov="f4-fees">${say('fresh.fees')}</p>
</section>`;
}

/**
 * "How the two compare" (s.compare). The multiple shows only on the plain and extreme forms, with
 * its estimated chip; a screen reader hears it as words ("13.1 times"), never "×". Every other form
 * says "Not compared" and why.
 */
function figCompare(f) {
  const c = f.compare;
  const sp = f.s.spread;
  const value = c.shown
    ? html`<span class="multiple" data-figure="spread" aria-hidden="true">${c.hero}</span><span class="visually-hidden">${c.words}</span> ${chip(c.multiple.state)}`
    : html`<span class="unknown not-compared" data-figure="spread">${c.hero}</span>`;
  // One lead caveat: the form's headline, else the same-year lead (N5, decision 95).
  const head = c.headline ? { key: null, text: c.headline } : c.lead;
  const lines = c.lines.map((l, i) => html`<p class="${i === 0 && !head ? 'spread-sentence' : 'caveat'}" data-line="${l.key}">${l.text}</p>`);
  const form = c.form === 'extreme' ? ' spread-extreme' : c.shown ? '' : ' spread-missing';
  return html`<section class="spread${form}" aria-labelledby="fig-sp">
<h2 id="fig-sp" class="fig-label">${say('static.h2.compare')}</h2>
<p class="fig-value">${value}</p>
${head ? (head.key ? html`<p class="spread-sentence spread-headline" data-line="${head.key}">${head.text}</p>` : html`<p class="spread-sentence spread-headline">${head.text}</p>`) : ''}
${joinHtml(lines.slice(0, 1), '\n')}
${figSameYear(f)}${joinHtml(lines.slice(1), '\n')}
${c.shown && !isMissing(sp) ? provLines('spread', sp.range.records, sp.inputs) : ''}
</section>`;
}

/**
 * The same-year check (N5, decision 95), as the app's card shows it (sameYearHtml in
 * src/app/app.js): the sentence, its chip and "Medicare's price is not your price." in one
 * paragraph, then its source line; or "We don't know yet" and why.
 */
function figSameYear(f) {
  const y = f.s.same_year;
  if (!y) return '';
  if (isMissing(y)) {
    return html`<div class="same-year" data-same="missing"><p class="same-line"><span class="same-k">${say('same.prefix')}</span> <span class="unknown">${say('value.unknown')}</span></p><p class="caveat" data-line="same.${y.code || 'missing'}">${y.reason}</p></div>
`;
  }
  return html`<div class="same-year" data-same="shown"><p class="same-line"><span data-figure="same-year">${y.text}</span> ${chip(y.record.state)} <strong class="same-not-yours">${NOT_YOUR_PRICE}</strong></p>
${provLines('same-year', [y.record], y.inputs)}</div>
`;
}

/** The since-January line (N5), as the app's card shows it (sinceHtml in src/app/app.js). */
function figSince(f) {
  const t = f.s.since_january;
  if (!t) return '';
  return html`<section class="fig fig-since" aria-labelledby="fig-since">
<h2 id="fig-since" class="fig-label">${t.label}</h2>
<p class="since-line" data-figure="since-january">${t.text} ${chip(t.state)}</p>
<p class="fig-note" data-note="since.note">${t.note}</p>
${t.ndcs_line ? html`<p class="fig-note" data-note="since.ndcs">${t.ndcs_line}</p>` : ''}
${provLines('since-january', [t.first, t.now])}
</section>`;
}

/**
 * Every weekly NADAC value of the year for one NDC of the product (N5, decision 95; static pages
 * only): the lower middle of its NDCs by today's price (ties by NDC), when the product's weekly NADAC
 * moved SINCE_JANUARY_FACTOR or more (productWeeklyMove). One entry per weekly file of the NADAC
 * file (sources.nadac.history.weeks): the value and the date it took effect, as filed, or null when
 * the NDC is not in that week's file in today's unit. Null for a product that did not move so.
 */
function weeklyFacts(model, product) {
  const weeks = model.doc.sources && model.doc.sources.nadac && model.doc.sources.nadac.history && model.doc.sources.nadac.history.weeks;
  if (!Array.isArray(weeks) || weeks.length < 2) return null;
  if (!(productWeeklyMove(product.rows, weeks.length) >= SINCE_JANUARY_FACTOR)) return null;
  const rows = product.rows
    .filter((r) => r.nadac && r.nadac_history && Array.isArray(r.nadac_history.weekly) && r.nadac_history.weekly.length)
    .sort((a, b) => a.nadac.value - b.nadac.value || cmp(a.ndc, b.ndc));
  if (!rows.length) return null;
  const row = rows[Math.floor((rows.length - 1) / 2)];
  const points = weeks.map((week, i) => {
    const run = row.nadac_history.weekly.find((x) => x[0] <= i && i <= x[1]);
    return run ? { week, value: run[2], eff: run[3] } : { week, value: null, eff: null };
  });
  const values = points.filter((x) => x.value !== null).map((x) => x.value);
  return { ndc: row.ndc, unit: row.unit, record: row.nadac, points, lo: Math.min(...values), hi: Math.max(...values), year: weeks[weeks.length - 1].slice(0, 4) };
}

// The chart's drawing area, in viewBox units: a step line from the first weekly file to the last.
const CHART = Object.freeze({ width: 600, height: 160, left: 2, right: 2, top: 8, bottom: 8 });

const pt = (n) => (Math.round(n * 10) / 10).toString();

/**
 * An inline SVG step chart of weeklyFacts()'s values (decision 95): presentation attributes only,
 * no style attribute, no script and no external reference, so the page's CSP needs nothing new;
 * colours from currentColor, so it follows the light and dark themes. A week the NDC is not in
 * breaks the line. Its text alternative is the aria-label; the table under it lists every value. It
 * holds no text of its own: the drawing shrinks to a phone's width, and text in it shrank to 7 px
 * (decision 99), so weeklySection() puts its highest and lowest values in the page's own text.
 */
export function weeklyChart(w, unitWord) {
  // Week i spans [x(i), x(i + 1)): the last weekly file gets a step as wide as the others.
  const n = w.points.length;
  const x = (i) => CHART.left + (i * (CHART.width - CHART.left - CHART.right)) / n;
  const span = CHART.height - CHART.top - CHART.bottom;
  const y = (v) => (w.hi === w.lo ? CHART.top + span / 2 : CHART.top + ((w.hi - v) / (w.hi - w.lo)) * span);
  let d = '';
  let prev = null;
  w.points.forEach((p, i) => {
    if (p.value === null) {
      if (prev !== null) d += `H${pt(x(i))}`;
      prev = null;
      return;
    }
    if (prev === null) d += `M${pt(x(i))} ${pt(y(p.value))}`;
    else if (p.value !== prev) d += `H${pt(x(i))}V${pt(y(p.value))}`;
    prev = p.value;
  });
  if (prev !== null) d += `H${pt(x(n))}`;
  const label = say('static.weekly.chart', { unit_word: unitWord, ndc: showNdc(w.ndc), year: w.year, lo: formatUnitPrice(w.lo), hi: formatUnitPrice(w.hi) });
  return html`<svg class="weekly-chart" viewBox="0 0 ${String(CHART.width)} ${String(CHART.height)}" role="img" aria-label="${label}" focusable="false">
<line x1="${pt(CHART.left)}" y1="${pt(CHART.height - CHART.bottom)}" x2="${pt(CHART.width - CHART.right)}" y2="${pt(CHART.height - CHART.bottom)}" stroke="currentColor" stroke-width="1" stroke-opacity="0.35"/>
<path d="${d}" fill="none" stroke="currentColor" stroke-width="2"/>
</svg>`;
}

/**
 * The year's weekly NADAC on a static page (decision 95): the chart, then a table with one row per
 * weekly file of the year: its date, the NDC's NADAC per unit in it with its state, and the date it
 * took effect; then which NDC it is and what it does not say, and the one source file.
 */
function weeklySection(model, f) {
  const w = weeklyFacts(model, f.product);
  if (!w) return '';
  const word = f.s.unit_words.word;
  const rec = w.record;
  const rows = w.points.map((p) =>
    p.value === null
      ? html`<tr><th scope="row">${p.week}</th><td colspan="2">${say('static.td.not_listed')}</td></tr>`
      : html`<tr><th scope="row">${p.week}</th><td class="num">${formatUnitPrice(p.value)} ${chip('filed')}</td><td>${p.eff}</td></tr>`,
  );
  return html`<h3 id="h-weekly">${say('static.weekly.caption', { unit_word: word, ndc: showNdc(w.ndc), year: w.year })}</h3>
<figure class="weekly">
<p class="weekly-edge" aria-hidden="true">${say('static.weekly.hi', { price: formatUnitPrice(w.hi) })}</p>
${weeklyChart(w, word)}
<p class="weekly-edge" aria-hidden="true">${say('static.weekly.lo', { price: formatUnitPrice(w.lo) })}</p>
</figure>
<table class="compare weekly-table" data-weeks="${String(w.points.length)}">
<caption>${say('static.weekly.caption', { unit_word: word, ndc: showNdc(w.ndc), year: w.year })}</caption>
<thead><tr><th scope="col">${say('static.th.week')}</th><th scope="col">${say('static.th.week_nadac')}</th><th scope="col">${say('static.th.week_eff')}</th></tr></thead>
<tbody>
${joinHtml(rows, '\n')}
</tbody>
</table>
<p>${say('static.weekly.note')}</p>
<p class="prov mono" data-prov="weekly">${say('static.weekly.source', { file: rec.source_file, retrieved: rec.retrieved_date })}</p>`;
}

/**
 * The generic row at the top of a brand's card, right under the page's title (N1, decision 84):
 * genericOption()'s row, as the interactive card shows it, with a plain link to the generic's own
 * page when one product is linked, and no script. '' when there is no row (a generic or a
 * biologic). Unlike the interactive card, which keeps the phone's first screen for the figures, the
 * page gives the figure's source line in the row itself, as each of its figures does.
 */
function genericRowHtml(model, g) {
  if (!g) return '';
  if (g.kind === 'none') return html`<p class="generic generic-none" data-generic="none">${g.text}</p>`;
  const figure = html`<span class="generic-figure">${g.figure}</span> ${chip(g.state)}`;
  const lead =
    g.kind === 'linked'
      ? link(`${UP}${drugPath(model, g.sibling.name)}`, html`<span class="generic-lead">${g.lead}</span> ${figure}`, ' class="generic-link"')
      : html`<p class="generic-lead">${g.lead} ${figure}</p>
<p class="generic-why">${g.why}</p>`;
  return html`<div class="generic generic-${g.kind}" data-generic="${g.kind}">
${lead}
${g.lower_line ? html`<p class="generic-lower">${g.lower_line}</p>` : ''}
<p class="generic-ask">${g.ask}</p>
${provLines('generic', g.range.records)}
</div>`;
}

/**
 * The ladder without the reader's row (N2, decision 85): the card's figures for its quantity,
 * lowest first, and what we don't know yet, last. Each row is a figure the card shows a few lines
 * above with its full source line, so the key under the rows points there (n2.static.sources)
 * instead of repeating the lines, which cost the pages 0.6 points of their own prose (decision 52;
 * owner call in decision 85). No script: "Check a price you were told" opens the interactive card at the same quantity, where the
 * reader's own number joins the rows. On a placeholder quantity there are no rows, as on the card
 * (FX-01): "How the two compare" says why, and only the link is given.
 */
function ladderHtml(f, g) {
  const L = paidLadder(null, f.s, g);
  const told = html`<p class="ladder-cta">${link(`${UP}${appHash(f.name, f.qty)}`, say('n2.static_link'), ' class="button"')}</p>`;
  if (L.held) return told;
  const rows = L.rows.map(
    (r) => html`<li class="ladder-row" data-row="${r.id}"><span class="ladder-label">${r.label}</span> <span class="ladder-value">${r.text}</span> ${chip(r.state)}${r.note ? html`<span class="ladder-note">${r.note.text}</span>` : ''}</li>`,
  );
  const missing = L.missing.map((m) => html`<li data-missing="${m.id}"><span class="ladder-label">${m.label}</span> ${m.text}</li>`);
  return html`<section class="ladder" aria-labelledby="h-ladder">
<h2 id="h-ladder" class="fig-label">${L.title.text}</h2>
<ol class="ladder-rows">${joinHtml(rows, '\n')}</ol>
<p class="prov ladder-prov">${say('n2.static.sources')}</p>
${missing.length ? html`<ul class="ladder-missing">${joinHtml(missing, '\n')}</ul>` : ''}
${told}
</section>`;
}

function cardHtml(f, row = '', g = null) {
  return html`<section class="card" aria-label="The figures">
${row}
<p class="card-kicker">${quantityKicker(f)}</p>
${figPharmacy(f)}
${figMedicare(f)}
<hr class="rule">
${figCompare(f)}
${figFill(f)}
${figF4(f)}
${figSince(f)}${figTotal(f)}${ladderHtml(f, g)}
<p class="card-cta">${link(`${UP}${appHash(f.name, f.qty)}`, 'Open the interactive card', ' class="button"')} <span class="why">Change the quantity, type what you were charged, and see every record in full.</span></p>
<p class="card-cta card-add">${link(`${UP}${addHash(f.name, f.placeholder ? null : f.qty)}`, say('list.add'), ' class="button"')}</p>
</section>`;
}

/**
 * The page on paper (N3, decision 88; site.css @media print): a one-medicine sheet, the row "My
 * list" prints, from the same listView() (src/core/list.js), with the two blank columns "Cash price
 * they quote" and "My plan's copay" for the reader's pen, then "Medicare's price is not your
 * price." when it shows a Medicare figure, and the build. Never seen on screen. It sits outside
 * <main>, so the unique-prose measure (decision 52) reads the page as before.
 */
function sheetHtml(model, f) {
  const opts = { partDContext: model.partDContext, fees: model.doc.medicaid_dispensing_fees, sources: model.doc.sources, fillStart: false };
  // A stand-in amount is the card's start, with no amount of its own, so the sheet says it is a
  // stand-in (decision 90: an amount on a list is the reader's).
  const v = listView([{ name: f.name, qty: f.placeholder ? null : String(f.qty) }], {
    find: () => f.product,
    summarize: (p, q) => (q === undefined || q === String(f.qty) ? f.s : summarizeProduct(p.rows, q, opts)),
    asOf: model.doc.sources.nadac.as_of_date,
    buildId: model.buildId || undefined,
  });
  const r = v.rows[0];
  const n = r.nadac;
  const m = r.medicare;
  const medicare = m.unknown ? html`${m.label}: ${m.text}` : html`${m.label}: <span class="mono">${m.text}</span> ${chip(m.state)}`;
  return html`<div class="print-sheet">
<table class="list-table"><thead><tr>${choices('list.sheet.cols').map((c) => html`<th scope="col">${c}</th>`)}</tr></thead>
<tbody><tr><th scope="row">${r.name}</th><td>${r.qty_phrase || `${r.qty_text} ${r.unit_plural}`}${r.standin ? html`<br><span class="why">${r.standin.text}</span>` : ''}</td><td><span class="mono">${n.text}</span> ${chip(n.state)}${n.reason ? html`<br><span class="why">${n.reason}</span>` : ''}</td><td>${medicare}</td><td class="list-blank"></td><td class="list-blank"></td></tr></tbody></table>
<p class="list-sheet-note">${say('list.sheet.note')}</p>
${v.medicare ? html`<p class="not-yours"><strong>${NOT_YOUR_PRICE}</strong></p>` : ''}
${v.build ? html`<p class="mono list-build">${v.build}</p>` : ''}
</div>`;
}

// ---------------------------------------------------------------- the prose

function labelerNames(product) {
  const dl = distinctLabelers(product.rows.map((r) => r.identity && r.identity.labeler).filter((x) => typeof x === 'string' && x.trim()));
  return dl ? dl.map((l) => l.name) : [];
}

function rateClassWords(s) {
  const rc = s.rate_classes;
  if (rc.length === 1 && rc[0] === 'G') return 'as a generic drug (rate-setting class G)';
  if (rc.length === 1 && rc[0] === 'B') return 'as a brand-name drug (rate-setting class B)';
  if (rc.length === 1) return `in its brand rate-setting class ${rc[0]}`;
  return `under the rate-setting classes ${andList(rc)}, depending on the NDC`;
}

function whatItIs(f) {
  const { product, s } = f;
  const out = [];
  const listed = product.rows.filter((r) => r.identity);
  const n = s.counts.rows;
  if (!listed.length) {
    out.push(
      `${s.name} is how the CMS NADAC file names this product. The FDA NDC Directory does not list ${n === 1 ? 'its NDC' : 'any of its NDCs'} as a package of its own, so OpenBill has no FDA names, dosage form or pharmacologic class for it.`,
    );
  } else {
    const generic = uniqueCaseless(s.names.nonproprietary).map((x) => x.toLowerCase());
    const brands = uniqueCaseless(s.names.proprietary).filter((p) => !generic.includes(p.toLowerCase()));
    const genericText = generic.length === 1 ? generic[0] : generic.length ? `${andList(quoted(generic))}, as its NDCs’ listings variously write the nonproprietary name` : 'a product with no nonproprietary name';
    out.push(
      `${s.name} is how the CMS NADAC file names this product. The FDA NDC Directory lists it as ${genericText}${brands.length ? `, under the trade name${brands.length > 1 ? 's' : ''} ${andList(quoted(brands))}` : ''}.`,
    );
    const forms = uniqueCaseless(listed.map((r) => r.identity.dosage_form)).map((x) => x.toLowerCase());
    const routes = uniqueCaseless(listed.map((r) => r.identity.route)).map((x) => x.toLowerCase());
    const formText = forms.length ? `its dosage form as ${forms.length === 1 ? forms[0] : andList(quoted(forms))}` : null;
    const routeText = routes.length ? `its route as ${routes.length === 1 ? routes[0] : andList(quoted(routes))}` : null;
    if (formText || routeText) out.push(`FDA gives ${[formText, routeText].filter(Boolean).join(' and ')}.`);
    const labelers = labelerNames(product);
    if (labelers.length === 1) out.push(sentenceEnd(`The labeler, the company named on the label, is ${labelers[0]}`));
    else if (labelers.length > 1 && labelers.length <= 3) out.push(sentenceEnd(`Its labelers, the companies named on the label, are ${andList(labelers)}`));
    else if (labelers.length > 3) out.push(sentenceEnd(`FDA lists ${formatCount(labelers.length)} labelers (the companies named on the label) for its NDCs, among them ${andList(labelers.slice(0, 3))}`));
    const classes = f.classes;
    if (classes.length === 1) out.push(`FDA’s Established Pharmacologic Class for it is ${classes[0].name}.`);
    else if (classes.length > 1) out.push(`FDA lists it under ${formatCount(classes.length)} Established Pharmacologic Classes: ${andList(classes.map((c) => c.name))}.`);
    else out.push('FDA lists no Established Pharmacologic Class for it.');
  }
  const listedText = listed.length && listed.length < n ? `; the FDA directory lists ${formatCount(listed.length)} of them` : '';
  out.push(
    n === 1
      ? `The NADAC file of ${f.nadacAsOf} prices it under one NDC (National Drug Code), ${showNdc(s.ndcs[0])}.`
      : `The NADAC file of ${f.nadacAsOf} prices it under ${formatCount(n)} NDCs (National Drug Codes)${listedText}.`,
  );
  const otc = s.otc === true ? ', and marks it as sold over the counter' : s.otc === false ? ', and does not mark it as sold over the counter' : ', and marks some of its NDCs as sold over the counter and some not';
  out.push(`NADAC classes it ${rateClassWords(s)}${otc}.`);
  return out;
}

function carriedSentence(s) {
  const n = s.counts.carried_forward;
  if (!n) return null;
  const cf = s.per_ndc.filter((x) => x.row.carried_forward);
  const dates = [...new Set(cf.map((x) => x.nadac.effective_date))].sort();
  const all = n === s.counts.rows;
  const who = all ? (n === 1 ? 'This NDC’s NADAC' : `The NADAC of all ${formatCount(n)} NDCs`) : `The NADAC of ${formatCount(n)} of these ${formatCount(s.counts.rows)} NDCs`;
  const when = dates.length <= 3 ? dates.join(', ') : `between ${dates[0]} and ${dates[dates.length - 1]}`;
  return `${who} was carried over from an earlier file (NADAC explanation code 4), not newly surveyed: ${n === 1 ? 'it took' : 'those prices took'} effect on ${when}. The file is new; the price is not.`;
}

/**
 * static.nadac_sentence (or .range when the NDCs' totals differ): the average invoice price for the
 * page's quantity, what NADAC is, and that it is not what a pharmacy charges (nadac-25, nadac-04,
 * nadac-05). Several effective dates read "those prices took effect between …"; NDCs priced per
 * different units have no total, so the sentence gives the per-unit prices instead.
 */
function nadacSentence(f) {
  const s = f.s;
  let template = SLOTS[s.pack && !isMissing(s.pack) && !s.pack.same && formatMoney(s.pack.min.value) !== formatMoney(s.pack.max.value) ? 'static.nadac_sentence.range' : 'static.nadac_sentence'].text;
  if (f.nadacEff.length > 1) template = swap(template, 'that price took effect on {nadac_eff}', 'those prices took effect between {nadac_eff}');
  const eff = f.nadacEff.length === 1 ? f.nadacEff[0] : `${f.nadacEff[0]} and ${f.nadacEff[f.nadacEff.length - 1]}`;
  if (f.pharmacy.kind === 'unit') {
    template = swap(template, 'is {nadac_pack} for {qty_phrase} ({qty} × {nadac_unit}, rounded to the cent)', 'is {nadac_pack}, depending on the NDC');
    return fill(template, { nadac_asof: f.nadacAsOf, nadac_pack: f.pharmacy.text, nadac_eff: eff });
  }
  const v = s.quantity.vars;
  const e = packEnds(s.pack);
  return fill(template, { nadac_asof: f.nadacAsOf, nadac_pack: f.pharmacy.text, nadac_lo: e.lo, nadac_hi: e.hi, qty_phrase: v.qty_phrase, qty: v.qty, nadac_unit: unitAmount(s.nadac), nadac_eff: eff });
}

// What NADAC measures, why the page starts where it does (for a plain tablet or capsule), the
// explanation codes and carried-over prices are the same for every page, so the section links
// to them on methodology.html (decision 52); what is particular to this product stays.
function nadacProse(f) {
  const s = f.s;
  const out = [nadacSentence(f), say('note.nadac.buyers')];
  if (f.pharmacy.kind === 'unit') out.push(`There is no single total for a pack: ${f.pharmacy.reason}`);
  const codes = s.explanation_codes.filter((c) => NADAC_EXPLANATION_CODES[c]);
  if (codes.length) out.push(`NADAC’s explanation code${codes.length > 1 ? 's' : ''} for it: ${codes.map((c) => `${c}, ${NADAC_EXPLANATION_CODES[c]}`).join('; ')}.`);
  const carried = carriedSentence(s);
  if (carried) out.push(carried);
  return out;
}

function pharmacyLinks(f) {
  return methodLinks([
    ['source-nadac', 'What NADAC measures'],
    f.pharmacy.kind === 'pack' && f.plainStart ? ['default-quantity', `Why ${f.qtyText}`] : null,
    f.s.explanation_codes.length ? ['explanation-codes', 'NADAC explanation codes'] : null,
    f.s.counts.carried_forward ? ['limit-carried-forward', 'Carried-over prices'] : null,
  ]);
}

/**
 * When the product's NADAC prices took effect, for a product priced under several dates: one
 * item per date, with its NDCs, how many were carried over from an earlier file, and their
 * prices (filed records, with the state). [] for one date.
 */
function priceDates(f) {
  if (f.nadacEff.length < 2) return [];
  return f.nadacEff
    .slice()
    .reverse()
    .map((date) => {
      const at = f.s.per_ndc.filter((x) => x.nadac.effective_date === date);
      const cf = at.filter((x) => x.row.carried_forward).length;
      const groups = rangesByUnit(at.map((x) => x.nadac));
      return html`<li><span class="mono">${date}</span> · ${plural(at.length, 'NDC')}${cf ? `, ${cf === at.length ? (cf === 1 ? 'carried over' : 'all carried over') : `${formatCount(cf)} carried over`} from an earlier file` : ''} · <span class="mono">${unitGroupsWords(f.s, groups)}</span> ${chip(weakestState(groups.map((g) => g.range.state)))}</li>`;
    });
}

/**
 * The companies behind the product's NDCs, for a product with more NDCs than NDC_OPEN_LIMIT:
 * one row per labeler (spellings of one company's name counted once, labelerKey), its NDCs and
 * the average invoice price per unit for them.
 */
function labelerTable(f) {
  const groups = new Map();
  for (const x of f.s.per_ndc) {
    const raw = x.row.identity && typeof x.row.identity.labeler === 'string' ? x.row.identity.labeler.trim() : '';
    const k = raw ? labelerKey(raw) : '';
    if (!groups.has(k)) groups.set(k, { name: raw || 'Not listed as a package in the FDA directory', listed: Boolean(raw), recs: [] });
    groups.get(k).recs.push(x.nadac);
  }
  const rows = [...groups.values()].sort((a, b) => b.listed - a.listed || b.recs.length - a.recs.length || cmp(a.name, b.name));
  const body = rows.map((g) => {
    const r = rangesByUnit(g.recs);
    return html`<tr><th scope="row">${g.name}</th><td class="num">${formatCount(g.recs.length)}</td><td><span class="mono">${unitGroupsWords(f.s, r)}</span> ${chip(weakestState(r.map((x) => x.range.state)))}</td></tr>`;
  });
  return html`<h3>${rows.length === 1 ? 'The labeler' : `The ${formatCount(rows.filter((g) => g.listed).length)} labelers`}</h3>
<table class="compare">
<thead><tr><th scope="col">Labeler</th><th scope="col" class="num">NDCs</th><th scope="col">${say('static.th.nadac')}</th></tr></thead>
<tbody>
${joinHtml(body, '\n')}
</tbody>
</table>`;
}

function claimsRecord(f) {
  let best = null;
  for (const r of f.product.rows) {
    const c = r.part_d && r.part_d.claims;
    if (c && c.kind === 'count' && (!best || c.value > best.value)) best = c;
  }
  return best;
}

/** “Abilify” and “aripiprazole”, for static.partd_sentence's “{partd_names}”. */
function partDNamesWords(m) {
  return m.partDNames && m.partDNames.length ? m.partDNames.join('” and “') : 'its Part D name';
}

/** The date of the source file behind a Medicare figure's records. */
function fileDate(m) {
  const r = m.records[0];
  return r.as_of_date || r.effective_date;
}

/** Drop the ": {x_pack} for {qty_phrase}" clause of a Medicare sentence when there is no pack total. */
function withoutPack(template, key) {
  return swap(template, `: {${key}} for {qty_phrase}`, '');
}

/** The panel.mfp_vs_partd sentence: Part D's older figure on a negotiated-price page, and why it is no saving. */
function mfpVsPartD(f) {
  const s = f.s;
  const alt = partDAlternate(s);
  if (!alt || isMissing(alt.pack) || !s.quantity.vars) return null;
  const year = recordYear(alt.range.min);
  const live = s.per_ndc.map((x) => x.mfp).filter((x) => x && x.status === 'live');
  if (!year || !live.length) return null;
  const start = live.map((x) => x.price.effective_date).sort()[0];
  return mfpVsPartDText({ pd_year: year, partd_pack: moneyRange(alt.pack.min, alt.pack.max, alt.pack.same), qty_phrase: s.quantity.vars.qty_phrase, mfp_start: start }, live[0].mfp.ipay);
}

/**
 * The Medicare figure in one sentence: static.partd_sentence (pd-01 to pd-04, pd-14, pd-20),
 * static.partb_sentence (pb-01, pb-11, pb-16, pb-17) or static.mfp_sentence (mfp-15, mfp-33, mfp-35).
 */
function medicareSentence(f) {
  const m = f.medicare;
  const s = f.s;
  const v = s.quantity.vars || { qty_phrase: f.qtyText };
  const unitWord = s.unit_words.word;
  if (m.kind === 'part_d') {
    const t = SLOTS['static.partd_sentence'].text;
    return fill(m.pack ? t : withoutPack(t, 'partd_pack'), { pd_year: m.year, partd_unit: m.unitAmount, unit_word: unitWord, partd_names: partDNamesWords(m), partd_pack: m.text, qty_phrase: v.qty_phrase, partd_file_date: fileDate(m) });
  }
  if (m.kind === 'part_b') {
    const codes = uniqueCaseless(f.product.rows.filter((r) => r.part_b && (s.reference.ndcs || []).includes(r.ndc)).map((r) => r.part_b.hcpcs));
    const t = SLOTS['static.partb_sentence'].text;
    return fill(m.pack ? t : withoutPack(t, 'partb_pack'), { hcpcs: andList(codes), quarter: m.quarter || m.period, partb_unit: m.unitAmount, unit_word: unitWord, partb_pack: m.text, qty_phrase: v.qty_phrase });
  }
  const t = SLOTS['static.mfp_sentence'].text;
  const mfpFile = (f.s.reference.range.min && f.s.reference.range.min.as_of_date) || fileDate(m);
  return fill(m.pack ? t : withoutPack(t, 'mfp_pack'), { mfp_year: m.year, mfp_unit: m.unitAmount, unit_word: unitWord, mfp_pack: m.text, qty_phrase: v.qty_phrase, mfp_file_date: mfpFile });
}

// The Medicare figure in words. Why its comparison with NADAC is estimated is the FAQ's question,
// not repeated here, and a missing figure's reason is on the card, not repeated either (decision 52).
// The negotiated-price notes (note.mfp.*) follow the figure; on a page that leads with a negotiated
// price, its future prices (note.mfp.next and .later) are in the figure above, not repeated here.
function medicareProse(f) {
  const m = f.medicare;
  const s = f.s;
  const out = [];
  if (m.missing) {
    out.push(`${say('value.unknown')}; the card above says why.`);
    for (const n of s.mfp.notes) if (n.key !== 'note.mfp.next' && n.key !== 'note.mfp.partd_moved') out.push(n.text);
    return out;
  }
  out.push(medicareSentence(f));
  if (m.kind === 'part_d') {
    const claims = claimsRecord(f);
    if (claims) out.push(`That average covers ${formatCount(claims.value)} Part D claims (fills, including refills) for ${claims.period ? periodWords(claims.period) : 'the data year'}, across every maker, strength and form under the name.`);
  } else if (m.kind === 'part_b') {
    for (const note of s.reference.setting_notes) out.push(note);
    if (s.coinsurance) {
      const pcts = uniqueCaseless(f.product.rows.filter((r) => r.part_b && r.part_b.coinsurance_pct).map((r) => formatPercent(r.part_b.coinsurance_pct.value)));
      out.push(`The patient’s share under Part B (coinsurance${pcts.length ? `, ${andList(pcts)} of the limit` : ''}, before deductibles and other coverage) is ${unitRangeWords(s, s.coinsurance)}.`);
    }
  } else {
    out.push(say('panel.mfp.how_paid'));
    const vs = mfpVsPartD(f);
    if (vs) out.push(vs);
  }
  for (const n of s.mfp.notes) if (n.key !== 'note.mfp.next' && n.key !== 'note.mfp.partd_moved' && !(n.key === 'note.mfp.later' && m.kind === 'mfp')) out.push(n.text);
  if (s.reference.without.length) {
    // Said in the singular when one NDC has it, and when one is without (W22).
    const k = s.reference.ndcs.length;
    const others = s.reference.without.length;
    const rest = others === 1 ? 'the other does not, and the interactive card says why' : `the other ${formatCount(others)} do not, and the interactive card says why for each`;
    out.push(`${formatCount(k)} of the product’s ${formatCount(s.counts.rows)} NDCs ${k === 1 ? 'has' : 'have'} this Medicare figure; ${rest}.`);
  }
  return out;
}

function medicareLinks(f) {
  const m = f.medicare;
  if (m.missing) return methodLinks([['reference-price', 'Which Medicare figure OpenBill compares'], ['join-part-d', 'How Part D is matched'], ['join-part-b', 'How Part B is matched']]);
  return methodLinks([
    m.kind === 'part_d' ? ['source-partd', 'What Part D spending measures'] : m.kind === 'part_b' ? ['source-asp_limits', 'What the Part B payment limit is'] : ['source-mfp', 'What the negotiated price is'],
    m.kind === 'part_b' ? ['part-b-per-nadac-unit', 'Converting it to the NADAC unit'] : m.kind === 'mfp' ? ['negotiated-price', 'Why it is not compared'] : ['reference-price', 'Which Medicare figure OpenBill compares'],
    f.compare.shown ? ['spread', say('static.faq.compare')] : null,
  ]);
}

/**
 * The F4 section (static.h2.f4): static.f4_sentence (mcd-20, mcd-25), then this fill's range
 * across states (panel.f4.range, mcd-25). How the estimate is built (panel.f4) is the same words on
 * every page, so here it is the link to methodology.html#medicaid-fee-estimate, which says it in
 * full, as NADAC's definition is (decision 52; decision 71). On a placeholder quantity the
 * estimate is withheld (f4.held), and the page says why.
 */
function f4Prose(f) {
  const c = f.f4;
  const out = [];
  if (c.missing) out.push(c.reason);
  else {
    const v = f.s.quantity.vars;
    out.push(say('static.f4_sentence', { nadac_pack: f.pharmacy.text, fee: c.fee, f4_total: c.text, qty_phrase: v.qty_phrase }));
  }
  for (const p of c.panel) if (p.key !== 'panel.f4') out.push(p.text);
  return out;
}

/** The reasons an estimated comparison is estimated, verbatim from the comparison record's reason less any sentence the card already says; null when there are none. */
function compareAnswer(f) {
  const c = f.compare;
  const sp = f.s.spread;
  if (!c.shown || isMissing(sp) || sp.state !== 'estimated') return null;
  const why = estimatedBecause(sp.range.min);
  if (!why) return null;
  // A sentence the card's comparison already says (compare.partb.basis repeats one of the Part B
  // record's) is not said again here (decision 52).
  const said = c.lines.map((l) => l.text).join(' ');
  const kept = why.split(/(?<=[.!?])\s+(?=[A-Z“"])/).filter((x) => !said.includes(x));
  return kept.length ? `The records give these reasons: ${kept.join(' ')}` : null;
}

/**
 * The questions the rest of the page does not already answer (decision 52): why the comparison
 * with Medicare is estimated (from the comparison records' own reasons), and why the page starts at its quantity when that is not a plain tablet or capsule
 * supply. Each answer is the page's own visible text, and its FAQPage JSON-LD; a page with
 * neither has no FAQ.
 */
function faqItems(f) {
  const items = [];
  const compared = compareAnswer(f);
  if (compared) items.push({ q: `Why is the comparison with Medicare for ${f.name} labelled estimated?`, a: compared });
  if (f.pharmacy.kind === 'pack' && !f.plainStart) items.push({ q: `Why does this page start at ${f.qtyText}?`, a: f.s.default_quantity.reason });
  return items;
}

// ---------------------------------------------------------------- shared page parts

export function headHtml({ title, description, canonical, ogImage, ogAlt, type = 'website', up = UP }) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SITE_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
<link rel="icon" href="${FAVICON}">
<link rel="stylesheet" href="${up}assets/site.css">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${APP_NAME}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:type" content="${OG_IMAGE_TYPE}">
<meta property="og:image:width" content="${String(OG_WIDTH)}">
<meta property="og:image:height" content="${String(OG_HEIGHT)}">
<meta property="og:image:alt" content="${ogAlt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${ogImage}">
<meta name="twitter:image:alt" content="${ogAlt}">
`;
}

function jsonLd(graph) {
  const text = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 1).replace(/</g, '\\u003c');
  return new Html(`<script type="application/ld+json">\n${text}\n</script>\n`);
}

export function masthead(model, up = UP) {
  return html`<header class="masthead">
<a class="stamp" href="${up}" aria-label="${APP_NAME} drug price receipt, home"><span class="stamp-name">${APP_NAME}</span><span class="stamp-sub">drug price receipt</span></a>
<p class="mono masthead-line">${say('fresh.masthead', { nadac_asof: model.doc.sources.nadac.as_of_date })}</p>
</header>`;
}

export function crumbs(list) {
  const items = list.map((c, i) =>
    i === list.length - 1 ? html`<li aria-current="page">${c.name}</li>` : html`<li>${link(c.href, c.name)}</li>`,
  );
  return html`<nav class="crumbs" aria-label="Breadcrumb"><ol>${joinHtml(items, '')}</ol></nav>`;
}

function breadcrumbLd(list) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${list.at(-1).url}#breadcrumb`,
    itemListElement: list.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
  };
}

/** The site, as the WebSite every page is part of. */
function websiteLd() {
  return { '@type': 'WebSite', '@id': `${SITE_URL}#website`, name: APP_NAME, url: SITE_URL };
}

/**
 * The page itself, first in every static page's JSON-LD (SITE-04, decision 97): a WebPage (a
 * CollectionPage for a list) with the page's own title and description, part of the WebSite, its
 * breadcrumb, the date its content last changed (the sitemap's lastmod, decision 55), the thing it is
 * about (mainEntity, by @id) and the figures it shows (mentions). schema.org's Drug has no property
 * for a cost, so the DrugCost items are what the page mentions, not properties of the Drug.
 */
function pageLd(model, { type = 'WebPage', canonical, title, description, main, mentions }) {
  const node = {
    '@type': type,
    '@id': canonical,
    url: canonical,
    name: title,
    description,
    inLanguage: 'en',
    isPartOf: websiteLd(),
    breadcrumb: { '@id': `${canonical}#breadcrumb` },
    dateModified: model.pagesDate,
  };
  if (main) node.mainEntity = { '@id': main };
  if (mentions && mentions.length) node.mentions = mentions;
  return node;
}

export function sourceList(model) {
  const order = ['nadac', 'fda_ndc', 'partd', 'asp_limits', 'asp_crosswalk'];
  const ids = [...order.filter((k) => model.doc.sources[k]), ...Object.keys(model.doc.sources).filter((k) => !order.includes(k)).sort()];
  return joinHtml(
    ids.map((id) => {
      const s = model.doc.sources[id];
      const bits = [s.source_file, s.period ? `period ${periodWords(s.period)}` : null, s.as_of_date ? `as of ${s.as_of_date}` : null, `retrieved ${s.retrieved_date}`].filter(Boolean);
      const label = s.name || (SOURCE_INFO[id] && SOURCE_INFO[id].label) || id;
      return /^https:\/\//.test(String(s.source_url))
        ? html`<li>${link(s.source_url, label, ' rel="noopener"')} <span class="mono">${bits.join(' · ')}</span></li>`
        : html`<li>${label} <span class="mono">${bits.join(' · ')}</span></li>`;
    }),
    '\n',
  );
}

export function footer(model, up = UP) {
  return html`<footer class="site-footer">
<p class="disclaimer">${disclaimerText()}</p>
<p class="footer-who">${say('footer.who')}</p>
<p>${honestyLine('range')}</p>
<h2 class="footer-head">Sources in this build</h2>
<ul class="footer-sources">
${sourceList(model)}
</ul>
<ul class="footer-links">
<li>${link(up, 'OpenBill: search any drug')}</li>
<li>${link(`${up}${AZ_INDEX_PATH}`, 'Drugs A–Z')}</li>
<li>${link(`${up}${CLASS_INDEX_PATH}`, 'Drug classes')}</li>
<li>${link(`${up}methodology.html`, 'Methodology')}</li>
<li>${link(`${up}press/`, 'Press kit')}</li>
<li>${link(`${up}help/`, 'Help paying for a drug')}</li>
<li>${link(REPO_URL, 'Source code on GitHub', ' rel="noopener"')}</li>
<li>${link(`${up}data/drugs.json`, 'data/drugs.json', ' rel="nofollow"')}</li>
</ul>
<p class="mono build-line">Static page, no JavaScript. Data changed ${model.dataDate}. Page updated ${model.pagesDate}.</p>
</footer>`;
}

export function page({ head, body, ld }) {
  return `${head}${ld}</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

function letterNav(model, current) {
  return html`<nav class="letters" aria-label="Drugs A–Z"><ul>${joinHtml(
    model.letterOrder.map((l) =>
      l === current ? html`<li><span aria-current="page">${letterLabel(l)}</span></li>` : html`<li>${link(`${UP}${letterPath(l)}`, letterLabel(l))}</li>`,
    ),
    '',
  )}</ul></nav>`;
}

/** One product in a list: its name, its average invoice price per unit, the date and the state. */
function productItem(model, product) {
  const f = drugFacts(model, product);
  const groups = f.s.nadac_by_unit;
  return html`<li>${link(`${UP}${f.path}`, product.name)} <span class="item-meta"><span class="mono">${unitGroupsWords(f.s, groups)} · eff. ${f.nadacEff.length === 1 ? f.nadacEff[0] : `${f.nadacEff[0]} to ${f.nadacEff[f.nadacEff.length - 1]}`}</span> ${chip(f.s.nadac.state)}${f.medicare.missing ? '' : html` <span class="item-flag">Medicare figure</span>`}</span></li>`;
}

function listSource(model) {
  const n = model.doc.sources.nadac;
  return html`<p class="prov mono" data-prov="list">Prices per unit: CMS NADAC · ${n.source_file} · as of ${n.as_of_date} · retrieved ${n.retrieved_date}. Classes: FDA NDC Directory · ${model.doc.sources.fda_ndc ? `${model.doc.sources.fda_ndc.source_file} · as of ${model.doc.sources.fda_ndc.as_of_date}` : 'not in this build'}.</p>`;
}

// ---------------------------------------------------------------- drug page

function ndcList(f) {
  const items = f.s.per_ndc.map((x) => {
    const lab = x.row.identity ? x.row.identity.labeler : 'not listed as a package in the FDA directory';
    return html`<li><span class="mono">${showNdc(x.ndc)}</span> · ${lab} · <span class="mono">${unitPrice(x.nadac)} · eff. ${x.nadac.effective_date}</span> ${chip(x.nadac.state)}${x.row.carried_forward ? html` <span class="item-flag">carried over</span>` : ''}</li>`;
  });
  const listHtml = html`<ul class="ndc-list">${joinHtml(items, '\n')}</ul>`;
  if (items.length <= NDC_OPEN_LIMIT) return html`<h3>${items.length === 1 ? 'The NDC' : `All ${formatCount(items.length)} NDCs`}</h3>\n${listHtml}`;
  const dates = priceDates(f);
  return html`${labelerTable(f)}
${dates.length ? html`<h3>When these prices took effect</h3>
<ul class="ndc-list">${joinHtml(dates, '\n')}</ul>` : ''}
<details class="ndcs"><summary>All ${formatCount(items.length)} NDCs, with labeler and price</summary>\n${listHtml}\n</details>`;
}

function formsOf(p) {
  return uniqueCaseless(p.rows.filter((r) => r.identity).map((r) => r.identity.dosage_form)).map((x) => x.toLowerCase());
}

function versionWords(s) {
  const rc = s.rate_classes;
  return rc.every((x) => x === 'G') ? 'generic' : rc.every((x) => x !== 'G') ? 'brand' : 'brand and generic';
}

/** "Part D gross cost per unit, 2024", "Medicare Part B payment limit": what a Medicare figure in a table row is. */
function medicareShort(m) {
  if (m.kind === 'part_d') return say('label.partd.unit', { pd_year: m.year });
  if (m.kind === 'part_b') return `${say('label.partb')}, ${m.quarter || m.period}`;
  return m.label;
}

/**
 * The product and its brand and generic siblings (siblings(): products sharing an FDA
 * nonproprietary name) in one table: each one's FDA dosage form, whether NADAC classes it brand
 * or generic, its average invoice price per unit and the Medicare figure per unit, each with its state,
 * and source lines for them all (decision 52). Up to SIBLING_LIMIT rows, keeping the siblings that
 * share a strength or form with the product first, as siblings() ranks them; listed by name, with
 * numbers in order.
 */
function siblingTable(model, f, sibs) {
  if (!sibs.length) return '';
  const shown = sibs.slice(0, SIBLING_LIMIT - 1);
  const rows = [f.product, ...shown].map((p) => ({ p, forms: formsOf(p), f: drugFacts(model, p) })).sort((a, b) => cmpNatural(a.p.name, b.p.name));
  const names = uniqueCaseless(f.s.names.nonproprietary).map((x) => x.toLowerCase());
  const records = [];
  const inputs = [];
  const body = rows.map((r) => {
    const sf = r.f;
    const self = r.p === f.product;
    records.push(...sf.s.nadac.records);
    const m = sf.medicare;
    let med;
    if (m.missing) med = html`<span class="why">${say('value.unknown')}</span>`;
    else {
      records.push(...m.records);
      for (const i of m.inputs || []) if (!inputs.some((x) => x.text === i.text)) inputs.push(i);
      med = html`<span class="mono">${m.unitText}</span> ${chip(m.state)}<br><span class="item-meta">${medicareShort(m)}</span>`;
    }
    const nameCell = self ? html`<strong>${r.p.name}</strong> <span class="item-flag">this page</span>` : link(`${UP}${drugPath(model, r.p.name)}`, r.p.name);
    const eff = sf.nadacEff.length === 1 ? sf.nadacEff[0] : `${sf.nadacEff[0]} to ${sf.nadacEff[sf.nadacEff.length - 1]}`;
    return html`<tr${self ? new Html(' class="self"') : ''}><th scope="row">${nameCell}<br><span class="item-meta">${versionWords(sf.s)}${r.forms.length ? ` · ${r.forms.join(' / ')}` : ''}</span></th><td><span class="mono">${unitGroupsWords(sf.s, sf.s.nadac_by_unit)}</span> ${chip(sf.s.nadac.state)}<br><span class="item-meta">eff. ${eff}</span></td><td>${med}</td></tr>`;
  });
  const partD = rows.some((r) => !r.f.medicare.missing && r.f.medicare.kind === 'part_d');
  // Review C3: a page whose own product has no Medicare figure has no "Medicare's price is not your
  // price." in its figure, so the table says it when it shows another product's Medicare figure.
  const notYours = f.medicare.missing && rows.some((r) => !r.f.medicare.missing);
  return html`<section class="prose" aria-labelledby="h-siblings">
<h2 id="h-siblings">Other strengths, forms and brands</h2>
<p>${plural(sibs.length, 'other product')} in the NADAC file ${sibs.length === 1 ? 'shares' : 'share'} ${names.length === 1 ? `the FDA nonproprietary name ${names[0]}` : 'an FDA nonproprietary name'} with ${f.name}.${
    sibs.length > shown.length ? html` The ${formatCount(shown.length)} below share a strength or dosage form with it first; search ${link(UP, 'OpenBill')} for the rest.` : ''
  }</p>
<table class="compare">
<thead><tr><th scope="col">Product</th><th scope="col">${say('static.th.nadac')}</th><th scope="col">${say('static.th.medicare')}</th></tr></thead>
<tbody>
${joinHtml(body, '\n')}
</tbody>
</table>
${partD ? html`<p class="why">Part D is one average per brand and generic name, over every strength and form.</p>` : ''}
${notYours ? html`<p class="not-yours">${honestyLine('not-your-price', { firstSentenceOnly: true })}</p>` : ''}
${provLines('siblings', records, inputs)}
</section>`;
}

/**
 * Where the product's NADAC price sits in each of its FDA classes (classStanding(), decision 52):
 * how many of the class's other products priced per the same unit pay more or less, and the
 * product in the middle, with its filed price, state and source line. '' when no class compares.
 */
function classSection(model, f) {
  const items = f.classes.map((c) => ({ c, st: classStanding(f.product, model.classes.get(c.key)) })).filter((x) => x.st);
  if (!items.length) return '';
  const first = items[0].st;
  const mine = html`${first.mineNdcs === 1 ? 'Its NADAC price is' : `The middle of its ${formatCount(first.mineNdcs)} NDCs’ NADAC prices is`} <span class="mono">${unitPrice(first.mine)}</span> ${chip(first.mine.state)}.`;
  const paras = items.map(({ c, st }) => {
    const per = st.unit ? ` priced per ${st.unit}` : '';
    const middle = link(`${UP}${drugPath(model, st.middleName)}`, st.middleName);
    return html`<p>Of the ${formatCount(st.others)} other products in FDA’s ${link(`${UP}${classPath(model, c.key)}`, c.name)} class${per}, ${formatCount(st.higher)} ${st.higher === 1 ? 'has' : 'have'} a higher middle NADAC price and ${formatCount(st.lower)} a lower one${st.same ? `; ${formatCount(st.same)} ${st.same === 1 ? 'has' : 'have'} the same` : ''}. The one in the middle is ${middle}, at <span class="mono">${unitPrice(st.middle)}</span> ${chip(st.middle.state)} (eff. ${st.middle.effective_date}).</p>`;
  });
  const records = [first.mine, ...items.map((x) => x.st.middle)];
  return html`<section class="prose" aria-labelledby="h-class">
<h2 id="h-class">Compared with its class</h2>
<p>${mine}</p>
${joinHtml(paras, '\n')}
<p class="why">Prices are compared per unit, whatever the strength or dose, and a class is not a list of substitutes.</p>
${provLines('class', records)}
${methodLinks([['drug-pages', 'How the class comparison works']])}
</section>`;
}

function paragraphs(list) {
  return joinHtml(
    list.map((t) => html`<p>${t}</p>`),
    '\n',
  );
}

// The brand and generic siblings are linked from their table (siblingTable), not listed again.
function linksSection(model, f, rel) {
  const blocks = [];
  if (f.classes.length) {
    blocks.push(html`<h3>${f.classes.length === 1 ? 'Its pharmacologic class' : 'Its pharmacologic classes'}</h3>
<ul class="link-list">${joinHtml(
      f.classes.map((c) => html`<li>${link(`${UP}${classPath(model, c.key)}`, c.name)} <span class="item-meta">${plural(model.classes.get(c.key).length, 'product')}</span></li>`),
      '',
    )}</ul>`);
  }
  if (rel.length) {
    blocks.push(html`<h3>Related in the same class</h3>
<ul class="link-list">${joinHtml(
      rel.map((r) => html`<li>${link(`${UP}${drugPath(model, r.product.name)}`, r.product.name)}</li>`),
      '',
    )}</ul>`);
  }
  blocks.push(html`<h3>More</h3>
<ul class="link-list">
<li>${link(`${UP}${appHash(f.name, f.qty)}`, 'This drug on the interactive card')}</li>
<li>${link(`${UP}${letterPath(letterOf(f.name))}`, `Drugs A–Z: ${letterLabel(letterOf(f.name))}`)}</li>
<li>${link(`${UP}methodology.html`, 'How OpenBill works out every number')}</li>
<li>${link(`${UP}methodology.html#honesty`, 'The rules every price on this page follows')}</li>
<li>${link(`${UP}help/`, 'Help paying for a drug: official routes')}</li>
<li>${link(reportUrl(f), 'Wrong? Tell us', ' rel="nofollow noopener"')} <span class="item-meta">${say('report.note')}</span></li>
</ul>`);
  return html`<section class="prose links" aria-labelledby="h-links">
<h2 id="h-links">Related pages</h2>
${joinHtml(blocks, '\n')}
</section>`;
}

/**
 * On an insulin page (an FDA EPC class of Insulin or Insulin Analog, exactly, or with no class an
 * FDA name the data classes as an insulin: help.js isInsulin),
 * the $35 line under the card (N6, decision 79): its state, stale once its year has passed by the
 * data's date, its source, "Medicare's price is not your price." and a link to the help page.
 */
function insulinLine(model, product) {
  if (!isInsulin(product, model.insulinNames)) return '';
  const v = insulinView(model.dataDate);
  return html`<div class="help-insulin-box">
<p class="help-insulin" data-help="insulin_35">${v.text} ${chip(v.record.state)}${v.stale ? html` <span class="chip chip-stale">stale</span>` : ''}</p>
<p class="not-yours"><strong>${v.notYours}</strong></p>
${provLines('help', [v.record])}
<p>${link(`${UP}help/#insulin`, 'Help paying for insulin and other drugs')}</p>
</div>`;
}

/** What the page shows, for the "Wrong? Tell us" link (wrong.shown_value, as the card words it). */
function shownValue(f) {
  const s = f.s;
  const head = f.pharmacy.kind === 'pack' ? { name: f.name, nadac_pack: f.pharmacy.text, qty_phrase: f.qtyText } : `${f.name}: ${say('label.nadac').replace(/^A/, 'a')} ${f.pharmacy.text}`;
  const m = f.medicare;
  const medicare = m.missing ? say('status.medicare_unknown') : { medicare_label: m.label, medicare_pack: m.text };
  const c = f.compare;
  const compared = c.shown ? { multiple: c.hero, state: c.multiple.state } : null;
  const f4 = f.f4.missing ? null : { f4_total: f.f4.text };
  return joinParts('wrong.shown_value', [head, medicare, compared, f4]);
}

function reportUrl(f) {
  const files = [];
  for (const r of f.s.nadac.records) if (!files.includes(r.source_file)) files.push(r.source_file);
  if (!f.medicare.missing) for (const r of f.medicare.records) for (const x of String(r.source_file).split(' + ')) if (!files.includes(x)) files.push(x);
  return issueUrl({
    template: 'wrong-price.yml',
    title: `Wrong price: ${f.name}`,
    fields: {
      product: f.name,
      ndc: f.s.ndcs.map(showNdc).join(', '),
      figure: `The drug page ${f.path} at quantity ${formatCount(f.qty)}`,
      shown_value: shownValue(f),
      source_file: files.join(', '),
      build_id: `site page ${f.path}`,
    },
  });
}

/** [which, record] for a range's ends: one when they agree, else the lowest and highest. */
function endsOf(range) {
  return range.same ? [['', range.min]] : [['lowest of the NDCs, ', range.min], ['highest of the NDCs, ', range.max]];
}

/**
 * The page's figures as schema.org DrugCost items: NADAC per unit and for the page's quantity
 * (costOrigin worded as jsonld.nadac, nadac-25), the Medicare figure per unit and for the quantity
 * (jsonld.partd for Part D, pd-04 and pd-20), and one item per distinct negotiated price in force
 * on the NADAC file date for the NDCs that have one (mfp-02, mfp-34: CMS lists it per unit). The
 * F4 estimate is not a cost anyone is charged, so it is not listed.
 */
function drugCosts(f) {
  const costs = [];
  const add = (perUnit, unit, origin, category) => {
    const c = { '@type': 'DrugCost', costCurrency: 'USD', costPerUnit: perUnit, drugUnit: unit, costOrigin: origin };
    if (category) c.costCategory = `https://schema.org/${category}`;
    costs.push(c);
  };
  const s = f.s;
  const nadacOrigin = (rec) => say('jsonld.nadac', { file_date: rec.as_of_date || rec.effective_date, eff: rec.effective_date, state: rec.state, source_file: rec.source_file, retrieved: rec.retrieved_date });
  for (const g of s.nadac_by_unit) {
    for (const [which, rec] of endsOf(g.range)) add(shownNumber(formatUnitPrice(rec.value)), rec.per || 'unit', `${which}${nadacOrigin(rec)}`);
  }
  if (f.pharmacy.kind === 'pack') {
    for (const [which, rec] of endsOf(s.pack)) add(shownNumber(formatMoney(rec.value)), rec.per, `${which}${nadacOrigin(rec)}, for ${f.qtyText}`);
  }
  const m = f.medicare;
  if (!m.missing && m.kind !== 'mfp') {
    const ref = s.reference;
    const isB = ref.kind === 'part_b';
    const label = isB ? `Medicare Part B payment limit converted to the NADAC unit, ${m.quarter || m.period}; ${NOT_YOUR_PRICE.replace(/\.$/, '')}` : say('jsonld.partd', { pd_year: m.year, partd_names: partDNamesWords(m) });
    for (const [which, rec] of endsOf(ref.range)) add(shownNumber(formatUnitPrice(rec.value)), rec.per || 'unit', `${which}${label} (${fromFile(rec)}${rec.state})`, isB ? 'ReimbursementCap' : undefined);
    if (m.pack) {
      for (const [which, rec] of endsOf(m.pack)) add(shownNumber(formatMoney(rec.value)), rec.per, `${which}${label}, for ${f.qtyText} (${fromFile(rec)}${rec.state})`, isB ? 'ReimbursementCap' : undefined);
    }
  }
  // Negotiated prices: one per distinct price among the NDCs that have one in force.
  const seen = new Set();
  for (const x of s.per_ndc) {
    if (!x.mfp || x.mfp.status !== 'live' || !x.mfp.price || !x.mfp.price.unit_price) continue;
    const rec = x.mfp.price.unit_price;
    const key = `${rec.value}|${x.mfp.price.effective_date}|${x.mfp.price.end_date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const year = String(x.mfp.price.effective_date).slice(0, 4);
    const until = x.mfp.price.end_date ? ` to ${x.mfp.price.end_date}` : '';
    add(shownNumber(formatUnitPrice(rec.value, 6)), rec.per || 'unit', `${say('label.mfp', { mfp_year: year })} (maximum fair price), ${say('source.mfp.name')} of ${rec.as_of_date || rec.effective_date} (${fromFile(rec)}in force ${x.mfp.price.effective_date}${until}), ${rec.state}, not what a pharmacy charges; ${NOT_YOUR_PRICE.replace(/\.$/, '')}`, 'ReimbursementCap');
  }
  if (!m.missing && m.kind === 'mfp' && m.pack) {
    for (const [which, rec] of endsOf(m.pack)) add(shownNumber(formatMoney(rec.value)), rec.per, `${which}${m.label}, for ${f.qtyText} (${fromFile(rec)}${rec.state}); ${NOT_YOUR_PRICE.replace(/\.$/, '')}`, 'ReimbursementCap');
  }
  return costs;
}

// "<file>, retrieved <date>, " for a cost's origin (SITE-24): the file a figure was read from and the
// day OpenBill downloaded it, as the page's source lines give them; empty for a record without them.
function fromFile(rec) {
  return [rec.source_file, rec.retrieved_date ? `retrieved ${rec.retrieved_date}` : null]
    .filter(Boolean)
    .map((x) => `${x}, `)
    .join('');
}

function drugLd(model, f, crumbList, faq, meta) {
  const s = f.s;
  const canonical = `${SITE_URL}${f.path}`;
  const listed = f.product.rows.filter((r) => r.identity);
  const drug = {
    '@type': 'Drug',
    '@id': `${canonical}#drug`,
    name: f.name,
    url: canonical,
  };
  const generic = uniqueCaseless(s.names.nonproprietary).map((x) => x.toLowerCase());
  if (generic.length) drug.nonProprietaryName = generic.length === 1 ? generic[0] : generic;
  const brands = uniqueCaseless(s.names.proprietary).filter((p) => !generic.includes(p.toLowerCase()));
  if (brands.length) drug.proprietaryName = brands.length === 1 ? brands[0] : brands;
  const forms = uniqueCaseless(listed.map((r) => r.identity.dosage_form)).map((x) => x.toLowerCase());
  if (forms.length) drug.dosageForm = forms.length === 1 ? forms[0] : forms;
  const routes = uniqueCaseless(listed.map((r) => r.identity.route)).map((x) => x.toLowerCase());
  if (routes.length) drug.administrationRoute = routes.length === 1 ? routes[0] : routes;
  if (f.classes.length) drug.drugClass = f.classes.map((c) => ({ '@type': 'DrugClass', name: c.name, url: `${SITE_URL}${classPath(model, c.key)}` }));
  if (s.otc === true) drug.prescriptionStatus = 'https://schema.org/OTC';
  drug.code = s.ndcs.map((n) => ({ '@type': 'MedicalCode', codeValue: showNdc(n), codingSystem: 'NDC' }));
  const graph = [pageLd(model, { canonical, title: meta.title, description: meta.description, main: drug['@id'], mentions: drugCosts(f) }), breadcrumbLd(crumbList), drug];
  // Kept (owner call, decision 52): Google shows FAQ results for few sites now, but the markup is
  // valid and every answer is the page's own visible text.
  if (faq.length) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canonical}#faq`,
      mainEntity: faq.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })),
    });
  }
  return graph;
}

// The sections the row under the card links to, in the page's order, when the page has them.
const JUMP_SECTIONS = Object.freeze(['h-what', 'h-pharmacy', 'h-medicare', 'h-f4', 'h-faq', 'h-links']);

/**
 * J18 (decision 97): a row under the card and its questions (which follow the card directly, N2),
 * with a link to each main section of the page by its own heading, and back to the search of every
 * drug. A page read from a search result had no way to the search but the stamp.
 */
function jumpNav(rest) {
  const found = new Map([...rest.s.matchAll(/<h2 id="(h-[a-z0-9-]+)">([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]]));
  const items = JUMP_SECTIONS.filter((id) => found.has(id)).map((id) => html`<li><a href="#${id}">${new Html(found.get(id))}</a></li>`);
  items.push(html`<li>${link(UP, say('index.search'))}</li>`);
  return html`<nav class="jump" aria-label="On this page"><ul>${joinHtml(items, '')}</ul></nav>`;
}

/**
 * One drug page: drug/<slug>/index.html.
 * @param {object} model buildModel()
 * @param {{ name: string, rows: object[] }} product
 * @returns {{ path: string, file: string, html: string, title: string, description: string, facts: object, links: object }}
 */
/**
 * After the pharmacy prose's generic paragraph: the generic-gap multiple (RULES 'generic-gap') when
 * the brand's lowest NADAC is above the generic's highest, or the line that says the brand is lower,
 * and the link to how the row is chosen.
 */
function genericGapHtml(g) {
  if (!g || g.kind === 'none') return '';
  const gap = g.gap
    ? html`
<p class="generic-gap">${g.gap_line} ${chip(g.gap.state)}</p>
${provLines('generic-gap', [g.gap], g.gap_inputs)}`
    : g.lower_line
      ? html`
<p class="generic-gap">${g.lower_line}</p>`
      : '';
  return html`${gap}
${methodLinks([['generic-gap', 'How the generic row is chosen']])}`;
}

/**
 * "What to ask at the counter", right after the card (N2, decision 85): askAtCounter() in
 * src/core/counter.js, the same questions as the interactive card's, with no copy button, since
 * the page runs no script.
 */
function askSection(model, product, f, g) {
  const a = askAtCounter(f.s, g, { insulin: isInsulin(product, model.insulinNames) });
  return html`<section class="prose ask-section" aria-labelledby="h-ask">
<h2 id="h-ask">${say('static.h2.ask')}</h2>
<p>${a.context.text}</p>
<ol class="ask">${joinHtml(
    a.questions.map((q) => html`<li>${q.text}</li>`),
    '\n',
  )}</ol>
<p class="ask-note">${a.not_advice.text}</p>
${methodLinks([['what-to-ask', 'How the questions are chosen']])}
</section>`;
}

/**
 * "Use this number" (N8, decision 87), closed after the questions: citeNumber() in src/core/cite.js,
 * the same sentences, citations and links as the card's control, as plain text and links. No copy
 * buttons, since the page runs no script; the links are only links. What every page would say
 * alike is a link instead (decision 52): the claims "You cannot say" are listed, and their reasons
 * are in methodology.html#use-this-number, with what NADAC is; the card's intro and the line about
 * new tabs are left out.
 */
function citeSection(model, f) {
  const x = citeNumber(f.s, { build_id: model.buildId, page_url: `${SITE_URL}${f.path}` });
  const [linkLabel, footLabel, apaLabel, bibLabel] = choices('cite.label');
  // The claim alone: a "You cannot say" line's <strong> run.
  const claim = (text) =>
    joinHtml(
      strongParts(text)
        .filter((p) => p.strong)
        .map((p) => html`<strong>${p.text}</strong>`),
      ' ',
    );
  const items = (list, render) =>
    joinHtml(
      list.map((l) => html`<li>${render(l)}</li>`),
      '\n',
    );
  return html`<details class="cite" id="use-this-number">
<summary><h2 id="h-cite">${x.summary}</h2></summary>
<div class="prose cite-body">
<h3>${say('cite.h.quote')}</h3>
${joinHtml(
    x.quote.lines.map((l) => html`<p>${l.text}</p>`),
    '\n',
  )}
<h3>${say('cite.h.can')}</h3>
<ul class="cite-list">${items(
    x.can.filter((l) => l.key !== 'note.nadac.full'),
    (l) => html`${l.text}`,
  )}</ul>
<h3>${say('cite.h.cannot')}</h3>
<p>${say('cite.cannot.intro')}</p>
<ul class="cite-list">${items(x.cannot, (l) => claim(l.text))}</ul>
${methodLinks([['use-this-number', say('cite.cannot.why')]])}
<h3>${say('cite.h.cite')}</h3>
<h4>${linkLabel}</h4>
<p class="cite-text mono">${x.link.url}</p>
<p>${x.link.note}</p>
<h4>${footLabel}</h4>
<p class="cite-text">${x.footnote}</p>
<h4>${apaLabel}</h4>
<p class="cite-text">${x.apa}</p>
<h4>${bibLabel}</h4>
<pre class="cite-text cite-bibtex">${x.bibtex}</pre>
<h3>${say('cite.h.check')}</h3>
<ul class="cite-list cite-checks">${items(x.checks, (c) => html`${link(c.href, c.text, ' rel="noopener"')} <span class="cite-says">${c.says}</span>`)}</ul>
${methodLinks([['use-this-number', say('cite.method')]])}
</div>
</details>`;
}

export function renderDrugPage(model, product) {
  const f = drugFacts(model, product);
  const { title, description } = drugMeta(f);
  const canonical = `${SITE_URL}${f.path}`;
  const letter = letterOf(f.name);
  const crumbList = [
    { name: APP_NAME, href: UP, url: SITE_URL },
    { name: `Drugs A–Z: ${letterLabel(letter)}`, href: `${UP}${letterPath(letter)}`, url: `${SITE_URL}${letterPath(letter)}` },
    { name: f.name, href: '', url: canonical },
  ];
  const sibs = siblings(product, model.products);
  // The generic row and the generic in the questions (N1, decision 84), for the page's quantity.
  const g = genericOption(product, sibs, f.qty, { vars: f.s.quantity.vars, words: f.s.unit_words, placeholder: f.placeholder });
  const rel = related(product, model.products, model.classes, RELATED_LIMIT);
  const faq = faqItems(f);
  // static.generic_nadac: a brand's rows can carry NADAC's price for a corresponding generic (nadac-25).
  const genericNadac = f.s.generic_nadac
    ? html`<p>${say('static.generic_nadac', { generic_unit: unitAmount(f.s.generic_nadac), unit_word: f.s.unit_words.word })} ${chip(f.s.generic_nadac.state)}</p>
${provLines('generic-nadac', f.s.generic_nadac.records)}${genericGapHtml(g)}`
    : '';
  const staleNotes = [...f.stale.nadac, ...f.stale.medicare].map((x) => html`<p class="fresh fresh-stale">${freshChip(x)} As of ${model.dataDate}, the date this page’s data last changed: ${x.message}</p>`);
  const rest = html`${insulinLine(model, product)}
${citeSection(model, f)}
${joinHtml(staleNotes, '\n')}
<section class="prose" aria-labelledby="h-what">
<h2 id="h-what">What it is</h2>
${paragraphs(whatItIs(f))}
</section>
<section class="prose" aria-labelledby="h-pharmacy">
<h2 id="h-pharmacy">${say('static.h2.nadac')}</h2>
${paragraphs(nadacProse(f))}
${genericNadac}
${pharmacyLinks(f)}
${ndcList(f)}
${weeklySection(model, f)}
</section>
${siblingTable(model, f, sibs)}
${classSection(model, f)}
<section class="prose" aria-labelledby="h-medicare">
<h2 id="h-medicare">${say('static.h2.medicare')}</h2>
${paragraphs(medicareProse(f))}
${totalsTable(f)}
${medicareLinks(f)}
</section>
<section class="prose" aria-labelledby="h-f4">
<h2 id="h-f4">${say('static.h2.f4')}</h2>
${paragraphs(f4Prose(f))}
${methodLinks([['medicaid-fee-estimate', 'How the estimate is worked out']])}
</section>
${faq.length
    ? html`<section class="prose faq" aria-labelledby="h-faq">
<h2 id="h-faq">Questions</h2>
<dl>${joinHtml(
        faq.map((x) => html`<dt>${x.q}</dt><dd>${x.a}</dd>`),
        '\n',
      )}</dl>
</section>`
    : ''}
${linksSection(model, f, rel)}`;
  const body = html`<a class="skip" href="#main">Skip to the figures</a>
${masthead(model)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">${f.name}</h1>
${f.genericName ? html`<p class="page-generic">FDA nonproprietary name: ${f.genericName}</p>` : ''}
${cardHtml(f, genericRowHtml(model, g), g)}
${askSection(model, product, f, g)}
${jumpNav(rest)}
${rest}
</main>
${sheetHtml(model, f)}
${footer(model)}`;
  const head = headHtml({
    title,
    description,
    canonical,
    ogImage: `${SITE_URL}${ogImagePath(f.slug)}`,
    ogAlt: ogAlt(f),
    type: 'article',
  });
  return {
    path: f.path,
    file: `${f.path}index.html`,
    html: page({ head: head.s, body: body.s, ld: jsonLd(drugLd(model, f, crumbList, faq, { title, description })).s }),
    title,
    description,
    facts: f,
    links: { siblings: sibs, related: rel },
  };
}

// ---------------------------------------------------------------- class page

/**
 * class.title: ' | OpenBill' only when the whole fits TITLE_TARGET; a long class name keeps only
 * '{class_name}: {n_class} products'.
 */
function classTitle(name, n) {
  let base = say('class.title', { class_name: name, n_class: formatCount(n) });
  if (n === 1) base = base.replace(' 1 products,', ' 1 product,');
  const site = `${base} | ${APP_NAME}`;
  if (site.length <= TITLE_TARGET) return site;
  if (base.length <= TITLE_TARGET) return base;
  return `${name}: ${plural(n, 'product')}`;
}

/**
 * class.meta and az.meta, cut while over META_MAX: first ' (NADAC, {nadac_asof})', then "CMS's ";
 * the last sentence is never cut. One product reads "product"; a list with no Medicare figure
 * names none, so it has no "Medicare's price is not your price." either (owner call 16).
 */
function listMeta(key, vars, n, withMedicare) {
  let template = SLOTS[key].text;
  if (n === 1) template = key === 'class.meta' ? swap(template, '{class_name} products:', '{class_name} product:') : swap(template, 'drug products {what}', 'drug product {what}');
  if (!withMedicare) template = swap(template, /, and a Medicare figure for \{k_(class|az)\}\. Medicare's price is not your price\.$/, '.');
  const text = fill(template, vars);
  return fitTo(META_MAX, text, [(t) => t.replace(` (NADAC, ${vars.nadac_asof})`, ''), (t) => t.replace("CMS's ", ''), (t) => (vars.class_name ? cutName(vars.class_name, t, META_MAX) : t)]);
}

/**
 * One FDA pharmacologic class page: class/<slug>/index.html.
 * @param {object} model
 * @param {string} key an EPC class key ("Atypical Antipsychotic [EPC]")
 * @returns {{ path: string, file: string, html: string, title: string, description: string }}
 */
export function renderClassPage(model, key) {
  const products = model.classLists.get(key);
  if (!products) throw new Error(`no class ${JSON.stringify(key)}`);
  const name = epcName(key);
  const path = classPath(model, key);
  const canonical = `${SITE_URL}${path}`;
  const withMedicare = products.filter((p) => !drugFacts(model, p).medicare.missing).length;
  const ingredients = new Set(products.flatMap((p) => p.rows.map((r) => r.identity && r.identity.nonproprietary_name && r.identity.nonproprietary_name.toLowerCase()).filter(Boolean)));
  const n = products.length;
  const title = classTitle(name, n);
  const description = listMeta('class.meta', { n_class: formatCount(n), class_name: name, nadac_asof: model.doc.sources.nadac.as_of_date, k_class: formatCount(withMedicare) }, n, withMedicare);
  const crumbList = [
    { name: APP_NAME, href: UP, url: SITE_URL },
    { name: 'Drug classes', href: `${UP}${CLASS_INDEX_PATH}`, url: `${SITE_URL}${CLASS_INDEX_PATH}` },
    { name, href: '', url: canonical },
  ];
  const body = html`<a class="skip" href="#main">Skip to the list</a>
${masthead(model)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">${name}</h1>
<p class="lede">An Established Pharmacologic Class (EPC) in the FDA NDC Directory: the class FDA records for a product in its PHARM_CLASSES field.</p>
<section class="prose" aria-labelledby="h-count">
<h2 id="h-count">In the NADAC file of ${model.doc.sources.nadac.as_of_date}</h2>
<p>${plural(n, 'product')} in the NADAC file of ${model.doc.sources.nadac.as_of_date} ${n === 1 ? 'has' : 'have'} an NDC that FDA lists in this class, covering ${plural(ingredients.size, 'nonproprietary name')} as FDA writes them. ${formatCount(withMedicare)} of them ${withMedicare === 1 ? 'has' : 'have'} a Medicare figure on OpenBill.</p>
<p>Being in one class means FDA describes the drugs’ pharmacology the same way. It does not mean one can replace another; that is a question for your prescriber.</p>
${listSource(model)}
</section>
<section class="prose" aria-labelledby="h-list">
<h2 id="h-list">${say('class.h2.list')}</h2>
<ul class="product-list">${joinHtml(
    products.map((p) => productItem(model, p)),
    '\n',
  )}</ul>
</section>
<section class="prose" aria-labelledby="h-honesty">
<h2 id="h-honesty">How to read these prices</h2>
${honestyList()}
</section>
</main>
${footer(model)}`;
  const head = headHtml({
    title,
    description,
    canonical,
    ogImage: `${SITE_URL}${ogImagePath('site')}`,
    ogAlt: say('og.page_alt'),
  });
  const ld = [
    pageLd(model, { type: 'CollectionPage', canonical, title, description, main: `${canonical}#class` }),
    breadcrumbLd(crumbList),
    { '@type': 'DrugClass', '@id': `${canonical}#class`, name, url: canonical, drug: products.map((p) => ({ '@type': 'Drug', '@id': `${SITE_URL}${drugPath(model, p.name)}#drug`, name: p.name, url: `${SITE_URL}${drugPath(model, p.name)}` })) },
  ];
  return { path, file: `${path}index.html`, html: page({ head: head.s, body: body.s, ld: jsonLd(ld).s }), title, description };
}

// ---------------------------------------------------------------- A–Z page

/**
 * One A–Z page: drugs/<letter>/index.html.
 * @param {object} model
 * @param {string} letter "a" … "z", "0-9" or "other"
 * @returns {{ path: string, file: string, html: string, title: string, description: string }}
 */
export function renderLetterPage(model, letter) {
  const products = model.letters.get(letter);
  if (!products) throw new Error(`no products under ${JSON.stringify(letter)}`);
  const path = letterPath(letter);
  const canonical = `${SITE_URL}${path}`;
  const label = letterLabel(letter);
  const n = products.length;
  const withMedicare = products.filter((p) => !drugFacts(model, p).medicare.missing).length;
  const what = letter === '0-9' ? 'starting with a digit' : letter === 'other' ? 'starting with another character' : `starting with ${label}`;
  const title = `Drugs ${what}: ${plural(n, 'product')} | ${APP_NAME}`;
  const description = listMeta('az.meta', { n_az: formatCount(n), what, nadac_asof: model.doc.sources.nadac.as_of_date, k_az: formatCount(withMedicare) }, n, withMedicare);
  const crumbList = [
    { name: APP_NAME, href: UP, url: SITE_URL },
    { name: 'Drugs A–Z', href: `${UP}${AZ_INDEX_PATH}`, url: `${SITE_URL}${AZ_INDEX_PATH}` },
    { name: label, href: '', url: canonical },
  ];
  const body = html`<a class="skip" href="#main">Skip to the list</a>
${masthead(model)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">Drugs A–Z: ${label}</h1>
${letterNav(model, letter)}
<p class="lede">${plural(n, 'product')} ${what} in the NADAC file of ${model.doc.sources.nadac.as_of_date}, named as NADAC names them. ${formatCount(withMedicare)} of them ${withMedicare === 1 ? 'has' : 'have'} a Medicare figure on OpenBill.</p>
${listSource(model)}
<ul class="product-list">${joinHtml(
    products.map((p) => productItem(model, p)),
    '\n',
  )}</ul>
<p class="honesty-one">${honestyLine('range')}</p>
</main>
${footer(model)}`;
  const head = headHtml({
    title,
    description,
    canonical,
    ogImage: `${SITE_URL}${ogImagePath('site')}`,
    ogAlt: say('og.page_alt'),
  });
  const ld = [pageLd(model, { type: 'CollectionPage', canonical, title, description }), breadcrumbLd(crumbList)];
  return { path, file: `${path}index.html`, html: page({ head: head.s, body: body.s, ld: jsonLd(ld).s }), title, description };
}

// ---------------------------------------------------------------- the two indexes

/** The A–Z index: drugs/index.html. */
export const AZ_INDEX_PATH = 'drugs/';
/** The class index: class/index.html. */
export const CLASS_INDEX_PATH = 'class/';

/**
 * drugs/index.html (SITE-16, decision 97): every first letter with its count of products, so
 * /drugs/ is a page and not a 404, and the one page a link to "every drug A–Z" opens.
 * @param {object} model
 * @returns {{ path: string, file: string, html: string, title: string, description: string }}
 */
export function renderAzIndexPage(model) {
  const path = AZ_INDEX_PATH;
  const up = '../';
  const canonical = `${SITE_URL}${path}`;
  const n = model.products.length;
  const withMedicare = model.products.filter((p) => !drugFacts(model, p).medicare.missing).length;
  const asOf = model.doc.sources.nadac.as_of_date;
  const vars = { n_az: formatCount(n), k_az: formatCount(withMedicare), nadac_asof: asOf };
  const title = `${say('index.az.title', vars)} | ${APP_NAME}`;
  const description = listMeta('az.meta', { ...vars, what: 'from A to Z' }, n, withMedicare);
  const crumbList = [
    { name: APP_NAME, href: up, url: SITE_URL },
    { name: 'Drugs A–Z', href: '', url: canonical },
  ];
  const body = html`<a class="skip" href="#main">Skip to the letters</a>
${masthead(model, up)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">Drugs A–Z</h1>
<p class="lede">${say('index.az.lede', vars)}</p>
${listSource(model)}
<ul class="link-list">${joinHtml(
    model.letterOrder.map((l) => html`<li>${link(`${letterPath(l).slice(path.length)}`, letterLabel(l))} <span class="item-meta">${plural(model.letters.get(l).length, 'product')}</span></li>`),
    '\n',
  )}</ul>
<ul class="link-list">
<li>${link(`${up}${CLASS_INDEX_PATH}`, say('index.class.link'))}</li>
<li>${link(up, say('index.search'))}</li>
</ul>
<p class="honesty-one">${honestyLine('range')}</p>
</main>
${footer(model, up)}`;
  const head = headHtml({ title, description, canonical, ogImage: `${SITE_URL}${ogImagePath('site')}`, ogAlt: say('og.page_alt'), up });
  const ld = [pageLd(model, { type: 'CollectionPage', canonical, title, description }), breadcrumbLd(crumbList)];
  return { path, file: `${path}index.html`, html: page({ head: head.s, body: body.s, ld: jsonLd(ld).s }), title, description };
}

/**
 * class/index.html (SITE-16, decision 97): every FDA pharmacologic class with its count of
 * products, in the order of the class pages.
 * @param {object} model
 * @returns {{ path: string, file: string, html: string, title: string, description: string }}
 */
export function renderClassIndexPage(model) {
  const path = CLASS_INDEX_PATH;
  const up = '../';
  const canonical = `${SITE_URL}${path}`;
  const asOf = model.doc.sources.nadac.as_of_date;
  const classed = new Set([...model.classes.values()].flat());
  const vars = { n_classes: formatCount(model.classes.size), nadac_asof: asOf, n_unclassed: formatCount(model.products.length - classed.size) };
  const title = `${say('index.class.title', vars)} | ${APP_NAME}`;
  const description = fitTo(META_MAX, say('index.class.meta', vars), [(t) => t.replace(` (NADAC, ${asOf})`, '')]);
  const crumbList = [
    { name: APP_NAME, href: up, url: SITE_URL },
    { name: 'Drug classes', href: '', url: canonical },
  ];
  const body = html`<a class="skip" href="#main">Skip to the classes</a>
${masthead(model, up)}
${crumbs(crumbList)}
<main id="main">
<h1 class="page-title">Drug classes</h1>
<p class="lede">${say('index.class.lede', vars)}</p>
${listSource(model)}
<ul class="link-list">${joinHtml(
    [...model.classes].map(([key, list]) => html`<li>${link(`${classPath(model, key).slice(path.length)}`, epcName(key))} <span class="item-meta">${plural(list.length, 'product')}</span></li>`),
    '\n',
  )}</ul>
<ul class="link-list">
<li>${link(`${up}${AZ_INDEX_PATH}`, 'Every drug A–Z')}</li>
<li>${link(up, say('index.search'))}</li>
</ul>
</main>
${footer(model, up)}`;
  const head = headHtml({ title, description, canonical, ogImage: `${SITE_URL}${ogImagePath('site')}`, ogAlt: say('og.page_alt'), up });
  const ld = [pageLd(model, { type: 'CollectionPage', canonical, title, description }), breadcrumbLd(crumbList)];
  return { path, file: `${path}index.html`, html: page({ head: head.s, body: body.s, ld: jsonLd(ld).s }), title, description };
}

// ---------------------------------------------------------------- 404.html

/** Classes with fewer products than this are published but left out of sitemap.xml (thin pages). */
export const SITEMAP_CLASS_MIN = 3;

/**
 * The site's 404.html. GitHub Pages serves it for any missing path under the site, at that path,
 * so every link and the stylesheet are absolute (SITE_URL); it is not in the sitemap.
 * @param {object} model
 * @returns {{ file: string, html: string }}
 */
export function renderNotFoundPage(model) {
  const title = `Page not found | ${APP_NAME}`;
  const body = html`<header class="masthead">
<a class="stamp" href="${checkHref(SITE_URL)}" aria-label="${APP_NAME} drug price receipt, home"><span class="stamp-name">${APP_NAME}</span><span class="stamp-sub">drug price receipt</span></a>
</header>
<main id="main">
<h1 class="page-title">No page here</h1>
<p class="lede">The address may be mistyped, or the drug may have left the NADAC file since the link was made: CMS changes product names and drops NDCs from week to week.</p>
<ul class="link-list">
<li>${link(SITE_URL, 'OpenBill: search any drug')}</li>
<li>${link(`${SITE_URL}${AZ_INDEX_PATH}`, 'Browse every drug A–Z')}</li>
<li>${link(`${SITE_URL}methodology.html`, 'How OpenBill works out every number')}</li>
</ul>
<p>${honestyLine('range')}</p>
</main>`;
  const text = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(SITE_CSP)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="icon" href="${esc(FAVICON)}">
<link rel="stylesheet" href="${esc(checkHref(`${SITE_URL}assets/site.css`))}">
</head>
<body>
${body.s}
</body>
</html>
`;
  return { file: '404.html', html: text };
}

// ---------------------------------------------------------------- preview card (og/<slug>.png)

// Dates in the card's source lines never break at their hyphens.
function nowrapDates(text) {
  return joinHtml(
    String(text)
      .split(/(\d{4}-\d{2}-\d{2})/)
      .map((bit, i) => (i % 2 ? html`<span class="nw">${bit}</span>` : html`${bit}`)),
    '',
  );
}

/** "2026 Q4" for a period that is exactly one calendar quarter, else null. */
function quarterOf(period) {
  const p = parsePeriod(period);
  if (!p) return null;
  const q = { '01-01': ['03-31', 1], '04-01': ['06-30', 2], '07-01': ['09-30', 3], '10-01': ['12-31', 4] }[p.start.slice(5)];
  return q && p.start.slice(0, 4) === p.end.slice(0, 4) && p.end.slice(5) === q[0] ? `${p.start.slice(0, 4)} Q${q[1]}` : null;
}

function ogLengthClass(name) {
  const n = name.length;
  return n <= 22 ? 'len-s' : n <= 34 ? 'len-m' : n <= 46 ? 'len-l' : 'len-xl';
}

/** The preview card's source note for the Medicare figure: which year or quarter, or which file. */
/**
 * The F4 row's source words on the preview card: og.lines' F4 row after its value and state
 * ("+ {fee} median Medicaid fee, per fill"), from the slot rather than a copy (stage 2 review S2C-06).
 */
function ogF4Source(fee) {
  const row = SLOTS['og.lines'].text.split('\n').find((l) => l.startsWith('NADAC + median Medicaid fee '));
  const at = row ? row.indexOf('] + ') : -1;
  if (at < 0) throw new Error('og.lines has no F4 row ending "] + {fee} …"');
  return fill(row.slice(at + 2), { fee });
}

function ogMedicareSrc(f) {
  const m = f.medicare;
  if (m.kind === 'part_d') return `${m.year ? `${m.year} avg.` : `avg. ${m.period}`}, all strengths`;
  if (m.kind === 'part_b') return `Part B ${quarterOf(m.records[0].period) || m.period}`;
  return `CMS file of ${fileDate(m)}`;
}

/**
 * og:image:alt for a drug page (og.alt): the preview card's figures in words, with no multiple,
 * because the image draws none (owner call 19).
 */
function ogAlt(f) {
  const m = f.medicare;
  const head = { name: f.name, kicker_lower: quantityKicker(f).replace(/^F/, 'f').replace(/^P/, 'p'), nadac_pack: f.pharmacy.text, nadac_state: f.pharmacy.state };
  const template = SLOTS['og.alt'].text;
  const [first, second, rest] = template.split('; ');
  const parts = [fill(first, head)];
  parts.push(m.missing ? say('og.alt.medicare_unknown') : fill(second, { medicare_label: m.label, medicare_pack: m.text, medicare_state: m.state }));
  parts.push(f.f4.missing ? `${say('status.f4_unknown')}. ${NOT_YOUR_PRICE}` : fill(rest, { f4_total: f.f4.text }));
  return parts.join('; ');
}

/**
 * The HTML of a product's 1200×630 preview card, for tools/site.mjs to render with Playwright
 * (page.setContent, then a screenshot). Self-contained: `css` is the card's stylesheet with its
 * @font-face rules as data: URIs, so nothing is fetched. Every figure carries its state and the
 * date it comes from, as on the card. Its rows are og.lines: the average invoice price, the
 * Medicare figure and the F4 estimate. An image travels without its caveats, so it draws no
 * multiple (owner call 19).
 * @param {object} model
 * @param {{ name: string, rows: object[] }} product
 * @param {{ css: string, site?: boolean }} opts site: the site's own card (og/site.png)
 * @returns {string}
 */
export function renderOgHtml(model, product, { css, site = false }) {
  if (typeof css !== 'string' || /<\/style/i.test(css)) throw new Error('renderOgHtml needs the card CSS as a string');
  if (site) return ogPage(css, ogSiteBody(model));
  const f = drugFacts(model, product);
  const ph = f.pharmacy;
  const m = f.medicare;
  const c = f.f4;
  const asOf = model.doc.sources.nadac.as_of_date;
  const effText = f.nadacEff.length === 1 ? `eff. ${f.nadacEff[0]}` : `eff. ${f.nadacEff[0]} to ${f.nadacEff[f.nadacEff.length - 1]}`;
  const val = (text, cls = '') => html`<span class="value${cls}${String(text).length > 16 ? ' value-long' : ''}">${text}</span>`;
  const row = (label, value, state, src, extra = '') =>
    html`<div class="row${extra}"><span class="label">${label}</span><span class="fig">${value}${state ? html` ${chip(state)}` : ''}</span><span class="src">${nowrapDates(src)}</span></div>`;
  const unknown = html`<span class="value unknown">${say('value.unknown')}</span>`;
  const rows = [
    row(say('label.nadac'), val(ph.text), ph.state, `NADAC ${effText}`),
    m.missing ? row(say('label.medicare_missing'), unknown, null, '') : row(m.label, val(m.text), m.state, ogMedicareSrc(f)),
    c.missing ? row(say('label.f4'), unknown, null, '', ' row-f4') : row(say('label.f4'), val(c.text), c.state, ogF4Source(c.fee), ' row-f4'),
  ];
  const body = html`<div class="og">
<div class="top"><span class="stamp"><span class="stamp-name">${APP_NAME}</span><span class="stamp-sub">drug price receipt</span></span><span class="week">${site ? 'Every number with its source and date' : say('og.week', { nadac_asof: asOf })}</span></div>
<h1 class="name ${ogLengthClass(f.name)}">${f.name}</h1>
<p class="qty">${quantityKicker(f)}</p>
<div class="rows">${joinHtml(rows, '\n')}</div>
<p class="foot"><span>${NOT_YOUR_PRICE} ${say('og.week', { nadac_asof: asOf })}.</span><span>${SITE_URL.replace(/^https:\/\//, '').replace(/\/$/, '')}</span></p>
</div>`;
  return ogPage(css, body);
}

function ogPage(css, body) {
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<style>${css}</style>\n</head>\n<body>\n${body.s}\n</body>\n</html>\n`;
}

/**
 * The site's own card (og/site.png), which the home page, the lists, the press kit and the help
 * page share: what OpenBill is, and no drug's figures (SITE-22, decision 97). It showed the
 * showcase's prices, so a link to a class page or to the home page previewed one drug's numbers.
 */
function ogSiteBody(model) {
  const asOf = model.doc.sources.nadac.as_of_date;
  return html`<div class="og og-site">
<div class="top"><span class="stamp"><span class="stamp-name">${APP_NAME}</span><span class="stamp-sub">drug price receipt</span></span><span class="week">${say('og.week', { nadac_asof: asOf })}</span></div>
<h1 class="name len-m">${say('og.site_head')}</h1>
<p class="site-sub">${say('og.site_sub', { n_products: formatCount(model.products.length), nadac_asof: asOf })}</p>
<p class="foot"><span>${NOT_YOUR_PRICE}</span><span>${SITE_URL.replace(/^https:\/\//, '').replace(/\/$/, '')}</span></p>
</div>`;
}

// ---------------------------------------------------------------- sitemap

function xmlEsc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

/**
 * sitemap.xml for the given pages: [{ path, lastmod }] with path relative to the site root ('' for
 * the home page, 'drug/<slug>/' …) and lastmod an ISO date. Sorted by path so the output is stable.
 * @param {{ path: string, lastmod: string }[]} entries
 * @returns {string}
 */
export function sitemapXml(entries) {
  const sorted = [...entries].sort((a, b) => cmp(a.path, b.path));
  const seen = new Set();
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  for (const e of sorted) {
    if (seen.has(e.path)) throw new Error(`sitemap: ${e.path} listed twice`);
    seen.add(e.path);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.lastmod))) throw new Error(`sitemap: ${e.path} has no lastmod date`);
    lines.push(`<url><loc>${xmlEsc(SITE_URL + e.path)}</loc><lastmod>${xmlEsc(e.lastmod)}</lastmod></url>`);
  }
  lines.push('</urlset>', '');
  return lines.join('\n');
}

/**
 * The methodology.html anchors the static pages link to, so tools/site.mjs can check that the
 * methodology.html it publishes has each one.
 * @returns {string[]}
 */
export function linkedAnchors() {
  return [...LINKED_ANCHORS];
}

/** Anchors methodology.html is generated with (its sections and one per rule), for link checks. */
export const METHODOLOGY_ANCHORS = Object.freeze([...SECTIONS.map((s) => s[0]), ...RULES.map((r) => r.id)]);
