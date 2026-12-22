// The page: the only DOM code in OpenBill. It renders what src/core returns and computes
// nothing itself. Every value written into HTML goes through esc().

import { esc, safeHref } from '../core/esc.js';
import { createUnpacker, packedTextReader, linkRows } from '../core/pack.js';
import { groupProducts, buildIndexSteps, enterChoice, normalizeQuery, searchScreen, searchTables } from '../core/search.js';
import { summarizeProduct, partDNameContext, freshness, inputDates, rangesByUnit, unitRangeWords, unitGroupsWords, formatSpreadMultiple, multipleWords, paidLadder, parsePaid, mfpVsPartDText, startingPrice, startingGeneric, RULES, fillInputRecords, formatFillAmount } from '../core/rules.js';
import { say, fill, swap, choices, strongParts, quarterText, unitWords, SLOTS, HONESTY, NOT_YOUR_PRICE } from '../core/words.js';
import { formatMoney, formatUnitPrice, formatCount, formatDecimal, decimalString, quantityProblem, QTY_MAX_CHARS, QTY_UNREADABLE } from '../core/money.js';
import { formatValue, formatRecordPrice, validateRecord, STATE_INFO } from '../core/provenance.js';
import { formatNdc, formatNdcCode, isNdc11, normalizeNdc, readNdc } from '../core/ndc.js';
import { SOURCE_INFO, NADAC_EXPLANATION_CODES } from '../core/sources.js';
import { issueUrl } from '../core/report.js';
import { REPO_URL, SITE_URL, OFFLINE_WORKER, MANIFEST_FILE } from '../core/config.js';
import { siteSlugs } from '../core/slug.js';
import { isoDate, isIsoDate, localIsoDate, parsePeriod } from '../core/dates.js';
import { sha256Hex } from '../core/sha256.js';
import { parseHash, hashFor, nameKey, caselessNames, clipText, QUERY_MAX_CHARS } from '../core/hash.js';
import { helpView, insulinView, isInsulin, insulinNames, isHelpHost } from '../core/help.js';
import { siblings, cardGeneric, SIBLING_LIMIT } from '../core/related.js';
import { askAtCounter } from '../core/counter.js';
import { citeNumber, asofView } from '../core/cite.js';
import { LIST_MAX_ROWS, listHash, listLink, parseList, listNotes, resolveList, addToList, removeFromList, listView, listText, listCount } from '../core/list.js';

const SCRIPT_START = performance.now();
const RESULT_LIMIT = 20;
const COUNT_LIMIT = 1000;
const INLINE_FORMAT = 'openbill.inline/1';
const CALCULATION = 'OpenBill calculation';
const CANNOT_UNPACK = 'This browser cannot unpack the inline data (it has no DecompressionStream for deflate-raw). A current Firefox, Chrome, Edge or Safari can.';
const DATA_UNREADABLE = 'The price data built into this page could not be read, so it may be damaged.';
const SEARCH_WAIT = 'Search starts when the data has loaded; keep typing.';
const SEARCH_READY = 'Search is ready.';
/** The website's A to Z list of drugs: plain pages that need no script and no data in this page. */
const AZ_URL = `${SITE_URL}drugs/`;

const app = {
  build: null,
  doc: null,
  products: [],
  byName: new Map(),
  caseless: new Map(), // nameKey(name) → name, for a retyped or lower-cased name in a link
  partDContext: null, // partDNameContext(rows): each Part D name's products, for nameOutlier()
  index: null,
  today: null, // the UTC date, for ages (decision 29)
  priceDay: null, // the reader's own calendar date, for which negotiated price is in force (decision 81)
  insulinNames: null, // help.js insulinNames(app.products), the first time a card needs it
  // { product, qty: string, paid: string, paidNote: string|null, ndc, asof, asofRaw, summary }. `paid` is what the
  // reader typed as what they were charged: kept in memory and in the address after # only
  // (so the browser's history has it), never saved or sent by OpenBill. `ndc` is linkNdc()'s answer
  // for the NDC the reader entered, or null. `asof` is a dated link's NADAC file date, kept in the
  // address; `asofRaw` is the link's &asof= as written, for the notice (asofView), or null.
  current: null,
  cache: new Map(), // product name → summarizeProduct(rows) without a quantity
  priceCache: new Map(), // product name → startingPrice(): the card's opening total and unit prices, for search results
  genericCache: new Map(), // product name → startingGeneric(): a brand result's second line, or null
  announce: null, // timer for the card's status message and, with it, the paid result
  paidTimer: null, // timer for the "What were you charged?" result while its box is typed in
  paidShown: '', // the paid result's current HTML, so an unchanged one is not written (and read out) again
  panelFor: null, // the summary the panel was last built from; a closed panel is not built
  citeFor: null, // the summary "Use this number" was last built from; a closed one is not built
  citeCopy: null, // what its copy buttons copy, by data-copy: { quote, link, footnote, apa, bibtex }
  shown: false, // something other than the static loading state is on the card
  missQuery: null, // the search text a link's unknown name put in #q, until a real card opens
  shownHash: null, // the address the card or message now showing came from
  stampPressed: false, // the stamp was clicked, so the browser is already going to the page's top
  enterWaiting: false, // Enter was pressed in #q before the search index was ready
  listEnterWaiting: false, // Enter was pressed in #list-q before the search index was ready (BLL-5)
  setNext: null, // { name, qty }: a quantity carried by an "Other strengths" link, still the reader's
  searchEscaped: false, // Escape was pressed in #q before the search index was ready
  allResults: [], // everything the current search found, not only the rows shown
  pickedQuery: null, // the text in #q when a result was opened from it; typing clears it
  searchTimer: null, // the pause after a keystroke before searching
  printOpened: [], // closed details in the panel that printing opened
  slugs: null, // product name → its website slug (siteSlugs, as tools/site.mjs builds the pages)
  // My list (N3, decision 88): [{ name, qty|null }] as the address last named it, kept in memory
  // only, so "My list (n)" leads back to it from a card. Never stored, never sent.
  list: Object.freeze([]),
  listView: null, // listView() of the list screen showing now; null on any other screen
  listSay: null, // what the list screen says once it shows, after the card's "Add to my list"
  listPending: null, // what it says when the page opened on #add=, held until the search is ready
  listCache: new Map(), // product name and amount → summarizeProduct(), for the list's rows
  listResults: [], // everything the list's own search found
  listTimer: null, // the pause after a keystroke in the list's search box
};

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------------------------
// Small renderers

// Each chip names the legend entry that says what it means ("How to read a card", built by
// build.js from the chip.* slots; stage 2 review, behaviour F-A).
function chip(state) {
  const info = STATE_INFO[state];
  const label = info ? info.label : String(state);
  const legend = info ? ` aria-describedby="legend-${esc(state)}"` : '';
  return `<span class="chip chip-${esc(state)}"${legend}>${esc(label)}</span>`;
}

function honestyLine(id, { firstSentenceOnly = false } = {}) {
  const line = HONESTY.find((h) => h.id === id);
  if (!line) return '';
  const parts = firstSentenceOnly ? line.parts.filter((p) => p.strong).slice(0, 1) : line.parts;
  return parts.map((p) => (p.strong ? `<strong>${esc(p.text)}</strong>` : esc(p.text))).join('');
}

function periodWords(period) {
  const p = parsePeriod(period);
  return p ? `${p.start} to ${p.end}` : '';
}

function isCalculated(rec) {
  return rec.source_name === CALCULATION;
}

/** "CMS NADAC · file.csv · eff. 2026-09-23 · as of 2026-10-14 · retrieved 2026-10-17" */
function provText(rec) {
  const bits = [rec.source_name, rec.source_file];
  // Period data is effective from its period's start, and the period is always shown with it.
  const p = parsePeriod(rec.period);
  bits.push(p && p.start === rec.effective_date ? `eff. ${p.start} to ${p.end}` : `eff. ${rec.effective_date}${p ? ` (period ${p.start} to ${p.end})` : ''}`);
  if (rec.as_of_date) bits.push(`as of ${rec.as_of_date}`);
  bits.push(`retrieved ${rec.retrieved_date}`);
  return bits.join(' · ');
}

/**
 * The provenance line of a calculated figure: the calculation, its input files, and each
 * input's own date or period (inputDates() in rules.js), never the oldest date alone.
 * "OpenBill calculation · a.csv + b.zip · NADAC eff. 2026-09-23 (…) · Part D 2024-01-01 to 2024-12-31 (…)"
 */
function calcText(records, inputs) {
  const files = [];
  for (const r of records) for (const f of String(r.source_file).split(' + ')) if (!files.includes(f)) files.push(f);
  return [CALCULATION, files.join(' + '), ...inputs.map((i) => i.text)].join(' · ');
}

/**
 * One provenance line per distinct source, file, period and file dates; records that differ
 * only in their effective date share a line that lists each date. Calculated records list their
 * inputs (calcText).
 */
function provLines(records, inputs) {
  const seen = [];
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
      seen.push(provText(recs[0]));
      continue;
    }
    const r = recs[0];
    const when = dates.length <= 3 ? dates.join(', ') : `between ${dates[0]} and ${dates[dates.length - 1]} (${formatCount(dates.length)} dates)`;
    const bits = [r.source_name, r.source_file, `eff. ${when}${r.period ? ` (period ${periodWords(r.period)})` : ''}`];
    if (r.as_of_date) bits.push(`as of ${r.as_of_date}`);
    bits.push(`retrieved ${r.retrieved_date}`);
    seen.push(bits.join(' · '));
  }
  if (calc.length) seen.push(calcText(calc, inputs || []));
  return seen.map((t) => `<p class="prov mono">${esc(t)}</p>`).join('');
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

function uniqueCaseless(list, max) {
  const out = [];
  const seen = new Set();
  for (const s of list) {
    const k = String(s).toUpperCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  }
  return max === undefined ? out : { shown: out.slice(0, max), more: Math.max(0, out.length - max) };
}

function showNdc(ndc) {
  return isNdc11(ndc) ? formatNdc(ndc) : String(ndc);
}

// ---------------------------------------------------------------------------------------------
// Hash state: #drug=<name>&qty=<n>&paid=<dollars>, read by parseHash() in src/core/hash.js. `paid`
// is the reader's own number; the part after # never leaves the browser, and it is the only place
// the page keeps that number.

function findProduct(text) {
  return app.byName.get(text) || app.byName.get(app.caseless.get(nameKey(text)));
}

function defaultRoute() {
  // No drug in the address: the default card, tagged as the example (tag.example).
  return { kind: 'card', drug: app.build.default.drug, qty: String(app.build.default.qty), paid: null, example: true };
}

function readHash() {
  const h = parseHash(location.hash, { isName: (text) => Boolean(findProduct(text)) });
  return h.kind === 'default' ? defaultRoute() : h;
}

/**
 * A saved copy has no methodology.html or data/drugs.json beside it, and a file: page cannot tell
 * whether it does, so from file: these links go to the website (decision 53).
 */
function siteHref(rel) {
  return location.protocol === 'file:' ? `${SITE_URL}${rel}` : rel;
}

function pointSavedCopyAtSite() {
  if (location.protocol !== 'file:') return;
  for (const a of document.querySelectorAll('a[href]')) {
    const rel = a.getAttribute('href');
    if (/^(methodology\.html|data\/)/.test(rel)) a.setAttribute('href', siteHref(rel));
  }
}

// The reader's amount (typed, or from a link's &paid=) is untrusted: if the core ever threw on
// one, that must cost only the comparison, never the card or the search box.
const PAID_UNREADABLE = say('paid.unreadable');

function safeParsePaid(text) {
  try {
    return parsePaid(text);
  } catch {
    return { valid: false, problem: PAID_UNREADABLE };
  }
}

function safePaidLadder(paid, summary, generic) {
  try {
    return paidLadder(paid, summary, generic);
  } catch {
    return { valid: false, problem: PAID_UNREADABLE };
  }
}

/** What the reader typed, as it goes in the address: "12.50" when it is a usable amount, else ''. */
function paidForHash(text) {
  const p = safeParsePaid(text);
  return p.valid ? p.value.toFixed(2) : '';
}

function currentHash() {
  const c = app.current;
  return hashFor(c.product.name, c.qty === QTY_UNREADABLE ? '' : c.qty, paidForHash(c.paid), c.ndc && c.ndc.ndc, c.asof);
}

