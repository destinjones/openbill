// The stage 2 rules over every product: node --max-old-space-size=6000 tools/sweep_rules.mjs [--data <file>] [--date YYYY-MM-DD] [--json]
//
// Prints how many products each card rule changes in data/drugs.json, with the current core
// (src/core), so a rule's reach can be checked against the stage 2 measurement after a data
// refresh or a rule change:
//   FX-01  placeholder starts (no multiple, no paid comparison until the reader sets an amount), and
//          the starts at Medicaid's average fill, held the same way (decision 94)
//   FX-02  oral solids that start at one FDA package count under 30
//   FX-04  products whose NADAC moved TIME_GAP_FACTOR times or more in the year's weekly files
//   FX-05  Part D names whose one average covers products too different to compare one by one
//   MFP    NDCs and cards with a Medicare negotiated price in force on the date
//   FX-11  the reason line of each card with no Medicare figure
// and every card's comparison form, at its starting quantity and with the quantity set.
//
//   --data <file>   default data/drugs.json (the real file, never its LFS pointer)
//   --date <day>    the day negotiated prices are judged on; default the NADAC file's as-of date
//   --json          print one JSON object instead of the text report
// Deterministic: products in name order, every count from the file alone.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { defaultQuantity, summarizeProduct, partDNameContext, nameWideTests, nameWide, timeGap, mfpStatus, paidComparison, TIME_GAP_FACTOR, NAME_WIDE_PRODUCT_FACTOR, NAME_WIDE_MAKER_FACTOR } from '../src/core/rules.js';
import { SLOTS } from '../src/core/words.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function args(argv) {
  const o = { data: path.join(ROOT, 'data', 'drugs.json'), date: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data') o.data = argv[++i];
    else if (argv[i] === '--date') o.date = argv[++i];
    else if (argv[i] === '--json') o.json = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  return o;
}

