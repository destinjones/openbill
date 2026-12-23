// The rules the page applies, as data (RULES, rendered verbatim on methodology.html) and as
// functions over linked rows of data/drugs.json (schema openbill.drugs/5, passed through
// linkRows() in pack.js so row.part_d and row.part_b carry their table entries and row.mfp the
// Medicare negotiated prices of the row's own NDC-9). Every calculated number is a record, so it
// carries its state, reason and sources. Every reader-facing sentence comes from words.js.
//
// Functions that may have nothing to show return { missing: true, reason } instead of a
// record; the page shows the reason ("We don't know yet") rather than a zero.
//
// The thresholds the owner may change are named constants here and in sources.js, each recorded
// in docs/DECISIONS.md as a default: EXTREME_HIGH and EXTREME_LOW, FEW_CLAIMS,
// NAME_WIDE_PRODUCT_FACTOR and NAME_WIDE_MAKER_FACTOR (FX-05), TIME_GAP_FACTOR (FX-04), the
// Medicaid fee set and tier (MEDICAID_FEE_TYPES, MEDICAID_FEE_TIER; F4) and, in sources.js,
// NADAC_STALE_AFTER_DAYS and NADAC_OUT_OF_DATE_AFTER_DAYS (FX-03).

import { makeRecord, deriveRecord, validateRecord, weakestState, formatRecordPrice, NEGOTIATED_PRICE_DP } from './provenance.js';
import { multiplyMoney, roundMoney, divideMoney, multiplyDecimal, subtractDecimal, roundHalfUp, decimalString, quantityProblem, formatMoney, formatFiledTotal, formatUnitPrice, formatMultiple, formatMultipleWithin, formatCount, formatPercent, formatDecimal } from './money.js';
import { daysBetween, isIsoDate, parsePeriod } from './dates.js';
import { SOURCE_INFO } from './sources.js';
import { totalsName, totalUnderName } from './totals.js';
import { formatNdc, isNdc11 } from './ndc.js';
import { SLOTS, EXTREME_HEADLINE, NOT_YOUR_PRICE, say, fill, swap, quarterText, unitWords, qtyWords, dayWords, fillNumber } from './words.js';

/** Starting quantity for oral tablets and capsules NADAC prices per EA (see defaultQuantity). */
export const DEFAULT_EA_QUANTITY = 30;

/** Starting quantity for anything else NADAC prices per EA: kits, pens, syringes, vials, patches … */
export const DEFAULT_EA_OTHER_QUANTITY = 1;

/**
 * The fewest identical bottles, tubes, vials, jars or ampules in a carton, box, package or tray
 * that make it a wholesale multi-pack, whose one inner unit a card priced per ML or GM starts at
 * (packageStart(), decision 49).
 */
export const WHOLESALE_MIN_UNITS = 10;

/** The quantity buttons a card offers next to the number box (defaultQuantity().chips). */
export const QUANTITY_CHIPS = Object.freeze({
  oral: Object.freeze([30, 60, 90]),
  other: Object.freeze([1, 2, 3]),
  none: Object.freeze([]),
});

/** An estimated comparison at or above this multiple leads with the extreme-gap headline. */
export const EXTREME_HIGH = 20;

/** An estimated comparison at or below this multiple leads with the extreme-gap headline. */
export const EXTREME_LOW = 0.2;

/**
 * A product whose middle NADAC is this many times the middle NADAC of the other products CMS
 * averages under the same Part D name carries the name-outlier caveat in its comparison record.
 */
export const NAME_OUTLIER_FACTOR = 20;

/**
 * A Part D name with fewer claims than this in its data year adds compare.partd.few_claims under
 * the comparison; the multiple stays (owner call 7). A default the owner may change.
 */
export const FEW_CLAIMS = 100;

/**
 * FX-05 rule b3: the products under one Part D name have middle NADAC prices this many times
 * apart or more, so one average does not fit them (owner call 1). A default the owner may change.
 */
export const NAME_WIDE_PRODUCT_FACTOR = 3;

/**
 * FX-05 rule d: the name's average is this many times or more the average of the maker at the
 * middle of the name's claims (owner call 1). A default the owner may change.
 */
export const NAME_WIDE_MAKER_FACTOR = 1.5;

/**
 * FX-04: a product's NADAC moved this many times or more (max ÷ min) across the weekly files of
 * the current NADAC year, so it gets no multiple against a past Part D year (owner call 4). A
 * default the owner may change.
 */
export const TIME_GAP_FACTOR = 3;

/**
 * N5 (decision 95, owner call 95-2): "Most of this gap is time." leads a plain Part D comparison when
 * its multiple and the same-year multiple are more than this many times apart and the same-year one
 * is nearer 1 than the square root of the card's (sameYearLeads). A default the owner may change.
 */
export const SAME_YEAR_LEAD_FACTOR = 1.25;

/**
 * N5 (decision 95, the spec's trigger, owner call 95-3): the since-January line shows when the
 * product's weekly NADAC (the lower middle of its NDCs' values in each weekly file of the year) is
 * at least this many times higher at its highest than at its lowest (productWeeklyMove).
 */
export const SINCE_JANUARY_FACTOR = 1.25;

/**
 * F4: which entries of CMS's state Medicaid table give the median dispensing fee: the 50 states
 * and DC (types 'state' and 'DC'), not the territories. Texas, which gives only a formula, has no
 * figure and drops out (owner call 2). A default the owner may change.
 */
export const MEDICAID_FEE_TYPES = Object.freeze(['state', 'DC']);

/** F4: the tier used from a state that sets several: its lowest standard tier (owner call 2). */
export const MEDICAID_FEE_TIER = 'fee_low';

/** F4: the other tier, whose median the panel gives beside the one used (owner call 20). */
export const MEDICAID_FEE_OTHER_TIER = 'fee_high';

/**
 * A comparison multiple as the hero shows it ("13.1×"): formatMultiple(), except that a ratio
 * strictly between EXTREME_LOW and EXTREME_HIGH gets as many more decimals as it takes not to be
 * shown as a threshold or beyond (0.2046 is "0.205×", not "0.20×"; 19.97 is "19.97×", not
 * "20.0×"). The thresholds are tested on the unrounded ratio, so the shown multiple and the
 * extreme-gap headline never disagree. Sentences and screen-reader text use multipleWords().
 * @param {number} ratio
 * @returns {string}
 */
export function formatSpreadMultiple(ratio) {
  return formatMultipleWithin(ratio, EXTREME_LOW, EXTREME_HIGH);
}

/**
 * The multiple as a bare number, for "{multiple} times" in a sentence: 13.067 → "13.1". Words,
 * not signs (the spec's rule for sentences and screen-reader text): a ratio under 0.005, which
 * the hero shows as "<0.01×", is "less than 0.01", since a screen reader may skip the "<" and
 * read "0.01 times" (stage 2 review, behaviour F-E).
 * @param {number} ratio
 * @returns {string}
 */
export function multipleNumber(ratio) {
  const n = formatSpreadMultiple(ratio).replace(/×$/, '');
  return n.startsWith('<') ? `less than ${n.slice(1)}` : n;
}

/**
 * The multiple in words, as sentences and screen-reader text say it: 13.067 → "13.1 times".
 * @param {number} ratio
 * @returns {string}
 */
export function multipleWords(ratio) {
  return `${multipleNumber(ratio)} times`;
}

/** Below this, Medicare Part D's figure per unit reads as lower than the average invoice price (describeSpread's "less" form). */
export const BASE_RATE_BELOW = 0.95;

/**
 * W06 (the press kit's base rate): where one card's Part D multiple stands among every card that
 * shows one. Each card counts once, by the multiple it shows (the low end of a range across NDCs),
 * so the figures count exactly what the cards show: how many there are (`n`), their median (the
 * mean of the two middle ones when `n` is even), how many are at or above this card's own and
 * that share of `n` as a whole percent rounded up (so the card itself never counts as 0%), and
 * how many are below BASE_RATE_BELOW. Null when this card shows no Part D multiple.
 * @param {object[]} summaries summarizeProduct() of every card, at its starting quantity
 * @param {object} card summarizeProduct() of the card in question (one of `summaries`)
 * @returns {{ n: number, median: number, mine: number, at_or_above: number, at_or_above_pct: number, below: number }|null}
 */
export function multipleBaseRate(summaries, card) {
  const partD = (x) => Boolean(x && x.compare && x.compare.shown && x.compare.kind === 'part_d' && x.compare.multiple);
  if (!Array.isArray(summaries)) throw new TypeError('multipleBaseRate needs a list of summaries');
  if (!partD(card)) return null;
  const values = summaries.filter(partD).map((x) => x.compare.multiple.min.value).sort((a, b) => a - b);
  const n = values.length;
  if (!n) return null;
  const mine = card.compare.multiple.min.value;
  const median = n % 2 ? values[(n - 1) / 2] : (values[n / 2 - 1] + values[n / 2]) / 2;
  const atOrAbove = values.filter((v) => v >= mine).length;
  return Object.freeze({ n, median, mine, at_or_above: atOrAbove, at_or_above_pct: Math.ceil((100 * atOrAbove) / n), below: values.filter((v) => v < BASE_RATE_BELOW).length });
}

const days = dayWords;

/** The most a reader can enter as what they were charged, in dollars (paidComparison). */
export const PAID_MAX_USD = 100000;

// The spec gives some rules as one text whose first sentence is the title.
function titled(key) {
  const text = SLOTS[key].text;
  const i = text.indexOf('. ');
  return Object.freeze({ title: text.slice(0, i), rest: text.slice(i + 2) });
}

function firstSentence(text) {
  const i = text.indexOf('. ');
  return i < 0 ? text : text.slice(0, i + 1);
}

const REFERENCE_RULE = titled('method.rule.reference');
const EXTREME_RULE = titled('method.rule.extreme');
const NEGOTIATED_RULE = titled('method.rule.negotiated');
const NAME_WIDE_RULE = titled('method.rule.name_wide');
const TIME_GAP_RULE = titled('method.rule.time_gap');
const SAME_YEAR_RULE = titled('method.rule.same_year');
const SINCE_JANUARY_RULE = titled('method.rule.since_january');
const PAID_RULE = titled('method.rule.paid.summary');
// The negotiated-price rule's text carries its formula: "Formula: <formula>. Rows whose …".
const NEGOTIATED_FORMULA = /Formula: (.+?)\. /.exec(NEGOTIATED_RULE.rest)[1];
// $10.50, the fee F4 adds (owner call 2); the rule texts name it, and medicaidFormula() checks the
// table's median against it.
const F4_FEE_TEXT = '$10.50';

/**
 * @typedef {object} Rule
 * @property {string} id           anchor on methodology.html (source_url of calculated records)
 * @property {string} title
 * @property {string} summary      one sentence; the first sentence of a calculated record's reason
 * @property {string} formula      the arithmetic in one line
 * @property {string} description  plain English for a lay reader, rendered on methodology.html
 */

/** @type {readonly Rule[]} */
export const RULES = Object.freeze([
  Object.freeze({
    id: 'unit-total',
    title: 'Pack total',
    summary: 'Pack total: the price per unit times the quantity entered, rounded half-up to the cent.',
    formula: 'pack total = quantity × price per unit, rounded half-up to the cent',
    description:
      'The price for the quantity you enter is the price per unit times that quantity, worked out exactly and then rounded to the nearest cent, with a half cent rounding up. That is your own arithmetic on a published price, not a new estimate, so the total keeps the label (filed, derived or estimated), the source and the dates of the price per unit it multiplies, and its explanation shows the multiplication. A total above zero but under half a cent is shown as “<$0.01”, never as $0.00.',
  }),
  Object.freeze({
    id: 'default-quantity',
    title: 'Starting quantity',
    // FX-01, FX-02; facts: none (a rule of this page)
    summary: say('method.qty.summary'),
    formula: `per EA, an oral tablet, capsule, lozenge or troche, or a tablet or film taken under the tongue or against the cheek: the count in one package when every FDA-listed NDC gives the same count under ${DEFAULT_EA_QUANTITY}, else ${DEFAULT_EA_QUANTITY}; anything else per EA: ${DEFAULT_EA_OTHER_QUANTITY}, a placeholder; per ML or GM: the amount in one package (in one inner unit of a wholesale case or multi-pack), when every package description of the product agrees; otherwise 1, a placeholder; a placeholder that is not an oral tablet or capsule starts at Medicaid’s average fill instead when it is known (medicaid-fill, decision 94)`,
    // FX-01, FX-02; facts: nadac-25 (the NADAC gloss); the rest is a rule of this page
    // The first rule methodology.html shows, so it spells out the abbreviations the spec's texts use.
    description: `Before you type a quantity, each card fills one in for you. Below, CMS is the Centers for Medicare & Medicaid Services, FDA is the U.S. Food and Drug Administration, and an NDC (National Drug Code) is the number that identifies one drug package. ${say('method.qty.nadac_gloss')} prices each drug per EA (each: one tablet, capsule, patch or other single unit), per ML (milliliter) or per GM (gram). For an oral tablet or capsule priced per EA ${say('method.qty.rule30')}, with buttons for ${QUANTITY_CHIPS.oral.join(', ')}. ${say('method.qty.fda_count')} An oral tablet or capsule means that every NDC of the product the FDA NDC Directory (the U.S. Food and Drug Administration’s list of drug packages, each identified by its NDC, the National Drug Code printed on the package) lists has a tablet or capsule dosage form of any kind (film coated, extended or delayed release, orally disintegrating, chewable), or is a lozenge or troche, with the route ORAL, or is a tablet or film with the route SUBLINGUAL or BUCCAL (taken under the tongue or against the cheek, and counted like one that is swallowed). When more than half of those NDCs are such a form and the product’s NADAC description says tablet or capsule, the others are treated as errors in FDA’s listing: the card starts at ${DEFAULT_EA_QUANTITY} and its explanation names each of them. For a product FDA does not list, its NADAC description must name such a form (TABLET, CAPSULE, CAPLET, SOFTGEL, ODT …) and no other form or route, except SL, SUBLINGUAL or BUCCAL next to a tablet or film. Anything else priced per EA, such as a kit, pen, syringe, vial, patch, inhaler or suppository, starts at ${DEFAULT_EA_OTHER_QUANTITY}, with buttons for ${QUANTITY_CHIPS.other.join(', ')}: ${DEFAULT_EA_QUANTITY} of them could be many months of supply, and for some of them NADAC’s EA is the whole package, for others one dose in it. When neither FDA nor the NADAC description says what the product is, the card starts at ${DEFAULT_EA_OTHER_QUANTITY} too and says so. For ML and GM it starts at the amount in one package, read from the package description in the FDA NDC Directory: “5 SYRINGE in 1 CARTON / 3 mL in 1 SYRINGE” is 15 mL. When that package is a wholesale pack (a shipping case, or a carton, box, package or tray of at least ${WHOLESALE_MIN_UNITS} identical bottles, tubes, vials, jars or ampules), it counts the amount in one of them instead: “40 CARTON in 1 CASE / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE” is 60 g, not 2,400 g. That is used only when every NDC of the product listed there gives the same amount; otherwise the whole packages decide, and when those differ too the card starts at 1. ${say('method.qty.placeholder')} ${say('method.qty.fill')} It is a starting point, not your prescription: change it to match what you were given.`,
  }),
  Object.freeze({
    id: 'medicaid-fill',
    // N4 (decision 94); facts: sdud-01, sdud-02, sdud-03
    title: say('method.rule.fill.title'),
    summary: say('method.rule.fill.summary'),
    formula: say('method.rule.fill.formula'),
    description: say('method.rule.fill.description'),
  }),
  Object.freeze({
    id: 'reference-price',
    // F3, FX-06; facts: see the method.rule.reference slot in words.js
    title: REFERENCE_RULE.title,
    summary: firstSentence(REFERENCE_RULE.rest),
    formula:
      'Medicare figure = the negotiated price per unit when every NDC of the product has one in force, else Part D’s gross cost per unit if usable, else Part B’s payment limit per unit if usable, else none',
    description: REFERENCE_RULE.rest,
  }),
  Object.freeze({
    id: 'negotiated-price',
    // F3; facts: see the method.rule.negotiated and panel.mfp.how_paid slots in words.js
    title: NEGOTIATED_RULE.title,
    summary: firstSentence(NEGOTIATED_RULE.rest),
    formula: NEGOTIATED_FORMULA,
    description: `${NEGOTIATED_RULE.rest} ${say('panel.mfp.how_paid')}`,
  }),
  Object.freeze({
    id: 'part-b-per-nadac-unit',
    title: 'Part B payment limit per NADAC unit',
    summary: 'The Medicare Part B payment limit per HCPCS billing unit, converted to dollars per NADAC unit for the same NDC using the billing units and package size from the CMS NDC-HCPCS crosswalk.',
    formula: 'price per unit = payment limit × billing units in the package ÷ (amount in one item × number of items)',
    description:
      'Medicare Part B sets a payment limit per HCPCS billing unit. HCPCS is the coding system Medicare uses for billing, and a billing unit is an amount such as “10 MG”. NADAC is per tablet (EA), milliliter (ML) or gram (GM) instead. To compare the two, OpenBill uses the CMS NDC-HCPCS crosswalk, a CMS table that gives, for each NDC (National Drug Code, the number on the package), the billing code it is billed under and how many billing units the whole package holds. The price per NADAC unit is the limit times the billing units in the whole package, divided by the amount in the package (the amount in one item times the number of items). This is done only when OpenBill could confirm, from the package description in the FDA NDC Directory (the U.S. Food and Drug Administration’s list of drug packages), that the package amount is in the same unit NADAC uses.',
  }),
  Object.freeze({
    id: 'part-b-coinsurance',
    title: 'Part B coinsurance',
    summary: 'The coinsurance share of the Medicare Part B payment limit per HCPCS billing unit, using the coinsurance percentage printed in the CMS payment limit file; deductibles and other coverage change what a person actually owes.',
    formula: 'coinsurance = payment limit × coinsurance percentage ÷ 100',
    description:
      'Coinsurance is the share of the Part B payment limit a patient owes after meeting the deductible: the payment limit per billing unit times the coinsurance percentage printed for that billing code in the CMS payment limit file (usually 20%). Deductibles, supplemental insurance and other coverage change what a person actually owes.',
  }),
  Object.freeze({
    // The id and the #spread anchor stay; the words are the spec's (F1, F2, FX-06).
    id: 'spread',
    title: say('method.rule.compare.title'),
    summary: say('method.rule.compare.summary'),
    formula: say('method.rule.compare.formula'),
    // facts: see the method.rule.compare slot in words.js
    description: say('method.rule.compare'),
  }),
  Object.freeze({
    id: 'extreme-gap',
    // facts: see the method.rule.extreme slot in words.js
    title: EXTREME_RULE.title,
    summary: firstSentence(EXTREME_RULE.rest),
    formula: `estimated multiple ≥ ${EXTREME_HIGH} or ≤ ${EXTREME_LOW} → the comparison leads with “${EXTREME_HEADLINE}”; the multiple stays, with the warning`,
    description: EXTREME_RULE.rest,
  }),
  Object.freeze({
    id: 'name-wide-average',
    // FX-05 (owner call 1); facts: see the method.rule.name_wide slot in words.js
    title: NAME_WIDE_RULE.title,
    summary: firstSentence(NAME_WIDE_RULE.rest),
    formula: `no multiple when, under one Part D name, some product reads ≥ 1.05 times and another < 0.95 times; or the highest product’s middle NADAC ÷ the lowest’s ≥ ${NAME_WIDE_PRODUCT_FACTOR}; or the Part D average ÷ the average of the maker at the middle of the name’s claims ≥ ${NAME_WIDE_MAKER_FACTOR}`,
    description: NAME_WIDE_RULE.rest,
  }),
  Object.freeze({
    id: 'time-gap',
    // FX-04 (owner call 4); facts: see the method.rule.time_gap slot in words.js
    title: TIME_GAP_RULE.title,
    summary: firstSentence(TIME_GAP_RULE.rest),
    formula: `no multiple against Part D when any NDC’s highest weekly NADAC ÷ its lowest, or the product’s weekly lower-median NADAC’s highest ÷ lowest, is ≥ ${TIME_GAP_FACTOR} across the current NADAC year’s weekly files`,
    description: TIME_GAP_RULE.rest,
  }),
  Object.freeze({
    id: 'same-year',
    // N5 (decision 95), amends decisions 1 and 26; facts: see the method.rule.same_year slot in words.js
    title: SAME_YEAR_RULE.title,
    summary: firstSentence(SAME_YEAR_RULE.rest),
    formula: `same-year multiple = Part D’s average per unit for its data year ÷ the lower middle NADAC per unit of the product’s NDCs in NADAC’s weekly file of that year on or after 1 July, as filed; estimated; “Most of this gap is time.” leads a plain comparison when the two multiples are more than ${SAME_YEAR_LEAD_FACTOR} times apart and |ln(same-year multiple)| ≤ |ln(the card’s multiple)| ÷ 2`,
    description: SAME_YEAR_RULE.rest,
  }),
  Object.freeze({
    id: 'since-january',
    // N5 (decision 95); facts: see the method.rule.since_january slot in words.js
    title: SINCE_JANUARY_RULE.title,
    summary: firstSentence(SINCE_JANUARY_RULE.rest),
    formula: `shown when the highest ÷ the lowest of the product’s weekly lower-middle NADAC across the year’s weekly files ≥ ${SINCE_JANUARY_FACTOR}, every NDC of the product in the year’s first weekly file had one value there, the card has one NADAC price today and the two differ; from = that value × the quantity, to = today’s × the quantity, each rounded half-up to the cent (per unit when there is no quantity)`,
    description: SINCE_JANUARY_RULE.rest,
  }),
  Object.freeze({
    // Replaces decision 39's estimate (F4, decision 61); its old anchor's links become #medicaid-fee-estimate.
    id: 'medicaid-fee-estimate',
    title: say('method.rule.f4.title'),
    // facts: mcd-20, mcd-25 (see the method.rule.f4.summary slot in words.js)
    summary: say('method.rule.f4.summary'),
    formula: say('method.rule.f4.formula'),
    description: say('panel.f4', { fee: F4_FEE_TEXT }),
  }),
  Object.freeze({
    id: 'what-you-paid',
    title: PAID_RULE.title,
    summary: PAID_RULE.rest,
    formula: 'rows sorted by low bound, ties in the order generic NADAC, NADAC, estimate, Medicare, yours; difference = your amount − quantity × NADAC per unit (unrounded), and the same for the generic’s NADAC, shown to the cent; no multiple',
    description: say('method.rule.paid'),
  }),
  Object.freeze({
    // N1 (decision 84); facts: nadac-25 (see the method.rule.generic slots in words.js)
    id: 'generic-gap',
    title: say('method.rule.generic.title'),
    summary: say('method.rule.generic.summary'),
    formula: say('method.rule.generic.formula'),
    description: say('method.rule.generic'),
  }),
  Object.freeze({
    // N3 (decision 88): listTotal() in src/core/list.js; facts: nadac-25
    id: 'list-total',
    title: say('method.rule.list.title'),
    summary: say('method.rule.list.summary'),
    formula: say('method.rule.list.formula'),
    description: say('method.rule.list'),
  }),
  Object.freeze({
    id: 'freshness',
    title: 'Freshness',
    summary: `A figure is stale when its age, counted from the NADAC file date, the start of the Part B quarter or the end of the Part D data year, passes its source’s limit; a NADAC figure more than ${SOURCE_INFO.nadac.out_of_date_after_days} days old is out of date.`,
    formula: `age = today − the source’s date, in whole days; stale when age > the source’s limit (${days(SOURCE_INFO.nadac.stale_after_days)} for NADAC, ${days(SOURCE_INFO.asp_limits.stale_after_days)} for Part B, ${days(SOURCE_INFO.partd.stale_after_days)} for Part D); NADAC out of date when age > ${SOURCE_INFO.nadac.out_of_date_after_days} days`,
    // FX-03; facts: nadac-14 (CMS posts NADAC weekly)
    description: say('method.rule.freshness'),
  }),
]);

// deriveRecord() opens a reason with rule.description; calculated records open with the
// one-sentence summary, and methodology.html carries the full description.
function ruleFor(id) {
  const r = RULES.find((x) => x.id === id);
  if (!r) throw new Error(`no rule ${id}`);
  return { id: r.id, description: r.summary };
}

/**
 * @typedef {{ missing: true, reason: string }} Missing
 */

function missing(reason, extra) {
  return Object.freeze({ missing: true, reason, ...(extra || {}) });
}

function usable(rec, kind) {
  return Boolean(rec) && validateRecord(rec).length === 0 && rec.kind === kind;
}

function assertRecord(rec, kind, what) {
  const p = validateRecord(rec);
  if (p.length) throw new Error(`${what} is not a valid record: ${p.join('; ')}`);
  if (rec.kind !== kind) throw new Error(`${what} must be kind ${kind}, got ${rec.kind}`);
}

// An unlinked v3 row has part_d = { key, basis } and part_b without its table fields. Reading
// it as if linked would report "no Part D figure", which is false; refuse instead.
function assertLinked(row) {
  if (!row) return;
  const pd = row.part_d;
  if (pd && 'key' in pd && !('avg_per_unit' in pd) && !('brand_name' in pd)) {
    throw new Error(`row ${row.ndc}: part_d is not linked; pass the doc through linkRows() in pack.js first`);
  }
  const pb = row.part_b;
  if (pb && !('payment_limit' in pb) && !('hcpcs_dosage' in pb) && !('labelers' in pb)) {
    throw new Error(`row ${row.ndc}: part_b is not linked; pass the doc through linkRows() in pack.js first`);
  }
}

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function distinctSorted(values) {
  return [...new Set(values.filter((v) => v !== null && v !== undefined && v !== ''))].sort(cmp);
}

function showNdc(ndc) {
  return isNdc11(ndc) ? formatNdc(ndc) : String(ndc);
}

/**
 * Pack total: unit price × quantity. Multiplying a price by the quantity the reader picked is
 * the reader's own arithmetic, not a rule, so the total keeps the state and every source
 * field of `record` (source_name, source_url, source_file, the dates, period); only value,
 * reason and per change. The value is the exact product rounded half-up to cents. A product
 * above zero that rounds to $0.00 keeps its exact value instead, so formatMoney() shows it as
 * "<$0.01", never "$0.00". The reason shows the multiplication ("60 × $0.01451 per EA,
 * rounded to cents: $0.87 …") followed by the unit price's own reason; `per` is
 * "<qty> <unit>", e.g. "60 EA". Missing for an unusable quantity. Throws if `record` is not a
 * valid usd record.
 * @param {object} record usd record, e.g. row.nadac
 * @param {number|string} qty
 * @returns {object|Missing}
 */
export function unitTotal(record, qty) {
  assertRecord(record, 'usd', 'unitTotal record');
  const problem = quantityProblem(qty);
  if (problem) return missing(problem);
  const exact = multiplyMoney(record.value, qty);
  const rounded = roundMoney(exact);
  const q = formatCount(Number(decimalString(qty)));
  const price = `${formatRecordPrice(record)}${record.per ? ` per ${record.per}` : ''}`; // a negotiated price keeps its 6 places (fact mfp-26)
  const exactText = `$${formatCount(exact)}`; // exact, with thousands separators like the rounded total
  let value;
  let arithmetic;
  if (rounded > 0) {
    value = rounded;
    arithmetic =
      `${q} × ${price}, rounded to cents: ${formatMoney(rounded)}` +
      (rounded === exact ? '.' : ` (exactly ${exactText}, rounded half-up).`);
  } else {
    value = exact;
    arithmetic = `${q} × ${price} = ${exactText}, which is under half a cent, so it is shown as <$0.01 rather than rounded to $0.00.`;
  }
  return makeRecord({
    ...record,
    value,
    reason: `${arithmetic} The price per unit: ${record.reason}`,
    per: record.per ? `${decimalString(qty)} ${record.per}` : undefined,
  });
}

// ---- F4: NADAC plus the median Medicaid dispensing fee ----------------------------------------

/**
 * @typedef {object} MedicaidFee
 * @property {object} record     the median fee: a derived usd record per prescription
 *                               (source_url methodology.html#medicaid-fee-estimate), $10.50 in this build
 * @property {number} value      the median, in dollars (10.5)
 * @property {string} text       formatMoney(value), "$10.50"
 * @property {boolean} filed_value true when both middle fees are the same filed fee, so the
 *                               median is a fee states really set (Kansas, South Carolina, South Dakota)
 * @property {readonly string[]} middle   the jurisdictions whose fee is the median value
 * @property {{ low: object, high: object }} range  the lowest and highest fee used (filed records;
 *                               Ohio $8.30 and Montana $12.83), for panel.f4.range
 * @property {{ value: number, text: string }} other_tier  the median with each tiered state's
 *                               highest tier instead (MEDICAID_FEE_OTHER_TIER): 10.755, "$10.76 (exactly $10.755)"
 * @property {{ jurisdiction: string, value: number }|null} top_tier  the highest fee of any tier ($22.17, Alaska)
 * @property {readonly { jurisdiction: string, type: string, reason: string }[]} excluded
 *                               the entries left out and why (Texas: a formula only; Guam and Puerto Rico: territories)
 * @property {{ entries: number, used: number, at_or_below: number, at_or_above: number, equal: number,
 *             tiered: number, nadac_named: { yes: number, no: number, partial: number } }} counts
 *                               entries is every jurisdiction in the table (53); used the fees in the median (50)
 */

function feeTableEntries(feesTable) {
  if (!feesTable || typeof feesTable !== 'object' || Array.isArray(feesTable)) throw new TypeError('the Medicaid fee table must be the doc’s medicaid_dispensing_fees object');
  return Object.values(feesTable)
    .filter((e) => e && typeof e === 'object' && typeof e.jurisdiction === 'string')
    .sort((a, b) => cmp(a.jurisdiction, b.jurisdiction));
}

function medianOf(values) {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (n % 2) return { value: v[(n - 1) / 2], lo: v[(n - 1) / 2], hi: v[(n - 1) / 2] };
  const lo = v[n / 2 - 1];
  const hi = v[n / 2];
  // Exact half of the sum of two cent amounts: at most three decimals.
  return { value: divideMoney(Number(multiplyDecimal(lo, 100)) + Number(multiplyDecimal(hi, 100)), 200, 3), lo, hi };
}

const exactlyText = (v) => (roundMoney(v) === v ? formatMoney(v) : `${formatMoney(v)} (exactly $${formatDecimal(v)})`);

/**
 * The median Medicaid professional dispensing fee F4 adds (owner call 2): over the entries of
 * CMS's state table whose type is in MEDICAID_FEE_TYPES (the 50 states and DC) and that give a
 * dollar figure on MEDICAID_FEE_TIER (each state's lowest standard tier). Texas gives only a
 * formula and drops out; the territories are left out by type. Pure; throws on a table that is
 * not the doc's medicaid_dispensing_fees object or has no usable fee.
 * @param {object} feesTable data/drugs.json → medicaid_dispensing_fees
 * @returns {MedicaidFee}
 */
export function medicaidFeeMedian(feesTable) {
  const entries = feeTableEntries(feesTable);
  const used = [];
  const excluded = [];
  for (const e of entries) {
    if (!MEDICAID_FEE_TYPES.includes(e.type)) {
      excluded.push(Object.freeze({ jurisdiction: e.jurisdiction, type: e.type, reason: `a ${e.type}, not one of the 50 states or DC` }));
    } else if (!usable(e[MEDICAID_FEE_TIER], 'usd')) {
      excluded.push(
        Object.freeze({
          jurisdiction: e.jurisdiction,
          type: e.type,
          reason: e.formula ? 'the table gives its fee only as a formula, with no dollar values' : 'the table gives no dollar figure for its fee',
        }),
      );
    } else {
      used.push(e);
    }
  }
  if (!used.length) throw new Error('the Medicaid fee table has no usable fee');
  const lowFee = (e) => e[MEDICAID_FEE_TIER];
  const otherFee = (e) => (usable(e[MEDICAID_FEE_OTHER_TIER], 'usd') ? e[MEDICAID_FEE_OTHER_TIER] : e[MEDICAID_FEE_TIER]);
  const m = medianOf(used.map((e) => lowFee(e).value));
  const other = medianOf(used.map((e) => otherFee(e).value));
  const middle = used.filter((e) => lowFee(e).value === m.value).map((e) => e.jurisdiction);
  const byValue = [...used].sort((a, b) => lowFee(a).value - lowFee(b).value || cmp(a.jurisdiction, b.jurisdiction));
  const midRecords = [lowFee(byValue[Math.floor((used.length - 1) / 2)]), lowFee(byValue[Math.floor(used.length / 2)])];
  const n = used.length;
  const record = deriveRecord({
    value: m.value,
    kind: 'usd',
    per: 'prescription',
    rule: {
      id: 'medicaid-fee-estimate',
      description: 'The median professional dispensing fee of the 50 states and DC in CMS’s table of state Medicaid reimbursement, each on its lowest standard tier.',
    },
    inputs: midRecords[0] === midRecords[1] ? [midRecords[0]] : midRecords,
    comparable: true,
    // facts: mcd-25
    detail: `The median of the ${formatCount(n)} professional dispensing fees of the 50 states and DC in CMS’s table (${excluded
      .filter((x) => MEDICAID_FEE_TYPES.includes(x.type))
      .map((x) => `${x.jurisdiction} left out: ${x.reason}`)
      .join('; ')}), each on its lowest standard tier: the two middle fees are ${formatMoney(m.lo)} and ${formatMoney(m.hi)}, so the median is ${formatMoney(m.value)}${middle.length ? `, a fee ${middle.join(', ')} set${middle.length === 1 ? 's' : ''} exactly` : ''}`,
  });
  const allFees = entries.flatMap((e) => [e.fee_low, e.fee_high].filter((r) => usable(r, 'usd')).map((r) => ({ jurisdiction: e.jurisdiction, value: r.value })));
  const top = allFees.sort((a, b) => b.value - a.value || cmp(a.jurisdiction, b.jurisdiction))[0] || null;
  const named = { yes: 0, no: 0, partial: 0 };
  for (const e of entries) if (Object.prototype.hasOwnProperty.call(named, e.nadac_named)) named[e.nadac_named]++;
  return Object.freeze({
    record,
    value: m.value,
    text: formatMoney(m.value),
    filed_value: m.lo === m.hi,
    middle: Object.freeze(middle),
    range: Object.freeze({ low: lowFee(byValue[0]), high: lowFee(byValue[byValue.length - 1]), low_jurisdiction: byValue[0].jurisdiction, high_jurisdiction: byValue[byValue.length - 1].jurisdiction }),
    other_tier: Object.freeze({ value: other.value, text: exactlyText(other.value) }),
    top_tier: top ? Object.freeze(top) : null,
    excluded: Object.freeze(excluded),
    counts: Object.freeze({
      entries: entries.length,
      used: n,
      at_or_below: used.filter((e) => lowFee(e).value <= m.value).length,
      at_or_above: used.filter((e) => lowFee(e).value >= m.value).length,
      equal: middle.length,
      tiered: entries.filter((e) => e.tiered === true).length,
      nadac_named: Object.freeze(named),
    }),
  });
}