function replaceHash(hash) {
  try {
    history.replaceState(null, '', hash);
    return true;
  } catch {
    location.replace(hash);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// The card: the figures first, each with its state chip and provenance line; then the quantity,
// the notes about the figures, and the panel. Every sentence a reader sees comes from core's
// wording (src/core/words.js) or from core's summary, never from this file.

function freshnessFor(summary, sources) {
  return summary.freshness_inputs
    .filter((f) => sources.includes(f.source) && SOURCE_INFO[f.source])
    .map((f) => ({ source: f.source, ...freshness(f.record, SOURCE_INFO[f.source], app.today) }));
}

/** The FDA NDC Directory supplies the names and package amounts; its own age, when it is used. */
function fdaFreshness(s) {
  const src = app.doc && app.doc.sources && app.doc.sources.fda_ndc;
  if (!src || s.counts.with_identity === 0) return null;
  return { source: 'fda_ndc', ...freshness(src, SOURCE_INFO.fda_ndc, app.today) };
}

function fdaLine() {
  const src = app.doc.sources.fda_ndc;
  const bits = [src.name || SOURCE_INFO.fda_ndc.label, src.source_file];
  if (src.as_of_date) bits.push(`as of ${src.as_of_date}`);
  bits.push(`retrieved ${src.retrieved_date}`);
  return bits.join(' · ');
}

const TIER_RANK = Object.freeze({ ok: 0, stale: 1, out_of_date: 2 });

/** The chip of a freshness tier (owner call 8): "stale", "out of date", or nothing. */
function freshChip(f) {
  if (!f || !f.chip) return '';
  const cls = f.tier === 'out_of_date' ? 'out-of-date' : 'stale';
  return `<span class="chip chip-${cls}" aria-describedby="legend-${cls}">${esc(f.chip)}</span>`;
}

/** The oldest of a figure's sources, whose chip goes beside the figure. */
function worstFresh(list) {
  return list.reduce((w, f) => (!w || TIER_RANK[f.tier] > TIER_RANK[w.tier] ? f : w), null);
}

function freshHtml(list) {
  return list.map((f) => `<p class="fresh${f.stale ? ' fresh-stale' : ''}">${f.chip ? `${freshChip(f)} ` : ''}${esc(f.message)}</p>`).join('');
}

/** "Medicare's price is not your price.", beside every Medicare figure (house rule). */
function notYoursHtml() {
  return `<p class="not-yours"><strong>${esc(NOT_YOUR_PRICE)}</strong></p>`;
}

/**
 * Whether each figure's one-line note sits under it in the hero (wording spec, note.nadac.hero,
 * note.partd.hero and note.f4.hero). The spec's fold fallback (its open question 1) is false: the
 * notes move into the notes block. They fit: at 360×780 the comparison's multiple and chip end at
 * 750 px with the notes in place, because the comparison now follows the two figures it compares
 * and F4 comes after it (no arrangement fits all four figures in that screen; decision 70).
 */
const HERO_NOTES = true;

function figurePharmacy(s) {
  const fresh = freshChip(worstFresh(freshnessFor(s, ['nadac'])));
  const label = say('label.nadac');
  if (isMissing(s.pack)) {
    // No single total (an unusable quantity, or NDCs priced per different units): the per-unit
    // prices, one range per unit, and why there is no total.
    return `<section class="fig fig-pharmacy" aria-labelledby="fig-ph">
<h3 id="fig-ph" class="fig-label">${esc(label)}</h3>
<p class="fig-value"><span class="amount amount-unit" data-figure="pharmacy-unit">${esc(unitGroupsWords(s, s.nadac_by_unit))}</span> ${chip(s.nadac.state)}${fresh ? ` ${fresh}` : ''}</p>
<p id="qty-why" class="why">${esc(s.pack.reason)}</p>
${provLines(s.nadac.records)}</section>`;
  }
  const p = s.pack;
  const state = p.min.state === p.max.state ? p.min.state : s.nadac.state;
  const hero = p.notes.find((n) => n.key === 'note.nadac.hero');
  return `<section class="fig fig-pharmacy" aria-labelledby="fig-ph">
<h3 id="fig-ph" class="fig-label">${esc(p.label)}</h3>
<p class="fig-value"><span class="amount${fillSize(s)}" data-figure="pharmacy">${esc(moneyRange(p.min, p.max, p.same))}</span> ${chip(state)}${fresh ? ` ${fresh}` : ''}</p>
<p class="arith mono">${esc(p.arith)}</p>
${HERO_NOTES && hero ? `<p class="fig-note">${esc(hero.text)}</p>\n` : ''}${provLines(s.nadac.records)}</section>`;
}

/**
 * At Medicaid's average fill (decision 94) the two totals are set smaller (1.5rem): they are for an
 * amount the reader did not set, and so the figures and "Medicare's price is not your price." stay
 * on a 360×780 screen (decision 70). Full size once the reader sets the amount.
 */
function fillSize(s) {
  return s.quantity.start === 'fill' ? ' amount-fill' : '';
}

/** The NADAC records the F4 estimate is built from (its range's ends), dated. */
function f4Inputs(s) {
  const recs = s.nadac.same ? [s.nadac.min] : [s.nadac.min, s.nadac.max];
  return inputDates(recs.map((record) => ({ label: 'NADAC', record })));
}

/**
 * The F4 estimate's source line: "OpenBill calculation from NADAC eff. 2026-10-21 (file of
 * 2026-11-04)". Short on purpose: its input is the NADAC figure printed just above, whose own
 * line names the file and the retrieved date; fresh.fees, under it, names the fee table.
 */
function f4SourceText(s) {
  const parts = f4Inputs(s).map((i) => `${i.label} eff. ${i.effective_dates.join(', ')}${i.as_of_dates.length ? ` (file of ${i.as_of_dates.join(', ')})` : ''}`);
  return `${CALCULATION} from ${parts.join('; ')}`;
}

/**
 * F4, "NADAC + median Medicaid fee" (s.medicaid_fee, medicaidFormula() in rules.js): our estimate
 * for one fill, always `estimated`, never a cash price; nothing is compared with it as a multiple.
 * On a placeholder quantity it is withheld with f4.held (owner call 12).
 */
function f4Block(s) {
  const m = s.medicaid_fee;
  const label = say('label.f4');
  if (isMissing(m) || m.held) {
    return `<section class="f4 f4-missing" aria-labelledby="fig-f4">
<div class="f4-row"><h3 id="fig-f4" class="f4-label">${esc(label)}</h3><p class="f4-value"><span class="unknown-sm" data-figure="f4">${esc(say('value.unknown'))}</span></p></div>
<p class="why">${esc(isMissing(m) ? m.reason : m.held_line)}</p>
</section>`;
  }
  const state = m.min.state === m.max.state ? m.min.state : 'estimated';
  return `<section class="f4" aria-labelledby="fig-f4">
<div class="f4-row"><h3 id="fig-f4" class="f4-label">${esc(label)}</h3><p class="f4-value"><span class="f4-amount" data-figure="f4">${esc(moneyRange(m.min, m.max, m.same))}</span> ${chip(state)}</p></div>
<p class="arith mono f4-formula">${esc(m.formula)}</p>
${HERO_NOTES ? `<p class="f4-note">${esc(say('note.f4.hero'))}</p>
` : ''}${m.otc_line ? `<p class="why" data-line="note.f4.otc">${esc(m.otc_line.text)}</p>
` : ''}<p class="prov mono">${esc(f4SourceText(s))}</p>
<p class="prov mono">${esc(say('fresh.fees'))}</p></section>`;
}

function referencePack(s) {
  const ref = s.reference;
  if (isMissing(ref) || isMissing(ref.pack)) return null;
  return ref.pack;
}

const REF_SOURCES = Object.freeze({ part_b: ['asp_limits', 'asp_crosswalk'], part_d: ['partd'], mfp: ['mfp'] });

/** The Medicare figure's name: the pack-total label, or the per-unit one when there is no total. */
function medicareLabel(ref, refPack) {
  return refPack ? ref.label : ref.label_unit || ref.label;
}

/** The Medicare figure's value as text: the total for the quantity, else the per-unit prices. */
function medicareValue(s, ref, refPack) {
  if (refPack) return moneyRange(refPack.min, refPack.max, refPack.same);
  return ref.kind === 'mfp' ? unitRangeWords(s, ref.range, 6) : unitGroupsWords(s, rangesByUnit(ref.range.records));
}

/** The negotiated-price notes that give a future price: shown in the Medicare figure when it leads. */
const FUTURE_MFP = new Set(['note.mfp.next', 'note.mfp.later']);

function figureMedicare(s, refPack) {
  const ref = s.reference;
  if (isMissing(ref)) {
    // FX-11: "We don't know yet" and exactly one reason line.
    return `<section class="fig fig-medicare fig-missing" aria-labelledby="fig-md">
<h3 id="fig-md" class="fig-label">${esc(say('label.medicare_missing'))}</h3>
<p class="fig-value"><span class="unknown">${esc(say('value.unknown'))}</span></p>
<p class="why">${esc(s.medicare_reason ? s.medicare_reason.text : ref.reason)}</p>
</section>`;
  }
  const r = ref.range;
  const fresh = freshChip(worstFresh(freshnessFor(s, REF_SOURCES[ref.kind])));
  const ended = ref.kind === 'mfp' && s.mfp.chip ? ` <span class="chip chip-out-of-date" aria-describedby="legend-out-of-date">${esc(s.mfp.chip)}</span>` : '';
  const hero = ref.notes.find((n) => n.key !== 'honesty.not_your_price' && !/\.full$/.test(n.key));
  // Every future negotiated price goes with today's, before its source line (review NUM-03): the
  // next one (note.mfp.next), then each after it (note.mfp.later), never among NADAC's notes.
  const future = ref.kind === 'mfp' ? s.mfp.notes.filter((n) => FUTURE_MFP.has(n.key)) : [];
  return `<section class="fig fig-medicare" aria-labelledby="fig-md">
<h3 id="fig-md" class="fig-label">${esc(medicareLabel(ref, refPack))}</h3>
<p class="fig-value"><span class="amount${refPack ? fillSize(s) : ' amount-unit'}" data-figure="medicare">${esc(medicareValue(s, ref, refPack))}</span> ${chip(r.state)}${fresh ? ` ${fresh}` : ''}${ended}</p>
${ref.arith ? `<p class="arith mono">${esc(ref.arith)}</p>\n` : ''}${HERO_NOTES && hero ? `<p class="fig-note">${esc(hero.text)}</p>\n` : ''}${future.map((n) => `<p class="fig-note fig-note-small" data-note="${esc(n.key)}">${esc(n.text)}</p>\n`).join('')}${notYoursHtml()}
${provLines(r.records, ref.inputs)}</section>`;
}

/**
 * Medicare Part D's total under the card's name (N7, decision 92), or nothing: the label, the total
 * as CMS files it with its state, the sentence that it is every strength and form under the name,
 * "Medicare's price is not your price." and its source line. Its own data-figure, never "medicare":
 * it is not the card's Medicare figure and nothing compares it. It comes after the card's own
 * figures, with or without a Medicare figure: a figure for the whole name never stands in this
 * product's place (decision 92).
 */
function totalBlock(s) {
  const t = s.partd_total;
  if (!t) return '';
  const fresh = freshChip(freshness(t.record, SOURCE_INFO.partd, app.today));
  return `<section class="fig fig-total" aria-labelledby="fig-tot">
<h3 id="fig-tot" class="fig-label">${esc(t.label)}</h3>
<p class="fig-value"><span class="amount amount-total" data-figure="partd-total">${esc(t.amount)}</span> ${chip(t.record.state)}${fresh ? ` ${fresh}` : ''}</p>
${notYoursHtml()}
${t.lines.map((l) => `<p class="fig-note" data-note="${esc(l.key)}">${esc(l.text)}</p>`).join('\n')}
${provLines([t.record])}</section>`;
}

/**
 * "How the two compare" (s.compare). The multiple shows only on the plain and extreme forms, with
 * its estimated chip; a screen reader hears it as words ("13.1 times"), never "×". Every other form
 * says "Not compared" and why.
 */
function compareBlock(s) {
  const c = s.compare;
  const sp = s.spread;
  const value = c.shown
    ? `<span class="multiple" data-figure="spread" aria-hidden="true">${esc(c.hero)}</span><span class="visually-hidden">${esc(c.words)}</span> ${chip(c.multiple.state)}`
    : `<span class="unknown not-compared" data-figure="spread">${esc(c.hero)}</span>`;
  // One lead caveat: the form's headline, else the same-year lead (N5, decision 95).
  const head = c.headline ? { key: null, text: c.headline } : c.lead;
  const lines = c.lines.map((l, i) => `<p class="${i === 0 && !head ? 'spread-sentence' : 'caveat'}" data-line="${esc(l.key)}">${esc(l.text)}</p>`);
  // The calculation's source line goes with a multiple the card shows. On a not-compared card
  // (name-wide, time gap, negotiated price) it stays with the multiple in Sources and method
  // (stage 2 review, behaviour F-H).
  const prov = c.shown && !isMissing(sp) ? provLines(sp.range.records, sp.inputs) : '';
  const form = c.form === 'extreme' ? ' spread-extreme' : c.shown ? '' : ' spread-missing';
  return `<section class="spread${form}" aria-labelledby="fig-sp">
<h3 id="fig-sp" class="fig-label">${esc(c.label)}</h3>
<p class="fig-value">${value}</p>
${head ? `<p class="spread-sentence spread-headline"${head.key ? ` data-line="${esc(head.key)}"` : ''}>${esc(head.text)}</p>\n` : ''}${lines.slice(0, 1).join('')}
${sameYearHtml(s)}${lines.slice(1).join('\n')}
${prov}</section>`;
}

/**
 * The same-year check under the comparison's first line (N5, decision 95): the sentence with its
 * multiple in words ("= 0.99 times"), its estimated chip, "Medicare's
 * price is not your price." in the same paragraph, so the two never part, and its source line. With
 * no figure, "We don't know yet" and why.
 */
function sameYearHtml(s) {
  const y = s.same_year;
  if (!y) return '';
  if (isMissing(y)) {
    return `<div class="same-year" data-same="missing"><p class="same-line"><span class="same-k">${esc(say('same.prefix'))}</span> <span class="unknown">${esc(say('value.unknown'))}</span></p><p class="caveat" data-line="same.${esc(y.code || 'missing')}">${esc(y.reason)}</p></div>\n`;
  }
  return `<div class="same-year" data-same="shown"><p class="same-line"><span data-figure="same-year">${esc(y.text)}</span> ${chip(y.record.state)} <strong class="same-not-yours">${esc(NOT_YOUR_PRICE)}</strong></p>${provLines([y.record], y.inputs)}</div>\n`;
}

/**
 * The since-January line (N5, decision 95): the product's NADAC in the year's first weekly file and
 * today, for the amount shown, both filed, with both files' dates and what the line does not say.
 * NADAC alone, so no Medicare line.
 */
function sinceHtml(s) {
  const t = s.since_january;
  if (!t) return '';
  return `<section class="fig fig-since" aria-labelledby="fig-since">
<h3 id="fig-since" class="fig-label">${esc(t.label)}</h3>
<p class="since-line" data-figure="since-january">${esc(t.text)} ${chip(t.state)}</p>
<p class="fig-note" data-note="since.note">${esc(t.note)}</p>
${t.ndcs_line ? `<p class="fig-note" data-note="since.ndcs">${esc(t.ndcs_line)}</p>\n` : ''}${provLines([t.first, t.now])}</section>`;
}

/** The days several NADAC prices took effect: "2026-09-23", "2026-09-23 and 2026-10-01". */
function datesWords(dates) {
  return andList([...new Set(dates)].sort());
}

/**
 * The generic row under a brand's name (N1, decision 84): cardGeneric() for the card's quantity,
 * or null for a generic or a biologic. The siblings are looked up only when CMS files a figure.
 */
function genericFor(product, s, qty) {
  return cardGeneric(product, () => siblings(product, app.products), s, qty);
}

/**
 * The row itself, kept short so the figures stay on a phone's first screen (decision 70): class A
 * is one link to the generic's card at the same quantity (at Medicaid's average fill, at the
 * generic's own start: genericQty, decision 94), with the do-not-switch line right after
 * it, outside the link, so a reader who follows the link has passed it (decision 89, H7); class B
 * the same figure, unlinked, and why; class C one line. The brand-lower line stays in the row, by
 * the figure it qualifies. Class B's do-not-switch line, the figure's source line and the multiple
 * wait at the top of the notes below the figures (genericNotesHtml): in the row they pushed
 * "Medicare's price is not your price." past a 360×780 screen on cards that kept it there before
 * (decision 84).
 */
/**
 * The quantity the class A link carries: the card's, except Medicaid's average fill, which is this
 * product's own start and not the generic's (decision 94), as a starting quantity is not carried to
 * another strength (otherHash).
 */
function genericQty(s, qty) {
  return s.quantity.start === 'fill' ? '' : qty;
}

function genericHtml(g, qty) {
  if (!g) return '<div id="generic" hidden></div>';
  if (g.kind === 'none') return `<div id="generic" class="generic generic-none" data-generic="none"><p>${esc(g.text)}</p></div>`;
  const figure = `<span class="generic-figure">${esc(g.figure)}</span> ${chip(g.state)}`;
  const lower = g.lower_line ? `<p class="generic-lower">${esc(g.lower_line)}</p>` : '';
  if (g.kind === 'linked') {
    const href = hashFor(g.sibling.name, qty === QTY_UNREADABLE ? '' : qty);
    return `<div id="generic" class="generic generic-linked" data-generic="linked"><a class="generic-link" href="${esc(href)}"><span class="generic-lead">${esc(g.lead)}</span> ${figure}</a>${lower}<p class="generic-ask">${esc(g.ask)}</p></div>`;
  }
  return `<div id="generic" class="generic generic-filed" data-generic="filed"><p><span class="generic-lead">${esc(g.lead)}</span> ${figure}</p><p class="generic-why">${esc(g.why)}</p>${lower}</div>`;
}

/**
 * The class A row's do-not-switch line (decision 89, H7): it stays in the row, after the link, unless
 * there it would push "Medicare's price is not your price." below the first screen (decisions 70
 * and 86); then it goes first in the notes, where decision 84 put it. It moves only when moving it
 * brings that line onto the first screen: on a screen too short for the line either way, it stays
 * by the link (decision 90). Run once the card is in the page and before it is painted, and again
 * when the screen's width or orientation changes (watchAskPlace), so nothing moves on screen in
 * between. At 360×780 that is 1 of 452 class A cards, TRUVADA 200 MG-300 MG TABLET (decision 94:
 * SPIRIVA HANDIHALER 18 MCG CAP, the other, now starts at Medicaid's average fill and fits).
 */
function placeGenericAsk() {
  const row = document.querySelector('#generic[data-generic="linked"]');
  const notes = document.querySelector('#after .generic-source');
  const line = document.querySelector('.fig-medicare .not-yours');
  if (!row || !notes || !line) return;
  const ask = row.querySelector(':scope > .generic-ask') || notes.querySelector(':scope > .generic-ask');
  if (!ask) return;
  const fold = window.innerHeight;
  const bottom = () => line.getBoundingClientRect().bottom + window.scrollY;
  if (ask.parentElement !== row) row.append(ask);
  if (bottom() <= fold) return;
  notes.prepend(ask);
  if (bottom() > fold) row.append(ask);
}

/**
 * placeGenericAsk() again when the screen turns or its width changes (decision 90): in the resize
 * event itself, before the next paint, so the line is never drawn in the wrong place first. A change
 * of height alone is left alone: on a phone that is the browser's toolbar sliding away as the reader
 * scrolls, or the keyboard, and moving the line then would shift the card under the reader's thumb.
 */
function watchAskPlace() {
  let width = window.innerWidth;
  let height = window.innerHeight;
  // Turning fires both events; the second finds the size it was placed for and does nothing.
  const again = (turned) => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === width && (!turned || h === height)) return;
    width = w;
    height = h;
    if (app.current && app.current.generic && app.current.generic.kind === 'linked') placeGenericAsk();
  };
  window.addEventListener('resize', () => again(false));
  const portrait = window.matchMedia ? window.matchMedia('(orientation: portrait)') : null;
  if (portrait && portrait.addEventListener) portrait.addEventListener('change', () => again(true));
  else if (portrait && portrait.addListener) portrait.addListener(() => again(true));
}

/**
 * First in the notes below the figures: class B's do-not-switch line (class A has it in the row),
 * where the generic's figure comes from (with the source line), and the generic-gap multiple with
 * its own.
 */
function genericNotesHtml(g) {
  if (!g || g.kind === 'none') return '';
  const gap = g.gap ? `\n<p class="generic-gap">${esc(g.gap_line)} ${chip(g.gap.state)}</p>\n${provLines([g.gap], g.gap_inputs)}` : '';
  const ask = g.kind === 'linked' ? '' : `<p class="generic-ask">${esc(g.ask)}</p>`;
  return `<div class="generic-source" data-generic-notes="${esc(g.kind)}">${ask}
<p class="about">${esc(say('generic.source'))}</p>
${provLines(g.range.records)}${gap}</div>`;
}

/** Notes about the figures, after them: what they are, ages, carried-over prices, coverage, the FDA source. */
function notesHtml(s) {
  const out = [];
  const why = (text, cls = 'why') => `<p class="${cls}">${esc(text)}</p>`;
  const ref = s.reference;
  out.push(genericNotesHtml(app.current && app.current.summary === s ? app.current.generic : null));
  // What NADAC is, then (fold fallback) the hero notes that left the hero.
  if (!isMissing(s.pack)) {
    for (const n of s.pack.notes) if (n.key !== 'note.nadac.hero' || !HERO_NOTES) out.push(why(n.text, 'about'));
  } else {
    out.push(why(say('note.nadac.full'), 'about'), why(say('note.nadac.buyers'), 'about'));
  }
  if (!isMissing(ref)) {
    for (const n of ref.notes) {
      if (n.key === 'honesty.not_your_price') continue;
      if (/\.full$/.test(n.key) || !HERO_NOTES) out.push(why(n.text, 'about'));
    }
    if (ref.without.length > 0) {
      const v = { n_with: formatCount(ref.ndcs.length), n_ndc: formatCount(s.counts.rows) };
      // "The other's reason is" when one package code is without (W22), "The others' reasons are" otherwise.
      const key = `card.coverage${ref.ndcs.length === 1 ? '.one' : ''}${ref.without.length === 1 ? '.other' : ''}`;
      out.push(why(say(key, v), 'cover'));
    }
    for (const note of ref.setting_notes) out.push(why(note));
  }
  // The negotiated-price notes (F3), except the future prices that are in the Medicare figure.
  for (const n of s.mfp.notes) {
    if (n.key === 'note.mfp.next' || (n.key === 'note.mfp.later' && !isMissing(ref) && ref.kind === 'mfp')) continue;
    out.push(n.key === 'fresh.mfp.ended' ? `<p class="fresh fresh-stale"><span class="chip chip-out-of-date" aria-describedby="legend-out-of-date">${esc(say('chip.out_of_date.label'))}</span> ${esc(n.text)}</p>` : why(n.text, 'mfp-note'));
  }
  if (!isMissing(s.medicaid_fee) && !s.medicaid_fee.held) {
    if (!HERO_NOTES) out.push(why(say('note.f4.hero'), 'about'));
    out.push(why(say('note.f4.per_fill'), 'about'));
  }
  const fresh = [...freshnessFor(s, ['nadac'])];
  if (!isMissing(ref)) fresh.push(...freshnessFor(s, REF_SOURCES[ref.kind]));
  out.push(freshHtml(fresh));
  // NADAC explanation codes 4 and 2 (fresh.code4, fresh.code2).
  const coded = (code) => s.per_ndc.filter((x) => (x.row.explanation_codes || []).includes(code));
  const four = coded('4');
  if (four.length) out.push(why(say('fresh.code4', { date: datesWords(four.map((x) => x.nadac.effective_date)) }), 'why carried'));
  if (coded('2').length) out.push(why(say('fresh.code2'), 'why carried'));
  const fda = fdaFreshness(s);
  if (fda) {
    const all = uniqueCaseless([...s.names.proprietary, ...s.names.nonproprietary], 2);
    out.push(
      `<p class="card-names"><span class="k">FDA names:</span> ${esc(all.shown.join(' · '))}${all.more ? esc(` and ${formatCount(all.more)} more`) : ''}</p>`,
      `<p class="prov mono">${esc(fdaLine())}</p>`,
      freshHtml([fda]),
    );
  }
  return `<section class="notes" aria-label="About these figures">${out.join('\n')}</section>`;
}

/**
 * A template of `; `-joined parts (wrong.shown_value, status.text), with the parts that are absent
 * left out ("Drop absent parts", wording spec). `parts` maps each part's index to its variables, or
 * to a string that replaces the part, or to null to drop it.
 */
function joinParts(key, parts) {
  const templates = SLOTS[key].text.split('; ');
  return templates
    .map((t, i) => {
      const p = parts[i];
      if (p === null || p === undefined) return null;
      return typeof p === 'string' ? p : fill(t, p);
    })
    .filter((x) => x !== null)
    .join('; ');
}

/** What the card shows, for the "Wrong? Tell us" link (wrong.shown_value). */
function shownValue(s, refPack) {
  const q = s.quantity.vars;
  const head = !isMissing(s.pack)
    ? { name: s.name, nadac_pack: moneyRange(s.pack.min, s.pack.max, s.pack.same), qty_phrase: q.qty_phrase }
    : `${s.name}: ${say('label.nadac').replace(/^A/, 'a')} ${unitGroupsWords(s, s.nadac_by_unit)}`;
  const ref = s.reference;
  const medicare = isMissing(ref) ? say('status.medicare_unknown') : { medicare_label: medicareLabel(ref, refPack), medicare_pack: medicareValue(s, ref, refPack) };
  const c = s.compare;
  const compared = c.shown ? { multiple: c.hero, state: c.multiple.state } : null;
  const m = s.medicaid_fee;
  const f4 = !isMissing(m) && !m.held ? { f4_total: moneyRange(m.min, m.max, m.same) } : null;
  return joinParts('wrong.shown_value', [head, medicare, compared, f4]);
}

function reportHref(s, refPack) {
  const files = [];
  const addFiles = (recs) => {
    for (const r of recs) for (const f of String(r.source_file).split(' + ')) if (!files.includes(f)) files.push(f);
  };
  addFiles(s.nadac.records);
  if (!isMissing(s.reference)) addFiles(s.reference.range.records);
  return issueUrl({
    template: 'wrong-price.yml',
    title: `Wrong price: ${s.name}`,
    fields: {
      product: s.name,
      ndc: s.ndcs.map(showNdc).join(', '),
      figure: isMissing(s.pack) ? 'The card (per-unit prices)' : `The card at quantity ${formatCount(s.pack.qty)}`,
      shown_value: shownValue(s, refPack),
      source_file: files.join(', '),
      build_id: app.build.build_id,
    },
  });
}

/** True when the card or its panel shows any Medicare figure (a reference, Part B, coinsurance). */
function showsMedicare(s) {
  return !isMissing(s.reference) || Boolean(s.coinsurance);
}

/**
 * "For 30 tablets, our starting number" (qty.kicker.*), over the figures, and beside it "Told a
 * price?", a link to the field under the figures (decision 85): on a phone the field stays below
 * the hero (decision 70), and the link costs no line. On a placeholder, why there is no
 * comparison is in "How the two compare" (decision 86), not here, where it pushed the hero down.
 */
function kickerHtml(s) {
  const q = s.quantity;
  return `<div class="kicker-row">${q.kicker ? `<p class="qty-kicker" id="qty-kicker">${esc(q.kicker)}</p> ` : ''}<a id="told" class="told" href="#paid">${esc(say('n2.told'))}</a></div>`;
}

/**
 * The figures in order: what pharmacies' invoices average, the Medicare figure, how the two compare
 * (right after the two it compares), then the NADAC + median Medicaid fee estimate, which nothing
 * is compared with (decision 70: straight after the comparison), then the since-January line
 * (decision 95) and the name's Part D total.
 */
function figuresHtml(s) {
  const refPack = referencePack(s);
  return {
    html: `${kickerHtml(s)}
${figurePharmacy(s)}
${figureMedicare(s, refPack)}
<hr class="rule">
${compareBlock(s)}
${f4Block(s)}${sinceHtml(s)}${totalBlock(s)}`,
    after: `${notesHtml(s)}
<ul class="honesty">
<li>${honestyLine('range')}</li>
${isMissing(s.reference) && showsMedicare(s) ? `<li>${notYoursHtml()}</li>` : ''}
</ul>`,
    report: reportHref(s, refPack),
    refPack,
  };
}

/**
 * Why the quantity gives no pack total, when that is the quantity's fault and not the units'.
 * The same sentence the card shows, so the field and the status can say it too.
 */
function quantityFault(s, qty) {
  if (!isMissing(s.pack)) return null;
  return qty === '' || quantityProblem(qty) ? s.pack.reason : null;
}

/**
 * A short summary of the figures for the card's status region, read out after a change
 * (status.text). It names the drug, so it can never be heard as the price of another one, and
 * writes the multiple as words ("13.1 times"), never with "×".
 */
