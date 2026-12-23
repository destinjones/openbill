// Every reader-facing label and sentence OpenBill shows, by slot key, with a small template
// filler. The app, the static drug pages, the OG images, the press page, the reveal clip and
// methodology.html all take their words from here, so a sentence changes in one place and a test
// (tests/words.test.js) holds every slot to its cap, to the banned phrases and to "Medicare's
// price is not your price." wherever a Medicare figure shows.
//
// The texts are the stage 2 wording spec, implemented exactly. A few variants the spec gives
// inside a slot's conditions (a singular, a range form, the form without a Part D figure) are
// slots of their own here; their comments say "variant" and which slot they belong to.
//
// SLOTS[key] is { text, max, medicare }:
// - text: the template. {name} placeholders are filled by fill() or say(). " | " separates
//   alternatives or list items and " || " table rows (choices(), tableRows()). <strong>…</strong>
//   marks bold runs (strongParts()); a renderer esc()s each run.
// - max: the most characters (code points) the filled text may have, for each " | " alternative;
//   null when the slot is a long text with no cap.
// - medicare: true when the slot shows a Medicare figure; its own text then carries
//   NOT_YOUR_PRICE.
// The comment above each slot names the fixes it implements and the facts (facts-plus.json ids)
// behind every factual sentence in it.
//
// Conventions the fillers follow: money totals to the cent, half up (formatMoney); NADAC per
// unit to 5 decimals and the negotiated price per unit to 6, as CMS files them; differences from
// unrounded totals. Dates are ISO (2026-11-04) except the Part B quarter, "Oct 1 to Dec 31, 2026"
// (quarterText). A multiple is "13.1×" only as a hero value and in mono arithmetic; sentences and
// screen-reader text say "13.1 times" ({multiple} is the bare number before " times").
// {qty_phrase} is qtyWords().qty_phrase: "the 60 tablets you set" | "1 package (8 tablets)" |
// "30 tablets" | "1 mL" | "Medicaid's average fill of 11.6 grams"; never "this pack".

import { formatCount, formatDecimal, roundHalfUp } from './money.js';
import { parsePeriod } from './dates.js';

const M = true;

function slot(text, max, medicare) {
  return Object.freeze({ text, max, medicare: medicare === M });
}

/** The honesty line every screen that shows a Medicare figure carries (HONESTY 'not-your-price'). */
export const NOT_YOUR_PRICE = "Medicare's price is not your price.";

/**
 * What happens to the amount a reader types, said the same way on the card (paid.hint), in the
 * rule and on methodology.html. The amount rides in the address after # (history.replaceState),
 * so the browser's own history keeps it; OpenBill itself never sends or saves it. Unchanged by
 * the stage 2 spec (curly apostrophes kept).
 */
export const PAID_PRIVACY =
  'OpenBill never sends or saves it; it is kept in this page’s address after the #, so your browser’s history keeps it like any other page you visit.';

/**
 * Every slot, by key (see the head of this file). Frozen.
 * @type {Readonly<Record<string, Readonly<{ text: string, max: number|null, medicare: boolean }>>>}
 */