const cents = (dollars) => Number(multiplyDecimal(roundMoney(dollars), 100));
const fromCents = (c) => divideMoney(c, 100, 2);

/**
 * @typedef {object} MedicaidEstimate
 * @property {boolean} held        true on a placeholder quantity (owner call 12): no figure; the
 *                                 card shows value ("We don't know yet") and held_line (f4.held)
 * @property {string} [value]      on a held estimate: say('value.unknown')
 * @property {string} [held_line]  on a held estimate: say('f4.held')
 * @property {number} [qty]
 * @property {object} [min]        usd record, always `estimated`, per "<qty> <unit>": the rounded
 *                                 NADAC total of the cheapest NDC + the median fee
 * @property {object} [max]        the same for the dearest NDC
 * @property {boolean} [same]
 * @property {MedicaidFee} fee     medicaidFeeMedian(feesTable)
 * @property {string} [formula]    f4.formula or f4.formula.range, filled ("$3.56 NADAC + $10.50 median
 *                                 Medicaid dispensing fee = $14.06")
 * @property {{ lo: number, hi: number, text: string }} [state_range]  the same fill on the lowest
 *                                 and the highest lowest-tier fee (panel.f4.range)
 * @property {{ key: string, text: string }[]} lines   the card's lines, in order: label, the hero
 *                                 note (note.f4.hero), the per-fill note, the fee table's date line
 * @property {{ key: string, text: string }[]} panel   panel.f4 and panel.f4.range, filled
 */

/**
 * F4: the average invoice price for the amount shown plus the median Medicaid dispensing fee, once
 * per fill (docs/DECISIONS.md, decision 61: replaces decision 39's estimate). Always estimated, never a cash
 * price, and nothing is compared with it as a multiple. In integer cents: the NADAC total rounded
 * half-up to the cent, plus the fee.
 * - packRange: summarizeProduct().pack ({ qty, min, max, same } of usd records) or Missing.
 * - feesTable: data/drugs.json → medicaid_dispensing_fees.
 * - opts.placeholder: the quantity is a placeholder (FX-01), so the figure is withheld (owner
 *   call 12): { held: true, … } with the fee and its panel text still given.
 * - opts.otc: NADAC classes some NDC as sold without a prescription; the estimate keeps the
 *   prescription fee and says so (note.f4.otc, `otc_line`; stage 2 review F-L, owner call in
 *   decision 77: the alternative is to withhold F4 on these products).
 * Returns Missing (with the pack's reason) when there is no pack total, else a MedicaidEstimate.
 * Aripiprazole 10 mg × 30: $3.56 + $10.50 = $14.06.
 * @param {object} packRange
 * @param {object} feesTable
 * @param {{ placeholder?: boolean }} [opts]
 * @returns {MedicaidEstimate|Missing}
 */
export function medicaidFormula(packRange, feesTable, opts = {}) {
  const fee = medicaidFeeMedian(feesTable);
  const feeVars = { fee: fee.text };
  // facts: mcd-20, mcd-25 (panel.f4 and its range line)
  const panelF4 = Object.freeze({ key: 'panel.f4', text: say('panel.f4', feeVars) });
  const label = Object.freeze({ key: 'label.f4', text: say('label.f4') });
  // facts: mcd-14 (the table and its quarter)
  const freshLine = Object.freeze({ key: 'fresh.fees', text: say('fresh.fees') });
  if (opts && opts.placeholder) {
    return Object.freeze({
      held: true,
      value: say('value.unknown'),
      held_line: say('f4.held'),
      fee,
      lines: Object.freeze([label, Object.freeze({ key: 'f4.held', text: say('f4.held') })]),
      panel: Object.freeze([panelF4]),
    });
  }
  if (!packRange || packRange.missing === true) return missing((packRange && packRange.reason) || 'No quantity entered.');
  assertRecord(packRange.min, 'usd', 'medicaidFormula pack min');
  assertRecord(packRange.max, 'usd', 'medicaidFormula pack max');
  const feeCents = cents(fee.value);
  const estimate = (pack) => {
    const total = fromCents(cents(pack.value) + feeCents);
    return deriveRecord({
      value: total,
      kind: 'usd',
      per: pack.per,
      rule: ruleFor('medicaid-fee-estimate'),
      inputs: [pack, fee.record],
      labels: ['average invoice price (NADAC) total', 'median Medicaid dispensing fee'],
      comparable: false,
      // facts: mcd-20 (a per-fill fee)
      caveats: [say('note.f4.hero'), say('note.f4.per_fill')],
      // A total under half a cent shows as <$0.01, never $0.00 (decision 17, decision 89).
      detail: `${formatMoney(pack.value)} + ${fee.text} = ${formatMoney(total)}`,
    });
  };
  const min = estimate(packRange.min);
  const max = packRange.same ? min : estimate(packRange.max);
  const same = min.value === max.value;
  // facts: mcd-13 (the fee set leaves out OTC rates)
  const otcLine = opts && opts.otc ? Object.freeze({ key: 'note.f4.otc', text: say('note.f4.otc', feeVars) }) : null;
  const nadacText = (r) => formatMoney(r.value);
  const formula = same
    ? say('f4.formula', { nadac_pack: nadacText(packRange.min), fee: fee.text, f4_total: formatMoney(min.value) })
    : say('f4.formula.range', { nadac_lo: nadacText(packRange.min), nadac_hi: nadacText(packRange.max), fee: fee.text, f4_lo: formatMoney(min.value), f4_hi: formatMoney(max.value) });
  const lo = fromCents(cents(packRange.min.value) + cents(fee.range.low.value));
  const hi = fromCents(cents(packRange.max.value) + cents(fee.range.high.value));
  return Object.freeze({
    held: false,
    qty: packRange.qty,
    min,
    max,
    same,
    fee,
    formula,
    state_range: Object.freeze({ lo, hi, text: say('panel.f4.range', { f4_lo: formatMoney(lo), f4_hi: formatMoney(hi) }) }),
    lines: Object.freeze([
      label,
      Object.freeze({ key: same ? 'f4.formula' : 'f4.formula.range', text: formula }),
      Object.freeze({ key: 'note.f4.hero', text: say('note.f4.hero') }),
      Object.freeze({ key: 'note.f4.per_fill', text: say('note.f4.per_fill') }),
      ...(otcLine ? [otcLine] : []),
      freshLine,
    ]),
    otc_line: otcLine,
    panel: Object.freeze([panelF4, Object.freeze({ key: 'panel.f4.range', text: say('panel.f4.range', { f4_lo: formatMoney(lo), f4_hi: formatMoney(hi) }) })]),
  });
}

// ---- What you were charged ---------------------------------------------------------------------

// "$12", "12.5", ".50", "1,234.56", "$ 12.00": dollars, an optional "$", thousands commas only in
// their places, and at most two digits after the point.
const PAID_RE = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/;

// Longest text parsePaid() reads at all. "$100,000.00" is 11 characters; anything much longer is
// not an amount a person typed, and is refused before any arithmetic, so a crafted &paid= in a
// link cannot make the decimal maths allocate huge numbers (a BigInt RangeError in WebKit and
// Firefox, about a second in V8).
export const PAID_MAX_CHARS = 32;

// Every way an amount can fail says the same thing to the reader (paid.unreadable); `code` says
// which, for tests and for a page that wants to stay quiet on an empty box.
function paidProblem(paid) {
  const no = (code) => ({ problem: say('paid.unreadable'), code });
  if (paid === undefined || paid === null || (typeof paid === 'string' && paid.trim() === '')) return no('empty');
  let text;
  if (typeof paid === 'number') {
    if (!Number.isFinite(paid)) return no('not_amount');
    text = decimalString(paid);
    if (text.startsWith('-')) return no('not_positive');
  } else if (typeof paid === 'string') {
    if (paid.length > PAID_MAX_CHARS * 4) return no('too_long');
    text = paid.trim();
    if (/^-/.test(text) || /^\$\s*-/.test(text)) return no('not_positive');
  } else {
    return no('not_amount');
  }
  if (text.length > PAID_MAX_CHARS) return no('too_long');
  const m = PAID_RE.exec(text);
  const frac = m && m[2] !== undefined ? m[2] : '';
  if (!m || (m[1] === '' && frac === '')) return no('not_amount');
  if (frac.length > 2) return no('decimals');
  const whole = m[1].replace(/,/g, '').replace(/^0+(?=\d)/, '');
  // More than six whole-dollar digits is over PAID_MAX_USD ($100,000) whatever follows.
  if (whole.length > String(Math.trunc(PAID_MAX_USD)).length) return no('too_large');
  const amount = `${whole || '0'}${frac ? `.${frac}` : ''}`;
  const value = roundHalfUp(amount, 2);
  if (!(value > 0)) return no('not_positive');
  if (value > PAID_MAX_USD) return no('too_large');
  return { value };
}

/**
 * Read what the reader typed as what they were charged: { valid: true, value } (dollars, a number
 * with at most two decimals) or { valid: false, problem, code }: problem is paid.unreadable ("That
 * amount could not be read. Type what you were charged in dollars and cents, like 12.50."), which
 * never repeats what was typed; code is 'empty', 'not_amount', 'not_positive', 'too_long',
 * 'decimals' or 'too_large'. Accepts a number, or a string such as "12", "12.50", "$12.50" or
 * "1,234.50"; the amount must be more than $0 and at most PAID_MAX_USD ($100,000.00).
 * @param {*} paid
 * @returns {{ valid: true, value: number } | { valid: false, problem: string, code: string }}
 */
export function parsePaid(paid) {
  const r = paidProblem(paid);
  return Object.freeze(r.problem ? { valid: false, problem: r.problem, code: r.code } : { valid: true, value: r.value });
}

/**
 * @typedef {object} PaidResult
 * @property {true} valid
 * @property {number} paid
 * @property {boolean} held        true when nothing is compared: the quantity is a placeholder
 *                                 (paid.held), or there is no pack total (its reason)
 * @property {'more'|'less'|'same'|'range'|'range_less'|'span'|null} form  which sentence
 * @property {{ min: number, max: number }|null} diff  what you were charged minus the dearest and
 *                                 the cheapest NADAC total, from the unrounded totals (dollars, signed)
 * @property {string} sentence     paid.more / .less / .same / .range / .range.less / .span, or the held line
 * @property {string|null} check_rule  paid.check_rule on an unchanged 30 start, else null
 * @property {string} context      paid.context
 * @property {string|null} how     paid.how or paid.how.range (mono provenance line), null when held
 * @property {{ key: string, text: string }[]} lines   sentence, check_rule, context, in order
 */

/**
 * The reader's own number ("What were you charged?"): set beside the average invoice price
 * (NADAC) for the same quantity as a difference in dollars, worked out from unrounded totals; no
 * multiple (owner call 6) and no comparison with the F4 estimate. Withheld on a placeholder
 * quantity. Pure; the amount is never stored or sent anywhere by this code.
 * - paidUsd: what the reader typed (see parsePaid).
 * - summary: summarizeProduct() of the card, for its quantity (summary.quantity: start, words),
 *   its NADAC per-unit range and its pack totals.
 * Returns (frozen) { valid: false, problem, code } for an unusable amount, else a PaidResult.
 * @param {number|string} paidUsd
 * @param {object} summary summarizeProduct() result
 * @returns {PaidResult|{ valid: false, problem: string, code: string }}
 */
export function paidComparison(paidUsd, summary) {
  const p = parsePaid(paidUsd);
  if (!p.valid) return Object.freeze({ valid: false, problem: p.problem, code: p.code });
  if (!summary || !summary.quantity || !summary.nadac) throw new TypeError('paidComparison needs summarizeProduct() of the card');
  const q = summary.quantity;
  const context = say('paid.context');
  const line = (key, text) => Object.freeze({ key, text });
  const held = (key, text) =>
    Object.freeze({ valid: true, paid: p.value, held: true, form: null, diff: null, sentence: text, check_rule: null, context, how: null, lines: Object.freeze([line(key, text), line('paid.context', context)]) });
  if (q.placeholder) return held(q.placeholder_key === 'qty.placeholder.count' ? 'qty.placeholder.count' : 'paid.held', q.placeholder_line);
  // N4 (decision 94): at Medicaid's average fill, held as on a placeholder until the reader sets the amount.
  if (q.held) return held(q.held_key, q.held_line);
  const pack = summary.pack;
  if (!pack || pack.missing) return held('pack.missing', (pack && pack.reason) || 'No quantity entered.');
  const qty = decimalString(pack.qty);
  const exactLo = multiplyDecimal(summary.nadac.min.value, qty);
  const exactHi = multiplyDecimal(summary.nadac.max.value, qty);
  const dLo = Number(subtractDecimal(p.value, exactHi)); // against the dearest total
  const dHi = Number(subtractDecimal(p.value, exactLo)); // against the cheapest total
  const paidText = formatMoney(p.value);
  const vars = { qty_phrase: q.vars.qty_phrase, paid: paidText };
  const total = (v) => formatMoney(roundMoney(Number(v)));
  const abs = (x) => formatMoney(Math.abs(x));
  const one = pack.same || roundMoney(Number(exactLo)) === roundMoney(Number(exactHi));
  let form;
  let key;
  let sentence;
  if (one) {
    const nadacPack = total(exactLo);
    if (roundMoney(p.value) === roundMoney(Number(exactLo))) {
      form = 'same';
      key = 'paid.same';
      sentence = say(key, vars);
    } else {
      form = dHi > 0 ? 'more' : 'less';
      key = `paid.${form}`;
      sentence = say(key, { ...vars, diff: abs(dHi), nadac_pack: nadacPack });
    }
  } else {
    const range = { nadac_lo: total(exactLo), nadac_hi: total(exactHi) };
    const paidC = cents(p.value);
    if (paidC > cents(Number(exactHi))) {
      form = 'range';
      key = 'paid.range';
      sentence = say(key, { ...vars, ...range, diff_lo: abs(dLo), diff_hi: abs(dHi) });
    } else if (paidC < cents(Number(exactLo))) {
      form = 'range_less';
      key = 'paid.range.less';
      sentence = say(key, { ...vars, ...range, diff_lo: abs(dHi), diff_hi: abs(dLo) });
    } else {
      form = 'span';
      key = 'paid.span';
      sentence = say(key, { ...vars, diff_less: abs(dLo), diff_more: abs(dHi) });
    }
  }
  const checkRule = q.start === 'rule30' ? say('paid.check_rule', { qty: q.vars.qty, unit_plural: q.vars.unit_plural }) : null;
  const how = one
    ? say('paid.how', { paid: paidText, nadac_pack: total(exactLo) })
    : say('paid.how.range', { paid: paidText, nadac_lo: total(exactLo), nadac_hi: total(exactHi) });
  return Object.freeze({
    valid: true,
    paid: p.value,
    held: false,
    form,
    diff: Object.freeze({ min: dLo, max: dHi }),
    sentence,
    check_rule: checkRule,
    context,
    how,
    lines: Object.freeze([line(key, sentence), ...(checkRule ? [line('paid.check_rule', checkRule)] : []), line('paid.context', context)]),
  });
}

// ---- Told a price: the ladder (N2, decision 85) -----------------------------------------------

/** The ladder's rows in their fixed order, which breaks a tie between two equal low bounds. */
export const LADDER_ORDER = Object.freeze(['generic', 'nadac', 'f4', 'medicare', 'yours']);

/** n2.medicare_note.* by the kind of Medicare figure: what it includes, and NOT_YOUR_PRICE. */
const LADDER_MEDICARE_NOTE = Object.freeze({ part_d: 'n2.medicare_note.partd', mfp: 'n2.medicare_note.mfp', part_b: 'n2.medicare_note.partb' });

/**
 * One difference of the ladder's sentence, from the unrounded totals `lo` and `hi` (decimal
 * strings, the reader's own arithmetic: decision 17): n2.d.same, .more, .less on one figure;
 * n2.d.range, .range.less or .span on a range by NDC. `one` is true when the two totals show as one
 * figure (they round to the same cent): callers decide it on the rounded totals, as the ladder's row
 * shows them. An amount typed as one end of a range, to the cent, is that end (n2.d.same.low or
 * .high), never "between <$0.01 less and …"; and two differences that read the same are one
 * (decision 89).
 */
function ladderDiff(paid, lo, hi, one) {
  const abs = (x) => formatMoney(Math.abs(x));
  const single = (d) => say(d > 0 ? 'n2.d.more' : 'n2.d.less', { diff: abs(d) });
  if (one) {
    if (roundMoney(paid) === roundMoney(Number(lo))) return say('n2.d.same');
    return single(Number(subtractDecimal(paid, lo)));
  }
  const dLo = Number(subtractDecimal(paid, hi)); // against the dearest total
  const dHi = Number(subtractDecimal(paid, lo)); // against the cheapest total
  const pc = cents(paid);
  if (pc === cents(Number(lo))) return say('n2.d.same.low');
  if (pc === cents(Number(hi))) return say('n2.d.same.high');
  if (pc > cents(Number(hi))) return abs(dLo) === abs(dHi) ? single(dLo) : say('n2.d.range', { diff_lo: abs(dLo), diff_hi: abs(dHi) });
  if (pc < cents(Number(lo))) return abs(dLo) === abs(dHi) ? single(dHi) : say('n2.d.range.less', { diff_lo: abs(dHi), diff_hi: abs(dLo) });
  return say('n2.d.span', { diff_less: abs(dLo), diff_more: abs(dHi) });
}

/** "$3.56", or "$3.48 – $3.61" across NDCs, as the card writes a pack total. */
function ladderMoney(min, max) {
  const a = formatMoney(min.value);
  const b = formatMoney(max.value);
  return a === b ? a : `${a} – ${b}`;
}

/**
 * @typedef {object} LadderRow
 * @property {'generic'|'nadac'|'f4'|'medicare'|'yours'} id
 * @property {string} label       n2.row.generic, n2.row.nadac, label.f4, the Medicare figure's own
 *                                label with its year, or n2.row.yours
 * @property {string} text        the figure: "$3.56", or "$3.48 – $3.61" across NDCs
 * @property {number} lo          its low bound, which orders the rows
 * @property {number} hi
 * @property {string|null} state  the state chip; null on the reader's own row, which is tagged
 *                                "your number" (chip 'yours') and carries no state
 * @property {'yours'|null} chip
 * @property {{ key: string, text: string }|null} note  what the row is: the generic's lead, the F4
 *                                note (never a cash price), n2.medicare_note.* with NOT_YOUR_PRICE
 * @property {readonly object[]} records  the records behind the figure, for its provenance line
 * @property {readonly object[]|null} inputs  inputDates() of a calculated figure's inputs
 */

/**
 * Told a price (N2, decision 85): the figures on the card for its quantity, lowest first, with the
 * reader's own number among them, and one sentence. DOM-free and pure; the amount is never stored or
 * sent anywhere by this code.
 *
 * - The rows (LadderRow): the corresponding generic's NADAC total (genericOption() class A or B,
 *   `filed`), this product's NADAC total (state from summary.pack), the NADAC + median Medicaid fee
 *   estimate (`estimated`, never a cash price), the Medicare figure with its year and n2.medicare_note
 *   (its total includes fees or the patient's share, so the rows are not built alike: FX-06), and the
 *   reader's number. Sorted by low bound; a tie keeps LADDER_ORDER. No row is ranked by colour, and
 *   none is called fair, cheap or anything like it: the words are the slots'.
 * - A figure the card does not have goes to `missing`, last, as "We don't know yet: <reason>"
 *   (n2.missing_row): a brand with no generic on file (class C), no Medicare figure, no fee estimate.
 *   A generic or a biologic, which has no generic row, has no generic entry at all.
 * - `sentence`, only with a usable amount: n2.ladder ("For 30 tablets, $587.00 is $586.15 more than
 *   the generic's average invoice price and $15.25 more than this product's.": LIPITOR 20 MG, file of
 *   2026-12-02) when the generic has a total, else n2.ladder.own. The differences are the reader's own arithmetic on the unrounded totals
 *   (decision 17); a range by NDC reads "$x to $y more". No multiple, and no difference against the fee
 *   estimate or a Medicare figure.
 * - Held back (`held`) on a placeholder quantity, or with no pack total: no rows and no sentence, only
 *   the line that says why (FX-01, decision 63).
 * @param {number|string|null} paid what the reader typed, or null/'' for the ladder without them
 *   (a drug page)
 * @param {object} summary summarizeProduct() of the card
 * @param {object|null} generic genericOption() for the card's quantity, or null
 * @returns {object} frozen { valid, problem, code, paid, held, held_line, title, rows, missing,
 *   sentence, check_rule, context, lines }; `valid` is false only for an amount parsePaid() refuses
 */
export function paidLadder(paid, summary, generic) {
  if (!summary || !summary.quantity || !summary.nadac) throw new TypeError('paidLadder needs summarizeProduct() of the card');
  const q = summary.quantity;
  const given = !(paid === undefined || paid === null || (typeof paid === 'string' && paid.trim() === ''));
  const p = given ? parsePaid(paid) : null;
  const context = line('n2.context', say('n2.context'));
  const out = (o) =>
    Object.freeze({
      valid: true,
      problem: null,
      code: null,
      paid: p && p.valid ? p.value : null,
      held: false,
      held_line: null,
      title: null,
      rows: Object.freeze([]),
      missing: Object.freeze([]),
      sentence: null,
      check_rule: null,
      context,
      lines: Object.freeze([]),
      ...o,
    });
  if (p && !p.valid) return out({ valid: false, problem: p.problem, code: p.code });
  const pack = summary.pack;
  if (q.held || !pack || pack.missing) {
    const heldLine = q.placeholder
      ? line(q.placeholder_key || 'qty.placeholder', q.placeholder_line)
      : q.held
        ? line(q.held_key, q.held_line)
        : line('pack.missing', (pack && pack.reason) || 'No quantity entered.');
    return out({ held: true, held_line: heldLine, lines: Object.freeze([heldLine]) });
  }
  const qty = decimalString(pack.qty);
  const rows = [];
  const gaps = [];
  const row = (r) => rows.push(Object.freeze({ chip: null, note: null, inputs: null, ...r, records: Object.freeze([...(r.records || [])]) }));
  const gap = (id, label, reason) => gaps.push(Object.freeze({ id, label, reason, text: say('n2.missing_row', { reason }) }));

  // The corresponding generic CMS files on a brand's rows (N1): class A or B has a figure.
  const g = generic || null;
  let genericExact = null;
  if (g && g.kind === 'none') gap('generic', say('n2.row.generic'), g.text);
  else if (g && (g.kind === 'linked' || g.kind === 'filed')) {
    if (!g.pack || g.pack.missing) gap('generic', say('n2.row.generic'), (g.pack && g.pack.reason) || 'No quantity entered.');
    else {
      row({ id: 'generic', label: say('n2.row.generic'), text: ladderMoney(g.pack.min, g.pack.max), lo: g.pack.min.value, hi: g.pack.max.value, state: g.state, note: line('generic.lead', g.lead), records: g.range.records });
      genericExact = { lo: multiplyDecimal(g.range.min.value, qty), hi: multiplyDecimal(g.range.max.value, qty), same: g.pack.same };
    }
  }

  // This product's average invoice price for the quantity.
  const nadacState = pack.min.state === pack.max.state ? pack.min.state : summary.nadac.state;
  row({ id: 'nadac', label: say('n2.row.nadac'), text: ladderMoney(pack.min, pack.max), lo: pack.min.value, hi: pack.max.value, state: nadacState, records: summary.nadac.records });

  // The NADAC + median Medicaid fee estimate (F4): estimated, never a cash price.
  const m = summary.medicaid_fee;
  if (!m || m.missing) gap('f4', say('label.f4'), (m && m.reason) || 'No state fee table was given.');
  else if (m.held) gap('f4', say('label.f4'), m.held_line);
  else {
    const recs = summary.nadac.same ? [summary.nadac.min] : [summary.nadac.min, summary.nadac.max];
    const inputs = inputDates([...recs.map((record) => ({ label: 'NADAC', record })), { label: say('source.fees.name'), record: m.fee.record }]);
    row({ id: 'f4', label: say('label.f4'), text: ladderMoney(m.min, m.max), lo: m.min.value, hi: m.max.value, state: m.min.state === m.max.state ? m.min.state : 'estimated', note: line('note.f4.hero', say('note.f4.hero')), records: m.same ? [m.min] : [m.min, m.max], inputs });
  }

  // The Medicare figure, with its year and what it includes (FX-06), and NOT_YOUR_PRICE.
  const ref = summary.reference;
  if (!ref || ref.missing) gap('medicare', say('label.medicare_missing'), summary.medicare_reason ? summary.medicare_reason.text : (ref && ref.reason) || say('compare.none'));
  else if (!ref.pack || ref.pack.missing) gap('medicare', ref.label_unit || ref.label, (ref.pack && ref.pack.reason) || 'No quantity entered.');
  else {
    const noteKey = LADDER_MEDICARE_NOTE[ref.kind];
    const label = ref.kind === 'part_b' && ref.quarter ? say('n2.row.partb', { quarter: ref.quarter }) : ref.label;
    row({ id: 'medicare', label, text: ladderMoney(ref.pack.min, ref.pack.max), lo: ref.pack.min.value, hi: ref.pack.max.value, state: ref.range.state, note: line(noteKey, say(noteKey)), records: ref.range.records, inputs: ref.inputs || null });
  }

  // The reader's own number: tagged "your number", with no state.
  if (p) row({ id: 'yours', label: say('n2.row.yours'), text: formatMoney(p.value), lo: p.value, hi: p.value, state: null, chip: 'yours', records: [] });

  const rank = (r) => LADDER_ORDER.indexOf(r.id);
  rows.sort((a, b) => a.lo - b.lo || rank(a) - rank(b));
  // The gaps are pushed in LADDER_ORDER (generic, f4, medicare) above, so they need no sort.
  const title = line('n2.ladder.title', say('n2.ladder.title', { qty_phrase: q.vars.qty_phrase }));
  if (!p) return out({ title, rows: Object.freeze(rows), missing: Object.freeze(gaps) });

  const ownLo = multiplyDecimal(summary.nadac.min.value, qty);
  const ownHi = multiplyDecimal(summary.nadac.max.value, qty);
  // One figure when the two totals show as one, to the cent, as the row shows them: "$0.01 more", never "$0.01 to $0.01 more" (decision 89).
  const own = ladderDiff(p.value, ownLo, ownHi, pack.same || roundMoney(Number(ownLo)) === roundMoney(Number(ownHi)));
  const paidText = formatMoney(p.value);
  const sentence = genericExact
    ? line('n2.ladder', say('n2.ladder', { qty_phrase: q.vars.qty_phrase, paid: paidText, d_generic: ladderDiff(p.value, genericExact.lo, genericExact.hi, genericExact.same || roundMoney(Number(genericExact.lo)) === roundMoney(Number(genericExact.hi))), d_own: own }))
    : line('n2.ladder.own', say('n2.ladder.own', { qty_phrase: q.vars.qty_phrase, paid: paidText, d_own: own }));
  const checkRule = q.start === 'rule30' ? line('paid.check_rule', say('paid.check_rule', { qty: q.vars.qty, unit_plural: q.vars.unit_plural })) : null;
  return out({ title, rows: Object.freeze(rows), missing: Object.freeze(gaps), sentence, check_rule: checkRule, lines: Object.freeze([sentence, ...(checkRule ? [checkRule] : [])]) });
}

/**
 * The Part B payment limit converted to dollars per NADAC unit:
 * payment_limit × bill_units_per_package ÷ (package_size × package_qty).
 * Only when row.part_b.package_unit === row.unit (the crosswalk package unit was reconciled
 * to the NADAC unit), package_size is a quantity in that unit, and every input is present
 * and positive; otherwise Missing with the reason. Derived: same NDC, same quarter, an exact
 * unit conversion. `row` is a linked row (linkRows in pack.js).
 * @param {object} row
 * @returns {object|Missing}
 */
export function partBPerNadacUnit(row, quarter) {
  assertLinked(row);
  const pb = row && row.part_b;
  if (!pb) {
    // The spec's slot (stage 2 review F-K), with the quarter when the caller knows it. facts: pb-17
    return missing(say('reason.partb.not_in_crosswalk', { quarter: quarter || 'the current quarter' }), { reason_key: 'reason.partb.not_in_crosswalk' });
  }
  const code = pb.hcpcs || 'its HCPCS code';
  if (pb.package_unit === null || pb.package_unit === undefined) {
    return missing(
      `The Part B crosswalk’s package unit for ${code} could not be matched to the NADAC unit (${row.unit}), so the payment limit cannot be converted to a price per ${row.unit}.`,
    );
  }
  if (pb.package_unit !== row.unit) {
    return missing(
      `The Part B crosswalk counts packages of ${code} in ${pb.package_unit}, but NADAC prices this NDC per ${row.unit}, so the payment limit cannot be converted.`,
    );
  }
  const need = [
    ['payment_limit', 'usd', 'payment limit'],
    ['bill_units_per_package', 'count', 'billing units per package'],
    ['package_size', 'quantity', 'package size'],
    ['package_qty', 'count', 'package quantity'],
  ];
  for (const [key, kind, label] of need) {
    const rec = pb[key];
    if (!usable(rec, kind) || !(rec.value > 0)) {
      return missing(`The Part B files have no usable ${label} for this NDC (${code}), so the payment limit cannot be converted to a price per ${row.unit}.`);
    }
  }
  if (pb.package_size.per === undefined) {
    return missing(
      `The Part B crosswalk does not state the unit of this NDC’s package size (${code}), so the payment limit cannot be converted to a price per ${row.unit}.`,
    );
  }
  if (pb.package_size.per !== row.unit) {
    return missing(
      `The Part B crosswalk gives this NDC’s package size in ${pb.package_size.per}, not in NADAC’s unit ${row.unit}, so the payment limit cannot be converted.`,
    );
  }
  const limit = pb.payment_limit;
  const units = pb.bill_units_per_package;
  const size = pb.package_size;
  const pkgs = pb.package_qty;
  const value = divideMoney(multiplyDecimal(limit.value, units.value), multiplyDecimal(size.value, pkgs.value), 10);
  if (!(value > 0)) {
    return missing(`The Part B payment limit for ${code} converts to less than $0.0000000001 per ${row.unit}; OpenBill does not show a zero price.`);
  }
  const dosage = pb.hcpcs_dosage || limit.per || 'billing unit';
  return deriveRecord({
    value,
    kind: 'usd',
    per: row.unit,
    rule: ruleFor('part-b-per-nadac-unit'),
    inputs: [limit, units, size, pkgs],
    labels: ['payment limit', 'billing units per package', 'package size', 'package quantity'],
    comparable: true,
    detail: `${formatUnitPrice(limit.value)} per ${dosage} (${code}) × ${formatCount(units.value)} billing units per package ÷ (${formatCount(size.value)} ${row.unit} × ${formatCount(pkgs.value)}) = ${formatUnitPrice(value)} per ${row.unit}`,
  });
}

/**
 * Pack total for the Part B figure: the quantity × the Part B price per NADAC unit, worked
 * out exactly from the filed inputs, payment_limit × bill_units_per_package × qty ÷
 * (package_size × package_qty), and only then rounded half-up to cents. partBPerNadacUnit()
 * keeps 10 decimals, so multiplying that rounded figure could land just under a half cent
 * (75 × 0.0139333333 = 1.0449999975 → $1.04, where the exact 1.045 is $1.05). Like
 * unitTotal(), the total keeps the state and every source field of the per-unit record it
 * scales; only value, reason and per change. A total above zero that rounds to $0.00 keeps a
 * 10-decimal value, so formatMoney() shows "<$0.01". Missing when there is no usable Part B
 * price per unit (with partBPerNadacUnit's reason) or the quantity is unusable.
 * @param {object} row a linked row
 * @param {number|string} qty
 * @returns {object|Missing}
 */
export function partBPackTotal(row, qty) {
  const unit = partBPerNadacUnit(row);
  if (unit.missing) return unit;
  const problem = quantityProblem(qty);
  if (problem) return missing(problem);
  const pb = row.part_b;
  const q = decimalString(qty);
  const numerator = multiplyDecimal(multiplyDecimal(pb.payment_limit.value, pb.bill_units_per_package.value), q);
  const denominator = multiplyDecimal(pb.package_size.value, pb.package_qty.value);
  const rounded = divideMoney(numerator, denominator, 2);
  const dosage = pb.hcpcs_dosage || pb.payment_limit.per || 'billing unit';
  const arithmetic =
    `${formatCount(Number(q))} ${row.unit} × ${formatUnitPrice(pb.payment_limit.value)} per ${dosage} (${pb.hcpcs}) × ${formatCount(pb.bill_units_per_package.value)} billing units per package ÷ ` +
    `(${formatCount(pb.package_size.value)} ${row.unit} × ${formatCount(pb.package_qty.value)}) = $${formatCount(Number(numerator))} ÷ ${formatCount(Number(denominator))}`;
  let value;
  let text;
  if (rounded > 0) {
    value = rounded;
    text = `${arithmetic}, worked out exactly and rounded half-up to cents: ${formatMoney(rounded)}.`;
  } else {
    value = divideMoney(numerator, denominator, 10);
    if (!(value > 0)) return missing(`The Part B total for ${q} ${row.unit} is less than $0.0000000001; OpenBill does not show a zero price.`);
    text = `${arithmetic}, which is under half a cent, so it is shown as <$0.01 rather than rounded to $0.00.`;
  }
  return makeRecord({
    ...unit,
    value,
    reason: `${text} The price per unit: ${unit.reason}`,
    per: `${q} ${row.unit}`,
  });
}

/**
 * Part B coinsurance per HCPCS billing unit: payment_limit × coinsurance_pct ÷ 100, derived.
 * Missing when the row has no Part B data, an input is unusable, or the percentage is 0.
 * @param {object} row a linked row
 * @returns {object|Missing}
 */