function statusText(s, refPack, fault) {
  const q = s.quantity.vars;
  const head = !isMissing(s.pack)
    ? { name: s.name, qty_phrase: q.qty_phrase, nadac_pack: moneyRange(s.pack.min, s.pack.max, s.pack.same) }
    : `${s.name}. ${fault ? `${fault} ` : ''}${say('label.nadac')}: ${unitGroupsWords(s, s.nadac_by_unit)}`;
  const ref = s.reference;
  const m = s.medicaid_fee;
  const f4 = !isMissing(m) && !m.held ? { f4_total: moneyRange(m.min, m.max, m.same) } : say('status.f4_unknown');
  const c = s.compare;
  const compared = c.shown ? { multiple_words: c.words } : `${say('status.not_compared')}.`;
  // Without a Medicare figure, one clause replaces the Medicare figure, the required line and the
  // comparison (wording spec, status.text).
  const text = isMissing(ref)
    ? joinParts('status.text', [head, say('status.medicare_unknown'), null, f4, null])
    : joinParts('status.text', [head, { medicare_label: medicareLabel(ref, refPack), medicare_pack: medicareValue(s, ref, refPack) }, {}, f4, compared]);
  return /[.]$/.test(text) ? text : `${text}.`;
}

// ---------------------------------------------------------------------------------------------
// The provenance panel ("Sources and method"): every record in full, not softened.

/** A multiple as the panel shows it: "13.1×" to see, "13.1 times" to hear. */
function multipleHtml(value) {
  return `<span aria-hidden="true">${esc(formatSpreadMultiple(value))}</span><span class="visually-hidden">${esc(multipleWords(value))}</span>`;
}

function recordHtml(title, rec, inputs) {
  const problems = validateRecord(rec);
  if (problems.length) {
    // Never render a record that breaks the contract as if it were sound, and never as a link.
    return `<div class="rec rec-invalid"><h5 class="rec-title">${esc(title)}</h5><p>This record is not valid, so it is not shown as a figure: ${esc(problems.join('; '))}.</p></div>`;
  }
  const info = STATE_INFO[rec.state];
  const href = safeHref(rec.source_url);
  const link = !href
    ? `${esc(rec.source_name)} <span class="mono">${esc(rec.source_url)}</span>`
    : /^https:\/\//.test(href)
      ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(rec.source_name)}</a>`
      : `<a href="${esc(siteHref(href))}">${esc(rec.source_name)}</a>`;
  const rows = [
    ['Value', rec.kind === 'ratio' ? multipleHtml(rec.value) : esc(formatValue(rec))],
    ['Kind', esc(rec.kind)],
    ['State', `${chip(rec.state)} ${esc(info ? info.summary : '')}`],
    ['Reason', esc(rec.reason)],
    ['Source', link],
    ['File', `<span class="mono">${esc(rec.source_file)}</span>`],
  ];
  if (inputs && inputs.length) rows.push(['Inputs', inputs.map((i) => `<span class="mono input-date">${esc(i.text)}</span>`).join('<br>')]);
  rows.push(['Effective', `<span class="mono">${esc(rec.effective_date)}</span>${inputs && inputs.length ? ' <span class="note">(the oldest of the inputs)</span>' : ''}`]);
  if (rec.period) rows.push(['Period', `<span class="mono">${esc(periodWords(rec.period))}</span>`]);
  if (rec.as_of_date) rows.push(['As of', `<span class="mono">${esc(rec.as_of_date)}</span>`]);
  rows.push(['Retrieved', `<span class="mono">${esc(rec.retrieved_date)}</span>`]);
  if (rec.per) rows.push(['Per', `<span class="mono">${esc(rec.per)}</span>`]);
  return `<div class="rec"><h5 class="rec-title">${esc(title)}</h5><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl></div>`;
}

/** Records, de-duplicated; `inputsOf(record)` gives a calculated record's dated inputs. */
function recordGroup(title, recs, inputsOf) {
  if (!recs || !recs.length) return '';
  const seen = new Set();
  const list = recs.filter((r) => {
    const k = JSON.stringify(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const one = (r, i) => recordHtml(list.length > 1 ? `${title} (${i + 1} of ${list.length})` : title, r, inputsOf ? inputsOf(r) : null);
  if (list.length === 1) return one(list[0], 0);
  // The rest wait behind a summary: a group can hold four records of a thousand pixels each.
  return `${one(list[0], 0)}<details class="rec-more" data-key="${esc(title)}"><summary>${esc(title)}: ${list.length - 1} more</summary>${list
    .slice(1)
    .map((r, i) => one(r, i + 1))
    .join('')}</details>`;
}

/** Map each calculated record of the per-NDC results to inputDates() of its own inputs. */
function inputsIndex(s) {
  const map = new Map();
  const add = (rec, inputs) => {
    if (rec && inputs && !map.has(rec)) map.set(rec, inputDates(inputs));
  };
  for (const x of s.per_ndc) {
    if (!isMissing(x.spread)) add(x.spread.record, x.spread.inputs);
    if (x.alternate_spread && !isMissing(x.alternate_spread)) add(x.alternate_spread.record, x.alternate_spread.inputs);
    if (!isMissing(x.reference)) {
      if (x.reference.kind === 'part_b') add(x.reference.record, x.reference.inputs);
      if (x.reference.alternate) add(x.reference.alternate.record, x.reference.alternate.inputs);
    }
  }
  return (rec) => map.get(rec) || null;
}

function missingHtml(title, reason, value = say('value.unknown')) {
  return `<div class="rec rec-missing"><h5 class="rec-title">${esc(title)}</h5><p>${esc(value)}. ${esc(reason)}</p></div>`;
}

/** One of the panel's explanations (panel.nadac, panel.partd, panel.f4 …), as core words it. */
function aboutHtml(text) {
  return `<p class="panel-about">${esc(text)}</p>`;
}

function rulesApplied(s) {
  // Every card offers "What were you charged?", so its rule is always listed.
  const used = new Set(['default-quantity', 'reference-price', 'freshness', 'what-you-paid']);
  if (!isMissing(s.pack)) used.add('unit-total');
  if (!isMissing(s.medicaid_fee)) used.add('medicaid-fee-estimate');
  const c = s.compare;
  if (c.multiple) used.add('spread');
  if (c.form === 'extreme') used.add('extreme-gap');
  if (c.form === 'name_wide') used.add('name-wide-average');
  if (c.form === 'time_gap') used.add('time-gap');
  if (s.same_year) used.add('same-year');
  if (s.since_january) used.add('since-january');
  if (s.mfp.status !== 'none') used.add('negotiated-price');
  for (const x of s.per_ndc) {
    if (!isMissing(x.reference) && (x.reference.kind === 'part_b' || x.reference.alternate)) used.add('part-b-per-nadac-unit');
    if (!isMissing(x.coinsurance)) used.add('part-b-coinsurance');
  }
  const g = app.current && app.current.summary === s ? app.current.generic : null;
  if (g) used.add('generic-gap');
  return RULES.filter((r) => used.has(r.id));
}

/** "A", "A and B", "A, B and C". */
function andList(xs) {
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/**
 * For a row whose Part D join depends on a route taken from FDA's product record
 * (part_d.route_from "fda_product", docs/ARCHITECTURE.md): say so plainly, name the route and
 * FDA's product NDC as FDA writes it, and the FDA packages that list this NDC inside them.
 */
function routeFromProduct(row) {
  const d = row.part_d;
  if (!d || d.route_from !== 'fda_product') return '';
  const inner = Array.isArray(d.inner_of) ? d.inner_of.filter((x) => typeof x === 'string') : [];
  const mono = (x) => `<span class="mono">${esc(x)}</span>`;
  const within = inner.length
    ? `; FDA lists it as a unit inside ${inner.length === 1 ? 'its package' : 'its packages'} ${andList(inner.map(mono))}`
    : '';
  const record = typeof d.product_ndc === 'string' && d.product_ndc ? `, product NDC ${mono(d.product_ndc)} (labeler and product code)` : ' (labeler and product code)';
  return `<p class="route-from"><span class="k">Route for the Part D match:</span> ${esc(d.route)}. The FDA NDC Directory does not list this NDC as a package of its own${within}. Its route was taken from FDA’s record for the same product${record}. ${esc(d.brand_name)} is a Part D name CMS marks with * (one average over several routes), which only NDCs on the route its NDCs share point at.</p>`;
}

/** One row's NADAC price, chip and date: the same line in the panel and in "Your NDC". */
function nadacLine(row) {
  return `<span class="k">${esc(say('label.nadac'))}:</span> ${esc(unitPrice(row.nadac))} ${chip(row.nadac.state)} <span class="mono">eff. ${esc(row.nadac.effective_date)}</span>`;
}

function ndcItem(x, yours) {
  const row = x.row;
  const id = row.identity;
  const codes = (row.explanation_codes || [])
    .map((c) => `<li><span class="mono">${esc(c)}</span> ${esc(NADAC_EXPLANATION_CODES[c] || 'a code the NADAC data dictionary does not list')}</li>`)
    .join('');
  const unknown = esc(say('value.unknown'));
  const ref = isMissing(x.reference)
    ? `<p><span class="k">${esc(say('label.medicare_missing'))}:</span> ${unknown}. ${esc(x.reference.reason)}</p>`
    : `<p><span class="k">${esc(x.reference.label)}:</span> ${esc(unitPrice(x.reference.record))} ${chip(x.reference.record.state)} ${esc(x.reference.reason)}</p>${
        x.reference.part_b_reason ? `<p><span class="k">Part B:</span> ${esc(x.reference.part_b_reason)}</p>` : ''
      }${x.reference.part_d_reason ? `<p><span class="k">Part D:</span> ${esc(x.reference.part_d_reason)}</p>` : ''}${
        x.reference.alternate ? `<p><span class="k">Also ${esc(x.reference.alternate.label)}:</span> ${esc(unitPrice(x.reference.alternate.record))} ${chip(x.reference.alternate.record.state)}</p>` : ''
      }`;
  const compareLabel = esc(say('label.compare'));
  const sp = isMissing(x.spread)
    ? `<p><span class="k">${compareLabel}:</span> ${esc(x.spread.reason)}</p>`
    : `<p><span class="k">${compareLabel}:</span> ${multipleHtml(x.spread.record.value)} ${chip(x.spread.record.state)} ${esc(x.spread.sentence)}</p><p class="mono input-date">${esc(
        inputDates(x.spread.inputs)
          .map((i) => i.text)
          .join(' · '),
      )}</p>`;
  const g = row.generic_nadac;
  // Closed unless it is the reader's own: a product can have 70 of these (decision 54).
  return `<li class="ndc" id="ndc-${esc(row.ndc)}"><details class="ndc-more" data-key="${esc(row.ndc)}"${yours ? ' open' : ''}>