const tally = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);
const sorted = (map) => Object.fromEntries([...map].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
const unitOf = (p) => {
  const units = [...new Set(p.rows.map((r) => r.unit))];
  return units.length === 1 ? units[0] : 'mixed';
};

/** Every count of the sweep, as plain data. */
export function sweep(doc, opts = {}) {
  const date = opts.date || doc.sources.nadac.as_of_date;
  const rows = linkRows(doc);
  const products = groupProducts(rows).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const context = partDNameContext(rows);
  const tests = nameWideTests(rows);
  const sources = doc.sources;
  const out = { data: { schema: doc.schema, nadac_as_of: sources.nadac.as_of_date, date, rows: rows.length, products: products.length } };

  // FX-01, FX-02: the starting quantity.
  const starts = new Map();
  const placeholderByUnit = new Map();
  const fillByUnit = new Map();
  const packageCounts = new Map();
  const fx02 = [];
  let isPackage = 0;
  let chipMax = 0;
  let chipLongest = null;
  const chipOver = [];
  for (const p of products) {
    const dq = defaultQuantity(p.rows);
    tally(starts, `${unitOf(p)}:${dq.start}`);
    if (dq.start === 'placeholder') tally(placeholderByUnit, unitOf(p));
    if (dq.start === 'fill') tally(fillByUnit, unitOf(p));
    if (dq.is_package) isPackage++;
    if (dq.start === 'package' && dq.unit === 'EA') {
      tally(packageCounts, dq.qty);
      fx02.push(`${p.name}: ${dq.qty}`);
    }
    if (dq.fda_chip) {
      if (dq.fda_chip.text.length > chipMax) [chipMax, chipLongest] = [dq.fda_chip.text.length, dq.fda_chip.text];
      if (dq.fda_chip.text.length > SLOTS['qty.chip.fda'].max) chipOver.push(`${p.name}: ${dq.fda_chip.text}`);
    }
  }
  out.fx01 = {
    starts: sorted(starts),
    placeholder: [...placeholderByUnit.values()].reduce((a, b) => a + b, 0),
    placeholder_by_unit: sorted(placeholderByUnit),
    fill: [...fillByUnit.values()].reduce((a, b) => a + b, 0),
    fill_by_unit: sorted(fillByUnit),
    is_package: isPackage,
  };
  out.fx02 = {
    package_count_starts: fx02.length,
    by_count: Object.fromEntries([...packageCounts].sort((a, b) => a[0] - b[0])),
    fda_chip_longest: chipLongest,
    fda_chip_over_cap: chipOver,
    list: fx02,
  };

  // FX-05: the Part D names and the rows and products under the flagged ones.
  const flagged = [...tests.values()].filter((t) => t.flagged);
  const byTest = new Map();
  for (const t of flagged) tally(byTest, t.test);
  const rowsTested = rows.filter((r) => r.part_d && r.nadac && nameWide(r, context));
  const rowsFlagged = rowsTested.filter((r) => nameWide(r, context).flagged);
  out.fx05 = {
    factors: { product: NAME_WIDE_PRODUCT_FACTOR, maker: NAME_WIDE_MAKER_FACTOR },
    names_tested: tests.size,
    names_flagged: flagged.length,
    names_by_test: sorted(byTest),
    names_with_rule: { flip: flagged.filter((t) => t.flip).length, apart: flagged.filter((t) => t.apart).length, maker: flagged.filter((t) => t.maker).length },
    rows_tested: rowsTested.length,
    rows_flagged: rowsFlagged.length,
    products_flagged: new Set(rowsFlagged.map((r) => r.name)).size,
    maker_only: flagged.filter((t) => t.test === 'maker').map((t) => t.partd_name).sort(),
  };

  // Every card, at its starting quantity and with the quantity set (set: true), and the reader's
  // own number at the start (FX-01: held on a placeholder).
  const formsStart = new Map();
  const formsSet = new Map();
  const suppressed = new Map();
  const reasons = new Map();
  const fallback = [];
  const reasonOver = [];
  const noYear = [];
  const timeGapForms = new Map();
  const timeGapList = [];
  let fewClaims = 0;
  let paidHeld = 0;
  let paidHeldPlaceholder = 0;
  let placeholderShown = 0;
  let fillShown = 0;
  let paidHeldFill = 0;
  let mfpCards = 0;
  let mfpSome = 0;
  for (const p of products) {
    const dq = defaultQuantity(p.rows);
    const s0 = summarizeProduct(p.rows, dq.qty, { partDContext: context, sources, date });
    const s1 = summarizeProduct(p.rows, dq.qty, { partDContext: context, sources, date, set: true });
    tally(formsStart, `${s0.compare.kind}:${s0.compare.form}`);
    tally(formsSet, `${s1.compare.kind}:${s1.compare.form}`);
    if (s0.spread && s0.spread.suppressed) tally(suppressed, s0.spread.suppressed);
    if (dq.start === 'placeholder' && s0.compare.shown) placeholderShown++;
    if (dq.start === 'fill' && s0.compare.shown) fillShown++;
    const paid = paidComparison(12, s0);
    if (paid.held) {
      paidHeld++;
      if (dq.start === 'placeholder') paidHeldPlaceholder++;
      if (dq.start === 'fill') paidHeldFill++;
    }
    if (s1.compare.kind === 'part_d') {
      // Every Part D sentence keeps its data year (FX-04): the years line, or the time-gap body.
      // The tiny form says only that the price rounds to $0.00, with no Part D sentence.
      const text = s1.compare.lines.map((l) => l.text).join(' ');
      if (!/\b20\d\d\b/.test(text) && s1.compare.form !== 'none' && s1.compare.form !== 'tiny') noYear.push(`${p.name} (${s1.compare.form})`);
      if (s1.compare.lines.some((l) => l.key === 'compare.partd.few_claims')) fewClaims++;
    }
    if (timeGap(p.rows, sources)) {
      tally(timeGapForms, `${s1.compare.kind}:${s1.compare.form}`);
      timeGapList.push(`${p.name}: ${s1.compare.kind}:${s1.compare.form}`);
    }
    if (s0.compare.form === 'mfp') mfpCards++;
    if (p.rows.some((r) => mfpStatus(r, date).status === 'live')) mfpSome++;
    if (s0.medicare_reason) {
      tally(reasons, s0.medicare_reason.key);
      if (s0.medicare_reason.key === 'reason.fallback') fallback.push(p.name);
      const max = SLOTS[s0.medicare_reason.key].max;
      if (max && s0.medicare_reason.text.length > max) reasonOver.push(`${p.name} (${s0.medicare_reason.text.length} > ${max}): ${s0.medicare_reason.text}`);
    }
  }
  out.forms = { at_start: sorted(formsStart), set: sorted(formsSet), spread_suppressed_at_start: sorted(suppressed) };
  out.fx01.multiple_shown_on_placeholder = placeholderShown;
  out.fx01.paid_held_at_start = paidHeld;
  out.fx01.paid_held_on_placeholder = paidHeldPlaceholder;
  out.fx01.multiple_shown_on_fill = fillShown;
  out.fx01.paid_held_on_fill = paidHeldFill;
  out.fx05.cards_name_wide_set = formsSet.get('part_d:name_wide') || 0;
  out.fx05.cards_few_claims_set = fewClaims;
  out.fx04 = {
    factor: TIME_GAP_FACTOR,
    products: timeGapList.length,
    forms_set: sorted(timeGapForms),
    cards_time_gap_set: formsSet.get('part_d:time_gap') || 0,
    list: timeGapList,
    part_d_cards_without_a_year: noYear,
  };
  const live = rows.filter((r) => mfpStatus(r, date).status === 'live');
  out.mfp = { rows_live: live.length, products_some_ndc_live: mfpSome, cards_negotiated: mfpCards };
  out.fx11 = { cards_without_medicare: [...reasons.values()].reduce((a, b) => a + b, 0), by_key: sorted(reasons), fallback, over_cap: reasonOver };
  return out;
}

function report(o) {
  const lines = [];
  const kv = (obj) => Object.entries(obj).map(([k, v]) => `${k} ${v}`).join(', ');
  lines.push(`data: ${o.data.schema}, NADAC ${o.data.nadac_as_of}, negotiated prices on ${o.data.date}; ${o.data.rows} rows, ${o.data.products} products`);
  lines.push('');
  lines.push(`FX-01 placeholder starts: ${o.fx01.placeholder} (${kv(o.fx01.placeholder_by_unit)})`);
  lines.push(`  starts by unit: ${kv(o.fx01.starts)}`);
  lines.push(`  is_package (an FDA package reading): ${o.fx01.is_package}`);
  lines.push(`  a multiple shown on a placeholder: ${o.fx01.multiple_shown_on_placeholder}`);
  lines.push(`  paid comparison held at the start: ${o.fx01.paid_held_at_start}, of them on a placeholder: ${o.fx01.paid_held_on_placeholder}`);
  lines.push(`Starts at Medicaid's average fill: ${o.fx01.fill} (${kv(o.fx01.fill_by_unit)}); a multiple shown on one: ${o.fx01.multiple_shown_on_fill}; paid comparison held on one: ${o.fx01.paid_held_on_fill}`);
  lines.push(`FX-02 oral solids starting at one FDA package count: ${o.fx02.package_count_starts}`);
  lines.push(`  by count: ${kv(o.fx02.by_count)}`);
  lines.push(`  longest FDA chip: ${JSON.stringify(o.fx02.fda_chip_longest)}; over the cap: ${o.fx02.fda_chip_over_cap.length}`);
  for (const x of o.fx02.fda_chip_over_cap) lines.push(`    ${x}`);
  lines.push(`FX-04 NADAC moved ${o.fx04.factor}x or more: ${o.fx04.products} products; time-gap cards (quantity set): ${o.fx04.cards_time_gap_set}`);
  lines.push(`  their forms (quantity set): ${kv(o.fx04.forms_set)}`);
  for (const x of o.fx04.list) lines.push(`    ${x}`);
  lines.push(`  Part D cards whose comparison names no year: ${o.fx04.part_d_cards_without_a_year.length}`);
  for (const x of o.fx04.part_d_cards_without_a_year) lines.push(`    ${x}`);
  lines.push(`FX-05 Part D names tested ${o.fx05.names_tested}, flagged ${o.fx05.names_flagged} (leading test: ${kv(o.fx05.names_by_test)}; any rule: ${kv(o.fx05.names_with_rule)})`);
  lines.push(`  rows tested ${o.fx05.rows_tested}, rows under flagged names ${o.fx05.rows_flagged}, products ${o.fx05.products_flagged}`);
  lines.push(`  name-wide cards (quantity set): ${o.fx05.cards_name_wide_set}; Part D cards with the few-claims line: ${o.fx05.cards_few_claims_set}`);
  lines.push(`  flagged by the maker test alone: ${o.fx05.maker_only.join('; ')}`);
  lines.push(`MFP: ${o.mfp.rows_live} NDCs with a negotiated price in force; ${o.mfp.products_some_ndc_live} products with one on some NDC; ${o.mfp.cards_negotiated} negotiated-price cards (every NDC)`);
  lines.push(`FX-11 cards with no Medicare figure: ${o.fx11.cards_without_medicare}; reason.fallback ${o.fx11.fallback.length}; over the cap ${o.fx11.over_cap.length}`);
  for (const [k, v] of Object.entries(o.fx11.by_key)) lines.push(`    ${k} ${v}`);
  for (const x of o.fx11.fallback) lines.push(`    fallback: ${x}`);
  for (const x of o.fx11.over_cap) lines.push(`    over the cap: ${x}`);
  lines.push('');
  lines.push(`comparison forms at the start: ${kv(o.forms.at_start)}`);
  lines.push(`comparison forms, quantity set: ${kv(o.forms.set)}`);
  lines.push(`spread withheld at the start: ${kv(o.forms.spread_suppressed_at_start)}`);
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = args(process.argv.slice(2));
  const text = fs.readFileSync(o.data, 'utf8');
  if (text.startsWith('version https://git-lfs')) throw new Error(`${o.data} is an LFS pointer; run git lfs pull`);
  const result = sweep(JSON.parse(text), { date: o.date });
  process.stdout.write(o.json ? `${JSON.stringify(result, null, 2)}\n` : `${report(result)}\n`);
}
