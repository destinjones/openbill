// My list (N3, decision 88): a reader's medicines, one row each at an amount, in one place and on
// one printed sheet. DOM-free and pure: the page (src/app/app.js) renders what listView() returns,
// and every word is a slot in words.js (list.*).
//
// The list lives only in the page's address, after the #: #list=<name>*<qty>~<name>*<qty>. There is
// no account and nothing is kept in the browser's storage; the part after # is never sent to a
// server. Rows are keyed by NADAC name (the product's name on its card), not by NDC: a name that
// leaves the NADAC file shows as one ("We don't know yet: …") rather than vanishing. Everything in
// an address is untrusted text, so parseList() bounds it (LIST_MAX_CHARS, LIST_MAX_ROWS,
// QUERY_MAX_CHARS a name) and says what it left out; the page esc()s every part it shows.
//
// The one sum is of average invoice price totals only (RULES 'list-total', listTotal()): Medicare's
// figures are never added up, since a total of them would read like a bill, and nothing is
// multiplied out to a year.

import { say, NOT_YOUR_PRICE, HONESTY, qtyWords, unitWords, fillNumber } from './words.js';
import { cleanName, nameKey, clipText, hashFor, QUERY_MAX_CHARS } from './hash.js';
import { formatMoney, formatCount, sumDecimal, QTY_MAX_CHARS } from './money.js';
import { deriveRecord, STATE_INFO } from './provenance.js';
import { RULES, freshness, rangesByUnit, inputDates, unitRangeWords, unitGroupsWords, fillInputRecords } from './rules.js';
import { SOURCE_INFO } from './sources.js';
import { SITE_URL } from './config.js';
import { nadacFileDate } from './counter.js';
import { isIsoDate, parsePeriod } from './dates.js';

/** The most medicines a list holds. A link with more keeps the first ones and says so. */
export const LIST_MAX_ROWS = 20;

/** The most characters of a #list= value read. Twenty of the longest names at 9999 fit in 2,000. */
export const LIST_MAX_CHARS = 6000;

const freeze = Object.freeze;
const line = (key, text) => freeze({ key, text });
const isMissing = (x) => !x || x.missing === true;

// A lone surrogate cannot be percent-encoded (encodeURIComponent throws); it becomes U+FFFD, and a
// pair stays as it is.
const SURROGATES = /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g;

/**
 * A name or an amount as the list's address writes it: percent-encoded as encodeURIComponent()
 * does, and * ~ ! ' ( ) as well, which it leaves alone: * and ~ separate the list's parts.
 * listPart('ACETIC ACID 2% EAR SOLUTION') → 'ACETIC%20ACID%202%25%20EAR%20SOLUTION'.
 * @param {*} text
 * @returns {string}
 */