<summary><h5 class="ndc-id mono">NDC ${esc(showNdc(row.ndc))}</h5>${id && id.labeler ? `<span class="ndc-labeler">${esc(id.labeler)}</span>` : ''}</summary>
<div class="ndc-body">
${id ? `<p>${esc([id.proprietary_name, id.nonproprietary_name, id.dosage_form, id.route, id.strength].filter(Boolean).join(' · '))}</p><p><span class="k">Labeler:</span> ${esc(id.labeler)}</p><p><span class="k">Package:</span> ${esc(id.package_description)}</p>` : '<p>The FDA NDC Directory file used for this build does not list this NDC as a package of its own with a product record, so OpenBill has no FDA name or package description for it.</p>'}
${routeFromProduct(row)}
<p>${nadacLine(row)}${row.carried_forward ? ' · carried over from an earlier file' : ''}</p>
${g ? `<p><span class="k">${esc(say('panel.group.generic'))}:</span> ${esc(unitPrice(g))} ${chip(g.state)} <span class="mono">${esc(`${g.source_name} · eff. ${g.effective_date}`)}</span></p>` : ''}
<p><span class="k">Rate class:</span> ${esc(row.rate_class)} · <span class="k">OTC:</span> ${row.otc ? 'yes' : 'no'}</p>
${codes ? `<p class="k">NADAC explanation codes:</p><ul class="codes">${codes}</ul>` : ''}
${ref}
${sp}
</div></details></li>`;
}

/** The Part D data year of a figure's records: "2024". */
function dataYear(range) {
  const p = parsePeriod(range.min.period);
  return p ? p.end.slice(0, 4) : null;
}

// The ASP sales quarter behind a Part B quarter's limits. facts: pb-07 (the October 2026 limits are
// built on sales data from the second quarter of 2026). Only the quarter that fact names is filled;
// for any other, the sentence that needs it is left out rather than guessed.
const ASP_DATA_QUARTER = Object.freeze({ '2026-10-01': 'the second quarter of 2026' });

/** panel.partb, filled from the card's Part B rows and the limit file's dates. */
function partBAbout(s, ref) {
  const r = ref.range.min;
  const p = parsePeriod(r.period);
  const rows = s.per_ndc.filter((x) => ref.ndcs.includes(x.ndc)).map((x) => x.row);
  const coins = rows.map((row) => row.part_b && row.part_b.coinsurance_pct).find((c) => c && Number.isFinite(c.value));
  const src = app.doc.sources.asp_limits;
  if (!p || !coins || !src || !src.as_of_date) return '';
  const asp = ASP_DATA_QUARTER[p.start];
  const words = SLOTS['panel.partb'].text;
  const template = asp ? words : swap(words, / The \{quarter\} limits are built on sales data from \{asp_data_quarter\}\./, '');
  return fill(template, { quarter: quarterText(r.period), partb_posted: src.as_of_date, unit_word: s.unit_words.word, coins: formatDecimal(coins.value), asp_data_quarter: asp || '' });
}

/** Insulin: Part B covers it only with a pump (panel.partb_insulin). */
function insulinCard(s) {
  const pump = s.per_ndc.some((x) => x.row.part_b && /insulin pump/i.test(String(x.row.part_b.short_description || '')));
  return pump || (showsMedicare(s) && /insulin/i.test([s.name, ...s.names.nonproprietary].join(' ')));
}

/** The explanation under a Medicare figure's records, by its kind. */
function medicareAbout(s, m) {
  if (m.kind === 'part_d') {
    const year = dataYear(m.range);
    return year ? aboutHtml(say('panel.partd', { pd_year: year })) : '';
  }
  if (m.kind === 'part_b') {
    const text = partBAbout(s, m);
    return `${text ? aboutHtml(text) : ''}${insulinCard(s) ? aboutHtml(say('panel.partb_insulin')) : ''}`;
  }
  // A negotiated price: how a pharmacy is paid, and each NDC-9's 30-day figure.
  const days30 = [...new Set(s.per_ndc.map((x) => x.mfp && x.mfp.status === 'live' && x.mfp.price.price_30day).filter(Boolean).map((r) => formatMoney(r.value)))];
  return `${aboutHtml(say('panel.mfp.how_paid'))}${days30.map((v) => aboutHtml(say('panel.mfp.30day', { mfp_30day: v }))).join('')}`;
}

/** A Medicare figure's records: its total for the quantity, its per-unit records, what they are. */
function medicareRecords(s, m, inputsOf) {
  const out = [];
  if (!isMissing(m.pack)) out.push(recordGroup(`${m.label}: total`, m.pack.same ? [m.pack.min] : [m.pack.min, m.pack.max], () => m.inputs));
  out.push(recordGroup(`${m.label} per unit`, m.range.records, inputsOf));
  out.push(medicareAbout(s, m));
  return out;
}

/** panel.mfp_vs_partd: on a negotiated-price card, Part D's older figure, and why it is no saving. */
function mfpVsPartD(s, alt) {
  const year = dataYear(alt.range);
  const live = s.per_ndc.map((x) => x.mfp).filter((m) => m && m.status === 'live');
  if (!year || isMissing(alt.pack) || !live.length || !s.quantity.vars) return '';
  const start = live.map((m) => m.price.effective_date).sort()[0];
  return aboutHtml(mfpVsPartDText({ pd_year: year, partd_pack: moneyRange(alt.pack.min, alt.pack.max, alt.pack.same), qty_phrase: s.quantity.vars.qty_phrase, mfp_start: start }, live[0].mfp.ipay));
}

function panelHtml(s, refPack) {
  const parts = [];
  const inputsOf = inputsIndex(s);
  if (showsMedicare(s)) parts.push(notYoursHtml());
  parts.push('<h4>Every figure on this card</h4>');
  const q = s.quantity.vars;
  if (!isMissing(s.pack)) parts.push(recordGroup(say('panel.group.nadac_pack', { qty_phrase: q.qty_phrase }), s.pack.same ? [s.pack.min] : [s.pack.min, s.pack.max]));
  else parts.push(missingHtml(say('label.nadac'), s.pack.reason));
  parts.push(recordGroup(say('panel.group.nadac_unit'), s.nadac.records), aboutHtml(say('panel.nadac')));

  const m = s.medicaid_fee;
  if (isMissing(m)) {
    parts.push(missingHtml(say('label.f4'), m.reason));
  } else {
    if (m.held) parts.push(missingHtml(say('label.f4'), m.held_line));
    else {
      const recs = s.nadac.same ? [s.nadac.min] : [s.nadac.min, s.nadac.max];
      const inputs = inputDates([...recs.map((record) => ({ label: 'NADAC', record })), { label: say('source.fees.name'), record: m.fee.record }]);
      parts.push(recordGroup(say('panel.group.f4'), m.same ? [m.min] : [m.min, m.max], () => inputs));
    }
    parts.push(...m.panel.map((l) => aboutHtml(l.text)));
  }
  if (s.generic_nadac) parts.push(recordGroup(say('panel.group.generic'), s.generic_nadac.records));
  const gen = app.current && app.current.summary === s ? app.current.generic : null;
  if (gen && gen.gap) parts.push(recordGroup(say('panel.group.generic_gap'), [gen.gap], () => gen.gap_inputs));

  const ref = s.reference;
  if (isMissing(ref)) {
    parts.push(missingHtml(say('label.medicare_missing'), s.medicare_reason ? s.medicare_reason.text : ref.reason));
  } else {
    parts.push(...medicareRecords(s, { ...ref, pack: refPack || ref.pack }, inputsOf));
    if (ref.without.length) {
      const list = `<ul>${ref.without.map((w) => `<li><span class="mono">${esc(showNdc(w.ndc))}</span> ${esc(w.reason)}</li>`).join('')}</ul>`;
      const count = ref.without.length;
      parts.push(
        `<div class="rec rec-missing"><h5 class="rec-title">NDCs without this Medicare figure</h5>${
          count > 3 ? `<details class="rec-more" data-key="NDCs without"><summary>${esc(formatCount(count))} NDCs, each with its reason</summary>${list}</details>` : list
        }</div>`,
      );
    }
  }

  const c = s.compare;
  const sp = s.spread;
  const compareTitle = say('panel.group.compare');
  if (!isMissing(sp)) parts.push(recordGroup(compareTitle, sp.range.records, inputsOf));
  // A negotiated price is never compared (F3): the spec's value is value.not_compared, as on the
  // card, not "We don't know yet" (stage 2 review F-K).
  else parts.push(missingHtml(compareTitle, sp.reason, c.form === 'mfp' ? say('value.not_compared') : undefined));
  if (c.form === 'time_gap' && c.time_gap) {
    const g = c.time_gap;
    const word = s.unit_words.word;
    parts.push(`<p class="panel-about mono">${esc(`${formatUnitPrice(g.lo.value)} per ${word}, NADAC file of ${g.lo.date}; ${formatUnitPrice(g.hi.value)} per ${word}, NADAC file of ${g.hi.date}`)}</p>`);
  }
  if (c.multiple && (c.kind === 'part_d' || c.kind === 'part_b')) parts.push(aboutHtml(say(c.kind === 'part_b' ? 'panel.f2.partb' : 'panel.f2')));
  // N5 (decision 95): the same-year multiple (its caveats give the stand-in's numbers), its NADAC and
  // the year's first file, each behind a summary of its own as a group's further records are: the
  // multiple alone is about 1,200 px at 360 wide, and the card already says it in one line.
  const sy = s.same_year;
  const closed = (title, rec, inputs = null) => `<details class="rec-more" data-key="${esc(title)}"><summary>${esc(title)}</summary>${recordHtml(title, rec, inputs)}</details>`;
  if (sy && !isMissing(sy)) parts.push(closed(say('panel.group.same_year'), sy.record, sy.inputs), closed(`${say('panel.group.same_year')}: NADAC`, sy.nadac));
  else if (sy) parts.push(missingHtml(say('panel.group.same_year'), sy.reason));
  if (s.since_january) parts.push(closed(say('panel.group.since'), s.since_january.first));

  if (!isMissing(ref)) {
    for (const alt of ref.alternates) {
      parts.push(`<h4>Also: ${esc(alt.label)}</h4>${alt.setting_notes.map((n) => `<p>${esc(n)}</p>`).join('')}`);
      if (ref.kind === 'mfp' && alt.kind === 'part_d') parts.push(mfpVsPartD(s, alt));
      parts.push(...medicareRecords(s, alt, inputsOf));
      // A negotiated price shown here says what it would say on its own card: no multiple, and
      // whether NADAC is above it or it is a ceiling (stage 2 review F-D).
      if (alt.compare_lines) parts.push(...alt.compare_lines.map((l) => `<p class="why" data-line="${esc(l.key)}">${esc(l.text)}</p>`));
      if (ref.kind === 'part_d' && alt.kind === 'part_b') {
        const altSpreads = s.per_ndc.map((x) => x.alternate_spread).filter((x) => x && !isMissing(x));
        parts.push(recordGroup(`${compareTitle}: ${alt.label}`, altSpreads.map((x) => x.record), inputsOf));
        const why = s.per_ndc.find((x) => !isMissing(x.reference) && x.reference.alternate);
        if (why) parts.push(`<p class="why">${esc(why.reference.alternate.reason)}</p>`);
      }
    }
  }
  if (s.coinsurance) parts.push(recordGroup('Part B coinsurance per billing unit', s.coinsurance.records));

  parts.push('<h4>How old each source is</h4>');
  const fda = fdaFreshness(s);
  parts.push(
    `<ul class="fresh-list">${s.freshness_inputs
      .filter((f) => SOURCE_INFO[f.source])
      .map((f) => freshness(f.record, SOURCE_INFO[f.source], app.today))
      .concat(fda ? [fda] : [])
      .map((r) => `<li>${r.chip ? `${freshChip(r)} ` : ''}${esc(r.message)}</li>`)
      .join('')}</ul>`,
  );

  parts.push('<h4>Starting quantity</h4>');
  parts.push(`<p>${esc(s.default_quantity.reason)}</p>`);
  parts.push(fillPanelHtml(s));

  const prop = uniqueCaseless(s.names.proprietary);
  const nonprop = uniqueCaseless(s.names.nonproprietary);
  if (prop.length || nonprop.length) {
    parts.push('<h4>Names in the FDA NDC Directory</h4>');
    if (prop.length) parts.push(`<p><span class="k">Proprietary:</span> ${esc(prop.join(' · '))}</p>`);
    if (nonprop.length) parts.push(`<p><span class="k">Nonproprietary:</span> ${esc(nonprop.join(' · '))}</p>`);
    parts.push(`<p class="mono">${esc(fdaLine())}</p>`);
  }

  parts.push(`<h4>Each NDC (${esc(formatCount(s.per_ndc.length))})</h4>`);
  const yours = app.current && app.current.ndc && app.current.ndc.row ? app.current.ndc.ndc : null;
  parts.push(`<ol class="ndc-list">${s.per_ndc.map((x) => ndcItem(x, x.row.ndc === yours)).join('')}</ol>`);

  parts.push('<h4>Rules applied</h4>');
  parts.push(
    `<ul class="rules">${rulesApplied(s)
      .map((r) => `<li><a href="${esc(siteHref(`methodology.html#${r.id}`))}">${esc(r.title)}</a><p class="mono">${esc(r.formula)}</p></li>`)
      .join('')}</ul>`,
  );
  return parts.filter(Boolean).join('\n');
}

/**
 * The details panel's Medicaid's average fill (decision 94), where the card looks at it: the figure
 * with its record's reason and sources, or "We don't know yet" and why.
 */
function fillPanelHtml(s) {
  const dq = s.default_quantity;
  const f = dq.fill;
  if (!f) return '';
  const label = `<span class="k">${esc(say('qty.fill.label'))}:</span>`;
  if (f.missing) return `<p>${label} ${esc(say('value.unknown'))}. ${esc(f.reason)}</p>`;
  const plural = dq.form && dq.form.oral_solid ? dq.unit_words.plural : undefined;
  return `<p>${label} <span class="mono">${esc(formatFillAmount(f.value, dq.unit, plural))}</span> ${chip(f.state)}</p><p class="why">${esc(f.reason)}</p>`;
}

// ---------------------------------------------------------------------------------------------
// Card rendering

/** The quantity buttons the core offers for this product (30/60/90 for oral tablets and capsules, 1/2/3 for anything else per EA). */
function qtyChips(s) {
  return s.default_quantity.chips.map(String);
}

/**
 * What the box shows for a link's quantity. One longer than any usable one does not go in, and a
 * usable one goes in its plain form: a number box empties itself on "5." or "+5", which the figures
 * read as 5.
 */
function qtyBoxValue(qty) {
  if (qty.length > QTY_MAX_CHARS) return '';
  return quantityProblem(qty) ? qty : decimalString(qty);
}

/** Whether the box already says this quantity, in its own words ("1.50" says 1.5), so it is left alone. */
function boxSays(text, qty) {
  if (text === qtyBoxValue(qty)) return true;
  return !quantityProblem(text) && !quantityProblem(qty) && decimalString(text) === decimalString(qty);
}

/** Ties the reason to the field: invalid while the typed quantity is unusable, cleared when it is not. */
function syncQtyField(qty, fault) {
  const input = $('qty');
  if (!input) return;
  if (fault) input.setAttribute('aria-describedby', 'qty-why');
  else input.removeAttribute('aria-describedby');
  if (fault && qty !== '') input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

/**
 * The quantity note (qty.reason.*, while the starting amount is unchanged), the chips' hint, and
 * PAID_PRIVACY for the quantity (qty.privacy), which the address keeps after # as it keeps the
 * amount (decision 85).
 */
function qtyNoteHtml(s) {
  const q = s.quantity;
  const note = q.note && !q.placeholder ? `<p class="why qty-note">${esc(q.note.text)}</p>` : '';
  return `<p class="qty-hint">${esc(say('qty.chips.hint'))} <span class="qty-privacy">${esc(say('qty.privacy'))}</span></p>${note}${fillInfoHtml(s)}`;
}

/**
 * Medicaid's average fill (decision 94). On a card that starts at it: its derived chip and where it
 * comes from, beside the chips, while the fill is offered. On an oral tablet or capsule: one line,
 * "Medicaid's average fill for this product: 67.6 tablets", with its chip and source, under the
 * chips; it never changes the quantity. On a placeholder with no fill: "We don't know yet" and why.
 */
function fillInfoHtml(s) {
  const dq = s.default_quantity;
  const f = dq.fill;
  // A placeholder with no fill: "We don't know yet" and why, beside the placeholder's own sentence.
  if (dq.start === 'placeholder' && f && f.missing) {
    return `<p class="fill-line fill-missing"><span class="fill-label">${esc(say('qty.fill.label'))}:</span> ${esc(say('value.unknown'))}. <span class="why">${esc(f.reason)}</span></p>`;
  }
  if (!dq.fill_use || !f || f.missing) return '';
  const src = `<div class="fill-src">${provLines([f], inputDates(fillInputRecords(f).map((record, i) => ({ label: i === 0 ? 'units reimbursed' : 'prescriptions', record }))))}</div>`;
  if (dq.fill_use === 'start') return `<p class="fill-line"><span class="fill-label">${esc(say('qty.fill.label'))}</span> <span class="mono">${esc(formatFillAmount(f.value, dq.unit))}</span> ${chip(f.state)}</p>${src}`;
  const amount = formatFillAmount(f.value, dq.unit, dq.unit_words.plural);
  return `<p class="fill-line fill-info">${esc(say('qty.fill.info', { amount }))} ${chip(f.state)}</p>${src}`;
}

/**
 * A chip's label: the number, or for FDA's own package reading "1 (FDA package)" (qty.chip.fda), or
 * for Medicaid's average fill "11.6 g, average Medicaid fill" (qty.chip.fill).
 */
function chipLabel(s, c) {
  const fda = s.default_quantity.fda_chip;
  const fillChip = s.default_quantity.fill_chip;
  if (fillChip && String(fillChip.qty) === c) return { text: fillChip.text, aria: fillChip.aria, fill: true };
  return fda && String(fda.qty) === c ? { text: fda.text, aria: fda.aria } : { text: c, aria: null };
}

function qtyControls(s, qty) {
  const offered = qtyChips(s);
  const isChip = offered.includes(qty);
  const plural = s.unit ? s.unit_words.plural : s.units.map((u) => unitWords(u).plural).join(' or ');
  const chips = offered.length
    ? `<div class="qty-chips">${offered
        .map((c) => {
          const l = chipLabel(s, c);
          return `<button type="button" class="qty-chip${l.fill ? ' qty-chip-fill' : l.aria ? ' qty-chip-fda' : ''}" data-qty="${esc(c)}"${l.aria ? ` aria-label="${esc(l.aria)}"` : ''} aria-pressed="${c === qty ? 'true' : 'false'}">${esc(l.text)}</button>`;
        })
        .join('')}</div>`
    : '';
  return `<div class="qty" role="group" aria-labelledby="qty-label">
<span id="qty-label" class="qty-label">Quantity</span>
${chips}<label class="qty-field${isChip ? ' qty-field-quiet' : ''}"><span class="visually-hidden">Other quantity</span><input id="qty" class="qty-input" type="number" inputmode="decimal" min="0.001" max="9999" step="any" value="${esc(qtyBoxValue(qty))}" aria-label="${esc(`Quantity in ${plural}`)}"><span id="qty-unit" class="qty-unit">${esc(plural)}</span></label>
<div id="qty-note-box" class="qty-note-box">${qtyNoteHtml(s)}</div>
</div>`;
}

// "What were you quoted or charged?" (docs/ARCHITECTURE.md): the reader's own number, set among the
// card's figures by paidLadder() (decision 85). It is kept in app.current and in the address after
// # only: never saved or sent by OpenBill, never put in the "Wrong? Tell us" link, the page link
// or the copied questions.

/** paid.hint: what the box is for, for the amount on the card, and PAID_PRIVACY verbatim. */
function paidHint(s) {
  const v = s.quantity.vars;
  // With no usable quantity there is no phrase for it; the hint then speaks of the quantity set.
  return say('paid.hint', { qty_phrase: v ? v.qty_phrase : 'the quantity you set' });
}

/**
 * The paid box's two parts: `result`, the live region's words (the ladder's one sentence and the
 * starting-number check, or why there is none: an unreadable amount, or FX-01's line on a
 * placeholder quantity), and `ladder`, the rows themselves, which are not read out on each change.
 */
function paidParts(s) {
  const c = app.current;
  const note = c.paidNote ? `<p class="paid-problem">${esc(c.paidNote)}</p>` : '';
  if (!c.paid || !c.paid.trim()) return { result: note, ladder: '' };
  const L = safePaidLadder(c.paid, s, c.generic);
  if (!L.valid) return { result: `${note}<p class="paid-problem">${esc(L.problem)}</p>`, ladder: '' };
  if (L.held) return { result: `${note}<p class="paid-sentence paid-held" data-line="${esc(L.held_line.key)}">${esc(L.held_line.text)}</p>`, ladder: '' };
  const result = L.lines.map((l, i) => `<p class="${i === 0 ? 'paid-sentence' : 'paid-line'}" data-line="${esc(l.key)}">${esc(l.text)}</p>`).join('');
  return { result: `${note}${result}`, ladder: ladderHtml(L) };
}

/**
 * The ladder (paidLadder() in rules.js): the card's figures for its quantity, lowest first, with the
 * reader's number among them as "your number", the line on insurance and coupons right under the
 * rows (n2.context: a ladder must not read as a verdict, decision 89), each figure's source keyed
 * under them, and what we don't know yet last. No row is coloured or ranked by its place. The
 * ladder is outside the live region, so the context line is not read out on each change.
 */
function ladderHtml(L) {
  const rows = L.rows.map((r) => {
    const tag = r.chip === 'yours' ? '<span class="chip chip-yours" aria-describedby="legend-yours">your number</span>' : chip(r.state);
    const note = r.note ? `<span class="ladder-note" data-note="${esc(r.note.key)}">${esc(r.note.text)}</span>` : '';
    return `<li class="ladder-row${r.chip === 'yours' ? ' ladder-yours' : ''}" data-row="${esc(r.id)}"><span class="ladder-label">${esc(r.label)}</span> <span class="ladder-value">${esc(r.text)}</span> ${tag}${note}</li>`;
  });
  const sources = L.rows
    .filter((r) => r.records.length)
    .map((r) => `<div class="ladder-src" data-src="${esc(r.id)}"><p class="ladder-src-label">${esc(r.label)}</p>${provLines(r.records, r.inputs || [])}</div>`);
  const missing = L.missing.map((m) => `<li data-missing="${esc(m.id)}"><span class="ladder-label">${esc(m.label)}</span> ${esc(m.text)}</li>`);
  return `<h4 class="ladder-title">${esc(L.title.text)}</h4>
<ol class="ladder-rows">${rows.join('')}</ol>
<p class="paid-context" data-line="${esc(L.context.key)}">${esc(L.context.text)}</p>
<div class="ladder-prov">${sources.join('')}</div>${missing.length ? `\n<ul class="ladder-missing">${missing.join('')}</ul>` : ''}`;
}

function paidInvalid(text) {
  return Boolean(text && text.trim() && !safeParsePaid(text).valid);
}

function paidControls(s) {
  const c = app.current;
  const parts = paidParts(s);
  app.paidShown = parts.result;
  return `<section class="paid" aria-labelledby="paid-label">
<label id="paid-label" class="paid-label" for="paid">${esc(say('n2.field_label'))}</label>
<p id="paid-hint" class="paid-hint">${esc(paidHint(s))}</p>
<div class="paid-field"><span class="paid-cur" aria-hidden="true">$</span><input id="paid" class="paid-input" type="text" inputmode="decimal" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="24" aria-describedby="paid-hint paid-result" aria-invalid="${paidInvalid(c.paid) ? 'true' : 'false'}" value="${esc(c.paid || '')}"></div>
<div id="paid-result" class="paid-result" aria-live="polite" aria-atomic="true">${app.paidShown}</div>
<div id="ladder" class="ladder">${parts.ladder}</div>
</section>`;
}

function renderPaid() {
  const c = app.current;
  const box = $('paid-result');
  if (!c || !box || !c.summary) return;
  const parts = paidParts(c.summary);
  box.removeAttribute('aria-busy');
  // A live region: writing the same words again would read them out again.
  if (parts.result !== app.paidShown) {
    box.innerHTML = parts.result;
    app.paidShown = parts.result;
  }
  const ladder = $('ladder');
  if (ladder && ladder.innerHTML !== parts.ladder) ladder.innerHTML = parts.ladder;
  syncOthers();
  const input = $('paid');
  if (input) input.setAttribute('aria-invalid', paidInvalid(c.paid) ? 'true' : 'false');
}

// ---- Other strengths, forms and brands (J17, decision 86): siblings() of the product, the list the
// drug pages give, as links to their cards. Closed after the quantity, so the figures keep the
// first screen. Up to SIBLING_LIMIT - 1, in siblings() order, as on the drug pages.

/** A product's one NADAC unit, or null when its NDCs are priced in more than one. */
function oneUnit(product) {
  const u = product.rows.length ? product.rows[0].unit : null;
  return u && product.rows.every((r) => r.unit === u) ? u : null;
}

/**
 * Where a link to another strength goes: its card at the quantity the reader set, when it is priced
 * in the same unit as this card; otherwise its card at its own start. A starting quantity is not
 * carried: the other card has its own (decision 86). An amount the reader typed is never carried:
 * it was quoted for this product, not that one (decision 89, owner call 86.3 changed).
 */
function otherHash(other, s) {
  const c = app.current;
  const keep = s.quantity.start === 'reader' && s.unit !== null && oneUnit(other) === s.unit;
  return keep ? hashFor(other.name, c.qty) : hashFor(other.name);
}

function othersHtml(product, s) {
  const all = siblings(product, app.products);
  if (!all.length) return '';
  const shown = all.slice(0, SIBLING_LIMIT - 1);
  const more = all.length - shown.length;
  const keeps = s.unit ? ` ${say('others.keeps', { unit_word: s.unit_words.word })}` : '';
  return `<details id="others" class="others"><summary>${esc(say('others.summary', { n: formatCount(all.length) }))}</summary>
<p class="others-intro">${esc(say('others.intro'))}${esc(keeps)}</p>
<ul class="others-list">${shown.map((o) => `<li><a href="${esc(otherHash(o, s))}" data-other="${esc(o.name)}">${esc(o.name)}</a></li>`).join('')}</ul>${
    more > 0 ? `
<p class="others-more">${esc(say('others.more', { n: formatCount(more) }))}</p>` : ''
  }
</details>`;
}

/** The links follow the quantity as it changes, without closing the list. */
function syncOthers() {
  const s = app.current && app.current.summary;
  if (!s) return;
  for (const a of document.querySelectorAll('#others a[data-other]')) {
    const other = app.byName.get(a.dataset.other);
    if (other) a.setAttribute('href', otherHash(other, s));
  }
}

// ---- What to ask (askAtCounter() in src/core/counter.js, decision 85): on every card, with or
// without an amount. The copied or shared text names the drug, the quantity and the NADAC file's
// date; it never carries the reader's amount or the page's address, which may hold it.

function askHtml(s, g, product) {
  if (!app.insulinNames) app.insulinNames = insulinNames(app.products);
  const a = askAtCounter(s, g, { insulin: isInsulin(product, app.insulinNames) });
  app.current.askCopy = a.copy;
  const share = typeof navigator.share === 'function' ? `<button type="button" id="ask-share" class="ask-button">${esc(say('n2.share'))}</button>` : '';
  return `<section id="ask" class="ask" aria-labelledby="ask-h">
<h3 id="ask-h" class="ask-title">${esc(a.heading)}</h3>
<p class="ask-context">${esc(a.context.text)}</p>
<ol class="ask-list">${a.questions.map((q) => `<li data-q="${esc(q.key)}">${esc(q.text)}</li>`).join('')}</ol>
<p class="ask-note">${esc(a.not_advice.text)}</p>
<div class="ask-actions"><button type="button" id="ask-copy" class="ask-button">${esc(say('n2.copy'))}</button>${share}</div>
<p id="ask-status" class="ask-status" role="status"></p>
</section>`;
}

/** The older way to copy, for a browser with no navigator.clipboard or one that refuses it. */
function copyByCommand(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.className = 'copy-buffer';
  const back = document.activeElement;
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy') === true;
  } catch {
    ok = false;
  }
  area.remove();
  if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
  return ok;
}

/**
 * Every copy button's one path (N2's questions and N8's citations): the Clipboard API, then the
 * older way when the browser has none or refuses it. Resolves to whether the text was copied.
 */
async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused (no permission, or the page lost focus): the older way may still work.
  }
  return copyByCommand(text);
}

async function copyQuestions() {
  const c = app.current;
  if (!c || !c.askCopy) return;
  const ok = await copyText(c.askCopy);
  const box = $('ask-status');
  if (box) box.textContent = say(ok ? 'n2.copied' : 'n2.copy_failed');
}

async function shareQuestions() {
  const c = app.current;
  if (!c || !c.askCopy || typeof navigator.share !== 'function') return;
  try {
    await navigator.share({ title: say('n2.heading'), text: c.askCopy });
  } catch {
    // The reader closed the share sheet, or the browser refused: nothing to say.
  }
}

// ---------------------------------------------------------------------------------------------
// Use this number (N8, decision 87): the card's figures as sentences to quote, what they show and
// do not show, a dated link and three citations, each with a copy button, and plain links to the
// government's own records. Built by core's citeNumber() when the block opens; the links are only
// links, and nothing here is requested or sent.

/** data-copy → the cite.copy (and cite.copied) alternative, in the order the block shows them. */
const CITE_COPY = Object.freeze(['quote', 'link', 'footnote', 'apa', 'bibtex']);

function citeCopyButton(which) {
  return `<div class="ask-actions"><button type="button" class="ask-button cite-copy" data-copy="${esc(which)}">${esc(say('cite.copy', undefined, CITE_COPY.indexOf(which)))}</button></div>`;
}

function strongHtml(text) {
  return strongParts(text)
    .map((p) => (p.strong ? `<strong>${esc(p.text)}</strong>` : esc(p.text)))
    .join('');
}

function citeHtml(x) {
  const [linkLabel, footLabel, apaLabel, bibLabel] = choices('cite.label');
  const checks = x.checks
    .map((c) => {
      const href = safeHref(c.href);
      const a = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(c.text)}</a>` : esc(c.text);
      return `<li data-check="${esc(c.kind)}">${a}<p class="cite-says">${esc(c.says)}</p></li>`;
    })
    .join('');
  return `<p class="cite-intro">${esc(x.intro)}</p>
<h4>${esc(say('cite.h.quote'))}</h4>
<div id="cite-quote" class="cite-quote">${x.quote.lines.map((l) => `<p data-key="${esc(l.key)}">${esc(l.text)}</p>`).join('')}</div>
${citeCopyButton('quote')}
<h4>${esc(say('cite.h.can'))}</h4>
<ul class="cite-list cite-can">${x.can.map((l) => `<li data-key="${esc(l.key)}">${esc(l.text)}</li>`).join('')}</ul>
<h4>${esc(say('cite.h.cannot'))}</h4>
<p>${esc(say('cite.cannot.intro'))}</p>
<ul class="cite-list cite-cannot">${x.cannot.map((l) => `<li data-key="${esc(l.key)}">${strongHtml(l.text)}</li>`).join('')}</ul>
<h4>${esc(say('cite.h.cite'))}</h4>
<h5>${esc(linkLabel)}</h5>
<p id="cite-link" class="cite-text mono">${esc(x.link.url)}</p>
<p>${esc(x.link.note)}</p>
${citeCopyButton('link')}
<h5>${esc(footLabel)}</h5>
<p id="cite-footnote" class="cite-text">${esc(x.footnote)}</p>
${citeCopyButton('footnote')}
<h5>${esc(apaLabel)}</h5>
<p id="cite-apa" class="cite-text">${esc(x.apa)}</p>
${citeCopyButton('apa')}
<h5>${esc(bibLabel)}</h5>
<pre id="cite-bibtex" class="cite-text cite-bibtex">${esc(x.bibtex)}</pre>
${citeCopyButton('bibtex')}
<p id="cite-status" class="ask-status" role="status"></p>
<h4>${esc(say('cite.h.check'))}</h4>
<p>${esc(say('cite.check.intro'))}</p>
<ul class="cite-list cite-checks">${checks}</ul>
<p><a href="${esc(siteHref('methodology.html#use-this-number'))}">${esc(say('cite.method'))}</a></p>`;
}

