// The pairs a pharmacist reads for docs/GENERIC-CHECK.md (decision 84):
//   node tools/generic_check.mjs [--seed N] [--n 30]
//
// Draws N class A pairs (a brand and the generic its card's generic row links, genericOption() in
// src/core/related.js) from data/drugs.json with a fixed seed, and prints them as the worksheet's
// table: the brand, the generic, the figure CMS files on the brand's rows for its corresponding
// generic, the generic's own NADAC prices, the units, and what FDA lists for both. The draw orders
// every pair by the sha256 of "<seed>|<brand>" and takes the first N, so the same seed and the same
// data give the same pairs on any machine. The pharmacist's verdict column is left empty.

import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import { readData } from './site.mjs';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { siblings, genericOption } from '../src/core/related.js';
import { formatUnitPrice, formatCount } from '../src/core/money.js';

export const GENERIC_CHECK_SEED = 84;
export const GENERIC_CHECK_PAIRS = 30;

const unique = (xs) => [...new Set(xs)].sort();
const price = (v) => formatUnitPrice(v);
const span = (values) => {
  const n = [...new Set(values)].sort((a, b) => a - b);
  return n.length === 1 ? price(n[0]) : `${price(n[0])} to ${price(n[n.length - 1])}${n.length > 2 ? ` (${n.length} prices)` : ''}`;
};
const fda = (p) => {
  const ids = p.rows.map((r) => r.identity).filter(Boolean);
  if (!ids.length) return 'not listed';
  const f = (k) => unique(ids.map((i) => i[k])).join(' / ');
  return `${f('nonproprietary_name')}; ${f('dosage_form')}; ${f('route')}; ${f('strength')}`;
};
const cell = (s) => String(s).replace(/\|/g, '\\|');

/**
 * Every class A pair in the data, then the first `n` of them in the seed's order.
 * @param {object} doc data/drugs.json
 * @param {{ seed?: number, n?: number }} [opts]
 * @returns {{ all: number, pairs: object[] }}
 */
export function drawPairs(doc, { seed = GENERIC_CHECK_SEED, n = GENERIC_CHECK_PAIRS } = {}) {
  const products = groupProducts(linkRows(doc));
  const linked = [];
  for (const p of products) {
    const g = genericOption(p, () => siblings(p, products), undefined);
    if (g && g.kind === 'linked') linked.push({ brand: p, generic: g.sibling, filed: g.range.records });
  }
  const key = (x) => createHash('sha256').update(`${seed}|${x.brand.name}`).digest('hex');
  const pairs = linked
    .map((x) => ({ ...x, key: key(x) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, n);
  return { all: linked.length, pairs };
}

/** The worksheet's table, one row per pair, the verdict column empty. */
export function pairsTable(pairs) {
  const head = [
    '| # | brand (NADAC name) | generic the row links | CMS’s figure on the brand’s rows (Corresponding Generic Drug NADAC Per Unit, its effective date) | the generic’s own NADAC per unit (its NDCs) | unit | FDA: brand | FDA: generic | pharmacist’s verdict |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  const rows = pairs.map((x, i) => {
    const filed = `${span(x.filed.map((r) => r.value))} (eff. ${unique(x.filed.map((r) => r.effective_date)).join(', ')})`;
    const own = `${span(x.generic.rows.map((r) => r.nadac.value))} (${formatCount(x.generic.rows.length)} NDC${x.generic.rows.length === 1 ? '' : 's'})`;
    const unit = unique([...x.filed.map((r) => r.per), ...x.generic.rows.map((r) => r.nadac.per)]).join(', ');
    return `| ${i + 1} | ${cell(x.brand.name)} | ${cell(x.generic.name)} | ${filed} | ${own} | ${unit} | ${cell(fda(x.brand))} | ${cell(fda(x.generic))} | |`;
  });
  return [...head, ...rows].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args[i + 1]) : dflt;
  };
  const { doc } = readData();
  const { all, pairs } = drawPairs(doc, { seed: opt('--seed', GENERIC_CHECK_SEED), n: opt('--n', GENERIC_CHECK_PAIRS) });
  console.log(`NADAC file of ${doc.sources.nadac.as_of_date}: ${formatCount(all)} class A pairs; ${pairs.length} drawn with seed ${opt('--seed', GENERIC_CHECK_SEED)}.\n`);
  console.log(pairsTable(pairs));
}