export function partBCoinsurance(row) {
  assertLinked(row);
  const pb = row && row.part_b;
  if (!pb) return missing('This NDC has no Medicare Part B payment limit, so there is no Part B coinsurance to show.');
  const code = pb.hcpcs || 'its HCPCS code';
  if (!usable(pb.payment_limit, 'usd')) return missing(`The Part B file has no usable payment limit for ${code}.`);
  if (!usable(pb.coinsurance_pct, 'percent')) return missing(`The Part B file has no usable coinsurance percentage for ${code}.`);
  const limit = pb.payment_limit;
  const pct = pb.coinsurance_pct;
  if (pct.value === 0) return missing(`The Part B file lists 0% coinsurance for ${code}, so there is no coinsurance amount to show.`);
  const value = divideMoney(multiplyDecimal(limit.value, pct.value), 100, 10);
  const per = limit.per || pb.hcpcs_dosage;
  return deriveRecord({
    value,
    kind: 'usd',
    per,
    rule: ruleFor('part-b-coinsurance'),
    inputs: [limit, pct],
    labels: ['payment limit', 'coinsurance'],
    comparable: true,
    detail: `${formatUnitPrice(limit.value)}${per ? ' per ' + per : ''} × ${formatPercent(pct.value)} = ${formatUnitPrice(value)}`,
  });
}

/**
 * Why Part B is not the main reference for a pharmacy drug: the note for an injected or
 * infused drug, and the general form. partBSettingNote(row) picks the note for a row's code.
 */
export const PART_B_SETTING_NOTE =
  'Medicare Part B pays for a drug like this only in specific settings, such as a drug given in a clinic or doctor’s office or used with certain medical equipment; most prescriptions filled at a pharmacy are paid by Part D.';

/**
 * The setting notes by kind of drug: `oral` for a drug taken by mouth (Part B pays for some at
 * a pharmacy, in circumstances CMS sets for the code), `inhalation` for a drug breathed in, and
 * `other` (PART_B_SETTING_NOTE) for everything else. None names a clinical condition.
 */
export const PART_B_SETTING_NOTES = Object.freeze({
  oral: 'Medicare Part B pays for this oral drug at a pharmacy only in specific circumstances CMS sets for this code; most prescriptions are paid by Part D.',
  inhalation:
    'Medicare Part B pays for an inhaled drug like this only in specific circumstances, such as when it is used with medical equipment like a nebulizer; most prescriptions filled at a pharmacy are paid by Part D.',
  other: PART_B_SETTING_NOTE,
});

/**
 * Which setting note applies to a linked row with Part B data: `oral` when FDA lists the NDC's
 * route as ORAL or the payment limit file's short description of the code says "oral";
 * `inhalation` when the FDA route is an inhalation route; otherwise `other`.
 * @param {object} row
 * @returns {'oral'|'inhalation'|'other'}
 */
export function partBSettingKind(row) {
  const route = String((row && row.identity && row.identity.route) || '').toUpperCase();
  const desc = String((row && row.part_b && row.part_b.short_description) || '');
  if (/(^|;\s*)ORAL($|;)/.test(route) || /\boral\b/i.test(desc)) return 'oral';
  if (/INHALATION/.test(route)) return 'inhalation';
  return 'other';
}

/**
 * The setting note for a linked row's Part B figure (PART_B_SETTING_NOTES[partBSettingKind(row)]).
 * @param {object} row
 * @returns {string}
 */
export function partBSettingNote(row) {
  return PART_B_SETTING_NOTES[partBSettingKind(row)];
}

/** Said wherever a Part D figure whose CMS outlier flag is blank is used. */
export const PART_D_BLANK_FLAG_NOTE =
  'The Part D file leaves the outlier flag for this drug blank. OpenBill counts a blank flag as not flagged, so the figure is used, but CMS has not said whether unusual records distort it.';

/**
 * @typedef {object} Reference
 * @property {'mfp'|'part_d'|'part_b'} kind
 * @property {string} label   label.mfp ("Medicare negotiated price, 2026"), label.partd ("Medicare
 *                            Part D gross cost, 2024") or label.partb ("Medicare Part B payment limit")
 * @property {'present'|'past'} tense  Part B and the negotiated price are current, Part D a past year
 * @property {object} record  usd record per unit: the filed negotiated price per unit (per 'unit',
 *                            the NDC-9's), the filed Part D record, or the derived Part B conversion
 *                            (partBPerNadacUnit)
 * @property {string} reason  what the figure is, in a sentence or two, for the provenance panel
 *                            (Part B always includes PART_B_SETTING_NOTE; Part D with a blank
 *                            outlier flag includes PART_D_BLANK_FLAG_NOTE)
 * @property {Reference|null} alternate  on referencePrice() results only: the Part B figure
 *                            when Part D is the reference and Part B is usable too; else null
 * @property {readonly Reference[]} alternates  on referencePrice() results only: every other usable
 *                            Medicare figure of the row, in the order mfp, part_d, part_b (the
 *                            panel lists them; on a negotiated-price card Part D's moves there)
 * @property {string} [part_b_reason] why Part B is not available, when it is not
 * @property {string} [part_d_reason] why Part D is not used, when it is not
 * @property {object} [mfp]   on a negotiated-price Reference: mfpStatus() of the row
 */

// ---- FX-11: why a row has no Part D figure, in its own words ---------------------------------

// The builder's code for a row with no Part D figure (row.part_d_unmatched.code; PART_D_UNMATCHED
// in tools/build_drugs.py) → the reason.* slot that says it (W11, J14). no_brand_name and
// no_generic_name are not here: they say reason.partd.other_form when the builder names a Part D row
// of that name in another form or release, else reason.partd.no_row (W11: only then).
// facts: pd-05 (the file leaves out OTC drugs and drugs with under 11 claims), pd-18 (a * name
// averages several routes), pd-16 (a dosage unit), pd-04 and pd-15 (one average per name and year)
const PARTD_REASON = Object.freeze({
  otc_no_exact_name: 'reason.partd.otc',
  otc_no_fda_record: 'reason.partd.otc',
  otc_monograph: 'reason.partd.otc_rx_row',
  otc_generic_name: 'reason.partd.otc_rx_row',
  generic_name_disagrees: 'reason.partd.generic_disagrees',
  mixed_units: 'reason.partd.mixed_units',
  ambiguous_salt: 'reason.partd.salt',
  multi_route_minority: 'reason.partd.route_minority',
  multi_route_tie: 'reason.partd.route_tie',
  multi_route_no_identity: 'reason.partd.route_unknown',
  ambiguous_name: 'reason.partd.ambiguous',
  ambiguous_generic: 'reason.partd.ambiguous',
  release_form_conflict: 'reason.partd.release_form',
  // No slot of its own: the row it names exists and was refused (reason.partd.same_name).
  presentation_price_gap: 'reason.partd.same_name',
  not_in_data_year: 'reason.partd.not_in_year',
  ambiguous_presentation: 'reason.partd.presentation',
  no_value: 'reason.partd.no_value',
  // Decision 91: more than one row whose name CMS cut at 30 characters could be this product's.
  ambiguous_cut_name: 'reason.partd.ambiguous',
});

/** The builder's no-figure codes the core has a line for (PARTD_REASON plus the two name codes). */
export const PART_D_REASON_CODES = Object.freeze([...Object.keys(PARTD_REASON), 'no_brand_name', 'no_generic_name'].sort());

const line = (key, text) => Object.freeze({ key, text });

// One reason slot filled, as { key, text }, or null when a word it needs is missing. A long Part D
// name can push reason.partd.mixed_units past its cap; the units then stay in the panel and the
// line drops its "(EA, GM, ML)", then says "mix units" (the meaning kept).
function reasonLine(key, vars) {
  let text;
  try {
    text = say(key, vars);
  } catch {
    return null;
  }
  const max = SLOTS[key].max;
  if (max && text.length > max && vars.units) text = text.replace(` (${vars.units})`, '');
  if (max && text.length > max) text = text.replace(' are priced in different units', ' mix units');
  return line(key, text);
}

// A row's own Part D reason line from the builder's code, or null (no code, or a word missing).
function partDUnmatchedLine(row, v) {
  const u = row && row.part_d_unmatched;
  if (!u || !u.code) return null;
  const name = u.name || '';
  if (u.code === 'no_brand_name' || u.code === 'no_generic_name') {
    return name ? reasonLine('reason.partd.other_form', { ...v, partd_name: name }) : reasonLine('reason.partd.no_row', v);
  }
  const key = PARTD_REASON[u.code];
  if (!key) return null;
  const units = u.units && typeof u.units === 'object' ? Object.keys(u.units).sort().join(', ') : '';
  return reasonLine(key, { ...v, partd_name: name, units, start: u.start || '' });
}

// The words a row's reason line needs: the card's unit word (else the row's own), the Part D data
// year and the Part B quarter, when known.
function reasonVars(row, words) {
  const w = words || {};
  const unitWord = w.unit_word || unitWords(row.unit, row.unit === 'EA' ? eaForm([row]).one : null).word;
  return { unit_word: unitWord, ...(w.pd_year ? { pd_year: w.pd_year } : {}), ...(w.quarter ? { quarter: w.quarter } : {}) };
}

// Why a row's Part D figure is not used, or null when it is usable. A row with no Part D join says
// its own reason (the builder's code, in the spec's words); reason.fallback only when it has none.
function partDProblem(row, words) {
  const pd = row && row.part_d;
  if (!pd) {
    const own = partDUnmatchedLine(row, reasonVars(row, words));
    return own ? own.text : say('reason.fallback');
  }
  if (pd.outlier === true) {
    return 'The Part D file flags this drug’s average spending per dosage unit as an outlier, so OpenBill does not use it as a Medicare figure.';
  }
  if (!usable(pd.avg_per_unit, 'usd')) return 'The matched Part D row has no usable average spending per dosage unit.';
  const per = pd.avg_per_unit.per;
  if (per === undefined) {
    return `The Part D average does not say which unit it is per, so it cannot be compared with NADAC’s price per ${row.unit}.`;
  }
  if (per !== row.unit) {
    return `The Part D average is per ${per}, but NADAC prices this NDC per ${row.unit}, so the two cannot be compared.`;
  }
  return null;
}

/**
 * The one name a Part D figure is filed under, for {partd_name}: CMS aggregates the Overall row by
 * brand and generic name together (fact pd-04), so a brand row (Abilify / Aripiprazole) is the
 * brand's own figure and is named by its brand; the generic is used only when there is no brand
 * (stage 2 review F-C). The name is as CMS files it: a trailing '*' marks a name whose routes are
 * mixed (method.source.partd), and the spec's samples keep it ("Diazepam*").
 */
export function partDName(pd) {
  const n = pd ? [pd.brand_name, pd.generic_name].find((x) => typeof x === 'string' && x.trim()) : null;
  return n ? n.trim() : '';
}

function partDNames(pd) {
  return [pd.brand_name, pd.generic_name]
    .filter((n) => typeof n === 'string' && n.trim())
    .filter((n, i, all) => all.findIndex((x) => x.toUpperCase() === n.toUpperCase()) === i)
    .map((n) => `“${n}”`)
    .join(' / ');
}

function periodText(rec) {
  const p = parsePeriod(rec.period);
  return p ? `${p.start} to ${p.end}` : `the period starting ${rec.effective_date}`;
}

// The data year of a Part D record: the year its period ends (2024).
function partDYear(rec) {
  const p = parsePeriod(rec && rec.period);
  return p ? p.end.slice(0, 4) : String((rec && rec.effective_date) || '').slice(0, 4);
}

// ---- N7: what Part D spent under one name (decision 92) ------------------------------------------

/**
 * Medicare Part D's total spending in its data year under the product's name (N7, decision 92),
 * or null. It is CMS's Tot_Spndng for the one Overall row whose Brnd_Name is, exactly
 * (totalsName), the FDA proprietary name every row of the product with an FDA record carries. It is
 * never a figure for this product, a pack or a unit, and it is never compared with anything: every
 * strength, form, maker and route under the name, gross, before rebates, with what patients paid.
 * null when: there is no table; any row is sold without a prescription (Part D leaves those out,
 * pd-05); no row has an FDA record, or the rows' FDA names differ; no entry is under that name;
 * a row joined to a Part D name other than that one; no row joined to it and a row's own Part D
 * reason says its spending may be under another row (otherPartDRow, decision 99); every row was
 * first marketed after the data year (reason.partd.not_in_year: the year's total cannot include
 * the product); or the entry has no spending record. `outlier` is true when CMS flags the name's
 * average per unit that year, and `lines` then says so (note.partd.total.outlier).
 * facts: pd-01, pd-02, pd-03 (gross cost, with patient pay, before rebates), pd-15 (the year's
 * aggregate), pd-05
 * @param {readonly object[]} rows linked rows of one product
 * @param {object|null|undefined} totals doc.part_d_totals
 * @returns {Readonly<{ key: string, name: string, record: object, claims: object|null, beneficiaries: object|null, outlier: boolean, pd_year: string, label: string, amount: string, lines: readonly { key: string, text: string }[] }>|null}
 */
export function partDTotal(rows, totals) {
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.some((r) => r.otc !== false)) return null;
  const names = distinctSorted(rows.map((r) => (r.identity ? totalsName(r.identity.proprietary_name) : '')).filter(Boolean));
  if (names.length !== 1) return null;
  const hit = totalUnderName(totals, names[0]);
  if (!hit) return null;
  if (rows.some((r) => r.part_d && totalsName(r.part_d.brand_name) !== names[0])) return null;
  if (!rows.some((r) => r.part_d) && rows.some((r) => otherPartDRow(r, names[0]))) return null;
  if (rows.every((r) => r.part_d_unmatched && r.part_d_unmatched.code === 'not_in_data_year')) return null;
  const rec = hit.entry.spending;
  if (!usable(rec, 'usd')) return null;
  const year = partDYear(rec);
  const name = hit.key.trim();
  const outlier = hit.entry.outlier === true;
  return Object.freeze({
    key: hit.key,
    name,
    record: rec,
    claims: usable(hit.entry.claims, 'count') ? hit.entry.claims : null,
    beneficiaries: usable(hit.entry.beneficiaries, 'count') ? hit.entry.beneficiaries : null,
    outlier,
    pd_year: year,
    label: say('label.partd.total', { pd_year: year }),
    amount: formatFiledTotal(rec.value),
    lines: Object.freeze([
      line('note.partd.total', say('note.partd.total', { name, pd_year: year })),
      ...(outlier ? [line('note.partd.total.outlier', say('note.partd.total.outlier', { pd_year: year }))] : []),
    ]),
  });
}

// The builder's codes that say more than one Part D row could be this product's, or that none
// could be picked: the name's total would then be a guess too (decision 99).
const PARTD_UNPICKED = new Set(['ambiguous_name', 'ambiguous_generic', 'ambiguous_presentation', 'ambiguous_salt', 'ambiguous_cut_name', 'release_form_conflict']);

/**
 * True when a row's own Part D reason says the product's Part D spending may be under a row other
 * than `name` (totalsName): the reason says no row could be picked (PARTD_UNPICKED); it is about a
 * row of another name that CMS files the product under (COSENTYX SENSOREADY PEN's is 'Cosentyx
 * Sensoready Pen', not 'Cosentyx'); or, for a generic, CMS's row of this name has another generic
 * name than FDA's listing ('Insulin Glargine' for insulin glargine-yfgn). A trade name is the
 * product's own whatever generic name stands beside it (Creon). The two "no row" codes name
 * another form's row only to describe it, so they say nothing here.
 */
function otherPartDRow(row, name) {
  const u = row && row.part_d_unmatched;
  if (!u || !u.code || u.code === 'no_brand_name' || u.code === 'no_generic_name') return false;
  if (PARTD_UNPICKED.has(u.code)) return true;
  if (u.name && totalsName(u.name) !== name) return true;
  return u.code === 'generic_name_disagrees' && row.rate_class === 'G';
}

function partDReference(row) {
  const pd = row.part_d;
  const rec = pd.avg_per_unit;
  const basis = pd.basis === 'brand' ? 'its brand name' : pd.basis === 'generic' ? 'its generic name' : 'name';
  // facts: pd-01, pd-02, pd-03
  let reason = `Medicare Part D’s gross cost per ${rec.per} for ${partDNames(pd) || 'the matched name'}, ${periodText(rec)}, matched to this NDC by ${basis}.`;
  if (pd.outlier === null) reason += ` ${PART_D_BLANK_FLAG_NOTE}`;
  return { kind: 'part_d', label: say('label.partd', { pd_year: partDYear(rec) }), tense: 'past', record: rec, reason };
}

function partBReference(row, rec) {
  const pb = row.part_b;
  const dosage = pb.hcpcs_dosage || pb.payment_limit.per || 'billing unit';
  // The code's own description says which setting it pays in (J1817: "Insulin for insulin pump
  // use"). It is null for CPT codes, whose descriptors are AMA copyright, and then left out.
  const described =
    typeof pb.short_description === 'string' && pb.short_description.trim()
      ? ` The CMS payment limit file describes HCPCS ${pb.hcpcs} as “${pb.short_description.trim()}”.`
      : '';
  const note = partBSettingNote(row);
  return {
    kind: 'part_b',
    label: say('label.partb'),
    tense: 'present',
    record: rec,
    reason: `Medicare Part B’s payment limit for HCPCS ${pb.hcpcs} (per ${dosage}) for ${periodText(pb.payment_limit)}, converted to dollars per ${row.unit} for this NDC.${described} ${note}`,
    setting_note: note,
    inputs: partBInputs(row),
  };
}

// A Part B code whose own description says it is for insulin used in a pump (J1811, J1813,
// J1817), and a product that is a pen or a pen cartridge by its NADAC name or FDA dosage form
// (reason.partb.pen_insulin; facts: pb-07, pb-08). A pump cartridge (FIASP PUMPCART) is not a pen.
const PUMP_INSULIN_RE = /insulin pump/i;
const PEN_WORD_RE = /^(PEN|PENS|FLEXPEN|KWIKPEN|PENFILL|FLEXTOUCH|SOLOSTAR|CARTRIDGE|CART|CARTS)$/;

/**
 * True for a row whose Part B code is a pump-insulin code and whose product is a pen or a pen
 * cartridge: Part B does not cover insulin taken with a pen, so no Part B figure is used.
 * @param {object} row linked row
 * @returns {boolean}
 */
export function isPenUnderPumpCode(row) {
  const pb = row && row.part_b;
  if (!pb || !PUMP_INSULIN_RE.test(String(pb.short_description || ''))) return false;
  const words = String(row.name || '').toUpperCase().split(/[^A-Z]+/);
  const form = String((row.identity && row.identity.dosage_form) || '').toUpperCase();
  return words.some((w) => PEN_WORD_RE.test(w)) || /\bPEN\b/.test(form);
}

function partBFigure(row, quarter) {
  if (isPenUnderPumpCode(row)) return missing(say('reason.partb.pen_insulin'), { reason_key: 'reason.partb.pen_insulin' });
  return partBPerNadacUnit(row, quarter);
}

// ---- F3: the Medicare negotiated price (maximum fair price) ----------------------------------

/**
 * @typedef {object} MfpStatus
 * @property {'live'|'upcoming'|'unpriced'|'left'|'ended'|'none'} status  on `date`: a price in
 *                        force; none yet but one that starts later; a selection with a start date
 *                        in the file but no price there (whatever the year: no date of CMS's is
 *                        built in); a drug that left the program (its last price ended on a
 *                        31 December before `date`: note.mfp.left); a price that ended before
 *                        `date` on another day with no later one (the data was not refreshed:
 *                        fresh.mfp.ended); or no negotiated price for the row
 * @property {string} date                the date it was judged on
 * @property {object|null} price          the price entry in force ({ effective_date, end_date,
 *                                        unit_price, price_30day }) or, for 'left' and 'ended',
 *                                        the one that ended
 * @property {object|null} next           the next priced entry starting after `date`, if any
 * @property {readonly object[]} later    every priced entry starting after `date`, earliest first
 *                                        (next is the first): a future price, never today's
 * @property {boolean} ends               true when the price in force is the drug's last: it ends
 *                                        on a 31 December and none follows (the drug leaves the
 *                                        program the next day: note.mfp.ends)
 * @property {string|null} leaves         the day the drug leaves the program (or left it): the
 *                                        1 January after its last price ends, on 'live' with
 *                                        ends and on 'left'; else null
 * @property {object|null} mfp            row.mfp
 */

const priced = (e) => e && usable(e.unit_price, 'usd') && isIsoDate(e.effective_date);

/**
 * The day a drug leaves the negotiation program when `price` is its last one, or null. A deselected
 * drug stops being a selected drug on a 1 January, and its price applies through the 31 December
 * before (facts: mfp-09, mfp-51, mfp-52). CMS's file closes the price of a drug that stays only when
 * it adds the next year's (the 2026-11-02 file left every staying drug's last price open, and the
 * 2026-11-25 file closed 2027's when it added 2028's), so a price that ends on 31 December with
 * none starting after it is the drug leaving, in any year (decision 82). An end on any other day
 * is not read as leaving.
 * @param {object} price a priced entry
 * @param {readonly object[]} prices every priced entry of the row
 * @returns {string|null}
 */
function leavesAfter(price, prices) {
  const end = price.end_date;
  if (!isIsoDate(end) || end.slice(5) !== '12-31' || prices.some((e) => e.effective_date > end)) return null;
  return `${Number(end.slice(0, 4)) + 1}-01-01`;
}

/**
 * Each negotiation cycle (its initial price applicability year, row.mfp.ipay): how many prices CMS
 * published for it and CMS's estimate of their effect on net spending, for panel.mfp_vs_partd.
 * The one table of them: the card and the drug pages both read it through mfpVsPartDText(), and a
 * test holds that every cycle in data/drugs.json is here (decision 82). facts: mfp-05 (the ten 2026
 * prices, 22% lower net spending), mfp-12 (the 15 second-cycle prices, 44%), mfp-53 (the 13 prices
 * for 2028, about 45%).
 */
export const MFP_CYCLES = Object.freeze({
  2026: Object.freeze({ n_cycle: 'ten', cms_net: '22' }),
  2027: Object.freeze({ n_cycle: 'fifteen', cms_net: '44' }),
  2028: Object.freeze({ n_cycle: 'thirteen', cms_net: '45' }),
});

/** The sentence of panel.mfp_vs_partd that needs a cycle's figures, cut when the cycle is not in MFP_CYCLES. */
const MFP_CYCLE_SENTENCE = / CMS estimated that the \{n_cycle\} \{mfp_year\} negotiated prices together would have meant \{cms_net\}% lower net spending\./;

/**
 * panel.mfp_vs_partd filled: Part D's older figure on a negotiated-price card, and why the gap is
 * no saving. A cycle missing from MFP_CYCLES loses only CMS's estimate, never the warning.
 * @param {{ pd_year: string, partd_pack: string, qty_phrase: string, mfp_start: string }} v
 * @param {number|string} ipay the cycle of the card's negotiated price (row.mfp.ipay)
 * @returns {string}
 */
export function mfpVsPartDText(v, ipay) {
  const cycle = MFP_CYCLES[ipay] || null;
  const words = SLOTS['panel.mfp_vs_partd'].text;
  if (!cycle) return fill(swap(words, MFP_CYCLE_SENTENCE, ''), v);
  return fill(words, { ...v, mfp_year: String(ipay), n_cycle: cycle.n_cycle, cms_net: cycle.cms_net });
}

/**
 * Which negotiated price applies to a row on a date (YYYY-MM-DD): today on the card, the NADAC
 * file's date on the static pages. A price applies from its effective date through its end date
 * (no end date: open). Pure.
 * @param {object} row linked row (row.mfp may be absent)
 * @param {string} date
 * @returns {MfpStatus}
 */
export function mfpStatus(row, date) {
  if (!isIsoDate(date)) throw new RangeError(`mfpStatus needs a date as YYYY-MM-DD, got ${JSON.stringify(date)}`);
  const mfp = row && row.mfp ? row.mfp : null;
  const out = (status, price = null, later = [], leaves = null) =>
    Object.freeze({ status, date, price, next: later[0] || null, later: Object.freeze(later), ends: status === 'live' && leaves !== null, leaves, mfp });
  if (!mfp || !Array.isArray(mfp.prices)) return out('none');
  const prices = mfp.prices.filter(priced).sort((a, b) => cmp(a.effective_date, b.effective_date));
  // Selected (a row with a start date) but no price in the file: said as such, whatever the year.
  if (!prices.length) return out(mfp.prices.some((e) => e && isIsoDate(e.effective_date)) ? 'unpriced' : 'none');
  const covers = (e) => e.effective_date <= date && (!e.end_date || e.end_date >= date);
  const live = prices.filter(covers);
  const later = prices.filter((e) => e.effective_date > date);
  if (live.length) {
    const price = live[live.length - 1];
    return out('live', price, later, leavesAfter(price, prices));
  }
  if (later.length) return out('upcoming', null, later);
  const ended = prices.filter((e) => e.end_date && e.end_date < date);
  if (!ended.length) return out('none');
  const last = ended[ended.length - 1];
  const leaves = leavesAfter(last, prices);
  return leaves ? out('left', last, [], leaves) : out('ended', last);
}

function mfpReference(row, st) {
  const rec = st.price.unit_price;
  const year = st.price.effective_date.slice(0, 4);
  const until = st.price.end_date ? `through ${st.price.end_date}` : 'with no end date in the file';
  // facts: mfp-02, mfp-33, mfp-35
  const reason = `Medicare’s negotiated price (maximum fair price) per unit for NDC-9 ${row.mfp.ndc9} (${row.mfp.selected_drug}), in force from ${st.price.effective_date} ${until}, read from CMS’s negotiated price file.`;
  return { kind: 'mfp', label: say('label.mfp', { mfp_year: year }), tense: 'present', record: rec, reason, mfp: st };
}

/**
 * The Medicare figure for one linked row, in the order of the reference rule (method.rule.reference):
 * the negotiated price when one is in force on `date` for the row's own NDC-9; otherwise Part D's
 * data-year gross cost for the matched name, when its unit equals row.unit and CMS does not flag
 * it as an outlier (a blank flag, outlier null, counts as not flagged and the reason says so);
 * otherwise Part B's payment limit converted to the NADAC unit (partBPerNadacUnit), when the
 * package unit is reconciled and the product is not a pen under a pump-insulin code. Otherwise
 * Missing with `reason`, `part_d_reason` and `part_b_reason`.
 * `alternates` lists every other usable figure (so a negotiated-price row keeps its Part D and
 * Part B figures for the panel); `alternate` is the Part B figure when Part D is the reference.
 * summarizeProduct() takes the negotiated price only when every NDC of the product has one.
 * @param {object} row
 * @param {{ date?: string, sources?: object }} [opts] date: YYYY-MM-DD the negotiated price is judged
 *   on; default the row's NADAC file date. sources: data/drugs.json → sources, for the data year and
 *   quarter a no-figure row's reason line names
 * @returns {Reference|Missing}
 */
export function referencePrice(row, opts = {}) {
  assertLinked(row);
  const date = (opts && opts.date) || (row && row.nadac && (row.nadac.as_of_date || row.nadac.effective_date));
  return referenceFrom(medicareCandidates(row, date, productYears([{ row }], opts && opts.sources)));
}

// referencePrice() of a row's medicareCandidates().
function referenceFrom(c) {
  const usableOnes = ['mfp', 'part_d', 'part_b'].filter((k) => !c[k].missing);
  if (!usableOnes.length) {
    return missing(say('reason.ndc.none', { partd_reason: c.part_d.reason, partb_reason: c.part_b.reason }), { part_d_reason: c.part_d.reason, part_b_reason: c.part_b.reason });
  }
  const first = c[usableOnes[0]];
  const alternates = Object.freeze(usableOnes.slice(1).map((k) => c[k]));
  return Object.freeze({
    ...first,
    alternate: first.kind === 'part_d' && !c.part_b.missing ? c.part_b : null,
    alternates,
    ...(c.part_b.missing ? { part_b_reason: c.part_b.reason } : {}),
    ...(c.part_d.missing && first.kind !== 'part_d' ? { part_d_reason: c.part_d.reason } : {}),
  });
}

// Each Medicare figure of a row on its own: { mfp, part_d, part_b }, each a frozen Reference or Missing.
// `words`: the unit word and years a no-figure row's own reason line needs (reasonVars()).
function medicareCandidates(row, date, words) {
  const st = isIsoDate(date) ? mfpStatus(row, date) : null;
  const mfp = st && st.status === 'live' ? Object.freeze(mfpReference(row, st)) : missing('No Medicare negotiated price is in force for this NDC.', { mfp: st });
  const d = partDProblem(row, words);
  const partD = d === null ? Object.freeze(partDReference(row)) : missing(d);
  const b = partBFigure(row, words && words.quarter);
  const partB = b.missing ? b : Object.freeze(partBReference(row, b));
  return { mfp, part_d: partD, part_b: partB, status: st };
}

/** The filed inputs of a row's Part B price per NADAC unit, labelled for inputDates(). */
function partBInputs(row) {
  const pb = row.part_b;
  return Object.freeze([
    Object.freeze({ label: 'Part B limit', record: pb.payment_limit }),
    Object.freeze({ label: 'Part B crosswalk', record: pb.bill_units_per_package }),
    Object.freeze({ label: 'Part B crosswalk', record: pb.package_size }),
    Object.freeze({ label: 'Part B crosswalk', record: pb.package_qty }),
  ]);
}

/**
 * The inputs of a calculated figure, with each input's own date or period, for showing next to
 * the figure (docs/ARCHITECTURE.md: "Next to any calculated figure the card shows each input's
 * own date or period, never the oldest date alone"). A calculated record is flat and keeps only
 * the oldest of its inputs' dates, so the inputs are passed in: [{ label, record }], e.g.
 * { label: 'NADAC', record: row.nadac }. Inputs with the same label are merged; each distinct
 * date is listed. Returns, in first-seen label order, frozen
 * { label, source_name, source_files, effective_dates, periods, as_of_dates, retrieved_dates, text }
 * where text is e.g. "NADAC eff. 2026-09-23 (file of 2026-10-14, retrieved 2026-10-17)" or
 * "Part D 2024-01-01 to 2024-12-31 (file of 2026-06-25, retrieved 2026-10-18)". Up to three
 * distinct effective dates are listed; more are given as "between <first> and <last>, N dates".
 * @param {{ label: string, record: object }[]} inputs
 * @returns {readonly object[]}
 */
export function inputDates(inputs) {
  if (!Array.isArray(inputs)) throw new TypeError('inputDates needs an array of { label, record }');
  const groups = new Map();
  for (const x of inputs) {
    if (!x || typeof x.label !== 'string' || !x.label.trim()) throw new TypeError('inputDates: every input needs a label');
    const p = validateRecord(x.record);
    if (p.length) throw new Error(`inputDates: the ${x.label} input is not a valid record: ${p.join('; ')}`);
    if (!groups.has(x.label)) groups.set(x.label, []);
    groups.get(x.label).push(x.record);
  }
  const list = (values) => distinctSorted(values);
  const out = [];
  for (const [label, recs] of groups) {
    const periods = list(recs.map((r) => r.period));
    const effective = list(recs.map((r) => r.effective_date));
    const asOf = list(recs.map((r) => r.as_of_date));
    const retrieved = list(recs.map((r) => r.retrieved_date));
    const bits = [];
    if (periods.length) {
      bits.push(
        periods
          .map((p) => {
            const pp = parsePeriod(p);
            return `${pp.start} to ${pp.end}`;
          })
          .join(', '),
      );
      // Period data is effective from its period's start; say so only when that differs.
      const startsOwnPeriod = (r) => Boolean(r.period) && parsePeriod(r.period).start === r.effective_date;
      if (!recs.every(startsOwnPeriod)) bits.unshift(`eff. ${datesText(effective)}`);
    } else {
      bits.push(`eff. ${datesText(effective)}`);
    }
    const meta = [];
    if (asOf.length) meta.push(`file of ${datesText(asOf)}`);
    meta.push(`retrieved ${datesText(retrieved)}`);
    out.push(
      Object.freeze({
        label,
        source_name: list(recs.map((r) => r.source_name)).join(' / '),
        source_files: Object.freeze(list(recs.flatMap((r) => String(r.source_file).split(' + ')))),
        effective_dates: Object.freeze(effective),
        periods: Object.freeze(periods),
        as_of_dates: Object.freeze(asOf),
        retrieved_dates: Object.freeze(retrieved),
        text: `${label} ${bits.join(', ')} (${meta.join(', ')})`,
      }),
    );
  }
  return Object.freeze(out);
}

function datesText(dates) {
  if (dates.length <= 3) return dates.join(', ');
  return `between ${dates[0]} and ${dates[dates.length - 1]}, ${formatCount(dates.length)} dates`;
}

// Direction-specific: "at or beyond 20× or 0.2×" left the reader to work out which end applied.
// The words are compare.extreme.record_reason's (F1).
function extremeCaveat(value) {
  const high = value >= EXTREME_HIGH;
  const size = say('compare.extreme.record_reason', { threshold: high ? EXTREME_HIGH : EXTREME_LOW }, high ? 0 : 1);
  return `At ${multipleWords(value)}, ${size}. A gap that large means the two figures may not describe the same unit or product, or the price may have changed between their dates; check what each one covers before relying on the multiple.`;
}

/**
 * The comparison ("How the two compare"; RULES id 'spread'): the Medicare figure per unit ÷ the
 * average invoice price (NADAC) per unit, as a ratio record. `comparable` and `caveats` decide
 * derived vs estimated (see deriveRecord); every Part D and Part B comparison is estimated. If
 * the two records are per different units the ratio is estimated and says so. An estimated
 * ratio at or above EXTREME_HIGH (20) or at or below EXTREME_LOW (0.2) also carries the caveat
 * that the two figures may not describe the same unit or product. Missing if the ratio rounds
 * to 0. Never call it with a negotiated price or an F4 estimate (house rule: no multiple
 * against either); spreadForRow() refuses a negotiated price.
 * @param {object} nadacRec usd record
 * @param {object} refRec   usd record, the Medicare figure
 * `basis`, when given, is a sentence saying why the two figures are comparable; it follows the
 * arithmetic in the reason, so a derived spread says why it is derived.
 * @param {{ comparable: boolean, caveats?: string[], basis?: string }} opts
 * @returns {object|Missing}
 */