/** Builds "Use this number" for the current figures, if it does not already show them. */
function fillCite() {
  const c = app.current;
  const body = $('cite-body');
  if (!c || !c.summary || !body || app.citeFor === c.summary) return;
  try {
    const x = citeNumber(c.summary, { build_id: app.build && app.build.build_id, page_url: pageUrl(c.product.name) });
    body.innerHTML = citeHtml(x);
    app.citeCopy = { quote: x.quote.text, link: x.link.url, footnote: x.footnote, apa: x.apa, bibtex: x.bibtex };
  } catch {
    // A figure core cannot word costs this block only: the card keeps every figure and its sources.
    body.innerHTML = `<p>${esc(say('cite.fallback'))}</p>`;
    app.citeCopy = null;
  }
  app.citeFor = c.summary;
}

async function copyCite(which) {
  const i = CITE_COPY.indexOf(which);
  const text = app.citeCopy && app.citeCopy[which];
  if (i < 0 || !text) return;
  const ok = await copyText(text);
  const box = $('cite-status');
  if (box) box.textContent = ok ? say('cite.copied', undefined, i) : say('cite.copy_failed');
}

/**
 * A dated link's &asof= (decision 87), right after the figures, so the first figure, the Medicare
 * figure and "Medicare's price is not your price." keep the first screen (decision 89, BLL-2;
 * cite.asof.* say "the figures above"): whether this page holds
 * the NADAC file it names, and when not, both dates, "We don't know yet what this file said." and
 * that file's record on data.medicaid.gov. Never an old figure worked out.
 */
function asofHtml(s) {
  const raw = app.current && app.current.asofRaw;
  if (!raw) return '';
  let v = null;
  try {
    v = asofView(s, raw);
  } catch {
    v = null;
  }
  if (!v) return '';
  const href = v.link && safeHref(v.link.href);
  const link = href ? `<p><a href="${esc(href)}" target="_blank" rel="noopener">${esc(v.link.text)}</a></p>` : '';
  return `<div id="asof" class="asof" role="note" data-kind="${esc(v.kind)}">${v.lines.map((l) => `<p>${esc(l.text)}</p>`).join('')}${link}</div>`;
}

/** The reader set a quantity: the dated link's notice spoke of the figures it cited, so it goes. */
function dropAsof() {
  const c = app.current;
  if (!c || (!c.asof && !c.asofRaw)) return;
  c.asof = null;
  c.asofRaw = null;
  const box = $('asof');
  if (box) box.remove();
}

/** The reader typed in "What were you charged?": update the result and the address once typing pauses. */
function setPaid(text) {
  if (!app.current) return;
  app.current.paid = String(text);
  app.current.paidNote = null;
  clearTimeout(app.paidTimer);
  app.paidTimer = setTimeout(() => {
    if (!app.current) return;
    renderPaid();
    replaceHash(currentHash());
  }, 250);
}

/**
 * The address's &paid=, checked before it is used: a usable amount fills the box as "12.50"; any
 * other value is dropped (from the box and the address), and the card says why without
 * repeating it.
 */
function paidFromHash(raw) {
  if (raw === null || raw === undefined || raw === '') return { paid: '', note: null };
  const p = safeParsePaid(raw);
  if (p.valid) return { paid: p.value.toFixed(2), note: null };
  return { paid: '', note: `The amount in this link was not used. ${p.problem}` };
}

/**
 * The product's page on the website, by the same siteSlugs() rule tools/site.mjs builds the pages
 * with, or null if the names cannot be given slugs (then the site build would have failed too).
 */
function pageUrl(name) {
  if (app.slugs === null) {
    try {
      app.slugs = siteSlugs(app.products.map((p) => p.name));
    } catch {
      app.slugs = new Map();
    }
  }
  const slug = app.slugs.get(name);
  return slug ? `${SITE_URL}drug/${slug}/` : null;
}

function headHtml(s) {
  const n = s.counts.rows;
  const word = s.unit ? s.unit_words.word : s.units.map((u) => unitWords(u).word).join(' or ');
  const sub = n === 1 ? say('card.subtitle.one', { unit_word: word }) : say('card.subtitle', { n_ndc: formatCount(n), unit_word: word });
  const example = app.current && app.current.example ? ` <span class="tag">${esc(say('tag.example'))}</span>` : '';
  return `<header class="card-head">
<p class="card-kicker"><span class="mono">${esc(sub)}</span>${example}</p>
<h2 id="card-title" class="card-title" tabindex="-1">${esc(s.name)}</h2>
</header>`;
}

/** Moves focus to the card's heading; the page scrolls to the card unless `scroll` is false. */
function focusTitle({ scroll = true } = {}) {
  const h = $('card-title');
  if (!h) return;
  h.focus({ preventScroll: true });
  if (scroll) $('card').scrollIntoView({ block: 'start' });
}

function writeStatus(text) {
  const st = $('card-status');
  if (st && st.textContent !== text) st.textContent = text;
}

/**
 * Before the card shows something else: nothing still queued for the last one may be read out
 * over the new heading, and what was said about it must not stay to be found by reading on.
 */
function dropAnnouncements() {
  clearTimeout(app.announce);
  clearTimeout(app.paidTimer);
  app.listPending = null;
  writeStatus('');
}

/** The card shows something now: a card, a message, or (screen 'list') the list screen, which print styles by. */
function markCardShown(screen = null) {
  const card = $('card');
  card.classList.remove('card-pending');
  card.setAttribute('aria-busy', 'false');
  app.shown = true;
  const root = document.documentElement;
  if (screen) root.dataset.screen = screen;
  else delete root.dataset.screen;
  if (screen !== 'list') app.listView = null;
  syncListLink();
}

/** Builds the panel for the current figures, if it does not already show them. */
function fillPanel() {
  const c = app.current;
  const body = $('panel-body');
  if (!c || !c.summary || !body || app.panelFor === c.summary) return;
  const open = [...body.querySelectorAll('details[open]')].map((d) => d.dataset.key);
  body.innerHTML = panelHtml(c.summary, referencePack(c.summary));
  for (const d of body.querySelectorAll('details')) if (open.includes(d.dataset.key)) d.open = true;
  app.panelFor = c.summary;
}

/** Open the panel at one NDC, for the "Your NDC" line and a #ndc- anchor. */
function revealNdc(ndc) {
  const panel = $('panel');
  if (!panel) return;
  fillPanel();
  panel.open = true;
  const item = $(`ndc-${ndc}`);
  if (!item) return;
  item.querySelector('details').open = true;
  item.scrollIntoView();
  item.querySelector('summary').focus({ preventScroll: true });
}

/**
 * What the address's &ndc= says about this product, or null with none. It is untrusted text: only
 * a real NDC of this product, or of another package of the same labeler and product, stays. Anything
 * else is dropped with a sentence (note) that shows at most clipText() of it.
 */
function linkNdc(raw, product) {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const ndc = normalizeNdc(raw);
  const dropped = (note) => ({ ndc: null, row: null, others: [], note });
  if (!ndc) return dropped(`The NDC in this link, “${clipText(raw.trim())}”, could not be read, so it was left out.`);
  const row = product.rows.find((r) => r.ndc === ndc);
  if (row) return { ndc, row, others: [], note: null };
  const others = product.rows.filter((r) => r.ndc.slice(0, 9) === ndc.slice(0, 9));
  if (others.length) return { ndc, row: null, others, note: null };
  return dropped(`NDC ${showNdc(ndc)} in this link is not a package of this drug, so it was left out.`);
}

function packageLines(row) {
  const id = row.identity;
  const words = id ? [id.labeler, id.package_description].filter(Boolean).join(' · ') : '';
  return `${words ? `<p>${esc(words)}</p>` : ''}<p>${nadacLine(row)}</p>`;
}

/**
 * The NDC the reader came with, right after the figures for the product as a whole. Above them
 * (decision 54) it pushed "Medicare's price is not your price." below a 360×780 screen on the
 * showcase (805 px); it moved as a dated link's note did (decisions 89 and 90).
 */
function yourNdcHtml(entered) {
  if (!entered) return '';
  if (entered.note) return `<p id="your-ndc" class="your-ndc">${esc(entered.note)}</p>`;
  const title = `<p class="your-ndc-title"><span class="k">Your NDC:</span> <span class="mono">${esc(showNdc(entered.ndc))}</span></p>`;
  if (entered.row) {
    return `<div id="your-ndc" class="your-ndc">${title}${packageLines(entered.row)}<button type="button" class="your-ndc-more" data-ndc="${esc(entered.ndc)}">Show this NDC in Sources and method</button></div>`;
  }
  const [nearest] = entered.others;
  const more = entered.others.length - 1;
  return `<div id="your-ndc" class="your-ndc">${title}<p>This NDC is not in the NADAC file. NADAC prices each NDC separately, and it lists this labeler’s same product in a different package. This price is for that package, not yours:</p><p class="mono">NDC ${esc(showNdc(nearest.ndc))}</p>${packageLines(nearest)}${
    more ? `<p>${esc(formatCount(more))} more of this labeler’s package${more === 1 ? ' is' : 's are'} in Sources and method.</p>` : ''
  }<button type="button" class="your-ndc-more" data-ndc="${esc(nearest.ndc)}">Show that NDC in Sources and method</button></div>`;
}

// ---------------------------------------------------------------------------------------------
// Help paying for this (N6, decision 79): official routes only, in a closed block after the figures.
// No income field, no checker, no result: the routes, their published limits with the year, and
// the links. Every link is checked against core's host list, and a phone number becomes a tel:
// link only as core gives it (read on the route's own page).

function helpLink(url, text) {
  const href = isHelpHost(url) ? safeHref(url) : null;
  return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
}

function telLink(tel, text) {
  return /^(?:\+1\d{10}|\d{3})$/.test(String(tel)) ? `<a class="tel" href="tel:${esc(tel)}">${esc(text)}</a>` : esc(text);
}

/** "stale" beside a year that has passed (chip.stale); the figure stays shown. */
function helpStaleChip(stale) {
  return stale ? ' <span class="chip chip-stale" aria-describedby="legend-stale">stale</span>' : '';
}

function helpTableHtml(t) {
  const records = t.rows.flatMap((r) => r.cells.map((c) => c.record));
  const head = t.cols.map((c) => `<th scope="col">${esc(c.label)}${helpStaleChip(c.stale)}</th>`).join('');
  const rows = t.rows.map((r) => `<tr><th scope="row">${esc(r.label)}</th>${r.cells.map((c) => `<td class="mono" data-help="${esc(c.id)}">${esc(c.text)}</td>`).join('')}</tr>`).join('');
  return `<table class="help-table"><caption>${esc(t.caption)} ${chip(t.state)}${helpStaleChip(t.stale)}</caption><thead><tr><td></td>${head}</tr></thead><tbody>${rows}</tbody></table>${provLines(records)}`;
}

function helpRouteHtml(r) {
  const notes = r.notes.map((n) => (n === NOT_YOUR_PRICE ? notYoursHtml() : `<p class="why">${esc(n)}</p>`)).join('');
  const phones = r.phones
    .map((p) => `<p class="help-phone">${esc(p.lead)} ${telLink(p.tel, p.number)}${p.tty ? `, TTY ${telLink(p.ttyTel, p.tty)}` : ''}.</p>`)
    .join('');
  const links = r.links.map((l) => `<li>${helpLink(l.url, l.text)}</li>`).join('');
  return `<section class="help-route" data-route="${esc(r.id)}">
<h4>${esc(r.name)}</h4>
${r.lines.map((l) => `<p>${esc(l)}</p>`).join('')}${r.table ? helpTableHtml(r.table) : ''}${notes}${phones}
<ul class="help-links">${links}</ul>
</section>`;
}

/** The insulin line (outside the closed block), its figure's state and source, and the Medicare line. */
function helpInsulinHtml(v) {
  return `<p class="help-insulin" data-help="insulin_35">${esc(v.text)} ${chip(v.record.state)}${helpStaleChip(v.stale)}</p>
${notYoursHtml()}${provLines([v.record])}`;
}

function helpHtml(product) {
  const v = helpView(app.today);
  // The FDA names the data classes as an insulin, worked out the first time a card needs them, for a
  // product FDA lists with no class (help.js isInsulin; review C6).
  if (!app.insulinNames) app.insulinNames = insulinNames(app.products);
  return `<div id="help" class="help">
${isInsulin(product, app.insulinNames) ? helpInsulinHtml(insulinView(app.today)) : ''}<details id="help-panel" class="help-panel"><summary>${esc(v.summary)}</summary><div class="help-body">
<p class="help-intro">${esc(v.intro)}</p>
${v.routes.map(helpRouteHtml).join('\n')}
</div></details>
</div>`;
}

/**
 * summarizeProduct()'s options on the card: the reader's own calendar date for the negotiated
 * price (decision 81: a price starts at the reader's midnight, not UTC's), the fee table
 * for F4, the sources for the years its sentences name, and whether the reader set the quantity
 * (typed it, or tapped a chip), which decides the quantity's words (qty.kicker.*, qty.phrase).
 */
function cardOpts(set) {
  return { partDContext: app.partDContext, fees: app.doc.medicaid_dispensing_fees, sources: app.doc.sources, totals: app.doc.part_d_totals, date: app.priceDay, set: Boolean(set) };
}

function summaryFor(product, qty, set) {
  return summarizeProduct(product.rows, qty === '' ? undefined : qty, cardOpts(set));
}

function renderCard({ focus = false, scroll = true } = {}) {
  const card = $('card');
  const { product, qty } = app.current;
  const s = summaryFor(product, qty, app.current.set);
  app.current.summary = s;
  app.current.generic = genericFor(product, s, qty);
  const f = figuresHtml(s);
  const share = pageUrl(product.name);
  dropAnnouncements();
  card.innerHTML = `${headHtml(s)}
${genericHtml(app.current.generic, genericQty(s, qty))}
<div id="figures" class="figures">${f.html}</div>
${yourNdcHtml(app.current.ndc)}
${asofHtml(s)}
${qtyControls(s, qty)}
${othersHtml(product, s)}
<p class="list-add-card"><button type="button" id="list-add-card" class="ask-button">${esc(say('list.add'))}</button></p>
${paidControls(s)}
${askHtml(s, app.current.generic, product)}
<div id="after" class="after">${f.after}</div>
${helpHtml(product)}
<div class="card-foot">
${share ? `<a id="share" class="share" href="${esc(share)}" target="_blank" rel="noopener">Shareable page</a>\n` : ''}<a id="report" class="report" href="${esc(f.report)}" target="_blank" rel="noopener" aria-describedby="report-note">Wrong? Tell us</a>
<p id="report-note" class="report-note">${esc(say('report.note'))}</p>
<details id="cite" class="cite"><summary>${esc(say('cite.summary'))}</summary><div id="cite-body" class="cite-body"></div></details>
<details id="panel" class="panel"><summary>Sources and method</summary><div id="panel-body" class="panel-body"></div></details>
</div>`;
  app.panelFor = null;
  app.citeFor = null;
  app.citeCopy = null;
  syncQtyField(qty, quantityFault(s, qty));
  placeGenericAsk();
  markCardShown();
  // The default card is the home page's example: the page keeps its own title (app.title), so the
  // home page is not titled after one drug (SITE-03, decision 97). A card the address names is.
  document.title = app.current && app.current.example ? say('app.title') : `${s.name}: OpenBill`;
  if (focus) focusTitle({ scroll });
}

/** Re-render the figures for a new quantity, keeping the quantity box as it is. */
function renderFigures() {
  const { product, qty } = app.current;
  const s = summaryFor(product, qty, app.current.set);
  app.current.summary = s;
  app.current.generic = genericFor(product, s, qty);
  const f = figuresHtml(s);
  const fault = quantityFault(s, qty);
  $('generic').outerHTML = genericHtml(app.current.generic, genericQty(s, qty));
  $('figures').innerHTML = f.html;
  $('ask').outerHTML = askHtml(s, app.current.generic, product);
  $('after').innerHTML = f.after;
  placeGenericAsk();
  syncOthers();
  // A closed panel is built when it opens: writing it here cost more than the figures themselves
  // on a product with many NDCs.
  if ($('panel').open) fillPanel();
  if ($('cite').open) fillCite();
  $('report').setAttribute('href', f.report);
  for (const b of document.querySelectorAll('.qty-chip')) b.setAttribute('aria-pressed', b.dataset.qty === qty ? 'true' : 'false');
  // The quantity's own note and the paid box's hint follow the quantity's words.
  const noteBox = $('qty-note-box');
  if (noteBox) noteBox.innerHTML = qtyNoteHtml(s);
  const hint = $('paid-hint');
  if (hint) hint.textContent = paidHint(s);
  const field = document.querySelector('.qty-field');
  if (field) field.classList.toggle('qty-field-quiet', qtyChips(s).includes(qty));
  syncQtyField(qty, fault);
  // Say what changed, once typing pauses (WCAG 4.1.3: status messages). The paid result is a live
  // region too, so it waits for the same pause; until then it is marked as out of date.
  const paidBox = $('paid-result');
  if (paidBox && paidParts(s).result !== app.paidShown) paidBox.setAttribute('aria-busy', 'true');
  clearTimeout(app.announce);
  const text = statusText(s, f.refPack, fault);
  app.announce = setTimeout(() => {
    renderPaid();
    writeStatus(text);
  }, 500);
}

function renderMessage(title, html) {
  const card = $('card');
  dropAnnouncements();
  card.innerHTML = `<header class="card-head"><h2 id="card-title" class="card-title" tabindex="-1">${esc(title)}</h2></header>
<div class="card-message">${html}</div>`;
  markCardShown();
  document.title = `${title}: OpenBill`;
}

function defaultCardLink(words) {
  return `<a href="${esc(hashFor(app.build.default.drug, app.build.default.qty))}">${esc(words)} ${esc(app.build.default.drug)}</a>`;
}

/**
 * A link's unknown name goes in the search box, unless the reader is typing there.
 * @returns {boolean} whether it did
 */
function prefillSearch(text) {
  const input = $('q');
  const typed = input.value.trim() !== '' && (!app.index || document.activeElement === input);
  if (typed && input.value !== app.missQuery) return false;
  input.value = String(text);
  app.missQuery = input.value;
  // Before the index exists start() runs it, and the reader, who typed nothing, is told nothing.
  if (app.index) runSearch(input.value);
  return true;
}

