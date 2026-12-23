// "Use this number" (N8, decision 87): one card's figures as sentences someone can quote, what
// they show and what they do not, a dated link, a footnote, an APA reference and a BibTeX entry,
// and plain links to the government's own records. DOM-free and pure: the card (src/app/app.js)
// builds it when its control opens, and the drug pages (src/build/drugpage.js) render the same
// block with no script. Every word is a slot in words.js, and every figure is a record the card
// already shows, with its state and dates: nothing here works out a new number.
//
// "You can say" and "You cannot say" state what the data is, not what any law allows. A multiple
// is quoted only when the card shows one (a plain comparison): never for an extreme one, never
// against a negotiated price, and never against the NADAC + median Medicaid fee estimate.
//
// The links are built from checked parts only (an 11-digit NDC, an ISO date, a 36-character
// dataset id, a name encoded as a query value), and the page never requests them: a reader opens
// one, or nothing is sent.

import { say, qtyWords, quarterText, unitWords, EXTREME_HEADLINE } from './words.js';
import { formatMoney, formatUnitPrice, decimalString } from './money.js';
import { formatNdc, isNdc11 } from './ndc.js';
import { isIsoDate, parsePeriod } from './dates.js';
import { hashFor, clipText } from './hash.js';
import { safeHref } from './esc.js';
import { partDName, multipleNumber } from './rules.js';
import { nadacFileDate } from './counter.js';
import { NADAC_DATASETS, PARTD_API_DATASETS } from './sources.js';
import { CITATION, SITE_URL } from './config.js';

const NADAC_API = 'https://data.medicaid.gov/api/1/datastore/query/';
const PARTD_API = 'https://data.cms.gov/data-api/v1/dataset/';
const FDA_NDC_API = 'https://api.fda.gov/drug/ndc.json';

const DATASET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NADAC_DATASET_PAGE_RE = /^https:\/\/data\.medicaid\.gov\/dataset\/([0-9a-f-]{36})$/;
// FDA writes a package NDC as 10 digits in three hyphenated parts: 4-4-2, 5-3-2 or 5-4-1.
const PACKAGE_NDC_RE = /^(?:\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d)$/;
const NDC9_RE = /^\d{5}-\d{4}$/;
const DOI_RE = /^10\.\d{4,9}\/[A-Za-z0-9./:-]+$/;
const BUILD_ID_RE = /^[0-9A-Za-z._-]{1,64}$/;
const PAGE_URL_RE = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9./-]*$/;
const CMS_PAGE_RE = /^https:\/\/www\.cms\.gov\/[A-Za-z0-9./_-]+$/;

// The forms of comparison the card shows a multiple for: compareSummary() in rules.js.
const MULTIPLE_FORMS = new Set(['plain']);
// The forms where the card shows no multiple for a reason that holds at any quantity.
const NO_MULTIPLE_FORMS = new Set(['extreme', 'mfp', 'name_wide', 'time_gap']);

const freeze = Object.freeze;
const line = (key, text) => freeze({ key, text });
const isMissing = (x) => !x || x.missing === true;

/**
 * A value for a URL's query, encoded as RFC 3986 asks: encodeURIComponent() leaves ! ' ( ) * as
 * they are, and a server may read * as a wildcard, so those are encoded too.
 * @param {string} value
 * @returns {string}
 */