export function spread(nadacRec, refRec, opts) {
  assertRecord(nadacRec, 'usd', 'spread NADAC record');
  assertRecord(refRec, 'usd', 'spread reference record');
  let comparable = opts && opts.comparable;
  const caveats = [...((opts && opts.caveats) || [])];
  if (nadacRec.per && refRec.per && nadacRec.per !== refRec.per) {
    comparable = false;
    caveats.push(`The Medicare figure is per ${refRec.per} but NADAC is per ${nadacRec.per}.`);
  }
  const value = divideMoney(refRec.value, nadacRec.value, 10);
  if (!(value > 0)) return missing('The Medicare figure is too small next to NADAC to state as a multiple.');
  const weakInput = [refRec, nadacRec].some((r) => !['filed', 'published', 'derived'].includes(r.state));
  if ((comparable === false || weakInput) && (value >= EXTREME_HIGH || value <= EXTREME_LOW)) caveats.push(extremeCaveat(value));
  return deriveRecord({
    value,
    kind: 'ratio',
    rule: ruleFor('spread'),
    inputs: [refRec, nadacRec],
    labels: ['Medicare figure', 'average invoice price (NADAC)'],
    comparable,
    caveats,
    detail: [`${formatUnitPrice(refRec.value)} ÷ ${formatUnitPrice(nadacRec.value)} = ${formatSpreadMultiple(value)}`, opts && opts.basis]
      .filter((s) => typeof s === 'string' && s.trim())
      .join('. '),
  });
}

function lowerMedian(values) {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor((v.length - 1) / 2)];
}

/**
 * What nameOutlier() compares a product with: for every Part D name that linked rows point at,
 * each product's (row.name's) NADAC prices per unit. Build it once from all linked rows and pass
 * it to summarizeProduct(rows, qty, { partDContext }). It also carries each name's FX-05 test
 * (nameWideTests, read with nameWide()), so a card without the context gets no name-wide test.
 * @param {object[]} rows linked rows (linkRows)
 * @returns {Map<string, Map<string, Map<string, number[]>>>} key → product name → unit → NADAC values
 */
export function partDNameContext(rows) {
  const out = new Map();
  const rowsByKey = new Map();
  for (const row of rows) {
    if (!row || !row.part_d || !row.part_d.key || !usable(row.nadac, 'usd')) continue;
    if (!out.has(row.part_d.key)) {
      out.set(row.part_d.key, new Map());
      rowsByKey.set(row.part_d.key, []);
    }
    rowsByKey.get(row.part_d.key).push(row);
    const byName = out.get(row.part_d.key);
    if (!byName.has(row.name)) byName.set(row.name, new Map());
    const byUnit = byName.get(row.name);
    if (!byUnit.has(row.unit)) byUnit.set(row.unit, []);
    byUnit.get(row.unit).push(row.nadac.value);
  }
  // Each name's FX-05 test is worked out when a card first asks for it (nameWide), from that
  // name's rows in their order here, so it equals nameWideTests(rows) for the name. The page no
  // longer tests every Part D name before its first card (stage 2 review, behaviour F-B).
  NAME_WIDE_BY_CONTEXT.set(out, { rowsByKey, tests: new Map() });
  return out;
}

/**
 * The name-outlier caveat for a row joined to a Part D name, or null: when the lower median of
 * this product's NADAC prices (per row.unit) is at least NAME_OUTLIER_FACTOR times the lower
 * median of the other products' own lower medians under the same name and unit. Only that
 * direction: a product far cheaper than the others is often the common one that dominates the
 * claims, so nothing says the average describes the others. Null without a context, or with no
 * other product to compare.
 * @param {object} row linked row with part_d
 * @param {Map} [context] partDNameContext(allRows)
 * @returns {{ ratio: number, mine: number, others: number, products: number, text: string }|null}
 */
export function nameOutlier(row, context) {
  if (!context || !row.part_d || !context.has(row.part_d.key)) return null;
  const byName = context.get(row.part_d.key);
  const mineValues = byName.has(row.name) ? byName.get(row.name).get(row.unit) : null;
  if (!mineValues || !mineValues.length) return null;
  const medians = [];
  for (const [name, byUnit] of byName) {
    if (name === row.name || !byUnit.has(row.unit)) continue;
    medians.push(lowerMedian(byUnit.get(row.unit)));
  }
  if (!medians.length) return null;
  const mine = lowerMedian(mineValues);
  const others = lowerMedian(medians);
  const ratio = divideMoney(mine, others, 10);
  if (!(ratio >= NAME_OUTLIER_FACTOR)) return null;
  const n = medians.length;
  const unit = row.unit ? ` per ${row.unit}` : '';
  const text = `This product’s middle NADAC price, ${formatUnitPrice(mine)}${unit}, is ${formatMultiple(ratio)} the middle NADAC price of the ${formatCount(n)} other product${n === 1 ? '' : 's'} CMS averages under ${partDNames(row.part_d) || 'the same Part D name'} (${formatUnitPrice(others)}${unit}), so the Part D average may mostly describe ${n === 1 ? 'that product' : 'those products'}, not this one.`;
  return Object.freeze({ ratio, mine, others, products: n, text });
}

// ---- FX-05: one Part D average across a name's products; FX-04: NADAC that moved a lot ----

// The name-wide test of each Part D name, for the contexts partDNameContext() builds: each name's
// rows, and the tests worked out so far. Kept beside the context (not in it) so the context stays
// the Map nameOutlier() documents.
const NAME_WIDE_BY_CONTEXT = new WeakMap();

/**
 * @typedef {object} NameWide
 * @property {string} key             the Part D name's key (Brnd_Name|Gnrc_Name)
 * @property {string} partd_name      the name the card says (the brand name, else the generic)
 * @property {boolean} flagged        flip || apart || maker: no multiple on its cards
 * @property {'flip'|'apart'|'maker'|null} test  the test the card names: flip first, then apart, then maker
 * @property {boolean} flip           rule a: some product reads ≥ 1.05 times the average and another < 0.95
 * @property {boolean} apart          rule b: the highest product median ÷ the lowest ≥ NAME_WIDE_PRODUCT_FACTOR
 * @property {boolean} maker          rule d: the average ÷ the claims-median maker's ≥ NAME_WIDE_MAKER_FACTOR
 * @property {number} products        products (NADAC descriptions) under the name with a Part D figure
 * @property {number} lo              the lowest product median NADAC per unit
 * @property {number} hi              the highest
 * @property {{ name: string, claims: number, avg: number }|null} median_maker  the maker where
 *                                    cumulative claims, makers sorted by average, first reach half
 * @property {number|null} maker_ratio  the average ÷ that maker's average (JS double, unrounded)
 */

function makerAt(makers) {
  const list = (Array.isArray(makers) ? makers : []).filter((m) => Array.isArray(m) && typeof m[0] === 'string' && m[1] > 0 && m[2] > 0);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a[2] - b[2] || cmp(a[0], b[0]));
  const total = sorted.reduce((sum, m) => sum + m[1], 0);
  let cumulative = 0;
  for (const m of sorted) {
    cumulative += m[1];
    if (cumulative * 2 >= total) return Object.freeze({ name: m[0], claims: m[1], avg: m[2] });
  }
  return null;
}

function nameWideOf(key, pd, products) {
  const avg = pd.avg_per_unit.value;
  const medians = [...products.values()].map((values) => lowerMedian(values));
  const ratios = medians.map((m) => avg / m);
  const flip = ratios.some((r) => r >= 1.05) && ratios.some((r) => r < 0.95);
  const lo = Math.min(...medians);
  const hi = Math.max(...medians);
  const apart = hi / lo >= NAME_WIDE_PRODUCT_FACTOR;
  const median = makerAt(pd.makers);
  const makerRatio = median ? avg / median.avg : null;
  const maker = makerRatio !== null && makerRatio >= NAME_WIDE_MAKER_FACTOR;
  return Object.freeze({
    key,
    partd_name: partDName(pd) || key,
    flagged: flip || apart || maker,
    test: flip ? 'flip' : apart ? 'apart' : maker ? 'maker' : null,
    flip,
    apart,
    maker,
    products: medians.length,
    lo,
    hi,
    median_maker: median,
    maker_ratio: makerRatio,
  });
}

/**
 * FX-05 (owner call 1): every Part D name's name-wide test, over the rows whose own Part D figure
 * is usable (the rows a Part D comparison is made for). A product's median is the lower median of
 * its rows' NADAC prices per unit; the ratios are JS doubles, unrounded. Pure.
 * @param {object[]} rows linked rows (linkRows)
 * @returns {Map<string, NameWide>} key → its test
 */
export function nameWideTests(rows) {
  const byKey = new Map();
  for (const row of rows) {
    if (!row || !row.part_d || !row.part_d.key || !usable(row.nadac, 'usd') || partDProblem(row) !== null) continue;
    if (!byKey.has(row.part_d.key)) byKey.set(row.part_d.key, { pd: row.part_d, products: new Map() });
    const entry = byKey.get(row.part_d.key);
    if (!entry.products.has(row.name)) entry.products.set(row.name, []);
    entry.products.get(row.name).push(row.nadac.value);
  }
  const out = new Map();
  for (const [key, { pd, products }] of [...byKey].sort((a, b) => cmp(a[0], b[0]))) out.set(key, nameWideOf(key, pd, products));
  return out;
}

/**
 * The name-wide test of a row's Part D name from a partDNameContext() context, or null (no
 * context, a context not built by partDNameContext, or no Part D name).
 * @param {object} row linked row
 * @param {Map} [context] partDNameContext(allRows)
 * @returns {NameWide|null}
 */
export function nameWide(row, context) {
  const named = context ? NAME_WIDE_BY_CONTEXT.get(context) : null;
  if (!named || !row || !row.part_d || !row.part_d.key) return null;
  const key = row.part_d.key;
  if (!named.tests.has(key)) {
    const own = named.rowsByKey.get(key);
    named.tests.set(key, own ? nameWideTests(own).get(key) || null : null);
  }
  return named.tests.get(key);
}

/**
 * @typedef {object} TimeGap
 * @property {'median'|'ndc'} moved    the product's weekly lower median moved, or (only) an NDC's own series
 * @property {string|null} ndc         the NDC whose series moved most, when moved is 'ndc'
 * @property {boolean} one_ndc         the body says "one of its NDCs" (moved 'ndc' on a product of several NDCs)
 * @property {number} ratio            highest ÷ lowest of that series (JS double)
 * @property {{ value: number, date: string|null }} lo   the lowest filed weekly value and its week
 * @property {{ value: number, date: string|null }} hi   the highest
 * @property {string|null} span_start  the first week of the NADAC yearly file
 * @property {number} ndcs_moved       NDCs whose own series moved TIME_GAP_FACTOR or more
 */

function seriesValueAt(series, w) {
  for (const run of series) if (Array.isArray(run) && run[0] <= w && w <= run[1]) return run[2];
  return null;
}

/**
 * FX-04 (owner call 4): whether a product's NADAC moved TIME_GAP_FACTOR times or more (highest ÷
 * lowest) across the weekly files of the current NADAC year, by any NDC's own lowest and highest
 * weekly value (row.nadac_history) or by the product's weekly lower median (the `series` the
 * builder keeps on the NDCs of a description whose median could move that much). Null when it
 * did not, or the rows carry no history. Pure.
 * @param {object[]} rows the product's linked rows
 * @param {{ nadac?: { history?: { weeks?: string[] } } }} [sources] data/drugs.json → sources, for the week dates
 * @returns {TimeGap|null}
 */
export function timeGap(rows, sources) {
  const weeks = sources && sources.nadac && sources.nadac.history && Array.isArray(sources.nadac.history.weeks) ? sources.nadac.history.weeks : null;
  const histories = rows.filter((r) => r && r.nadac_history && usable(r.nadac_history.low, 'usd') && usable(r.nadac_history.high, 'usd'));
  if (!histories.length) return null;
  const spanStart = weeks && weeks.length ? weeks[0] : histories.map((r) => r.nadac_history.from).filter(isIsoDate).sort()[0] || null;
  let best = null;
  let moved = 0;
  for (const r of histories) {
    const h = r.nadac_history;
    const ratio = h.high.value / h.low.value;
    if (!(ratio >= TIME_GAP_FACTOR)) continue;
    moved++;
    if (!best || ratio > best.ratio) best = { row: r, ratio };
  }
  // The weekly lower median over the NDCs that carry their weekly values.
  let median = null;
  const withSeries = histories.filter((r) => Array.isArray(r.nadac_history.series) && r.nadac_history.series.length);
  if (withSeries.length >= 2) {
    const last = Math.max(...withSeries.flatMap((r) => r.nadac_history.series.map((run) => run[1])));
    let lo = null;
    let hi = null;
    for (let w = 0; w <= last; w++) {
      const values = withSeries.map((r) => seriesValueAt(r.nadac_history.series, w)).filter((v) => typeof v === 'number' && v > 0);
      if (!values.length) continue;
      const m = lowerMedian(values);
      if (!lo || m < lo.value) lo = { value: m, date: weeks ? weeks[w] || null : null };
      if (!hi || m > hi.value) hi = { value: m, date: weeks ? weeks[w] || null : null };
    }
    if (lo && hi && hi.value / lo.value >= TIME_GAP_FACTOR) median = { lo, hi, ratio: hi.value / lo.value };
  }
  if (!median && !best) return null;
  if (median) {
    return Object.freeze({ moved: 'median', ndc: null, one_ndc: false, ratio: median.ratio, lo: Object.freeze(median.lo), hi: Object.freeze(median.hi), span_start: spanStart, ndcs_moved: moved });
  }
  const h = best.row.nadac_history;
  return Object.freeze({
    moved: 'ndc',
    ndc: best.row.ndc,
    one_ndc: rows.length > 1,
    ratio: best.ratio,
    lo: Object.freeze({ value: h.low.value, date: h.low.as_of_date || null }),
    hi: Object.freeze({ value: h.high.value, date: h.high.as_of_date || null }),
    span_start: spanStart,
    ndcs_moved: moved,
  });
}

// ---- N5 (decision 95): price over time ---------------------------------------------------------

/**
 * @typedef {object} SameYearNadac
 * @property {object} record  the product's NADAC per unit in the mid-year weekly file of Part D's data
 *                            year: one NDC's filed value (the lower middle of those priced in it),
 *                            dated by that file (as_of_date) and the rate's own effective date
 * @property {number} ndcs    how many of the product's NDCs that file prices in today's unit
 * @property {number} of      how many NDCs the product has today
 */

// The page's same_year and since_january blocks read back once each, so their records keep one identity.
const PAGE_SAME_YEAR = new WeakMap();
const PAGE_SINCE = new WeakMap();

function sameYearSource(sources) {
  const sy = sources && sources.nadac_same_year;
  if (!sy || typeof sy !== 'object' || !isIsoDate(sy.mid_year_week) || !sy.stand_in || typeof sy.stand_in !== 'object') return null;
  return sy;
}

function sameYearNadacReason(sy, unit, ndcs, of) {
  const year = sy.mid_year_week.slice(0, 4);
  if (of === 1) return `Read from NADAC’s ${year} file: this product’s NDC in the weekly file of ${sy.mid_year_week}, dollars per ${unit}, as filed.`;
  const which = ndcs === 1 ? `the one of this product’s ${formatCount(of)} NDCs priced in it` : `the lower middle of the ${formatCount(ndcs)} of this product’s ${formatCount(of)} NDCs priced in it`;
  return `Read from NADAC’s ${year} file, its weekly file of ${sy.mid_year_week}: ${which}, dollars per ${unit}, as filed.`;
}

/**
 * The product's NADAC in the mid-year weekly file of Part D's data year (N5, the same-year check),
 * or Missing with a `code`, or null when the data has no such file (sources.nadac_same_year).
 *
 * From data/drugs.json each row may carry nadac_same_year (tools/build_drugs.py): its own NADAC per
 * unit in the first weekly file on or after 1 July of NADAC's file of Part D's data year. Of the
 * rows priced there in today's unit, the lower middle value is the product's (ties by NDC). The
 * page's data carries the result instead, on one row of the product, as same_year { value,
 * effective_date, ndcs }, or { ndcs: 0 } for 'none' (build.js pageTimes()); the record's source
 * fields are the source entry's, so both give the same record. On the page's data
 * (sources.nadac_same_year.page_blocks) a product without a block gets null: the build gives a
 * block to every product whose card can show the check.
 *
 * Codes: 'mixed_units' (NADAC prices the NDCs in different units), 'none' (no NDC of the product is
 * priced in that file in today's unit).
 * @param {object[]} rows a product's rows
 * @param {object} sources data/drugs.json → sources
 * @param {string} [unitWord] the card's unit word, for the reason
 * @returns {SameYearNadac|Missing|null}
 */
export function sameYearNadac(rows, sources, unitWord) {
  const sy = sameYearSource(sources);
  if (!sy) return null;
  const units = distinctSorted(rows.map((r) => r.unit));
  if (units.length !== 1) return missing(say('same.missing.mixed_units'), { code: 'mixed_units' });
  const unit = units[0];
  const packed = rows.filter((r) => r.same_year);
  if (packed.length > 1) throw new Error('sameYearNadac: more than one row carries same_year');
  const none = () => missing(say('same.missing.none', { pd_year: sy.mid_year_week.slice(0, 4), mid_week: sy.mid_year_week, unit_word: unitWord || unit }), { code: 'none' });
  let pick;
  if (packed.length) {
    const b = packed[0].same_year;
    if (PAGE_SAME_YEAR.has(b)) return PAGE_SAME_YEAR.get(b);
    if (!Number.isInteger(b.ndcs) || b.ndcs < 0 || b.ndcs > rows.length) throw new Error('same_year: ndcs must be a whole number from 0 to the product’s NDCs');
    if (b.ndcs === 0) return none();
    pick = { value: b.value, effective_date: b.effective_date, ndcs: b.ndcs };
  } else if (sy.page_blocks === true) {
    // The page's data (build.js pageDoc()): a product without a block shows no same-year check.
    return null;
  } else {
    const priced = rows
      .filter((r) => r.nadac_same_year && usable(r.nadac_same_year, 'usd') && r.nadac_same_year.per === unit && r.nadac_same_year.as_of_date === sy.mid_year_week)
      .sort((a, b) => a.nadac_same_year.value - b.nadac_same_year.value || cmp(a.ndc, b.ndc));
    if (!priced.length) return none();
    const r = priced[Math.floor((priced.length - 1) / 2)].nadac_same_year;
    pick = { value: r.value, effective_date: r.effective_date, ndcs: priced.length };
  }
  const record = makeRecord({
    value: pick.value,
    kind: 'usd',
    state: 'filed',
    reason: sameYearNadacReason(sy, unit, pick.ndcs, rows.length),
    source_name: sy.name,
    source_url: sy.source_url,
    source_file: sy.source_file,
    effective_date: pick.effective_date,
    retrieved_date: sy.retrieved_date,
    as_of_date: sy.mid_year_week,
    per: unit,
  });
  assertRecord(record, 'usd', 'same-year NADAC');
  const out = Object.freeze({ record, ndcs: pick.ndcs, of: rows.length });
  if (packed.length) PAGE_SAME_YEAR.set(packed[0].same_year, out);
  return out;
}

/**
 * Whether "Most of this gap is time." leads a plain comparison (owner call 95-2): for each end of the
 * card's multiple, the two multiples are more than SAME_YEAR_LEAD_FACTOR times apart and the
 * same-year one is nearer 1 than the square root of the card's (|ln same| ≤ |ln card| ÷ 2), so most
 * of the gap, measured as a ratio, is gone in the same year.
 * @param {number} lo the card's lowest multiple
 * @param {number} hi its highest
 * @param {number} same the same-year multiple
 * @returns {boolean}
 */
export function sameYearLeads(lo, hi, same) {
  if (!(lo > 0) || !(hi > 0) || !(same > 0)) return false;
  return [lo, hi].every((m) => Math.max(m, same) / Math.min(m, same) > SAME_YEAR_LEAD_FACTOR && Math.abs(Math.log(same)) <= Math.abs(Math.log(m)) / 2);
}

/**
 * @typedef {object} SameYear
 * @property {object} record   the same-year multiple: an estimated ratio record (rule same-year)
 * @property {object} nadac    SameYearNadac's record
 * @property {object} partd    the card's Part D average per unit
 * @property {string} pd_year
 * @property {string} mid_week the NADAC weekly file used
 * @property {string} multiple "0.99×", as the hero writes a multiple
 * @property {string} multiple_words "0.99 times"
 * @property {string} text     same.sentence: "… = 0.99 times", in words on screen too, as the spec has it
 * @property {string} stand_in same.stand_in, with this build's numbers
 * @property {number} ndcs
 * @property {number} of
 * @property {readonly object[]} inputs inputDates() of the two inputs
 */

/**
 * The same-year check of a Part D card (N5, rule same-year): Part D's average per unit for its data
 * year over the product's NADAC in the mid-year weekly file of that year (sameYearNadac), an
 * estimated ratio record. Null when the card's figure is not Part D or the data has no such file;
 * Missing with a `code` when there is no figure: sameYearNadac's codes, 'several' (the product's
 * NDCs join more than one Part D figure), 'other_year' (the NADAC file is not of Part D's year).
 * @param {readonly object[]} perNdc summarizeProduct's per-NDC entries ({ row, c })
 * @param {string|null} kind the card's kind of Medicare figure
 * @param {{ unitWord: string }} ctx
 * @param {object} sources data/drugs.json → sources
 * @returns {SameYear|Missing|null}
 */
function sameYearOf(perNdc, kind, ctx, sources) {
  if (kind !== 'part_d') return null;
  const n = sameYearNadac(perNdc.map((x) => x.row), sources, ctx.unitWord);
  if (n === null || n.missing) return n;
  const refs = perNdc.filter((x) => !x.c.part_d.missing).map((x) => x.c.part_d.record);
  const range = rangeOf(refs);
  if (!range.same) return missing(say('same.missing.several'), { code: 'several' });
  const pd = range.min;
  const pdYear = partDYear(pd);
  const mid = n.record.as_of_date;
  if (String(pdYear) !== mid.slice(0, 4)) return missing(say('same.missing.other_year', { pd_year: pdYear, nadac_year: mid.slice(0, 4) }), { code: 'other_year' });
  if (pd.per !== n.record.per) return missing(say('same.missing.mixed_units'), { code: 'mixed_units' });
  const value = divideMoney(pd.value, n.record.value, 10);
  if (!(value > 0)) return missing('The Part D figure is too small next to NADAC to state as a multiple.', { code: 'too_small' });
  const st = sources.nadac_same_year.stand_in;
  const standIn = say('same.stand_in', {
    pd_year: pdYear,
    weeks: formatCount(sources.nadac_same_year.weeks_in_file),
    ndcs: formatCount(st.ndcs),
    median: String(st.median_pct),
    p90: String(st.p90_pct),
  });
  const pdRow = perNdc.find((x) => !x.c.part_d.missing).row;
  const record = deriveRecord({
    value,
    kind: 'ratio',
    rule: ruleFor('same-year'),
    inputs: [pd, n.record],
    labels: [`Part D ${pdYear}`, `NADAC, file of ${mid}`],
    comparable: false,
    caveats: [
      standIn,
      `Part D averages every strength and form sold under ${partDNames(pdRow.part_d) || 'one brand and generic name'} into one figure, so it is not specific to any one product or package code (NDC).`,
      `Part D spending basis, as the Part D record states it: ${pd.reason}`,
    ],
    detail: `${formatUnitPrice(pd.value)} ÷ ${formatUnitPrice(n.record.value)} = ${formatSpreadMultiple(value)}`,
  });
  const vars = { pd_year: pdYear, pd_unit: formatUnitPrice(pd.value), nadac_unit: formatUnitPrice(n.record.value), unit_word: ctx.unitWord, mid_week: mid };
  return Object.freeze({
    record,
    nadac: n.record,
    partd: pd,
    pd_year: String(pdYear),
    mid_week: mid,
    multiple: formatSpreadMultiple(value),
    multiple_words: multipleWords(value),
    text: say('same.sentence', { ...vars, multiple: multipleNumber(value) }),
    stand_in: standIn,
    ndcs: n.ndcs,
    of: n.of,
    inputs: inputDates([
      { label: 'Part D', record: pd },
      { label: 'NADAC', record: n.record },
    ]),
  });
}

/**
 * How far the product's NADAC moved across the year's weekly files: in each weekly file, the lower
 * middle of its NDCs' values there (row.nadac_history.weekly), then the highest of those ÷ the
 * lowest. Null without weekly values. One NDC that moved alone does not move a product of many.
 * @param {object[]} rows
 * @param {number} nWeeks
 * @returns {number|null}
 */
export function productWeeklyMove(rows, nWeeks) {
  const runs = rows.map((r) => (r.nadac_history && Array.isArray(r.nadac_history.weekly) ? r.nadac_history.weekly : null)).filter(Boolean);
  if (!runs.length) return null;
  let lo = null;
  let hi = null;
  for (let w = 0; w < nWeeks; w++) {
    const values = [];
    for (const list of runs) for (const run of list) if (run[0] <= w && w <= run[1] && run[2] > 0) values.push(run[2]);
    if (!values.length) continue;
    const m = lowerMedian(values);
    if (lo === null || m < lo) lo = m;
    if (hi === null || m > hi) hi = m;
  }
  return lo === null ? null : hi / lo;
}

function sinceReason(weeks, unit, ndcs, of) {
  const who = of === 1 ? 'this product’s NDC' : ndcs === of ? `each of this product’s ${formatCount(of)} NDCs (all the same)` : `each of the ${formatCount(ndcs)} of this product’s ${formatCount(of)} NDCs in it (all the same)`;
  return `NADAC per ${unit} of ${who} in the weekly file of ${weeks[0]}, the first of the year in NADAC’s file of ${weeks[0].slice(0, 4)}, as filed.`;
}

/**
 * The product's NADAC in the first weekly file of the year (N5, the since-January line), or null.
 *
 * From data/drugs.json: when the product's NADAC moved SINCE_JANUARY_FACTOR or more across the year's
 * weekly files (productWeeklyMove), and the rows priced in the first weekly file
 * (row.nadac_history.weekly, a run starting at week 0) all had the same value and effective date
 * there. The page's data carries the result on one row of the product, as since_january { value,
 * effective_date, ndcs } (build.js pageDoc()). The record's source fields are the rows' NADAC file's,
 * dated by the first weekly file (sources.nadac.history.weeks[0]).
 * @param {object[]} rows a product's rows
 * @param {object} sources data/drugs.json → sources
 * @returns {{ record: object, ndcs: number, of: number, first_date: string }|null}
 */
export function sinceJanuaryFirst(rows, sources) {
  const weeks = sources && sources.nadac && sources.nadac.history && Array.isArray(sources.nadac.history.weeks) ? sources.nadac.history.weeks : null;
  if (!weeks || weeks.length < 2 || !isIsoDate(weeks[0])) return null;
  const units = distinctSorted(rows.map((r) => r.unit));
  if (units.length !== 1) return null;
  const packed = rows.filter((r) => r.since_january);
  if (packed.length > 1) throw new Error('sinceJanuaryFirst: more than one row carries since_january');
  let first;
  if (packed.length) {
    const b = packed[0].since_january;
    if (PAGE_SINCE.has(b)) return PAGE_SINCE.get(b);
    if (!Number.isInteger(b.ndcs) || b.ndcs < 1 || b.ndcs > rows.length) throw new Error('since_january: ndcs must be a whole number from 1 to the product’s NDCs');
    first = { value: b.value, effective_date: b.effective_date, ndcs: b.ndcs };
  } else {
    const moved = productWeeklyMove(rows, weeks.length);
    if (!(moved >= SINCE_JANUARY_FACTOR)) return null;
    const firsts = rows
      .map((r) => (r.nadac_history && Array.isArray(r.nadac_history.weekly) ? r.nadac_history.weekly[0] : null))
      .filter((w) => Array.isArray(w) && w[0] === 0 && typeof w[2] === 'number' && w[2] > 0 && isIsoDate(w[3]));
    if (!firsts.length || distinctSorted(firsts.map((w) => `${w[2]} ${w[3]}`)).length !== 1) return null;
    first = { value: firsts[0][2], effective_date: firsts[0][3], ndcs: firsts.length };
  }
  const base = [...rows].sort((a, b) => cmp(a.ndc, b.ndc))[0].nadac;
  const record = makeRecord({
    value: first.value,
    kind: 'usd',
    state: 'filed',
    reason: sinceReason(weeks, units[0], first.ndcs, rows.length),
    source_name: base.source_name,
    source_url: base.source_url,
    source_file: base.source_file,
    effective_date: first.effective_date,
    retrieved_date: base.retrieved_date,
    as_of_date: weeks[0],
    per: units[0],
  });
  assertRecord(record, 'usd', 'since-January NADAC');
  const out = Object.freeze({ record, ndcs: first.ndcs, of: rows.length, first_date: weeks[0] });
  if (packed.length) PAGE_SINCE.set(packed[0].since_january, out);
  return out;
}

/**
 * The card's since-January line (N5): the product's NADAC in the year's first weekly file and today,
 * both filed, for the amount shown (per unit without one), with both files' dates. Null unless
 * sinceJanuaryFirst() has a value, the card has one NADAC price today, and the two differ. Per unit
 * too when the two totals read the same to the cent, or one is under a cent, so the line never says
 * "$0.12 to $0.12" (decision 99). Timing only: it never says why a price moved (since.note).
 * @returns {{ label: string, first: object, now: object, from: object, to: object, state: string, text: string, note: string, ndcs_line: string|null }|null}
 */
function sinceJanuaryOf(rows, sources, nadac, pack, quantity, unitWord) {
  const f = sinceJanuaryFirst(rows, sources);
  if (!f || nadac.units.length !== 1 || !nadac.same) return null;
  const now = nadac.min;
  if (f.record.value === now.value) return null;
  const total = !pack.missing && quantity.vars ? unitTotal(f.record, pack.qty) : null;
  const perPack = Boolean(total && total.value >= 0.01 && pack.min.value >= 0.01 && formatMoney(total.value) !== formatMoney(pack.min.value));
  const from = perPack ? total : f.record;
  const to = perPack ? pack.min : now;
  const nowDate = now.as_of_date || now.effective_date;
  const text = perPack
    ? say('since.line', { first_date: f.first_date, from: formatMoney(from.value), to: formatMoney(to.value), qty_phrase: quantity.vars.qty_phrase })
    : say('since.line.unit', { first_date: f.first_date, from: formatUnitPrice(f.record.value), to: formatUnitPrice(now.value), unit_word: unitWord });
  return Object.freeze({
    label: say('since.label', { year: f.first_date.slice(0, 4) }),
    first: f.record,
    now,
    from,
    to,
    state: weakestState([from.state, to.state]),
    first_date: f.first_date,
    now_date: nowDate,
    text,
    note: say('since.note', { first_date: f.first_date, now_date: nowDate }),
    ndcs_line: f.ndcs < f.of ? say('since.ndcs', { n: formatCount(f.ndcs), of: formatCount(f.of), first_date: f.first_date }) : null,
  });
}

function partDCaveats(row, context) {
  const pd = row.part_d;
  const rec = pd.avg_per_unit;
  const nadacDate = row.nadac.as_of_date || row.nadac.effective_date;
  const outlier = nameOutlier(row, context);
  const caveats = [
    ...(outlier ? [outlier.text] : []),
    // FX-12 (W24): "not specific to this NDC" named an NDC the reader never chose, on a card of 31.
    `Part D averages every strength and form sold under ${partDNames(pd) || 'one brand and generic name'} into one figure, so it is not specific to any one product or package code (NDC).`,
    `The Part D figure covers ${periodText(rec)}; the NADAC price is from the file of ${nadacDate}.`,
    `Part D spending basis, as the Part D record states it: ${rec.reason}`,
  ];
  if (pd.outlier === null) caveats.push(PART_D_BLANK_FLAG_NOTE);
  return caveats;
}

// The payment limit file's Notes column, as tools/build_drugs.py quotes it in the limit's reason
// ("Notes column for this code: '…'."). Null when the reason quotes none.
function partBNotes(pb) {
  const m = /Notes column for this code: '(.+?)'\.(?:\s|$)/.exec(String((pb.payment_limit && pb.payment_limit.reason) || ''));
  return m ? m[1] : null;
}

/**
 * True when the Part B file's Notes for a code say its limit is not simply worked out from the
 * labeler's own average sales price: the "lesser of" methodology, or the add-on of a share of the
 * reference product's price that a biosimilar's limit includes.
 * @param {object} pb a linked row's part_b
 * @returns {boolean}
 */
function limitNotOwnPrice(pb) {
  const notes = partBNotes(pb);
  return Boolean(notes) && /lesser of|reference add-on/i.test(notes);
}

// Corporate suffixes dropped from the end of a labeler name when telling companies apart.
const LABELER_SUFFIXES = /(?:\s(?:inc|incorporated|llc|l l c|llp|lp|l p|ltd|limited|corp|corporation|co|company|plc))+$/;

/**
 * The key two spellings of one company's name share: case folded, every run of punctuation
 * and white space made one space, and trailing corporate suffixes (Inc, LLC, Ltd, Corp, Co,
 * Company, LP, PLC …) dropped. "UCB, INC." and "UCB, Inc." share a key; so do "Apollo
 * Pharmaceuticals" and "Apollo Pharmaceuticals Inc.". Nothing else is merged: "Fresenius Kabi
 * USA" and "Fresenius Kabi" stay apart.
 * @param {string} name
 * @returns {string}
 */
export function labelerKey(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(LABELER_SUFFIXES, '')
    .trim();
}

/**
 * The distinct companies among a Part B code's crosswalk labeler names (labelerKey), in the
 * order first seen: [{ name, spellings }], where `name` is the first spelling and `spellings`
 * every raw name that shares its key, exactly as the crosswalk writes them. CMS writes some
 * companies several ways on one code (J0717: "UCB, INC." and "UCB, Inc."); that is still one
 * labeler. Returns null when the list is missing.
 * @param {string[]|undefined} labelers
 * @returns {{ name: string, spellings: string[] }[]|null}
 */
export function distinctLabelers(labelers) {
  if (!Array.isArray(labelers)) return null;
  const byKey = new Map();
  for (const raw of labelers) {
    const k = labelerKey(raw);
    if (!byKey.has(k)) byKey.set(k, { name: raw, spellings: [] });
    const e = byKey.get(k);
    if (!e.spellings.includes(raw)) e.spellings.push(raw);
  }
  return [...byKey.values()].map((e) => Object.freeze({ name: e.name, spellings: Object.freeze(e.spellings) }));
}