function routeHash(focus, scroll) {
  let h = readHash();
  if (h.kind === 'anchor') {
    const skipTarget = h.anchor === 'card';
    if (app.shown) {
      // Not addressed to this page's state: the card or message stays, and the address goes back to
      // naming it, so a reload or a shared link still opens the same thing.
      const named = app.current ? currentHash() : app.shownHash;
      if (named) replaceHash(named);
      if (skipTarget) focusTitle();
      const entry = /^ndc-(\d{11})$/.exec(h.anchor || '');
      if (entry && app.current && app.current.product.ndcs.includes(entry[1])) revealNdc(entry[1]);
      return;
    }
    h = defaultRoute();
    // Opening at #card, as after a reload: land where the skip link would, unless the reader has
    // already gone somewhere.
    if (skipTarget && document.activeElement === document.body) focus = true;
  }
  app.shownHash = location.hash;
  if (h.kind === 'list') {
    routeList(h, focus, scroll);
    return;
  }
  if (h.kind === 'add') {
    routeAdd(h, focus, scroll);
    return;
  }
  if (h.kind === 'bad') {
    app.current = null;
    renderMessage('That link does not name a drug', `<p>${esc(h.problem)}</p><p>${defaultCardLink('Open')} or search above.</p>`);
    if (focus) focusTitle({ scroll });
    return;
  }
  const product = findProduct(h.drug);
  if (!product) {
    app.current = null;
    const filled = prefillSearch(h.drug);
    renderMessage(
      'No drug by that name',
      `<p>${esc(say('link.missing_name', { nadac_asof: app.doc.sources.nadac.as_of_date, name: clipText(h.drug) }))}</p><p>${filled ? 'That name is in the search box above' : 'Search for it above'}, or ${defaultCardLink('open')}.</p>`,
    );
    if (focus) focusTitle({ scroll });
    return;
  }
  // "No drug by that name" was about the link, and a real card is showing now.
  app.missQuery = null;
  let qty = h.qty;
  if (qty === null || qty === undefined) {
    const dq = summaryWithoutQty(product).default_quantity;
    qty = String(dq.qty);
  }
  qty = qty.trim();
  const paid = paidFromHash(h.paid);
  const entered = linkNdc(h.ndc, product);
  const ndc = entered && entered.ndc;
  // A dated link's &asof= (decision 87): a date stays in the address; anything else is dropped, and
  // the notice says so.
  const asofRaw = typeof h.asof === 'string' && h.asof.trim() !== '' ? h.asof.trim() : null;
  const asof = asofRaw && isIsoDate(asofRaw) ? asofRaw : null;
  // A link's unusable &paid=, &ndc= or &asof= is dropped from the address as well as the box, and a
  // name or an NDC spelled another way (or with no drug= before it) is written the way the page writes it.
  if (paid.note || h.drug !== product.name || h.bare || (typeof h.ndc === 'string' && h.ndc !== ndc) || (typeof h.asof === 'string' && h.asof !== (asof || ''))) {
    replaceHash(hashFor(product.name, h.qty, paid.paid, ndc, asof));
  }
  const held = app.current && app.current.product === product ? app.current.ndc : null;
  const sameAsof = app.current && (app.current.asofRaw || null) === asofRaw;
  if (app.current && app.current.product === product && $('qty') && sameAsof && ((held && held.ndc) || null) === (ndc || null) && !(entered && entered.note) && !(held && held.note)) {
    const input = $('qty');
    const box = $('paid');
    // The boxes follow the address wherever the focus is, so a box never disagrees with the figures
    // beside it; one that already says the same is not written, and keeps its caret. The exception is
    // a box the reader has just emptied, or filled with what is not a number: a browser whose
    // replaceState failed reaches here from that typing, and an address with no quantity must not
    // fill it again (decision 56).
    if (h.qty !== null || document.activeElement !== input || input.value !== '') {
      app.current.qty = qty;
      if (!boxSays(input.value, qty)) input.value = qtyBoxValue(qty);
    }
    if (box && paidForHash(app.current.paid) !== paid.paid) {
      app.current.paid = paid.paid;
      box.value = paid.paid;
    }
    app.current.paidNote = paid.note;
    renderFigures();
    // Back, Forward or a followed link to this drug at another quantity. Someone in the card's own
    // boxes stays there.
    if (focus && document.activeElement !== input && document.activeElement !== box) focusTitle({ scroll });
    return;
  }
  // A quantity carried from another strength's card (J17) is one the reader set there: once.
  const carried = Boolean(app.setNext && app.setNext.name === product.name && app.setNext.qty === qty && h.qty !== null);
  app.setNext = null;
  app.current = { product, qty, paid: paid.paid, paidNote: paid.note, ndc: entered, asof, asofRaw, summary: null, set: carried, example: Boolean(h.example) };
  renderCard({ focus, scroll });
}

/**
 * The reader's day, read again at every address (decision 99): a tab can stay open past midnight,
 * and past 1 January, when another negotiated price is in force. On a new day the summaries worked
 * out for the old one go, and the card is drawn whole.
 */
function readClock() {
  const now = new Date();
  const [today, priceDay] = [isoDate(now), localIsoDate(now)];
  if (today === app.today && priceDay === app.priceDay) return;
  app.today = today;
  app.priceDay = priceDay;
  app.cache.clear();
  app.listCache.clear();
  app.current = null;
}

function renderFromHash({ focus = false, scroll = true } = {}) {
  readClock();
  // An address is untrusted text. If the core ever threw on one, that must cost only this card:
  // the search box and the other cards still work, and the reader gets a sentence, not an error.
  try {
    routeHash(focus, scroll);
  } catch {
    app.current = null;
    renderMessage('That link could not be opened', `<p>Something in the address after # could not be read.</p><p>${defaultCardLink('Open')} or search above.</p>`);
    if (focus) focusTitle({ scroll });
  }
}

function summaryWithoutQty(product) {
  let s = app.cache.get(product.name);
  if (!s) {
    s = summarizeProduct(product.rows, undefined, cardOpts(false));
    app.cache.set(product.name, s);
  }
  return s;
}

/** A brand result's second line (N1): its card's generic figure at the quantity the card opens with, or null. */
function resultGeneric(product) {
  if (!app.genericCache.has(product.name)) app.genericCache.set(product.name, startingGeneric(product.rows));
  return app.genericCache.get(product.name);
}

/** A search result's price: the total its card opens with, then the per-unit prices (startingPrice, J11). */
function resultPrices(product) {
  let p = app.priceCache.get(product.name);
  if (!p) {
    p = startingPrice(product.rows);
    app.priceCache.set(product.name, p);
  }
  return p;
}

function setQty(qty) {
  if (!app.current) return;
  app.current.qty = String(qty).trim();
  // Typed or tapped: from now on the card speaks of "the 60 tablets you set" (qty.kicker.reader).
  app.current.set = true;
  dropAsof();
  if (replaceHash(currentHash())) renderFigures();
}

function openProduct(name, { qty, ndc } = {}) {
  const product = app.byName.get(name);
  if (!product) return;
  const q = qty === undefined ? String(summaryWithoutQty(product).default_quantity.qty) : String(qty);
  const hash = hashFor(name, q, '', ndc);
  clearResults();
  if (location.hash === hash) {
    app.current = null;
    renderFromHash({ focus: true });
  } else {
    location.hash = hash;
  }
}

// ---------------------------------------------------------------------------------------------
// My list (N3, decision 88): the reader's medicines on one screen and one printed sheet. The list
// lives only in the page's address (#list=…, src/core/list.js); app.list holds what the address
// last named, so "My list (n)" can lead back to it from a card. Nothing is stored or sent, and the
// amounts are the cards' quantities: every one goes through quantityProblem() in summarizeProduct().

/** A row's amount as the address keeps it: what was typed, or null for the card's starting amount. */
function listQty(qty) {
  const q = qty === null || qty === undefined ? '' : String(qty).trim();
  return q === '' || q === QTY_UNREADABLE || q.length > QTY_MAX_CHARS ? null : q;
}

function listEntries(entries) {
  return entries.map((e) => ({ name: e.name, qty: listQty(e.qty) }));
}

/** Names the list in the address without a new history entry, so Back still leaves the list screen. */
function setListAddress(entries) {
  const hash = listHash(listEntries(entries));
  if (location.hash !== hash) replaceHash(hash);
  app.shownHash = hash;
}

/**
 * A row's figures at an amount: as its card computes them, kept for the screen's next change. `set`
 * is true for an amount of the reader's own (listView(), decision 90), as a card's typed quantity.
 */
function listSummary(product, qty, set = false) {
  if (qty === undefined) return summaryWithoutQty(product);
  const key = `${product.name}\u0000${qty}\u0000${set ? 1 : 0}`;
  let s = app.listCache.get(key);
  if (!s) {
    s = summarizeProduct(product.rows, qty, cardOpts(set));
    if (app.listCache.size >= 200) app.listCache.clear();
    app.listCache.set(key, s);
  }
  return s;
}

function makeListView(entries) {
  return listView(entries, {
    find: (name) => findProduct(name) || null,
    summarize: listSummary,
    asOf: app.doc.sources.nadac.as_of_date,
    today: app.today,
    buildId: app.build.build_id,
  });
}

function stateLabel(state) {
  return STATE_INFO[state] ? STATE_INFO[state].label : String(state);
}

/** An amount box whose amount cannot be used: invalid, with the reason beside its figure. */
function listQtyFault(r) {
  return r.kind === 'drug' && !r.nadac.total && r.qty !== null && Boolean(quantityProblem(r.qty_text));
}

/** A row's two figures: the average invoice price with its chip and file date, Medicare's with its chip and year. */
function listFigsHtml(r) {
  const n = r.nadac;
  const m = r.medicare;
  const fresh = (f) => (f ? ` ${freshChip(f)}` : '');
  const nadac = `<p class="list-fig"><span class="list-fig-label">${esc(n.label)}</span> <span class="list-amount mono">${esc(n.text)}</span> ${chip(n.state)}${fresh(n.fresh)} <span class="list-when mono">${esc(n.when)}</span></p>${n.reason ? `<p class="why">${esc(n.reason)}</p>` : ''}`;
  const medicare = m.unknown
    ? `<p class="list-fig"><span class="list-fig-label">${esc(m.label)}</span> <span class="list-amount">${esc(m.text)}</span></p>`
    : `<p class="list-fig"><span class="list-fig-label">${esc(m.label)}</span> <span class="list-amount mono">${esc(m.text)}</span> ${chip(m.state)}${fresh(m.fresh)}</p>`;
  const placeholder = r.standin ? `<p class="why">${esc(r.standin.long)}</p>` : '';
  return nadac + medicare + placeholder;
}

function listRowHtml(r) {
  if (r.kind === 'gone') {
    const name = clipText(r.name);
    return `<li id="list-row-${r.i}" class="list-row list-row-gone">
<h3 class="list-name">${esc(name)}</h3>
<p class="list-gone">${esc(r.line.text)}</p>
<div class="list-row-actions"><button type="button" class="ask-button list-search" data-i="${r.i}" aria-label="${esc(say('list.gone.search.aria', { name }))}">${esc(say('list.gone.search'))}</button><button type="button" class="ask-button list-remove" data-i="${r.i}" aria-label="${esc(say('list.remove.aria', { name }))}">${esc(say('list.remove'))}</button></div>
</li>`;
  }
  const invalid = listQtyFault(r) ? ' aria-invalid="true"' : '';
  return `<li id="list-row-${r.i}" class="list-row">
<h3 class="list-name"><a id="list-link-${r.i}" href="${esc(r.href)}" data-name="${esc(r.name)}"${r.qty === null ? '' : ' data-set=""'}>${esc(r.name)}</a></h3>
<div class="list-qty"><label class="list-qty-label" for="list-qty-${r.i}">${esc(say('list.qty.label'))}</label><input id="list-qty-${r.i}" class="qty-input list-qty-input" type="number" inputmode="decimal" min="0.001" max="9999" step="any" data-i="${r.i}" value="${esc(qtyBoxValue(r.qty_text))}" aria-label="${esc(say('list.qty.aria', { name: r.name, unit_plural: r.unit_plural }))}"${invalid}><span class="qty-unit">${esc(r.unit_plural)}</span></div>
<div id="list-fig-${r.i}" class="list-figs">${listFigsHtml(r)}</div>
<div class="list-row-actions"><button type="button" class="ask-button list-remove" data-i="${r.i}" aria-label="${esc(say('list.remove.aria', { name: r.name }))}">${esc(say('list.remove'))}</button></div>
</li>`;
}

/**
 * The printed sheet (styles.css shows it only on paper): one table row per medicine with its amount,
 * both figures with their chips and dates, and two blank columns, "Cash price they quote" and "My
 * plan's copay", for the reader's pen. The page never asks for either.
 */
function listSheetHtml(v) {
  const cols = choices('list.sheet.cols');
  const blanks = '<td class="list-blank"></td><td class="list-blank"></td>';
  const rows = v.rows.map((r) => {
    if (r.kind === 'gone') return `<tr><th scope="row">${esc(clipText(r.name))}</th><td colspan="3">${esc(r.line.text)}</td>${blanks}</tr>`;
    const n = r.nadac;
    const m = r.medicare;
    // A stand-in amount says so on paper too, as the row on screen does (decision 89).
    const amount = `${esc(r.qty_phrase || `${r.qty_text} ${r.unit_plural}`)}${r.standin ? `<br><span class="why">${esc(r.standin.text)}</span>` : ''}`;
    // The file's date is the sheet's, in its sources and build line, not repeated on every row.
    const nadac = `<span class="mono">${esc(n.text)}</span> ${chip(n.state)}${n.reason ? `<br><span class="why">${esc(n.reason)}</span>` : ''}`;
    const medicare = m.unknown ? `${esc(m.label)}: ${esc(m.text)}` : `${esc(m.label)}: <span class="mono">${esc(m.text)}</span> ${chip(m.state)}`;
    return `<tr><th scope="row">${esc(r.name)}</th><td>${amount}</td><td>${nadac}</td><td>${medicare}</td>${blanks}</tr>`;
  });
  return `<div class="list-sheet"><table class="list-table"><thead><tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>
<p class="list-sheet-note">${esc(say('list.sheet.note'))}</p></div>`;
}

/** The one sum: average invoice prices only, with its chip, its label ("N of M medicines") and provenance. */
function listSumHtml(v) {
  const s = v.sum;
  const total = s.missing
    ? `<p class="why">${esc(s.text)}</p>`
    : `<p class="list-total"><span class="list-total-amount mono">${esc(s.text)}</span> ${chip(s.state)}</p>
<p class="list-sum-label">${esc(s.label)}</p>${s.left ? `\n<p class="why">${esc(s.left)}</p>` : ''}
${provLines(s.min === s.max ? [s.min] : [s.min, s.max], s.inputs)}`;
  return `<section class="list-sum" aria-labelledby="list-sum-h">
<h3 id="list-sum-h" class="list-sum-h">${esc(say('list.sum.h'))}</h3>
${total}
<p class="why">${esc(say('list.sum.only'))}</p>
</section>`;
}

function listFootHtml(v) {
  return `<section class="list-foot" aria-labelledby="list-sources-h">
<h3 id="list-sources-h" class="list-foot-h">${esc(say('list.sources.h'))}</h3>
<ul class="list-sources">${v.sources.map((l) => `<li>${esc(l.text)}</li>`).join('')}</ul>
${v.build ? `<p class="mono list-build">${esc(v.build)}</p>\n` : ''}<p class="list-honesty">${honestyLine('range')}</p>
</section>`;
}

/**
 * Below the rows, rebuilt with every change of amount: the sheet, "Medicare's price is not your
 * price." once when a Medicare figure is shown, the sum, the three actions and the sources.
 */
function listAfterHtml(v) {
  if (!v.m) return '';
  return `${listSheetHtml(v)}
${v.medicare ? notYoursHtml() : ''}
${listSumHtml(v)}
<div class="ask-actions list-actions"><button type="button" id="list-copy-link" class="ask-button">${esc(say('list.copy_link'))}</button><button type="button" id="list-copy-text" class="ask-button">${esc(say('list.copy_text'))}</button><button type="button" id="list-print" class="ask-button">${esc(say('list.print'))}</button></div>
<p id="list-copy-status" class="ask-status" role="status"></p>
${listFootHtml(v)}`;
}

function listBodyHtml(v) {
  const rows = v.m ? `<ol class="list-rows">${v.rows.map(listRowHtml).join('\n')}</ol>` : `<p class="list-empty">${esc(say('list.empty'))}</p>`;
  return `<p id="list-count" class="list-count">${esc(v.count)}</p>
${rows}
<div id="list-after" class="list-after">${listAfterHtml(v)}</div>`;
}

/** The list's own search box: each result adds its drug at its card's starting amount. */
function listAddHtml() {
  return `<div class="list-add">
<label id="list-q-label" class="search-label" for="list-q">${esc(say('list.add.label'))}</label>
<input id="list-q" class="search-input" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" maxlength="${QUERY_MAX_CHARS}" aria-describedby="list-add-hint list-add-status" aria-controls="list-results">
<p id="list-add-hint" class="hint list-add-hint">${esc(say('list.add.hint'))}</p>
<p id="list-add-status" class="search-status" aria-live="polite"></p>
<div id="list-add-help" class="search-help"></div>
<ul id="list-results" class="results" aria-labelledby="list-q-label"></ul>
</div>`;
}

/** "My list (n)" beside the search box: shown while the list has a medicine, current on the list screen. */
function syncListLink() {
  const a = $('my-list');
  if (!a) return;
  const n = app.list.length;
  a.hidden = n === 0;
  if (n === 0) return;
  const text = say('list.link', { n: formatCount(n) });
  if (a.textContent !== text) a.textContent = text;
  a.setAttribute('href', listHash(listEntries(app.list)));
  if (app.listView) a.setAttribute('aria-current', 'page');
  else a.removeAttribute('aria-current');
}

/** The list screen, in the card's place. Its title is "My list: OpenBill" and never names a drug. */
function renderList(entries, notes, { focus = false, scroll = true } = {}) {
  const card = $('card');
  dropAnnouncements();
  app.current = null;
  app.list = entries;
  const v = makeListView(entries);
  app.listView = v;
  card.innerHTML = `<header class="card-head"><h2 id="card-title" class="card-title" tabindex="-1">${esc(say('list.h1'))}</h2></header>
<p class="list-privacy">${esc(say('list.privacy'))}</p>
${notes.map((l) => `<p class="why list-note">${esc(l.text)}</p>`).join('\n')}
${listAddHtml()}
<div id="list-body" class="list-body">${listBodyHtml(v)}</div>`;
  markCardShown('list');
  document.title = `${say('list.h1')}: OpenBill`;
  if (focus) focusTitle({ scroll });
}

/** After an addition or a removal: the rows, the sum and the sheet again; the search box stays as it is. */
function renderListBody() {
  const v = makeListView(app.list);
  app.listView = v;
  $('list-body').innerHTML = listBodyHtml(v);
  syncListLink();
}

/** What an addition says: added, already there (with its amount), or the list is full. */
function listChangeText(change) {
  if (change.full) return say('list.full', { max: formatCount(LIST_MAX_ROWS) });
  const name = clipText(change.name);
  const count = listCount(app.list.length);
  if (!change.updated) return say('list.added', { name, count });
  const r = app.listView && app.listView.rows.find((x) => nameKey(x.name) === nameKey(change.name));
  const phrase = r && r.kind === 'drug' ? r.qty_phrase || `${r.qty_text} ${r.unit_plural}` : null;
  return phrase ? say('list.updated', { name, qty_phrase: phrase }) : count;
}

/**
 * Said once the screen is up, after its heading. On a page that opened on #add=, start() says it
 * with "Search is ready.", which would otherwise replace it.
 */
function sayListChange(change) {
  clearTimeout(app.announce);
  const text = listChangeText(change);
  if (!app.index) {
    app.listPending = text;
    return;
  }
  app.announce = setTimeout(() => writeStatus(text), 300);
}

function routeList(h, focus, scroll) {
  const parsed = parseList(h.list);
  const resolved = resolveList(parsed.entries, (name) => findProduct(name) || null);
  const notes = listNotes({ cut: parsed.cut, over: parsed.over, unreadable: parsed.unreadable, repeated: parsed.repeated + resolved.repeated });
  // The address names what the screen shows: each name as its card writes it, and nothing left out.
  setListAddress(resolved.entries);
  renderList(resolved.entries, notes, { focus, scroll });
  const change = app.listSay;
  app.listSay = null;
  if (change) sayListChange(change);
}

/** A drug page's "Add to my list" (#add=<name>&qty=<n>): the drug added to the list, which is then shown. */
function routeAdd(h, focus, scroll) {
  const product = findProduct(h.add);
  const name = product ? product.name : h.add;
  const r = addToList(app.list, name, listQty(h.qty));
  setListAddress(r.entries);
  renderList(r.entries, [], { focus, scroll });
  sayListChange({ name, full: r.full, updated: r.updated });
}

/**
 * The card's "Add to my list": to the list screen, with this drug at the card's amount. Back returns
 * to the card. A stand-in amount the reader did not set goes on as the card's start, with no amount
 * of its own, so the list still calls it a stand-in; an amount on the list is the reader's
 * (decision 90).
 */