export function queryValue(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * data.medicaid.gov's datastore, one NDC in one NADAC file: the rows of `dataset` whose ndc and
 * as_of_date are these. Throws on anything but a dataset id, an 11-digit NDC and an ISO date.
 */
export function nadacQueryUrl(dataset, ndc, asOf) {
  if (!DATASET_ID_RE.test(String(dataset))) throw new TypeError(`nadacQueryUrl: not a dataset id: ${JSON.stringify(dataset)}`);
  if (!isNdc11(ndc)) throw new TypeError(`nadacQueryUrl: not an 11-digit NDC: ${JSON.stringify(ndc)}`);
  if (!isIsoDate(asOf)) throw new TypeError(`nadacQueryUrl: not a date: ${JSON.stringify(asOf)}`);
  const c = (i, k) => `conditions%5B${i}%5D%5B${k}%5D`;
  return `${NADAC_API}${dataset}/0?${c(0, 'property')}=ndc&${c(0, 'value')}=${ndc}&${c(1, 'property')}=as_of_date&${c(1, 'value')}=${asOf}`;
}

/** openFDA's NDC Directory, the product that lists this package NDC ("0904-7368-06"). */
export function fdaNdcUrl(packageNdc) {
  if (!PACKAGE_NDC_RE.test(String(packageNdc))) throw new TypeError(`fdaNdcUrl: not an FDA package NDC: ${JSON.stringify(packageNdc)}`);
  return `${FDA_NDC_API}?search=${queryValue(`packaging.package_ndc:"${packageNdc}"`)}`;
}

/** data.cms.gov's Part D Spending by Drug, the row for one brand and generic name with every maker together (Overall). */
export function partDRowUrl(dataset, brand, generic) {
  if (!DATASET_ID_RE.test(String(dataset))) throw new TypeError(`partDRowUrl: not a dataset id: ${JSON.stringify(dataset)}`);
  for (const n of [brand, generic]) if (typeof n !== 'string' || !n.trim()) throw new TypeError('partDRowUrl needs a brand and a generic name');
  const f = (k) => `filter%5B${k}%5D`;
  return `${PARTD_API}${dataset}/data?${f('Brnd_Name')}=${queryValue(brand)}&${f('Gnrc_Name')}=${queryValue(generic)}&${f('Mftr_Name')}=Overall`;
}

const BIBTEX_SPECIAL = Object.freeze({
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '"': '{"}',
});

/**
 * Text for a BibTeX field: TeX's special characters escaped in one pass (so an escape is never
 * escaped again), and runs of white space as one space. A straight double quote is braced, which
 * BibTeX and every font encoding accept.
 * @param {*} text
 * @returns {string}
 */
export function bibtexEscape(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\{}&%$#_~^"]/g, (c) => BIBTEX_SPECIAL[c]);
}

/** A BibTeX key: openbill-<name, lower case, a-z 0-9 and hyphens>-<file date>. */
export function bibtexKey(name, asOf) {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `openbill-${slug || 'drug'}-${isIsoDate(asOf) ? asOf : 'undated'}`;
}

/** A number as CMS's negotiated price file writes it: `dp` decimals, thousands grouped ("8,980.144587"). */
function fileDecimal(value, dp) {
  const [int, frac] = Number(value).toFixed(dp).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}

function datasetOf(rec) {
  const m = NADAC_DATASET_PAGE_RE.exec(String((rec && rec.source_url) || ''));
  return m && DATASET_ID_RE.test(m[1]) ? m[1] : null;
}

function range(lo, hi) {
  return lo === hi ? lo : say('cite.range', { lo, hi });
}

function dates(list) {
  const u = [...new Set(list.filter((d) => isIsoDate(d)))].sort();
  if (u.length === 0) return null;
  return u.length === 1 ? u[0] : say('cite.and', { a: u[0], b: u.at(-1) });
}

function stateOf(min, max, fallback) {
  return min && max && min.state === max.state ? min.state : fallback;
}

/**
 * "30 tablets" for the card's quantity, or null when it has no total (no pack, or a quantity the
 * reader has not set yet: a placeholder, or Medicaid's average fill, decision 94).
 */
function qtyText(s) {
  const q = s.quantity;
  if (!q || q.held || isMissing(s.pack) || !s.unit_words || !Number.isFinite(Number(q.qty))) return null;
  return qtyWords('rule30', Number(q.qty), s.unit_words).qty_phrase;
}

/** "$0.12366 per tablet, $3.71 for 30 tablets" for a range of records and its pack, as cite.amount words it. */
function amount(min, max, pack, qtyPhrase, unitWord, dp) {
  const unit = range(formatUnitPrice(min.value, dp), formatUnitPrice(max.value, dp));
  const differ = unit !== formatUnitPrice(min.value, dp);
  if (qtyPhrase && pack && !isMissing(pack)) {
    const total = range(formatMoney(pack.min.value), formatMoney(pack.max.value));
    return say('cite.amount', { unit_price: unit, unit_word: unitWord, total, qty_text: qtyPhrase }, differ ? 2 : 0);
  }
  return say('cite.amount', { unit_price: unit, unit_word: unitWord }, differ ? 3 : 1);
}

function unitWordOf(s, per) {
  if (s.unit && s.unit_words) return s.unit_words.word;
  return unitWords(per).word;
}

function nadacFacts(s) {
  const n = s.nadac;
  const recs = n.records || [];
  const groups = s.unit ? [{ range: n }] : (s.nadac_by_unit || []).filter((g) => g && g.range && g.range.min);
  const phrase = s.unit ? qtyText(s) : null;
  const amounts = groups.map((g) => amount(g.range.min, g.range.max, s.unit ? s.pack : null, phrase, unitWordOf(s, g.range.min.per), 5));
  const unitAmounts = groups.map((g) => amount(g.range.min, g.range.max, null, null, unitWordOf(s, g.range.min.per), 5));
  const pack = phrase ? s.pack : null;
  return {
    asOf: nadacFileDate(s),
    eff: dates([n.min.effective_date, n.max.effective_date]),
    retrieved: dates(recs.map((r) => r.retrieved_date)),
    files: [...new Set(recs.map((r) => r.source_file).filter(Boolean))].join(', '),
    state: pack ? stateOf(pack.min, pack.max, n.state) : n.state,
    amount: amounts.join('; '),
    unitAmount: unitAmounts.join('; '),
    phrase,
  };
}

/** The card's per-NDC entries at the NADAC range's ends, first by NDC: one when they agree. */
function nadacEnds(s) {
  const n = s.nadac;
  const at = (rec) => (s.per_ndc || []).find((x) => x.nadac && x.nadac.value === rec.value && x.nadac.per === rec.per && isNdc11(x.ndc));
  const out = [];
  for (const rec of [n.min, n.max]) {
    const x = rec && at(rec);
    if (x && !out.includes(x)) out.push(x);
  }
  return out;
}

function referenceEntries(s, ref) {
  const set = new Set(ref.ndcs || []);
  return (s.per_ndc || []).filter((x) => set.has(x.ndc));
}

/** The Medicare figure's facts for the sentences and the citations, by kind; null without one. */
function medicareFacts(s, phrase) {
  const ref = s.reference;
  if (isMissing(ref) || !ref.range || !ref.range.min) return null;
  const r = ref.range;
  const min = r.min;
  const dp = ref.kind === 'mfp' ? 6 : 5;
  const word = unitWordOf(s, min.per);
  const base = {
    kind: ref.kind,
    state: stateOf(r.min, r.max, r.state),
    amount: amount(r.min, r.max, phrase ? ref.pack : null, phrase, word, dp),
    unitPrice: range(formatUnitPrice(r.min.value, dp), formatUnitPrice(r.max.value, dp)),
    unitWord: word,
    asOf: min.as_of_date,
    retrieved: min.retrieved_date,
    file: min.source_file,
  };
  const entries = referenceEntries(s, ref);
  if (ref.kind === 'part_d') {
    const p = parsePeriod(min.period);
    const pds = entries.map((x) => x.row && x.row.part_d).filter(Boolean);
    const names = [...new Set(pds.map((pd) => partDName(pd)).filter(Boolean))];
    return { ...base, year: p ? p.start.slice(0, 4) : String(min.effective_date || '').slice(0, 4), names, pds };
  }
  if (ref.kind === 'mfp') {
    // The price's last day when the file gives one (the earliest, across NDCs), so "You can say" never
    // outlives the price it quotes (decision 89).
    const ends = entries.map((x) => x.c && x.c.status && x.c.status.price && x.c.status.price.end_date).filter((d) => isIsoDate(d)).sort();
    return { ...base, year: String(min.effective_date || '').slice(0, 4), eff: min.effective_date, end: ends.length ? ends[0] : null, entries };
  }
  if (ref.kind === 'part_b') return { ...base, quarter: parsePeriod(min.period) ? quarterText(min.period) : null, entries };
  return null;
}

function medicareQuote(m, s) {
  if (m.kind === 'part_d') return line('cite.quote.partd', say('cite.quote.partd', { partd_name: m.names.join(' / ') || s.name, pd_year: m.year, amount: m.amount, state: m.state, pd_asof: m.asOf }));
  if (m.kind === 'mfp') return line('cite.quote.mfp', say('cite.quote.mfp', { name: s.name, mfp_year: m.year, amount: m.amount, state: m.state, mfp_asof: m.asOf, mfp_eff: m.eff }));
  return line('cite.quote.partb', say('cite.quote.partb', { name: s.name, quarter: m.quarter, amount: m.amount, state: m.state, pb_asof: m.asOf }));
}

function medicareCan(m, s) {
  if (m.kind === 'part_d') return line('cite.can.partd', say('cite.can.partd', { pd_year: m.year, partd_name: m.names.join(' / ') || s.name, unit_price: m.unitPrice, unit_word: m.unitWord }));
  if (m.kind === 'mfp' && m.end) return line('cite.can.mfp.through', say('cite.can.mfp.through', { name: s.name, unit_price: m.unitPrice, unit_word: m.unitWord, mfp_eff: m.eff, mfp_end: m.end }));
  if (m.kind === 'mfp') return line('cite.can.mfp', say('cite.can.mfp', { name: s.name, unit_price: m.unitPrice, unit_word: m.unitWord, mfp_eff: m.eff }));
  return line('cite.can.partb', say('cite.can.partb', { name: s.name, quarter: m.quarter, unit_price: m.unitPrice, unit_word: m.unitWord }));
}

function medicareSource(m) {
  if (m.kind === 'part_d') return say('cite.source.partd', { pd_year: m.year, file: m.file, asof: m.asOf, retrieved: m.retrieved });
  if (m.kind === 'mfp') return say('cite.source.mfp', { asof: m.asOf, file: m.file, eff: m.eff, retrieved: m.retrieved });
  return say('cite.source.partb', { quarter: m.quarter, file: m.file, asof: m.asOf, retrieved: m.retrieved });
}

/** The card's comparison as a sentence to quote: a multiple only when the card shows one. */
function compareQuote(s) {
  const c = s.compare;
  if (!c || isMissing(s.reference) || c.form === 'none') return null;
  const lines = c.lines || [];
  if (MULTIPLE_FORMS.has(c.form) && c.shown && lines[0]) return line('cite.quote.compare', say('cite.quote.compare', { compare_line: lines[0].text }));
  if (c.form === 'extreme') return line('cite.quote.extreme', say('cite.quote.extreme', { headline: EXTREME_HEADLINE }));
  const why = [c.headline ? `${c.headline}.` : '', lines[0] ? lines[0].text : ''].filter(Boolean).join(' ');
  return why ? line('cite.quote.not_compared', say('cite.quote.not_compared', { why })) : null;
}

/** The "You cannot say" slots, in the order a card lists them: methodology.html lists them all. */
export const CANNOT_KEYS = Object.freeze(['cite.cannot.pay', 'cite.cannot.cash', 'cite.cannot.fill.partd', 'cite.cannot.fill.mfp', 'cite.cannot.fill.partb', 'cite.cannot.strength', 'cite.cannot.keep', 'cite.cannot.multiple', 'cite.cannot.loss', 'cite.cannot.f4']);

function cannotList(s, m) {
  const out = [line('cite.cannot.pay', say('cite.cannot.pay')), line('cite.cannot.cash', say('cite.cannot.cash'))];
  if (m && m.kind === 'part_d') out.push(line('cite.cannot.fill.partd', say('cite.cannot.fill.partd')));
  if (m && m.kind === 'mfp') out.push(line('cite.cannot.fill.mfp', say('cite.cannot.fill.mfp')));
  if (m && m.kind === 'part_b') out.push(line('cite.cannot.fill.partb', say('cite.cannot.fill.partb')));
  if (m && m.kind === 'part_d') out.push(line('cite.cannot.strength', say('cite.cannot.strength')));
  if (m && (m.kind === 'part_d' || m.kind === 'part_b')) out.push(line('cite.cannot.keep', say('cite.cannot.keep')));
  const c = s.compare;
  if (m && c && NO_MULTIPLE_FORMS.has(c.form)) out.push(line('cite.cannot.multiple', say('cite.cannot.multiple')));
  if (m && m.kind === 'mfp' && c && (c.lines || []).some((l) => l.key === 'compare.mfp.below')) out.push(line('cite.cannot.loss', say('cite.cannot.loss')));
  const f4 = s.medicaid_fee;
  if (!isMissing(f4) && !f4.held && f4.min) out.push(line('cite.cannot.f4', say('cite.cannot.f4')));
  return out;
}

function checkLinks(s, nf, m) {
  const out = [];
  const ends = nadacEnds(s);
  for (const x of ends) {
    const rec = x.nadac;
    const id = datasetOf(rec);
    if (!id || !isIsoDate(rec.as_of_date)) continue;
    out.push(
      freeze({
        kind: 'nadac',
        href: nadacQueryUrl(id, x.ndc, rec.as_of_date),
        text: say('cite.check.nadac', { ndc: formatNdc(x.ndc), nadac_asof: rec.as_of_date }),
        // The datastore writes NADAC with five decimals, as the CSV does; Part D's API trims trailing
        // zeros (0.056431518); the Part B file writes three decimals; the negotiated price file six,
        // with thousands grouped. Each "says" writes the value the way its record does.
        says: say('cite.check.nadac.says', { value: rec.value.toFixed(5), unit: rec.per, eff: rec.effective_date }),
      }),
    );
  }
  for (const x of ends) {
    const id = x.row && x.row.identity;
    if (!id || !PACKAGE_NDC_RE.test(String(id.package_ndc)) || !id.labeler || !id.proprietary_name) continue;
    out.push(
      freeze({
        kind: 'fda',
        href: fdaNdcUrl(id.package_ndc),
        text: say('cite.check.fda', { package_ndc: id.package_ndc }),
        says: say('cite.check.fda.says', { brand: id.proprietary_name, labeler: id.labeler, package_ndc: id.package_ndc }),
      }),
    );
  }
  if (!m) return out;
  if (m.kind === 'part_d') {
    const dataset = PARTD_API_DATASETS[m.year];
    const seen = new Set();
    for (const pd of m.pds) {
      const key = `${pd.brand_name}|${pd.generic_name}`;
      if (seen.has(key) || !dataset || !pd.avg_per_unit || typeof pd.brand_name !== 'string' || typeof pd.generic_name !== 'string') continue;
      seen.add(key);
      out.push(
        freeze({
          kind: 'partd',
          href: partDRowUrl(dataset, pd.brand_name, pd.generic_name),
          text: say('cite.check.partd', { pd_year: m.year, partd_name: pd.brand_name === pd.generic_name ? pd.brand_name : `${pd.brand_name} / ${pd.generic_name}` }),
          says: say('cite.check.partd.says', { pd_year: m.year, value: decimalString(pd.avg_per_unit.value) }),
        }),
      );
      if (seen.size >= 3) break;
    }
  } else if (m.kind === 'mfp') {
    const rec = s.reference.range.min;
    const href = safeHref(s.reference.range.min.source_url);
    const hits = [];
    for (const x of m.entries) {
      const r = x.reference && x.reference.record;
      const ndc9 = x.row && x.row.mfp && x.row.mfp.ndc9;
      if (!r || !NDC9_RE.test(String(ndc9)) || !isIsoDate(r.effective_date)) continue;
      const k = `${ndc9}|${r.value}`;
      if (!hits.some((h) => h.k === k)) hits.push({ k, ndc9, r });
    }
    if (href && CMS_PAGE_RE.test(href) && hits.length) {
      const [y, mo, d] = hits[0].r.effective_date.split('-');
      out.push(
        freeze({
          kind: 'mfp',
          href,
          text: say('cite.check.mfp', { mfp_asof: rec.as_of_date }),
          says: say('cite.check.mfp.says', { ndc9: hits[0].ndc9, eff_file: `${Number(mo)}/${Number(d)}/${y}`, value: fileDecimal(hits[0].r.value, 6) }),
        }),
      );
    }
  } else if (m.kind === 'part_b') {
    const seen = new Set();
    for (const x of m.entries) {
      const pb = x.row && x.row.part_b;
      const lim = pb && pb.payment_limit;
      const href = lim && safeHref(lim.source_url);
      if (!lim || !href || !CMS_PAGE_RE.test(href) || !pb.hcpcs || seen.has(pb.hcpcs)) continue;
      seen.add(pb.hcpcs);
      out.push(
        freeze({
          kind: 'partb',
          href,
          text: say('cite.check.partb'),
          says: say('cite.check.partb.says', { file: lim.source_file, hcpcs: pb.hcpcs, value: Number(lim.value).toFixed(3), dosage: pb.hcpcs_dosage || lim.per }),
        }),
      );
      if (seen.size >= 3) break;
    }
  }
  return out;
}

/** The dated link: this card on the site, at its quantity, naming the NADAC file. Never an amount. */
export function datedLink(s) {
  const asOf = nadacFileDate(s);
  const q = s.quantity;
  const qty = q && !q.held && Number.isFinite(Number(q.qty)) ? String(q.qty) : '';
  return `${SITE_URL}${hashFor(s.name, qty, '', '', isIsoDate(asOf) ? asOf : '')}`;
}

/**
 * Everything "Use this number" shows for one card.
 * @param {object} s summarizeProduct() of the card, at its quantity
 * @param {{ build_id?: string|null, page_url?: string|null }} [opts] the page's build id
 *   (openbill.html's openbill-build block) and the product's drug page, if it has one
 * @returns {Readonly<object>} { summary, intro, quote: { lines, text }, can, cannot, link:
 *   { url, note }, footnote, apa, bibtex, checks: [{ kind, href, text, says }] }
 */
export function citeNumber(s, opts = {}) {
  if (!s || !s.nadac || !s.nadac.min || !s.quantity) throw new TypeError('citeNumber needs summarizeProduct() of the card');
  const nf = nadacFacts(s);
  const m = medicareFacts(s, nf.phrase);
  const quote = [line('cite.quote.nadac', say('cite.quote.nadac', { name: s.name, amount: nf.amount, state: nf.state, nadac_asof: nf.asOf, nadac_eff: nf.eff }))];
  if (m) quote.push(medicareQuote(m, s));
  else if (s.reference && typeof s.reference.reason === 'string' && s.reference.reason) quote.push(line('reference.reason', s.reference.reason));
  const cq = compareQuote(s);
  if (cq) quote.push(cq);
  // N5 (decision 95): the same-year multiple where the card shows it, after its lead when the card
  // leads with it; a bare number, never "×". Not on the extreme form: its sentence says OpenBill
  // gives no multiple to cite, and what makes that gap doubtful (units, strengths averaged under one
  // name) is in the same-year figure too (decision 99). The card shows it beside that caution.
  const sy = s.compare && s.compare.form === 'extreme' ? null : s.same_year;
  if (sy && !sy.missing) {
    if (s.compare && s.compare.lead) quote.push(line('cite.quote.same_year.lead', say('cite.quote.same_year.lead')));
    quote.push(
      line(
        'cite.quote.same_year',
        say('cite.quote.same_year', {
          pd_year: sy.pd_year,
          unit_word: s.unit_words.word,
          pd_unit: formatUnitPrice(sy.partd.value),
          multiple: multipleNumber(sy.record.value),
          mid_week: sy.mid_week,
          nadac_unit: formatUnitPrice(sy.nadac.value),
        }),
      ),
    );
  }
  // N7 (decision 92): the name's Part D total, as a sentence with its state and the line that it is
  // not your price; never an amount for the quantity, never in a multiple.
  const t = s.partd_total;
  if (t && t.record && isIsoDate(t.record.as_of_date)) {
    quote.push(line('cite.quote.partd_total', say('cite.quote.partd_total', { pd_year: t.pd_year, name: t.name, amount: t.amount, state: t.record.state, pd_asof: t.record.as_of_date })));
    if (t.outlier) quote.push(line('note.partd.total.outlier', say('note.partd.total.outlier', { pd_year: t.pd_year })));
  }

  const can = [line('cite.can.nadac', say('cite.can.nadac', { nadac_asof: nf.asOf, name: s.name, unit_amount: nf.unitAmount })), line('note.nadac.full', say('note.nadac.full'))];
  if (m) can.push(medicareCan(m, s));
  const c = s.compare;
  if (m && c && MULTIPLE_FORMS.has(c.form) && c.shown && typeof c.words === 'string' && / times$/.test(c.words)) can.push(line('cite.can.compare', say('cite.can.compare', { compare_words: c.words })));

  const url = datedLink(s);
  const buildId = typeof opts.build_id === 'string' && BUILD_ID_RE.test(opts.build_id) ? opts.build_id : say('cite.build.none');
  const authors = CITATION.authors;
  const doi = DOI_RE.test(CITATION.doi) ? CITATION.doi : '';
  const title = say('cite.title', { name: s.name }, m ? 0 : 1);
  const sources = [say('cite.source.nadac', { nadac_asof: nf.asOf, file: nf.files, nadac_eff: nf.eff, retrieved: nf.retrieved }), m ? medicareSource(m) : ''].filter(Boolean).join('; ');
  const year = nf.asOf.slice(0, 4);
  const footnote = say('cite.footnote', { author: authors.map((a) => `${a.given} ${a.family}`).join(', '), title, version: CITATION.version, build_id: buildId, link: url, sources, doi });
  const apa = say('cite.apa', { author: authors.map((a) => `${a.family}, ${a.given.slice(0, 1)}.`).join(', '), year, title, version: CITATION.version, build_id: buildId, link: url, doi, sources });
  const page = typeof opts.page_url === 'string' && PAGE_URL_RE.test(opts.page_url) ? opts.page_url : null;
  const fields = [
    ['author', bibtexEscape(authors.map((a) => `${a.family}, ${a.given}`).join(' and '))],
    ['title', `{${bibtexEscape(title)}}`],
    ['howpublished', bibtexEscape(say('cite.bibtex.how', { version: CITATION.version, build_id: buildId }))],
    ['year', year],
    ['doi', doi],
    ['url', page],
    ['note', bibtexEscape(say('cite.bibtex.note', { sources, link: url }))],
  ].filter(([, v]) => v);
  const bibtex = `@misc{${bibtexKey(s.name, nf.asOf)},\n${fields.map(([k, v]) => `  ${k.padEnd(12)} = {${v}}`).join(',\n')}\n}`;

  return freeze({
    summary: say('cite.summary'),
    intro: say('cite.intro'),
    quote: freeze({ lines: freeze(quote), text: quote.map((l) => l.text).join(' ') }),
    can: freeze(can),
    cannot: freeze(cannotList(s, m)),
    link: freeze({ url, note: nf.phrase ? say('cite.link.note', { qty_text: nf.phrase, nadac_asof: nf.asOf }, 0) : say('cite.link.note', { nadac_asof: nf.asOf }, 1) }),
    footnote,
    apa,
    bibtex,
    checks: freeze(checkLinks(s, nf, m)),
  });
}

/**
 * What a dated link's &asof= says about the card: null without one; 'bad' when it is not a date
 * (it is left out); 'same' when it names the NADAC file the page holds, so the figures shown are
 * the ones cited; 'differs' with both dates, "We don't know yet what this file said." and a link
 * to that file's record on data.medicaid.gov (decision 87: the page never works out an old figure).
 * @param {object} s summarizeProduct() of the card
 * @param {string|null|undefined} asof the address's &asof=, as written
 * @returns {Readonly<{ kind: 'bad'|'same'|'differs', asof: string|null, held: string, lines: readonly object[], link: object|null }>|null}
 */
export function asofView(s, asof) {
  if (asof === null || asof === undefined || asof === '') return null;
  const held = nadacFileDate(s);
  if (!isIsoDate(held)) return null;
  const text = String(asof);
  if (!isIsoDate(text)) return freeze({ kind: 'bad', asof: null, held, lines: freeze([line('cite.asof.bad', say('cite.asof.bad', { asof: clipText(text, 40), held }))]), link: null });
  if (text === held) return freeze({ kind: 'same', asof: text, held, lines: freeze([line('cite.asof.same', say('cite.asof.same', { asof: text }))]), link: null });
  const lines = freeze([line('cite.asof.differs', say('cite.asof.differs', { asof: text, held })), line('cite.asof.unknown', say('cite.asof.unknown'))]);
  const end = nadacEnds(s)[0];
  const rec = end ? end.nadac : s.nadac.min;
  const current = datasetOf(rec);
  const year = text.slice(0, 4);
  const id = year === held.slice(0, 4) && current ? current : NADAC_DATASETS[year] || null;
  let link = null;
  if (id && end) link = freeze({ href: nadacQueryUrl(id, end.ndc, text), text: say('cite.asof.link', { ndc: formatNdc(end.ndc), asof: text }) });
  else if (current) link = freeze({ href: rec.source_url, text: say('cite.asof.link.none') });
  return freeze({ kind: 'differs', asof: text, held, lines, link });
}