export function listPart(text) {
  return encodeURIComponent(String(text).replace(SURROGATES, (c) => (c.length === 2 ? c : '\ufffd'))).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * The address of a list: #list=<name>*<qty>~<name>*<qty>. A row with no amount of its own (null:
 * its card's starting amount) is the name alone. An empty list is #list=.
 * @param {readonly { name: string, qty: string|null }[]} entries
 * @returns {string}
 */
export function listHash(entries) {
  return `#list=${entries.map((e) => (e.qty === null || e.qty === undefined || e.qty === '' ? listPart(e.name) : `${listPart(e.name)}*${listPart(e.qty)}`)).join('~')}`;
}

/** The list's link on the website, for "Copy link". */
export function listLink(entries) {
  return `${SITE_URL}${listHash(entries)}`;
}

function decodePart(text) {
  try {
    // As URLSearchParams reads a +: a space. listPart() never writes one.
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * Read a #list= value as written (parseHash()'s `list`, escapes and all) into its rows. Untrusted:
 * at most LIST_MAX_CHARS are read (cut back to the last whole row), at most LIST_MAX_ROWS rows are
 * kept, each name has its control characters taken out and is cut to QUERY_MAX_CHARS, and an amount
 * longer than QTY_MAX_CHARS is dropped (the row keeps its card's starting amount). An amount is kept
 * as written otherwise: the page checks it with quantityProblem(), as a card's quantity is checked.
 * A name repeated (in any case or spacing) is kept once. The rows kept are bounded again as the
 * page writes them back (listHash()): a fragment may hold ! $ , and the like as they are, which
 * listPart() escapes at three times the length, so a link read whole could otherwise come back cut
 * on the next read. Reading stops (cut) at the first row that would take the rewritten list past
 * LIST_MAX_CHARS (decision 89).
 * @param {*} raw
 * @returns {Readonly<{ entries: readonly { name: string, qty: string|null }[], over: number, unreadable: number, repeated: number, cut: boolean }>}
 */
export function parseList(raw) {
  let text = raw === null || raw === undefined ? '' : String(raw);
  let cut = false;
  if (text.length > LIST_MAX_CHARS) {
    const head = text.slice(0, LIST_MAX_CHARS + 1);
    const at = head.lastIndexOf('~');
    text = at >= 0 ? head.slice(0, at) : '';
    cut = true;
  }
  const entries = [];
  const seen = new Set();
  let over = 0;
  let unreadable = 0;
  let repeated = 0;
  let written = -1; // the length listHash() gives the rows kept, after "#list=": the parts and a ~ between each
  for (const part of text === '' ? [] : text.split('~')) {
    if (part === '') continue;
    const star = part.indexOf('*');
    const decoded = decodePart(star < 0 ? part : part.slice(0, star));
    const name = decoded === null ? '' : cleanName(decoded).slice(0, QUERY_MAX_CHARS);
    if (!name) {
      unreadable += 1;
      continue;
    }
    const key = nameKey(name);
    if (seen.has(key)) {
      repeated += 1;
      continue;
    }
    if (entries.length >= LIST_MAX_ROWS) {
      over += 1;
      continue;
    }
    const q = star < 0 ? '' : decodePart(part.slice(star + 1));
    const trimmed = q === null ? '' : q.trim();
    const qty = trimmed === '' || trimmed.length > QTY_MAX_CHARS ? null : trimmed;
    const size = 1 + listPart(name).length + (qty === null ? 0 : 1 + listPart(qty).length);
    if (written + size > LIST_MAX_CHARS) {
      cut = true;
      break;
    }
    written += size;
    seen.add(key);
    entries.push(freeze({ name, qty }));
  }
  return freeze({ entries: freeze(entries), over, unreadable, repeated, cut });
}

/**
 * What parseList() left out of a link, as lines for the list screen: list.cut, list.over,
 * list.unreadable and list.repeated, each only when it happened. A link cut before its end was read
 * says that it had more than a list holds without a count: the part never read was not counted, so
 * no number of it is known (decision 89).
 * @param {{ over: number, unreadable: number, repeated: number, cut: boolean }} parsed
 * @returns {readonly { key: string, text: string }[]}
 */
export function listNotes(parsed) {
  const out = [];
  const counted = (key, n, vars = {}) => line(key, say(key, { n: formatCount(n), ...vars }, n === 1 ? 1 : 0));
  if (parsed.cut) out.push(line('list.cut', say('list.cut')));
  if (parsed.over && parsed.cut) out.push(line('list.over', say('list.over', { max: formatCount(LIST_MAX_ROWS) }, 2)));
  else if (parsed.over) out.push(counted('list.over', parsed.over, { max: formatCount(LIST_MAX_ROWS) }));
  if (parsed.unreadable) out.push(counted('list.unreadable', parsed.unreadable));
  if (parsed.repeated) out.push(counted('list.repeated', parsed.repeated));
  return freeze(out);
}

/**
 * Each row under the name its card has: `find` looks a name up the way a card link is looked up
 * (in any case and spacing), and a name it finds is written as the product's own. A name it does
 * not find stays as written: its row says it is not in the file. Two rows that turn out to be one
 * product are kept once (the first).
 * @param {readonly { name: string, qty: string|null }[]} entries
 * @param {(name: string) => { name: string }|null|undefined} find
 * @returns {Readonly<{ entries: readonly object[], repeated: number }>}
 */
export function resolveList(entries, find) {
  const out = [];
  const seen = new Set();
  let repeated = 0;
  for (const e of entries) {
    const product = find(e.name);
    const name = product ? product.name : e.name;
    const key = nameKey(name);
    if (seen.has(key)) {
      repeated += 1;
      continue;
    }
    seen.add(key);
    out.push(freeze({ name, qty: e.qty === undefined ? null : e.qty }));
  }
  return freeze({ entries: freeze(out), repeated });
}

/**
 * The list with one medicine added at the end, or, when it is on the list already (in any case),
 * that row's amount set to `qty` (left as it is when qty is null). A full list is returned as it is.
 * @param {readonly { name: string, qty: string|null }[]} entries
 * @param {string} name
 * @param {string|null} qty
 * @returns {Readonly<{ entries: readonly object[], added: boolean, updated: boolean, full: boolean }>}
 */
export function addToList(entries, name, qty) {
  const key = nameKey(name);
  const i = entries.findIndex((e) => nameKey(e.name) === key);
  if (i >= 0) {
    const next = entries.slice();
    if (qty !== null && qty !== undefined) next[i] = freeze({ name: entries[i].name, qty });
    return freeze({ entries: freeze(next), added: false, updated: true, full: false });
  }
  if (entries.length >= LIST_MAX_ROWS) return freeze({ entries, added: false, updated: false, full: true });
  return freeze({ entries: freeze([...entries, freeze({ name, qty: qty === undefined ? null : qty })]), added: true, updated: false, full: false });
}

/** The list without row `index`. */
export function removeFromList(entries, index) {
  return freeze(entries.filter((_, i) => i !== index));
}

function ruleFor(id) {
  const r = RULES.find((x) => x.id === id);
  if (!r) throw new Error(`no rule ${id}`);
  return { id: r.id, description: r.summary };
}

function sumOf(records) {
  const value = Number(sumDecimal(records.map((r) => r.value)));
  return deriveRecord({
    value,
    kind: 'usd',
    rule: ruleFor('list-total'),
    inputs: records,
    comparable: true,
    detail: `${records.map((r) => formatMoney(r.value)).join(' + ')} = ${formatMoney(value)}`,
  });
}

/**
 * The list's sum (RULES 'list-total'): the average invoice price totals of its rows, each for the
 * row's amount, added up exactly, with deriveRecord(), so its state is the weakest its inputs allow:
 * derived when every total is filed, published or derived, estimated otherwise. A row whose NDCs
 * differ has a range, so the sum is a range: the low ends added up, and the high ends. Missing with
 * no totals. Only NADAC totals are ever passed in: Medicare's figures are not added up.
 * @param {readonly { min: object, max: object }[]} packs summarizeProduct().pack of each row with a total
 * @returns {object} { min, max, same, state, inputs } or { missing: true, reason }
 */
export function listTotal(packs) {
  if (!Array.isArray(packs) || packs.length === 0) return freeze({ missing: true, reason: say('list.sum.none') });
  const min = sumOf(packs.map((p) => p.min));
  const same = packs.every((p) => p.min === p.max || p.min.value === p.max.value);
  const max = same ? min : sumOf(packs.map((p) => p.max));
  const records = same ? packs.map((p) => p.min) : packs.flatMap((p) => [p.min, p.max]);
  return freeze({
    min,
    max,
    same,
    state: min.state === max.state ? min.state : 'estimated',
    inputs: inputDates(records.map((record) => ({ label: 'NADAC', record }))),
  });
}

function moneyRange(min, max) {
  const a = formatMoney(min.value);
  const b = formatMoney(max.value);
  return a === b ? a : `${a} – ${b}`;
}

const REF_SOURCES = freeze({ part_b: ['asp_limits', 'asp_crosswalk'], part_d: ['partd'], mfp: ['mfp'] });
const TIER_RANK = freeze({ ok: 0, stale: 1, out_of_date: 2 });

/** The oldest of a figure's sources as the card's chip gives it ({ tier, chip }), or null when fresh or undated. */
function freshOf(s, sources, today) {
  if (!isIsoDate(today)) return null;
  let worst = null;
  for (const f of s.freshness_inputs || []) {
    if (!sources.includes(f.source) || !SOURCE_INFO[f.source]) continue;
    const x = freshness(f.record, SOURCE_INFO[f.source], today);
    if (!worst || TIER_RANK[x.tier] > TIER_RANK[worst.tier]) worst = x;
  }
  return worst && worst.chip ? freeze({ tier: worst.tier, chip: worst.chip }) : null;
}

function stateOf(min, max, fallback) {
  return min.state === max.state ? min.state : fallback;
}

/** A row's average invoice price: its total for the amount, else its per-unit prices and why there is no total. */
function nadacOf(s, asOf, today) {
  const base = { label: say('label.nadac'), when: say('list.nadac.when', { nadac_asof: asOf }), fresh: freshOf(s, ['nadac'], today) };
  if (isMissing(s.pack)) {
    return freeze({ ...base, total: false, text: unitGroupsWords(s, s.nadac_by_unit), state: s.nadac.state, reason: s.pack.reason, records: freeze(s.nadac.records) });
  }
  const p = s.pack;
  return freeze({ ...base, total: true, text: moneyRange(p.min, p.max), state: stateOf(p.min, p.max, s.nadac.state), reason: null, records: freeze(p.same ? [p.min] : [p.min, p.max]) });
}

/** A row's Medicare figure, as its card names it, with its year (a Part B quarter) and state; or "We don't know yet". */
function medicareOf(s, today) {
  const ref = s.reference;
  if (isMissing(ref)) return freeze({ unknown: true, kind: null, label: say('label.medicare_missing'), text: say('value.unknown'), state: null, quarter: null, fresh: null, records: freeze([]) });
  const pack = isMissing(ref.pack) ? null : ref.pack;
  const label = ref.kind === 'part_b' && ref.quarter ? say('list.medicare.partb', { quarter: ref.quarter }) : pack ? ref.label : ref.label_unit || ref.label;
  const text = pack ? moneyRange(pack.min, pack.max) : ref.kind === 'mfp' ? unitRangeWords(s, ref.range, 6) : unitGroupsWords(s, rangesByUnit(ref.range.records));
  const quarter = ref.kind === 'part_b' ? ref.quarter || null : null;
  return freeze({ unknown: false, kind: ref.kind, label, text, state: ref.range.state, quarter, fresh: freshOf(s, REF_SOURCES[ref.kind], today), records: freeze(ref.range.records) });
}

/** A stand-in amount's words, for the row, the sheet and the copied text, and the records behind it. */
function standinOf(q, start) {
  if (q.placeholder) return freeze({ ...line('list.qty.standin', say('list.qty.standin')), long: say('list.qty.placeholder'), records: freeze([]) });
  const state = stateWord(start.fill.state);
  return freeze({ ...line('list.qty.fill', say('list.qty.fill', { state })), long: say('list.qty.fill.long', { state }), records: fillInputRecords(start.fill) });
}

function stateWord(state) {
  return STATE_INFO[state] ? STATE_INFO[state].label : String(state);
}

function datesOf(records, field) {
  const d = [...new Set(records.map((r) => r[field]).filter((x) => isIsoDate(x)))].sort();
  if (d.length === 0) return null;
  return d.length === 1 ? d[0] : say('cite.and', { a: d[0], b: d.at(-1) });
}

function filesOf(records) {
  return [...new Set(records.flatMap((r) => String(r.source_file || '').split(' + ')).filter(Boolean))].join(', ');
}

/** One source line per file the list's figures come from, in the words of "Use this number" (cite.source.*). */
function sourceLines(rows, asOf) {
  const nadac = rows.flatMap((r) => r.nadac.records);
  const out = [];
  const tryLine = (key, vars) => {
    try {
      out.push(line(key, say(key, vars)));
    } catch {
      // A source without the date its line needs is left out rather than shown with a hole.
    }
  };
  if (nadac.length) tryLine('cite.source.nadac', { nadac_asof: asOf, file: filesOf(nadac), nadac_eff: datesOf(nadac, 'effective_date'), retrieved: datesOf(nadac, 'retrieved_date') });
  for (const kind of ['part_d', 'mfp', 'part_b']) {
    const rs = rows.filter((r) => r.medicare.kind === kind);
    if (!rs.length) continue;
    const recs = rs.flatMap((r) => r.medicare.records);
    const first = recs[0];
    const common = { file: filesOf(recs), asof: datesOf(recs, 'as_of_date'), retrieved: datesOf(recs, 'retrieved_date') };
    if (kind === 'part_d') tryLine('cite.source.partd', { ...common, pd_year: String(first.period || first.effective_date || '').slice(0, 4) });
    else if (kind === 'mfp') tryLine('cite.source.mfp', { ...common, eff: datesOf(recs, 'effective_date') });
    else tryLine('cite.source.partb', { ...common, quarter: rs[0].medicare.quarter });
  }
  // Medicaid's average fill is an amount, not a price, but it is a figure on the list all the same.
  const fills = rows.flatMap((r) => (r.standin ? r.standin.records : []));
  if (fills.length) {
    const p = parsePeriod(fills[0].period);
    tryLine('list.source.sdud', { start: p && p.start, end: p && p.end, file: filesOf(fills), asof: datesOf(fills, 'as_of_date'), retrieved: datesOf(fills, 'retrieved_date') });
  }
  return freeze(out);
}

/**
 * Everything the list screen and its printed sheet show, for the rows of a list.
 *
 * Each row is { kind: 'drug', … } for a product in the NADAC file this page holds, at its amount
 * (its card's starting amount when it has none), or { kind: 'gone', … } for a name that is not
 * (list.gone: "We don't know yet: <name> is not in the NADAC file of <date>."), with the name cut
 * to REFLECT_MAX_CHARS for the sentence. A drug row has its average invoice price (`nadac`: the
 * total for the amount with its chip state and file date, or the per-unit prices and why there is
 * no total) and Medicare's figure (`medicare`: as its card names it, with its year, or the Part B
 * quarter, and state; or "We don't know yet"). A row at a stand-in amount (its card's placeholder
 * quantity: a 1 nothing on a package backs) keeps its figures, as its card does, and carries
 * `standin` (list.qty.standin), which the printed sheet and the copied text put after its amount.
 * A row at Medicaid's average fill (decision 94) is held the same way, with list.qty.fill, which
 * says the amount is derived; the sources then name the file it was worked out from (decision 99).
 * `standin.long` is the screen's sentence, and `standin.records` the filed records the amount
 * itself comes from (none for a placeholder).
 * Only a row with no amount of its own is at a stand-in: an amount in the entry is the reader's,
 * typed in its box or kept in the list's link, even a 1 that equals the stand-in (decision 90).
 * `sum` is listTotal() of the rows with a total for an amount that is not a stand-in, with the
 * spec's label ("N of M medicines"): a stand-in total is held back from it as the card holds back
 * every figure built on one (decision 63, decision 89). Medicare's figures are never added up.
 *
 * @param {readonly { name: string, qty: string|null }[]} entries the list as resolveList() leaves it
 * @param {{ find: Function, summarize: Function, asOf: string, today?: string, buildId?: string }} opts
 *   find(name) → product or null; summarize(product, qty, set) → summarizeProduct() of the product
 *   at qty (undefined: no quantity), with set true for the reader's own amount, as the card's
 *   opts.set; asOf: the NADAC file's date; today: for the freshness chips
 * @returns {Readonly<object>}
 */
export function listView(entries, opts) {
  const { find, summarize, asOf, today } = opts;
  const rows = entries.map((e, i) => {
    const product = find(e.name);
    if (!product) {
      return freeze({ kind: 'gone', i, name: e.name, qty: e.qty, line: line('list.gone', say('list.gone', { name: clipText(e.name), nadac_asof: asOf })) });
    }
    const own = e.qty !== null && e.qty !== undefined;
    const start = own ? null : summarize(product, undefined).default_quantity.qty;
    const qty = own ? e.qty : start === null || start === undefined ? '' : String(start);
    const s = summarize(product, qty === '' ? undefined : qty, own);
    const q = s.quantity;
    const words = s.unit ? s.unit_words : null;
    const nadac = nadacOf(s, asOf, today);
    // At Medicaid's average fill (decision 94) a row is at a stand-in too: the reader did not set it.
    const placeholder = !own && Boolean(q.held);
    const standin = placeholder && nadac.total ? standinOf(q, s.default_quantity) : null;
    return freeze({
      kind: 'drug',
      i,
      name: product.name,
      qty: e.qty,
      qty_text: qty,
      // At Medicaid's average fill, its one decimal as the card's chip shows it ("12.0 grams").
      qty_phrase: words && Number.isFinite(q.qty) ? (placeholder && q.start === 'fill' ? `${fillNumber(q.qty)} ${words.plural}` : qtyWords('rule30', q.qty, words).qty_phrase) : null,
      unit_plural: words ? words.plural : s.units.map((u) => unitWords(u).plural).join(' or '),
      placeholder,
      standin,
      href: hashFor(product.name, q.qty === null ? '' : String(q.qty)),
      nadac,
      medicare: medicareOf(s, today),
      pack: isMissing(s.pack) ? null : s.pack,
    });
  });
  const drugs = rows.filter((r) => r.kind === 'drug');
  const totals = drugs.filter((r) => r.pack && !r.placeholder);
  const m = rows.length;
  const n = totals.length;
  let sum = null;
  if (m > 0) {
    const t = listTotal(totals.map((r) => r.pack));
    sum = t.missing
      ? freeze({ missing: true, text: t.reason, n, m })
      : freeze({
          missing: false,
          text: moneyRange(t.min, t.max),
          state: t.state,
          min: t.min,
          max: t.max,
          inputs: t.inputs,
          n,
          m,
          label: say('list.sum.label', { n: formatCount(n), m: formatCount(m) }, m === 1 ? 1 : 0),
          left: n < m ? say('list.sum.left') : null,
        });
  }
  return freeze({
    rows: freeze(rows),
    sum,
    n,
    m,
    full: m >= LIST_MAX_ROWS,
    count: listCount(m),
    asOf,
    medicare: drugs.some((r) => !r.medicare.unknown),
    sources: sourceLines(drugs, asOf),
    build: opts.buildId ? say('list.sheet.build', { build_id: opts.buildId, nadac_asof: asOf }) : null,
  });
}

/** "3 medicines on the list.", "1 medicine on the list.", "No medicines on the list." */
export function listCount(m) {
  return say('list.count', { n: formatCount(m) }, m === 0 ? 2 : m === 1 ? 1 : 0);
}

/**
 * The list as plain text, for "Copy text": the file's date, one line per row with each figure's
 * state, "Medicare's price is not your price." once, the sum with its label, the range line, the
 * sources and the build. Never a reader's amount: a list holds none.
 * @param {object} view listView()
 * @returns {string}
 */
export function listText(view) {
  const out = [say('list.text.head', { nadac_asof: view.asOf })];
  view.rows.forEach((r, i) => {
    if (r.kind === 'gone') {
      out.push(`${i + 1}. ${r.line.text}`);
      return;
    }
    // An amount with no total (it cannot be used, or the NDCs are priced per different units) is not
    // named: the per-unit prices are.
    // A stand-in amount says so, as the card's "For 1 gram, not a package" does.
    const phrase = r.nadac.total ? (r.standin ? `${r.qty_phrase} (${r.standin.text})` : r.qty_phrase) : null;
    const nadac = say('list.text.nadac', { name: r.name, qty_phrase: phrase, amount: r.nadac.text, state: stateWord(r.nadac.state) }, phrase ? 0 : 1);
    const med = r.medicare.unknown ? `${r.medicare.label}: ${r.medicare.text}` : `${r.medicare.label}: ${r.medicare.text} (${stateWord(r.medicare.state)})`;
    out.push(`${i + 1}. ${nadac}; ${med}.`);
  });
  if (view.medicare) out.push(NOT_YOUR_PRICE);
  if (view.sum && !view.sum.missing) out.push(`${say('list.text.sum', { amount: view.sum.text, state: stateWord(view.sum.state) })} ${view.sum.label}`);
  if (view.sum && !view.sum.missing && view.sum.left) out.push(view.sum.left);
  else if (view.sum) out.push(view.sum.text);
  out.push(HONESTY.find((h) => h.id === 'range').text);
  for (const s of view.sources) out.push(s.text);
  if (view.build) out.push(view.build);
  return out.join('\n');
}