function addFromCard() {
  const c = app.current;
  if (!c) return;
  // Medicaid's average fill (decision 94) goes on as a stand-in does: the reader did not set it.
  const standin = Boolean(c.summary && c.summary.quantity.held);
  const r = addToList(app.list, c.product.name, standin ? null : listQty(c.qty));
  app.listSay = { name: c.product.name, full: r.full, updated: r.updated };
  const hash = listHash(listEntries(r.entries));
  if (location.hash === hash) renderFromHash({ focus: true });
  else location.hash = hash;
}

/** A typed amount: the row's figures, the sum and the sheet follow; the box keeps its caret. */
function setListQty(i, value) {
  const e = app.list[i];
  if (!e || !app.listView) return;
  const typed = String(value).trim();
  const next = app.list.slice();
  next[i] = Object.freeze({ name: e.name, qty: typed === '' ? null : typed });
  app.list = Object.freeze(next);
  setListAddress(app.list);
  const v = makeListView(app.list);
  app.listView = v;
  const r = v.rows[i];
  if (r && r.kind === 'drug') {
    const figs = $(`list-fig-${i}`);
    if (figs) figs.innerHTML = listFigsHtml(r);
    const a = $(`list-link-${i}`);
    if (a) {
      a.setAttribute('href', r.href);
      a.toggleAttribute('data-set', r.qty !== null);
    }
    const box = $(`list-qty-${i}`);
    if (box && listQtyFault(r)) box.setAttribute('aria-invalid', 'true');
    else if (box) box.removeAttribute('aria-invalid');
  }
  $('list-after').innerHTML = listAfterHtml(v);
  syncListLink();
  // Said once typing pauses (WCAG 4.1.3), as the card's figures are.
  clearTimeout(app.announce);
  if (r && r.kind === 'drug') {
    const n = r.nadac;
    const phrase = n.total ? r.qty_phrase : null;
    const head = `${say('list.text.nadac', { name: r.name, qty_phrase: phrase, amount: n.text, state: stateLabel(n.state) }, phrase ? 0 : 1)}.`;
    const why = n.reason ? ` ${n.reason}` : '';
    const sum = v.sum && !v.sum.missing ? ` ${say('list.text.sum', { amount: v.sum.text, state: stateLabel(v.sum.state) })}` : '';
    app.announce = setTimeout(() => writeStatus(`${head}${why}${sum}`), 500);
  }
}

function removeListRow(i) {
  const e = app.list[i];
  if (!e || !app.listView) return;
  app.list = removeFromList(app.list, i);
  setListAddress(app.list);
  renderListBody();
  // The focus goes to the row that took this one's place, or the one before it, or the search box.
  const row = $(`list-row-${Math.min(i, app.list.length - 1)}`);
  const target = row ? row.querySelector('a, button') : $('list-q');
  if (target) target.focus();
  clearTimeout(app.announce);
  writeStatus(say('list.removed', { name: clipText(e.name), count: listCount(app.list.length) }));
}

function clearListResults() {
  const results = $('list-results');
  if (results) results.innerHTML = '';
  const help = $('list-add-help');
  if (help) help.innerHTML = '';
  const status = $('list-add-status');
  if (status) status.textContent = '';
  app.listResults = [];
  clearTimeout(app.listTimer);
  app.listTimer = null;
}

/** What the list search's status says: how many, and what Enter adds (list.add.found). */
function listFound(all, said, choice) {
  const n = all.length;
  if (n >= COUNT_LIMIT) return say('list.add.found', { n: formatCount(COUNT_LIMIT), query: said }, 3);
  if (choice && n === 1) return say('list.add.found', { query: said }, 1);
  if (choice) return say('list.add.found', { n: formatCount(n), query: said, name: choice.product.name }, 2);
  return say('list.add.found', { n: formatCount(n), query: said }, 0);
}

function listResultItem(r, query) {
  return `<li><button type="button" class="result list-result" data-name="${esc(r.product.name)}"><span class="list-result-line"><span class="list-result-add">${esc(say('list.add.result'))}</span> <span class="result-name">${esc(r.product.name)}</span></span>${resultNote(r, query)}</button></li>`;
}

/** The list's own search, from the same index and screen (searchScreen()) as the search box above. */
function runListSearch(query) {
  const status = $('list-add-status');
  if (!status) return;
  const q = String(query || '');
  if (!app.index) {
    if (status.textContent !== SEARCH_WAIT) status.textContent = SEARCH_WAIT;
    return;
  }
  if (!q.trim()) {
    clearListResults();
    return;
  }
  clearTimeout(app.listTimer);
  app.listTimer = null;
  const said = clipText(q.trim());
  const screen = searchScreen(app.index, q, { limit: COUNT_LIMIT, today: app.priceDay });
  const all = screen.results;
  app.listResults = all;
  $('list-results').innerHTML = all.slice(0, RESULT_LIMIT).map((r) => listResultItem(r, q)).join('');
  const help = $('list-add-help');
  const line = searchLine;
  const ideas = (list) => list.map((i) => `<p><button type="button" class="suggest" data-query="${esc(i.query)}">${esc(i.text)}</button></p>`).join('');
  if (all.length) {
    const found = listFound(all, said, enterChoice(all));
    status.textContent = screen.kind === 'alias' ? `${screen.lines[0].text} ${found}` : found;
    help.innerHTML = screen.kind === 'alias' ? screen.lines.slice(1).map(line).join('') : '';
    return;
  }
  if (screen.kind === 'missing') {
    status.textContent = screen.lines[0].text;
    help.innerHTML = screen.lines.slice(1).map(line).join('') + ideas(screen.suggestions);
    return;
  }
  status.textContent = (screen.suggestions.length ? screen.suggestions.map((i) => i.text) : [screen.lines[0].text]).join(' ');
  help.innerHTML = `${ideas(screen.suggestions)}<p class="hint">${esc(screen.lines.at(-1).text)}</p>`;
}

/**
 * One line of searchScreen() in the search help: a link for the report line; the Part D total's
 * lines (N7) marked, so the total and "Medicare's price is not your price." read as one.
 */
function searchLine(l) {
  if (l.href) return `<p><a href="${esc(safeHref(l.href))}" target="_blank" rel="noopener">${esc(l.text)}</a></p>`;
  return l.key.startsWith('search.total') ? `<p class="search-total" data-line="${esc(l.key)}">${esc(l.text)}</p>` : `<p>${esc(l.text)}</p>`;
}

/** Adds a drug from the list's search at its card's starting amount; the focus stays in the search box. */
function addFromSearch(name) {
  const r = addToList(app.list, name, null);
  if (!r.full) {
    app.list = r.entries;
    setListAddress(app.list);
    renderListBody();
  }
  clearListResults();
  const input = $('list-q');
  if (input) {
    if (!r.full) input.value = '';
    input.focus();
  }
  clearTimeout(app.announce);
  const said = listChangeText({ name, full: r.full, updated: r.updated });
  writeStatus(said);
  return said;
}

/**
 * Enter in the list's search: adds only what enterChoice() allows, as Enter in the search box above
 * opens it. Returns what it said about an addition, or null.
 */
function enterInListSearch() {
  const input = $('list-q');
  if (!input) return null;
  runListSearch(input.value);
  if (!app.index) return null;
  const choice = enterChoice(app.listResults);
  if (choice) return addFromSearch(choice.product.name);
  const top = app.listResults[0];
  if (!top || top.match === 'partial' || top.match === 'ndc-package' || top.guess || (top.match === 'ndc' && top.ambiguous)) return;
  const b = $('list-results').querySelector('button.list-result');
  if (b) b.focus();
  return null;
}

/** "Search for it" on a name no longer in the file: the name goes in the list's search box. */
function searchFromRow(i) {
  const e = app.list[i];
  const input = $('list-q');
  if (!e || !input) return;
  input.value = e.name.slice(0, QUERY_MAX_CHARS);
  runListSearch(input.value);
  input.focus();
}

async function copyList(which) {
  const v = app.listView;
  if (!v) return;
  const alt = which === 'link' ? 0 : 1;
  const ok = await copyText(which === 'link' ? listLink(listEntries(app.list)) : listText(v));
  const box = $('list-copy-status');
  if (box) box.textContent = say(ok ? 'list.copied' : 'list.copy_failed', undefined, alt);
}

// ---------------------------------------------------------------------------------------------
// Search

function clearResults() {
  $('results').innerHTML = '';
  $('search-help').innerHTML = '';
  $('search-status').textContent = '';
  app.allResults = [];
  clearTimeout(app.searchTimer);
  app.searchTimer = null;
}

function listClosed() {
  return !$('results').firstChild && !$('search-help').firstChild;
}

/** The line under a result that says how an NDC found it, or which other name did. */
function resultNote(r, query) {
  if (r.match === 'ndc-product') return `<span class="result-ndc mono">Labeler and product code ${esc(formatNdcCode(r.code))}</span>`;
  if (r.match === 'ndc-package') return `<span class="result-ndc mono">A different package: NDC ${esc(showNdc(r.matched))}</span>`;
  if (r.match === 'ndc') {
    const printed = r.ambiguous && r.printed ? `, printed ${r.printed} by FDA` : '';
    return `<span class="result-ndc mono">${r.guess ? 'Read as NDC' : 'NDC'} ${esc(showNdc(r.matched))}${esc(printed)}${r.guess ? '; check your label' : ''}</span>`;
  }
  if (r.match === 'partial') return `<span class="result-via result-partial">Partial match${r.own ? '' : `: “${esc(r.matched)}”`}</span>`;
  // Say which name matched only when the product's own name does not already show the query.
  const q = normalizeQuery(query);
  const own = normalizeQuery(r.product.name);
  return r.matched && r.matched !== r.product.name && !(q && own.includes(q)) ? `<span class="result-via">matched “${esc(r.matched)}”</span>` : '';
}

function resultItem(r, query) {
  const p = resultPrices(r.product);
  const g = resultGeneric(r.product);
  return `<li><button type="button" class="result" data-name="${esc(r.product.name)}"${r.entered && !r.guess ? ` data-ndc="${esc(r.entered)}"` : ''}>
<span class="result-name">${esc(r.product.name)}</span>
<span class="result-meta">${p.pack ? `<span class="result-pack">${esc(p.pack)}</span> ` : ''}${chip(p.state)} <span class="result-price mono">${esc(p.unit)}</span></span>
${g ? `<span class="result-generic">${esc(g.text)} ${chip(g.state)}</span>\n` : ''}${resultNote(r, query)}
</button></li>`;
}

/** While the data loads, the box already takes typing; this says when it will be used. */
function showSearchWait() {
  const status = $('search-status');
  if (status.textContent !== SEARCH_WAIT) status.textContent = SEARCH_WAIT;
}

/** What the list above the results says: how many, and what Enter will do. */
function listStatus(all, shown, said, choice) {
  const n = all.length;
  const top = all[0];
  if (top.guess) return `A 12-digit number is not an NDC. Read as one, it could be ${n === 1 ? 'this drug' : 'any of these'}; check the NDC printed on your label.`;
  if (top.match === 'ndc-package') {
    const tried = [...new Set(all.map((r) => r.entered))].map(showNdc).join(' or ');
    return `No package in the NADAC file has NDC ${tried}. ${n === 1 ? 'This is' : 'These are'} the same labeler’s product in a different package, and NADAC prices each NDC separately.`;
  }
  if (top.match === 'ndc' && top.ambiguous) return `Without hyphens, this number could be ${n === 2 ? 'either' : 'any'} of these ${n} drugs. Check the hyphens on your label, or choose one.`;
  if (all.every((r) => r.match === 'partial')) return `No drug is named “${said}”. ${n === 1 ? 'This is a partial match' : 'These are partial matches'}; check the spelling.`;
  const many = n >= COUNT_LIMIT ? `${formatCount(COUNT_LIMIT)} or more` : formatCount(n);
  const count = `${many} drug${n === 1 ? '' : 's'} match${n === 1 ? 'es' : ''} “${said}”.`;
  if (choice) return n === 1 ? `${count} Press Enter to open it.` : `${count} Press Enter to open ${choice.product.name}.`;
  if (n > shown) return `${count} Showing the first ${shown}; choose one, or type more to narrow it down.`;
  return `${count} ${n === 1 ? 'Open it from the list if it is the one you mean.' : 'Choose one from the list.'}`;
}

/** What Enter would open just now: nothing, once a result has been opened from this same text. */
function enterTarget(text) {
  return text === app.pickedQuery ? null : enterChoice(app.allResults);
}

function runSearch(query) {
  const q = String(query || '');
  if (!app.index) {
    showSearchWait();
    return;
  }
  if (!q.trim()) {
    clearResults();
    return;
  }
  clearTimeout(app.searchTimer);
  app.searchTimer = null;
  const said = clipText(q.trim());
  // Results for a link's unknown name are shown before the card; they say why they are there.
  const miss = q === app.missQuery ? 'No drug by that name. ' : '';
  // searchScreen() (FX-09) adds what the results need said: a brand priced under its generic, a
  // drug missing from NADAC, suggestions, and the hint.
  const screen = searchScreen(app.index, q, { limit: COUNT_LIMIT, today: app.priceDay });
  const all = screen.results;
  const shown = all.slice(0, RESULT_LIMIT);
  app.allResults = all;
  $('results').innerHTML = shown.map((r) => resultItem(r, q)).join('');
  const line = searchLine;
  if (all.length) {
    // An alias: search.alias goes in the status, which is read out, and first, so the reader hears
    // that the brand is priced under its generic before the count of what matched (stage 2 review,
    // behaviour F-G); its source and the guard (search.alias.guard, last, directly above the first
    // generic result) in the help.
    const status = listStatus(all, shown.length, said, enterTarget(q));
    $('search-status').textContent = miss + (screen.kind === 'alias' ? `${screen.lines[0].text} ${status}` : status);
    $('search-help').innerHTML = screen.kind === 'alias' ? screen.lines.slice(1).map(line).join('') : '';
    return;
  }
  if (screen.kind === 'missing') {
    $('search-status').textContent = screen.lines[0].text;
    $('search-help').innerHTML = screen.lines.slice(1).map(line).join('') + screen.suggestions.map((i) => `<p><button type="button" class="suggest" data-query="${esc(i.query)}">${esc(i.text)}</button></p>`).join('');
    return;
  }
  const ideas = screen.suggestions;
  const read = readNdc(q);
  const tried = read && read.kind === 'package' && !read.guess ? read.ndcs.map(showNdc) : [];
  const codes = read && read.kind === 'product' ? read.codes.map(formatNdcCode) : [];
  // The status region is read out: it carries the suggestion and the NDC explanation too.
  const parts = ideas.length ? ideas.map((i) => i.text) : [screen.lines[0].text];
  if (tried.length) parts.push(`No product in the NADAC file has NDC ${tried.join(' or ')}.`);
  if (codes.length) parts.push(`No product in the NADAC file has labeler and product code ${codes.join(' or ')}.`);
  if (read && read.guess) parts.push('A 12-digit number is not an NDC.');
  $('search-status').textContent = parts.join(' ');
  $('search-help').innerHTML = `${
    ideas.length
      ? ideas.map((i) => `<p><button type="button" class="suggest" data-query="${esc(i.query)}">${esc(i.text)}</button></p>`).join('')
      : ''
  }${read ? '<p>NADAC covers what its pharmacy survey prices, and most packages on FDA’s list of prescription drugs are not in it.</p>' : ''}
<p class="hint">${esc(screen.lines.at(-1).text)}</p>`;
}

function openResult(name, ndc) {
  app.pickedQuery = $('q').value;
  openProduct(name, { ndc: ndc || undefined });
}

/**
 * Enter in #q, or Enter from before the index was ready (decision 54). It opens only what
 * enterChoice() allows. Otherwise it stays: a plain list takes the focus, so the next Enter is a
 * choice the reader can see; a list that needs reading first leaves the focus on the words typed.
 */
function enterInSearch() {
  const input = $('q');
  runSearch(input.value);
  const choice = enterTarget(input.value);
  if (choice) {
    openResult(choice.product.name, choice.entered);
    return;
  }
  const top = app.allResults[0];
  if (!top || top.match === 'partial' || top.match === 'ndc-package' || top.guess || (top.match === 'ndc' && top.ambiguous)) return;
  $('results').querySelector('button.result').focus();
}

// ---------------------------------------------------------------------------------------------
// Events and startup

/**
 * Bound before the data is unpacked: the box takes typing from the moment it is painted, and the
 * skip link and the card's events work whenever the card arrives.
 */