function labelerWords(l) {
  return l.spellings.length > 1 ? `${l.name} (written ${l.spellings.map((x) => `“${x}”`).join(' and ')} on the crosswalk)` : l.name;
}

// Every Part B comparison is estimated, whatever the labeler count (W05; the rule
// part-b-single-labeler is removed): the limit is built from makers' sales prices after
// discounts, plus 6% (compare.partb.basis; facts: pb-01, pb-02, pb-06), and NADAC leaves out
// off-invoice discounts (nadac-04). A code shared by several companies also says so
// (compare.partb.shared; facts: pb-16).
function partBComparability(row) {
  const pb = row.part_b;
  const labelers = distinctLabelers(pb.labelers);
  const caveats = [say('compare.partb.basis')];
  if (labelers && labelers.length > 1) {
    caveats.push(say('compare.partb.shared', { hcpcs: pb.hcpcs, n_labelers: formatCount(labelers.length) }));
    const merged = labelers.filter((l) => l.spellings.length > 1);
    if (merged.length) caveats.push(`Counted once each though written more than one way on the crosswalk: ${merged.map((l) => l.spellings.map((x) => `“${x}”`).join(' and ')).join('; ')}.`);
  } else if (labelers && labelers.length === 1 && limitNotOwnPrice(pb)) {
    caveats.push(`Only one company, ${labelerWords(labelers[0])}, is listed for HCPCS ${pb.hcpcs} on the CMS crosswalk, but the payment limit file’s Notes for the code say “${partBNotes(pb)}”, so the limit is not worked out from that company’s own sales price alone.`);
  } else if (!labelers) {
    caveats.push(`The crosswalk’s list of labelers for HCPCS ${pb.hcpcs} is missing, so OpenBill cannot tell whether the payment limit is this product’s own.`);
  }
  return { comparable: false, caveats, labelers: labelers ? labelers.length : null };
}

/**
 * True for a comparison record that carries the extreme-gap caveat: an estimated ratio at or
 * above EXTREME_HIGH or at or below EXTREME_LOW. Its headline is EXTREME_HEADLINE.
 * @param {object} rec
 * @returns {boolean}
 */
export function isExtremeSpread(rec) {
  return Boolean(rec) && rec.kind === 'ratio' && rec.state === 'estimated' && (rec.value >= EXTREME_HIGH || rec.value <= EXTREME_LOW);
}

/**
 * The words a comparison sentence of one row needs (describeSpread's opts), from the row itself:
 * pd_year (the Part D data year), quarter (the Part B quarter as quarterText writes it),
 * nadac_asof (the NADAC file's date) and unit_word (unitWords; pass `unitWord` to set it).
 * @param {object} row linked row
 * @param {string} [unitWord]
 * @returns {{ pd_year?: string, quarter?: string, nadac_asof: string, unit_word: string }}
 */
export function compareVars(row, unitWord) {
  const out = {
    nadac_asof: (row.nadac && (row.nadac.as_of_date || row.nadac.effective_date)) || '',
    unit_word: unitWord || unitWords(row.unit, row.unit === 'EA' ? eaForm([row]).one : null).word,
  };
  if (row.part_d && row.part_d.avg_per_unit) out.pd_year = partDYear(row.part_d.avg_per_unit);
  const lim = row.part_b && row.part_b.payment_limit;
  if (lim && parsePeriod(lim.period)) out.quarter = quarterText(lim.period);
  return out;
}

function spreadFromReference(row, ref, context, unitWord) {
  if (ref.missing) return ref;
  // House rule and F3: no multiple against a negotiated price, ever.
  if (ref.kind === 'mfp') return missing(say('compare.mfp.none'), { negotiated: true });
  if (!usable(row.nadac, 'usd')) return missing('This NDC has no usable NADAC price to compare with.');
  const outlier = ref.kind === 'part_d' ? nameOutlier(row, context) : null;
  const opts = ref.kind === 'part_d' ? { comparable: false, caveats: partDCaveats(row, context) } : partBComparability(row);
  const s = spread(row.nadac, ref.record, opts);
  if (s.missing) return s;
  const extreme = isExtremeSpread(s);
  const refInputs = ref.kind === 'part_b' ? ref.inputs || partBInputs(row) : [{ label: 'Part D', record: ref.record }];
  return Object.freeze({
    kind: ref.kind,
    label: ref.label,
    tense: ref.tense,
    reference: ref.record,
    record: s,
    extreme,
    headline: extreme ? EXTREME_HEADLINE : null,
    sentence: describeSpread(s, { kind: ref.kind, ...compareVars(row, unitWord) }),
    name_outlier: outlier ? outlier.text : null,
    labelers: ref.kind === 'part_b' ? opts.labelers : null,
    inputs: Object.freeze([Object.freeze({ label: 'NADAC', record: row.nadac }), ...refInputs]),
  });
}

/**
 * The comparison for one linked row against its Medicare figure (referencePrice):
 * { kind, label, tense, reference (usd record), record (ratio record), extreme, headline,
 * sentence, name_outlier, labelers, inputs }, or Missing. A negotiated price is never compared:
 * Missing with compare.mfp.none's text and `negotiated: true`. `extreme` is isExtremeSpread();
 * `headline` is then EXTREME_HEADLINE (else null). `sentence` is describeSpread()'s, with the
 * row's own data year, quarter, NADAC file date and unit word. `inputs` lists [{ label, record }]:
 * the NADAC record, then the Part D average, or the Part B limit and crosswalk records (pass them
 * to inputDates()). Every comparison is estimated. Part D carries the caveats that one average
 * covers every strength and form of the name, the data year against the NADAC file, the Part D
 * spending basis, and a blank outlier flag when it is blank; Part B carries compare.partb.basis,
 * and compare.partb.shared when more than one company shares the code (`labelers` is the
 * count). With `context` (partDNameContext of all rows), a Part D comparison of a product far
 * from the others under its name leads its caveats with nameOutlier()'s sentence, also given as
 * `name_outlier` (null otherwise).
 * @param {object} row
 * @param {Map} [context]
 * @param {{ date?: string }} [opts] passed to referencePrice()
 * @returns {object|Missing}
 */
export function spreadForRow(row, context, opts) {
  return spreadFromReference(row, referencePrice(row, opts), context);
}

const ratioOf = (x) => (typeof x === 'number' ? x : x && x.value);

/**
 * One comparison sentence (the spec's "How the two compare" lines, F1, F2, FX-06), for a ratio
 * (a number or a ratio record) of a Part D or Part B figure to the average invoice price:
 * - ≥ 20: compare.partd.extreme.high / compare.partb.extreme.high (under EXTREME_HEADLINE)
 * - ≤ 0.2: compare.partd.extreme.low / compare.partb.extreme.low
 * - ≥ 1.05: compare.partd.plain.more / compare.partb.more ("… is 13.1 times the average invoice
 *   price in the NADAC file of 2026-11-04.")
 * - 0.95 to under 1.05: compare.partd.plain.about / compare.partb.about
 * - otherwise: compare.partd.plain.less / compare.partb.less, with pct = round half-up of
 *   (1 − ratio) × 100.
 * The multiple is the bare number of formatSpreadMultiple ("13.1"), so a sentence says
 * "13.1 times"; the thresholds are tested on the unrounded ratio. Throws when a word the
 * sentence needs is missing.
 * @param {number|{ value: number }} ratio
 * @param {{ kind?: 'part_d'|'part_b', pd_year?: string|number, quarter?: string, nadac_asof: string, unit_word: string }} opts
 * @returns {string}
 */
export function describeSpread(ratio, opts = {}) {
  const r = ratioOf(ratio);
  if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) throw new TypeError(`describeSpread needs a positive ratio, got ${r}`);
  const d = (opts && opts.kind) !== 'part_b';
  const v = { ...opts, multiple: multipleNumber(r) };
  if (r >= EXTREME_HIGH) return say(d ? 'compare.partd.extreme.high' : 'compare.partb.extreme.high', v);
  if (r <= EXTREME_LOW) return say(d ? 'compare.partd.extreme.low' : 'compare.partb.extreme.low', v);
  if (r >= 1.05) return say(d ? 'compare.partd.plain.more' : 'compare.partb.more', v);
  if (r >= 0.95) return say(d ? 'compare.partd.plain.about' : 'compare.partb.about', v);
  const pct = roundHalfUp(multiplyDecimal(subtractDecimal(1, r), 100), 0);
  return say(d ? 'compare.partd.plain.less' : 'compare.partb.less', { ...v, pct });
}

/**
 * The sentence for the ratios of a product's NDCs. When both ends give the same sentence,
 * describeSpread(min); otherwise compare.partd.plain.range or compare.partb.range ("… is 0.8 to
 * 1.3 times the average invoice price …, depending on the NDC"): ends below 0.95 are still
 * written as multiples. An extreme end is the caller's to lead with (EXTREME_HEADLINE).
 * @param {number|{ value: number }} min
 * @param {number|{ value: number }} max
 * @param {object} opts as describeSpread
 * @returns {string}
 */
export function describeSpreadRange(min, max, opts = {}) {
  const a = ratioOf(min);
  const b = ratioOf(max);
  const sa = describeSpread(a, opts);
  if (sa === describeSpread(b, opts)) return sa;
  const key = (opts && opts.kind) === 'part_b' ? 'compare.partb.range' : 'compare.partd.plain.range';
  return say(key, { ...opts, lo: multipleNumber(a), hi: multipleNumber(b) });
}

const CADENCE_PHRASE = Object.freeze({ daily: 'every day', weekly: 'every week', quarterly: 'every quarter', annual: 'once a year' });

/** How far ahead of today a date can be and still be explained by a device's clock or time zone. */
const CLOCK_SKEW_DAYS = 1;

/**
 * How old a record (or a `sources` entry of data/drugs.json) is, against its source's
 * threshold. The date measured from is set by sourceInfo.age_from (SOURCE_INFO in sources.js):
 * 'as_of_date' (NADAC, FDA: the file's own date; a record without one falls back to its
 * effective_date, and the message says so), 'period_start' (Part B: the first day of the
 * quarter) or 'period_end' (Part D: the last day of the data year). Period data needs its
 * `period`: effective_date is the period start, so it is never used as the end. With no
 * usable date the figure is reported as stale with age_days null. A date after today (a
 * viewer's clock or time zone) gives age_days 0 and is never stale.
 *
 * Tiers (FX-03): 'ok'; 'stale' past sourceInfo.stale_after_days (NADAC: 15 to 60 days old);
 * 'out_of_date' past sourceInfo.out_of_date_after_days (NADAC only: over 60 days). `chip` is
 * null, 'stale' (chip.stale) or 'out of date' (chip.out_of_date.label); `stale` is true for both
 * tiers. The message is the spec's: fresh.nadac.ok (.ok.one for 1 day) / .stale / .out_of_date,
 * fresh.partd / fresh.partd.stale, fresh.partb / fresh.partb.stale; other sources get a plain
 * sentence of the same shape.
 * @typedef {object} Freshness
 * @property {boolean} stale
 * @property {'ok'|'stale'|'out_of_date'} tier
 * @property {null|'stale'|'out of date'} chip
 * @property {number|null} age_days
 * @property {string|null} date
 * @property {string} basis
 * @property {string} message
 * @param {object} record
 * @param {object} sourceInfo an entry of SOURCE_INFO (sources.js)
 * @param {string} todayIso today's date, YYYY-MM-DD (injected; nothing reads the clock)
 * @returns {Freshness}
 */
export function freshness(record, sourceInfo, todayIso) {
  if (!isIsoDate(todayIso)) throw new RangeError(`freshness needs today as YYYY-MM-DD, got ${JSON.stringify(todayIso)}`);
  if (!sourceInfo || !Number.isFinite(sourceInfo.stale_after_days)) throw new Error('freshness needs a SOURCE_INFO entry');
  const label = sourceName(sourceInfo);
  const basis = sourceInfo.age_from || 'as_of_date';
  const p = parsePeriod(record && record.period);
  const span = sourceInfo.cadence === 'quarterly' ? 'quarter' : sourceInfo.cadence === 'annual' ? 'data year' : 'period';
  let date = null;
  let what;
  if (basis === 'period_start') {
    date = p ? p.start : null;
    what = `${label} ${span} starting ${date}`;
  } else if (basis === 'period_end') {
    date = p ? p.end : null;
    what = `${label} ${span} ending ${date}`;
  } else if (record && isIsoDate(record.as_of_date)) {
    date = record.as_of_date;
    what = `${label} file dated ${date}`;
  } else {
    date = (record && record.effective_date) || null;
    what = `${label} figure effective ${date} (no file date given)`;
  }
  if (!isIsoDate(date)) {
    return {
      stale: true,
      age_days: null,
      date: null,
      basis,
      tier: 'stale',
      chip: 'stale',
      message: `We can’t tell how old this ${label} figure is: it has no usable date.`,
    };
  }
  const age = daysBetween(date, todayIso);
  if (age < 0) {
    // A day is a device's clock or time zone; more is a date really ahead of today, such as a
    // quarter whose prices are posted before it starts (decision 55).
    const clock = age >= -CLOCK_SKEW_DAYS;
    const ahead = basis === 'period_start' ? `This ${span} has not started: today is ${todayIso}.` : `That is ${days(-age)} after today (${todayIso}).`;
    return {
      stale: false,
      age_days: 0,
      date,
      basis,
      tier: 'ok',
      chip: null,
      message: clock
        ? `${what}: 0 days old. The date is after today (${todayIso}), which a device’s clock or time zone can cause, so it is counted as 0 days.`
        : `${what}: 0 days old. ${ahead} It is counted as 0 days.`,
    };
  }
  const outAfter = sourceInfo.out_of_date_after_days;
  const tier = Number.isFinite(outAfter) && age > outAfter ? 'out_of_date' : age > sourceInfo.stale_after_days ? 'stale' : 'ok';
  const chip = tier === 'ok' ? null : tier === 'stale' ? 'stale' : say('chip.out_of_date.label');
  return { stale: tier !== 'ok', tier, chip, age_days: age, date, basis, message: freshnessMessage(sourceInfo, record, tier, age, date, what, p, todayIso) };
}

/**
 * A source's name for the freshness sentences, which add their own noun ("file dated", "files come
 * out"): a label that already ends in "file" (source.mfp.name) loses it, so the sentence never says
 * "file file" (stage 2 review F-I).
 */
export function sourceName(info) {
  return String(info.label).replace(/\s+file$/i, '');
}

// The spec's freshness lines (FX-03; facts: nadac-14 for the weekly NADAC file, pd-20 for the
// yearly Part D file, pb-06 for the quarterly Part B limits). The NADAC file
// is named by its date.
function freshnessMessage(info, record, tier, age, date, what, p, todayIso) {
  const ageText = formatCount(age);
  const fileDate = record && isIsoDate(record.as_of_date) ? record.as_of_date : null;
  // The spec's NADAC lines name the file's date; a record without one keeps the plain sentence,
  // which says the age is counted from its effective date.
  if (info.id === 'nadac' && fileDate) {
    const v = { nadac_asof: date, age: ageText };
    if (tier === 'out_of_date') return say('fresh.nadac.out_of_date', v);
    if (tier === 'stale') return say('fresh.nadac.stale', v);
    return age === 1 ? say('fresh.nadac.ok.one', v) : say('fresh.nadac.ok', v);
  }
  if (info.id === 'partd' && p && fileDate) {
    // The stale line gives the file's own age, not the data year's.
    if (tier === 'ok') return say('fresh.partd', { pd_year: p.end.slice(0, 4), partd_file_date: fileDate });
    return say('fresh.partd.stale', { partd_file_date: fileDate, age: formatCount(Math.max(0, daysBetween(fileDate, todayIso))) });
  }
  if (info.id === 'asp_limits' && p) {
    return say(tier === 'ok' ? 'fresh.partb' : 'fresh.partb.stale', { quarter: quarterText(record.period) });
  }
  // FX-12 (W23): "New FDA NDC Directory files come out every day" made a few days' age read as
  // overdue; the line says what the file is used for instead. Past 30 days it is stale as before.
  if (info.id === 'fda_ndc' && fileDate && tier === 'ok') {
    return age === 1 ? say('fresh.fda.one', { fda_asof: fileDate }) : say('fresh.fda', { fda_asof: fileDate, age: ageText });
  }
  return tier === 'ok'
    ? `${what}: ${days(age)} old. New ${sourceName(info)} files come out ${CADENCE_PHRASE[info.cadence] || info.cadence}.`
    : `Stale: ${what} is ${days(age)} old, past the ${days(info.stale_after_days)} after which a newer file is expected. It may have changed since.`;
}

const PACKAGE_LEVEL_RE = /^(\d*\.?\d+) (.+?) in (\d*\.?\d+) (.+?)(?: \([0-9A-Za-z-]+\))?$/;

/**
 * The total amount in one NDC, read from an FDA NDC Directory package description, or null
 * when the description does not give one amount in mL, L or g. Levels are separated by " / ",
 * outermost first, each "<n> <thing> in 1 <container>", and each level's container must be
 * the previous level's thing; the amounts multiply exactly. A kit (parts joined by " * "), a
 * level "in" more than one container, or an innermost amount in anything other than mL, L
 * (as 1000 mL) or g gives null.
 * packageAmount('5 SYRINGE in 1 CARTON (0000-0000-00) / 3 mL in 1 SYRINGE') → { amount: 15, unit: 'ML' }.
 * @param {*} description
 * @returns {{ amount: number, unit: 'ML'|'GM' } | null}
 */
export function packageAmount(description) {
  if (typeof description !== 'string') return null;
  const text = description.trim();
  if (!text || text.includes('*')) return null;
  let total = '1';
  let thing = null;
  for (const [i, level] of text.split(' / ').entries()) {
    const m = PACKAGE_LEVEL_RE.exec(level.trim());
    if (!m) return null;
    const [, n, what, outerN, outer] = m;
    if (Number(outerN) !== 1) return null;
    if (i > 0 && outer !== thing) return null;
    total = multiplyDecimal(total, n);
    thing = what;
  }
  let unit;
  if (/^ml$/i.test(thing)) unit = 'ML';
  else if (thing === 'L') {
    unit = 'ML';
    total = multiplyDecimal(total, 1000);
  } else if (/^g$/i.test(thing)) unit = 'GM';
  else return null;
  const amount = Number(total);
  return amount > 0 ? Object.freeze({ amount, unit }) : null;
}

// An outermost FDA package level that is a shipping case holds any number of inner units; a
// carton, box, package or tray is a wholesale multi-pack only when it holds at least
// WHOLESALE_MIN_UNITS identical bottles, tubes, vials, jars or ampules (decision 49).
const CASE_CONTAINER_RE = /^CASE$/;
const MULTI_PACK_CONTAINER_RE = /^(CARTON|BOX|PACKAGE|TRAY)$/;
const MULTI_PACK_UNIT_RE = /^(BOTTLE|TUBE|VIAL|JAR|AMPULE)\b/;

/**
 * What a one-package start reads from an FDA NDC Directory package description:
 * { amount, unit, pack } (frozen), or null when packageAmount() gives null. For an ordinary
 * package, amount is packageAmount()'s and pack is null. When the outermost level is plainly a
 * wholesale multi-pack of identical inner units, amount is that of ONE inner unit and pack is
 * { count, inner, outer, whole } (FDA's words; whole = the whole package's amount):
 * - a shipping case: "40 CARTON in 1 CASE / 1 BOTTLE in 1 CARTON / 60 g in 1 BOTTLE" → 60 g;
 * - a carton, box, package or tray of at least WHOLESALE_MIN_UNITS bottles, tubes, vials, jars
 *   or ampules whose amount is printed on the next level: "25 VIAL in 1 CARTON / 4 mL in 1 VIAL" → 4 mL.
 * The inner unit's amount must read on its own in the same unit; otherwise the whole package counts.
 * @param {*} description
 * @returns {{ amount: number, unit: 'ML'|'GM', pack: { count: number, inner: string, outer: string, whole: number } | null } | null}
 */
export function packageStart(description) {
  const whole = packageAmount(description);
  if (!whole) return null;
  const plain = Object.freeze({ amount: whole.amount, unit: whole.unit, pack: null });
  const levels = description.trim().split(' / ');
  if (levels.length < 2) return plain;
  const [, n, inner, , outer] = PACKAGE_LEVEL_RE.exec(levels[0].trim());
  const count = Number(n);
  if (!Number.isInteger(count) || count < 2) return plain;
  const isCase = CASE_CONTAINER_RE.test(outer);
  const isMulti = MULTI_PACK_CONTAINER_RE.test(outer) && MULTI_PACK_UNIT_RE.test(inner) && levels.length === 2 && count >= WHOLESALE_MIN_UNITS;
  if (!isCase && !isMulti) return plain;
  const one = packageAmount(levels.slice(1).join(' / '));
  if (!one || one.unit !== whole.unit) return plain;
  return Object.freeze({ amount: one.amount, unit: one.unit, pack: Object.freeze({ count, inner, outer, whole: whole.amount }) });
}

// FDA dosage forms (DOSAGEFORMNAME) that are an oral solid when FDA's route is ORAL: tablets and
// capsules of every kind (film coated, extended or delayed release, orally disintegrating,
// chewable …), lozenges and troches.
const ORAL_SOLID_FORM_RE = /^(TABLET|CAPSULE|LOZENGE|TROCHE)\b/;

// FDA dosage forms that count as an oral solid too when FDA's route puts them under the tongue or
// against the cheek (SUBLINGUAL, BUCCAL): tablets of every kind and films (decision 49).
const MOUTH_SOLID_FORM_RE = /^(TABLET|FILM)\b/;
const MOUTH_ROUTES = Object.freeze(['SUBLINGUAL', 'BUCCAL']);

// FDA dosage forms whose single unit is the thing itself, so one EA is one of it: [form, one, many].
// Kits and forms of a substance (an injection, a powder, a solution, a spray …) are not here:
// NADAC's EA for them may be the whole package or one dose in it (ADVAIR DISKUS is priced per
// blister, AFREZZA kits per cartridge), so the card does not name what one EA is.
const COUNTED_FORMS = Object.freeze([
  [/^TABLET\b/, 'tablet', 'tablets'],
  [/^CAPSULE\b/, 'capsule', 'capsules'],
  [/^LOZENGE\b/, 'lozenge', 'lozenges'],
  [/^TROCHE\b/, 'troche', 'troches'],
  [/^SUPPOSITORY\b/, 'suppository', 'suppositories'],
  [/^PATCH\b/, 'patch', 'patches'],
  [/^FILM\b/, 'film', 'films'],
  [/^RING\b/, 'ring', 'rings'],
  [/^INSERT\b/, 'insert', 'inserts'],
  [/^IMPLANT\b/, 'implant', 'implants'],
  [/^GUM\b/, 'piece of gum', 'pieces of gum'],
]);

// Words in a NADAC description, for a product the FDA NDC Directory does not list: an oral solid's
// form ([word, one, many]), and words that say it is something else or taken another way.
const NAME_ORAL_WORDS = Object.freeze([
  [/^(TABLETS?|TABS?|TB|ODT)$/, 'tablet', 'tablets'],
  [/^(CAPSULES?|CAPS?)$/, 'capsule', 'capsules'],
  [/^(CAPLETS?|CPLT)$/, 'caplet', 'caplets'],
  [/^SOFTGELS?$/, 'softgel', 'softgels'],
  [/^GELCAPS?$/, 'gelcap', 'gelcaps'],
  [/^LOZENGES?$/, 'lozenge', 'lozenges'],
  [/^TROCHES?$/, 'troche', 'troches'],
]);
// The NADAC words that name a tablet or capsule (not a lozenge or troche): the name check for an
// FDA listing with an outlier NDC (decision 49).
const NAME_TABLET_CAPSULE_NOUNS = Object.freeze(['tablet', 'capsule', 'caplet', 'softgel', 'gelcap']);
// A NADAC word for a route under the tongue or against the cheek ("SL TABLET").
const NAME_MOUTH_ROUTE_RE = /^(SL|SUBLINGUAL|BUCCAL)$/;
const NAME_OTHER_WORDS = Object.freeze([
  [/^(SUPP|SUPPOSITOR(Y|IES))$/, 'suppository', 'suppositories'],
  [/^PATCH(ES)?$/, 'patch', 'patches'],
  [/^FILMS?$/, 'film', 'films'],
  [/^RINGS?$/, 'ring', 'rings'],
  [/^INSERTS?$/, 'insert', 'inserts'],
  [/^IMPLANTS?$/, 'implant', 'implants'],
  // Not NASAL or TOPICAL: "NASAL DECONG PE 10 MG TAB" is a tablet taken by mouth.
  [/^(SL|SUBLINGUAL|BUCCAL|VAGINAL|RECTAL|OPHTH\w*|OTIC|INHAL\w*|INH|KIT|KT|SYRINGES?|SYRG|SYRNG|SYR|PENS?|\w+PEN|VIALS?|VL|AMPULE?S?|CARTRIDGES?|AUTO-?INJ\w*|INJ\w*|SPRAY|GEL|CREAM|DEVICE|NEBULES?)$/, null, null],
]);

const UNIT_NOUN = Object.freeze(['unit (EA)', 'units (EA)']);

function quoteList(values) {
  return values.map((v) => `“${v}”`).join(', ');
}

function routeParts(route) {
  return String(route || '')
    .split(';')
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
}

/**
 * Whether one FDA identity is a daily solid: 'oral' (a tablet, capsule, lozenge or troche with
 * route ORAL alone), 'mouth' (a tablet or film whose route is SUBLINGUAL or BUCCAL, with or
 * without ORAL, and nothing else), or null.
 */
function dailySolidKind(identity) {
  const form = String(identity.dosage_form || '').trim().toUpperCase();
  const parts = routeParts(identity.route);
  if (!parts.length) return null;
  if (ORAL_SOLID_FORM_RE.test(form) && parts.every((x) => x === 'ORAL')) return 'oral';
  const mouthOnly = parts.every((x) => x === 'ORAL' || MOUTH_ROUTES.includes(x)) && parts.some((x) => MOUTH_ROUTES.includes(x));
  if (MOUTH_SOLID_FORM_RE.test(form) && mouthOnly) return 'mouth';
  return null;
}

function countedNoun(form) {
  const hit = COUNTED_FORMS.find(([re]) => re.test(form));
  return hit ? `${hit[1]}|${hit[2]}` : null;
}

function nameWords(name) {
  return String(name || '')
    .toUpperCase()
    .split(/[^A-Z0-9-]+/)
    .filter(Boolean);
}

function findWord(words, table) {
  for (const w of words) {
    const hit = table.find(([re]) => re.test(w));
    if (hit) return { word: w, one: hit[1], many: hit[2] };
  }
  return null;
}

/**
 * What one EA of a product priced per EA is, for its starting quantity and the words around it:
 * { oral_solid, plain, some_oral, mouth, one, many, basis, forms, routes, listed, daily, outliers,
 * word } (frozen). Pure.
 * - With an FDA identity on any NDC (basis 'fda'): an NDC is a daily solid when its dosage form is
 *   a tablet, capsule, lozenge or troche (ORAL_SOLID_FORM_RE) with route ORAL alone, or a tablet or
 *   film (MOUTH_SOLID_FORM_RE) with route SUBLINGUAL or BUCCAL (`mouth` is true when such an NDC
 *   counts). oral_solid when every listed NDC is one; or when more than half of the listed NDCs
 *   are and the NADAC name says tablet or capsule, and then `outliers` lists the others
 *   ({ ndc, dosage_form, route }, by NDC) and `word` is the name's word. `forms` and `routes` are
 *   FDA's words for every listed NDC, `daily` ({ count, forms, routes }) those of the daily-solid
 *   ones, `listed` how many NDCs FDA lists.
 * - Otherwise from the NADAC description's words (basis 'name'): oral_solid when it has an oral
 *   solid's word (TABLET, TAB, CAP, CAPLET, SOFTGEL, ODT, LOZENGE …) and none that says another
 *   form or route (KIT, SYRINGE, VIAL, PATCH, VAGINAL …), or when its only such words are SL,
 *   SUBLINGUAL or BUCCAL with a tablet or film (`mouth`); `word` is the word it went by.
 * - When the words decide nothing (basis 'none'): not oral_solid.
 * `plain` is true for an oral solid that is swallowed and has no outlier NDC, the case where the
 * card needs no note under the quantity. one/many name the unit when one EA is plainly one of it
 * (a tablet, a patch, a suppository); otherwise "unit (EA)", because for a kit, pen, syringe,
 * vial or inhaler NADAC's EA may be the whole package or one dose in it.
 * @param {object[]} rows the product's rows
 */
export function eaForm(rows) {
  const make = (fields) => Object.freeze(fields);
  const none = Object.freeze([]);
  const listed = rows.filter((r) => r && r.identity);
  const words = nameWords(rows[0] && rows[0].name);
  if (listed.length) {
    const formOf = (r) => String(r.identity.dosage_form || '').trim().toUpperCase();
    const kinds = listed.map((r) => dailySolidKind(r.identity));
    const daily = listed.filter((r, i) => kinds[i]);
    const off = listed.filter((r, i) => !kinds[i]);
    let word = null;
    if (off.length && daily.length * 2 > listed.length) {
      const hit = findWord(words, NAME_ORAL_WORDS);
      if (hit && NAME_TABLET_CAPSULE_NOUNS.includes(hit.one)) word = hit.word;
    }
    const oralSolid = off.length === 0 || word !== null;
    const nouns = [...new Set((oralSolid ? daily : listed).map((r) => countedNoun(formOf(r))))];
    const [one, many] = nouns.length === 1 && nouns[0] ? nouns[0].split('|') : UNIT_NOUN;
    const mouth = oralSolid && kinds.includes('mouth');
    const fdaWords = (rs, key) => Object.freeze(distinctSorted(rs.map((r) => r.identity[key] && String(r.identity[key]).trim())));
    const outliers = oralSolid
      ? Object.freeze(
          [...off]
            .sort((a, b) => cmp(a.ndc, b.ndc))
            .map((r) => Object.freeze({ ndc: r.ndc, dosage_form: r.identity.dosage_form || null, route: r.identity.route || null })),
        )
      : none;
    return make({
      oral_solid: oralSolid,
      plain: oralSolid && !mouth && outliers.length === 0,
      some_oral: daily.length > 0,
      mouth,
      one,
      many,
      basis: 'fda',
      forms: fdaWords(listed, 'dosage_form'),
      routes: fdaWords(listed, 'route'),
      listed: listed.length,
      daily: Object.freeze({ count: daily.length, forms: fdaWords(daily, 'dosage_form'), routes: fdaWords(daily, 'route') }),
      outliers,
      word,
    });
  }
  const base = { basis: 'name', forms: none, routes: none, listed: 0, daily: Object.freeze({ count: 0, forms: none, routes: none }), outliers: none };
  const oral = findWord(words, NAME_ORAL_WORDS);
  const others = words.map((w) => findWord([w], NAME_OTHER_WORDS)).filter(Boolean);
  const route = others.find((x) => NAME_MOUTH_ROUTE_RE.test(x.word));
  if (route) {
    // "SL TABLET", "BUCCAL FILM": a tablet or film taken under the tongue or against the cheek.
    const film = others.find((x) => x.one === 'film');
    const rest = others.filter((x) => x !== film && !NAME_MOUTH_ROUTE_RE.test(x.word));
    const noun = oral && oral.one === 'tablet' && !film ? oral : film && !oral ? film : null;
    if (noun && !rest.length) return make({ ...base, oral_solid: true, plain: false, some_oral: true, mouth: true, one: noun.one, many: noun.many, word: route.word });
  }
  const other = others[0] || null;
  if (other) {
    // A named form of its own (a patch) is counted as one; a route word (VAGINAL TABLET) keeps the oral word's noun.
    const noun = other.one ? other : oral || null;
    return make({ ...base, oral_solid: false, plain: false, some_oral: false, mouth: false, one: noun ? noun.one : UNIT_NOUN[0], many: noun ? noun.many : UNIT_NOUN[1], word: other.word });
  }
  if (oral) return make({ ...base, oral_solid: true, plain: true, some_oral: true, mouth: false, one: oral.one, many: oral.many, word: oral.word });
  return make({ ...base, basis: 'none', oral_solid: false, plain: false, some_oral: false, mouth: false, one: UNIT_NOUN[0], many: UNIT_NOUN[1], word: null });
}

// How many of a product's n NDCs the FDA NDC Directory lists: "its NDC", "all 3 of its NDCs",
// "2 of its 3 NDCs (it does not list the other one)".
function listedCoverage(listed, n) {
  if (listed === n) return n === 1 ? 'its NDC' : `all ${formatCount(n)} of its NDCs`;
  const rest = n - listed;
  return `${formatCount(listed)} of its ${formatCount(n)} NDCs (it does not list the other ${rest === 1 ? 'one' : formatCount(rest)})`;
}

// "under the tongue", "against the cheek", "under the tongue or against the cheek", from FDA's routes.
function mouthPlace(routes) {
  const parts = new Set(routes.flatMap(routeParts));
  const where = [];
  if (parts.has('SUBLINGUAL')) where.push('under the tongue');
  if (parts.has('BUCCAL')) where.push('against the cheek');
  return where.join(' or ');
}

const MOUTH_NOTE = 'OpenBill counts a tablet or film taken under the tongue or against the cheek as an oral solid, like one that is swallowed.';

