// What to ask at the counter (N2, decision 85): the questions a card or a drug page offers for
// one product at its quantity, and the text "Copy these questions" puts on the clipboard. DOM-free
// and pure: the card (src/app/app.js) and the drug pages (src/build/drugpage.js) render the same
// list. Every word is a slot in words.js.
//
// The questions never say a price is wrong or that a pharmacy must do something: they ask. The
// partial-fill question asks whether the pharmacy does one at all (decision 85). The 2018 laws on
// pharmacists telling patients about a lower cash price are not cited: their text was not read
// at congress.gov for this stage (decision 85). The reader's own amount is never in the copied
// text.

import { say } from './words.js';
import { formatUnitPrice } from './money.js';

const line = (key, text) => Object.freeze({ key, text });

/**
 * The quantity's phrase when the card has a total for it ("30 tablets"), else null (none, or a
 * quantity the reader has not set: a placeholder, or Medicaid's average fill, decision 94).
 */
function qtyPhrase(s) {
  const q = s.quantity;
  if (!q || q.held || !q.vars || !s.pack || s.pack.missing) return null;
  return q.vars.qty_phrase;
}

/** The latest NADAC file date among the product's records ("2026-12-02"), or '' when none says. */
export function nadacFileDate(s) {
  const recs = (s.nadac && s.nadac.records) || [];
  const dates = recs.map((r) => r.as_of_date || r.effective_date).filter((d) => typeof d === 'string' && d);
  return dates.sort().at(-1) || '';
}

/**
 * The questions for one card, in a fixed order (decision 85):
 *  1. the cash price for the amount (n2.q.cash), or for the amount prescribed on a placeholder;
 *  2. the generic, when the card's generic row has CMS's figure: by name when the row links it
 *     (n2.q.generic.linked, with generic.ask), else n2.q.generic;
 *  3. which NDC, when the NDCs' prices differ in one unit (n2.q.ndc);
 *  4. a partial fill, for a counted tablet or capsule at a known amount (n2.q.partial), asked as
 *     "do you", since not every pharmacy does one;
 *  5. how much is in the package, for a product priced per mL or gram (n2.q.amount.qty);
 *  6. the shelf price, for a product sold over the counter (n2.q.otc);
 *  7. the reader's Medicare share, by the card's Medicare figure: n2.q.partd.average,
 *     n2.q.negotiated or n2.q.partb; none without a Medicare figure;
 *  8. the insulin limit, for an insulin (opts.insulin: help.js isInsulin);
 *  9. the Medicare Prescription Payment Plan, on a Part D or negotiated-price card.
 * @param {object} s summarizeProduct() of the card
 * @param {object|null} generic genericOption() for the card's quantity, or null
 * @param {{ insulin?: boolean }} [opts]
 * @returns {readonly { key: string, text: string }[]}
 */
export function counterQuestions(s, generic, opts = {}) {
  if (!s || !s.quantity || !s.nadac) throw new TypeError('counterQuestions needs summarizeProduct() of the card');
  const out = [];
  const phrase = qtyPhrase(s);
  out.push(phrase ? line('n2.q.cash', say('n2.q.cash', { qty_phrase: phrase })) : line('n2.q.cash.placeholder', say('n2.q.cash.placeholder')));
  const g = generic || null;
  if (g && g.kind === 'linked') out.push(line('n2.q.generic.linked', `${say('n2.q.generic.linked', { generic_name: g.sibling.name })} ${say('generic.ask')}`));
  else if (g && g.kind === 'filed') out.push(line('n2.q.generic', say('n2.q.generic')));
  const n = s.nadac;
  if (!n.same && n.units && n.units.length === 1 && s.unit_words) {
    const lo = formatUnitPrice(n.min.value);
    const hi = formatUnitPrice(n.max.value);
    if (lo !== hi) out.push(line('n2.q.ndc', say('n2.q.ndc', { nadac_unit_lo: lo, nadac_unit_hi: hi, unit_word: s.unit_words.word })));
  }
  const dq = s.default_quantity;
  if (phrase && dq && dq.form && dq.form.oral_solid === true) out.push(line('n2.q.partial', say('n2.q.partial')));
  if (s.unit === 'ML' || s.unit === 'GM') out.push(phrase ? line('n2.q.amount.qty', say('n2.q.amount.qty', { qty_phrase: phrase })) : line('n2.q.amount', say('n2.q.amount')));
  if (s.otc === true) out.push(line('n2.q.otc', say('n2.q.otc')));
  const ref = s.reference;
  const kind = ref && !ref.missing ? ref.kind : null;
  if (kind === 'part_d') out.push(line('n2.q.partd.average', say('n2.q.partd.average')));
  else if (kind === 'mfp') {
    const year = String((ref.range && ref.range.min && ref.range.min.effective_date) || '').slice(0, 4);
    out.push(/^\d{4}$/.test(year) ? line('n2.q.negotiated', say('n2.q.negotiated', { mfp_year: year })) : line('n2.q.partd', say('n2.q.partd')));
  } else if (kind === 'part_b') out.push(line('n2.q.partb', say('n2.q.partb')));
  if (opts && opts.insulin) out.push(line('n2.q.insulin', say('n2.q.insulin')));
  if (kind === 'part_d' || kind === 'mfp') out.push(line('n2.q.payment_plan', say('n2.q.payment_plan')));
  return Object.freeze(out);
}

/**
 * "What to ask" for one card: the context line (n2.context), the questions, the not-advice line,
 * and the copied text: the product's name, the quantity, the questions numbered, the not-advice
 * line and the NADAC file's date. Never the reader's amount: no argument carries it.
 * @param {object} s summarizeProduct() of the card
 * @param {object|null} generic genericOption() for the card's quantity, or null
 * @param {{ insulin?: boolean }} [opts]
 * @returns {{ heading: string, context: object, questions: readonly object[], not_advice: object, copy: string }}
 */
export function askAtCounter(s, generic, opts = {}) {
  const questions = counterQuestions(s, generic, opts);
  const phrase = qtyPhrase(s);
  const asof = nadacFileDate(s);
  const head = phrase ? say('n2.copy.head', { name: s.name, qty_phrase: phrase, nadac_asof: asof }) : say('n2.copy.head.noqty', { name: s.name, nadac_asof: asof });
  const notAdvice = line('n2.not_advice', say('n2.not_advice'));
  const copy = [head, '', ...questions.map((q, i) => `${i + 1}. ${q.text}`), '', notAdvice.text].join('\n');
  return Object.freeze({
    heading: say('n2.heading'),
    context: line('n2.context', say('n2.context')),
    questions,
    not_advice: notAdvice,
    copy,
  });
}