function bind() {
  // Every way back to an entry here lands on its card's title (focusTitle). The browser's own
  // restoring, smooth where motion is allowed, ran after that in Chromium and left the focused title
  // a screen above the view (decision 56).
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const input = $('q');
  // Coming back to the box with text in it, the list comes back too.
  const reopen = () => {
    if (app.index && input.value.trim() && listClosed()) runSearch(input.value);
  };
  input.addEventListener('focus', () => {
    if (!app.index) showSearchWait();
    reopen();
  });
  input.addEventListener('click', reopen);
  // Typed before this script ran, while the page was still arriving.
  if (input.value.trim() || document.activeElement === input) showSearchWait();
  input.addEventListener('input', () => {
    clearTimeout(app.searchTimer);
    app.pickedQuery = null;
    // More typing takes back what Enter or Escape asked for before the index was ready.
    app.enterWaiting = false;
    app.searchEscaped = false;
    // One or two letters match most of the list; wait a little longer before searching them.
    const wait = input.value.trim().length <= 2 ? 200 : 60;
    app.searchTimer = setTimeout(() => runSearch(input.value), wait);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(app.searchTimer);
      if (!app.index) {
        // Only for words the reader typed: an empty box may yet be filled by a link's unknown name.
        app.enterWaiting = input.value.trim() !== '';
        showSearchWait();
        return;
      }
      enterInSearch();
    } else if (e.key === 'Escape') {
      clearResults();
      app.enterWaiting = false;
      app.searchEscaped = !app.index;
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && app.index && input.value.trim()) {
      // A search still waiting out its pause would replace this list, and the focus with it.
      if (app.searchTimer !== null) runSearch(input.value);
      else reopen();
      const buttons = $('results').querySelectorAll('button.result');
      if (!buttons.length) return;
      e.preventDefault();
      buttons[e.key === 'ArrowDown' ? 0 : buttons.length - 1].focus();
    }
  });
  $('results').addEventListener('click', (e) => {
    const b = e.target.closest('button.result');
    if (b) openResult(b.dataset.name, b.dataset.ndc);
  });
  $('results').addEventListener('keydown', (e) => {
    const b = e.target.closest('button.result');
    if (!b) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const li = b.parentElement;
      const next = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      if (next) next.firstElementChild.focus();
      else if (e.key === 'ArrowUp') input.focus();
    } else if (e.key === 'Escape') {
      // In this order, or the box's focus would bring the list straight back.
      input.focus();
      clearResults();
    } else if ((e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) || e.key === 'Backspace') {
      // Typing goes on where it belongs; the box takes this key.
      input.focus();
    }
  });
  // Outside the search section the list closes. iOS only reports a tap on plain text to a listener
  // below <body>, so the listener sits on each of its children as well as on the document. A press
  // that began in the section is not outside, wherever it ended: a drag selecting the box's text
  // can run past its edge, or the page can scroll under the pointer, and then the click lands on
  // an ancestor of both.
  let pressedInSearch = false;
  document.addEventListener('pointerdown', (e) => {
    pressedInSearch = Boolean(e.target.closest('.search'));
  }, true);
  const closeOutside = (e) => {
    if (app.index && !pressedInSearch && !e.target.closest('.search')) clearResults();
  };
  document.addEventListener('click', (e) => {
    closeOutside(e);
    pressedInSearch = false; // the click from a key on a link or button has no press of its own
  });
  for (const el of document.body.children) el.addEventListener('click', closeOutside);
  $('search-help').addEventListener('click', (e) => {
    const b = e.target.closest('button.suggest');
    if (!b) return;
    input.value = b.dataset.query;
    runSearch(b.dataset.query);
    input.focus();
  });
  // The skip link's target is the heading, and the address keeps naming the card (without this
  // script, the browser's own jump to #card still works).
  document.querySelector('.skip').addEventListener('click', (e) => {
    e.preventDefault();
    focusTitle();
  });
  // A click that changes the address, not one that opens another tab. The browser takes the page to
  // its top, and that is where the stamp leads; every other way to the default card lands on it.
  document.querySelector('.stamp').addEventListener('click', (e) => {
    app.stampPressed = location.hash !== '' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
  });
  const card = $('card');
  // Built before the panel opens on a click or a key press, so it never paints empty.
  card.addEventListener('click', (e) => {
    if (e.target.closest('#panel > summary')) fillPanel();
    const more = e.target.closest('button.your-ndc-more');
    if (more) revealNdc(more.dataset.ndc);
    // "Told a price?": to the field, without changing the address (decision 85).
    if (e.target.closest('a#told')) {
      e.preventDefault();
      const box = $('paid');
      if (box) {
        box.scrollIntoView({ block: 'center' });
        box.focus({ preventScroll: true });
      }
    }
    // J17: a quantity carried to another strength stays the reader's there (decision 89). So does an
    // amount of the reader's own on My list, carried to its card (decision 90).
    const other = e.target.closest('#others a[data-other], .list-name a[data-set]');
    if (other && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      const q = new URLSearchParams((other.getAttribute('href') || '').replace(/^#/, '')).get('qty');
      app.setNext = q === null ? null : { name: other.dataset.other || other.dataset.name, qty: q.trim() };
    }
    if (e.target.closest('button#ask-copy')) copyQuestions();
    if (e.target.closest('button#ask-share')) shareQuestions();
    if (e.target.closest('#cite > summary')) fillCite();
    const cite = e.target.closest('button.cite-copy');
    if (cite) copyCite(cite.dataset.copy);
    // My list (N3)
    if (e.target.closest('button#list-add-card')) addFromCard();
    const remove = e.target.closest('button.list-remove');
    if (remove) removeListRow(Number(remove.dataset.i));
    const again = e.target.closest('button.list-search');
    if (again) searchFromRow(Number(again.dataset.i));
    const result = e.target.closest('button.list-result');
    if (result) addFromSearch(result.dataset.name);
    const idea = e.target.closest('#list-add-help button.suggest');
    if (idea && $('list-q')) {
      $('list-q').value = idea.dataset.query;
      runListSearch(idea.dataset.query);
      $('list-q').focus();
    }
    if (e.target.closest('button#list-copy-link')) copyList('link');
    if (e.target.closest('button#list-copy-text')) copyList('text');
    if (e.target.closest('button#list-print')) window.print();
  });
  card.addEventListener('focusin', (e) => {
    if (e.target.id === 'list-q' && !app.index) runListSearch('');
  });
  card.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.id === 'list-q') {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(app.listTimer);
        // Before the index is ready, an Enter on words the reader typed is kept, as the main box
        // keeps one (app.enterWaiting), and acted on once the index is built (decision 89, BLL-5).
        if (!app.index) app.listEnterWaiting = t.value.trim() !== '';
        enterInListSearch();
      } else if (e.key === 'Escape') {
        app.listEnterWaiting = false;
        clearListResults();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const buttons = $('list-results').querySelectorAll('button.list-result');
        if (!buttons.length) return;
        e.preventDefault();
        buttons[e.key === 'ArrowDown' ? 0 : buttons.length - 1].focus();
      }
      return;
    }
    const b = t.closest && t.closest('button.list-result');
    if (!b) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const li = b.parentElement;
      const next = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      if (next) next.firstElementChild.focus();
      else if (e.key === 'ArrowUp') $('list-q').focus();
    } else if (e.key === 'Escape') {
      $('list-q').focus();
      clearListResults();
    }
  });
  // "My list (n)" on the list screen itself: to its heading, as the skip link does.
  $('my-list').addEventListener('click', (e) => {
    if (location.hash !== $('my-list').getAttribute('href')) return;
    e.preventDefault();
    focusTitle();
  });
  // "toggle" does not bubble. This catches the panel opening any other way, as find in page does.
  card.addEventListener(
    'toggle',
    (e) => {
      if (e.target.id === 'panel' && e.target.open) fillPanel();
      if (e.target.id === 'cite' && e.target.open) fillCite();
    },
    true,
  );
  // The print stylesheet shows the panel's contents even when it is closed. Each NDC's own details
  // are opened as well, in the browsers that do not take that from a stylesheet, and put back.
  window.addEventListener('beforeprint', () => {
    fillPanel();
    app.printOpened = [...document.querySelectorAll('#panel-body details:not([open])')];
    for (const d of app.printOpened) d.open = true;
  });
  window.addEventListener('afterprint', () => {
    for (const d of app.printOpened) d.open = false;
    app.printOpened = [];
  });
  card.addEventListener('click', (e) => {
    const b = e.target.closest('button.qty-chip');
    if (!b) return;
    const box = $('qty');
    if (box) box.value = b.dataset.qty;
    setQty(b.dataset.qty);
  });
  card.addEventListener('input', (e) => {
    // A number box holding "1e" reports its value as "", which would read as nothing entered.
    if (e.target && e.target.id === 'qty') setQty(e.target.validity.badInput ? QTY_UNREADABLE : e.target.value);
    else if (e.target && e.target.id === 'paid') setPaid(e.target.value);
    else if (e.target && e.target.classList.contains('list-qty-input')) setListQty(Number(e.target.dataset.i), e.target.validity.badInput ? QTY_UNREADABLE : e.target.value);
    else if (e.target && e.target.id === 'list-q') {
      // More typing takes back an Enter pressed before the index was ready.
      app.listEnterWaiting = false;
      clearTimeout(app.listTimer);
      const wait = e.target.value.trim().length <= 2 ? 200 : 60;
      app.listTimer = setTimeout(() => runListSearch($('list-q') ? $('list-q').value : ''), wait);
    }
  });
  window.addEventListener('hashchange', () => {
    const stamped = app.stampPressed;
    app.stampPressed = false;
    // Still loading, the first render reads the address itself. After a failed load there is no
    // card to change.
    if (app.byName.size === 0) return;
    if (app.index) clearResults();
    renderFromHash({ focus: true, scroll: !stamped });
  });
  watchAskPlace();
}

/** An error whose message was written for readers. Any other error's words stay out of the card. */
class PlainError extends Error {}

function renderFatal(err) {
  const card = $('card');
  if (!card) return;
  const said = err instanceof PlainError ? err.message : DATA_UNREADABLE;
  const detail = err && err.message ? err.message : String(err);
  let report = REPO_URL + '/issues/new?template=bug.yml';
  try {
    report = issueUrl({ template: 'bug.yml', title: 'The page did not load', fields: { what_happened: detail, build_id: app.build ? app.build.build_id : '' } });
  } catch {
    // keep the plain link
  }
  dropAnnouncements();
  card.innerHTML = `<header class="card-head"><h2 id="card-title" class="card-title" tabindex="-1">The data did not load</h2></header>
<div class="card-message" role="alert"><p>${esc(said)}</p><p>No figures are shown rather than wrong ones.</p><p><a href="${esc(AZ_URL)}">Browse every drug A–Z</a> as plain pages on the website, or <a href="${esc(report)}" target="_blank" rel="noopener">report this</a>.</p></div>`;
  markCardShown();
  document.title = 'The data did not load: OpenBill';
  // The search box and the Try links go with the data (styles.css, data-ready="error"), so focus in
  // them goes to the message, wherever on the page they were. Focus in the card has just gone to body.
  const active = document.activeElement;
  const goingAway = active && active.closest('.search, .try');
  document.documentElement.dataset.ready = 'error';
  if (goingAway) focusTitle();
  else if (!active || active === document.body) focusTitle({ scroll: false });
}

async function sha256Of(buf) {
  // crypto.subtle exists only in a secure context (file:// and https:// are; plain http:// is
  // not); the core's own SHA-256 gives the same digest everywhere else.
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const d = new Uint8Array(await subtle.digest('SHA-256', buf));
      return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fall through to the core implementation
    }
  }
  return sha256Hex(buf);
}

async function inflate(descriptor) {
  if (!descriptor || descriptor.format !== INLINE_FORMAT || descriptor.encoding !== 'deflate-raw+base64' || typeof descriptor.data !== 'string') {
    throw new PlainError('The inline data block is not in the format this page reads.');
  }
  if (typeof descriptor.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(descriptor.sha256)) {
    throw new PlainError('The inline data block has no checksum to check it against, so it is not used.');
  }
  // Chrome and Edge 80 to 102 have DecompressionStream but not its 'deflate-raw' format, and
  // throw a TypeError for it: the reader gets the same plain sentence either way.
  let inflater = null;
  try {
    inflater = typeof DecompressionStream === 'function' ? new DecompressionStream('deflate-raw') : null;
  } catch {
    inflater = null;
  }
  if (!inflater) throw new PlainError(CANNOT_UNPACK);
  const bytes = base64Bytes(descriptor.data);
  const stream = new Blob([bytes]).stream().pipeThrough(inflater);
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  if (buf.length !== descriptor.json_bytes) {
    throw new PlainError(`The inline data unpacked to ${buf.length} bytes, not the ${descriptor.json_bytes} the build recorded.`);
  }
  const digest = await sha256Of(buf);
  if (digest !== descriptor.sha256) {
    throw new PlainError(`The inline data does not match its recorded checksum (sha256 ${digest.slice(0, 12)}…, expected ${descriptor.sha256.slice(0, 12)}…), so it may have been changed or damaged.`);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(buf);
}

/** Hands the main thread back between stages of start-up, so the page can paint and take input. */
function nextTask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// The longest stretch of start-up work between two hand-backs, in ms (decision 78: no task at 6x
// CPU over 600 ms, where unpacking and the search index used to take over a second each).
const SLICE_MS = 80;

// When the current slice of start-up work began. Work that goes on in promise callbacks stays in
// one task, so every piece of it counts against the same slice.
let sliceFrom = 0;

/** Hands the main thread back if the current slice has run SLICE_MS. */
async function yieldIfDue() {
  if (performance.now() - sliceFrom < SLICE_MS) return;
  await nextTask();
  sliceFrom = performance.now();
}

/**
 * Runs step() until it returns true, handing the main thread back whenever SLICE_MS have gone by.
 * Returns the ms spent in step() itself, the hand-backs left out.
 */
async function inSlices(step) {
  let spent = 0;
  let from = performance.now();
  for (;;) {
    const done = step();
    const now = performance.now();
    spent += now - from;
    if (done) return Math.round(spent);
    await yieldIfDue();
    from = performance.now();
  }
}

/** The bytes of base64 text: Uint8Array.fromBase64 where the browser has it, else atob. */
function base64Bytes(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// How often the page looks at the data block while it downloads, in ms.
const STREAM_POLL_MS = 50;

/**
 * Starts reading the data block while the page is still downloading it (decision 78). The page's
 * script comes before the block, and the parser hands the block's text over as it arrives, so the
 * base64 that has come is inflated, and the chunks of packed JSON it completes are unpacked, while
 * the rest downloads: on a slow network most of the unpacking is done when the last byte comes.
 * Nothing read here is shown or used before finishStream() has checked the whole block's length
 * and sha256. Returns null when there is nothing to gain (the page is already parsed, or the
 * browser cannot inflate); start() then reads the block the ordinary way.
 */
function streamData() {
  if (document.readyState !== 'loading' || typeof DecompressionStream !== 'function') return null;
  let inflater;
  try {
    inflater = new DecompressionStream('deflate-raw');
  } catch {
    return null;
  }
  const s = {
    failed: false,
    begin: -1, // where the base64 starts in the block's text
    consumed: 0, // how far into the block's text the base64 has been fed to the inflater
    sawEnd: false,
    writer: inflater.writable.getWriter(),
    parts: [], // the inflated bytes, in order
    size: 0,
    header: null,
    unpacker: null,
    tail: [],
    work_ms: 0,
  };
  const reader = inflater.readable.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const lines = packedTextReader();
  const take = (piece) => {
    if (!s.header) {
      s.header = piece;
      s.unpacker = createUnpacker(piece);
    } else s.unpacker.add(piece);
  };
  s.writer.closed.catch(() => {
    s.failed = true;
  });
  // The inflated text a line at a time: the header first, then each chunk, unpacked in slices.
  // After a failure it goes on reading, so the inflater is never left waiting.
  s.reading = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      s.parts.push(value);
      s.size += value.length;
      if (s.failed) continue;
      try {
        await yieldIfDue();
        for (const read of lines.push(decoder.decode(value, { stream: true }))) {
          take(read());
          await yieldIfDue();
        }
        if (s.unpacker && !s.unpacker.caughtUp()) s.work_ms += await inSlices(() => s.unpacker.step(250) || s.unpacker.caughtUp());
      } catch {
        s.failed = true;
      }
    }
  })().catch(() => {
    s.failed = true;
  });
  s.finishText = () => {
    decoder.decode();
    for (const fields of lines.end()) {
      if (!s.header) take(fields);
      else s.tail.push(fields);
    }
  };
  // Feed the base64 that has arrived, in whole groups of four characters, up to the closing quote.
  const feed = () => {
    if (s.failed || s.sawEnd) return;
    const block = document.getElementById('openbill-data');
    const node = block && block.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    if (s.begin < 0) {
      const at = node.substringData(0, Math.min(node.length, 2000)).indexOf('"data":"');
      if (at < 0) return;
      s.begin = at + 8;
      s.consumed = s.begin;
    }
    let piece = node.substringData(s.consumed, node.length - s.consumed);
    const quote = piece.indexOf('"');
    if (quote >= 0) {
      piece = piece.slice(0, quote);
      s.sawEnd = true;
      // The whole block came before the first look: there is no download left to overlap, so it is
      // read whole, in one go, once the page is parsed.
      if (s.consumed === s.begin) {
        s.failed = true;
        return;
      }
    }
    piece = piece.slice(0, piece.length - (piece.length % 4));
    if (!piece) return;
    s.consumed += piece.length;
    s.writer.write(base64Bytes(piece)).catch(() => {
      s.failed = true;
    });
  };
  const poll = () => {
    try {
      feed();
    } catch {
      s.failed = true;
    }
    if (document.readyState === 'loading' && !s.failed) setTimeout(poll, STREAM_POLL_MS);
  };
  poll();
  return s;
}

/**
 * The doc from a block read by streamData(), once the page is parsed: the base64 not yet fed is fed,
 * the inflated bytes are checked against the block's json_bytes and sha256, and the last chunks are
 * unpacked. Returns null if anything is not as the block says, or went wrong on the way; start()
 * then reads the block again the ordinary way, which says what is wrong in the page's own words.
 */
async function finishStream(s, descriptor) {
  s.sawEnd = true; // a poll still due feeds nothing now: what is left is fed here, or not at all
  const doc = await finishRead(s, descriptor);
  if (!doc) s.failed = true; // and the reading loop drops what it still holds
  return doc;
}

async function finishRead(s, descriptor) {
  try {
    if (s.failed || s.begin < 0 || !descriptor || typeof descriptor.data !== 'string') return null;
    const text = $('openbill-data').textContent;
    if (text.indexOf('"data":"') + 8 !== s.begin) return null;
    const rest = descriptor.data.slice(s.consumed - s.begin);
    s.consumed += rest.length;
    if (rest) await s.writer.write(base64Bytes(rest));
    await s.writer.close();
    await s.reading;
    if (s.failed || s.size !== descriptor.json_bytes) return null;
    const buf = new Uint8Array(s.size);
    let at = 0;
    for (const part of s.parts) {
      buf.set(part, at);
      at += part.length;
    }
    if ((await sha256Of(buf)) !== descriptor.sha256) return null;
    s.finishText();
    if (!s.unpacker) return null;
    s.work_ms += await inSlices(() => s.unpacker.step(250));
    for (const fields of s.tail) Object.assign(s.header, fields);
    return s.unpacker.doc();
  } catch {
    return null;
  }
}

/**
 * On the website, a copy of this page for when there is no network (J21, decision 90): the service
 * worker (src/site/sw.js) keeps the last copy this browser loaded and gives it back only offline, so
 * an online reader always gets the newest deploy. Never from a file: a saved copy or a clone works
 * offline already, and has no worker beside it. Registered once the page is ready and the browser
 * is idle, so the first card does not wait for it; where it is refused or missing (an old browser,
 * a local server with no sw.js), nothing changes. The manifest's link is added only once the worker
 * is registered, so a page with no manifest beside it never asks for one.
 */
function keepForOffline() {
  if (location.protocol === 'file:' || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  const later = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 5000 }) : (f) => setTimeout(f, 2000);
  later(() => {
    let registered;
    try {
      registered = navigator.serviceWorker.register(OFFLINE_WORKER, { updateViaCache: 'none' });
    } catch {
      return;
    }
    registered.then(
      () => {
        if (document.querySelector('link[rel="manifest"]')) return;
        const link = document.createElement('link');
        link.rel = 'manifest';
        link.href = MANIFEST_FILE;
        document.head.append(link);
      },
      () => {},
    );
  });
}

/** Resolves once the parser has reached the end of the page (and so of the data block). */
function pageParsed() {
  if (document.readyState !== 'loading') return Promise.resolve();
  return new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
}

async function start() {
  try {
    pointSavedCopyAtSite();
    bind();
    $('card').setAttribute('aria-busy', 'true');
    app.build = JSON.parse($('openbill-build').textContent);
    // The script runs before the data block: it reads the block as it arrives, then checks all of it.
    const stream = streamData();
    await pageParsed();
    const t0 = performance.now();
    const descriptor = JSON.parse($('openbill-data').textContent);
    let doc = stream ? await finishStream(stream, descriptor) : null;
    // Each stage in its own task. Each one is timed by itself, so the timings stay comparable.
    const timings = {};
    const stage = async (name, work) => {
      await nextTask();
      const t = performance.now();
      const out = work();
      timings[name] = Math.round(performance.now() - t);
      return out;
    };
    let t1 = performance.now();
    timings.streamed = Boolean(doc);
    if (doc) {
      // Read as it arrived: the parsing and unpacking were done in slices during the download.
      timings.parse_ms = 0;
      timings.unpack_docs_ms = stream.work_ms;
    } else {
      const text = await inflate(descriptor);
      t1 = performance.now();
      const packed = await stage('parse_ms', () => JSON.parse(text));
      await nextTask();
      const unpacker = createUnpacker(packed);
      timings.unpack_docs_ms = await inSlices(() => unpacker.step(250));
      doc = unpacker.doc();
    }
    app.doc = doc;
    const t2 = performance.now();
    const rows = await stage('link_ms', () => linkRows(app.doc));
    app.partDContext = await stage('context_ms', () => partDNameContext(rows));
    app.products = await stage('group_ms', () => groupProducts(rows));
    await nextTask();
    app.byName = new Map(app.products.map((p) => [p.name, p]));
    app.caseless = caselessNames(app.byName.keys());
    // The card first; the search index, which the card does not need, in a later task. Focus already
    // in the card (the skip link's target, the loading line's link) stays in it, at the same place.
    renderFromHash({ focus: $('card').contains(document.activeElement), scroll: false });
    const t3 = performance.now();
    await nextTask();
    const t4 = performance.now();
    // The index a slice at a time: the page takes input between slices, and typing waits for it as before.
    const steps = buildIndexSteps(app.products, searchTables(app.doc));
    let built = null;
    timings.index_work_ms = await inSlices(() => {
      const next = steps.next();
      if (next.done) built = next.value;
      return next.done;
    });
    app.index = built;
    const input = $('q');
    input.removeAttribute('placeholder');
    const inBox = document.activeElement === input;
    // A miss on the first render, or typing while the page loaded: its search runs now, unless the
    // reader has pressed Escape or gone elsewhere. Coming back to the box brings the list.
    if (input.value.trim() && !app.searchEscaped && (inBox || input.value === app.missQuery)) {
      if (app.enterWaiting && inBox) enterInSearch();
      else runSearch(input.value);
    } else if ($('search-status').textContent === SEARCH_WAIT) {
      $('search-status').textContent = '';
    }
    app.enterWaiting = false;
    app.searchEscaped = false;
    // The list screen's own search box, typed in while the index was built: an Enter pressed in it
    // meanwhile adds what Enter would have added, if the reader is still there.
    const listBox = $('list-q');
    let added = null;
    if (listBox && listBox.value.trim()) {
      if (app.listEnterWaiting && document.activeElement === listBox) added = enterInListSearch();
      else runListSearch(listBox.value);
    } else if ($('list-add-status')) $('list-add-status').textContent = '';
    app.listEnterWaiting = false;
    // WCAG 4.1.3: the wait is over, and said once, not again in the search status. A list opened
    // from a drug page's "Add to my list", or added to by an Enter that waited, says what was added
    // first.
    const pending = app.listPending || added;
    app.listPending = null;
    writeStatus(pending ? `${pending} ${SEARCH_READY}` : `${$('card-title').textContent}. ${SEARCH_READY}`);
    const t5 = performance.now();
    const root = document.documentElement;
    root.dataset.startupMs = String(Math.round(t3 - SCRIPT_START));
    root.dataset.timings = JSON.stringify({
      inflate_ms: Math.round(t1 - t0),
      unpack_ms: timings.parse_ms + timings.unpack_docs_ms,
      first_card_ms: Math.round(t3 - t2),
      first_card_since_navigation_ms: Math.round(t3),
      index_ms: Math.round(t5 - t4),
      since_navigation_ms: Math.round(t5),
      ...timings,
    });
    root.dataset.ready = 'true';
    keepForOffline();
  } catch (err) {
    renderFatal(err);
    document.documentElement.dataset.ready = 'error';
  }
}

start();