// The reason for a product priced per EA (see defaultQuantity).
function eaReason(rows, f, qty) {
  const n = rows.length;
  const name = String(rows[0].name || '');
  const unlisted = n === 1 ? 'its NDC' : `any of its ${formatCount(n)} NDCs`;
  const counted = f.one !== UNIT_NOUN[0];
  const change = 'change it to match your prescription.';
  const named = (list, word) => `${word}${list.length === 1 ? '' : 's'} ${quoteList(list)}`;
  if (f.oral_solid) {
    // FX-01: 30 is stated as a starting number, not a month's supply (qty.reason.rule30).
    const start = `The card starts at ${formatCount(qty)} ${f.many}. ${say('qty.reason.rule30')}`;
    const lead = f.mouth ? `${MOUTH_NOTE} ` : '';
    if (f.basis === 'fda') {
      const d = f.daily;
      const place = f.mouth ? mouthPlace(d.routes) : '';
      const each = counted ? f.one : f.mouth ? 'tablet or film' : 'tablet or capsule';
      const forms = `${named(d.forms, 'dosage form')}, ${named(d.routes, 'route')}`;
      if (!f.outliers.length) {
        const what = f.mouth ? (counted ? `a ${f.one} taken ${place}` : `tablets or films taken ${place}`) : counted ? `an oral ${f.one}` : 'oral tablets or capsules';
        return `NADAC prices this product per EA, and the FDA NDC Directory lists ${listedCoverage(f.listed, n)} as ${what} (${forms}), so one EA is one ${each}. ${lead}${start}`;
      }
      const whatMany = f.mouth ? (counted ? `${f.many} taken ${place}` : `tablets or films taken ${place}`) : counted ? `oral ${f.many}` : 'oral tablets or capsules';
      const listing = (x) => `dosage form “${x.dosage_form || '(none given)'}” with ${x.route ? `route “${x.route}”` : 'no route'}`;
      const o = f.outliers;
      const odd =
        o.length === 1
          ? `It lists the other one, NDC ${showNdc(o[0].ndc)}, as ${listing(o[0])}. That matches neither the NADAC name nor the product’s other NDCs and looks like an error in the listing, so OpenBill goes by the majority.`
          : `It lists the other ${formatCount(o.length)} differently: ${o.map((x) => `NDC ${showNdc(x.ndc)} as ${listing(x)}`).join('; ')}. Those match neither the NADAC name nor the product’s other NDCs and look like errors in the listing, so OpenBill goes by the majority.`;
      return `NADAC prices this product per EA, and its NADAC name (“${name}”) says “${f.word}”. The FDA NDC Directory lists ${listedCoverage(f.listed, n)}, ${formatCount(d.count)} of them as ${whatMany} (${forms}), so one EA is one ${each}. ${odd} ${lead}${start}`;
    }
    if (f.mouth) {
      const place = f.word === 'BUCCAL' ? 'against the cheek' : 'under the tongue';
      return `NADAC prices this product per EA. The FDA NDC Directory does not list ${unlisted}, but its NADAC name (“${name}”) says “${f.word}”, a ${f.one} taken ${place}, so one EA is one ${f.one}. ${lead}${start}`;
    }
    return `NADAC prices this product per EA. The FDA NDC Directory does not list ${unlisted}, but its NADAC name (“${name}”) says “${f.word}”, an oral ${f.one}, so one EA is one ${f.one}. ${start}`;
  }
  const kit = f.forms.length > 0 && f.forms.every((x) => /^KIT\b/i.test(x));
  const one = counted
    ? `So the card starts at ${formatCount(qty)} ${f.one}, priced per ${f.one}, rather than guess how many make up a fill; ${change}`
    : f.some_oral
      ? `Its NDCs are listed as different dosage forms, so the card does not name what one EA is and starts at ${formatCount(qty)} ${f.one} rather than guess how many make up a fill; ${change}`
      : `NADAC’s EA for it may be ${kit ? 'the whole kit or one item in it' : 'a whole package (such as a kit, pen, syringe, vial or inhaler) or one dose inside it'}, and the files do not say which. So the card starts at ${formatCount(qty)} ${f.one} rather than guess how many make up a fill; ${change}`;
  const only = `Only a tablet, capsule, lozenge or troche with route “ORAL”, or a tablet or film with route “SUBLINGUAL” or “BUCCAL”, starts at ${DEFAULT_EA_QUANTITY}`;
  if (f.basis === 'fda') {
    const cov = f.listed === n ? (n === 1 ? 'its NDC' : `its ${formatCount(n)} NDCs`) : listedCoverage(f.listed, n);
    const routes = f.routes.length ? named(f.routes, 'route') : 'no route';
    let not = f.listed === 1 ? 'this is not one' : 'none of these is one';
    if (f.some_oral) {
      not = 'not all of its NDCs are one';
      if (f.daily.count * 2 > f.listed) not += '; most are, but its NADAC name does not say tablet or capsule, so OpenBill does not set the others aside';
    }
    return `NADAC prices this product per EA, and the FDA NDC Directory lists ${cov} as dosage form${f.forms.length === 1 ? '' : 's'} ${f.forms.length ? quoteList(f.forms) : '(none given)'} with ${routes}. ${only}, and ${not}. ${one}`;
  }
  if (f.basis === 'name') {
    return `NADAC prices this product per EA. The FDA NDC Directory does not list ${unlisted}, and its NADAC name (“${name}”) says “${f.word}”, and only an oral tablet or capsule (or a tablet or film taken under the tongue or against the cheek) starts at ${DEFAULT_EA_QUANTITY}. ${one}`;
  }
  return `NADAC prices this product per EA. The FDA NDC Directory does not list ${unlisted}, and its NADAC name (“${name}”) does not say whether it is an oral tablet or capsule, so the card starts at ${formatCount(qty)} rather than guess a month’s supply; ${change}`;
}

// The innermost item of an FDA package level that FX-02 counts: a tablet, capsule, lozenge,
// troche or film of any kind ("TABLET, FILM COATED", "CAPSULE, DELAYED RELEASE PELLETS").
const PACKAGE_COUNT_ITEM_RE = /^(TABLET|CAPSULE|LOZENGE|TROCHE|FILM)\b/;

/**
 * The number of tablets, capsules, lozenges, troches or films in one NDC, read from an FDA NDC
 * Directory package description (FX-02), or null. Levels are read as packageAmount() reads them
 * ("<n> <thing> in 1 <container>", outermost first, each container the previous level's thing);
 * the count is the product of the levels' numbers, and the innermost thing must be one of those
 * forms. A kit (parts joined by " * ") gives null.
 * packageCount('1 BLISTER PACK in 1 CARTON (50242-860-01) / 1 TABLET, FILM COATED in 1 BLISTER PACK') → 1.
 * @param {*} description
 * @returns {number|null}
 */
export function packageCount(description) {
  if (typeof description !== 'string') return null;
  const text = description.trim();
  if (!text || text.includes('*')) return null;
  let total = '1';
  let thing = null;
  for (const [i, level] of text.split(' / ').entries()) {
    const m = PACKAGE_LEVEL_RE.exec(level.trim());
    if (!m) return null;
    const [, n, what, outerN, outer] = m;
    if (Number(outerN) !== 1) return null;
    if (i > 0 && outer !== thing) return null;
    total = multiplyDecimal(total, n);
    thing = what;
  }
  if (!PACKAGE_COUNT_ITEM_RE.test(thing)) return null;
  const count = Number(total);
  return Number.isInteger(count) && count > 0 ? count : null;
}

/**
 * @typedef {object} DefaultQuantity
 * @property {number} qty               the quantity the card starts at
 * @property {string|null} unit         NADAC's unit, or null when the NDCs disagree
 * @property {'package'|'rule30'|'placeholder'} start  how it was reached (QTY_STARTS in words.js):
 *                                      an FDA package reading, the stated 30 start, or a 1 that
 *                                      nothing backs (FX-01)
 * @property {boolean} is_package       true only when the start is an FDA package reading (start
 *                                      'package': FX-02's count or one agreed ML/GM amount); the
 *                                      30 start and a placeholder are not packages (FX-01 (1))
 * @property {boolean} placeholder      start === 'placeholder': no multiple, no F4 figure, and the
 *                                      card says placeholder_line
 * @property {string|null} placeholder_key  'qty.placeholder' (ML, GM) or 'qty.placeholder.count'
 *                                      (EA, or NDCs in different units); null when not a placeholder
 * @property {string|null} placeholder_line say(placeholder_key, ...) or null
 * @property {number|null} package_qty  the FDA package reading (a count or an amount), else null
 * @property {{ word: string, plural: string, count: number|null }|null} inner  on a start that
 *                                      counts one inner unit of an FDA wholesale pack: that unit's
 *                                      word ("vial"), and FDA's count when every listed NDC is the
 *                                      same pack; else null (stage 2 review F-E)
 * @property {{ key: string, text: string }} note  the short line beside the quantity:
 *                                      qty.reason.rule30, qty.reason.fda_count, qty.reason.fda_amount,
 *                                      or the placeholder line
 * @property {string} reason            the long reason, for Sources and method
 * @property {readonly number[]} chips  quick-pick quantities; with an FDA count the count leads
 *                                      (qty.chip.fda), then 30, 60, 90; an ML or GM product that
 *                                      starts at one FDA package amount offers that amount (FX-01 (4))
 * @property {{ qty: number, text: string, aria: string }|null} fda_chip  the chip FDA's package
 *                                      reading gives, first in chips: qty.chip.fda ("8 (FDA package)",
 *                                      "15 mL (FDA package)") and qty.chip.fda.aria; null unless is_package
 * @property {object|null} form         eaForm() for a product priced per EA, else null
 * @property {{ word: string, plural: string }} unit_words unitWords() of the product
 */

/**
 * The quantity a product card starts at, before the reader types one (DefaultQuantity, frozen). Pure.
 * - Priced per EA, an oral solid by eaForm() (tablets and capsules of any kind, lozenges and
 *   troches, taken by mouth): the count in one package when every NDC the FDA NDC Directory lists
 *   gives a count (packageCount), the counts agree and the count is under DEFAULT_EA_QUANTITY
 *   (FX-02: start 'package', chips count / 30 / 60 / 90); otherwise DEFAULT_EA_QUANTITY (30;
 *   start 'rule30'), chips 30 / 60 / 90.
 * - Priced per EA, anything else (kits, pens, syringes, vials, patches, inhalers, suppositories,
 *   and products whose FDA listing and NADAC name do not say): DEFAULT_EA_OTHER_QUANTITY (1), a
 *   placeholder, chips 1 / 2 / 3. A smaller start is the honest failure: 30 of something that is
 *   not a daily tablet can be months of supply.
 * - Priced per ML or GM: the amount in one NDC, from packageStart() of the FDA package
 *   description, when every NDC of the product with an identity gives the same amount in that
 *   unit and it is a usable quantity (start 'package', with that amount as its one chip, FX-01
 *   (4)); otherwise 1, a placeholder, no chips.
 * - NDCs priced per different units (unit null) or any other unit: 1, a placeholder. No chips.
 * is_package is true only for start 'package' (FX-01 (1)); fda_chip is then its chip's words.
 * @param {{ rows: object[] }|object[]} product a product from groupProducts() (search.js), or its rows
 * @returns {DefaultQuantity}
 */
// The FDA package chip (qty.chip.fda, or qty.chip.fda.inner for one inner unit of a wholesale
// pack) and its accessible name, which starts with the visible text so a speech-input user who says
// what the chip shows reaches it (WCAG 2.5.3; stage 2 review S2C-13). A count is bare ("8 (FDA
// package)"); an amount carries its unit as a symbol ("15 mL"), so the chip stays under its cap.
function fdaChipWords(qty, amountUnitCode, form, inner) {
  const symbol = amountUnitCode ? `${formatCount(qty)} ${amountUnitCode === 'ML' ? 'mL' : 'g'}` : formatCount(qty);
  const spelled = amountUnitCode === 'ML' ? 'mL' : qty === 1 ? 'gram' : 'grams';
  const text = inner ? say('qty.chip.fda.inner', { amount: symbol, inner_word: inner.word }) : say('qty.chip.fda', { amount: symbol });
  const more = inner
    ? say('qty.chip.fda.inner.aria', { amount: formatCount(qty), unit_plural: spelled, inner_word: inner.word })
    : say('qty.chip.fda.aria', { amount: formatCount(qty), unit_plural: amountUnitCode ? spelled : qty === 1 ? form.one : form.many });
  return Object.freeze({ qty, text, aria: `${text}: ${more}` });
}

export function defaultQuantity(product, opts = {}) {
  const rows = Array.isArray(product) ? product : product && Array.isArray(product.rows) ? product.rows : null;
  // opts.fill false: never start at Medicaid's average fill (the static pages keep their start and
  // show a second total at the fill beside it; decision 94).
  const startAtFill = !(opts && opts.fill === false);
  if (!rows || rows.length === 0) throw new Error('defaultQuantity needs a product with at least one row');
  const units = distinctSorted(rows.map((r) => r.unit));
  const unit = units.length === 1 ? units[0] : null;
  const form = unit === 'EA' ? eaForm(rows) : null;
  const words = unitWords(unit, form && form.oral_solid ? form.one : null);
  // N4 (decision 94): Medicaid's average fill, looked at where it can start the card (anything but an
  // oral solid, when the card would start at a placeholder) or give an oral solid its info line.
  let fillRec = null;
  const fillOf = () => {
    if (fillRec === null) fillRec = medicaidFill(rows, { oralSolid: Boolean(form && form.oral_solid) });
    return fillRec;
  };
  const result = (qty, reason, { start, chips = QUANTITY_CHIPS.none, packageQty = null, amount = null, inner = null } = {}) => {
    if (startAtFill && start === 'placeholder' && !fillOf().missing) {
      // The card starts at the fill instead of at the placeholder's 1, with the fill as its first chip.
      const f = fillOf();
      const q = roundHalfUp(f.value, 1);
      const amountText = formatFillAmount(f.value, unit);
      const spelled = `${fillNumber(f.value)} ${words.plural}`;
      const text = say('qty.chip.fill', { amount: amountText });
      const fillChip = Object.freeze({ qty: q, text, aria: `${text}: ${say('qty.chip.fill.aria', { amount_spelled: spelled })}` });
      const p = parsePeriod(f.period);
      const why = `${reason} Instead of that 1, the card starts at Medicaid’s average fill for this product, ${amountText}: ${formatCount(fillInputsOf(f).units)} ${unit} over ${formatCount(fillInputsOf(f).prescriptions)} Medicaid prescriptions in CMS State Drug Utilization Data, ${p ? `${p.start} to ${p.end}` : f.effective_date}. It is an average, not your prescription; change it to match your label.`;
      const fillChips = Object.freeze([q, ...chips.filter((c) => c !== q)]);
      return Object.freeze({
        qty: q,
        unit,
        start: 'fill',
        is_package: false,
        placeholder: false,
        held: true,
        placeholder_key: null,
        placeholder_line: null,
        package_qty: null,
        inner: null,
        note: Object.freeze({ key: 'qty.reason.fill', text: say('qty.reason.fill') }),
        reason: why,
        chips: fillChips,
        fda_chip: null,
        fill_chip: fillChip,
        fill: f,
        fill_use: 'start',
        form,
        unit_words: words,
      });
    }
    const placeholder = start === 'placeholder';
    const placeholderKey = placeholder ? (unit === 'ML' || unit === 'GM' ? 'qty.placeholder' : 'qty.placeholder.count') : null;
    const placeholderLine = placeholder ? say(placeholderKey, { unit_plural: words.plural }) : null;
    let note;
    if (placeholder) note = { key: placeholderKey, text: placeholderLine };
    else if (start === 'rule30') note = { key: 'qty.reason.rule30', text: say('qty.reason.rule30') };
    else if (amount && inner) {
      // One inner unit of an FDA wholesale pack is not "one package" (stage 2 review F-E).
      const v = { amount, inner_word: inner.word, inner_plural: inner.plural };
      note = inner.count ? { key: 'qty.reason.fda_amount.inner', text: say('qty.reason.fda_amount.inner', { ...v, n_inner: formatCount(inner.count) }) } : { key: 'qty.reason.fda_amount.inner.mixed', text: say('qty.reason.fda_amount.inner.mixed', v) };
    } else if (amount) note = { key: 'qty.reason.fda_amount', text: say('qty.reason.fda_amount', { amount }) };
    else note = { key: 'qty.reason.fda_count', text: say('qty.reason.fda_count', { count: formatCount(qty), form_plural: qty === 1 ? form.one : form.many }) };
    // FX-01 (1), (4): only an FDA package reading is a package, and it is offered as the first chip,
    // with FDA named as its source. A count is bare ("8 (FDA package)"); an amount carries its unit
    // as a symbol ("15 mL", "226.8 g"), so the chip stays under its cap; the aria-label spells it.
    // The accessible name starts with the visible text, so a speech-input user who says what the
    // chip shows reaches it (WCAG 2.5.3; stage 2 review S2C-13).
    const isPackage = start === 'package';
    const fdaChip = isPackage ? fdaChipWords(qty, amount ? unit : null, form, inner) : null;
    // An oral solid keeps its start and shows the fill on a line of its own; a placeholder keeps why
    // there is no fill, for the details panel.
    const oral = Boolean(form && form.oral_solid);
    const fillShown = oral || placeholder ? fillOf() : null;
    return Object.freeze({
      qty,
      unit,
      start,
      is_package: isPackage,
      placeholder,
      held: placeholder,
      placeholder_key: placeholderKey,
      placeholder_line: placeholderLine,
      package_qty: packageQty,
      inner,
      note: Object.freeze(note),
      reason,
      chips,
      fda_chip: fdaChip,
      fill_chip: null,
      fill: fillShown,
      fill_use: oral && fillShown && !fillShown.missing ? 'info' : null,
      form,
      unit_words: words,
    });
  };
  const amountUnit = (n) => (unit === 'ML' ? 'mL' : n === 1 ? 'gram' : 'grams');
  if (units.length !== 1) {
    return result(1, `This product’s NDCs are priced per different units (${units.join(', ')}), so there is no one quantity to start from; the card starts at 1.`, { start: 'placeholder' });
  }
  if (unit === 'EA') {
    if (!form.oral_solid) return result(DEFAULT_EA_OTHER_QUANTITY, eaReason(rows, form, DEFAULT_EA_OTHER_QUANTITY), { start: 'placeholder', chips: QUANTITY_CHIPS.other });
    const count = fdaPackageCount(rows);
    if (count !== null) {
      const chips = Object.freeze([count, ...QUANTITY_CHIPS.oral.filter((c) => c !== count)]);
      const listed = rows.filter((r) => r.identity).sort((a, b) => cmp(a.ndc, b.ndc));
      const cov = listed.length === rows.length ? (rows.length === 1 ? 'this product’s NDC' : `all ${formatCount(rows.length)} NDCs of this product`) : `the ${formatCount(listed.length)} of this product’s ${formatCount(rows.length)} NDCs it lists`;
      const reason = `NADAC prices this product per EA, one ${form.one}. The FDA NDC Directory’s package description gives ${formatCount(count)} ${count === 1 ? form.one : form.many} in one package for ${cov} (“${listed[0].identity.package_description}”), fewer than ${DEFAULT_EA_QUANTITY}, so the card starts at one package: ${formatCount(count)}. Change it to match your label.`;
      return result(count, reason, { start: 'package', chips, packageQty: count });
    }
    return result(DEFAULT_EA_QUANTITY, eaReason(rows, form, DEFAULT_EA_QUANTITY), { start: 'rule30', chips: QUANTITY_CHIPS.oral });
  }
  if (unit !== 'ML' && unit !== 'GM') {
    return result(1, `NADAC prices this product per ${unit}, a unit OpenBill has no starting quantity for, so the card starts at 1 ${unit}.`, { start: 'placeholder' });
  }
  const word = unit === 'ML' ? 'mL' : 'g';
  const fallback = (why) => result(1, `${why} So the card starts at 1 ${unit}; change it to match your prescription.`, { start: 'placeholder' });
  const listed = rows.filter((r) => r.identity).sort((a, b) => cmp(a.ndc, b.ndc));
  if (listed.length === 0) {
    return fallback('None of this product’s NDCs is in the FDA NDC Directory, so OpenBill cannot read how much one package holds.');
  }
  let read = listed.map((r) => ({ row: r, a: packageStart(r.identity.package_description) }));
  const unread = read.find((x) => !x.a || x.a.unit !== unit);
  if (unread) {
    return fallback(
      `The FDA package description of NDC ${showNdc(unread.row.ndc)} (“${unread.row.identity.package_description}”) does not give one amount in ${word}, NADAC’s unit for this product.`,
    );
  }
  const distinctAmounts = (xs) => [...new Set(xs.map((x) => x.a.amount))].sort((a, b) => a - b);
  let amounts = distinctAmounts(read);
  if (read.some((x) => x.a.pack) && (amounts.length > 1 || quantityProblem(amounts[0]))) {
    // Counting one inner unit of a wholesale pack must give one usable amount; otherwise the whole
    // packages decide, as before decision 49.
    read = read.map((x) => (x.a.pack ? { row: x.row, a: Object.freeze({ amount: x.a.pack.whole, unit: x.a.unit, pack: null }) } : x));
    amounts = distinctAmounts(read);
  }
  if (amounts.length > 1) {
    return fallback(`The FDA package descriptions of this product’s NDCs give different amounts (${amounts.map((n) => `${formatCount(n)} ${word}`).join(', ')}).`);
  }
  const qty = amounts[0];
  const problem = quantityProblem(qty);
  if (problem) return fallback(`The FDA package description gives ${formatCount(qty)} ${word} per package, which is not a usable quantity (${problem.replace(/\.$/, '')}).`);
  const amountText = `${formatCount(qty)} ${amountUnit(qty)}`;
  const pkg = (reason, inner = null) => result(qty, reason, { start: 'package', chips: Object.freeze([qty]), packageQty: qty, amount: amountText, inner });
  const coverage =
    listed.length === rows.length
      ? rows.length === 1
        ? 'for this product’s NDC'
        : `for all ${formatCount(rows.length)} NDCs of this product`
      : `for the ${formatCount(listed.length)} of this product’s ${formatCount(rows.length)} NDCs it lists`;
  const packs = read.filter((x) => x.a.pack);
  if (packs.length) {
    // A wholesale multi-pack counts one inner unit (decision 49), and the reason says so.
    const amt = `${formatCount(qty)} ${word}`;
    const lower = (s) => String(s).split(',')[0].trim().toLowerCase();
    const plural = (s, k) => (k === 1 ? s : /(x|ch|sh|s)$/.test(s) ? `${s}es` : `${s}s`);
    const describe = (x) => {
      const p = x.a.pack;
      const what = p.outer === 'CASE' ? 'a shipping case' : `a ${lower(p.outer)}`;
      return `NDC ${showNdc(x.row.ndc)} (“${x.row.identity.package_description}”) is ${what} of ${formatCount(p.count)} ${plural(lower(p.inner), p.count)}, ${formatCount(p.whole)} ${word} in all`;
    };
    const plainOnes = read.filter((x) => !x.a.pack);
    const packText =
      packs.length === 1
        ? `In the FDA NDC Directory, ${describe(packs[0])}: a wholesale pack of identical units, so OpenBill counts one ${lower(packs[0].a.pack.inner)} of it.`
        : `In the FDA NDC Directory, ${formatCount(packs.length)} of this product’s NDCs are wholesale packs of identical units, so OpenBill counts one unit of each; for example, ${describe(packs[0])}.`;
    const others = plainOnes.length
      ? ` Its package description${plainOnes.length === 1 ? '' : 's'} of the other ${plainOnes.length === 1 ? 'NDC gives' : `${formatCount(plainOnes.length)} NDCs give`} ${amt} in one package (“${plainOnes[0].row.identity.package_description}”).`
      : '';
    const missingN = rows.length - listed.length;
    const unlisted = missingN ? ` It does not list ${missingN === 1 ? 'one of this product’s NDCs' : `${formatCount(missingN)} of this product’s NDCs`}.` : '';
    // What the card calls the amount (stage 2 review F-E): one inner unit, named when every pack
    // has the same one, with FDA's count when every listed NDC is the same pack.
    const innerWords = [...new Set(packs.map((x) => lower(x.a.pack.inner)))];
    const innerWord = innerWords.length === 1 ? innerWords[0] : 'unit';
    const sig = new Set(packs.map((x) => `${lower(x.a.pack.inner)}|${x.a.pack.count}`));
    const inner = Object.freeze({ word: innerWord, plural: plural(innerWord, 2), count: sig.size === 1 && !plainOnes.length ? packs[0].a.pack.count : null });
    return pkg(`NADAC prices this product per ${unit}. ${packText}${others}${unlisted} So the card starts at one ${packs.length === 1 ? lower(packs[0].a.pack.inner) : 'unit'}: ${formatCount(qty)} ${unit}. Change it to match your prescription.`, inner);
  }
  return pkg(
    `NADAC prices this product per ${unit}. The FDA NDC Directory’s package description gives ${formatCount(qty)} ${word} in one package ${coverage} (“${listed[0].identity.package_description}”), so the card starts at one package: ${formatCount(qty)} ${unit}. Change it to match your prescription.`,
  );
}

// FX-02: the count in one package when every NDC of the product that the FDA NDC Directory lists
// gives one (packageCount), they agree, and it is under DEFAULT_EA_QUANTITY; else null.
function fdaPackageCount(rows) {
  const listed = rows.filter((r) => r.identity);
  if (!listed.length) return null;
  const counts = new Set(listed.map((r) => packageCount(r.identity.package_description)));
  if (counts.size !== 1) return null;
  const [count] = counts;
  return count !== null && count < DEFAULT_EA_QUANTITY ? count : null;
}

// ---------------------------------------------------------------------------------------------
// Medicaid's average fill (N4, decision 94)

/**
 * The unit NADAC prices in, for each unit type of the Medicaid Drug Rebate Program. State Drug
 * Utilization Data counts an NDC's units in its rebate program unit type, so an NDC's units are
 * NADAC's only when its one unit type in the period maps to the row's NADAC unit here. Tablets,
 * capsules, transdermal patches (TDP), suppositories (SUP) and EA are each one; ML and GM are
 * themselves. Any other type (AHF, MCI, ...) agrees with nothing.
 */
export const MDRP_UNIT_FOR = Object.freeze({ TAB: 'EA', CAP: 'EA', TDP: 'EA', SUP: 'EA', EA: 'EA', ML: 'ML', GM: 'GM' });

/** The fewest prescriptions a fill is worked out from: CMS suppresses a cell under 11. */
export const FILL_MIN_PRESCRIPTIONS = 11;

/**
 * The share of a product's prescriptions that NDCs whose unit agrees must carry (owner call 94-2).
 * The NDCs that disagree are left out of the sums; past this share the product's units are in doubt
 * and there is no fill. The same 0.9 as the Part D join's majority unit (MAJORITY_UNIT_SHARE).
 */
export const FILL_AGREE_SHARE = 0.9;

/**
 * A fill below this share of the smallest FDA package, in NADAC's unit, is refused: a tube, bottle
 * or inhaler is dispensed whole, so half of the smallest one means the units do not match. Per ML
 * or GM only for products that are not oral solids, whose FDA packages are stock bottles; per EA
 * the smallest package is one EA (owner call 94-3).
 */
export const FILL_FLOOR_SHARE = 0.5;

/**
 * The ceiling (owner call 94-3): a fill above FILL_CEILING_PACKAGES times the largest FDA package in
 * NADAC's unit, or above FILL_CEILING_UNITS in its unit, is refused. Every real fill measured on the
 * 2026-12-09 files is under both; a unit counted ten times too small or too large is not.
 */
export const FILL_CEILING_PACKAGES = 10;
export const FILL_CEILING_UNITS = Object.freeze({ EA: 1000, ML: 5000, GM: 1000 });

/**
 * Medicaid's dollars against NADAC's (owner call 94-4). State Drug Utilization Data also files what
 * was reimbursed for each NDC's units, and units that are not NADAC's show there even when the rebate
 * program's unit type is NADAC's: Avonex is counted per syringe where NADAC prices the kit of four,
 * Xcopri's dose packs per pack where NADAC prices one tablet. So the fill is refused when the amount
 * reimbursed for the units is under 1/FILL_DOLLARS_BELOW of NADAC's price for the same units (no fee
 * makes it lower), or when, less FILL_FEE_ALLOWANCE for each prescription, it is over
 * FILL_DOLLARS_ABOVE times NADAC's price (wide, because Medicaid reimburses new generics and
 * clinic-given injectables at several times NADAC).
 */
export const FILL_DOLLARS_BELOW = 4;
export const FILL_DOLLARS_ABOVE = 20;
/**
 * How many times apart the average fills of fee-for-service and managed care may be (decision 99)
 * when each has over 1 − FILL_AGREE_SHARE of the prescriptions. Past it the two count the product's
 * units in different ways although its unit type is one: fee-for-service counts most VOQUEZNA DUAL
 * PAKs as 1 a prescription and managed care as its 14 daily blisters, where NADAC prices each of
 * the pack's tablets and capsules.
 */
export const FILL_TYPE_FACTOR = 3;
/**
 * The highest professional dispensing fee in CMS's table of state Medicaid reimbursement for the
 * quarter ending September 2026: Alaska's upper tier (fact mcd-14). tests/rules.test.js checks it
 * against data/drugs.json → medicaid_dispensing_fees, so a new table moves it.
 */
export const FILL_FEE_ALLOWANCE = 22.17;

const FILL_SUM_REASON = Object.freeze({
  units: (n, of) => `Units Reimbursed, summed over the national (State XX) rows of ${n === of ? (of === 1 ? 'this product’s NDC' : `all ${formatCount(of)} of this product’s NDCs with Medicaid prescriptions`) : `${formatCount(n)} of this product’s ${formatCount(of)} NDCs with Medicaid prescriptions (the others are counted in a different unit)`} in the period, in NADAC’s unit.`,
  prescriptions: (n, of) => `Number of Prescriptions, summed over the same rows of ${n === 1 ? 'one NDC' : `${formatCount(n)} NDCs`}${n === of ? '' : ` of ${formatCount(of)}`}.`,
});

// The page's medicaid_fill blocks read back once each, so a fill's records keep one identity.
const PAGE_FILLS = new WeakMap();

// A whole number of thousandths, so sums of filed units are exact.
const milli = (v) => Math.round(Number(v) * 1000);

/**
 * The two filed inputs of Medicaid's average fill for one product, or Missing with a `code`.
 *
 * From data/drugs.json each row may carry medicaid_use (tools/build_drugs.py): its units reimbursed
 * and prescriptions, summed over four quarters of State Drug Utilization Data's national rows, and
 * its rebate program unit types. An NDC counts when it has prescriptions, units and one unit type
 * that MDRP_UNIT_FOR maps to the product's NADAC unit; the others are left out, and when they carry
 * more than 1 − FILL_AGREE_SHARE of the prescriptions there is no fill. The page's data carries the
 * result instead, on one row of the product, as medicaid_fill (build.js pageDoc()): the two records
 * without their reasons, which name only how many NDCs were summed, so they are written again here
 * from `ndcs` and `of` (12 KB less on the page, gzipped); or, for a placeholder, { missing, code,
 * reason }, medicaidFill()'s own.
 *
 * From data/drugs.json `dollars` is also given, for medicaidFill's check (FILL_DOLLARS_BELOW): over
 * the NDCs summed that have an amount reimbursed, that amount, NADAC's price for their units (each
 * NDC's units times its NADAC per unit) and their prescriptions; and `types`, the units and
 * prescriptions of the NDCs summed in fee-for-service and in managed care (FILL_TYPE_FACTOR). The
 * page's data has neither: a fill they refuse is carried as missing.
 *
 * Codes: 'no_data' (no NDC in the data), 'suppressed' (every row under 11 prescriptions), 'mixed_units'
 * (NADAC prices the NDCs in different units), 'units_disagree', 'few_prescriptions'.
 * @param {object[]} rows a product's rows
 * @returns {{ units: object, prescriptions: object, unit: string, ndcs: number, of: number, dollars?: { paid: number, nadac: number, prescriptions: number }|null, types?: { ffs: { units: number, prescriptions: number }, mco: { units: number, prescriptions: number } } }|Missing}
 */
export function medicaidFillInputs(rows) {
  const packed = rows.filter((r) => r.medicaid_fill);
  if (packed.length > 1) throw new Error('medicaidFillInputs: more than one row carries medicaid_fill');
  if (packed.length) {
    const f = packed[0].medicaid_fill;
    // The page carries why a placeholder has no fill (build.js pageFills()).
    if (f.missing === true) return missing(String(f.reason), { code: String(f.code) });
    if (PAGE_FILLS.has(f)) return PAGE_FILLS.get(f);
    if (!Number.isInteger(f.ndcs) || !Number.isInteger(f.of) || f.ndcs < 1 || f.ndcs > f.of) throw new Error('medicaid_fill: ndcs and of must be whole numbers, 1 ≤ ndcs ≤ of');
    const withReason = (rec, reason) => (rec && typeof rec === 'object' && rec.reason === undefined ? makeRecord({ ...rec, reason }) : rec);
    const units = withReason(f.units, FILL_SUM_REASON.units(f.ndcs, f.of));
    const prescriptions = withReason(f.prescriptions, FILL_SUM_REASON.prescriptions(f.ndcs, f.of));
    assertRecord(units, 'quantity', 'medicaid_fill.units');
    assertRecord(prescriptions, 'count', 'medicaid_fill.prescriptions');
    const out = Object.freeze({ units, prescriptions, unit: units.per, ndcs: f.ndcs, of: f.of });
    PAGE_FILLS.set(f, out);
    return out;
  }
  const used = [...rows].filter((r) => r.medicaid_use).sort((a, b) => cmp(a.ndc, b.ndc));
  if (!used.length) return missing(say('fill.missing.no_data'), { code: 'no_data' });
  const units = distinctSorted(rows.map((r) => r.unit));
  if (units.length !== 1) return missing(say('fill.missing.mixed_units'), { code: 'mixed_units' });
  const unit = units[0];
  const withRx = used.filter((r) => r.medicaid_use.prescriptions);
  if (!withRx.length) return missing(say('fill.missing.suppressed'), { code: 'suppressed' });
  const agree = withRx.filter((r) => {
    const m = r.medicaid_use;
    return m.units && m.unit_types.length === 1 && MDRP_UNIT_FOR[m.unit_types[0]] === unit;
  });
  const rxOf = (list) => list.reduce((n, r) => n + r.medicaid_use.prescriptions.value, 0);
  const rxAll = rxOf(withRx);
  const rx = rxOf(agree);
  if (!agree.length || rx < rxAll * FILL_AGREE_SHARE) return missing(say('fill.missing.units_disagree', { unit }), { code: 'units_disagree' });
  if (rx < FILL_MIN_PRESCRIPTIONS) return missing(say('fill.missing.few'), { code: 'few_prescriptions' });
  const u = agree.reduce((n, r) => n + milli(r.medicaid_use.units.value), 0) / 1000;
  const paidRows = agree.filter((r) => r.medicaid_use.reimbursed);
  const dollars = paidRows.length
    ? Object.freeze({
        paid: paidRows.reduce((n, r) => n + Math.round(r.medicaid_use.reimbursed.value * 100), 0) / 100,
        nadac: paidRows.reduce((n, r) => n + r.medicaid_use.units.value * r.nadac.value, 0),
        prescriptions: rxOf(paidRows),
      })
    : null;
  const ffsOf = (i) => agree.reduce((n, r) => n + (r.medicaid_use.fee_for_service ? milli(r.medicaid_use.fee_for_service[i]) : 0), 0) / 1000;
  const ffs = Object.freeze({ units: ffsOf(0), prescriptions: ffsOf(1) });
  const types = Object.freeze({ ffs, mco: Object.freeze({ units: (milli(u) - milli(ffs.units)) / 1000, prescriptions: rx - ffs.prescriptions }) });
  const base = agree[0].medicaid_use.prescriptions;
  const common = {
    state: 'filed',
    source_name: base.source_name,
    source_url: base.source_url,
    source_file: base.source_file,
    effective_date: base.effective_date,
    retrieved_date: base.retrieved_date,
    as_of_date: base.as_of_date,
    period: base.period,
  };
  return Object.freeze({
    units: makeRecord({ ...common, value: u, kind: 'quantity', per: unit, reason: FILL_SUM_REASON.units(agree.length, withRx.length) }),
    prescriptions: makeRecord({ ...common, value: rx, kind: 'count', per: 'prescription', reason: FILL_SUM_REASON.prescriptions(agree.length, withRx.length) }),
    unit,
    ndcs: agree.length,
    of: withRx.length,
    dollars,
    types,
  });
}