export const SLOTS = Object.freeze({

  // Card: labels, values and chips
  // F1; facts: nadac-25, nadac-01, nadac-04, nadac-05
  "label.nadac": slot("Average invoice price (NADAC)", 34),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-15, pd-20
  "label.partd": slot("Medicare Part D gross cost, {pd_year}", 34),
  // FX-06; facts: pd-14, pd-20
  "label.partd.unit": slot("Part D gross cost per unit, {pd_year}", 34),
  // N7 (decision 92): the name's Part D total for the data year; facts: pd-01, pd-02, pd-03, pd-15
  "label.partd.total": slot("Medicare Part D total cost, {pd_year}", 34),
  // FX-06; facts: pb-01, pb-11, pb-12, pb-16, pb-17
  "label.partb": slot("Medicare Part B payment limit", 34),
  // F3; facts: mfp-02, mfp-33, mfp-35, mfp-28, mfp-38
  "label.mfp": slot("Medicare negotiated price, {mfp_year}", 34),
  // F4; facts: mcd-20, mcd-25
  "label.f4": slot("NADAC + median Medicaid fee", 34),
  // FX-11; facts: none (no factual claim)
  "label.medicare_missing": slot("Medicare figure", 34),
  // FX-11; facts: none (no factual claim)
  "value.unknown": slot("We don't know yet", 34),
  // FX-06; facts: none (no factual claim)
  "label.compare": slot("How the two compare", 34),
  // FX-01, FX-04, FX-05, F3; facts: none (no factual claim)
  "value.not_compared": slot("Not compared", 34),
  // FX-12; facts: none (no factual claim)
  "tag.example": slot("Example", 34),
  // FX-12; facts: none (no factual claim)
  "card.subtitle": slot("{n_ndc} package codes (NDCs) · priced per {unit_word}", 60),
  // variant: card.subtitle's singular; facts: none (no factual claim)
  "card.subtitle.one": slot("1 package code (NDC) · priced per {unit_word}", 60),
  // FX-12, FX-11; facts: none (no factual claim)
  "card.coverage": slot("{n_with} of this product's {n_ndc} package codes have this Medicare figure. The others' reasons are in Sources and method.", 140),
  // variant: card.coverage when n_with is 1; facts: none (no factual claim)
  "card.coverage.one": slot("{n_with} of this product's {n_ndc} package codes has this Medicare figure. The others' reasons are in Sources and method.", 140),
  // variant: card.coverage when one package code is without (W22); facts: none (no factual claim)
  "card.coverage.other": slot("{n_with} of this product's {n_ndc} package codes have this Medicare figure. The other's reason is in Sources and method.", 140),
  // variant: card.coverage.one when one package code is without (1 of 2; W22); facts: none (no factual claim)
  "card.coverage.one.other": slot("{n_with} of this product's {n_ndc} package codes has this Medicare figure. The other's reason is in Sources and method.", 140),
  // FX-12; facts: none (no factual claim)
  "chip.filed": slot("Filed: copied from a government file.", 80),
  // FX-12; facts: none (no factual claim)
  "chip.published": slot("Published: from a rate a payer or provider posts.", 80),
  // FX-12; facts: none (no factual claim)
  "chip.derived": slot("Derived: worked out from filed figures by a fixed rule.", 80),
  // FX-12; facts: none (no factual claim)
  "chip.estimated": slot("Estimated: our own estimate, with the reason written down.", 80),
  // FX-12; facts: none (no factual claim)
  "chip.yours": slot("Your number: the amount you typed. OpenBill never sends or saves it.", 80),
  // FX-03; facts: none (no factual claim)
  "chip.stale": slot("Stale: older than its source's usual update, so it may have changed.", 80),
  // FX-03; facts: nadac-31
  "chip.out_of_date.label": slot("out of date", 34),
  // FX-03; facts: nadac-31
  "chip.out_of_date": slot("Out of date: very old for its source. Do not rely on it.", 80),
  // house; facts: pd-02, pb-16, mfp-16
  "honesty.not_your_price": slot("Medicare's price is not your price.", 40),

  // Card: figure notes and arithmetic
  // FX-12; facts: none (no factual claim)
  "arith.nadac": slot("{qty} × {nadac_unit} per {unit_word}", 60),
  // variant: arith.nadac's range form; facts: none (no factual claim)
  "arith.nadac.range": slot("{qty} × {nadac_lo} to {nadac_hi} per {unit_word}", 60),
  // variant: the note that follows a range; facts: none (no factual claim)
  "arith.ndcs_differ": slot("(the {n} NDCs differ)", 40),
  // F1; facts: nadac-01, nadac-25, nadac-04, nadac-05
  "note.nadac.hero": slot("From a CMS survey of retail pharmacies. Off-invoice discounts are left out.", 76),
  // F1; facts: nadac-25, nadac-01, nadac-04, nadac-05
  "note.nadac.full": slot("NADAC is a CMS survey average of retail pharmacies' invoice prices. Discounts and rebates paid off the invoice are left out.", 200),
  // F1; facts: nadac-20
  "note.nadac.buyers": slot("It is an average: some pharmacies buy below it and some above it.", 140),
  // FX-06; facts: pd-14, pd-16
  "arith.partd": slot("{qty} × {partd_unit} per {unit_word}, {pd_year} average", 60),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-20
  "note.partd.hero": slot("Includes the dispensing fee, tax and the patient's share, before rebates.", 76),
  // FX-06, FX-05; facts: pd-01, pd-02, pd-03, pd-04, pd-14, pd-17, pd-20
  "note.partd.full": slot("Part D's figure is gross cost: plan and patient payments together, with the dispensing fee and sales tax, before drug-maker rebates. It is one claims-weighted average for every strength, form and route sold as {partd_name}, so it is not this product's own price.", 300),
  // variant: note.partd.full when the filled text is over 300 characters; facts: pd-01, pd-02, pd-03, pd-04, pd-14, pd-17, pd-20
  "note.partd.full.short": slot("Part D's figure is gross cost: plan and patient payments together, with the dispensing fee and sales tax, before drug-maker rebates. It is one claims-weighted average for every strength, form and route sold under this name, so it is not this product's own price.", 300),
  // N7 (decision 92), the judged spec's sentence; facts: pd-01, pd-02, pd-03, pd-04, pd-15
  "note.partd.total": slot("All strengths and forms under the name {name}, every claim in {pd_year}. It is not a cost of this product or of any one fill. Gross, before rebates. Includes what patients paid.", 220),
  // Decision 99: the total of a name whose average per unit CMS flags; facts: none (CMS's own flag in the file)
  "note.partd.total.outlier": slot("CMS flags its {pd_year} average per unit under this name as an outlier. The claims behind that average are in this total.", 160),
  // FX-06; facts: pb-17
  "arith.partb": slot("{qty} × {partb_unit} per {unit_word}, {quarter}", 60),
  // FX-06; facts: pb-11, pb-12, pb-16, pb-06, pb-21
  "note.partb.hero": slot("The most Medicare allows for this code. It includes the patient's {coins}% share.", 76),
  // FX-06; facts: pb-11, pb-16, pb-06
  "note.partb.hero.zero": slot("The most Medicare allows for this code. The file lists 0% coinsurance.", 76),

  // Card: how the two compare
  // FX-04, FX-06, F1; facts: pd-01, pd-14, pd-20, nadac-25
  "compare.partd.plain.more": slot("Medicare Part D's {pd_year} average gross cost per {unit_word} is {multiple} times the average invoice price in the NADAC file of {nadac_asof}.", 140),
  // FX-04, FX-06; facts: pd-01, pd-14, pd-20, nadac-25
  "compare.partd.plain.about": slot("Medicare Part D's {pd_year} average gross cost per {unit_word} is about the same as the average invoice price in the NADAC file of {nadac_asof}.", 140),
  // FX-04, FX-06; facts: pd-01, pd-14, pd-20, nadac-25
  "compare.partd.plain.less": slot("Medicare Part D's {pd_year} average gross cost per {unit_word} is {pct}% below the average invoice price in the NADAC file of {nadac_asof}.", 140),
  // FX-04, FX-06; facts: pd-01, pd-14, pd-20, nadac-25
  "compare.partd.plain.range": slot("Medicare Part D's {pd_year} average gross cost per {unit_word} is {lo} to {hi} times the average invoice price in the NADAC file of {nadac_asof}, depending on the NDC.", 160),
  // FX-04, FX-06; facts: pd-01, pd-15, nadac-13, nadac-28
  "compare.partd.years": slot("Part D's {pd_year} figure and this {nadac_year} NADAC are from different years, and only Part D's includes dispensing fees and tax.", 140),
  // FX-05; facts: pd-05
  "compare.partd.few_claims": slot("Medicare's {pd_year} figure for this name rests on only {claims} Part D claims.", 140),
  // F2; facts: pd-03, pd-10, pd-11, pd-12
  "compare.f2": slot("No public file says who keeps the difference. It could be the pharmacy, the plan or its pharmacy benefit manager (PBM).", 140),
  // F2; facts: pd-03, nadac-04
  "compare.f2.rebates": slot("Drug-maker rebates are in neither figure.", 60),
  // Not in the spec (stage 2 review F-F, decision 77): compare.f2 on a Part B card. Part B pays the
  // provider, with no Part D plan or PBM in between, so the line names neither. The second sentence
  // states an absence, as compare.f2's does; facts: pb-12 (the lesser of the actual charge or the limit)
  "compare.f2.partb": slot("Part B allows the provider up to this limit. No public file says what the provider paid for the drug, or who keeps the difference.", 140),
  // F2; facts: pd-04, pd-10, nadac-20
  "compare.below": slot("Neither figure shows what any one pharmacy was paid for a fill.", 80),
  // house; facts: pd-04, pd-16, pd-18
  "compare.extreme.headline": slot("These two figures may not measure the same thing", 60),
  // FX-05, FX-04; facts: pd-04, pd-16, pd-17, nadac-12
  "compare.partd.extreme.high": slot("Part D's {pd_year} figure is {multiple} times the average invoice price. Different units, averaged strengths or a price change can cause a gap that size.", 160),
  // FX-05, FX-04; facts: pd-04, pd-16, pd-17, nadac-12
  "compare.partd.extreme.low": slot("Part D's {pd_year} figure is a fifth of the average invoice price or less. Different units, averaged strengths or a price change can cause a gap that size.", 160),
  // FX-06; facts: pb-11, pb-02, nadac-04
  "compare.partb.extreme.high": slot("Part B's limit is {multiple} times the average invoice price. A gap this size can mean the two count different units or products.", 140),
  // FX-06; facts: pb-11, pb-02, nadac-04
  "compare.partb.extreme.low": slot("Part B's limit is a fifth of the average invoice price or less. A gap this size can mean the two count different units or products.", 140),
  // FX-05; facts: pd-04, pd-17
  "compare.name_wide.headline": slot("One Part D average covers every strength and form of {partd_name}", 100),
  // FX-05; facts: pd-04
  "compare.name_wide.flip": slot("Set against that one average, some products under this name come out above their average invoice price and some below.", 140),
  // FX-05; facts: pd-04, nadac-25
  "compare.name_wide.apart": slot("The products under this name have average invoice prices from {name_lo} to {name_hi} per {unit_word}.", 140),
  // FX-05; facts: pd-14, pd-17
  "compare.name_wide.maker": slot("At least half of this name's {pd_year} Part D claims were at makers averaging a third or more below the overall average.", 140),
  // FX-05; facts: none (no factual claim)
  "compare.no_multiple": slot("So we show both figures, but no multiple.", 60),
  // FX-04; facts: nadac-14, nadac-28, nadac-12
  "compare.time.headline": slot("This average invoice price changed a lot in {nadac_year}", 60),
  // FX-04; facts: nadac-14, nadac-28, pd-15
  "compare.time.body": slot("In NADAC files from {span_start} to {nadac_asof}, it ran from {hist_lo} to {hist_hi} per {unit_word}. Part D's figure is from {pd_year}, so we do not compare them.", 160),
  // variant: compare.time.body when only one NDC's series moved; facts: nadac-14, nadac-28, pd-15
  "compare.time.body.one": slot("In NADAC files from {span_start} to {nadac_asof}, one of its NDCs ran from {hist_lo} to {hist_hi} per {unit_word}. Part D's figure is from {pd_year}, so we do not compare them.", 175),

  // Card: price over time (N5, decision 95)
  // N5: the lead over the same-year sentence on a plain card whose two multiples tell different
  // stories (sameYearLeads in rules.js; owner call 95-2); facts: nadac-34, pd-15
  "same.lead": slot("Most of this gap is time.", 40),
  // N5: the same-year sentence, as the spec words it ("= 0.99 times"); facts: nadac-34, pd-14, pd-15
  "same.sentence": slot("Same year: {pd_year} Part D {pd_unit} per {unit_word} over NADAC {nadac_unit} per {unit_word} in the file of {mid_week} = {multiple} times", 170),
  // N5: before "We don't know yet" when a product has no same-year figure; facts: none (no factual claim)
  "same.prefix": slot("Same year:", 20),
  // N5: the stand-in caveat, the record's reason (spec), with the numbers measured on this build's
  // data (sources.nadac_same_year.stand_in); facts: nadac-34, nadac-35
  "same.stand_in": slot("One mid-year NADAC file stands in for the whole of {pd_year}. Compared with the mean of all {weeks} files, over the {ndcs} NDCs priced in every one, the median difference is {median}% and the 90th percentile {p90}%.", 240),
  // N5: why there is no same-year figure; facts: nadac-34
  "same.missing.none": slot("NADAC's {pd_year} file of {mid_week} has none of this product's NDCs priced per {unit_word}, so there is no same-year figure.", 160),
  // N5; facts: none (no factual claim)
  "same.missing.mixed_units": slot("NADAC prices this product's NDCs in different units, so there is no one same-year figure.", 140),
  // N5; facts: pd-04
  "same.missing.several": slot("This product's NDCs join more than one Part D figure, so there is no one same-year figure.", 140),
  // N5: Part D's data year moved on and NADAC's file of the new year is not in this build (decision 95); facts: pd-15, nadac-34
  "same.missing.other_year": slot("Part D's figure is from {pd_year} and the NADAC file held for the check is from {nadac_year}, so there is no same-year figure.", 160),
  // N5: the label of the since-January block. The year is the NADAC file's: "this year" named last
  // year's prices from 1 January until the new year's first file was in (decision 99); facts: none (no factual claim)
  "since.label": slot("Average invoice price, {year}", 34),
  // N5: two filed NADAC figures for the card's amount, with the first file's date; timing only,
  // never a cause (spec); facts: nadac-14, nadac-28
  "since.line": slot("Since {first_date}: {from} to {to} for {qty_phrase}", 120),
  // variant: since.line per unit, when the card has no amount; facts: nadac-14, nadac-28
  "since.line.unit": slot("Since {first_date}: {from} to {to} per {unit_word}", 120),
  // N5: what the two figures are, and what they do not say; facts: nadac-14, nadac-28
  "since.note": slot("Both are NADAC as filed, in the weekly files of {first_date} and {now_date}. OpenBill does not say why a price moves, and the NDCs under a product can change from one weekly file to the next.", 220),
  // N5: when not every NDC of the card was in the year's first file; facts: nadac-14
  "since.ndcs": slot("{n} of this product's {of} NDCs were in the file of {first_date}; the first figure is theirs.", 120),
  // FX-06; facts: pb-01, pb-17, nadac-25
  "compare.partb.more": slot("Medicare Part B's payment limit per {unit_word} for {quarter} is {multiple} times the average invoice price in the NADAC file of {nadac_asof}.", 140),
  // FX-06; facts: pb-01, pb-17, nadac-25
  "compare.partb.about": slot("Medicare Part B's payment limit per {unit_word} for {quarter} is about the same as the average invoice price in the NADAC file of {nadac_asof}.", 150),
  // FX-06; facts: pb-01, pb-17, nadac-25
  "compare.partb.less": slot("Medicare Part B's payment limit per {unit_word} for {quarter} is {pct}% below the average invoice price in the NADAC file of {nadac_asof}.", 140),
  // variant: compare.partb.less's range form; cap 170, as the spec's own range text with a quarter does not fit 140 or 160; facts: pb-01, pb-17, nadac-25
  "compare.partb.range": slot("Medicare Part B's payment limit per {unit_word} for {quarter} is {lo} to {hi} times the average invoice price in the NADAC file of {nadac_asof}, depending on the NDC.", 170),
  // FX-06; facts: pb-01, pb-02, nadac-04
  "compare.partb.basis": slot("The limit is built from makers' sales prices after many discounts, plus 6%. The average invoice price leaves out off-invoice discounts.", 140),
  // FX-06, FX-11; facts: pb-11
  "compare.partb.shared": slot("Part B sets one limit for code {hcpcs}, which covers products from {n_labelers} companies. It is not this product's own price.", 140),
  // FX-06; facts: none (no factual claim)
  "compare.none": slot("There is no Medicare figure to compare with.", 60),

  // Card: Medicare negotiated price (F3)
  // F3; facts: mfp-25, mfp-33, mfp-06
  "arith.mfp": slot("{qty} × {mfp_unit} per {unit_word}", 60),
  // F3; facts: mfp-15
  "note.mfp.hero": slot("A Part D plan's price cannot be more than this, plus any dispensing fee.", 76),
  // F3: the first future price, said as note.mfp.later says each one after it, so a 2027 line and a 2028 line read alike (decision 82); facts: mfp-07, mfp-36
  "note.mfp.next": slot("Medicare's negotiated price from {next_start}: {next_unit} per {unit_word}, {next_pack} for {qty_phrase}.", 116),
  // variant: each future price after note.mfp.next's (a 2028 price after the 2027 one), said the same way; facts: mfp-07, mfp-49
  "note.mfp.later": slot("Medicare's negotiated price from {next_start}: {next_unit} per {unit_word}, {next_pack} for {qty_phrase}.", 116),
  // F3: the drug's last price ends on a 31 December with none after it, in any year (decision 82); facts: mfp-09, mfp-28, mfp-51, mfp-52
  "note.mfp.ends": slot("This drug leaves Medicare's negotiation program on {mfp_leave}, so this price applies only through {mfp_end}.", 140),
  // F3: the drug left the program (its last price ended on a 31 December with none after it): not out of date, no chip (decision 82); facts: mfp-09, mfp-51, mfp-52
  "note.mfp.left": slot("This drug left Medicare's negotiation program on {mfp_leave}. Its negotiated price applied through {mfp_end}.", 140),
  // F3; facts: mfp-25, mfp-33
  "note.mfp.partial": slot("Only {k} of this product's {n} NDCs has a Medicare negotiated price, so the card shows Part D's figure.", 140),
  // variant: note.mfp.partial when k > 1; facts: mfp-25, mfp-33
  "note.mfp.partial.many": slot("Only {k} of this product's {n} NDCs have a Medicare negotiated price, so the card shows Part D's figure.", 140),
  // variant: note.mfp.partial without a Part D figure; facts: mfp-25, mfp-33
  "note.mfp.partial.none": slot("Only {k} of this product's {n} NDCs has a Medicare negotiated price. The others have none.", 140),
  // variant: note.mfp.partial without a Part D figure, k > 1; facts: mfp-25, mfp-33
  "note.mfp.partial.none.many": slot("Only {k} of this product's {n} NDCs have a Medicare negotiated price. The others have none.", 140),
  // variant: note.mfp.partial.none when one NDC is left without (W22); facts: mfp-25, mfp-33
  "note.mfp.partial.none.other": slot("Only {k} of this product's {n} NDCs has a Medicare negotiated price. The other has none.", 140),
  // variant: note.mfp.partial.none.many when one NDC is left without (W22); facts: mfp-25, mfp-33
  "note.mfp.partial.none.many.other": slot("Only {k} of this product's {n} NDCs have a Medicare negotiated price. The other has none.", 140),
  // F3; facts: mfp-35, pd-15
  "note.mfp.partd_moved": slot("Part D's {pd_year} figure is in Sources and method. It is from before this negotiated price began on {mfp_start}.", 140),
  // F3; facts: mfp-08, mfp-10, mfp-11
  "note.mfp.upcoming": slot("Medicare's negotiated price for this drug starts on {mfp_start}: {next_unit} per {unit_word}. Until then the card shows Part D's {pd_year} figure.", 150),
  // variant: note.mfp.upcoming without a Part D figure; facts: mfp-08, mfp-10, mfp-11
  "note.mfp.upcoming.none": slot("Medicare's negotiated price for this drug starts on {mfp_start}: {next_unit} per {unit_word}. Until then there is no Medicare figure on this card.", 150),
  // F3: a selection with a start date but no price in the file, any year (no CMS deadline built in); facts: mfp-13, mfp-14
  "note.mfp.unpriced": slot("Medicare picked this drug for a negotiated price that starts on {mfp_start}. Our copy of CMS's file does not have the price yet.", 140),
  // F3; facts: mfp-18, mfp-26
  "compare.mfp.none": slot("We show no multiple against a negotiated price.", 60),
  // F3; facts: mfp-26, nadac-04, nadac-27
  "compare.mfp.below": slot("The average invoice price is above the negotiated price. That does not show a loss.", 100),
  // F3; facts: mfp-18, mfp-20, mfp-48, nadac-04
  "compare.mfp.below.why": slot("The maker must make this price available to the pharmacy, either up front or as a refund after the fill. A refund is off the invoice, so NADAC leaves it out.", 160),
  // F3; facts: mfp-15, mfp-16
  "compare.mfp.ceiling": slot("The negotiated price is above the average invoice price. It is a ceiling on a Part D plan's price, not a record of what anyone paid.", 140),
  // F3, FX-03; facts: mfp-35, mfp-37
  "fresh.mfp.ended": slot("Out of date: this negotiated price ended on {end}. A newer CMS file is needed.", 100),
  // F3; facts: mfp-01, mfp-02
  "source.mfp.name": slot("CMS Medicare negotiated price file", 40),

  // Card: NADAC + median Medicaid fee (F4)
  // F4; facts: mcd-20, mcd-25
  "f4.formula": slot("{nadac_pack} NADAC + {fee} median Medicaid dispensing fee = {f4_total}", 70),
  // variant: f4.formula's range form; facts: mcd-20, mcd-25
  "f4.formula.range": slot("{nadac_lo} to {nadac_hi} NADAC + {fee} median Medicaid dispensing fee = {f4_lo} to {f4_hi}", 90),
  // F4; facts: mcd-20, mcd-25
  "note.f4.hero": slot("Our estimate for one fill. Not a cash price and not a quote.", 76),
  // F4, FX-01; facts: mcd-20
  "f4.held": slot("We need the amount on your label to make this estimate.", 76),
  // F4; facts: mcd-20, mcd-27
  "note.f4.per_fill": slot("The fee is added once, whatever quantity you set, because states pay it per fill.", 140),
  // Not in the spec (stage 2 review F-L, decision 77): F4 on a product NADAC classes as sold
  // without a prescription. Minnesota's $3.65 is its row of tools/sources/medicaid_dispensing_fees.csv
  // (the fee for prescribed over-the-counter drugs that are not covered outpatient drugs);
  // facts: mcd-13 (the fee set leaves out OTC rates), mcd-25 (the median)
  "note.f4.otc": slot("Sold without a prescription. The {fee} median leaves out fees for over-the-counter drugs, which can be lower: Minnesota's is $3.65.", 140),
  // F4; facts: mcd-17
  "fresh.fees": slot("State fee table for the quarter ending September 2026, posted by CMS on 2026-10-22.", 100),

  // Card: quantity (FX-01, FX-02)
  // FX-01; facts: none (no factual claim)
  "qty.placeholder": slot("We don't know how much one package holds. Enter the amount on your label, in {unit_plural}, to compare.", 140),
  // FX-01; facts: none (no factual claim)
  "qty.placeholder.count": slot("We don't know how much one package holds. Enter the count on your label to compare.", 140),
  // FX-01; facts: none (no factual claim)
  "qty.kicker.placeholder": slot("For 1 {unit_word}, not a package", 40),
  // FX-01, FX-02; facts: none (no factual claim)
  "qty.kicker.package": slot("For 1 package: {qty} {unit_plural}", 40),
  // Not in the spec (stage 2 review F-E, decision 77): qty.kicker.package when the card counts one
  // inner unit of an FDA wholesale pack (decision 49), which is not "1 package"; facts: none (no factual claim)
  "qty.kicker.package.inner": slot("For 1 {inner_word}: {qty} {unit_plural}", 40),
  // FX-01; facts: none (no factual claim)
  "qty.kicker.rule30": slot("For 30 {unit_plural}, our starting number", 40),
  // FX-01; facts: none (no factual claim)
  "qty.kicker.reader": slot("For the {qty} {unit_plural} you set", 40),
  // N4 (decision 94): the kicker on a card that starts at Medicaid's average fill; facts: sdud-01
  "qty.kicker.fill": slot("For {qty} {unit_plural}, Medicaid's average fill", 56),
  // FX-01; facts: none (no factual claim)
  "qty.phrase": slot("the {qty} {unit_plural} you set | 1 package ({qty} {unit_plural}) | {qty} {unit_plural} | 1 {unit_word} | Medicaid's average fill of {qty} {unit_plural}", 60),
  // Not in the spec (stage 2 review F-E, decision 77): qty.phrase's package alternative for one
  // inner unit of an FDA wholesale pack; facts: none (no factual claim)
  "qty.phrase.inner": slot("1 {inner_word} ({qty} {unit_plural})", 60),
  // FX-01; facts: none (no factual claim)
  "qty.reason.rule30": slot("30 is a starting number, not your prescription. Change it to match your label.", 140),
  // FX-02; facts: none (no factual claim)
  "qty.reason.fda_count": slot("FDA's NDC Directory lists {count} {form_plural} in one package, so the card starts there. Change it to match your label.", 140),
  // FX-01; facts: none (no factual claim)
  "qty.reason.fda_amount": slot("FDA's NDC Directory lists {amount} in one package, so the card starts there. Change it to match your label.", 140),
  // Not in the spec (stage 2 review F-E, decision 77): qty.reason.fda_amount when every listed NDC is
  // the same FDA wholesale pack and the card counts one inner unit (decision 49). FDA's package
  // description is quoted in the card's own reason; facts: none (no factual claim)
  "qty.reason.fda_amount.inner": slot("FDA's NDC Directory lists {n_inner} {inner_plural} in one package, so the card starts at one {inner_word}: {amount}. Change it to match your label.", 140),
  // variant: qty.reason.fda_amount.inner when the packs differ or some NDCs are single packages; facts: none (no factual claim)
  "qty.reason.fda_amount.inner.mixed": slot("FDA's NDC Directory lists packs of several {inner_plural}, so the card starts at one {inner_word}: {amount}. Change it to match your label.", 140),
  // FX-01, FX-02; facts: none (no factual claim)
  "qty.chip.fda": slot("{amount} (FDA package)", 24),
  // variant: qty.chip.fda's aria-label; facts: none (no factual claim)
  "qty.chip.fda.aria": slot("{amount} {unit_plural}, one package as FDA lists it", 60),
  // Not in the spec (stage 2 review F-E, decision 77): qty.chip.fda for one inner unit of an FDA
  // wholesale pack; facts: none (no factual claim)
  "qty.chip.fda.inner": slot("{amount} (1 {inner_word})", 24),
  // variant: qty.chip.fda.inner's aria-label; facts: none (no factual claim)
  "qty.chip.fda.inner.aria": slot("{amount} {unit_plural}, one {inner_word} of an FDA pack", 60),
  // FX-01; facts: none (no factual claim)
  "qty.chips.hint": slot("Tap a number, or type your own.", 60),
  // N2 (decision 85): PAID_PRIVACY, verbatim, for the quantity the reader sets, which rides in the
  // address after # (&qty=) as the amount does; facts: none (no factual claim)
  "qty.privacy": slot("OpenBill never sends or saves it; it is kept in this page’s address after the #, so your browser’s history keeps it like any other page you visit.", 160),

  // Card: Medicaid's average fill (N4, decision 94)
  // N4: the chip a card that is not an oral tablet or capsule starts at; facts: sdud-01
  "qty.chip.fill": slot("{amount}, average Medicaid fill", 40),
  // variant: qty.chip.fill's aria-label, after the visible text; facts: sdud-01
  "qty.chip.fill.aria": slot("{amount_spelled}, the average amount of one Medicaid prescription of this product", 120),
  // N4: the line under the chips while the card is at the fill (the spec's words); facts: sdud-01
  "qty.reason.fill": slot("This is Medicaid's average fill, not your prescription. Check your label.", 140),
  // N4: why there is no multiple, estimate or paid difference at the fill, until the reader sets the
  // amount (the placeholder rules, decision 86); facts: none (no factual claim)
  "qty.fill.held": slot("This is Medicaid's average fill, not your amount. Enter the amount on your label to compare.", 140),
  // N4: an oral tablet or capsule keeps its 30, 60 and 90 and gets this line; it never moves the
  // chip; facts: sdud-01
  "qty.fill.info": slot("Medicaid's average fill for this product: {amount}", 80),
  // N4: a static page's second total, at Medicaid's average fill, beside the card's own; facts: sdud-01
  "static.fill.label": slot("At Medicaid's average fill, {amount}", 60),
  // N4: the details panel's label for the fill, known or not; facts: sdud-01
  "qty.fill.label": slot("Medicaid's average fill", 40),
  // N4: why there is no fill; facts: sdud-02 (suppression), sdud-03 (unit type)
  "fill.missing.no_data": slot("State Drug Utilization Data has no Medicaid prescriptions of this product's NDCs in its four quarters.", 140),
  // N4; facts: sdud-01
  "fill.missing.few": slot("Medicaid's counts for this product come to fewer than 11 prescriptions in State Drug Utilization Data's four quarters.", 140),
  // N4; facts: none (no factual claim)
  "fill.missing.under_tenth": slot("Medicaid's units come to under 0.1 {unit} a prescription, too little to start a card at.", 140),
  // N4; facts: none (no factual claim)
  "fill.missing.mixed_units": slot("NADAC prices this product's NDCs in different units, so there is no one fill to show.", 140),
  // N4; facts: sdud-02
  "fill.missing.suppressed": slot("CMS suppresses counts under 11 prescriptions, and every count for this product's NDCs was suppressed.", 140),
  // N4; facts: sdud-03
  "fill.missing.units_disagree": slot("The rebate program counts too many of this product's prescriptions in a unit other than NADAC's {unit}, so the two cannot be divided.", 160),
  // N4; facts: sdud-01
  "fill.missing.below_package": slot("Medicaid's units come to {fill} a prescription, under half of FDA's smallest package ({smallest}), so they do not match NADAC's unit.", 160),
  // N4; facts: sdud-01
  "fill.missing.above_ceiling": slot("Medicaid's units come to {fill} a prescription, more than {times} times FDA's largest package ({largest}), so they do not match NADAC's unit.", 160),
  // N4; facts: sdud-01
  "fill.missing.above_units": slot("Medicaid's units come to {fill} a prescription, more than {cap}, so they do not match NADAC's unit.", 160),
  // N4: Medicaid's dollars for the units against NADAC's (FILL_DOLLARS_BELOW, FILL_DOLLARS_ABOVE in
  // rules.js); facts: sdud-04
  "fill.missing.dollars_low": slot("What was reimbursed for Medicaid's units is under a quarter of NADAC's price for them, so its unit may be part of NADAC's, as one syringe of a kit.", 160),
  // N4; facts: sdud-04, mcd-14 (the highest state fee)
  "fill.missing.dollars_high": slot("What was reimbursed for Medicaid's units is over 20 times NADAC's price for them, even less any state's fee, so its unit may be a pack where NADAC's is a tablet.", 180),
  // Decision 99 (FILL_TYPE_FACTOR in rules.js); facts: sdud-05 (fee-for-service and managed care rows)
  "fill.missing.types": slot("Medicaid's fee-for-service and managed care counts differ by over {factor} times in units a prescription, so we do not use one average for both.", 180),
  // FX-01; facts: none (no factual claim)
  "qty.tiny": slot("This total is under 1 cent. Compare the price for 1 {unit_word} instead: {nadac_unit}.", 140),

  // Card: what you were charged (stage 2)
  // FX-01; facts: none (no factual claim)
  "paid.label": slot("What were you charged?", 40),
  // FX-01; facts: none (no factual claim)
  "paid.hint": slot("In dollars, for {qty_phrase}. OpenBill never sends or saves it; it is kept in this page’s address after the #, so your browser’s history keeps it like any other page you visit.", 220),
  // FX-01, F4; facts: nadac-25
  "paid.more": slot("For {qty_phrase}, {paid} is {diff} more than the average invoice price ({nadac_pack}).", 140),
  // FX-01; facts: nadac-25, nadac-20
  "paid.less": slot("For {qty_phrase}, {paid} is {diff} less than the average invoice price ({nadac_pack}).", 140),
  // FX-01; facts: nadac-25
  "paid.same": slot("For {qty_phrase}, {paid} matches the average invoice price to the cent.", 140),
  // FX-01; facts: nadac-25
  "paid.range": slot("For {qty_phrase}, {paid} is {diff_lo} to {diff_hi} more than the average invoice price, which runs {nadac_lo} to {nadac_hi} by NDC.", 160),
  // variant: paid.range's mirror, below every total; facts: nadac-25
  "paid.range.less": slot("For {qty_phrase}, {paid} is {diff_lo} to {diff_hi} less than the average invoice price, which runs {nadac_lo} to {nadac_hi} by NDC.", 160),
  // FX-01; facts: nadac-25
  "paid.span": slot("For {qty_phrase}, {paid} is between {diff_less} less and {diff_more} more than the average invoice price, depending on the NDC.", 160),
  // FX-01; facts: none (no factual claim)
  "paid.check_rule": slot("This compares with {qty} {unit_plural}, our starting number. Is that how many you got?", 140),
  // FX-01; facts: none (no factual claim)
  "paid.held": slot("We don't know how much one package holds. Enter the amount on your label, in {unit_plural}, to compare.", 140),
  // FX-01; facts: none (no factual claim)
  "paid.unreadable": slot("That amount could not be read. Type what you were charged in dollars and cents, like 12.50.", 120),
  // FX-01; facts: none (no factual claim)
  "paid.context": slot("Insurance, coupons and discounts change what people pay, so this is a question to ask your pharmacy, not proof of a mistake.", 140),
  // FX-01, F4; facts: none (no factual claim)
  "paid.how": slot("Your number, {paid}, minus {nadac_pack} (CMS NADAC, filed). Worked out in this page.", 120),
  // variant: paid.how with several totals; facts: none (no factual claim)
  "paid.how.range": slot("Your number, {paid}, minus {nadac_lo} to {nadac_hi} (CMS NADAC, filed). Worked out in this page.", 120),

  // Card: no Medicare figure (FX-11)
  // FX-11, reworded after the stage 2 review (F-B): the spec's "has no row" was false for 17
  // products CMS files under a cut name (its Brnd_Name and Gnrc_Name stop at 30 characters, as
  // DSD_PTD_RY26_P04_V10_DY24_BGM.csv shows: "Amoxicillin-Clavulanate Potass"), and none of
  // them is over the counter or under 11 claims (decision 75); facts: pd-05
  "reason.partd.no_row": slot("We found no row under this name in Medicare Part D's {pd_year} file. CMS shortens some long names, and leaves out drugs with under 11 claims.", 140),
  // FX-11; facts: pd-04
  "reason.partd.other_form": slot("Medicare Part D's {pd_year} file has {partd_name} only in another form or release, such as extended-release, so we do not use it.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.same_name": slot("Medicare Part D's {pd_year} file has a row called “{partd_name}”, but we could not safely tie it to this product. We'd rather show nothing than a wrong number.", 160),
  // FX-11; facts: pd-15
  "reason.partd.not_in_year": slot("FDA lists this product as first marketed on {start}, after {pd_year}, so Part D's {pd_year} figure cannot include it.", 140),
  // FX-11; facts: pd-04, pd-16
  "reason.partd.mixed_units": slot("Products under Part D's name {partd_name} are priced in different units ({units}), and {unit_word} is not the clear majority, so we do not use it.", 140),
  // FX-11; facts: pd-16
  "reason.partd.unit": slot("Part D's average is per {pd_unit_name}, but NADAC prices this per {unit_word}, so the two cannot be compared.", 140),
  // FX-11; facts: pd-18, pd-04
  "reason.partd.route_minority": slot("Part D's average for {partd_name} mixes ways of taking the drug, and most of the products we matched to it are taken another way.", 140),
  // FX-11; facts: pd-18
  "reason.partd.route_tie": slot("Part D's average for {partd_name} mixes ways of taking the drug, and the products we matched to it split evenly between them, so we do not use it.", 160),
  // FX-11; facts: pd-18
  "reason.partd.route_unknown": slot("Part D's average for {partd_name} mixes ways of taking the drug, and we found no FDA record of how this product is taken.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.release_form": slot("FDA's listing and the NADAC name disagree on this product's release form, such as extended-release, so we cannot pick its Part D row.", 140),
  // FX-11; facts: pd-05
  "reason.partd.otc": slot("Sold without a prescription. Part D's file leaves those drugs out.", 140),
  // FX-11; facts: pd-05
  "reason.partd.otc_rx_row": slot("Sold without a prescription. Part D's file leaves those out, so its row with this name is for a prescription product.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.ambiguous": slot("More than one Part D row could fit this product. We'd rather show nothing than guess.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.salt": slot("Part D lists this drug under more than one chemical form (salt), and we can't tell which one this is.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.presentation": slot("Part D lists forms of this drug, such as vials and pens, separately, and we can't tell which one this is.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.generic_disagrees": slot("Part D's row with this name lists a different generic name than FDA does.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partd.no_value": slot("Part D's row for this drug has no per-unit figure for {pd_year}.", 140),
  // FX-11; facts: od-05
  "reason.partd.outlier": slot("CMS flags its {pd_year} Part D average per unit for this name as an outlier, so we do not use that average.", 140),
  // FX-11, FX-06; facts: pb-18, pb-19, pb-20
  "reason.partb.pen_insulin": slot("Part B's code here is for insulin used in a pump. Medicare says Part B does not cover insulin taken with a pen.", 140),
  // FX-11; facts: pb-17
  "reason.partb.not_in_crosswalk": slot("This NDC is not in Medicare Part B's NDC-to-billing-code list for {quarter}.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partb.ambiguous": slot("This NDC is listed under more than one Part B billing code, so no single limit applies.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.partb.unit": slot("Part B bills it per {billing_unit}. We could not turn that into a price per {unit_word}.", 140),
  // FX-11; facts: none (no factual claim)
  "reason.fallback": slot("We could not safely match this to a Medicare figure. The details are in Sources and method.", 140),
  // Not in the spec (stage 2 review F-K): one NDC's line in Sources and method when it has no
  // Medicare figure, built from its Part D and Part B reasons instead of a sentence in rules.js;
  // facts: none (no factual claim; each reason carries its own)
  "reason.ndc.none": slot("No Medicare figure. Part D: {partd_reason} Part B: {partb_reason}", null),

  // Card: freshness and page chrome
  // FX-03; facts: nadac-14, nadac-26
  "fresh.masthead": slot("NADAC file of {nadac_asof}", 40),
  // FX-03; facts: nadac-26
  "fresh.loading": slot("Loading the NADAC file of {nadac_asof}…", 60),
  // FX-12 (J11): a search result leads with the total its card opens with, for that quantity; facts: nadac-25
  "result.pack": slot("{nadac_pack} for {qty_phrase}", 80),
  // FX-12 (J11): then the per-unit prices, in the card's unit words; facts: nadac-25
  "result.unit": slot("NADAC {nadac_units}", 120),
  // N1: a brand result's second line, the card's generic figure at the quantity it opens with; facts: nadac-25
  "result.generic": slot("Generic, a different product: {generic_pack} for {qty_phrase}", 100),
  // variant: result.generic per unit, when the card has no total; facts: nadac-25
  "result.generic.unit": slot("Generic, a different product: NADAC {generic_unit}", 100),
  // FX-12 (W20, SITE-17): who runs OpenBill, in every page's footer; naming the owner is owner call 1 of decision 83; facts: none (about OpenBill itself: CITATION.cff, GOVERNANCE.md)
  "footer.who": slot("OpenBill is an independent open-source project by Destin Jones, not a government site. No account, no ads, no tracking, no paywall. Not a lead-gen funnel.", 200),
  // FX-03; facts: nadac-14, nadac-31
  "fresh.nadac.ok": slot("NADAC file of {nadac_asof}: {age} days old. CMS posts a new file every week.", 140),
  // variant: fresh.nadac.ok's singular, age 1; facts: nadac-14, nadac-31
  "fresh.nadac.ok.one": slot("NADAC file of {nadac_asof}: 1 day old. CMS posts a new file every week.", 140),
  // FX-03; facts: nadac-14, nadac-31
  "fresh.nadac.stale": slot("The NADAC file of {nadac_asof} is {age} days old. CMS posts a new one every week, so this price may have changed.", 140),
  // FX-03; facts: nadac-14, nadac-31
  "fresh.nadac.out_of_date": slot("The NADAC file of {nadac_asof} is {age} days old. Do not rely on this price.", 140),
  // FX-03; facts: pd-01, od-05
  "fresh.partd": slot("{pd_year} is the newest data year in CMS's Part D Spending by Drug file of {partd_file_date}.", 140),
  // variant: fresh.partd after 913 days: fresh.nadac.stale's shape with 'Part D file' (wording ours, keeps the meaning); facts: pd-01, od-05
  "fresh.partd.stale": slot("The Part D file of {partd_file_date} is {age} days old. CMS posts a new data year once a year, so this figure may have changed.", 140),
  // FX-12 (W23): the FDA file's age, with what OpenBill takes from it, so a few days' age does not read as overdue; facts: none (the age is counted, and the use is OpenBill's own)
  "fresh.fda": slot("FDA NDC Directory file of {fda_asof}: {age} days old. OpenBill takes only names, forms and package sizes from it.", 140),
  // variant: fresh.fda's singular, age 1; facts: none (the age is counted, and the use is OpenBill's own)
  "fresh.fda.one": slot("FDA NDC Directory file of {fda_asof}: 1 day old. OpenBill takes only names, forms and package sizes from it.", 140),
  // FX-03; facts: pb-17
  "fresh.partb": slot("Part B limits are set for one quarter. These are for {quarter}.", 140),
  // FX-03; facts: pb-17
  "fresh.partb.stale": slot("Past its quarter: these Part B limits applied {quarter}. A newer CMS file should be in use.", 140),
  // FX-12; facts: nadac-16
  "fresh.code4": slot("This price was carried over from an earlier file (CMS code 4). It took effect on {date}.", 140),
  // FX-12; facts: nadac-17, nadac-18
  "fresh.code2": slot("CMS marks this price with code 2. Its method says code 2 is not used now, so we don't know what it means here.", 140),
  // FX-03; facts: nadac-14, nadac-15
  "link.missing_name": slot("The NADAC file of {nadac_asof} has no product named “{name}”. Each weekly file replaces the last, and old prices can be dropped, so an old link can stop working.", 200),
  // F1; facts: none (no factual claim)
  "app.title": slot("OpenBill: public US drug price figures, each with its source and date", 70),
  // F1, FX-17; facts: nadac-25
  "app.meta": slot("CMS's average pharmacy invoice price (NADAC) for US drugs, beside Medicare's figures, each with its source and date. Medicare's price is not your price.", 160, M),
  // FX-12; facts: none (no factual claim)
  "app.intro": slot("OpenBill sets public US drug price figures side by side, each with its source and date. None is a quote. Medicare's price is not your price.", 160, M),
  // J10/W08: the two names the card abbreviates, spelled out once, under app.intro (decision 86); facts: nadac-01 (NDC: FDA NDC Directory, the name of the code it lists)
  "app.terms": slot("NADAC is CMS's National Average Drug Acquisition Cost. An NDC, a National Drug Code, is the code a drug package is listed under.", 160),
  // FX-07, FX-06; facts: none (no factual claim)
  "status.text": slot("{name}. For {qty_phrase}: average invoice price {nadac_pack}; {medicare_label}, {medicare_pack}; Medicare's price is not your price; NADAC + median Medicaid fee {f4_total}, estimated; compared, {multiple_words}, estimated.", null, M),
  // variant: status.text's Medicare clause without a Medicare figure; facts: none (no factual claim)
  "status.medicare_unknown": slot("Medicare figure: we don't know yet", 60),
  // variant: status.text's F4 clause on a placeholder; facts: none (no factual claim)
  "status.f4_unknown": slot("NADAC + median Medicaid fee: we don't know yet", 60),
  // variant: status.text's last clause when no multiple is shown; facts: none (no factual claim)
  "status.not_compared": slot("not compared", 34),
  // F1, FX-06, F4; facts: none (no factual claim)
  "wrong.shown_value": slot("{name}: average invoice price (NADAC) {nadac_pack} for {qty_phrase}; {medicare_label} {medicare_pack}; compared {multiple} ({state}); NADAC + median Medicaid fee {f4_total} (estimated)", null),

  // Search (FX-09)
  // FX-09; facts: none (no factual claim)
  "search.alias": slot("{brand} is not priced under that name in NADAC. FDA lists its generic name as {generic}.", 160),
  // FX-09; facts: none (no factual claim)
  "search.alias.guard": slot("The prices below are for {generic}, not for {brand}.", 140),
  // FX-09; facts: od-01
  "search.alias.source": slot("Name match from {alias_source}, file of {alias_date}.", 80),
  // FX-09; facts: nadac-26
  "search.absent": slot("{name} is not in the NADAC file of {nadac_asof}, under its own name or its generic's, so we have no average invoice price for it.", 160),
  // FX-09; facts: nadac-07
  "search.absent.scope": slot("One reason a drug can be missing: CMS surveys retail pharmacies only, not closed-door or specialty pharmacies that fill mainly by mail.", 140),
  // FX-09; facts: none (no factual claim)
  "search.absent.report": slot("Tell us it is missing (needs a free GitHub account)", 60),
  // W21 (decision 97): what "Wrong? Tell us" asks of a reader before they press it; facts: none (no factual claim)
  "report.note": slot("Opens a GitHub issue: it needs a free GitHub account, and anyone can read it.", 80),
  // FX-09, F3; facts: mfp-33
  "search.mfp_no_nadac": slot("{name} has a Medicare negotiated price for {mfp_year}, but the NADAC file has no average invoice price to set beside it.", 140),
  // N7 (decision 92): under search.absent, the total of the FDA name searched for; facts: pd-01, pd-02, pd-03, pd-15
  "search.total": slot("Medicare Part D total cost in {pd_year}, under the name {name}: {amount} ({state}). Medicare's price is not your price.", 160, M),
  // N7 (decision 92), the judged spec's sentence; facts: pd-01, pd-02, pd-03, pd-04, pd-15
  "search.total.note": slot("All strengths and forms under the name {name}, every claim in {pd_year}. It is not the cost of any one fill. Gross, before rebates. Includes what patients paid.", 200),
  // Decision 99: note.partd.total.outlier on the search's screen; facts: none (CMS's own flag in the file)
  "search.total.outlier": slot("CMS flags its {pd_year} average per unit under this name as an outlier. The claims behind that average are in this total.", 160),
  // N7 (decision 92): the total's provenance; facts: pd-20
  "search.total.source": slot("CMS Medicare Part D Spending by Drug, {file}, data year {pd_year}, published {pd_asof}.", 160),
  // FX-09; facts: none (no factual claim)
  "search.suggest.different": slot("{suggestion}: spelled like “{query}”, a different medicine", 80),
  // FX-09; facts: none (no factual claim)
  "search.suggest.close": slot("{suggestion}: close in spelling. Check it is your medicine.", 80),
  // FX-09; facts: none (no factual claim)
  "search.no_match": slot("No drug matches “{query}”. Check the spelling, or type the package code (NDC) on your label.", 140),
  // FX-09, FX-08; facts: none (no factual claim)
  "search.partial": slot("No drug is named “{query}”. These names contain it, so check the spelling.", 100),
  // FX-09; facts: none (no factual claim)
  "search.hint": slot("Type a drug name, brand or generic, or the 10- or 11-digit NDC printed on the package.", 140),

  // Sources and method panel
  // F1; facts: nadac-01, nadac-02, nadac-03, nadac-04, nadac-05, nadac-06, nadac-07, nadac-08, nadac-11, nadac-12, nadac-13, nadac-14, nadac-20, nadac-22, nadac-25, nadac-30, nadac-33
  "panel.nadac": slot("What NADAC is. NADAC, the National Average Drug Acquisition Cost, is a CMS survey average of the prices on retail pharmacies' purchase invoices. Each month a CMS contractor, Myers and Stauffer, asks a random sample of pharmacies in all states for invoice costs. Answering is voluntary, so the pharmacies that respond may not match the sample. Discounts and rebates that do not appear on the invoice line for the drug are left out; a discount printed on that line is counted. Pharmacies are asked to leave out drugs bought under the 340B program, and closed-door pharmacies and mail-based specialty pharmacies are not surveyed. Independent and chain pharmacies count the same. Generic rates are a three-month moving average, with no end date set; a brand rate can move when the list price moves. Rates are posted about two months after the invoices are collected, and CMS replaces the whole file each week. It is an average: some pharmacies buy below it and some above. The only count of responding pharmacies CMS published that we found is from 2017, 450 to 600 a month; we don't know the current count. NADAC is not what any pharmacy charges you.", null),
  // FX-06, F1; facts: pd-01, pd-02, pd-03, pd-04, pd-05, pd-06, pd-07, pd-14, pd-16, pd-17, pd-19, pd-20
  "panel.partd": slot("What Medicare Part D's figure is. It comes from CMS's Medicare Part D Spending by Drug file, data year {pd_year}. CMS counts gross drug cost: ingredient cost, dispensing fees and sales tax, with plan and patient payments together. It is before drug makers' rebates and other price concessions, which CMS is not allowed to publish. The per-unit figure is spending divided by dosage units (the smallest dispensable amount, such as a tablet, gram or milliliter), built strength by strength and weighted by claims, so it moves when the mix of strengths moves. It is one average for every strength, form and route sold under one brand and generic name, so it is not this product's own price. Over-the-counter drugs and drugs with fewer than 11 claims are not in the file. The file does not say whether Extra Help (low-income subsidy) amounts count in the patient's share; we don't know. Since January 1, 2024, CMS defines the negotiated price on a Part D claim as the lowest possible payment to the pharmacy, so a trend across 2023 and 2024 crosses that change. Medicare's price is not your price.", null, M),
  // FX-06; facts: pb-01, pb-02, pb-03, pb-05, pb-07, pb-08, pb-11, pb-12, pb-13, pb-14, pb-15, pb-16, pb-17, pb-21, nadac-04, nadac-05
  "panel.partb": slot("What Medicare Part B's figure is. It is CMS's payment limit for {quarter}, from the file CMS posted as final on {partb_posted}, converted to a price per {unit_word} for this package. By law Part B's payment is set per minimum dosage unit and, for most drugs, is 106% of the average sales price (ASP), subject to the deductible and coinsurance. ASP is net of many price concessions such as discounts, so it is built differently from NADAC, which counts discounts printed on the invoice and leaves out money paid off it. The limit is the full allowed amount: it includes the patient's coinsurance, which is up to 20% after the deductible for most drugs and lower for some; this code's is {coins}%. CMS applies the 2% sequestration cut only to Medicare's share, after coinsurance; we don't know yet whether that cut applies to 2026 dates of service. The {quarter} limits are built on sales data from {asp_data_quarter}. Being in the file does not mean Medicare covers the product. Medicare's price is not your price.", null, M),
  // FX-11; facts: pb-19, pb-20, pb-22, help-10
  "panel.partb_insulin": slot("Part B covers insulin only when it is used with a pump covered as medical equipment; insulin taken with a pen or needle falls under Part D, if the plan covers it. Under Medicare, covered insulin costs no more than $35 for a one-month supply of each product.", null),
  // F3; facts: mfp-15, mfp-16, mfp-17, mfp-18, mfp-19, mfp-20, mfp-21, mfp-23, mfp-24, mfp-39, mfp-40, mfp-41, mfp-42, mfp-43, mfp-44, mfp-48, nadac-04
  "panel.mfp.how_paid": slot("How a pharmacy is paid for this drug. CMS's name for the negotiated price is the maximum fair price (MFP). The Part D plan handles the claim at the counter, whether or not the pharmacy has signed up with CMS's Medicare Transaction Facilitator, and the plan's price can be no more than the negotiated price plus any dispensing fee. CMS set no rule for that fee. By law the drug maker, not Medicare, must make the negotiated price available to the pharmacy: it can sell at that price up front, or refund the difference after the fill. By default the refund is the list price (WAC) on the date of service minus the negotiated price, and the plan tells the pharmacy an estimated refund for each claim. The facilitator passes the claim data to the maker, which must pay within 14 days of receiving it, through the facilitator's optional payment module or outside it. CMS says refunds have reached pharmacies within 21 days of the date of service on average so far. NADAC counts invoice prices and leaves out money paid off the invoice, so it does not show a refund. Your Part D cost sharing is based on a price capped the same way. Medicare's price is not your price.", null, M),
  // F3; facts: mfp-34, mfp-06, mfp-35
  "panel.mfp.30day": slot("CMS also lists {mfp_30day} for a 30-day supply. It divides that by the average number of units in a 30-day supply to get the unit price. It is not the price of a package, so this card uses the unit price.", null),
  // F3; facts: mfp-05, mfp-12, mfp-15, mfp-35, pd-01, pd-02, pd-03
  "panel.mfp_vs_partd": slot("Medicare Part D's {pd_year} gross cost for this drug: {partd_pack} for {qty_phrase}. It is from before this negotiated price began on {mfp_start}, so it does not reflect it. Do not read the gap between the two as a saving: the {pd_year} figure includes dispensing fees, sales tax and the patient's share and is before rebates, while the negotiated price leaves out dispensing fees. CMS estimated that the {n_cycle} {mfp_year} negotiated prices together would have meant {cms_net}% lower net spending. Medicare's price is not your price.", null, M),
  // F4; facts: mcd-01, mcd-02, mcd-09, mcd-10, mcd-16, mcd-17, mcd-18, mcd-19, mcd-20, mcd-21, mcd-22, mcd-24, mcd-25, mcd-26, mcd-28
  "panel.f4": slot("How this estimate is built. We add {fee} once to the NADAC total for the amount shown, rounded to the cent. {fee} is the median professional dispensing fee of the 50 states and DC in CMS's table of state Medicaid drug reimbursement for the quarter ending September 2026. Texas gives its fee only as a formula with no dollar values, so it is left out, which leaves 50 fees. Where a state sets tiers, we use its lowest standard tier. 27 of the 50 are {fee} or less and 26 are {fee} or more, because Kansas, South Carolina and South Dakota each set exactly {fee}; both middle fees are {fee}. Fourteen entries set tiers, by claim volume, drug type, pharmacy type or location; using each state's highest tier instead gives a median of $10.76 (exactly $10.755). Lowest tiers run from $8.30 (Ohio, pharmacies filling 100,000 or more prescriptions a year) to $12.83 (Montana); higher tiers reach $22.17 (Alaska, off-road pharmacies). Guam and Puerto Rico are in the table but left out as territories. States pay the fee each time a drug is dispensed, so it does not grow with the amount. Each state also sets its own rule for the drug's cost: 47 of the table's 53 entries name NADAC, 38 of them as one of several figures the state pays the lowest of, and 6 do not name NADAC at all. These are fee-for-service terms: CMS says the federal pharmacy payment rules behind the table do not apply to Medicaid managed-care plans' payments to pharmacies. This is our estimate. It is not a cash price, not a Medicare or insurance price, and not a quote. We do not compare Medicare's figure with it as a multiple, because it is built from NADAC.", null),
  // F4; facts: mcd-26
  "panel.f4.range": slot("On each state's lowest standard tier, fees run from $8.30 to $12.83, so the same fill would come to {f4_lo} to {f4_hi} by this method.", null),
  // F2; facts: pd-03, pd-10, pd-11, pd-12, pb-02
  "panel.f2": slot("No public file says who keeps the difference between these two figures. It could be the pharmacy, the plan or its pharmacy benefit manager (PBM), the company that runs the plan's drug benefit. Drug-maker rebates are left out of the Part D figure, because CMS is not allowed to publish them. Plans can also change what they pay a pharmacy after the sale. A federal review by HHS's Office of Inspector General found that the full effect on pharmacies of common ownership of plans, PBMs and pharmacies is unknown. From 2027, plans must report to CMS the incentive payments and other fees paid to pharmacies.", null),
  // variant: panel.f2 on a Part B card, reworded after the stage 2 review (F-F, decision 77): the
  // spec's text named the plan and its PBM and cited Part D plan rules, but Part B pays the
  // provider directly. pb-12: the lesser of the actual charge or the limit; pb-01: ASP + 6% for most
  // drugs; pb-02: ASP is net of many price concessions; facts: pb-12, pb-01, pb-02, nadac-04, nadac-25
  "panel.f2.partb": slot("No public file says who keeps the difference between these two figures. Medicare Part B pays the provider the lesser of its actual charge and the limit, which for most drugs is the average sales price (ASP) plus 6 percent. ASP is net of many price concessions, so it is on a different basis from NADAC, a survey of retail pharmacies' invoices that leaves out money not on the invoice. No public file shows what a provider paid for the drug.", null),
  // F1; facts: none (no factual claim)
  "panel.group.nadac_pack": slot("Average invoice price (NADAC): total for {qty_phrase}", 70),
  // F1; facts: none (no factual claim)
  "panel.group.nadac_unit": slot("Average invoice price (NADAC) per unit", 60),
  // F4; facts: none (no factual claim)
  "panel.group.f4": slot("NADAC + median Medicaid fee: total", 60),
  // N1; facts: none (no factual claim)
  "panel.group.generic": slot("Corresponding generic's NADAC per unit (a different product)", 70),
  // N1: the generic-gap multiple's record in the panel (RULES generic-gap); facts: none (no factual claim)
  "panel.group.generic_gap": slot("The brand's lowest NADAC over the generic's highest", 70),

  // Card: the generic row under a brand's name (N1, decision 84). None of these may say "same
  // medicine", "equivalent", "interchangeable", "switch to", "save" or "cheaper option"
  // (tests/generic.test.js, GENERIC_BANNED).
  // N1, class A: a product in the file matches; facts: none (no factual claim)
  "generic.lead": slot("Generic, a different product: {generic_name}.", 120),
  // N1, class B: CMS files a value, and no one product matches; facts: none (no factual claim)
  "generic.lead.filed": slot("Generic, a different product.", 40),
  // N1, F1: the figure under F1's label, for the card's quantity; facts: nadac-25
  "generic.figure": slot("{nadac_label} {generic_pack} for {qty_phrase}", 120),
  // variant: generic.figure per unit, when there is no total; facts: nadac-25
  "generic.figure.unit": slot("{nadac_label} {generic_unit}", 120),
  // N1, class B; facts: nadac-25
  "generic.filed.why": slot("CMS lists a corresponding generic on this product's row. We could not match it to one product in the file.", 140),
  // N1, class C; facts: nadac-25
  "generic.none": slot("The NADAC file of {nadac_asof} lists no corresponding generic for this product. That does not prove none exists.", 140),
  // N1: on every row with a figure; facts: none (no factual claim)
  "generic.ask": slot("Ask your pharmacist or prescriber; do not switch on your own.", 70),
  // N1: the brand's highest NADAC is under the generic's lowest; facts: nadac-25
  "generic.brand_lower": slot("In this file the brand's average invoice price is lower than the generic's.", 100),
  // N1: the generic-gap multiple (RULES generic-gap), a bare number before " times"; facts: nadac-25
  "generic.gap": slot("In this file the brand's lowest average invoice price is {multiple} times the generic's highest.", 120),
  // N1: where the row's figure comes from, with its source line, below the figures; facts: nadac-25
  "generic.source": slot("The generic's figure under the name is CMS's: the NADAC file lists it on this brand's own row, in its column Corresponding Generic Drug NADAC Per Unit, with its own effective date.", 200),
  // FX-06; facts: none (no factual claim)
  "panel.group.compare": slot("How the two compare", 34),
  // N5 (decision 95): the panel's same-year records; facts: nadac-34, pd-15
  "panel.group.same_year": slot("The same-year check", 34),
  // N5: the panel's record of the year's first weekly file; facts: nadac-28
  "panel.group.since": slot("Average invoice price, first file of the year", 60),
  // FX-12; facts: nadac-17, nadac-18, nadac-19
  "panel.code2": slot("code 2: CMS's methodology says this code is not currently used, but the file still carries it, so we show it as filed", null),
  // FX-12; facts: nadac-32
  "panel.code1": slot("code 1: calculated from the most recent monthly survey", null),

  // Static pages, titles, metas and OG
  // F1; facts: nadac-25
  "static.title": slot("{name}: {nadac_pack} average invoice price for {qty} {unit_plural}", 70),
  // variant: static.title's range form; cap 90, as the range adds 7 or more characters to a title capped at 70 (shorten the name to fit 70 where the page needs it); facts: nadac-25
  "static.title.range": slot("{name}: {nadac_lo} to {nadac_hi} average invoice price for {qty} {unit_plural}", 90),
  // F1, FX-01; facts: nadac-25
  "static.title.unit": slot("{name}: {nadac_unit} average invoice price per {unit_word}", 70),
  // F1, FX-06, FX-17; facts: nadac-25, pd-20
  "static.meta.partd": slot("{name}: {nadac_pack} average invoice price for {qty_text} (NADAC, {as_of}). Medicare's price is not your price. Part D {pd_year} gross cost: {partd_pack}.", 160, M),
  // F1, FX-06; facts: nadac-25, pb-16
  "static.meta.partb": slot("{name}: {nadac_pack} average invoice price for {qty_text} (NADAC, {as_of}). Medicare's price is not your price. Part B payment limit: {partb_pack}.", 160, M),
  // F1, F3; facts: nadac-25, mfp-35
  "static.meta.mfp": slot("{name}: {nadac_pack} average invoice price for {qty_text} (NADAC, {as_of}). Medicare's price is not your price. {mfp_year} negotiated price: {mfp_pack}.", 160, M),
  // F1; facts: nadac-25, nadac-01
  "static.meta.none": slot("{name}: {nadac_pack} average invoice price for {qty_text} (NADAC, {as_of}), a CMS survey average of retail pharmacies' invoice prices.", 160),
  // F1; facts: nadac-25
  "static.h2.nadac": slot("Average invoice price (NADAC)", 34),
  // FX-06; facts: none (no factual claim)
  "static.h2.medicare": slot("What Medicare's files show", 34),
  // F4; facts: mcd-25
  "static.h2.f4": slot("Estimate: NADAC + median Medicaid fee", 60),
  // N2; facts: none (no factual claim)
  "static.h2.ask": slot("What to ask at the counter", 34),
  // FX-06; facts: none (no factual claim)
  "static.h2.compare": slot("How the two compare", 34),
  // FX-06; facts: none (no factual claim)
  "static.faq.compare": slot("How the two figures are compared", 60),
  // F1; facts: nadac-25, nadac-04, nadac-05
  "static.nadac_sentence": slot("By the CMS NADAC file of {nadac_asof}, the average invoice price is {nadac_pack} for {qty_phrase} ({qty} × {nadac_unit}, rounded to the cent); that price took effect on {nadac_eff}. It is a CMS survey average of retail pharmacies' invoice prices that leaves out discounts and rebates paid off the invoice, and it is not what a pharmacy charges you.", null),
  // variant: static.nadac_sentence's range form; facts: nadac-25, nadac-04, nadac-05
  "static.nadac_sentence.range": slot("By the CMS NADAC file of {nadac_asof}, the average invoice price is {nadac_lo} to {nadac_hi}, depending on the NDC, for {qty_phrase} ({qty} × {nadac_unit}, rounded to the cent); that price took effect on {nadac_eff}. It is a CMS survey average of retail pharmacies' invoice prices that leaves out discounts and rebates paid off the invoice, and it is not what a pharmacy charges you.", null),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-04, pd-14, pd-20
  "static.partd_sentence": slot("Medicare Part D's gross cost in {pd_year} averaged {partd_unit} per {unit_word} for “{partd_names}”, every strength and form sold under that name together: {partd_pack} for {qty_phrase}. It counts plan and patient payments, the dispensing fee and sales tax, before drug-maker rebates (Medicare Part D Spending by Drug, file of {partd_file_date}). Medicare's price is not your price.", null, M),
  // FX-06; facts: pb-01, pb-11, pb-16, pb-17
  "static.partb_sentence": slot("Medicare Part B's payment limit for code {hcpcs}, {quarter}, comes to {partb_unit} per {unit_word}: {partb_pack} for {qty_phrase}. It is the most Medicare allows for the code, including the patient's coinsurance, and it is set for the code, not for this product. Medicare's price is not your price.", null, M),
  // F3; facts: mfp-15, mfp-33, mfp-35
  "static.mfp_sentence": slot("Medicare's {mfp_year} negotiated price is {mfp_unit} per {unit_word}: {mfp_pack} for {qty_phrase} (CMS Medicare negotiated price file of {mfp_file_date}). A Part D plan's price cannot be more than this, plus any dispensing fee. Medicare's price is not your price.", null, M),
  // F4; facts: mcd-20, mcd-25
  "static.f4_sentence": slot("Our estimate, NADAC plus the median Medicaid dispensing fee: {nadac_pack} + {fee} = {f4_total} for one fill of {qty_phrase}. It is not a cash price and not a quote.", null),
  // F1, N1; facts: nadac-25
  "static.generic_nadac": slot("NADAC also lists, on this brand's row, an average invoice price for a corresponding generic, a different product: {generic_unit} per {unit_word}.", 200),
  // F1; facts: nadac-25
  "static.ndc_question": slot("Which NDC (the 11-digit number on the package) is this? The average invoice price for this product runs {unit_range}, depending on the NDC.", null),
  // F1; facts: nadac-25
  "static.th.nadac": slot("Average invoice price per unit", 34),
  // FX-06; facts: none (no factual claim)
  "static.th.medicare": slot("Medicare figure per unit", 34),
  // N7 (decision 92): the name's totals by data year, static pages only; facts: pd-15, pd-20
  "static.total.caption": slot("Medicare Part D total cost under the name {name}, by year, as CMS files it", 120),
  // N7; facts: none (no factual claim)
  "static.th.year": slot("Year", 34),
  // N7; facts: pd-01, pd-15
  "static.th.total": slot("Total cost", 34),
  // N7; facts: pd-15
  "static.th.claims": slot("Claims", 34),
  // N7; facts: pd-15
  "static.th.benes": slot("People with a claim", 34),
  // N7: a cell CMS leaves blank; facts: none (no factual claim)
  "static.td.blank": slot("not filed", 34),
  // N7 (decision 92): what the table is and is not; facts: pd-01, pd-02, pd-03, pd-15, pd-20
  "static.total.note": slot("Every claim of each year, for every strength, form, maker and route under the name, gross, before rebates, with what patients paid. A year's total moves with how many people took the drug, not only with its price, so it is not a price trend. Since January 1, 2024, CMS defines the negotiated price on a Part D claim as the lowest possible payment to the pharmacy, so 2024 and earlier years are not on the same footing. Medicare's price is not your price.", null, M),
  // N7: the table's one source file; facts: pd-20
  "static.total.source": slot("Every year in the table is from one file: CMS Medicare Part D Spending by Drug, {file}, published {pd_asof}, retrieved {retrieved}.", 200),
  // N5 (decision 95): every weekly NADAC value of the year for one NDC, static pages only; facts: nadac-14, nadac-28
  "static.weekly.caption": slot("Average invoice price per {unit_word} of NDC {ndc}, in each weekly NADAC file of {year}", 120),
  // N5; facts: nadac-14
  "static.th.week": slot("Weekly file", 34),
  // N5; facts: nadac-25
  "static.th.week_nadac": slot("Price per unit", 34),
  // N5; facts: nadac-20
  "static.th.week_eff": slot("In effect from", 34),
  // N5: a week the NDC is not in, or priced in another unit; facts: nadac-14
  "static.td.not_listed": slot("not in this file", 34),
  // N5: the chart's text alternative; facts: nadac-14, nadac-28
  "static.weekly.chart": slot("Step chart of the average invoice price per {unit_word} of NDC {ndc} in each weekly NADAC file of {year}, from {lo} to {hi}; every value is in the table below.", 220),
  // Decision 99: the chart's edges, in the page's own text above and below it; facts: none (no factual claim)
  "static.weekly.hi": slot("Highest: {price}", 40),
  // Decision 99; facts: none (no factual claim)
  "static.weekly.lo": slot("Lowest: {price}", 40),
  // N5: which NDC the chart and table follow, and what they do not say; facts: nadac-14, nadac-28
  "static.weekly.note": slot("The chart and table follow one of the product's NDCs, the lower middle by its newest price. Each value is NADAC as filed in that week's file. OpenBill does not say why a price moves, and the NDCs under a product can change from one weekly file to the next.", 260),
  // N5; facts: nadac-28
  "static.weekly.source": slot("Every week is from one file: CMS NADAC, {file}, retrieved {retrieved}.", 200),
  // F1; facts: none (no factual claim)
  "class.h2.list": slot("The products, with their average invoice price per unit", 70),
  // F1, SITE-24 (decision 97: the file and the day it was retrieved); facts: nadac-25
  "jsonld.nadac": slot("CMS NADAC, the average of retail pharmacies' invoice prices, file {file_date} ({source_file}, retrieved {retrieved}), effective {eff}, {state}", null),
  // FX-06; facts: pd-04, pd-20
  "jsonld.partd": slot("Medicare Part D gross cost per unit, {pd_year}, across every strength and form sold under “{partd_names}”, before rebates, not specific to these NDCs; Medicare's price is not your price", null, M),
  // SITE-16 (decision 97); facts: nadac-25
  "index.az.title": slot("Drugs A–Z: {n_az} products, average invoice prices", 60),
  // SITE-16 (decision 97); facts: nadac-25
  "index.az.lede": slot("{n_az} products in the NADAC file of {nadac_asof}, named as NADAC names them, on a page for each first letter. {k_az} of them have a Medicare figure on OpenBill.", null),
  // SITE-16 (decision 97); facts: none (no factual claim)
  "index.class.title": slot("Drug classes: {n_classes} FDA pharmacologic classes", 60),
  // SITE-16 (decision 97); facts: nadac-25 (FDA's classes as the class pages word them, decision 41)
  "index.class.meta": slot("{n_classes} FDA drug classes, each with its products' average invoice price (NADAC, {nadac_asof}) and any Medicare figure. Medicare's price is not your price.", 160, M),
  // SITE-16 (decision 97); facts: nadac-25 (FDA's classes as the class pages word them, decision 41)
  "index.class.lede": slot("The Established Pharmacologic Classes (EPC) that the FDA NDC Directory gives the products in the NADAC file of {nadac_asof}. A product can be in more than one class; {n_unclassed} products have none. Being in one class means FDA describes the drugs' pharmacology the same way, not that one can replace another.", null),
  // SITE-16 (decision 97); facts: none (no factual claim)
  "index.class.link": slot("Browse by drug class (FDA)", 40),
  // J18, SITE-16 (decision 97); facts: none (no factual claim)
  "index.search": slot("Search all drugs", 30),
  // F1; facts: none (no factual claim)
  "class.title": slot("{class_name}: {n_class} products, average invoice prices", 70),
  // F1; facts: nadac-25
  "class.meta": slot("{n_class} {class_name} products: CMS's average invoice price (NADAC, {nadac_asof}), and a Medicare figure for {k_class}. Medicare's price is not your price.", 160, M),
  // F1; facts: nadac-25
  "az.meta": slot("{n_az} drug products {what}: CMS's average invoice price per unit (NADAC, {nadac_asof}), and a Medicare figure for {k_az}. Medicare's price is not your price.", 160, M),
  // F1, FX-06, F4; facts: nadac-25, pd-01, mcd-20, mcd-25
  "og.lines": slot("{kicker} · {name}\nAverage invoice price (NADAC) {nadac_pack} [{nadac_state}]\n{medicare_label} {medicare_pack} [{medicare_state}]\nNADAC + median Medicaid fee {f4_total} [estimated] + {fee} median Medicaid fee, per fill\nMedicare's price is not your price. NADAC file of {nadac_asof}.", null, M),
  // variant: og.lines' second row without a Medicare figure; facts: none (no factual claim)
  "og.medicare_unknown": slot("Medicare figure  We don't know yet", 60),
  // F1, FX-06; facts: nadac-25, pd-01, mcd-25
  "og.alt": slot("{name}, {kicker_lower}: average invoice price (NADAC) {nadac_pack}, {nadac_state}; {medicare_label} {medicare_pack}, {medicare_state}; NADAC + median Medicaid fee {f4_total}, estimated. Medicare's price is not your price.", null, M),
  // variant: og.alt's Medicare clause without a Medicare figure; facts: none (no factual claim)
  "og.alt.medicare_unknown": slot("Medicare figure: we don't know yet", 60),
  // F1, FX-06; facts: nadac-25
  "og.page_alt": slot("OpenBill: average invoice prices (NADAC) and Medicare's figures for US drugs, with a source and date on every number. Medicare's price is not your price.", 200, M),
  // F1, FX-06, F4, SITE-22 (decision 97: the site's card shows no drug's figures); facts: none (no factual claim)
  "og.image_alt_site": slot("OpenBill preview card: public US drug price figures, each with its source and date, for the average invoice price (NADAC), a Medicare figure and the NADAC + median Medicaid fee estimate. No drug's price is on it. Medicare's price is not your price.", null, M),
  // SITE-22 (decision 97); facts: none (no factual claim)
  "og.site_head": slot("Public US drug price figures, each with its source and date", 70),
  // SITE-22 (decision 97); facts: nadac-25, pd-01, mcd-25
  "og.site_sub": slot("{n_products} drug products in the NADAC file of {nadac_asof}: the average invoice price (NADAC), a Medicare figure where CMS has one, and the NADAC + median Medicaid fee estimate.", 200),
  // F1; facts: none (no factual claim)
  "og.site": slot("OpenBill: public US drug price figures, each with its source and date. Medicare's price is not your price.", 160, M),
  // FX-03; facts: nadac-14
  "og.week": slot("NADAC file of {nadac_asof}", 40),

  // Methodology
  // FX-06; facts: none (no factual claim)
  "method.rule.compare.title": slot("How the two figures compare", 60),
  // FX-06; facts: pd-20, pb-02, mfp-18
  "method.rule.compare.summary": slot("A Medicare figure per unit divided by the average invoice price per unit (NADAC), always estimated; never against a negotiated price or the NADAC + median Medicaid fee estimate.", null),
  // FX-06; facts: none (no factual claim)
  "method.rule.compare.formula": slot("multiple = Medicare figure per unit ÷ average invoice price per unit (NADAC), in the same unit", null),
  // FX-06, FX-05, FX-04, FX-01; facts: pd-15, pd-20, pd-04, pb-01, pb-02, nadac-04, mfp-18
  "method.rule.compare": slot("How the two figures compare: a Medicare figure per unit divided by the average invoice price per unit (NADAC). 4.9 times means the Medicare figure is 4.9 times the average invoice price; 20% below means it is 0.8 times. It is always labeled estimated: Part D's figure is a past year's gross cost averaged across every strength and form under one name, with the dispensing fee and the patient's share in it, before drug-maker rebates; Part B's limit starts from makers' sales prices net of many discounts. Neither is like for like with an invoice price, and the multiple does not show what anyone paid or kept. There is no multiple against a negotiated price or against the NADAC + median Medicaid fee estimate. The card also shows none, and says why, when one Part D average does not fit every product under its name, when NADAC moved threefold or more in the current year's files, when the quantity is a placeholder, or when the total is under 1 cent. A gap of 20 times or more, or a fifth or less, keeps its multiple but leads with a warning.", null),
  // FX-05, FX-04; facts: pd-04, pd-16, pd-17, nadac-12
  "method.rule.extreme": slot("Very large or very small comparisons. An estimated comparison of 20 times or more, or a fifth or less, leads with “These two figures may not measure the same thing”. At that size the two figures may not describe the same unit or product: Part D may count a unit differently from NADAC, average in strengths that cost far more or far less than this one, or come from a year before a large price change. The multiple is still shown, with the warning; it is never hidden. The card does not lead with a plain comparison sentence for it.", null),
  // FX-06; facts: none (no factual claim)
  "method.extreme.lead": slot("instead of the plain comparison sentence", null),
  // FX-06; facts: none (no factual claim)
  "compare.extreme.record_reason": slot("the Medicare figure is {threshold} or more times the average invoice price | the Medicare figure is {threshold} times the average invoice price or less", null),
  // F3, FX-11, FX-06; facts: mfp-25, mfp-33, pd-04, pd-16, od-05, pb-11, pb-19
  "method.rule.reference": slot("Which Medicare figure is shown. The negotiated price when every NDC of the product has one in force; otherwise Part D's gross cost per unit when it is usable; otherwise Part B's payment limit per unit; otherwise none, with the reason. A negotiated price is attached to an NDC only through its own NDC-9. When some but not all of a product's NDCs have one, the card shows Part D's figure and says how many do. Part D's figure is used when the product joins one Part D name safely, in the same unit, with a value for the data year and no CMS outlier flag. Part B's limit is used when there is no usable Part D figure and the NDC is in Part B's NDC-to-billing-code list under one code whose billing unit converts to the NADAC unit. A pen or cartridge whose only link is a pump-insulin code gets no Part B figure. When none fits, the card says “We don't know yet” and gives one reason.", null),
  // F4; facts: none (no factual claim)
  "method.rule.f4.title": slot("NADAC plus the median Medicaid dispensing fee", 60),
  // F4; facts: mcd-10, mcd-17, mcd-20, mcd-25
  "method.rule.f4.summary": slot("Estimate: the NADAC total for the amount shown, rounded to the cent, plus $10.50 once per fill, the median professional dispensing fee of 50 state Medicaid fees (49 states and DC, each on its lowest standard tier; Texas has no dollar figure), from CMS's table for the quarter ending September 2026. Always estimated. Not a cash price. Nothing is compared with it as a multiple.", null),
  // F4; facts: mcd-20, mcd-25
  "method.rule.f4.formula": slot("estimate = quantity × NADAC per unit, rounded half-up to the cent, + $10.50 per fill", null),
  // F3; facts: mfp-02, mfp-25, mfp-28, mfp-33, mfp-34, mfp-38
  "method.rule.negotiated": slot("Medicare negotiated price (maximum fair price). The per-unit maximum fair price CMS lists for the package's NDC-9, in force today on the card and on the NADAC file date on the static pages, times the quantity; shown as information, never divided by NADAC. Formula: negotiated price total = quantity × the NDC-9 per-unit price in force, rounded half-up to the cent. Rows whose end date is before their start date are void and ignored. A price is attached to an NDC only through its own NDC-9, never to every NDC of a product. CMS's 30-day figure is shown only as CMS's own number, never as a package price.", null),
  // FX-05; facts: pd-04, pd-14, pd-17
  "method.rule.name_wide": slot("When one Part D average does not fit every product under its name. Part D gives one claims-weighted average for every strength and form under a name. The card shows no multiple for a product when the name's products read in opposite directions against it, when their middle invoice prices are three or more times apart, or when the average is 1.5 or more times the average of the maker at the middle of the name's claims. It shows both figures and says which test applied.", null),
  // FX-04; facts: nadac-28, nadac-14, nadac-12
  "method.rule.time_gap": slot("When NADAC moved a lot. A Part D figure is a past year's. When any NDC of a product, or the product's weekly middle NADAC, moved threefold or more across the weekly files of the current NADAC year, the card shows both figures and no multiple, with the lowest and highest weekly values and their dates. It never says why a price moved. This test sees only the current year's files, so every Part D sentence also names both years.", null),
  // N5 (decision 95), amends decisions 1 and 26; facts: nadac-34, pd-04, pd-01, pd-02, pd-03, pd-15
  "method.rule.same_year": slot("The same-year check. A Part D figure is one calendar year's average, and the card's NADAC is from the current NADAC year's file, so part of a gap between them can be time. The same-year check divides Part D's average per unit for its data year by NADAC in one weekly file of NADAC's own file of that year: the first weekly file on or after 1 July, standing in for the whole year. Of the product's NDCs priced in that file in today's unit, it takes the lower middle value, as filed. It is an estimate: one file is not the year's average, Part D still averages every strength and form under its name, and it still counts the dispensing fee, sales tax and the patient's share, before rebates. It shows under the comparison on a Part D card that compares, and on a card that shows no multiple because NADAC moved a lot in the current NADAC year. It never shows against a negotiated price, for a Part D average that does not fit the name's products, for a total under a cent, or before the reader sets the amount on a card that starts at a stand-in. When the two multiples are more than 1.25 times apart and the same-year one is much nearer 1, a card that compares leads with “Most of this gap is time.” It never says why a price moved.", null),
  // N5 (decision 95); facts: nadac-14, nadac-28
  "method.rule.since_january": slot("Since January. When a product's NADAC moved by a quarter or more across the weekly files of the current NADAC year (in each file, the lower middle of its NDCs' values; the highest of those is 1.25 times the lowest or more), the card adds the product's NADAC in the year's first weekly file next to today's, both as filed, for the amount shown. It shows only when every NDC of the product in that first file had the same value there, the card has one NADAC price today, and the two differ. It gives the dates of both files and nothing else: it never says why a price moved, and the NDCs under a product can change from one weekly file to the next. The static drug pages draw every weekly value of the year and list each one in a table.", null),
  // FX-01, N2 (decision 85); facts: nadac-25
  "method.rule.paid.summary": slot("What you were quoted or charged. The amount you type, set among the card's figures for the same amount, lowest first, with one sentence giving its difference in dollars from the average invoice price (NADAC); withheld while the quantity is a placeholder.", null),
  // FX-01, FX-06, F4, N2 (decision 85); facts: nadac-25, pd-02, pb-03, mfp-15
  "method.rule.paid": slot("Type the amount, and the card lists it among its own figures for the same quantity, lowest first: the generic's average invoice price where CMS files one on a brand's rows, this product's average invoice price, the NADAC + median Medicaid fee estimate, and the Medicare figure. Equal figures keep that order, and yours comes last among equals. Each figure keeps its state and its source, and a figure the card does not have is listed last as one we don't know yet. The rows are not built alike: Part D's figure includes the dispensing fee and the patient's share, Part B's limit includes the patient's coinsurance, and a negotiated price is the most a Part D plan's price can be, plus any dispensing fee. One sentence gives the difference in dollars between your amount and the average invoice price, this product's and the generic's, worked out from unrounded totals; a range across NDCs reads \"$x to $y more\". It does this only when the quantity is one you set, one FDA lists for a package, or the stated starting number of 30, which it asks you to check; never on a placeholder. It shows no multiple, no difference from the estimate or from a Medicare figure, and no row is marked by its place. OpenBill never sends or saves it; it is kept in this page’s address after the #, so your browser’s history keeps it like any other page you visit. Insurance, coupons and discounts change what people pay, so this is a question to ask your pharmacy, not proof of a mistake.", null),
  // N1 (decision 84); facts: none (no factual claim)
  "method.rule.generic.title": slot("A brand's generic on file", 60),
  // N1 (decision 84); facts: nadac-25
  "method.rule.generic.summary": slot("A brand's lowest average invoice price (NADAC) per unit divided by the highest NADAC that CMS lists for its corresponding generic on the brand's own rows; both are filed in the same NADAC file, per the same unit, so the multiple is derived.", null),
  // N1 (decision 84); facts: nadac-25
  "method.rule.generic.formula": slot("multiple = the brand's lowest NADAC per unit ÷ the highest Corresponding Generic Drug NADAC Per Unit on its rows, in the same unit; shown only when the brand's lowest is above it, and never on a placeholder quantity", null),
  // N1 (decision 84); facts: nadac-25
  "method.rule.generic": slot("On many brand rows, the NADAC file also lists the average invoice price of a corresponding generic, in its column Corresponding Generic Drug NADAC Per Unit, with its own effective date. A brand's card shows that figure in a row under its name, as a different product, for the card's quantity, with its own chip and source line, and with the line “Ask your pharmacist or prescriber; do not switch on your own.” The row links to a generic's card only when one product in the file fits exactly: NADAC classes all its package codes generic; FDA lists the same dosage forms, routes and strengths for it as for the brand; its name marks the same release (such as extended or delayed) and device (pen, vial, cartridge or syringe) and carries every number in the brand's name; it is priced per the same unit; and its own NADAC prices span every value CMS lists on the brand's rows. When several fit, the one with the most package codes is linked. When none fits, the row gives CMS's figure without a link and says so. A product that only shares FDA's generic name with the brand, with no value from CMS, is never named as its generic. When no row of the brand carries a value, the row says the NADAC file lists no corresponding generic, which does not prove none exists. A product NADAC classes generic gets no row, and neither does a biologic. When the brand's lowest average invoice price is above the generic's highest, the card says how many times; when the brand's highest is below the generic's lowest, it says the brand is lower in this file. No pharmacist has yet read the pairs this rule links.", null),
  // FX-03; facts: nadac-14, nadac-31, pb-17, mfp-35, mfp-37
  "method.rule.freshness": slot("A NADAC figure is stale after 14 days, because CMS posts a new file every week, and out of date after 60 days, when the card says not to rely on it. Part B limits are stale 100 days after their quarter starts; a Part D data year is stale 913 days after it ends. A negotiated price is shown only on the dates its file row covers.", null),
  // FX-01, FX-02; facts: none (no factual claim)
  "method.qty.summary": slot("Starting quantity: for an oral tablet or capsule priced per EA, the count in one package when every FDA-listed NDC gives the same count under 30, otherwise 30; for a product priced per ML or GM, the amount in one package when every FDA package description agrees; anything else starts at Medicaid's average fill for the product when it is known, otherwise at 1 unit, a placeholder; at either, the card asks for the amount on your label and shows no comparison until you set it.", null),
  // F1; facts: nadac-25, nadac-14
  "method.qty.nadac_gloss": slot("NADAC (National Average Drug Acquisition Cost, CMS's survey average of retail pharmacies' invoice prices, posted weekly)", null),
  // FX-01; facts: none (no factual claim)
  "method.qty.rule30": slot("it starts at 30, a starting number, not your prescription", null),
  // FX-02; facts: none (no factual claim)
  "method.qty.fda_count": slot("When every NDC of the product that FDA's NDC Directory lists gives the same count in one package, and that count is under 30, the card starts at that count instead and offers it first, before 30, 60 and 90.", null),
  // N4 (decision 94); facts: sdud-01
  "method.qty.fill": slot("A product that is not an oral tablet or capsule, with no one package amount to start from, starts at Medicaid's average fill instead when it is known (see Medicaid's average fill below), rounded to one decimal. The card says it is Medicaid's average and not your prescription, and, as on a placeholder, shows no multiple, no NADAC + median Medicaid fee estimate and no paid difference until you tap a number or type the amount on your label. Until then its two totals are set smaller, and a brand's generic is given per unit, because the fill is the brand's own and not the generic's; the link to the generic opens it at its own start. An oral tablet or capsule keeps 30, 60 and 90 and shows the fill on a line of its own, which never changes the quantity.", null),
  // N4 (decision 94); facts: none (no factual claim)
  "method.rule.fill.title": slot("Medicaid's average fill", 40),
  // N4; facts: sdud-01, sdud-03
  "method.rule.fill.summary": slot("Medicaid's average fill: the units state Medicaid programs reimbursed for a product, divided by its prescriptions, over the newest four quarters of CMS State Drug Utilization Data.", null),
  // N4; facts: sdud-01, sdud-02, sdud-03
  "method.rule.fill.formula": slot("average fill = units reimbursed ÷ prescriptions, each summed over the national rows (State XX) of the newest four quarters for the product's NDCs whose rebate program unit type is NADAC's unit; no fill under 11 prescriptions, when NDCs in another unit carry more than a tenth of the prescriptions, under half of FDA's smallest package (not for oral tablets and capsules), or over 10 times FDA's largest package or 1,000 each, 5,000 mL or 1,000 g; and none when the amount reimbursed for the units is under a quarter of NADAC's price for the same units, or, less $22.17 a prescription (the highest state dispensing fee in CMS's table), over 20 times it", null),
  // N4; facts: sdud-01, sdud-02, sdud-03
  "method.rule.fill.description": slot("State Medicaid programs report to CMS, for every NDC they reimburse, how many units they paid for and on how many prescriptions, each quarter; CMS publishes this as State Drug Utilization Data, with national totals on the rows whose state is XX. For each product OpenBill adds up the units and the prescriptions of its NDCs over the newest four quarters and divides one by the other: the average amount of one Medicaid prescription of that product. It is an average over many people's prescriptions, not yours, and the card says so. CMS hides any count under 11 prescriptions, so those rows add nothing. CMS counts each NDC's units in its unit type in the Medicaid Drug Rebate Program, which is not always NADAC's pricing unit: an inhaler may be counted per inhaler or in grams, a cream in tubes or in grams. So an NDC counts only when its one unit type in those quarters is NADAC's unit (tablets, capsules, patches and suppositories count as each). The others are left out, and when they carry more than a tenth of the product's prescriptions there is no fill. A fill under half of the smallest package FDA's NDC Directory lists (for anything but oral tablets and capsules, whose packages are pharmacy stock bottles), over 10 times the largest, or over 1,000 each, 5,000 mL or 1,000 g is taken as a unit mismatch and not shown. CMS files the amount reimbursed too, and it shows units that are not NADAC's even when the unit type matches: Avonex is counted per syringe where NADAC prices the kit of four. So there is no fill when that amount is under a quarter of NADAC's price for the same units (no fee makes it lower), or, after setting aside the highest state dispensing fee for each prescription ($22.17, Alaska's upper tier), over 20 times it; the factor is wide because Medicaid reimburses new generics and clinic-given injectables at several times NADAC. Nor is there one when fee-for-service and managed care, each with over a tenth of the prescriptions, come to amounts a prescription more than 3 times apart: they are counting different units, as when one counts a pack and the other its daily blisters. The card shows the fill to one decimal; the record keeps the exact quotient. With no fill the card says We don't know yet.", null),
  // FX-01; facts: none (no factual claim)
  "method.qty.placeholder": slot("When the card starts at 1 because nothing says how much one package holds, that 1 is a placeholder: the card says so, shows the price for 1 unit, and shows no multiple, no NADAC + median Medicaid fee estimate and no paid difference until you set the amount on your label.", null),
  // FX-06; facts: none (no factual claim)
  "method.state.derived": slot("Worked out from filed figures by a stated rule (for example, quantity × price per unit).", null),
  // F1; facts: nadac-25
  "method.shows.nadac": slot("<strong>The average invoice price (NADAC).</strong> {nadac_measures} The figure is CMS's NADAC (National Average Drug Acquisition Cost).", null),
  // F3, FX-06; facts: mfp-33, pd-20, pb-11
  "method.shows.medicare": slot("<strong>A Medicare figure for the same drug.</strong> Medicare's negotiated price where one is in force for every NDC of the product; otherwise Part D's gross cost per unit in its latest data year ({pd_year} in this build); otherwise the Part B payment limit for the current quarter, converted to the same unit. Which one is used is a rule below.", null),
  // FX-06; facts: none (no factual claim)
  "method.shows.compare": slot("<strong>How the two compare.</strong> The Medicare figure divided by the average invoice price, as a multiple in one plain sentence, always estimated, or the reason none is shown.", null),
  // F4; facts: mcd-20, mcd-25
  "method.shows.f4": slot("<strong>NADAC + median Medicaid fee.</strong> The NADAC total for the amount shown plus $10.50, the median state Medicaid dispensing fee, once per fill. It is always estimated, and it is not a cash price (the rule).", null),
  // FX-01, N2 (decision 85); facts: none (no factual claim)
  "method.shows.paid": slot("<strong>What you were told or charged, if you type it.</strong> Your own amount, listed among the card's figures for the same amount, lowest first, with its difference in dollars from the average invoice price. It stays in your browser (the rule).", null),
  // N2 (decision 85); facts: none (no factual claim)
  "method.shows.ask": slot("<strong>What to ask at the counter.</strong> A few questions for that product and amount, such as the cash price, the generic CMS lists for a brand, a partial fill, and what you would pay under your Medicare plan. They ask; they never say a price is wrong. Copying them copies the product's name, the amount, the questions and the NADAC file's date, never your own amount. Each drug page lists the same questions (which ones, and when).", null),
  // N2 (decision 85): methodology.html#what-to-ask; facts: none (no factual claim)
  "method.ask.intro": slot("Every card lists a few questions to ask the pharmacy about that product and quantity, under “What to ask”, and every drug page lists the same ones right after its card. They come from one rule, in src/core/counter.js. They ask: none says a price is wrong, and none says a pharmacy must do something. They come in this order, each only when its condition holds:", null),
  // N2 (decision 85): when each question is asked; facts: pb-05, pb-08 (Part B), mfp-16, help-10 (the insulin limit), help-06 (the payment plan)
  "method.ask.when": slot("The cash price | always: for the quantity on the card, or, while the card does not know how much one package holds, for the amount prescribed || The generic | on a brand whose rows carry the corresponding generic CMS files: by name when the card links that generic, otherwise whether this is the brand or a generic || Which package (NDC) | when this product's NDCs have different average invoice prices in one unit, with that range || A partial fill | for a tablet or capsule at a known quantity, asked as whether the pharmacy does one at all, because not every pharmacy does || How much is in the package | for a product priced per mL or per gram || The shelf price | for a product sold without a prescription || Your Medicare share | by the card's Medicare figure: your Part D plan's copay or coinsurance (the Part D average is not what you pay); whether your Part D cost sharing is based on a negotiated price for its year; or Part B coverage in your setting and your share || The insulin limit | for an insulin: under Medicare, covered insulin costs no more than $35 for a one-month supply || The Medicare Prescription Payment Plan | with a Part D figure or a negotiated price: it can spread the cost over the year, and it does not lower the cost", null),
  // N2 (decision 85); facts: none (no factual claim)
  "method.ask.after": slot("After them the card says “{context}”, and that the questions are about price, not medical advice. “Copy these questions” copies the product's name, the quantity, the questions and the NADAC file's date, never an amount you typed. Where the browser can share, “Share these questions” shares the same text without the page's address, which can hold your amount. No question cites a law.", null),
  // F1, FX-06; facts: nadac-25, pd-20, pb-16, mfp-16
  "method.notshown.your_price": slot("<strong>Your price.</strong> NADAC is an average of retail pharmacies' invoice prices, not what a pharmacy charges you. Medicare's figures are reference figures from CMS files: Part D's gross cost per unit for a past year, Part B's payment limit for the current quarter, and the negotiated price for drugs in Medicare's negotiation program. None of them is what a patient pays. What you pay depends on your pharmacy, your insurance, your deductible and the quantity you are given. Medicare's price is not your price.", null, M),
  // F4; facts: none (no factual claim)
  "method.notshown.cash": slot("<strong>Cash prices, pharmacy list prices or insurers' prices.</strong> No government file publishes them. The companies and pharmacies that publish cash prices forbid storing or copying them, so OpenBill shows none. The NADAC + median Medicaid fee figure is a calculation from public files; it is not a price any pharmacy charges.", null),
  // F1; facts: none (no factual claim)
  "method.example.nadac_dt": slot("Average invoice price (NADAC)", 34),
  // FX-06; facts: none (no factual claim)
  "method.example.compare_dt": slot("How the two compare", 34),
  // F4; facts: none (no factual claim)
  "method.example.f4_dt": slot("NADAC + median Medicaid fee for {qty} {unit_plural}", 60),
  // F4; facts: mcd-17, mcd-20, mcd-25
  "method.f4.params": slot("Applied to | the NADAC total for the amount shown: quantity × NADAC per unit, rounded half-up to the cent || Fee | $10.50, once per fill: the median professional dispensing fee of the 50 states and DC (Texas left out), each on its lowest standard tier || Source | CMS, Medicaid Covered Outpatient Prescription Drug Reimbursement Information by State, quarter ending September 2026 (page updated 2026-10-22) || State | estimated, always", null),
  // F4; facts: mcd-25
  "method.f4.worked": slot("In this build, for {qty} {unit_plural} of {name}: the NADAC total is {nadac_pack}; with the {fee} median Medicaid dispensing fee the estimate is {f4_total}.", null),
  // F4; facts: mcd-09, mcd-16, mcd-19
  "method.f4.not": slot("It is not a cash price, and not a price any pharmacy quoted or charged. | It is not what Medicaid pays: each state sets its own rule for the drug's cost, often the lowest of several figures, and the table does not describe what Medicaid managed-care plans pay pharmacies. | It is not a Medicare or insurance price. | It is not compared with NADAC or with Medicare's figure as a multiple. It is NADAC plus a fee, so a multiple would only measure the fee.", null),
  // F4, FX-01; facts: none (no factual claim)
  "method.f4.coverage": slot("{n_f4} of {n_products} products have this estimate at their starting quantity. The others show “We don't know yet”, because their quantity is a placeholder or they have no pack total.", null),
  // F4; facts: mcd-09, mcd-25, mcd-26
  "method.limit.f4": slot("<strong>The NADAC + median Medicaid fee figure is a model.</strong> It adds one median state fee to NADAC, which is a survey average of retail pharmacies' invoice prices. Real fees run from $8.30 to $22.17 by state and tier, real ingredient payments follow each state's own rule, and cash prices are set by each pharmacy. So it shows the shape of one public payment method, not what you will be charged (the rule).", null),
  // F1; facts: nadac-01, nadac-04, nadac-20, nadac-25
  "method.limit.nadac": slot("<strong>NADAC is a survey average.</strong> It averages retail community pharmacies' invoice prices in CMS's survey, leaving out discounts and rebates paid off the invoice. A given pharmacy may buy for more or less, and NADAC says nothing about what a patient pays.", null),
  // F1; facts: none (no factual claim)
  "method.drug_pages.table": slot("the average invoice price per unit and its Medicare figure per unit", null),
  // F4, FX-06; facts: none (no factual claim)
  "method.drug_pages.shared": slot("how the starting quantity, the comparison and the NADAC + median Medicaid fee estimate are worked out", null),
  // F2; facts: pd-01, pd-02, pd-03, nadac-04, pd-08, pd-10, pd-11, pd-12
  "method.who_keeps": slot("Who keeps the difference. The gap between a Medicare figure and NADAC does not show anyone's profit. Part D's figure includes the dispensing fee, sales tax and the patient's share and is before drug-maker rebates; NADAC is invoice prices without discounts and rebates paid off the invoice. No public file says how the difference is split among the pharmacy, the plan and its pharmacy benefit manager (PBM). HHS's Office of Inspector General found that in its 2023 sample, plans' payments to pharmacies at the counter were above NADAC on average (15% above for vertically integrated plans and 8% for others), and warned that this leaves out later adjustments to what pharmacies were paid and that the full effects of vertical integration (common ownership of plans, PBMs and pharmacies), especially on pharmacies, are unknown. From 2027, plans must report to CMS the incentive payments and other fees paid to pharmacies.", null),
  // F1; facts: nadac-01, nadac-02, nadac-03, nadac-04, nadac-05, nadac-06, nadac-07, nadac-08, nadac-09, nadac-10, nadac-11, nadac-12, nadac-13, nadac-14, nadac-20, nadac-22, nadac-25, nadac-30, nadac-33
  "method.source.nadac": slot("NADAC (National Average Drug Acquisition Cost) is published by CMS. Each month its contractor, Myers and Stauffer, asks a random sample of retail community pharmacies, independent and chain, for their purchase invoices; answering is voluntary, so those who answer may not match the sample. NADAC averages the invoice prices: a discount printed on the invoice line is counted, but discounts and rebates paid off the invoice are left out, and pharmacies are asked to leave out 340B purchases. Closed-door pharmacies and mail-based specialty pharmacies are not surveyed. Independent and chain pharmacies count the same, costs more than two standard deviations from the mean are dropped by default, and a rate can rest on as few as five observations when the costs are close together. Generic rates are currently a three-month moving average, with no end date set; a brand rate can move when the list price moves. Rates are posted about two months after the invoices they use, and the file is replaced in full every week. Because it is an average, some pharmacies buy below it and some above it. It is not any one pharmacy's final cost, and it is not what a pharmacy charges you. How many pharmacies answer the survey now, we don't know yet: the only count CMS published that we found is from 2017.", null),
  // F1; facts: nadac-25, nadac-04
  "method.source.nadac.measures": slot("A CMS survey average of retail pharmacies' invoice prices for a drug, per unit, leaving out discounts and rebates paid off the invoice.", 200),
  // N5 (decision 95): NADAC's own file of Part D's data year; the numbers are this build's
  // (sources.nadac_same_year); facts: nadac-34, nadac-14
  "method.source.nadac_same_year": slot("The same-year check reads NADAC's own file of the year Part D's figures cover, {pd_year}: CMS keeps one file per calendar year holding every weekly file of that year, {weeks} of them from {first_week} to {last_week}. OpenBill reads the first weekly file on or after 1 July, {mid_week}, and each NDC's value in it as filed. One file stands in for the year: over the {ndcs} NDCs priced in their current unit in every weekly file of {pd_year}, the value in the file of {mid_week} differs from the mean of all {weeks} by {median}% at the median and {p90}% at the 90th percentile. The weekly file replaces the whole list each week, so an NDC priced today may not be in that file, and then the product has no same-year figure.", null),
  // N5; facts: nadac-34
  "method.source.nadac_same_year.measures": slot("NADAC's own file of Part D's data year: every weekly file of that year, of which the same-year check reads one, the first on or after 1 July.", 200),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-04, pd-05, pd-06, pd-07, pd-14, pd-15, pd-16, pd-17, pd-18, pd-19, pd-20
  "method.source.partd": slot("Medicare Part D Spending by Drug gives, for each brand and generic name, the year's total spending and an average spending per dosage unit, the smallest amount dispensed, such as a tablet, gram or milliliter. Spending is gross drug cost: the ingredient cost, the dispensing fee and sales tax, counting plan and patient payments together. It is before drug-maker rebates and other price concessions, which CMS is not allowed to publish. The per-unit average is worked out strength by strength, weighted by each one's share of claims, and given as one figure for every strength, form and route under the name; a '*' on the name means routes with different unit prices are mixed. Over-the-counter drugs and drugs with fewer than 11 claims are not in the file. The file does not say whether Extra Help amounts count as patient payments, so we don't know. Because it adds the plan's and the patient's payments together, it is neither one's share alone. Since January 1, 2024, CMS defines the negotiated price on a Part D claim as the lowest possible payment to the pharmacy, so Part D figures before and after 2024 are not on the same footing.", null),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-04, pd-20
  "method.source.partd.measures": slot("Medicare Part D's gross cost per dosage unit for one calendar year: plan and patient payments with the dispensing fee and tax, before rebates, averaged across every strength and form under one name.", 200),
  // N7 (decision 92); facts: pd-01, pd-02, pd-03, pd-04, pd-05, pd-15, pd-20
  "method.partd_total": slot("Part D Spending by Drug also gives each name's total spending for the year, every strength, form, maker and route together. A card shows it as Medicare Part D total cost, after its own figures, whether or not it has a Medicare figure of its own, and only when the FDA brand name of every NDC on the card is, letter for letter, a name CMS files on one row of its own, no NDC on the card is sold without a prescription, and every NDC joined to a Part D figure is joined to that same name. A name CMS also files with a '*' (one row for the routes it averages together, another for the rest) has no total here, since neither row is every strength and form. Nor has a card with no Part D figure whose reason is that more than one Part D row could fit it, that CMS files it under another name, or, for a generic, that CMS's row of that name lists another generic name than FDA does. Where CMS flags the name's average per unit as an outlier, the total is shown with a line that says so, because the same claims are in it. A search for a brand name that NADAC does not list shows the same total. It is a figure for the name, never for the product, a pack or a unit, so it is never divided, never compared with an invoice price and never added up in My list. It is gross, before rebates, and includes what patients paid. Medicare's price is not your price.", null, M),
  // FX-06; facts: pb-01, pb-02, pb-05, pb-07, pb-08, pb-11, pb-12, pb-13, pb-14, pb-15, pb-16, pb-19, pb-20, pb-21
  "method.source.partb": slot("For most drugs it covers, Medicare Part B's payment limit is 106% of the average sales price (ASP) the makers report, per billing unit, set each quarter. ASP is net of many price concessions, such as discounts, so it is on a different basis from NADAC's invoice prices. The limit is the full allowed amount: it includes the patient's coinsurance, up to 20% after the deductible in most cases and lower for some drugs. CMS applies any 2% sequestration cut to Medicare's share only, after coinsurance; whether that cut applies to 2026 dates of service, we don't know yet. The October 2026 limits are built on sales data from the second quarter of 2026. Being in the file does not mean Medicare covers a product. Part B covers insulin only when it is used with a pump covered as medical equipment; insulin taken with a pen is a Part D drug, if the plan covers it.", null),
  // FX-06; facts: pb-01, pb-06, pb-16
  "method.source.partb.measures": slot("The Medicare Part B payment limit per HCPCS billing unit for one quarter, usually 106% of the average sales price; it includes the patient's coinsurance, and the coinsurance percentage is listed with it.", 220),
  // F3; facts: mfp-01, mfp-05, mfp-06, mfp-07, mfp-08, mfp-09, mfp-25, mfp-33, mfp-34, mfp-49, mfp-50, mfp-51
  "method.source.mfp": slot("Medicare's drug price negotiation sets a maximum fair price for selected drugs; this page calls it the negotiated price. CMS publishes it per unit, such as per tablet, for each NDC-9, the first nine digits of the NDC. Its 30-day price divided by the average units in a 30-day supply gives that unit price, so the 30-day price is not a package price. OpenBill matches it by NDC-9 and shows it only for the NDCs it covers, on the dates it applies: 10 drugs have prices in force in 2026, 21 will on 2027-01-01 and 28 on 2028-01-01, and a price can change each January 1 (Eliquis's, for one, rises for inflation). Stelara, Entresto, Xarelto and NovoLog/Fiasp leave the program on 2027-01-01, and Farxiga, Januvia, Janumet, Ofev and Pomalyst on 2028-01-01. Of the 15 drugs selected for 2028, 12 have prices from 2028-01-01, Tradjenta has a renegotiated one, and Xeljanz and Xolair were dropped before a price was set. A discount off list price is not the same as lower spending: CMS estimated the ten 2026 prices together would have meant 22% lower net spending. There is no multiple against the negotiated price.", null),
  // F3; facts: mfp-02, mfp-33
  "method.source.mfp.measures": slot("The maximum fair price Medicare negotiated for each selected drug, per unit for each NDC-9, with the dates each price applies.", 200),
  // F4; facts: mcd-14, mcd-16, mcd-17, mcd-18
  "method.source.fees": slot("CMS's table of Medicaid outpatient drug reimbursement by state, updated each quarter, gives each state plan's ingredient-cost basis and professional dispensing fee for fee-for-service payment. This build uses the quarter ending September 2026.", null),
  // N4 (decision 94): what the State Drug Utilization Data measures; facts: sdud-01, sdud-02
  "method.source.sdud.measures": slot("How many units of each NDC state Medicaid programs reimbursed, and in how many prescriptions, each quarter. OpenBill reads the national rows (State XX) of the newest four quarters.", 220),
  // N4: what the rebate program product file supplies here; facts: sdud-03
  "method.source.mdrp.measures": slot("Each NDC's unit type in the Medicaid Drug Rebate Program (tablet, capsule, each, milliliter or gram, and a few more), the unit the utilization data counts it in.", 200),
  // N4: the methodology's source paragraph for SDUD; facts: sdud-01, sdud-02, sdud-03
  "method.source.sdud": slot("A quarter's row for an NDC is left blank when it covers fewer than 11 prescriptions, so a product sold in small numbers can have no average fill. Units are counted in the NDC's rebate program unit type, so OpenBill uses a product's fill only when its NDCs' unit types agree with NADAC's unit.", 300),
  // F4; facts: mcd-14, mcd-16, mcd-18
  "method.source.fees.measures": slot("Each state's Medicaid professional dispensing fee for fee-for-service fills, from CMS's quarterly table of state reimbursement methods.", 200),
  // F4; facts: mcd-14
  "source.fees.name": slot("CMS state Medicaid reimbursement table", 40),

  // README, press kit and archive
  // F1; facts: none (no factual claim)
  "readme.h1": slot("# OpenBill: public US drug price figures on one offline page, each with a source, a state and a date", 120),
  // F1, FX-06; facts: none (no factual claim)
  "readme.gif_alt": slot("A six-second clip of the OpenBill card: the search box types aripiprazole, the card for ARIPIPRAZOLE 10 MG TABLET resolves, the average invoice price (NADAC) appears, a rule draws, Medicare Part D's 2024 gross cost lands, the comparison between them counts up, and the source lines fade in. It is rendered from the live site's data on every deploy.", null),
  // F1, F2, FX-04, FX-06, FX-13; facts: nadac-04, nadac-05, nadac-25, nadac-28, pd-01, pd-02, pd-03, pd-04, pd-11
  "readme.showcase": slot("**For 30 aripiprazole 10 mg tablets, the average invoice price is $3.71 (CMS NADAC, file of 2026-12-02). Medicare Part D's 2024 gross cost, one average per tablet across all strengths, comes to $46.50 for 30: 12.5 times as much, `estimated`.** The two figures are from different years. Part D's includes the dispensing fee, sales tax and the patient's share, before drug-maker rebates; NADAC leaves out discounts and rebates paid off the invoice. No public file says who keeps the difference. Medicare's price is not your price. [See the card](https://destinjones.github.io/openbill/#drug=ARIPIPRAZOLE%2010%20MG%20TABLET&qty=30).", null, M),
  // F1, FX-06; facts: nadac-26, pd-15, pb-17, mfp-30
  "readme.what": slot("OpenBill is one offline page that sets CMS's average invoice price for a drug (NADAC) beside Medicare's figures for it. Data as of: NADAC file of 2026-12-02; Medicare Part D data year 2024; Medicare Part B Oct 1 to Dec 31, 2026; Medicare negotiated prices, CMS file of 2026-11-25.", null),
  // F1, FX-06; what the 360×780 picture shows, no more: it ends at the comparison, above the fee estimate, and gives the multiple in words (decision 73); facts: nadac-25, pd-20
  "readme.screenshot_alt": slot("The OpenBill card on a 360px-wide phone screen, light theme: ARIPIPRAZOLE 10 MG TABLET, {n_ndc} package codes (NDCs), priced per tablet, for 30 tablets. Average invoice price (NADAC) $3.71, filed: 30 × $0.12366 per tablet, CMS NADAC, file of 2026-12-02. Medicare Part D gross cost, 2024: $46.50, filed: 30 × $1.54994 per tablet, 2024 average, with the line “Medicare's price is not your price.” How the two compare: 12.5 times, estimated.", null, M),
  // F1, F3, F4, FX-06, FX-01, N2; facts: nadac-04, nadac-25, pd-20, mfp-33, pb-11, mcd-25
  "readme.list": slot("1. the average invoice price: CMS NADAC, a survey average of retail pharmacies' invoice prices, without discounts and rebates paid off the invoice | 2. Medicare's figure: the negotiated price where every NDC of the product has one, otherwise Part D's gross cost per unit for its latest data year, otherwise Part B's payment limit | 3. how the two compare: Medicare's figure divided by NADAC, always `estimated`, with both dates, or the reason no multiple is shown; never against a negotiated price | 4. NADAC plus the median state Medicaid dispensing fee ($10.50), always `estimated`, never a cash price | 5. if you type what you were quoted or charged, where it sits among those figures for the same amount, lowest first, and how many dollars it is above or below the average invoice price", null),
  // F4; facts: mcd-10, mcd-16, mcd-17, mcd-20, mcd-25
  "readme.f4": slot("**NADAC + median Medicaid fee is not a cash price.** No source of cash prices may be reused: the companies and pharmacies that publish them forbid storing or copying them. So OpenBill adds one public figure to NADAC: $10.50, the median professional dispensing fee that state Medicaid programs set (49 states and DC; Texas has no dollar figure), from CMS's table for the quarter ending September 2026. It follows the shape of a Medicaid fee-for-service payment: an ingredient cost, with a fee added for each fill. It copies no price from anyone, and it is not compared with NADAC or with Medicare's figure as a multiple, because it is built from NADAC ({decision_link}).", null),
  // FX-06; facts: none (no factual claim)
  "readme.state_derived": slot("- `derived`: worked out from filed figures by a stated rule (for example, quantity × price per unit).", null),
  // F1, FX-06; facts: nadac-25
  "press.lede": slot("OpenBill sets the average pharmacy invoice price for a US drug (CMS NADAC) beside Medicare's figures for it, with the source and date on every number.", null),
  // F1, F2, F4, FX-06, FX-13; facts: nadac-04, nadac-05, nadac-25, pd-01, pd-02, pd-03, pd-04, pd-11, mcd-20, mcd-25
  "press.paragraph": slot("OpenBill ({site}) is a free, open-source web page that sets public US drug price figures side by side, with the source file, a state (filed, derived or estimated) and the dates on every number. It covers {products} drug products ({ndcs} National Drug Codes) in the CMS National Average Drug Acquisition Cost (NADAC) file of {nadac_asof}. NADAC is a CMS survey average of retail pharmacies' invoice prices; it leaves out discounts and rebates paid off the invoice. Take {showcase_name}: for {qty_phrase}, the average invoice price is {nadac_pack}. Medicare Part D's {pd_year} gross cost per {unit_word}, one average across all strengths that includes the dispensing fee and the patient's share and is before drug-maker rebates, comes to {partd_pack} for {qty_phrase}, {multiple_words} the average invoice price, a comparison OpenBill labels estimated. The two figures are from different years. No public file says who keeps the difference. Adding the median state Medicaid dispensing fee of {fee} to NADAC gives {f4_total}, an estimate, not a cash price. Medicare's price is not your price. OpenBill has no ads, accounts or tracking; its code is MIT licensed, and each release is archived on Zenodo (DOI {doi}).", null, M),
  // FX-13, W06 (decision 86: every figure from multipleBaseRate() in rules.js); facts: none (counts of this build's cards)
  "press.base_rate": slot("Across the {n_partd} products where OpenBill shows a Part D multiple, the middle one is {median_multiple} the average invoice price. {at_or_above_pct} of them are at or above this example's {showcase_multiple}, and {n_below} are below 0.95 times, where Part D's figure is the lower of the two.", null),
  // F3; facts: mfp-08, mfp-35, mfp-06, nadac-27, mfp-18, mfp-20, nadac-04, mfp-26
  "press.mfp_example": slot("{mfp_name} is one of {n_mfp} drugs with a Medicare negotiated price in {mfp_year}: {mfp_unit} per {unit_word}, or {mfp_pack} for {qty}. The average invoice price for {qty} is {nadac_pack}. The maker must make the negotiated price available to the pharmacy, either up front or as a refund after the fill, and NADAC does not count a refund paid off the invoice. So a lower negotiated price does not show a loss, and OpenBill shows no multiple against a negotiated price. Medicare's price is not your price.", null, M),
  // F1; facts: nadac-26
  "press.meta": slot("OpenBill's press kit: figures, pictures, a {secs}-second clip and a paragraph to paste, from the CMS NADAC file of {nadac_asof}. Medicare's price is not your price.", 160, M),
  // F1, FX-06; facts: nadac-25
  "press.og_alt": slot("OpenBill: the average pharmacy invoice price and Medicare's figures for a drug, with a source and date on every number. Medicare's price is not your price.", 200, M),
  // FX-06; facts: pd-01, pd-02, pd-03, pd-04
  "press.card_note_partd": slot("The {pd_year} average across every strength and form sold under the name, before rebates, including dispensing fees and the patient's share. It is not this product's own price.", 200),
  // F1, FX-06, F4; facts: nadac-25, pd-20, mcd-25
  "press.figures_words": slot("average invoice price (NADAC) {nadac_pack} for {qty_text} ({nadac_state}); {medicare_label} {medicare_pack} ({medicare_state}); NADAC + median Medicaid fee {f4_total} (estimated). Medicare's price is not your price.", null, M),
  // variant: the clause press.figures_words inserts for the reveal clip; facts: none (no factual claim)
  "press.figures_words.compare": slot("; how the two compare, {multiple_words} ({compare_state})", 80),
  // F1, FX-06; facts: none (no factual claim)
  "press.card.labels": slot("Average invoice price (NADAC) | How the two compare", 34),
  // F1, FX-06; facts: none (no factual claim)
  "reveal.labels": slot("Average invoice price (NADAC) | How the two compare", 34),
  // F1, FX-06, F4; facts: nadac-25, pd-20, mcd-25
  "build.showcase_text": slot("{name}, for {qty_phrase}: average invoice price {nadac_pack} (CMS NADAC, file of {nadac_asof}, {nadac_state}); {medicare_label} {medicare_pack} ({medicare_when}, {medicare_state}); Medicare's price is not your price; compared, {multiple_words} ({compare_state}); NADAC + median Medicaid fee {f4_total} (estimated). Source and date on every number.", null, M),
  // F1, FX-06; facts: nadac-25
  "zenodo.description": slot("<p>OpenBill is one offline page that sets public US drug price figures side by side, each with a source, a state (filed, published, derived or estimated) and a date.</p><p>Phase 1 covers drugs: CMS's average pharmacy invoice price (NADAC) beside Medicare's figures (Medicare negotiated prices, Medicare Part D Spending by Drug, Medicare Part B payment limits), with the state, source file, effective date and retrieved date of every figure. Medicare's price is not your price. The code is MIT-licensed; the data is derived from US government sources listed in docs/DATA_SOURCES.md.</p><p>Not medical advice. No warranty. Other people's data can be wrong.</p>", null, M),

  // N1: generic on file
  // N1; facts: none (no factual claim)
  "n1.classA.title": slot("Generic, a different product: {generic_name}", 90),
  // N1; facts: nadac-25
  "n1.classA.figure": slot("{generic_pack} average invoice price for {qty_phrase}", 80),
  // N1; facts: none (no factual claim)
  "n1.do_not_switch": slot("Ask your pharmacist or prescriber. Do not switch on your own.", 80),
  // N1; facts: none (no factual claim)
  "n1.classB.title": slot("Generic, a different product", 60),
  // N1; facts: nadac-25
  "n1.classB.body": slot("CMS lists a corresponding generic on this product's NADAC row: {generic_pack} for {qty_phrase}. We could not match it to one product in the file.", 160),
  // N1; facts: none (no factual claim)
  "n1.classC": slot("The NADAC file of {nadac_asof} lists no generic for this product. That does not prove there is none.", 140),
  // N1; facts: nadac-25
  "n1.brand_lower": slot("In this file the brand's average invoice price is lower than the generic's.", 100),
  // N1, FX-09; facts: nadac-25
  "n1.search_line": slot("Generic, a different product: {generic_pack} for {qty_phrase} (NADAC)", 80),

  // N2: told a price
  // N2; facts: none (no factual claim)
  "n2.field_label": slot("What were you quoted or charged? Optional.", 48),
  // N2; facts: nadac-25
  "n2.ladder": slot("For {qty_phrase}, {paid} is {d_generic} the generic's average invoice price and {d_own} this product's.", 200),
  // N2; facts: nadac-25
  "n2.ladder.own": slot("For {qty_phrase}, {paid} is {d_own} this product's average invoice price.", 160),
  // N2, FX-06 (the ladder's rows are not built alike: decision 85); facts: pd-01, pd-02, pd-03, pd-20
  "n2.medicare_note.partd": slot("Includes the dispensing fee, tax and the patient's share, so it is not built like the other rows. Medicare's price is not your price.", 160, M),
  // N2, F3 (decision 85: "the most a plan's price can be", as note.mfp.hero); facts: mfp-15, mfp-35
  "n2.medicare_note.mfp": slot("The most a Part D plan's price can be, plus any dispensing fee. Medicare's price is not your price.", 160, M),
  // N2, FX-06; facts: pb-01, pb-03, pb-16
  "n2.medicare_note.partb": slot("The most Medicare allows for the code, including the patient's coinsurance, so it is not built like the other rows. Medicare's price is not your price.", 160, M),
  // N2: the ladder's row for the generic CMS files on a brand's rows (N1's figure); facts: nadac-25
  "n2.row.generic": slot("The generic's average invoice price (NADAC)", 60),
  // N2: the ladder's row for the card's own NADAC total; facts: nadac-25
  "n2.row.nadac": slot("This product's average invoice price (NADAC)", 60),
  // N2: the Part B row names its quarter, as label.partd and label.mfp name their year; facts: pb-01
  "n2.row.partb": slot("Medicare Part B payment limit, {quarter}", 60),
  // N2: the ladder's row for the reader's own number (decision 40); facts: none (no factual claim)
  "n2.row.yours": slot("What you were quoted or charged", 60),
  // N2: the ladder's heading; facts: none (no factual claim)
  "n2.ladder.title": slot("For {qty_phrase}, lowest first", 60),
  // N2: a difference in n2.ladder and n2.ladder.own, from unrounded totals (decision 17); facts: none (no factual claim)
  "n2.d.more": slot("{diff} more than", 40),
  // variant: n2.d.more when the reader's number is lower; facts: none (no factual claim)
  "n2.d.less": slot("{diff} less than", 40),
  // variant: n2.d.more when the two agree to the cent; facts: none (no factual claim)
  "n2.d.same": slot("the same, to the cent, as", 40),
  // variant: n2.d.same when the reader's number is the low end of a range by NDC, as the ladder shows it (decision 89); facts: none (no factual claim)
  "n2.d.same.low": slot("the same, to the cent, as the low end of", 50),
  // variant: n2.d.same when the reader's number is the high end of a range by NDC, as the ladder shows it (decision 89); facts: none (no factual claim)
  "n2.d.same.high": slot("the same, to the cent, as the high end of", 50),
  // variant: n2.d.more when the figure is a range by NDC and the reader's number is above it; facts: none (no factual claim)
  "n2.d.range": slot("{diff_lo} to {diff_hi} more than", 60),
  // variant: n2.d.range when the reader's number is below the range; facts: none (no factual claim)
  "n2.d.range.less": slot("{diff_lo} to {diff_hi} less than", 60),
  // variant: n2.d.range when the reader's number is inside the range; facts: none (no factual claim)
  "n2.d.span": slot("between {diff_less} less and {diff_more} more than", 80),
  // N2: the link under the card's title to the field (decision 85); facts: none (no factual claim)
  "n2.told": slot("Told a price?", 20),
  // N2: the questions as copied or shared: the drug, the quantity and the file date, never the reader's amount; facts: none (no factual claim)
  "n2.copy.head": slot("Questions to ask about {name}, {qty_phrase} (OpenBill, NADAC file of {nadac_asof}):", 200),
  // variant: n2.copy.head with no usable quantity; facts: none (no factual claim)
  "n2.copy.head.noqty": slot("Questions to ask about {name} (OpenBill, NADAC file of {nadac_asof}):", 200),
  // N2; facts: none (no factual claim)
  "n2.share": slot("Share these questions", 34),
  // N2: said once in the block's status after a copy; facts: none (no factual claim)
  "n2.copied": slot("Copied. Paste the questions into a note or a message.", 80),
  // N2: said when neither way of copying worked; facts: none (no factual claim)
  "n2.copy_failed": slot("This browser did not let the page copy. Select the questions above and copy them.", 100),
  // N2, N1: the generic question names the generic only when the card's row links it (decision 84); facts: nadac-25
  "n2.q.generic.linked": slot("Is a generic version available, and would it suit me? NADAC lists a generic with the same ingredient, strength and dosage form by FDA: {generic_name}.", 240),
  // N2: an over-the-counter product; facts: none (no factual claim)
  "n2.q.otc": slot("It is sold over the counter, so shelf prices vary from store to store: what does it cost per unit here?", 140),
  // N2: a product priced per mL or gram; facts: none (no factual claim)
  "n2.q.amount.qty": slot("How much is in the package I am getting? These figures are for {qty_phrase}; your package may hold a different amount.", 160),
  // N2: a Part D card; facts: pd-02
  "n2.q.partd.average": slot("If you have Medicare Part D: what is my plan's copay or coinsurance for this? The Part D average here is not what you pay.", 160),
  // N2: a partial fill, asked so that it does not say every pharmacy offers one (decision 85); facts: none (no factual claim)
  "n2.q.partial": slot("Do you fill part of a prescription, if I ask? If you do, what would part of it cost?", 120),
  // N2; facts: none (no factual claim)
  "n2.missing_row": slot("We don't know yet: {reason}", 160),
  // N2; facts: none (no factual claim)
  "n2.heading": slot("What to ask", 34),
  // N2; facts: none (no factual claim)
  "n2.q.cash": slot("What is your cash price for {qty_phrase}? Is it lower than what I would pay with my insurance?", 140),
  // variant: n2.q.cash on a placeholder; facts: none (no factual claim)
  "n2.q.cash.placeholder": slot("What is your cash price for the amount I was prescribed? Is it lower than what I would pay with my insurance?", 140),
  // N2; facts: none (no factual claim)
  "n2.q.generic": slot("Is this the brand or a generic? If it is the brand, is there a generic my prescriber could approve?", 140),
  // N2; facts: nadac-20, nadac-25
  "n2.q.ndc": slot("Which package (NDC) is this? The average invoice price for this product runs {nadac_unit_lo} to {nadac_unit_hi} per {unit_word}, depending on the NDC.", 160),
  // N2; facts: none (no factual claim)
  "n2.q.amount": slot("How much is in the package I am getting?", 80),
  // N2; facts: none (no factual claim)
  "n2.q.partd": slot("If you have Medicare Part D: what is my plan's copay or coinsurance for this?", 120),
  // N2; facts: pb-05, pb-08
  "n2.q.partb": slot("If you have Medicare Part B: is this drug covered for me in this setting, and what is my share?", 120),
  // N2, F3; facts: mfp-16
  "n2.q.negotiated": slot("This drug has a Medicare negotiated price for {mfp_year}. If you have Medicare Part D, is my cost sharing based on it?", 140),
  // N2; facts: help-10
  "n2.q.insulin": slot("If you have Medicare: covered insulin costs no more than $35 for a one-month supply. Is this insulin covered for me?", 140),
  // N2; facts: help-06
  "n2.q.payment_plan": slot("If you have Medicare Part D: can the Medicare Prescription Payment Plan spread this cost over the year? It does not lower the cost.", 140),
  // N2; facts: none (no factual claim)
  "n2.context": slot("Insurance, coupons and discounts change what people pay, so this is a question to ask your pharmacy, not proof of a mistake.", 140),
  // N2; facts: none (no factual claim)
  "n2.not_advice": slot("These are questions about price, not medical advice. Do not change or stop a medicine without talking to your prescriber or pharmacist.", 160),
  // N2; facts: none (no factual claim)
  "n2.copy": slot("Copy these questions", 34),
  // N2; facts: none (no factual claim)
  "n2.static_link": slot("Check a price you were told", 34),
  // N2: under a drug page ladder, whose rows are figures the card gives above with their sources (decision 85); facts: none (no factual claim)
  "n2.static.sources": slot("Each figure's source, state and dates are given with it on the card above.", 100),

  // J17 (decision 86): the card's other strengths, forms and brands, siblings() in src/core/related.js
  // J17; facts: none (no factual claim)
  "others.summary": slot("Other strengths, forms and brands ({n})", 48),
  // J17: siblings() share an FDA nonproprietary name (the generic name on the label); facts: none (no factual claim)
  "others.intro": slot("Products that share a generic name with this one in FDA's NDC Directory. Each opens its own card.", 120),
  // J17: a link keeps the quantity only within one NADAC unit, and never the amount typed (decision 89); facts: none (no factual claim)
  "others.keeps": slot("One priced per {unit_word}, like this one, keeps a quantity you set.", 120),
  // J17: past the drug pages' SIBLING_LIMIT; facts: none (no factual claim)
  "others.more": slot("{n} more share that name; search for them above.", 80),
  // N8 (decision 87): "Use this number", in src/core/cite.js. The card's control and the drug pages'
  // block. Every figure in it is a record the card shows, with its state and dates; "You can say"
  // and "You cannot say" state what the data is, not what any law allows.
  // N8; facts: none (no factual claim)
  "cite.summary": slot("Use this number", 34),
  // N8; facts: none (no factual claim)
  "cite.intro": slot("To quote or cite this card: its figures in sentences, what they show and do not show, ready-made citations and links to the government's own records.", 180),
  // N8; facts: none (no factual claim)
  "cite.h.quote": slot("The figures, in words", 34),
  // N8; facts: none (no factual claim)
  "cite.h.can": slot("You can say", 34),
  // N8; facts: none (no factual claim)
  "cite.h.cannot": slot("You cannot say", 34),
  // N8: what the data is, not what is lawful; facts: none (no factual claim)
  "cite.cannot.intro": slot("Not because a rule forbids it: these figures do not show it.", 80),
  // N8; facts: none (no factual claim)
  "cite.h.cite": slot("Cite it", 34),
  // N8; facts: none (no factual claim)
  "cite.h.check": slot("Check it yourself", 34),
  // N8: the two ends of a range of figures; facts: none (no factual claim)
  "cite.range": slot("{lo} to {hi}", 60),
  // N8: two dates; facts: none (no factual claim)
  "cite.and": slot("{a} and {b}", 40),
  // N8: a figure per unit, with the total for a known quantity; the last two when the NDCs differ; facts: none (no factual claim)
  "cite.amount": slot("{unit_price} per {unit_word}, {total} for {qty_text} | {unit_price} per {unit_word} | {unit_price} per {unit_word}, {total} for {qty_text}, depending on the NDC | {unit_price} per {unit_word}, depending on the NDC", 160),
  // N8, F1; facts: nadac-25, nadac-01, nadac-04
  "cite.quote.nadac": slot("The average invoice price (NADAC) of {name} is {amount} ({state}; CMS NADAC file of {nadac_asof}, effective {nadac_eff}).", 320),
  // N8, FX-06; facts: pd-01, pd-02, pd-03, pd-14, pd-20
  "cite.quote.partd": slot("Medicare Part D's gross cost for {partd_name} in {pd_year}, one average over every strength and form, was {amount} ({state}; CMS Part D Spending by Drug, published {pd_asof}). Medicare's price is not your price.", 400, M),
  // N8, F3; facts: mfp-02, mfp-15, mfp-16
  "cite.quote.mfp": slot("Medicare's negotiated price for {name} in {mfp_year} is {amount} ({state}; CMS negotiated price file of {mfp_asof}, in force from {mfp_eff}). Medicare's price is not your price.", 400, M),
  // N8, FX-06; facts: pb-01, pb-16, pb-17
  "cite.quote.partb": slot("Medicare Part B's payment limit for {name}, {quarter}, converted to its NADAC unit, is {amount} ({state}; CMS Part B payment limit file published {pb_asof}). Medicare's price is not your price.", 400, M),
  // N8, N7 (decision 92): the name's total, never a figure for the product; facts: pd-01, pd-02, pd-03, pd-04, pd-15, pd-20
  "cite.quote.partd_total": slot("Medicare Part D's total cost in {pd_year} under the name {name} was {amount} ({state}; CMS Part D Spending by Drug, published {pd_asof}). All strengths and forms under the name {name}. Gross, before rebates. Includes what patients paid. It is not a cost of this product or of any one fill. Medicare's price is not your price.", 400, M),
  // N8, FX-06: the card's own comparison sentence, which a plain comparison alone has; facts: none (no factual claim)
  "cite.quote.compare": slot("{compare_line} That comparison is OpenBill's estimate from two files, not a figure either file gives.", 300),
  // N8, N5 (decision 95): the same-year multiple where the card shows it; facts: nadac-34, pd-15
  "cite.quote.same_year": slot("In the same year, {pd_year}, Medicare Part D's average per {unit_word} ({pd_unit}) was {multiple} times NADAC in NADAC's file of {mid_week} ({nadac_unit}); OpenBill's estimate, with one mid-year file standing in for the year. Medicare's price is not your price.", 400, M),
  // N8, N5: the lead, where the card shows it; facts: nadac-34, pd-15
  "cite.quote.same_year.lead": slot("Most of the gap between the two figures above is time.", 80),
  // N8, FX-04: an extreme comparison gives its headline and no multiple; facts: none (no factual claim)
  "cite.quote.extreme": slot("{headline}. So OpenBill gives no multiple of one over the other to cite.", 140),
  // N8, FX-01, FX-05, F3: never a multiple of a negotiated price or of an estimate; facts: none (no factual claim)
  "cite.quote.not_compared": slot("Not compared: {why}", 400),
  // N8, F1; facts: nadac-25, nadac-04
  "cite.can.nadac": slot("In CMS's NADAC file of {nadac_asof}, the average invoice price of {name} was {unit_amount}.", 260),
  // N8, FX-06; facts: pd-01, pd-02, pd-14, pd-20
  "cite.can.partd": slot("Medicare Part D's {pd_year} gross cost for {partd_name}, all strengths and forms together, averaged {unit_price} per {unit_word}, before rebates. Medicare's price is not your price.", 300, M),
  // N8, F3; facts: mfp-02, mfp-15
  "cite.can.mfp": slot("Medicare's negotiated price for {name} is {unit_price} per {unit_word} from {mfp_eff}. A Part D plan's price cannot be more than this, plus any dispensing fee. Medicare's price is not your price.", 300, M),
  // variant: cite.can.mfp when the file gives the price an end date, so the sentence never outlives it (decision 89); facts: mfp-02, mfp-15, mfp-09, mfp-52
  "cite.can.mfp.through": slot("Medicare's negotiated price for {name} is {unit_price} per {unit_word} from {mfp_eff} through {mfp_end}. A Part D plan's price cannot be more than this, plus any dispensing fee. Medicare's price is not your price.", 320, M),
  // N8, FX-06; facts: pb-01, pb-16
  "cite.can.partb": slot("Medicare Part B's payment limit for {name}, {quarter}, is {unit_price} per {unit_word} once converted to its NADAC unit. Medicare's price is not your price.", 300, M),
  // N8, FX-06: only a comparison the card shows as a multiple; facts: none (no factual claim)
  "cite.can.compare": slot("By OpenBill's estimate from these two files, Medicare's figure is {compare_words} the average invoice price.", 200),
  // N8; facts: nadac-25
  "cite.cannot.pay": slot("<strong>“This is what you will pay.”</strong> It is an average of pharmacies' invoice prices. What you pay depends on your pharmacy, your insurance and your plan.", 200),
  // N8, F2; facts: pd-03, pd-10, pd-11, pd-12
  "cite.cannot.keep": slot("<strong>“Pharmacies keep the difference.”</strong> No public file says who keeps it: the pharmacy, the plan or its pharmacy benefit manager (PBM).", 200),
  // N8, F4: a claim about OpenBill's own files only, not every government's (decision 89); facts: nadac-25, pd-01, mfp-02, pb-01, mcd-20
  "cite.cannot.cash": slot("<strong>“This is a cash price.”</strong> None of these figures is one: none of the files OpenBill uses publishes cash prices.", 160),
  // N8: "spent on your fill", in place of a retired wording; no placeholder, so methodology.html can list it as written; facts: pd-01, pd-02, pd-03
  "cite.cannot.fill.partd": slot("<strong>“This is what Medicare spent on your fill.”</strong> Part D's figure is one year's average over every claim for the name, before rebates.", 200),
  // N8, F3; facts: mfp-15, mfp-16
  "cite.cannot.fill.mfp": slot("<strong>“This is what Medicare spent on your fill.”</strong> The negotiated price is the most a Part D plan's price can be, plus any dispensing fee. Your share depends on your plan.", 220),
  // N8, FX-06; facts: pb-01, pb-03, pb-16
  "cite.cannot.fill.partb": slot("<strong>“This is what Medicare spent on your dose.”</strong> The payment limit is the most Medicare allows for the code, and it includes the patient's coinsurance.", 220),
  // N8, FX-05; no placeholder, so methodology.html can list it as written; facts: pd-04, pd-14
  "cite.cannot.strength": slot("<strong>“This is Medicare's figure for this strength.”</strong> Part D's figure averages every strength, form and maker sold under its name.", 220),
  // N8, FX-04, FX-05, F3; facts: none (no factual claim)
  "cite.cannot.multiple": slot("<strong>“Medicare's figure is so many times this price.”</strong> OpenBill gives no multiple for this product.", 160),
  // N8, F3; facts: mfp-18, mfp-20, nadac-04
  "cite.cannot.loss": slot("<strong>“The pharmacy loses money on it.”</strong> NADAC leaves out the refund the maker must give the pharmacy, so a negotiated price below it does not show a loss.", 220),
  // N8, F4; facts: mcd-20, mcd-25
  "cite.cannot.f4": slot("<strong>“NADAC + median Medicaid fee is a price.”</strong> It is OpenBill's estimate for one fill, not a cash price and not a quote.", 200),
  // N8: the cited work's title, with and without a Medicare figure; facts: none (no factual claim)
  "cite.title": slot("{name}: average invoice price (NADAC) and Medicare figure | {name}: average invoice price (NADAC)", 260),
  // N8; facts: none (no factual claim)
  "cite.source.nadac": slot("CMS, NADAC file of {nadac_asof} ({file}), effective {nadac_eff}, retrieved {retrieved}", 260),
  // N8; facts: pd-04
  "cite.source.partd": slot("CMS, Medicare Part D Spending by Drug, data year {pd_year} ({file}), published {asof}, retrieved {retrieved}", 260),
  // N8; facts: mfp-02
  "cite.source.mfp": slot("CMS, Medicare negotiated price file of {asof} ({file}), in force from {eff}, retrieved {retrieved}", 260),
  // N8; facts: pb-06
  "cite.source.partb": slot("CMS, Medicare Part B payment limit files for {quarter} ({file}), published {asof}, retrieved {retrieved}", 320),
  // N8: a footnote, note style; facts: none (no factual claim)
  "cite.footnote": slot("{author}, “{title},” OpenBill version {version}, build {build_id}, {link}. Data: {sources}. doi:{doi}.", null),
  // N8: an APA 7 reference for a data set; facts: none (no factual claim)
  "cite.apa": slot("{author} ({year}). {title} [Data set]. OpenBill (Version {version}, build {build_id}). {link}. https://doi.org/{doi}. Data: {sources}.", null),
  // N8: the BibTeX entry's howpublished and note fields, escaped by bibtexEscape(); facts: none (no factual claim)
  "cite.bibtex.how": slot("OpenBill, version {version}, build {build_id}", 80),
  // N8; facts: none (no factual claim)
  "cite.bibtex.note": slot("Data: {sources}. Dated link: {link}", null),
  // N8: a page built without its app's build id; facts: none (no factual claim)
  "cite.build.none": slot("not recorded", 20),
  // N8: the four forms, in the order shown; facts: none (no factual claim)
  "cite.label": slot("Dated link | Footnote | APA | BibTeX", 34),
  // N8: each copy button's words, for the sentences then the cite.label forms; facts: none (no factual claim)
  "cite.copy": slot("Copy the sentences | Copy the dated link | Copy the footnote | Copy the APA reference | Copy the BibTeX entry", 34),
  // N8: under the dated link, with and without a quantity; facts: none (no factual claim)
  "cite.link.note": slot("It opens this card at {qty_text} and names the NADAC file of {nadac_asof}, so whoever follows it later can tell whether the figure has changed. | It opens this card and names the NADAC file of {nadac_asof}, so whoever follows it later can tell whether the figure has changed.", 200),
  // N8: the status after each copy button, in cite.copy's order, so a second copy is read out too; facts: none (no factual claim)
  "cite.copied": slot("Copied the sentences. | Copied the dated link. | Copied the footnote. | Copied the APA reference. | Copied the BibTeX entry.", 34),
  // N8; facts: none (no factual claim)
  "cite.copy_failed": slot("This browser did not let the page copy. Select the text and copy it.", 100),
  // N8: the links make no request until one is opened; facts: none (no factual claim)
  "cite.check.intro": slot("Each link opens the government's own record, live, in a new tab. This page contacts none of them itself.", 140),
  // N8; facts: nadac-25
  "cite.check.nadac": slot("NADAC for NDC {ndc}, file of {nadac_asof} (data.medicaid.gov)", 100),
  // N8: the datastore's own field names; facts: none (no factual claim)
  "cite.check.nadac.says": slot("Look for nadac_per_unit {value}, pricing_unit {unit} and effective_date {eff}.", 140),
  // N8; facts: none (no factual claim)
  "cite.check.fda": slot("FDA NDC Directory, package {package_ndc} (api.fda.gov)", 100),
  // N8: the API's own field names; facts: none (no factual claim)
  "cite.check.fda.says": slot("Look for brand_name {brand}, labeler_name {labeler} and, under packaging, package_ndc {package_ndc}.", 260),
  // N8; facts: pd-04
  "cite.check.partd": slot("Medicare Part D {pd_year}, {partd_name}, all makers (data.cms.gov)", 160),
  // N8: the API's own field name; facts: pd-04
  "cite.check.partd.says": slot("Look for Avg_Spnd_Per_Dsg_Unt_Wghtd_{pd_year} {value}. Medicare's price is not your price.", 140, M),
  // N8; facts: mfp-02
  "cite.check.mfp": slot("Medicare negotiated price file of {mfp_asof} (cms.gov)", 100),
  // N8: the file's own column names and date format; facts: mfp-02
  "cite.check.mfp.says": slot("In the ZIP file's CSV, find NDC-9 {ndc9} with MFP Effective Date {eff_file}: NDC-9 MFP per Unit Price ${value}. Medicare's price is not your price.", 220, M),
  // N8; facts: pb-06
  "cite.check.partb": slot("Medicare Part B payment limit files (cms.gov)", 100),
  // N8: the file's own column names; facts: pb-06
  "cite.check.partb.says": slot("In {file}, find HCPCS {hcpcs}: Payment Limit {value} per {dosage}. Medicare's price is not your price.", 260, M),
  // N8: a dated link (&asof=) to the file this page holds, said after the figures (decision 89); facts: none (no factual claim)
  "cite.asof.same": slot("This link names the NADAC file of {asof}, the file this page holds, so the figures above are the ones it cites.", 160),
  // N8: a dated link to another file; facts: none (no factual claim)
  "cite.asof.differs": slot("This link names the NADAC file of {asof}. This page holds the file of {held}, and the figures above are from that one.", 160),
  // N8; facts: none (no factual claim)
  "cite.asof.unknown": slot("We don't know yet what this file said.", 60),
  // N8; facts: none (no factual claim)
  "cite.asof.link": slot("NDC {ndc} in the NADAC file of {asof} (data.medicaid.gov)", 100),
  // N8: a year with no dataset in NADAC_DATASETS; facts: none (no factual claim)
  "cite.asof.link.none": slot("NADAC on data.medicaid.gov", 60),
  // N8: an &asof= that is not a date; facts: none (no factual claim)
  "cite.asof.bad": slot("This link's date, “{asof}”, is not a date, so it is left out. The figures above are from the NADAC file of {held}.", 200),
  // N8; facts: none (no factual claim)
  "cite.fallback": slot("This part could not be built. Each figure above still gives its source and dates, and Sources and method has the rest.", 160),
  // N8: the link to methodology.html#use-this-number; facts: none (no factual claim)
  "cite.method": slot("How these are written", 34),
  // N8: on a drug page, the link after the claims, to their reasons in methodology.html#use-this-number (decision 52); facts: none (no factual claim)
  "cite.cannot.why": slot("Why each of these cannot be said", 40),
  // N8 (decision 87): methodology.html#use-this-number; facts: none (no factual claim)
  "method.cite.intro": slot("Every card has a “Use this number” control beside “Wrong? Tell us”, and every drug page has the same block, as plain text and links. It is built by one rule, in src/core/cite.js, from the records the card shows, and has these parts:", null),
  // N8 (decision 87): the parts; facts: mfp-15, pd-14
  "method.cite.parts": slot("The figures, in words | the average invoice price with its state, its NADAC file's date and its effective date; Medicare's figure with its year, state and file, and “Medicare's price is not your price.”; and the card's comparison, as a multiple only when the card shows one. An extreme comparison gives its headline and no multiple, and nothing is a multiple of a negotiated price or of the NADAC + median Medicaid fee estimate || You can say, You cannot say | what the figures are, and what they are not: what you will pay, a cash price, what Medicare spent on your fill, or who keeps a difference. They describe the data, not what any law allows || Cite it | a dated link, a footnote, an APA reference and a BibTeX entry. Each names the source files with their effective, as-of and retrieved dates, the page's build and OpenBill's DOI from CITATION.cff. The BibTeX entry escapes TeX's special characters || Check it yourself | plain links to the government's own records: the data.medicaid.gov NADAC datastore for one NDC in one file, the data.cms.gov Part D row for the name with every maker together (Overall), the FDA NDC Directory's record of the package, and the CMS page with the negotiated price file, each with the field and value to look for", null),
  // N8 (decision 87): before every "You cannot say" line, in full; facts: none (no factual claim)
  "method.cite.cannot": slot("“You cannot say” lists the claims that do not fit the card's figures, each with its reason. A drug page lists the claims and links here for the reasons. Every one, as a card words it:", null),
  // N8 (decision 87): the dated link; facts: none (no factual claim)
  "method.cite.after": slot("A dated link ends in &asof= and the NADAC file's date. When the page holds that file, it says so and shows the figures cited. When it holds another, it gives both dates, says “We don't know yet what this file said.”, and links that file's record on data.medicaid.gov; it never works out an old figure. The links open only when you open them: the page sends no request to any of them, and the copy buttons copy text, never your amount.", null),
  // N3 (decision 88): "My list", in src/core/list.js. The list lives only in the page's address,
  // after #; OpenBill never stores it or sends it. Its one sum adds average invoice prices only.
  // N3; facts: none (no factual claim)
  "list.h1": slot("My list", 34),
  // N3: beside the search box while the list holds medicines; facts: none (no factual claim)
  "list.link": slot("My list ({n})", 20),
  // N3: the card's button and the drug pages' link; facts: none (no factual claim)
  "list.add": slot("Add to my list", 34),
  // N3: on the list screen, always, as the spec words it; facts: none (no factual claim)
  "list.privacy": slot("Your list lives only in this page's address. We never see it. Anyone you send the link to can read it, and medicine names can say a lot about your health.", 170),
  // N3; facts: none (no factual claim)
  "list.empty": slot("Your list is empty. Add a medicine with the box above, or with “Add to my list” on any card.", 120),
  // N3; facts: none (no factual claim)
  "list.add.label": slot("Add a medicine", 34),
  // N3; facts: none (no factual claim)
  "list.add.hint": slot("Type a name or the NDC on the label. Each one you choose is added at its card's starting amount, which you can change.", 140),
  // N3: the tag on each result of the list's own search; facts: none (no factual claim)
  "list.add.result": slot("Add", 10),
  // N3: the list search's status: several, one (Enter adds it), several with one Enter adds, and the
  // search's cap reached; facts: none (no factual claim)
  "list.add.found": slot("{n} drugs match “{query}”. Choose one to add it. | 1 drug matches “{query}”. Press Enter to add it, or choose it. | {n} drugs match “{query}”. Press Enter to add {name}, or choose another. | At least {n} drugs match “{query}”. Choose one to add it, or type more.", 320),
  // N3: the status after an addition; {count} is list.count; facts: none (no factual claim)
  "list.added": slot("Added {name}. {count}", 300),
  // N3; facts: none (no factual claim)
  "list.updated": slot("{name} is on your list already; its amount is now {qty_phrase}.", 300),
  // N3; facts: none (no factual claim)
  "list.removed": slot("Removed {name}. {count}", 300),
  // N3: many, one, none; facts: none (no factual claim)
  "list.count": slot("{n} medicines on the list. | 1 medicine on the list. | No medicines on the list.", 40),
  // N3: the cap (LIST_MAX_ROWS); facts: none (no factual claim)
  "list.full": slot("Your list holds {max} medicines, the most a list can. Remove one to add another.", 120),
  // N3: a link with more than the cap; many, then one, then a link cut before all of it was read, whose count is not known (decision 89); facts: none (no factual claim)
  "list.over": slot("This link had {n} more medicines than the {max} a list can hold, so they were left out. | This link had 1 more medicine than the {max} a list can hold, so it was left out. | This link had more medicines than the {max} a list can hold, so the rest were left out.", 140),
  // N3: names whose escapes could not be read; many, then one; facts: none (no factual claim)
  "list.unreadable": slot("{n} names in this link could not be read, so they were left out. | 1 name in this link could not be read, so it was left out.", 120),
  // N3: many, then one; facts: none (no factual claim)
  "list.repeated": slot("{n} medicines were in this link more than once; each is listed once. | 1 medicine was in this link more than once; it is listed once.", 120),
  // N3: a link longer than LIST_MAX_CHARS; facts: none (no factual claim)
  "list.cut": slot("This link was too long, so only its first part was read.", 80),
  // N3; facts: none (no factual claim)
  "list.qty.label": slot("Amount", 20),
  // N3; facts: none (no factual claim)
  "list.qty.aria": slot("Amount of {name}, in {unit_plural}", 300),
  // N3, FX-01: a row at a placeholder amount (a 1 nothing backs); facts: none (no factual claim)
  "list.qty.placeholder": slot("A stand-in amount, not read from a package: enter the amount on your label.", 100),
  // N3, FX-01: the same, after the amount on the printed sheet and in copied text (decision 89); facts: none (no factual claim)
  "list.qty.standin": slot("a stand-in amount, not read from a package", 60),
  // N4 (decision 94): list.qty.standin for a row at Medicaid's average fill; facts: sdud-01
  "list.qty.fill": slot("Medicaid's average fill, {state}, not your prescription", 60),
  // N4: list.qty.placeholder for a row at Medicaid's average fill; facts: sdud-01
  "list.qty.fill.long": slot("Medicaid's average fill, {state}, not your prescription: enter the amount on your label.", 100),
  // N3; facts: none (no factual claim)
  "list.remove": slot("Remove", 20),
  // N3; facts: none (no factual claim)
  "list.remove.aria": slot("Remove {name} from my list", 260),
  // N3, FX-11: a name the NADAC file this page holds does not have; facts: none (no factual claim)
  "list.gone": slot("We don't know yet: {name} is not in the NADAC file of {nadac_asof}.", 160),
  // N3; facts: none (no factual claim)
  "list.gone.search": slot("Search for it", 34),
  // N3; facts: none (no factual claim)
  "list.gone.search.aria": slot("Search for it: {name}", 260),
  // N3, F1: beside each average invoice price on the list; facts: nadac-25
  "list.nadac.when": slot("NADAC file of {nadac_asof}", 40),
  // N3, FX-06: a Part B figure's name on the list, with its quarter as the others carry their year; facts: pb-01, pb-16, pb-17
  "list.medicare.partb": slot("Medicare Part B payment limit, {quarter}", 64),
  // N3; facts: none (no factual claim)
  "list.sum.h": slot("Average invoice prices, added up", 40),
  // N3: the spec's label; then the one-medicine form; facts: nadac-25
  "list.sum.label": slot("Your own arithmetic: the average invoice prices above, added up for these amounts. {n} of {m} medicines. | Your own arithmetic: the average invoice prices above, added up for these amounts. {n} of 1 medicine.", 120),
  // N3: a stand-in amount is held back from the sum, as from every other figure built on it (decision 89); facts: none (no factual claim)
  "list.sum.left": slot("Left out of the sum: names not in this NADAC file, and medicines with no total, or only a stand-in amount.", 120),
  // N3; facts: none (no factual claim)
  "list.sum.none": slot("Nothing is added up yet: no medicine on the list has a total for its amount.", 100),
  // N3: why the list has no Medicare total and no yearly figure (decision 88); facts: none (no factual claim)
  "list.sum.only": slot("Only average invoice prices are added up. Medicare's figures are not: a total of them would read like a bill. Nothing here is multiplied out to a year.", 170),
  // N3; facts: none (no factual claim)
  "list.copy_link": slot("Copy link", 34),
  // N3; facts: none (no factual claim)
  "list.copy_text": slot("Copy text", 34),
  // N3; facts: none (no factual claim)
  "list.print": slot("Print", 34),
  // N3: the status after each copy, link then text; facts: none (no factual claim)
  "list.copied": slot("Copied the link. Anyone who opens it sees these medicines. | Copied the list as text.", 80),
  // N3: a browser that refused to copy, link then text; facts: none (no factual claim)
  "list.copy_failed": slot("This browser did not let the page copy. The link is the address in the address bar. | This browser did not let the page copy. Print the list, or select it above and copy it.", 100),
  // N3: the printed sheet's columns; the last two are left blank (decision 88); facts: none (no factual claim)
  "list.sheet.cols": slot("Medicine | Amount | Average invoice price (NADAC) | Medicare figure | Cash price they quote | My plan's copay", 34),
  // N3: under the printed sheet; facts: none (no factual claim)
  "list.sheet.note": slot("Fill in the last two columns at the pharmacy. They stay on this paper: OpenBill never asks for them.", 120),
  // N3: the build and the NADAC file, on the list and its sheet; facts: none (no factual claim)
  "list.sheet.build": slot("OpenBill build {build_id}. NADAC file of {nadac_asof}.", 120),
  // N3; facts: none (no factual claim)
  "list.sources.h": slot("Sources", 34),
  // Decision 99: the file behind a row at Medicaid's average fill, after the sources of its prices; facts: sdud-01
  "list.source.sdud": slot("CMS, State Drug Utilization Data, {start} to {end} ({file}), file of {asof}, retrieved {retrieved}: the units and prescriptions behind Medicaid's average fill", 260),
  // N3: the first line of "Copy text"; facts: none (no factual claim)
  "list.text.head": slot("My medicines, from OpenBill (NADAC file of {nadac_asof})", 100),
  // N3, F1: one medicine in "Copy text", with its amount, then without (no total for it); facts: nadac-25
  "list.text.nadac": slot("{name}, {qty_phrase}: average invoice price (NADAC) {amount} ({state}) | {name}: average invoice price (NADAC) {amount} ({state})", 320),
  // N3; facts: nadac-25
  "list.text.sum": slot("Average invoice prices, added up: {amount} ({state}).", 120),
  // N3 (decision 88): methodology.html#my-list; facts: none (no factual claim)
  "method.list.intro": slot("“Add to my list” on any card, or on any drug page, starts a list of medicines: up to 20, each at an amount you can change. The list screen shows each medicine's average invoice price for its amount and Medicare's figure, each with its state and date, adds up the average invoice prices only, and prints as a sheet to take to the pharmacy. It is built by src/core/list.js, from the same figures the cards show.", null),
  // N3 (decision 88): the parts; facts: nadac-25
  "method.list.parts": slot("Where it lives | only in the page's address, after the #: #list=, then each medicine's NADAC name and amount, a * between them and a ~ between medicines. Names are percent-encoded, * and ~ too. OpenBill keeps no account and stores nothing you type in the browser; the part after # is never sent to any server, so the list is in the link and in your browser's history, nowhere else. Anyone who has the link can read it || What a link may hold | at most 20 medicines and 6,000 characters, each name cut to 200 characters and each amount checked as a card's quantity is. What is left out of a link is said, never dropped quietly || A name no longer in the file | its row says “We don't know yet” and that the name is not in the NADAC file the page holds, offers a search, and is left out of the sum || The sum | the average invoice prices of the rows, for their amounts, added up: your own arithmetic. Medicare's figures are never added up, since a total of them would read like a bill, and no figure is made into a year || Printing | a letter-size sheet: each medicine, its amount, its average invoice price and Medicare's figure with their states and dates, and two blank columns, “Cash price they quote” and “My plan's copay”, for you to fill in at the pharmacy. They stay on paper: OpenBill never asks for them. Then the sources, the build and the honesty lines", null),
  // N3 (decision 88): the drug pages; facts: none (no factual claim)
  "method.list.static": slot("Every drug page has a plain link, “Add to my list”, which opens OpenBill with that medicine on a new list at the page's amount, and prints as a one-medicine sheet with the same blank columns. The page itself still runs no script.", null),
  // N3 (decision 88): RULES 'list-total'; facts: nadac-25
  "method.rule.list.title": slot("My list's sum", 60),
  // N3; facts: nadac-25
  "method.rule.list.summary": slot("The average invoice price totals on a list, each for its own amount, added up exactly; its state is derived when every total is filed, published or derived, and estimated otherwise.", null),
  // N3; facts: none (no factual claim)
  "method.rule.list.formula": slot("sum = the low ends of the medicines' average invoice price totals added up, and the high ends likewise; medicines with no total and names not in the file are left out; Medicare's figures are never added", null),
  // N3; facts: nadac-25
  "method.rule.list": slot("A list adds up the average invoice price (NADAC) totals its rows show, each for the amount in its row, to the cent as shown. A row whose NDCs differ in price has a range, so the sum is a range too: the low ends added up, and the high ends. A name not in the NADAC file this page holds, or a medicine with no total for its amount (an amount that cannot be used, or package codes priced per different units), is left out, and the label says how many were added: “N of M medicines.” The sum is your own arithmetic on filed figures, so it is labelled derived; an estimated input would make it estimated. Medicare's figures are never added up: a total of them would read like a bill, and they are not your price. No figure is turned into a yearly one.", null),
});

/**
 * The card's headline for an extreme estimated comparison (compare.extreme.headline; unchanged
 * from stage 1).
 */
export const EXTREME_HEADLINE = SLOTS['compare.extreme.headline'].text;

function honestyLine(id, markdown) {
  const parts = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(markdown))) {
    if (m.index > last) parts.push(Object.freeze({ text: markdown.slice(last, m.index), strong: false }));
    parts.push(Object.freeze({ text: m[1], strong: true }));
    last = re.lastIndex;
  }
  if (last < markdown.length) parts.push(Object.freeze({ text: markdown.slice(last), strong: false }));
  return Object.freeze({
    id,
    markdown,
    text: parts.map((p) => p.text).join(''),
    parts: Object.freeze(parts),
  });
}

/**
 * The five honesty lines, verbatim from the owner's brief (unchanged by the stage 2 spec). `text`
 * is the plain sentence, `markdown` keeps the bold as **…**, and `parts` lists the runs with
 * `strong: true` on the bold phrases, so a renderer can wrap those in <strong> (after esc()).
 * @type {readonly { id: string, text: string, markdown: string, parts: readonly { text: string, strong: boolean }[] }[]}
 */
export const HONESTY = Object.freeze([
  honestyLine('range', 'A price is a **range to expect**, never a quote.'),
  honestyLine('not-your-price', "**Medicare's price is not your price.** Say so on every screen that shows it."),
  honestyLine('provenance', 'State which dataset and which effective date produced every figure.'),
  honestyLine('stale', 'If a source is stale or a file is empty, show that rather than a zero.'),
  honestyLine('disclaimer', "Disclaimer footer: not medical advice, no warranty, other people's data can be wrong."),
]);

const PLACEHOLDER_RE = /\{([a-z][a-z0-9_]*)\}/g;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function slotFor(key) {
  if (typeof key !== 'string' || !has(SLOTS, key)) throw new Error(`no wording slot ${JSON.stringify(key)}`);
  return SLOTS[key];
}

/**
 * The placeholder names in a template, in order of first use:
 * placeholders('{qty} × {nadac_unit} per {unit_word}') → ['qty', 'nadac_unit', 'unit_word'].
 * @param {string} template
 * @returns {string[]}
 */
export function placeholders(template) {
  const out = [];
  for (const m of String(template).matchAll(PLACEHOLDER_RE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Fill a template's {name} placeholders from `vars`; each value is turned into a string as it is,
 * so format numbers, money and dates before passing them. Throws when a placeholder has no value
 * (undefined, null or ''), so a sentence is never shown with a hole in it.
 * @param {string} template
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
export function fill(template, vars = {}) {
  if (typeof template !== 'string') throw new TypeError('fill needs a template string');
  return template.replace(PLACEHOLDER_RE, (whole, name) => {
    const v = vars && has(vars, name) ? vars[name] : undefined;
    if (v === undefined || v === null || v === '') throw new Error(`fill: no value for {${name}} in "${template.slice(0, 60)}"`);
    return String(v);
  });
}

/**
 * The " | " alternatives (or list items) of a slot's text, unfilled: choices('qty.phrase') →
 * ['the {qty} {unit_plural} you set', '1 package ({qty} {unit_plural})', '{qty} {unit_plural}',
 * '1 {unit_word}']. A slot without alternatives gives [text]. Throws on a table slot (" || "):
 * use tableRows().
 * @param {string} key
 * @returns {string[]}
 */
export function choices(key) {
  const { text } = slotFor(key);
  if (text.includes(' || ')) throw new Error(`${key} is a table; use tableRows()`);
  return text.split(' | ');
}

/**
 * A table slot's rows, each split into its cells: tableRows('method.f4.params') →
 * [['Applied to', 'the NADAC total …'], ['Fee', '$10.50, once per fill …'], …].
 * @param {string} key
 * @returns {string[][]}
 */
export function tableRows(key) {
  return slotFor(key)
    .text.split(' || ')
    .map((row) => row.split(' | '));
}

/**
 * One slot's text, filled. `alt`, for a slot with " | " alternatives, picks one (0-based) and is
 * required for such a slot, so two alternatives are never shown joined.
 * say('label.partd', { pd_year: 2024 }) → 'Medicare Part D gross cost, 2024'.
 * @param {string} key
 * @param {Record<string, string|number>} [vars]
 * @param {number} [alt]
 * @returns {string}
 */
export function say(key, vars, alt) {
  const s = slotFor(key);
  if (alt === undefined) {
    if (s.text.includes(' | ')) throw new Error(`${key} has alternatives; pass which one`);
    return fill(s.text, vars);
  }
  const c = choices(key);
  if (!Number.isInteger(alt) || alt < 0 || alt >= c.length) throw new RangeError(`${key} has no alternative ${alt}`);
  return fill(c[alt], vars);
}

/**
 * A slot template with one part swapped for a variant's words, for the few variants that are a cut
 * or a singular of a slot rather than slots of their own. It throws when `from` is not in the
 * template, so a reworded slot cannot leave a page printing the unvaried text without an error
 * (stage 2 review S2C-05).
 * @param {string} template
 * @param {string|RegExp} from
 * @param {string} to
 * @returns {string}
 */
export function swap(template, from, to) {
  const found = typeof from === 'string' ? template.includes(from) : new RegExp(from.source, from.flags.replace('g', '')).test(template);
  if (!found) throw new Error(`swap: ${String(from)} is not in the template ${JSON.stringify(String(template).slice(0, 80))}`);
  return template.replace(from, to);
}

/**
 * The runs of a text with <strong>…</strong> marks: [{ text, strong }]. A renderer esc()s each
 * run's text and wraps the strong ones; nothing else in a card slot is markup.
 * @param {string} text
 * @returns {readonly { text: string, strong: boolean }[]}
 */
export function strongParts(text) {
  const parts = [];
  const re = /<strong>(.*?)<\/strong>/g;
  let last = 0;
  let m;
  const s = String(text);
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push(Object.freeze({ text: s.slice(last, m.index), strong: false }));
    parts.push(Object.freeze({ text: m[1], strong: true }));
    last = re.lastIndex;
  }
  if (last < s.length) parts.push(Object.freeze({ text: s.slice(last), strong: false }));
  return Object.freeze(parts);
}

/**
 * The text without <strong> marks, as a screen reader or a meta description needs it.
 * @param {string} text
 * @returns {string}
 */
export function plainText(text) {
  return strongParts(text)
    .map((p) => p.text)
    .join('');
}

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

function monthDay(iso) {
  const [, mo, d] = iso.split('-').map(Number);
  return `${MONTHS[mo - 1]} ${d}`;
}

/**
 * A Part B quarter as the spec writes it, the one date that is not ISO: '2026-10-01/2026-12-31'
 * → 'Oct 1 to Dec 31, 2026'; a period across a year end names both years ('Dec 1, 2026 to Feb
 * 28, 2027'). Throws on anything that is not a period.
 * @param {string} period "YYYY-MM-DD/YYYY-MM-DD"
 * @returns {string}
 */
export function quarterText(period) {
  const p = parsePeriod(period);
  if (!p) throw new RangeError(`quarterText needs a period, got ${JSON.stringify(period)}`);
  const ys = p.start.slice(0, 4);
  const ye = p.end.slice(0, 4);
  return ys === ye ? `${monthDay(p.start)} to ${monthDay(p.end)}, ${ye}` : `${monthDay(p.start)}, ${ys} to ${monthDay(p.end)}, ${ye}`;
}

const COUNTED_NOUNS = Object.freeze({ tablet: 'tablets', capsule: 'capsules' });

/**
 * The card's one unit word and its plural: tablet/tablets or capsule/capsules for a product
 * priced per EA whose form is one (`noun` is eaForm().one in rules.js), mL/mL for ML, gram/grams
 * for GM, otherwise each/each.
 * @param {string|null} unit NADAC's unit: 'EA', 'ML' or 'GM'
 * @param {string|null} [noun] eaForm().one, e.g. 'tablet'
 * @returns {{ word: string, plural: string }}
 */
export function unitWords(unit, noun) {
  if (unit === 'ML') return Object.freeze({ word: 'mL', plural: 'mL' });
  if (unit === 'GM') return Object.freeze({ word: 'gram', plural: 'grams' });
  if (unit === 'EA' && typeof noun === 'string' && has(COUNTED_NOUNS, noun)) return Object.freeze({ word: noun, plural: COUNTED_NOUNS[noun] });
  return Object.freeze({ word: 'each', plural: 'each' });
}

/** How a card's quantity was reached, in qty.phrase's order. */
export const QTY_STARTS = Object.freeze(['reader', 'package', 'rule30', 'placeholder', 'fill']);

/**
 * A fill as the card shows it (decision 94): one decimal, half up, with thousands separators and the
 * decimal kept even when it is 0: 11.6496 → "11.6", 12 → "12.0", 1534.41 → "1,534.4".
 * @param {number} value
 * @returns {string}
 */
export function fillNumber(value) {
  const t = formatDecimal(roundHalfUp(value, 1));
  return t.includes('.') ? t : `${t}.0`;
}

/**
 * The words for an amount: { qty, unit_word, unit_plural, qty_phrase }, ready for fill().
 * `start` is how the quantity was reached (QTY_STARTS): 'reader' (typed, tapped or from &qty=,
 * and not an FDA package reading), 'package' (an FDA package reading, unchanged), 'rule30' (the
 * stated 30 start, unchanged), 'placeholder' (a 1 nothing backs) or 'fill' (Medicaid's average
 * fill, unchanged; decision 94). unit_plural is the singular for 1; qty has thousands separators,
 * and on a 'fill' start one decimal (fillNumber). `inner` is defaultQuantity().inner: on a 'package' start that
 * counts one inner unit of an FDA wholesale pack, the phrase names that unit ("1 vial (1 mL)"), not
 * "1 package" (qty.phrase.inner; stage 2 review F-E).
 * @param {'reader'|'package'|'rule30'|'placeholder'|'fill'} start
 * @param {number} qty
 * @param {{ word: string, plural: string }} words unitWords()
 * @param {{ word: string }|null} [inner]
 * @returns {{ qty: string, unit_word: string, unit_plural: string, qty_phrase: string }}
 */
export function qtyWords(start, qty, words, inner) {
  const i = QTY_STARTS.indexOf(start);
  if (i < 0) throw new RangeError(`qtyWords: unknown start ${JSON.stringify(start)}`);
  if (!words || typeof words.word !== 'string') throw new TypeError('qtyWords needs unitWords()');
  const n = Number(qty);
  const vars = { qty: start === 'fill' ? fillNumber(n) : formatCount(n), unit_word: words.word, unit_plural: n === 1 && start !== 'fill' ? words.word : words.plural };
  const phrase = start === 'package' && inner ? say('qty.phrase.inner', { ...vars, inner_word: inner.word }) : say('qty.phrase', vars, i);
  return Object.freeze({ ...vars, qty_phrase: phrase });
}

/**
 * "1 day", "4 days": an age as the freshness lines say it.
 * @param {number} n
 * @returns {string}
 */
export function dayWords(n) {
  return `${formatCount(n)} day${n === 1 ? '' : 's'}`;
}