// True when fee-for-service and managed care each carry over 1 − FILL_AGREE_SHARE of a fill's
// prescriptions and their own average fills are more than FILL_TYPE_FACTOR times apart.
function fillTypesDisagree({ ffs, mco }) {
  const most = (ffs.prescriptions + mco.prescriptions) * FILL_AGREE_SHARE;
  if (!(ffs.prescriptions < most && mco.prescriptions < most)) return false;
  const a = ffs.units / ffs.prescriptions;
  const b = mco.units / mco.prescriptions;
  return Math.max(a, b) > Math.min(a, b) * FILL_TYPE_FACTOR;
}

/**
 * The FDA NDC Directory's package amounts of a product's rows in NADAC's unit, for the fill's floor
 * and ceiling: per ML or GM, the amount packageStart() reads (one inner unit of a wholesale pack);
 * per EA, nothing (FDA's count may be of doses, as an inhaler's 200 actuations, not of NADAC's EA).
 * @param {object[]} rows
 * @param {string} unit
 * @returns {number[]}
 */
function fdaAmountsInUnit(rows, unit) {
  if (unit !== 'ML' && unit !== 'GM') return [];
  const out = [];
  for (const r of rows) {
    if (!r.identity) continue;
    const a = packageStart(r.identity.package_description);
    if (a && a.unit === unit && a.amount > 0) out.push(a.amount);
  }
  return out;
}

// The fill record's two input values, read back from medicaidFill's record (kept on it, not enumerable
// in the record's own fields, so the record stays the provenance contract's shape).
const FILL_INPUTS = new WeakMap();
function fillInputsOf(rec) {
  const x = FILL_INPUTS.get(rec);
  if (!x) throw new Error('fillInputsOf needs a record medicaidFill() made');
  return x;
}

/**
 * Medicaid's average fill for a product (rule medicaid-fill, decision 94): the units Medicaid
 * reimbursed for it divided by its prescriptions, over four quarters of State Drug Utilization
 * Data's national rows, in NADAC's unit. A derived quantity record, per NADAC's unit, with the
 * exact quotient as its value; or Missing with a `code` (medicaidFillInputs' codes, and
 * 'below_package', 'above_ceiling', 'dollars_disagree' and 'types_disagree'). The fill is refused
 * below FILL_FLOOR_SHARE of the smallest FDA package (not for oral solids), above the ceiling
 * (FILL_CEILING_PACKAGES, FILL_CEILING_UNITS), when Medicaid's dollars for the units stand too far
 * from NADAC's (FILL_DOLLARS_BELOW, FILL_DOLLARS_ABOVE), and when fee-for-service and managed care
 * count the units differently (FILL_TYPE_FACTOR, decision 99).
 * @param {object[]} rows a product's rows
 * @param {{ oralSolid?: boolean }} [opts]
 * @returns {object|Missing}
 */
export function medicaidFill(rows, opts = {}) {
  const inputs = medicaidFillInputs(rows);
  if (inputs.missing) return inputs;
  const { units, prescriptions, unit } = inputs;
  const value = units.value / prescriptions.value;
  const shown = formatFillAmount(value, unit);
  const fda = fdaAmountsInUnit(rows, unit);
  if (fda.length) {
    const lo = Math.min(...fda);
    const hi = Math.max(...fda);
    if (!(opts && opts.oralSolid) && value < lo * FILL_FLOOR_SHARE) {
      return missing(say('fill.missing.below_package', { fill: shown, smallest: formatFillAmount(lo, unit) }), { code: 'below_package' });
    }
    if (value > hi * FILL_CEILING_PACKAGES) {
      return missing(say('fill.missing.above_ceiling', { fill: shown, times: FILL_CEILING_PACKAGES, largest: formatFillAmount(hi, unit) }), { code: 'above_ceiling' });
    }
  }
  // Per EA the smallest package is at least one EA, so the floor is half of one.
  if (unit === 'EA' && value < FILL_FLOOR_SHARE) {
    return missing(say('fill.missing.below_package', { fill: shown, smallest: formatFillAmount(1, unit) }), { code: 'below_package' });
  }
  if (roundHalfUp(value, 1) < 0.1) return missing(say('fill.missing.under_tenth', { unit }), { code: 'below_package' });
  if (!(value <= FILL_CEILING_UNITS[unit])) {
    return missing(say('fill.missing.above_units', { fill: shown, cap: formatFillAmount(FILL_CEILING_UNITS[unit], unit) }), { code: 'above_ceiling' });
  }
  const d = inputs.dollars;
  if (d && d.paid * FILL_DOLLARS_BELOW < d.nadac) return missing(say('fill.missing.dollars_low'), { code: 'dollars_disagree' });
  if (d && d.paid - d.prescriptions * FILL_FEE_ALLOWANCE > d.nadac * FILL_DOLLARS_ABOVE) return missing(say('fill.missing.dollars_high'), { code: 'dollars_disagree' });
  if (inputs.types && fillTypesDisagree(inputs.types)) return missing(say('fill.missing.types', { factor: FILL_TYPE_FACTOR }), { code: 'types_disagree' });
  const rec = deriveRecord({
    value,
    kind: 'quantity',
    per: unit,
    rule: ruleFor('medicaid-fill'),
    inputs: [units, prescriptions],
    labels: ['units reimbursed', 'prescriptions'],
    comparable: true,
    detail: `${formatCount(units.value)} ${unit} ÷ ${formatCount(prescriptions.value)} prescriptions = ${formatDecimal(roundHalfUp(value, 4))} ${unit} per prescription, shown as ${shown}`,
  });
  FILL_INPUTS.set(rec, Object.freeze({ units: units.value, prescriptions: prescriptions.value, records: Object.freeze([units, prescriptions]), ndcs: inputs.ndcs, of: inputs.of }));
  return rec;
}

/**
 * The two filed records a fill was worked out from (medicaidFill), for its provenance lines.
 * @param {object} rec a record medicaidFill() returned
 * @returns {readonly object[]}
 */
export function fillInputRecords(rec) {
  return fillInputsOf(rec).records;
}

/**
 * A fill or package amount as the card shows it: one decimal, with the unit as a symbol: "11.6 g",
 * "159.1 mL", "26.7 each" (EA, not an oral solid), or "67.6 tablets" given the form's plural.
 * @param {number} value
 * @param {string} unit 'EA', 'ML' or 'GM'
 * @param {string} [plural] for EA, the form's plural ("tablets")
 * @returns {string}
 */
export function formatFillAmount(value, unit, plural) {
  const n = fillNumber(value);
  if (unit === 'ML') return `${n} mL`;
  if (unit === 'GM') return `${n} g`;
  return `${n} ${plural || 'each'}`;
}

/**
 * @typedef {object} Range
 * @property {object} min       record with the lowest value
 * @property {object} max       record with the highest value
 * @property {object[]} records distinct records, sorted by value then effective_date
 * @property {string} state     the weakest state among them
 * @property {string[]} units   distinct `per` of the records, sorted. More than one means
 *                              min and max are in different units: do not show them as one
 *                              "from–to" range; list the records (each has its own `per`).
 * @property {boolean} same     one unit, and min and max have the same value
 * @property {number} count     how many rows contributed (before de-duplication)
 */

function rangeOf(records) {
  const seen = new Map();
  for (const r of records) {
    const k = JSON.stringify(r);
    if (!seen.has(k)) seen.set(k, r);
  }
  const distinct = [...seen.values()].sort(
    (a, b) => a.value - b.value || cmp(a.effective_date, b.effective_date) || cmp(a.source_file, b.source_file),
  );
  const units = distinctSorted(distinct.map((r) => r.per));
  return Object.freeze({
    min: distinct[0],
    max: distinct[distinct.length - 1],
    records: Object.freeze(distinct),
    state: weakestState(distinct.map((r) => r.state)),
    units: Object.freeze(units),
    same: units.length <= 1 && distinct[0].value === distinct[distinct.length - 1].value,
    count: records.length,
  });
}

const byValue = (a, b) => a.value - b.value || cmp(a.effective_date, b.effective_date) || cmp(a.source_file, b.source_file);

/**
 * Records grouped by their unit (`per`): [{ unit, range, ndcs }] with range = the Range of that
 * unit's records and ndcs = how many records (rows) are in that unit; the unit with the most
 * NDCs first, then by unit. A Range over several units must not be shown as one "from–to"
 * range; show one range per entry instead ("$0.01817 to $0.02859 per GM; $1.22444 per EA").
 * @param {object[]} records
 * @returns {readonly { unit: string|null, range: object, ndcs: number }[]}
 */
export function rangesByUnit(records) {
  const groups = new Map();
  for (const r of records) {
    const k = r.per === undefined ? null : r.per;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  return Object.freeze(
    [...groups.entries()]
      .map(([unit, recs]) => Object.freeze({ unit, range: rangeOf(recs), ndcs: recs.length }))
      .sort((a, b) => b.ndcs - a.ndcs || cmp(String(a.unit), String(b.unit))),
  );
}

/**
 * A card's word for a unit: its own unit word for its own unit ('unit' means the card's), else
 * words.js's word for that unit. The one copy the card, My list and the drug pages share.
 * @param {object} s summarizeProduct()
 * @param {string|null} unit
 * @returns {string}
 */
export function unitWordFor(s, unit) {
  if (unit === 'unit' || (unit && unit === s.unit)) return s.unit_words.word;
  return unitWords(unit).word;
}

/**
 * Per-unit prices as the card writes them: "$0.11861 per tablet", "$0.10 to $0.12 per tablet"
 * across NDCs, with no unit word when the range spans units; a negotiated price keeps 6 places.
 * @param {object} s summarizeProduct()
 * @param {object} range a Range ({ min, max, units })
 * @param {number} [dp]
 * @returns {string}
 */
export function unitRangeWords(s, range, dp = 5) {
  const a = formatUnitPrice(range.min.value, dp);
  const b = formatUnitPrice(range.max.value, dp);
  const per = range.units.length === 1 ? ` per ${unitWordFor(s, range.units[0])}` : '';
  return a === b ? `${a}${per}` : `${a} to ${b}${per}`;
}

/** unitRangeWords() of each unit's range (rangesByUnit()), joined: "$0.01817 per gram; $1.22444 per each". */
export function unitGroupsWords(s, groups) {
  return groups.map((g) => unitRangeWords(s, g.range)).join('; ');
}

// The Medicare figure for the quantity, per NDC: unitTotal() of a filed per-unit figure (a Part D
// average, a negotiated price), and partBPackTotal() for Part B, which works from the filed inputs
// exactly.
function referencePack(list, kind, pack) {
  if (pack.missing) return pack;
  const totals = list.map((x) => (kind === 'part_b' ? partBPackTotal(x.row, pack.qty) : unitTotal(x.c[kind].record, pack.qty)));
  const bad = totals.find((t) => t.missing);
  if (bad) return bad;
  const sorted = [...totals].sort(byValue);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  return Object.freeze({ qty: pack.qty, min, max, same: min.value === max.value });
}

const MFP_DP = NEGOTIATED_PRICE_DP;
const priceText = (kind, v) => (kind === 'mfp' ? formatUnitPrice(v, MFP_DP) : formatUnitPrice(v));

/**
 * A unit price for the card's working ("30 × $72.1921665 per tablet"), at the fewest decimals that
 * reproduce the total shown beside it (FX-12, OB-15). Part D's averages carry 10 decimals; shown
 * at 5, 18 cards' working came to a cent more or less than their total (DESCOVY: 30 × $72.19217
 * is $2,165.77, the total $2,165.76). It starts at the usual decimals (5; a negotiated price 6)
 * and adds one at a time, up to 10; the total is always the exact product, rounded once.
 * @param {string} kind 'mfp', 'part_d' or 'part_b'
 * @param {number} value the unit price
 * @param {number|string} qty the quantity
 * @param {number} total the total shown for it
 * @returns {string}
 */
export function workingUnitPrice(kind, value, qty, total) {
  const start = kind === 'mfp' ? MFP_DP : 5;
  const want = formatMoney(total);
  for (let dp = start; dp <= 10; dp++) {
    const text = formatUnitPrice(value, dp);
    const shown = Number(text.replace(/[$,]/g, ''));
    if (!Number.isFinite(shown)) continue;
    // As unitTotal() rounds: to the cent, or the exact product when that is under half a cent.
    const exact = multiplyMoney(shown, qty);
    const rounded = roundMoney(exact);
    if (formatMoney(rounded > 0 ? rounded : exact) === want) return text;
  }
  return priceText(kind, value);
}

// The unit price (or range) of a Medicare figure's working, each end held to its own total.
const workingText = (kind, range, rpack) => {
  const lo = workingUnitPrice(kind, range.min.value, rpack.qty, rpack.min.value);
  return range.same ? lo : `${lo} to ${workingUnitPrice(kind, range.max.value, rpack.qty, rpack.max.value)}`;
};

// The data year of a product's Part D figures, the quarter of its Part B limits, and the NADAC file
// date, for the spec's sentences; `sources` (data/drugs.json → sources) fills them when no row has one.
function productYears(list, sources) {
  const pd = list.map((x) => x.row.part_d && x.row.part_d.avg_per_unit).find(Boolean);
  const pb = list.map((x) => x.row.part_b && x.row.part_b.payment_limit).find((r) => r && parsePeriod(r.period));
  const srcPd = sources && sources.partd && parsePeriod(sources.partd.period);
  const srcPb = sources && sources.asp_limits && parsePeriod(sources.asp_limits.period) ? sources.asp_limits.period : null;
  return {
    pd_year: pd ? partDYear(pd) : srcPd ? srcPd.end.slice(0, 4) : null,
    quarter: pb ? quarterText(pb.period) : srcPb ? quarterText(srcPb) : null,
  };
}

/**
 * @typedef {object} MedicareSummary
 * @property {'mfp'|'part_d'|'part_b'} kind
 * @property {string} label            label.mfp / label.partd / label.partb, filled
 * @property {string|null} label_unit  label.partd.unit when the Part D figure shows per unit only
 * @property {'present'|'past'} tense
 * @property {object} range            Range of the per-unit records
 * @property {readonly string[]} ndcs  the NDCs it covers
 * @property {readonly object[]|null} inputs  Part B: inputDates() of the limit and crosswalk records
 * @property {string|null} quarter    Part B: its quarter as quarterText writes it; null otherwise
 * @property {readonly string[]} setting_notes Part B setting notes; [] otherwise
 * @property {object} pack             Missing or { qty, min, max, same }: the figure for the quantity
 * @property {string|null} arith       arith.mfp / arith.partd / arith.partb, filled, when pack exists
 * @property {readonly { key: string, text: string }[]} notes  the hero note (note.mfp.hero,
 *                                     note.partd.hero, note.partb.hero(.zero)), then note.partd.full,
 *                                     and NOT_YOUR_PRICE as 'honesty.not_your_price'
 * @property {readonly { key: string, text: string }[]|null} compare_lines  a negotiated price only:
 *                                     mfpCompareLines() of its NDCs, so an alternate negotiated
 *                                     price says what the card's own would (stage 2 review F-D)
 */

function medicareSummary(kind, list, pack, ctx) {
  const refs = list.map((x) => x.c[kind]);
  const first = refs[0];
  const range = rangeOf(refs.map((r) => r.record));
  const rpack = referencePack(list, kind, pack);
  const qv = ctx.quantity.vars;
  const unit = range.units.length === 1 ? range.units[0] : null;
  const notes = [];
  let label = first.label;
  let labelUnit = null;
  let arith = null;
  if (kind === 'mfp') {
    notes.push(line('note.mfp.hero', say('note.mfp.hero'))); // facts: mfp-03, mfp-35
    if (!rpack.missing && qv) arith = say('arith.mfp', { qty: qv.qty, mfp_unit: workingText(kind, range, rpack), unit_word: ctx.unitWord });
  } else if (kind === 'part_d') {
    if (rpack.missing || !unit) labelUnit = say('label.partd.unit', { pd_year: ctx.years.pd_year });
    notes.push(line('note.partd.hero', say('note.partd.hero'))); // facts: pd-01, pd-02, pd-03
    const pd = list[0].row.part_d;
    const name = partDName(pd); // the brand row's own name, not its generic (fact pd-04)
    const full = name ? say('note.partd.full', { partd_name: name }) : '';
    notes.push(line('note.partd.full', full && full.length <= SLOTS['note.partd.full'].max ? full : say('note.partd.full.short'))); // facts: pd-01..04
    if (!rpack.missing && qv) arith = say('arith.partd', { qty: qv.qty, partd_unit: workingText(kind, range, rpack), unit_word: ctx.unitWord, pd_year: ctx.years.pd_year });
  } else {
    const coins = list.map((x) => x.row.part_b.coinsurance_pct).find((r) => usable(r, 'percent'));
    // facts: pb-01, pb-03 (the coinsurance share)
    notes.push(coins && coins.value > 0 ? line('note.partb.hero', say('note.partb.hero', { coins: formatDecimal(coins.value) })) : line('note.partb.hero.zero', say('note.partb.hero.zero')));
    if (!rpack.missing && qv && ctx.years.quarter) arith = say('arith.partb', { qty: qv.qty, partb_unit: workingText(kind, range, rpack), unit_word: ctx.unitWord, quarter: ctx.years.quarter });
  }
  notes.push(line('honesty.not_your_price', NOT_YOUR_PRICE));
  return Object.freeze({
    kind,
    label,
    label_unit: labelUnit,
    tense: first.tense,
    range,
    ndcs: Object.freeze(list.map((x) => x.ndc)),
    inputs: kind === 'part_b' ? inputDates(refs.flatMap((r) => r.inputs)) : null,
    quarter: kind === 'part_b' ? ctx.years.quarter || null : null,
    setting_notes: kind === 'part_b' ? Object.freeze(distinctSorted(refs.map((r) => r.setting_note))) : Object.freeze([]),
    pack: rpack,
    arith,
    notes: Object.freeze(notes),
    compare_lines: kind === 'mfp' ? Object.freeze(mfpCompareLines(list)) : null,
  });
}

// F3: what the card says about negotiated prices, for every product (MfpSummary).
function mfpSummary(perNdc, kind, ctx) {
  const n = perNdc.length;
  const st = perNdc.map((x) => x.c.status).filter(Boolean);
  const live = st.filter((s) => s.status === 'live');
  const k = live.length;
  const notes = [];
  let chip = null;
  const unitWord = ctx.unitWord;
  const qv = ctx.quantity.vars;
  const unitPrice = (e) => formatUnitPrice(e.unit_price.value, MFP_DP);
  // A future price, said the same way whatever its year, each naming itself ("Medicare's negotiated
  // price from 2028-01-01: ..."; decision 82), never as today's: the first after `date` is
  // note.mfp.next, each one after that note.mfp.later.
  const futureLine = (key, e) => line(key, say(key, { next_start: e.effective_date, next_unit: unitPrice(e), unit_word: unitWord, next_pack: formatMoney(roundMoney(multiplyMoney(e.unit_price.value, ctx.quantity.qty))), qty_phrase: qv.qty_phrase })); // facts: mfp-02, mfp-36, mfp-49
  let status = 'none';
  if (kind === 'mfp') {
    status = 'live';
    if (live.every((s) => s.ends)) {
      // The drug's last price, said with its own dates in any year (decision 82): the latest end
      // and the 1 January after it, so a drug whose 2027 price is its last says 2027-12-31 and 2028-01-01.
      const last = live.map((s) => s.price.end_date).sort(cmp).pop();
      const leave = live.map((s) => s.leaves).sort(cmp).pop();
      notes.push(line('note.mfp.ends', say('note.mfp.ends', { mfp_leave: leave, mfp_end: last }))); // facts: mfp-09, mfp-12, mfp-52
    } else {
      const lead = live.find((s) => s.next);
      if (lead && qv) lead.later.forEach((e, i) => notes.push(futureLine(i ? 'note.mfp.later' : 'note.mfp.next', e)));
    }
    if (perNdc.some((x) => !x.c.part_d.missing) && ctx.years.pd_year) {
      const start = live.map((s) => s.price.effective_date).sort(cmp)[0];
      notes.push(line('note.mfp.partd_moved', say('note.mfp.partd_moved', { pd_year: ctx.years.pd_year, mfp_start: start })));
    }
  } else if (k > 0) {
    status = 'partial';
    // "The other has none" when one NDC is left without (W22), "The others" otherwise.
    const key = `note.mfp.partial${kind ? '' : '.none'}${k > 1 ? '.many' : ''}${!kind && n - k === 1 ? '.other' : ''}`;
    notes.push(line(key, say(key, { k: formatCount(k), n: formatCount(n) })));
  } else {
    const lead = st.filter((s) => s.status === 'upcoming').sort((a, b) => cmp(a.next.effective_date, b.next.effective_date))[0];
    if (lead) {
      status = 'upcoming';
      const upcoming = lead.next;
      const v = { mfp_start: upcoming.effective_date, next_unit: unitPrice(upcoming), unit_word: unitWord, pd_year: ctx.years.pd_year || '' };
      const key = kind === 'part_d' ? 'note.mfp.upcoming' : kind === null ? 'note.mfp.upcoming.none' : null;
      if (key) {
        notes.push(line(key, say(key, v)));
        if (qv) lead.later.slice(1).forEach((e) => notes.push(futureLine('note.mfp.later', e)));
      }
    } else if (st.some((s) => s.status === 'unpriced')) {
      status = 'unpriced';
      const start = st.filter((s) => s.status === 'unpriced').flatMap((s) => s.mfp.prices.map((e) => e && e.effective_date)).filter(isIsoDate).sort(cmp)[0];
      notes.push(line('note.mfp.unpriced', say('note.mfp.unpriced', { mfp_start: start }))); // facts: mfp-13, mfp-14
    } else {
      const ended = st.filter((s) => s.status === 'ended').map((s) => s.price.end_date).sort(cmp);
      const left = st.filter((s) => s.status === 'left');
      if (ended.length) {
        status = 'ended';
        chip = say('chip.out_of_date.label');
        notes.push(line('fresh.mfp.ended', say('fresh.mfp.ended', { end: ended[ended.length - 1] })));
      } else if (left.length) {
        // A drug that left the program is not out of date: its last price ended on a 31 December
        // with none after it (decision 82). Said as such, with no chip.
        status = 'left';
        const last = left.map((s) => s.price.end_date).sort(cmp).pop();
        const leave = left.map((s) => s.leaves).sort(cmp).pop();
        notes.push(line('note.mfp.left', say('note.mfp.left', { mfp_leave: leave, mfp_end: last }))); // facts: mfp-09, mfp-12, mfp-52
      }
    }
  }
  return Object.freeze({
    status,
    date: ctx.date,
    live: k,
    ndcs: n,
    price: k ? rangeOf(live.map((s) => s.price.unit_price)) : null,
    next: live.map((s) => s.next).find(Boolean) || null,
    ends: k > 0 && live.every((s) => s.ends),
    chip,
    notes: Object.freeze(notes),
  });
}

/**
 * @typedef {object} CompareSummary
 * @property {'mfp'|'part_d'|'part_b'|null} kind
 * @property {'plain'|'extreme'|'name_wide'|'time_gap'|'mfp'|'none'|'placeholder'|'tiny'} form
 * @property {boolean} shown            a multiple is shown (plain or extreme only)
 * @property {object|null} multiple     Range of ratio records on the plain and extreme forms, and on
 *                                      name_wide and time_gap for Sources and method only (shown is
 *                                      false there: the card shows no multiple); else null
 * @property {string} hero              "13.1×" (formatSpreadMultiple; "a× to b×" across NDCs), or
 *                                      value.not_compared ("Not compared")
 * @property {string|null} words        "13.1 times" for screen readers and status text, or null
 * @property {string} label             label.compare ("How the two compare")
 * @property {string|null} headline     EXTREME_HEADLINE on the extreme form, compare.name_wide.headline
 *                                      (FX-05) or compare.time.headline (FX-04), else null
 * @property {NameWide} [name_wide]     on the name_wide form: the name's test (which rule, the medians)
 * @property {TimeGap} [time_gap]       on the time_gap form: the series that moved, its lowest and
 *                                      highest weekly values and their weeks (for the panel)
 * @property {readonly { key: string, text: string }[]} lines  in order: the sentence(s), then the
 *                                      years, few-claims, basis, shared, F2 (and rebates) or below lines
 */

/**
 * What the card says beside a negotiated price instead of a multiple (F3), for its NDCs that have
 * one in force: compare.mfp.none, then compare.mfp.below and its .why when NADAC is above the
 * negotiated price on any of them, and compare.mfp.ceiling when it is at or below it on any. The
 * card's own comparison and a negotiated price shown as an alternate (Part D's card with one NDC
 * under a negotiated price, the Prasco dapagliflozin case) both use it (stage 2 review F-D).
 * facts: mfp-35, mfp-36 (the refund to the pharmacy is off the invoice, so NADAC leaves it out: nadac-04).
 */
function mfpCompareLines(list) {
  const lines = [line('compare.mfp.none', say('compare.mfp.none'))];
  const above = list.some((x) => x.row.nadac.value > x.c.mfp.record.value);
  const atOrBelow = list.some((x) => x.row.nadac.value <= x.c.mfp.record.value);
  if (above) lines.push(line('compare.mfp.below', say('compare.mfp.below')), line('compare.mfp.below.why', say('compare.mfp.below.why')));
  if (atOrBelow) lines.push(line('compare.mfp.ceiling', say('compare.mfp.ceiling')));
  return lines;
}

function compareSummary(kind, perNdc, pack, ctx) {
  const notCompared = say('value.not_compared');
  const base = { kind, label: say('label.compare'), shown: false, multiple: null, hero: notCompared, words: null, headline: null, lead: null };
  const done = (form, lines, extra = {}) => Object.freeze({ ...base, form, lines: Object.freeze(lines), ...extra });
  // FX-01 on a placeholder: the section says why there is no comparison yet. Decision 86 moved the
  // line here from under the kicker, where it pushed the hero down. It ends "to compare", so it is
  // given only where the amount on the label would let the card compare: a Part D or Part B figure.
  // With no Medicare figure, or a negotiated price (never compared as a multiple), it would promise
  // a comparison that no amount brings, so those sections keep their own lines (decision 86).
  // At Medicaid's average fill (decision 94) the same: held until the reader sets the amount, with its own line.
  const held = ctx.quantity.held ? [line(ctx.quantity.held_key, ctx.quantity.held_line)] : [];
  if (kind === null) return done('none', [line('compare.none', say('compare.none'))]);
  if (kind === 'mfp') return done('mfp', mfpCompareLines(perNdc));
  if (ctx.quantity.held) return done(ctx.quantity.placeholder ? 'placeholder' : 'fill', held);
  if (!pack.missing && pack.max.value < 0.005) {
    return done('tiny', [line('qty.tiny', say('qty.tiny', { unit_word: ctx.unitWord, nadac_unit: formatUnitPrice(ctx.nadac.max.value) }))]);
  }
  const using = perNdc.filter((x) => x.spread && !x.spread.missing);
  if (!using.length) return done('none', [line('compare.none', say('compare.none'))], { reason: distinctSorted(perNdc.map((x) => x.spread && x.spread.reason)).join(' ') });
  const range = rangeOf(using.map((x) => x.spread.record));
  const lo = range.min.value;
  const hi = range.max.value;
  const extreme = range.records.some(isExtremeSpread);
  const row = using[0].row;
  const v = { kind, ...compareVars(row, ctx.unitWord), ...(ctx.years.pd_year ? { pd_year: ctx.years.pd_year } : {}), ...(ctx.years.quarter ? { quarter: ctx.years.quarter } : {}) };
  // Lead-caveat order (spec): extreme, then name-wide (FX-05), then time gap (FX-04), then plain.
  // Neither suppressed form shows a multiple: the hero says "Not compared" and the multiple stays
  // in Sources and method (`multiple`, with `shown` false).
  if (!extreme && kind === 'part_d') {
    // FX-05 then FX-04: no multiple on these cards. facts: pd-04, pd-14, pd-17 (one claims-weighted
    // average per Part D name across strengths and forms), nadac-25 (NADAC averages survey invoices)
    const flagged = using.map((x) => nameWide(x.row, ctx.context)).find((t) => t && t.flagged);
    if (flagged) {
      const nameLines = [];
      if (flagged.test === 'flip') nameLines.push(line('compare.name_wide.flip', say('compare.name_wide.flip')));
      else if (flagged.test === 'apart') nameLines.push(line('compare.name_wide.apart', say('compare.name_wide.apart', { name_lo: formatUnitPrice(flagged.lo), name_hi: formatUnitPrice(flagged.hi), unit_word: ctx.unitWord })));
      else nameLines.push(line('compare.name_wide.maker', say('compare.name_wide.maker', { pd_year: v.pd_year })));
      // The spec's order: the test's line, then compare.no_multiple, then the years (owner call 11).
      nameLines.push(line('compare.no_multiple', say('compare.no_multiple')));
      nameLines.push(line('compare.partd.years', say('compare.partd.years', { pd_year: v.pd_year, nadac_year: String(v.nadac_asof).slice(0, 4) })));
      const nwClaims = using.map((x) => x.row.part_d.claims).find((r) => r && Number.isFinite(r.value));
      if (nwClaims && nwClaims.value < FEW_CLAIMS) nameLines.push(line('compare.partd.few_claims', say('compare.partd.few_claims', { pd_year: v.pd_year, claims: formatCount(nwClaims.value) })));
      return done('name_wide', nameLines, { multiple: range, headline: say('compare.name_wide.headline', { partd_name: flagged.partd_name }), name_wide: flagged });
    }
    const gap = ctx.timeGap;
    if (gap) {
      // facts: nadac-14, nadac-28 (weekly files of one year), pd-15 (Part D's data year)
      // compare.time.body.one is the spec's variant when one NDC of several moved.
      const bodyKey = gap.one_ndc ? 'compare.time.body.one' : 'compare.time.body';
      const body = say(bodyKey, {
        span_start: gap.span_start || '',
        nadac_asof: v.nadac_asof,
        hist_lo: formatUnitPrice(gap.lo.value),
        hist_hi: formatUnitPrice(gap.hi.value),
        unit_word: ctx.unitWord,
        pd_year: v.pd_year,
      });
      return done('time_gap', [line(bodyKey, body)], { multiple: range, headline: say('compare.time.headline', { nadac_year: String(v.nadac_asof).slice(0, 4) }), time_gap: gap });
    }
  }
  const lines = [];
  if (extreme) {
    const end = hi >= EXTREME_HIGH ? hi : lo;
    lines.push(line(`compare.${kind === 'part_d' ? 'partd' : 'partb'}.extreme.${end >= EXTREME_HIGH ? 'high' : 'low'}`, describeSpread(end, v)));
  } else {
    const sentence = describeSpreadRange(lo, hi, v);
    const key = range.same || describeSpread(lo, v) === describeSpread(hi, v) ? spreadKey(kind, lo) : kind === 'part_d' ? 'compare.partd.plain.range' : 'compare.partb.range';
    lines.push(line(key, sentence));
  }
  if (kind === 'part_d') {
    // facts: pd-01, pd-02, pd-20 (a 2024 data year with fees and tax) against nadac-14
    lines.push(line('compare.partd.years', say('compare.partd.years', { pd_year: v.pd_year, nadac_year: String(v.nadac_asof).slice(0, 4) })));
    const claims = using.map((x) => x.row.part_d.claims).find((r) => r && Number.isFinite(r.value));
    if (claims && claims.value < FEW_CLAIMS) lines.push(line('compare.partd.few_claims', say('compare.partd.few_claims', { pd_year: v.pd_year, claims: formatCount(claims.value) })));
  } else {
    lines.push(line('compare.partb.basis', say('compare.partb.basis'))); // facts: pb-01, pb-02, pb-06, nadac-04
    const shared = new Map();
    for (const x of using) if (x.spread.labelers > 1 && !shared.has(x.row.part_b.hcpcs)) shared.set(x.row.part_b.hcpcs, x.spread.labelers);
    for (const [hcpcs, count] of shared) lines.push(line('compare.partb.shared', say('compare.partb.shared', { hcpcs, n_labelers: formatCount(count) }))); // facts: pb-16
  }
  if (hi >= 1.05) {
    if (kind === 'part_d') {
      lines.push(line('compare.f2', say('compare.f2'))); // F2; facts: pbm-01, pbm-02
      lines.push(line('compare.f2.rebates', say('compare.f2.rebates'))); // facts: pd-03
    } else {
      // Part B pays the provider: no plan or PBM in between (stage 2 review F-F). facts: pb-12
      lines.push(line('compare.f2.partb', say('compare.f2.partb')));
    }
  } else {
    lines.push(line('compare.below', say('compare.below')));
  }
  const one = range.same || formatSpreadMultiple(lo) === formatSpreadMultiple(hi);
  // N5 (decision 95): the lead caveats go extreme, name-wide (FX-05), time gap (FX-04), then this
  // one, then none. It leads a plain Part D comparison whose same-year multiple tells another story.
  const sy = ctx.sameYear;
  // Only over one multiple: a range is the NDCs' spread too, which one same-year figure does not show.
  const lead = one && !extreme && kind === 'part_d' && sy && !sy.missing && sameYearLeads(lo, hi, sy.record.value) ? line('same.lead', say('same.lead')) : null;
  return done(extreme ? 'extreme' : 'plain', lines, {
    lead,
    shown: true,
    multiple: range,
    hero: one ? formatSpreadMultiple(lo) : `${formatSpreadMultiple(lo)} to ${formatSpreadMultiple(hi)}`,
    words: one ? multipleWords(lo) : `${multipleNumber(lo)} to ${multipleWords(hi)}`,
    headline: extreme ? EXTREME_HEADLINE : null,
  });
}

/** The compare forms that show the same-year check (N5, decision 95). */
export const SAME_YEAR_FORMS = new Set(['plain', 'extreme', 'time_gap']);

function spreadKey(kind, r) {
  const d = kind === 'part_d';
  if (r >= 1.05) return d ? 'compare.partd.plain.more' : 'compare.partb.more';
  if (r >= 0.95) return d ? 'compare.partd.plain.about' : 'compare.partb.about';
  return d ? 'compare.partd.plain.less' : 'compare.partb.less';
}

const UNIT_LIST_WORDS = Object.freeze({ EA: 'each', ML: 'mL', GM: 'gram' });

// One row's Part D reason line: CMS's outlier flag, no per-unit figure or another unit on a joined
// row, else the builder's own code (partDUnmatchedLine); null when none fills. facts: od-05 (the
// per-unit column), pd-16 (a dosage unit); the outlier flag's definition has no fact yet (the
// wording spec's missing data, item 3), so its line says only that CMS flags it.
function partDLine(row, v) {
  const pd = row.part_d;
  if (!pd) return partDUnmatchedLine(row, v);
  if (pd.outlier === true) return reasonLine('reason.partd.outlier', v);
  if (!usable(pd.avg_per_unit, 'usd')) return reasonLine('reason.partd.no_value', v);
  const per = pd.avg_per_unit.per;
  if (per !== row.unit) return reasonLine('reason.partd.unit', { ...v, pd_unit_name: per ? UNIT_LIST_WORDS[per] || per : 'an unstated unit' });
  return null;
}

// FX-11: the one reason line under "We don't know yet" when a card has no Medicare figure. Part D
// is the figure a pharmacy drug would have, so its reason leads, except for a pen under a
// pump-insulin code, whose only Medicare link is that code (reason.partb.pen_insulin). With NDCs
// of different reasons, the card says the one most of them share (the first by NDC on a tie); the
// others are in each NDC's own details. reason.fallback only when no line fills (FX-11 counts them).
function medicareReason(perNdc, ctx) {
  const pen = perNdc.find((x) => x.c.part_b.reason_key === 'reason.partb.pen_insulin');
  if (pen) return line('reason.partb.pen_insulin', say('reason.partb.pen_insulin'));
  const v = { unit_word: ctx.unitWord, ...(ctx.years.pd_year ? { pd_year: ctx.years.pd_year } : {}), ...(ctx.years.quarter ? { quarter: ctx.years.quarter } : {}) };
  const own = perNdc.map((x) => partDLine(x.row, v)).filter(Boolean);
  if (own.length) {
    const tally = new Map();
    for (const l of own) tally.set(l.text, { l, n: ((tally.get(l.text) || {}).n || 0) + 1 });
    return [...tally.values()].reduce((best, t) => (t.n > best.n ? t : best)).l;
  }
  for (const x of perNdc) {
    const pbU = x.row.part_b_unmatched;
    if (pbU === 'ambiguous_crosswalk') return line('reason.partb.ambiguous', say('reason.partb.ambiguous'));
    if (x.row.part_b && x.row.part_b.package_unit !== x.row.unit) {
      // The sentence says "per"; a dosage written "PER 1000 UNITS" would say it twice.
      const r = reasonLine('reason.partb.unit', { ...v, billing_unit: String(x.row.part_b.hcpcs_dosage || 'billing unit').replace(/^per\s+/i, '') });
      if (r) return r;
    }
  }
  if (perNdc.every((x) => x.row.part_b_unmatched === 'not_in_crosswalk')) {
    const r = reasonLine('reason.partb.not_in_crosswalk', v);
    if (r) return r;
  }
  return line('reason.fallback', say('reason.fallback'));
}

/**
 * @typedef {object} QuantitySummary
 * @property {number|null} qty        the quantity the card is worked out for (null when none)
 * @property {'reader'|'package'|'rule30'|'placeholder'|null} start  how it was reached (QTY_STARTS)
 * @property {boolean} is_package     start === 'package': the amount is an FDA package reading the
 *                                    reader has not changed (qty.kicker.package; FX-01 (1))
 * @property {object|null} vars       qtyWords(): { qty, unit_word, unit_plural, qty_phrase }
 * @property {boolean} placeholder    a 1 nothing backs (FX-01): no multiple and no F4 figure
 * @property {string|null} placeholder_key   qty.placeholder or qty.placeholder.count
 * @property {string|null} placeholder_line
 * @property {string|null} kicker     qty.kicker.<start>, filled ("For 30 tablets, our starting number")
 * @property {{ key: string, text: string }|null} note  defaultQuantity().note while the start is unchanged
 */

/**
 * What a search result says of a product's price (FX-12, J11): the total the card opens with, for
 * the quantity it opens at ("$0.44 for 30 tablets"), then the per-unit prices in the card's unit
 * words ("NADAC $0.01451 per tablet"). The rows read only NADAC per unit in EA, ML or GM, which a
 * reader could not set against the card's total. The total is summarizeProduct()'s NADAC pack at
 * defaultQuantity(): the same unitTotal() records, so a result and its card cannot disagree. NDCs
 * priced per different units have no single total, so `pack` is null and only the prices show.
 * @param {object[]} rows linked rows of one product
 * @returns {{ pack: string|null, unit: string, state: string }} pack: result.pack filled, or null;
 *   unit: result.unit filled; state: the weakest state of what is shown
 */
export function startingPrice(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('startingPrice needs at least one row');
  const sorted = [...rows].sort((a, b) => cmp(a.ndc, b.ndc));
  const dq = defaultQuantity(sorted);
  const nadacs = sorted.map((r) => r.nadac);
  const groups = rangesByUnit(nadacs);
  const one = groups.length === 1;
  const words = (g) => (one ? dq.unit_words.word : unitWords(g.unit).word);
  const unitText = groups
    .map((g) => {
      const a = formatUnitPrice(g.range.min.value);
      const b = formatUnitPrice(g.range.max.value);
      return `${a === b ? a : `${a} to ${b}`} per ${words(g)}`;
    })
    .join('; ');
  const unit = say('result.unit', { nadac_units: unitText });
  const nadac = rangeOf(nadacs);
  if (!one || dq.qty === null || quantityProblem(dq.qty)) return Object.freeze({ pack: null, unit, state: nadac.state });
  const min = unitTotal(nadac.min, dq.qty);
  const max = unitTotal(nadac.max, dq.qty);
  const lo = formatMoney(min.value);
  const hi = formatMoney(max.value);
  const vars = qtyWords(dq.start, dq.qty, dq.unit_words, dq.start === 'package' ? dq.inner : null);
  // The card's pack chip: the totals' state when they agree, else the prices' weakest.
  const state = min.state === max.state ? min.state : nadac.state;
  return Object.freeze({ pack: say('result.pack', { nadac_pack: lo === hi ? lo : `${lo} – ${hi}`, qty_phrase: vars.qty_phrase }), unit, state });
}

/**
 * A search result's second line (N1, decision 84): the corresponding generic's figure CMS files on a
 * brand's own rows, at the quantity the card opens with, as the card's generic row gives it
 * ("Generic, a different product: $0.84 for 30 tablets"), or null when the card has no figure for a
 * generic (genericOnFile(): no filed value, a generic or a biologic row).
 * @param {object[]} rows linked rows of one product
 * @returns {{ text: string, state: string }|null}
 */
export function startingGeneric(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('startingGeneric needs at least one row');
  if (!rows.some((r) => r.generic_nadac)) return null;
  const dq = defaultQuantity([...rows].sort((a, b) => cmp(a.ndc, b.ndc)));
  // At Medicaid's average fill (decision 94) the generic's figure is per unit, as on the card.
  const usable = dq.start !== 'fill' && dq.qty !== null && !quantityProblem(dq.qty);
  const vars = usable ? qtyWords(dq.start, dq.qty, dq.unit_words, dq.start === 'package' ? dq.inner : null) : null;
  const g = genericOnFile(rows, usable ? dq.qty : undefined, { vars, words: dq.unit_words, placeholder: dq.held });
  if (!g || g.kind !== 'filed') return null;
  const text = g.pack.missing ? say('result.generic.unit', { generic_unit: g.amount }) : say('result.generic', { generic_pack: g.amount, qty_phrase: vars.qty_phrase });
  return Object.freeze({ text, state: g.state });
}

/**
 * The generic-gap multiple (RULES 'generic-gap', N1): a brand's lowest average invoice price per unit
 * over the highest NADAC CMS files on its rows for the corresponding generic. Both come from the
 * same NADAC file and are per the same unit, so it is derived, never estimated, when both are filed.
 * @param {object} brandRec the brand's lowest NADAC record
 * @param {object} genericRec the highest generic_nadac record on its rows
 * @returns {object|Missing} a derived ratio record
 */
export function genericGap(brandRec, genericRec) {
  assertRecord(brandRec, 'usd', 'genericGap brand record');
  assertRecord(genericRec, 'usd', 'genericGap generic record');
  if (brandRec.per !== genericRec.per) return missing(`The brand is priced per ${brandRec.per} and the generic per ${genericRec.per}, so they are not divided.`);
  const value = divideMoney(brandRec.value, genericRec.value, 10);
  if (!(value > 0)) return missing('The brand’s price is too small next to the generic’s to state as a multiple.');
  return deriveRecord({
    value,
    kind: 'ratio',
    rule: ruleFor('generic-gap'),
    inputs: [brandRec, genericRec],
    labels: ['the brand’s lowest average invoice price (NADAC)', 'the corresponding generic’s highest NADAC on the brand’s rows'],
    comparable: true,
    detail: `${formatUnitPrice(brandRec.value)} ÷ ${formatUnitPrice(genericRec.value)} = ${formatSpreadMultiple(value)}`,
  });
}

/**
 * The corresponding generic CMS files on a brand's own NADAC rows (N1, decision 84), the figure of the
 * generic row under a brand card's title. NADAC's column "Corresponding Generic Drug NADAC Per Unit"
 * is the row's generic_nadac, a filed record in the row's own unit (nadac-25).
 *
 * - null: no generic row. A product with any generic (G) row is a generic itself, or sold as one;
 *   and a product with any biologic (B-BIO) row never has the word generic written for it. Also
 *   null when every value on its rows breaks the record contract: such a record is never shown as a
 *   figure (Sources and method says it is not valid), and the row then claims nothing either way.
 * - { kind: 'none', as_of, text }: no row of it carries a value (generic.none).
 * - { kind: 'filed', … }: at least one row carries a valid one; invalid ones are left out. `range` is
 *   the Range of the filed values (more than
 *   one shows as a range); `pack` their totals for `qty` (unitTotal(), so they stay filed, decision
 *   17), or Missing when the quantity is unusable or the values are per different units; `amount`
 *   the totals ("$0.84") or the per-unit prices; `figure` the row's figure line (generic.figure or
 *   generic.figure.unit, under F1's label); `state` the chip. `lower_line` (generic.brand_lower)
 *   when the brand's highest NADAC is below the generic's lowest. `gap` the genericGap() record when
 *   the brand's lowest is above the generic's highest, per the same unit and on a quantity that is
 *   not a placeholder (owner call 14: no multiple on a placeholder), with `gap_line`, `gap_words`
 *   and `gap_inputs` (inputDates() of its two inputs); else null. `ask` is generic.ask. related.js genericOption() decides whether one
 *   product in the file is the generic (kind 'linked').
 * @param {object[]} rows linked rows of one product
 * @param {number|string} [qty]
 * @param {{ vars?: object, words?: { word: string }, placeholder?: boolean }} [opts] the card's
 *   qtyWords() for `qty`, its unitWords() and whether its quantity is a placeholder
 * @returns {object|null}
 */
export function genericOnFile(rows, qty, opts = {}) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('genericOnFile needs at least one row');
  if (rows.some((r) => r.rate_class === 'G' || r.rate_class === 'B-BIO')) return null;
  const o = opts || {};
  const sorted = [...rows].sort((a, b) => cmp(a.ndc, b.ndc));
  const asOf = sorted.map((r) => r.nadac && (r.nadac.as_of_date || r.nadac.effective_date)).filter(isIsoDate).sort(cmp).pop() || null;
  const listed = sorted.map((r) => r.generic_nadac).filter(Boolean);
  if (!listed.length) return Object.freeze({ kind: 'none', as_of: asOf, text: say('generic.none', { nadac_asof: asOf || 'this build' }) });
  const filed = listed.filter((rec) => usable(rec, 'usd'));
  if (!filed.length) return null;
  const range = rangeOf(filed);
  const unit = range.units.length === 1 ? range.units[0] : null;
  const words = o.words && typeof o.words.word === 'string' ? o.words : unitWords(unit);
  const vars = o.vars && typeof o.vars.qty_phrase === 'string' ? o.vars : null;
  const label = say('label.nadac');
  let pack;
  if (!unit) pack = missing(`The generic’s figures are per different units (${range.units.join(', ')}), so there is no single total.`);
  else if (qty === undefined || qty === null || qty === '' || !vars) pack = missing('No quantity entered.');
  else {
    const problem = quantityProblem(qty);
    pack = problem ? missing(problem) : Object.freeze({ qty: Number(decimalString(qty)), min: unitTotal(range.min, qty), max: unitTotal(range.max, qty), same: range.same });
  }
  let amount;
  let figure;
  let state;
  if (pack.missing) {
    // One range per unit, in the card's unit words ("$0.81234 per tablet"); "; " between units.
    const spanOf = (sub, word) => `${sub.same ? '' : `${formatUnitPrice(sub.min.value)} to `}${formatUnitPrice(sub.max.value)} per ${word}`;
    amount = unit ? spanOf(range, words.word) : range.units.map((u) => spanOf(rangeOf(filed.filter((r) => r.per === u)), unitWords(u).word)).join('; ');
    figure = say('generic.figure.unit', { nadac_label: label, generic_unit: amount });
    state = range.state;
  } else {
    const lo = formatMoney(pack.min.value);
    const hi = formatMoney(pack.max.value);
    amount = lo === hi ? lo : `${lo} – ${hi}`;
    figure = say('generic.figure', { nadac_label: label, generic_pack: amount, qty_phrase: vars.qty_phrase });
    state = pack.min.state === pack.max.state ? pack.min.state : range.state;
  }
  const brandRecs = sorted.map((r) => r.nadac).filter((r) => usable(r, 'usd'));
  const brand = brandRecs.length ? rangeOf(brandRecs) : null;
  const sameUnit = brand !== null && unit !== null && brand.units.length === 1 && brand.units[0] === unit;
  const brandLower = sameUnit && brand.max.value < range.min.value;
  let gap = null;
  if (sameUnit && !o.placeholder && brand.min.value > range.max.value) {
    const g = genericGap(brand.min, range.max);
    if (!g.missing) gap = g;
  }
  return Object.freeze({
    kind: 'filed',
    as_of: asOf,
    range,
    unit,
    pack,
    amount,
    figure,
    state,
    brand_lower: brandLower,
    lower_line: brandLower ? say('generic.brand_lower') : null,
    gap,
    gap_line: gap ? say('generic.gap', { multiple: multipleNumber(gap.value) }) : null,
    gap_words: gap ? multipleWords(gap.value) : null,
    gap_inputs: gap ? inputDates([{ label: 'NADAC', record: brand.min }, { label: 'Corresponding generic NADAC', record: range.max }]) : null,
    ask: say('generic.ask'),
  });
}

/**
 * Everything one product card needs, computed from the linked rows of one product (all rows
 * with the same `name`, e.g. product.rows from groupProducts() in search.js over
 * linkRows(doc)) and the quantity shown. DOM-free and pure; every number in it is a record or
 * a Range of records, so the card can show the state chip and provenance line for each.
 *
 * Returned object (frozen):
 * - name, unit ('EA'|'ML'|'GM' or null when the NDCs disagree), units, ndcs (sorted), otc,
 *   rate_classes, explanation_codes, names { proprietary, nonproprietary }
 * - date: the date the negotiated price was judged on (opts.date, else the NADAC file date)
 * - default_quantity: defaultQuantity(rows); unit_words: its unitWords()
 * - quantity: QuantitySummary of `qty` (start 'reader' when opts.set or when it differs from the
 *   default start; 'package' when it equals the FDA package reading)
 * - nadac: Range of the NADAC per-unit records (the average invoice price); nadac_by_unit:
 *   rangesByUnit(); generic_nadac: Range | null
 * - pack: Missing, or { qty, min, max, same, label (label.nadac), arith (arith.nadac or
 *   arith.nadac.range + arith.ndcs_differ), notes (note.nadac.hero, .full, .buyers) }
 * - medicaid_fee: medicaidFormula(pack, opts.fees, { placeholder }) (F4; replaces cost_plus):
 *   Missing without opts.fees or a pack total; held on a placeholder quantity
 * - reference: Missing, or MedicareSummary of the card's Medicare figure plus { without:
 *   [{ ndc, reason }], alternates: MedicareSummary[] (every other kind with a usable figure, for
 *   the panel: on a negotiated-price card Part D's figure moves here), alternate: the Part B
 *   alternate when the card's figure is Part D (else null) }. The kind is 'mfp' only when every
 *   NDC has a negotiated price in force on `date`; else 'part_d' when any NDC has a usable Part D
 *   figure; else 'part_b'.
 * - mfp: { status: 'live'|'partial'|'upcoming'|'unpriced'|'left'|'ended'|'none', date, live, ndcs,
 *   price (Range or null), next, ends, chip (null or 'out of date'), notes [{ key, text }] }:
 *   note.mfp.next (the first future price) and note.mfp.later (each one after it, such as a 2028
 *   price after the 2027 one) / .ends / .partd_moved, note.mfp.partial(.none)(.many),
 *   note.mfp.upcoming(.none) with note.mfp.later, note.mfp.unpriced, note.mfp.left (a drug that
 *   left the program: no chip), fresh.mfp.ended
 * - compare: CompareSummary ("How the two compare")
 * - spread: Missing, or { kind, tense, range, state, extreme, headline, sentence, suppressed,
 *   name_outliers, inputs } over the NDCs with a comparison (never against a negotiated price);
 *   suppressed is 'name_wide' or 'time_gap' (FX-05, FX-04) when the card shows no multiple, and
 *   then sentence and headline are the card's, never the plain sentence. On a placeholder
 *   quantity or a pack total under a cent (compare.form 'placeholder' or 'tiny'; FX-01, owner
 *   call 14) it is Missing: { missing: true, reason: the card's line, suppressed: the form }, and
 *   so are per_ndc[].spread and per_ndc[].alternate_spread: no multiple is shown anywhere
 * - medicare_reason: null, or { key, text }: the one reason.* line when there is no Medicare
 *   figure (FX-11)
 * - same_year: N5 (decision 95), on the compare forms plain, extreme and time_gap of a Part D
 *   card: SameYear (sameYearOf), or Missing with a code ("We don't know yet" and why); null on
 *   every other card and when the data has no same-year file. compare.lead is same.lead's line
 *   when it leads a plain comparison (sameYearLeads), else null
 * - since_january: N5, the product's NADAC in the year's first weekly file and today for the
 *   amount shown (sinceJanuaryOf), or null
 * - coinsurance: Range of Part B coinsurance records or null
 * - freshness_inputs: [{ source: 'nadac'|'partd'|'asp_limits'|'asp_crosswalk'|'mfp', record }],
 *   one per distinct date freshness() measures from
 * - per_ndc: [{ ndc, row, nadac, generic_nadac, reference (referencePrice on `date`), mfp
 *   (mfpStatus), spread (against the card's kind of figure), alternate_spread, coinsurance }]
 * - counts: { rows, with_identity, with_part_b, with_part_d, with_mfp, with_reference,
 *   with_spread, carried_forward, part_d_outliers, part_d_outlier_flag_blank }
 *
 * Any figure may be Missing ({ missing: true, reason }): show value.unknown ("We don't know yet")
 * and the reason, never a zero. Show NOT_YOUR_PRICE (words.js) next to every Medicare figure.
 * Throws if rows is empty, mixes product names, or holds unlinked rows.
 * @param {object[]} rows linked rows sharing one name
 * @param {number|string} [qty]
 * @param {{ partDContext?: Map, date?: string, fees?: object, set?: boolean, sources?: object }} [opts]
 *   partDContext: partDNameContext(all linked rows); date: YYYY-MM-DD for the negotiated price
 *   (today on the card; omit on static pages to use the NADAC file date); fees: data/drugs.json →
 *   medicaid_dispensing_fees; set: the reader set the quantity; sources: data/drugs.json → sources;
 *   fillStart: false for a card that never starts at Medicaid's average fill (the static pages)
 * @returns {object}
 */
export function summarizeProduct(rows, qty, opts = {}) {
  const o = opts || {};
  const context = o.partDContext;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('summarizeProduct needs at least one row');
  const names = distinctSorted(rows.map((r) => r.name));
  if (names.length !== 1) throw new Error(`summarizeProduct needs rows of one product, got ${names.length} names`);
  rows.forEach(assertLinked);
  const sorted = [...rows].sort((a, b) => cmp(a.ndc, b.ndc));
  const units = distinctSorted(sorted.map((r) => r.unit));
  const nadacDate = sorted.map((r) => r.nadac && (r.nadac.as_of_date || r.nadac.effective_date)).filter(isIsoDate).sort(cmp).pop();
  const date = o.date || nadacDate;
  if (o.date !== undefined && !isIsoDate(o.date)) throw new RangeError(`summarizeProduct: opts.date must be YYYY-MM-DD, got ${JSON.stringify(o.date)}`);
  const dq = defaultQuantity(sorted, { fill: o.fillStart !== false });
  const words = dq.unit_words;
  const unitWord = words.word;

  const nadac = rangeOf(sorted.map((r) => r.nadac));
  const generics = sorted.map((r) => r.generic_nadac).filter(Boolean);

  // The quantity and how it was reached (FX-01, FX-02).
  let quantity = Object.freeze({ qty: null, start: null, is_package: false, vars: null, placeholder: false, held: false, held_key: null, held_line: null, placeholder_key: null, placeholder_line: null, kicker: null, note: null });
  let pack;
  if (qty === undefined || qty === null || qty === '') {
    pack = missing('No quantity entered.');
  } else {
    const problem = quantityProblem(qty);
    if (problem) {
      pack = missing(problem);
    } else {
      const q = Number(decimalString(qty));
      const start = !o.set && q === dq.qty ? dq.start : dq.package_qty !== null && q === dq.package_qty ? 'package' : 'reader';
      const inner = start === 'package' ? dq.inner : null;
      const vars = qtyWords(start, q, words, inner);
      const placeholder = start === 'placeholder';
      // Held (no multiple, no F4 estimate, no paid difference or ladder) on a placeholder and at
      // Medicaid's average fill (decision 94), until the reader sets the amount.
      const held = placeholder || start === 'fill';
      quantity = Object.freeze({
        qty: q,
        start,
        is_package: start === 'package',
        vars,
        placeholder,
        held,
        held_key: placeholder ? dq.placeholder_key : held ? 'qty.fill.held' : null,
        held_line: placeholder ? dq.placeholder_line : held ? say('qty.fill.held') : null,
        placeholder_key: placeholder ? dq.placeholder_key : null,
        placeholder_line: placeholder ? dq.placeholder_line : null,
        kicker: inner ? say('qty.kicker.package.inner', { ...vars, inner_word: inner.word }) : say(`qty.kicker.${start}`, vars),
        note: start === dq.start ? dq.note : null,
      });
      if (nadac.units.length > 1) {
        pack = missing(`These NDCs are priced per different units (${nadac.units.join(', ')}), so there is no single pack total for a quantity of ${decimalString(qty)}; see the price for each NDC.`);
      } else {
        const sameUnit = nadac.same;
        const nadacArith = sameUnit
          ? say('arith.nadac', { qty: vars.qty, nadac_unit: formatUnitPrice(nadac.min.value), unit_word: unitWord })
          : `${say('arith.nadac.range', { qty: vars.qty, nadac_lo: formatUnitPrice(nadac.min.value), nadac_hi: formatUnitPrice(nadac.max.value), unit_word: unitWord })} ${say('arith.ndcs_differ', { n: formatCount(sorted.length) })}`;
        pack = Object.freeze({
          qty: q,
          min: unitTotal(nadac.min, qty),
          max: unitTotal(nadac.max, qty),
          same: sameUnit,
          label: say('label.nadac'),
          arith: nadacArith,
          // facts: nadac-25, nadac-01, nadac-04, nadac-05
          notes: Object.freeze([line('note.nadac.hero', say('note.nadac.hero')), line('note.nadac.full', say('note.nadac.full')), line('note.nadac.buyers', say('note.nadac.buyers'))]),
        });
      }
    }
  }

  const years = productYears(sorted.map((row) => ({ row })), o.sources);
  const perNdc0 = sorted.map((row) => ({ ndc: row.ndc, row, c: medicareCandidates(row, date, { unit_word: unitWord, ...years }) }));
  const n = perNdc0.length;
  const k = perNdc0.filter((x) => !x.c.mfp.missing).length;
  const kind = k === n ? 'mfp' : perNdc0.some((x) => !x.c.part_d.missing) ? 'part_d' : perNdc0.some((x) => !x.c.part_b.missing) ? 'part_b' : null;
  const perNdc = perNdc0.map((x) => {
    const reference = referenceFrom(x.c);
    const cardRef = kind ? x.c[kind] : reference;
    const spreadOf = kind === 'mfp' ? missing(say('compare.mfp.none'), { negotiated: true }) : spreadFromReference(x.row, cardRef, context, unitWord);
    return Object.freeze({
      ndc: x.ndc,
      row: x.row,
      c: x.c,
      nadac: x.row.nadac,
      generic_nadac: x.row.generic_nadac || null,
      reference,
      mfp: x.c.status,
      spread: spreadOf,
      alternate_spread: kind === 'part_d' && !x.c.part_d.missing && !x.c.part_b.missing ? spreadFromReference(x.row, x.c.part_b, context, unitWord) : null,
      coinsurance: partBCoinsurance(x.row),
    });
  });
  const ctx = { quantity, unitWord, years, date, nadac, context, timeGap: kind === 'part_d' ? timeGap(sorted, o.sources) : null };
  // N5 (decision 95): the same-year check, before the comparison, which may lead with it.
  ctx.sameYear = sameYearOf(perNdc, kind, ctx, o.sources);

  let reference;
  let spreadSummary;
  if (kind === null) {
    const reasons = distinctSorted(perNdc.map((x) => x.reference.reason));
    reference = missing(reasons.join(' '));
    spreadSummary = missing(reasons.join(' '));
  } else {
    const using = perNdc.filter((x) => !x.c[kind].missing);
    const other = perNdc.filter((x) => x.c[kind].missing);
    const main = medicareSummary(kind, using, pack, ctx);
    const kindName = { mfp: 'negotiated price', part_d: 'Part D', part_b: 'Part B' };
    const alternates = ['mfp', 'part_d', 'part_b']
      .filter((k2) => k2 !== kind && perNdc.some((x) => !x.c[k2].missing))
      .map((k2) => medicareSummary(k2, perNdc.filter((x) => !x.c[k2].missing), pack, ctx));
    reference = Object.freeze({
      ...main,
      without: Object.freeze(
        other.map((x) =>
          Object.freeze({
            ndc: x.ndc,
            reason: x.reference.missing
              ? x.reference.reason
              : `This NDC has only a ${kindName[x.reference.kind]} figure, which is not mixed with the ${kindName[kind]} figures of the other NDCs; see this NDC’s own details.`,
          }),
        ),
      ),
      alternates: Object.freeze(alternates),
      alternate: kind === 'part_d' ? alternates.find((a) => a.kind === 'part_b') || null : null,
    });
    if (kind === 'mfp') {
      spreadSummary = missing(say('compare.mfp.none'), { negotiated: true });
    } else {
      const spreads = using.map((x) => x.spread).filter((s) => !s.missing);
      if (spreads.length === 0) {
        spreadSummary = missing(distinctSorted(using.map((x) => x.spread.reason)).join(' '));
      } else {
        const range = rangeOf(spreads.map((s) => s.record));
        const extreme = range.records.some(isExtremeSpread);
        const v = { kind, ...compareVars(using[0].row, unitWord), ...(years.pd_year ? { pd_year: years.pd_year } : {}), ...(years.quarter ? { quarter: years.quarter } : {}) };
        spreadSummary = Object.freeze({
          kind,
          tense: main.tense,
          range,
          state: range.state,
          extreme,
          headline: extreme ? EXTREME_HEADLINE : null,
          sentence: extreme ? describeSpread(range.max.value >= EXTREME_HIGH ? range.max.value : range.min.value, v) : describeSpreadRange(range.min, range.max, v),
          name_outliers: Object.freeze(distinctSorted(spreads.map((s) => s.name_outlier).filter(Boolean))),
          inputs: inputDates(spreads.flatMap((s) => s.inputs)),
        });
      }
    }
  }

  const coins = perNdc.map((x) => x.coinsurance).filter((c) => !c.missing);

  // One entry per date freshness() would measure from. NADAC rows of one week share the file's
  // as-of date but often differ in effective_date; keying on effective_date listed the same
  // NADAC line once per effective date.
  const fresh = new Map();
  const addFresh = (source, record) => {
    if (!record) return;
    const info = SOURCE_INFO[source];
    const basis = info && info.age_from === 'as_of_date' ? (isIsoDate(record.as_of_date) ? record.as_of_date : `effective ${record.effective_date}`) : record.period;
    const key = [source, basis, record.retrieved_date, record.source_file].join('|');
    if (!fresh.has(key)) fresh.set(key, Object.freeze({ source, record }));
  };
  for (const x of perNdc) {
    const row = x.row;
    addFresh('nadac', row.nadac);
    if (row.part_d) addFresh('partd', row.part_d.avg_per_unit);
    if (row.part_b) {
      addFresh('asp_limits', row.part_b.payment_limit);
      addFresh('asp_crosswalk', row.part_b.bill_units_per_package);
    }
    if (!x.c.mfp.missing) addFresh('mfp', x.c.mfp.record);
  }

  // FX-05 and FX-04 replace the plain sentence everywhere, so `spread` never carries it for those
  // cards: its sentence and headline are the card's, and `suppressed` names the form.
  const compare = compareSummary(kind, perNdc, pack, ctx);
  // FX-01 (3), (6) and owner call 14: on a placeholder quantity, or a total under a cent, no
  // multiple at all, not even the per-unit one, so `spread` and each NDC's own spreads are Missing
  // with the card's line (counts.with_spread still counts the NDCs that have one).
  const withheld = compare.form === 'placeholder' || compare.form === 'fill' || compare.form === 'tiny';
  // N5: the same-year check shows where the card compares or says the gap is time; never on a
  // name-wide average, a held or tiny card, a negotiated price or Part B (decision 95).
  const sameYear = SAME_YEAR_FORMS.has(compare.form) ? ctx.sameYear : null;
  const hold = (s) => (s && !s.missing ? missing(compare.lines[0].text, { suppressed: compare.form }) : s);
  const perNdcOut = withheld ? perNdc.map((x) => Object.freeze({ ...x, spread: hold(x.spread), alternate_spread: hold(x.alternate_spread) })) : perNdc;
  if (!spreadSummary.missing && withheld) {
    spreadSummary = hold(spreadSummary);
  } else if (!spreadSummary.missing) {
    const suppressed = compare.form === 'name_wide' || compare.form === 'time_gap' ? compare.form : null;
    spreadSummary = Object.freeze({ ...spreadSummary, suppressed, ...(suppressed ? { sentence: compare.lines[0].text, headline: compare.headline } : {}) });
  }

  return Object.freeze({
    name: names[0],
    unit: units.length === 1 ? units[0] : null,
    units: Object.freeze(units),
    ndcs: Object.freeze(sorted.map((r) => r.ndc)),
    otc: sorted.every((r) => r.otc === true) ? true : sorted.every((r) => r.otc === false) ? false : null,
    rate_classes: Object.freeze(distinctSorted(sorted.map((r) => r.rate_class))),
    explanation_codes: Object.freeze(distinctSorted(sorted.flatMap((r) => r.explanation_codes || []))),
    names: Object.freeze({
      proprietary: Object.freeze(distinctSorted(sorted.map((r) => r.identity && r.identity.proprietary_name))),
      nonproprietary: Object.freeze(distinctSorted(sorted.map((r) => r.identity && r.identity.nonproprietary_name))),
    }),
    date,
    default_quantity: dq,
    unit_words: words,
    quantity,
    nadac,
    nadac_by_unit: rangesByUnit(sorted.map((r) => r.nadac)),
    generic_nadac: generics.length ? rangeOf(generics) : null,
    pack,
    medicaid_fee: o.fees ? medicaidFormula(pack, o.fees, { placeholder: quantity.held, otc: sorted.some((r) => r.otc === true) }) : missing('No state fee table was given.'),
    reference,
    mfp: mfpSummary(perNdc, kind, ctx),
    compare,
    spread: spreadSummary,
    medicare_reason: kind === null ? medicareReason(perNdc, ctx) : null,
    // N7 (decision 92): the name's Part D total, or null; never in a pack, a unit or a multiple.
    partd_total: o.totals ? partDTotal(sorted, o.totals) : null,
    // N5 (decision 95): the same-year check and the since-January line.
    same_year: sameYear,
    since_january: sinceJanuaryOf(sorted, o.sources, nadac, pack, quantity, unitWord),
    coinsurance: coins.length ? rangeOf(coins) : null,
    freshness_inputs: Object.freeze([...fresh.values()]),
    per_ndc: Object.freeze(perNdcOut),
    counts: Object.freeze({
      rows: sorted.length,
      with_identity: sorted.filter((r) => r.identity).length,
      with_part_b: sorted.filter((r) => r.part_b).length,
      with_part_d: sorted.filter((r) => r.part_d).length,
      with_mfp: k,
      with_reference: perNdc.filter((x) => !x.reference.missing).length,
      with_spread: perNdc.filter((x) => !x.spread.missing).length,
      carried_forward: sorted.filter((r) => r.carried_forward).length,
      part_d_outliers: sorted.filter((r) => r.part_d && r.part_d.outlier === true).length,
      part_d_outlier_flag_blank: sorted.filter((r) => r.part_d && r.part_d.outlier === null).length,
    }),
  });
}
