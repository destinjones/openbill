// Product search over the linked rows of data/drugs.json (linkRows() in pack.js). A product
// is every row (NDC) with the same NADAC description (`name`). Index once with
// buildIndex(groupProducts(rows), searchTables(doc)); each search is a linear scan of precomputed
// strings, well under 10 ms for ~6,000 products. suggest() offers spelling corrections for a query
// that finds nothing. The order of the results is decision 54; it uses no displayed figure.
//
// A brand NADAC does not price under its own name finds the products of the generic name FDA lists
// for it (FX-09), marked as the generic's and never opened by Enter; a drug name that neither NADAC
// nor its generic's name finds is said to be missing (searchScreen), and a spelling suggestion for
// a name the tables know is labelled a different medicine. The words are SEARCH_TEXT.

import { looksLikeNdc, readNdc } from './ndc.js';
import { clipText } from './hash.js';
import { issueUrl } from './report.js';
import { SLOTS } from './words.js';
import { totalsName, totalUnderName } from './totals.js';
import { formatFiledTotal } from './money.js';

/**
 * Abbreviations folded together, so "metformin hydrochloride" finds "METFORMIN HCL".
 * Both the query and the names are mapped to the right-hand form. A mapped word only ever matches
 * a whole word: SYRINGE is SYR, but it does not start SYRUP.
 */
export const SYNONYMS = Object.freeze({
  HYDROCHLORIDE: 'HCL',
  HYDROBROMIDE: 'HBR',
  TAB: 'TABLET',
  TABS: 'TABLET',
  TABLETS: 'TABLET',
  CAP: 'CAPSULE',
  CAPS: 'CAPSULE',
  CAPSULES: 'CAPSULE',
  SOLUTION: 'SOLN',
  SUSPENSION: 'SUSP',
  SODIUM: 'SOD',
  POTASSIUM: 'POT',
  CREAM: 'CRM',
  OINTMENT: 'OINT',
  LOTION: 'LOT',
  SYRINGE: 'SYR',
  SYRINGES: 'SYR',
  DROPS: 'DROP',
  INJECTION: 'INJ',
  APAP: 'ACETAMINOPHEN',
  MICROGRAM: 'MCG',
  MICROGRAMS: 'MCG',
  MILLIGRAM: 'MG',
  MILLIGRAMS: 'MG',
  MILLILITER: 'ML',
  MILLILITERS: 'ML',
});

/** Words of a product's own name that say it is not the immediate-release form. */
const RELEASE_WORDS = new Set(['ER', 'XR', 'XL', 'SR', 'CR', 'DR', 'LA', 'LAR', 'XT', 'CD', 'EC', 'OSM', 'OSMOTIC']);
/** The units of a strength, which stay out of a family's key: 25 MG and 50 MG are one family. */
const STRENGTH_UNITS = new Set(['MG', 'MCG', 'GM', 'G', 'KG', 'ML', 'L', 'UNIT', 'UNITS', 'MEQ', 'MMOL', 'IU']);
/** NADAC's 30-character names shorten one word many ways; in a family's key they are one word. */
const FAMILY_WORDS = Object.freeze({ TB: 'TABLET', CP: 'CAPSULE', OSMOTIC: 'OSM', GASTRC: 'GASTR', VL: 'VIAL', SYRG: 'SYR', SYRN: 'SYR', SOL: 'SOLN', CHW: 'CHEW', DRP: 'DROP', SPRY: 'SPRAY' });
/** Name words for the rows FDA's directory gives no route or form for. */
const INJECTED_WORDS = new Set(['VIAL', 'VL', 'SYR', 'SYRG', 'SYRN', 'INJ', 'AMPUL', 'AMP', 'CARTRIDGE']);
const ORAL_SOLID_WORDS = new Set(['TABLET', 'CAPSULE', 'TB', 'CP', 'CPLT', 'CHEW', 'CHW', 'ODT']);
const INJECTED_ROUTE = /INTRA|SUBCUTANEOUS|PARENTERAL|EPIDURAL|PERINEURAL|INFILTRATION/;
/** A name that starts with two ingredients: HYDROCODONE-ACETAMINOPHEN, not OXYCODONE HCL. */
const COMBINATION_NAME = /^[A-Z]{4,}-[A-Z]{3,}/;
/**
 * How FDA's generic names (and Part D's) join ingredients: "Sulfamethoxazole and Trimethoprim",
 * "Hydrocodone/APAP", "LIDOCAINE HYDROCHLORIDE,EPINEPHRINE BITARTRATE". No hyphen: FDA writes a
 * biosimilar as "adalimumab-afzb". The comma is only read in FDA's names: Part D cuts its names
 * with commas ("Insulin Glargine,Hum.Rec.Anlog").
 */
const JOINED_NAME = /\b(?:and|with)\b|[/&+]/i;
const JOINED_FDA_NAME = /\b(?:and|with)\b|[/&+,]/i;
/**
 * Listed by under a quarter as many NDCs as the most-listed one beside it is rare: few makers, and
 * usually a higher price. A rare strength waits behind its family's common ones, and a query's
 * immediate-release products only come first when they are not rare next to the others.
 */
const COMMON_SHARE = 4;

function basic(s) {
  if (typeof s !== 'string') return [];
  return s
    .toUpperCase()
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1') // thousands separators: "5,000 UNIT" → "5000 UNIT"
    .replace(/(\d)\.(?=\d)/g, '$1\u0001') // keep decimal points: "0.5 MG"
    .replace(/[^\p{L}\p{N}\u0001]+/gu, ' ')
    .replace(/\u0001/g, '.')
    .replace(/(\d)(\p{L})/gu, '$1 $2') // "500MG" → "500 MG", "12HR" → "12 HR"
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .split(' ')
    .filter(Boolean);
}

/**
 * Normalize a query or a name for matching: uppercase, thousands separators dropped
 * ("1,000" → "1000"), punctuation to spaces (decimal points between digits kept), digits
 * split from letters, whitespace collapsed, and SYNONYMS
 * applied unless { synonyms: false }.
 * normalizeQuery(' Metformin  hydrochloride, 500mg ') → "METFORMIN HCL 500 MG".
 * @param {*} q
 * @param {{ synonyms?: boolean }} [opts]
 * @returns {string}
 */
export function normalizeQuery(q, opts = {}) {
  const tokens = basic(q);
  const out = opts.synonyms === false ? tokens : tokens.map((t) => SYNONYMS[t] || t);
  return out.join(' ');
}

/**
 * @typedef {object} Product
 * @property {string} name     the NADAC description shared by its rows
 * @property {object[]} rows   sorted by ndc
 * @property {string[]} ndcs
 * @property {string|null} unit  NADAC pricing unit, or null if the rows disagree
 * @property {string[]} names  searchable names: the NADAC name, then FDA proprietary and
 *                             nonproprietary names, then the Medicare Part D brand and
 *                             generic names of linked rows (distinct, case-insensitive)
 */

/**
 * Group rows into products keyed by row.name, sorted by name. Rows are linked rows
 * (linkRows in pack.js); an unlinked row simply contributes no Part D names.
 * @param {object[]} rows
 * @returns {Product[]}
 */
export function groupProducts(rows) {
  const byName = new Map();
  for (const row of rows) {
    if (!byName.has(row.name)) byName.set(row.name, []);
    byName.get(row.name).push(row);
  }
  const names = [...byName.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return names.map((name) => {
    const group = byName.get(name).slice().sort((a, b) => (a.ndc < b.ndc ? -1 : a.ndc > b.ndc ? 1 : 0));
    const units = [...new Set(group.map((r) => r.unit))];
    const searchable = [name];
    const seen = new Set([name.toUpperCase()]);
    const sources = [
      ['identity', 'proprietary_name'],
      ['identity', 'nonproprietary_name'],
      ['part_d', 'brand_name'],
      ['part_d', 'generic_name'],
    ];
    for (const [obj, key] of sources) {
      for (const r of group) {
        const v = r[obj] && r[obj][key];
        if (typeof v === 'string' && v.trim() && !seen.has(v.trim().toUpperCase())) {
          seen.add(v.trim().toUpperCase());
          searchable.push(v.trim());
        }
      }
    }
    return { name, rows: group, ndcs: group.map((r) => r.ndc), unit: units.length === 1 ? units[0] : null, names: searchable };
  });
}

/** Shortest word that suggest() corrects or offers as a correction. */
export const SUGGEST_MIN_LENGTH = 3;

const WORD_RE = /^\p{L}+$/u;
const NUMBER_RE = /^\d/;

/** What search needs to know about a product, whatever is typed. */
function factsOf(product) {
  const tokens = basic(product.name).map((t) => SYNONYMS[t] || t);
  const family = [];
  const strength = [];
  let release = false;
  let injected = false;
  let oralSolid = false;
  for (const t of tokens) {
    if (NUMBER_RE.test(t)) {
      strength.push(parseFloat(t));
      continue;
    }
    if (RELEASE_WORDS.has(t)) release = true;
    if (INJECTED_WORDS.has(t)) injected = true;
    if (ORAL_SOLID_WORDS.has(t)) oralSolid = true;
    if (!STRENGTH_UNITS.has(t)) family.push(FAMILY_WORDS[t] || t);
  }
  let claims = 0;
  // FDA names more than one ingredient for one of its NDCs: LIDOCAINE 1%-EPI 1:100,000 is
  // "Lidocaine Hydrochloride and Epinephrine", though its own name does not start with two.
  let mixture = false;
  for (const r of product.rows) {
    const c = r.part_d && r.part_d.claims && r.part_d.claims.value;
    if (typeof c === 'number' && c > claims) claims = c;
    const id = r.identity;
    if (id) {
      if (typeof id.nonproprietary_name === 'string' && JOINED_FDA_NAME.test(id.nonproprietary_name)) mixture = true;
      if (typeof id.route === 'string' && INJECTED_ROUTE.test(id.route)) injected = true;
      if (typeof id.dosage_form === 'string') {
        if (id.dosage_form.startsWith('INJECTION')) injected = true;
        // FDA calls a vaginal insert a tablet too.
        if (/^(TABLET|CAPSULE)/.test(id.dosage_form) && (typeof id.route !== 'string' || id.route.includes('ORAL'))) oralSolid = true;
      }
    }
  }
  const first = tokens.find((t) => !NUMBER_RE.test(t)) || '';
  const combination = COMBINATION_NAME.test(product.name);
  return { key: family.join(' '), strength, claims, release, injected, oralSolid: oralSolid && !injected, combination, mixture: mixture || combination, first, ndcs: product.rows.length, familyNdcs: 0, familyClaims: 0, rank: 0 };
}

function compareStrength(a, b) {
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/**
 * Every product's place in the order nothing typed can change: families by the NDC count of their
 * most-listed strength, then Part D claims; inside a family common strengths first, each group in
 * numeric order, so sertraline lists 25, 50, 100 and metformin lists 500, 850, 1,000.
 */
function rankProducts(products, facts) {
  const families = new Map();
  for (const f of facts) {
    const fam = families.get(f.key) || { ndcs: 0, claims: 0 };
    fam.ndcs = Math.max(fam.ndcs, f.ndcs);
    fam.claims = Math.max(fam.claims, f.claims);
    families.set(f.key, fam);
  }
  for (const f of facts) {
    const fam = families.get(f.key);
    f.familyNdcs = fam.ndcs;
    f.familyClaims = fam.claims;
    f.rare = f.ndcs * COMMON_SHARE < fam.ndcs;
  }
  const order = facts.map((_, i) => i);
  order.sort((x, y) => {
    const a = facts[x];
    const b = facts[y];
    if (a.familyNdcs !== b.familyNdcs) return b.familyNdcs - a.familyNdcs;
    if (a.familyClaims !== b.familyClaims) return b.familyClaims - a.familyClaims;
    if (a.key !== b.key) return a.key < b.key ? -1 : 1;
    if (a.rare !== b.rare) return a.rare ? 1 : -1;
    const s = compareStrength(a.strength, b.strength);
    if (s !== 0) return s;
    const na = products[x].name;
    const nb = products[y].name;
    return na < nb ? -1 : na > nb ? 1 : 0;
  });
  order.forEach((i, place) => {
    facts[i].rank = place;
  });
}

/** The generic names of an alias row: `generics`, or the one `generic` of an older row. */
function aliasGenerics(row) {
  if (Array.isArray(row.generics)) return row.generics.filter((g) => typeof g === 'string' && g.trim());
  return typeof row.generic === 'string' && row.generic.trim() ? [row.generic] : [];
}

/**
 * Build the search index for a list of products (from groupProducts). `vocab` maps every
 * word of the searchable names (letters only, at least SUGGEST_MIN_LENGTH long, raw and
 * synonym forms) to the number of products whose names use it; suggest() reads it, with `extra`
 * (the words of the tables below that no product uses, each counted 0) and `starts` (every word
 * that begins a name: the first word of a suggestion must be one).
 *
 * The tables come from searchTables(doc):
 * - `aliases`: rows of { name, generics, source, date }, a brand name and the generic names FDA
 *   lists for it, from the file `source` of `date` (an older row may give one `generic`). search()
 *   falls back on them, and marks what they return, since a generic's price is not the brand's.
 * - `negotiated`: rows of { names, ingredient, prices } for drugs with a Medicare negotiated
 *   price whose NDCs NADAC does not have (data/drugs.json mfp_without_nadac).
 * - `nadacAsOf`: the NADAC file's As of Date, which searchScreen() names when a drug is missing.
 * Every name in them is `known`: searchScreen() can say that NADAC does not have it.
 *
 * @param {Product[]} products
 * - `totals`: doc.part_d_totals (N7), read only by searchScreen() for a name NADAC does not have.
 * @param {{ aliases?: Iterable<{ name: string, generics?: string[], generic?: string, source: string, date?: string|null }>, negotiated?: Iterable<{ names: string[], ingredient?: string|null, prices: { effective_date: string|null, end_date: string|null, priced: boolean }[] }>, nadacAsOf?: string|null, totals?: object|null }} [opts]
 * @returns {{ products: Product[], entries: object[], byNdc: Map<string, number>, byCode: Map<string, number[]>, vocab: Map<string, number>, facts: object[], aliases: Map<string, object>, known: Map<string, object>, extra: Map<string, number>, starts: Set<string>, tokensOf: string[][], nadacAsOf: string|null, totals: object|null }}
 */
export function buildIndex(products, opts) {
  const steps = buildIndexSteps(products, opts);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

// Products, aliases and negotiated rows between two pauses of buildIndexSteps().
const INDEX_SLICE = 500;

/**
 * buildIndex() as a generator: it pauses (yields) after every INDEX_SLICE products, aliases or
 * negotiated rows and between its phases, and returns the same index. The page runs it a slice at
 * a time so no one task is long (decision 78); buildIndex() runs it straight through.
 * @param {Product[]} products
 * @param {object} [opts] as for buildIndex()
 * @returns {Generator<undefined, ReturnType<typeof buildIndex>, void>}
 */
export function buildIndexSteps(products, opts) {
  return indexSteps(products, opts);
}

/** The generator behind buildIndexSteps(), which exports it as a plain function (the bundler's conventions). */
function* indexSteps(products, { aliases = [], negotiated = [], nadacAsOf = null, totals = null } = {}) {
  const entries = [];
  const byNdc = new Map();
  const byCode = new Map();
  const vocab = new Map();
  const starts = new Set();
  const tokensOf = [];
  for (let i = 0; i < products.length; i++) {
    if (i % INDEX_SLICE === INDEX_SLICE - 1) yield;
    const p = products[i];
    for (const ndc of p.ndcs) {
      byNdc.set(ndc, i);
      const code = ndc.slice(0, 9);
      const list = byCode.get(code);
      if (!list) byCode.set(code, [i]);
      else if (list[list.length - 1] !== i) list.push(i);
    }
    const words = new Set();
    const all = new Set();
    for (const n of p.names) {
      const rawTokens = basic(n);
      const canonTokens = rawTokens.map((t) => SYNONYMS[t] || t);
      const raw = rawTokens.join(' ');
      const canon = canonTokens.join(' ');
      if (!canon) continue;
      const tokens = [...new Set([...rawTokens, ...canonTokens])];
      entries.push({ i, name: n, own: n === p.name, raw, canon, tokens, first: rawTokens[0] });
      starts.add(rawTokens[0]);
      for (const t of tokens) {
        all.add(t);
        if (t.length >= SUGGEST_MIN_LENGTH && WORD_RE.test(t)) words.add(t);
      }
    }
    tokensOf.push([...all]);
    for (const w of words) vocab.set(w, (vocab.get(w) || 0) + 1);
  }
  const facts = [];
  for (let i = 0; i < products.length; i++) {
    if (i % INDEX_SLICE === INDEX_SLICE - 1) yield;
    facts.push(factsOf(products[i]));
  }
  yield;
  rankProducts(products, facts);
  yield;

  const aliasMap = new Map();
  const known = new Map();
  const extra = new Map();
  // A name the tables know: what it is called, the generic names it is known by, and its
  // negotiated-price rows. Its words can be suggested, and its first word begins a name.
  const learn = (name, fields) => {
    const key = normalizeQuery(name);
    if (!key) return;
    let k = known.get(key);
    if (!k) {
      k = { name: name.trim().replace(/\s+/g, ' ').toUpperCase(), generics: [], alias: null, negotiated: [] };
      known.set(key, k);
    }
    if (fields.alias && !k.alias) k.alias = fields.alias;
    for (const g of fields.generics || []) if (!k.generics.includes(g)) k.generics.push(g);
    if (fields.negotiated) k.negotiated.push(fields.negotiated);
    const tokens = basic(name);
    if (tokens.length) starts.add(tokens[0]);
    for (const t of tokens) if (t.length >= SUGGEST_MIN_LENGTH && WORD_RE.test(t) && !vocab.has(t)) extra.set(t, 0);
  };
  let n = 0;
  for (const a of aliases) {
    if (++n % INDEX_SLICE === 0) yield;
    if (!a || typeof a.name !== 'string') continue;
    const key = normalizeQuery(a.name);
    const generics = aliasGenerics(a);
    if (!key || !generics.length) continue;
    // Two rows that read the same once punctuation is gone ("BACTRIM DS", "BACTRIM, DS") are one.
    const prev = aliasMap.get(key);
    const row = prev ? Object.freeze({ ...prev, generics: [...new Set([...aliasGenerics(prev), ...generics])] }) : a;
    aliasMap.set(key, row);
    learn(a.name, { alias: row, generics });
    for (const g of generics) learn(g, { generics: [g] });
  }
  for (const row of negotiated) {
    if (++n % INDEX_SLICE === 0) yield;
    if (!row || !Array.isArray(row.names)) continue;
    const generics = typeof row.ingredient === 'string' && row.ingredient.trim() ? [row.ingredient] : [];
    for (const name of row.names) if (typeof name === 'string') learn(name, { generics, negotiated: row });
    for (const g of generics) learn(g, { generics, negotiated: row });
  }
  for (const k of known.values()) Object.freeze(k.generics);
  const plainTotals = totals !== null && typeof totals === 'object' && !Array.isArray(totals) ? totals : null;
  return { products, entries, byNdc, byCode, vocab, facts, aliases: aliasMap, known, extra, starts, tokensOf, nadacAsOf: typeof nadacAsOf === 'string' ? nadacAsOf : null, totals: plainTotals };
}

function readQuery(text) {
  const raw = basic(text);
  if (!raw.length) return null;
  const canon = raw.map((t) => SYNONYMS[t] || t);
  const last = raw.length - 1;
  const letters = [...new Set([...raw, ...canon])].filter((t) => !NUMBER_RE.test(t));
  return {
    raw,
    canon,
    last,
    rawText: raw.join(' '),
    canonText: canon.join(' '),
    // A synonym only matches a whole word. So as a prefix of a name, the word still being typed
    // counts as typed (typing), and its synonym only with the word's end after it (canonWord).
    typing: [...canon.slice(0, last), raw[last]].join(' '),
    canonWord: `${canon.join(' ')} `,
    letters,
    release: canon.some((t) => RELEASE_WORDS.has(t)),
  };
}

/**
 * Whether every query word is a whole word of the name or starts one. Only the last word is still
 * being typed, so a number or a single letter before it has to be whole: "b12" does not find a
 * name with a B-word and the strength 120. Nothing here looks inside a word.
 */
function wordsStart(q, tokens) {
  for (let k = 0; k <= q.last; k++) {
    const a = q.raw[k];
    const b = q.canon[k];
    const exactOnly = k < q.last && (a.length === 1 || NUMBER_RE.test(a));
    let found = false;
    for (const t of tokens) {
      if (t === a || t === b || (!exactOnly && t.startsWith(a))) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

function everyWordWhole(q, tokens) {
  for (let k = 0; k <= q.last; k++) {
    if (!tokens.includes(q.raw[k]) && !tokens.includes(q.canon[k])) return false;
  }
  return true;
}

/**
 * A partial match: the letters found are only the start of a word other than the name's first,
 * as "ultram" is the start of griseofulvin ULTRAMicrosize. The last word may be incomplete beside
 * a word that is whole: that is someone still typing "sertraline 5".
 */
function isPartial(q, e) {
  let anchored = false;
  let looseLast = false;
  for (let k = 0; k <= q.last; k++) {
    const a = q.raw[k];
    if (e.tokens.includes(a) || e.tokens.includes(q.canon[k]) || e.first.startsWith(a)) anchored = true;
    else if (k < q.last) return true;
    else looseLast = true;
  }
  return looseLast && !anchored;
}

// How a product meets the query, best first. Its own NADAC name beats the names FDA and Part D use
// for it, so "amlodipine" lists AMLODIPINE BESYLATE before KATERZIA, whose FDA name is amlodipine.
const TIER_EXACT = 0; // the query is the product's own name
const TIER_OWN = 1; // the own name starts with a query word and has them all
const TIER_FIRST_WORD = 2; // the own name starts with a query word; another name has them all
const TIER_OWN_WORDS = 3; // the own name has them all, none at its start
const TIER_OTHER = 4; // only another name has them
const TIER_PARTIAL = 5;
const TIERS = 6;
const MATCHES = ['exact', 'prefix', 'tokens'];

function nameHits(index, q) {
  const { facts } = index;
  const best = new Map();
  for (const e of index.entries) {
    let level;
    if (e.canon === q.canonText || e.raw === q.rawText) level = 0;
    else if (e.raw.startsWith(q.rawText) || e.canon.startsWith(q.typing) || e.canon.startsWith(q.canonWord)) level = 1;
    else if (wordsStart(q, e.tokens)) level = 2;
    else continue;
    const whole = level === 0 || everyWordWhole(q, e.tokens);
    const anchored = q.letters.some((w) => facts[e.i].first.startsWith(w));
    let tier;
    if (level === 2 && !whole && isPartial(q, e)) tier = TIER_PARTIAL;
    else if (level === 0 && e.own) tier = TIER_EXACT;
    else if (e.own) tier = anchored ? TIER_OWN : TIER_OWN_WORDS;
    else if (anchored) tier = TIER_FIRST_WORD;
    // Part of a word of another name, with nothing of the product's own: griseofulvin for "ultram".
    else tier = whole ? TIER_OTHER : TIER_PARTIAL;
    const prev = best.get(e.i);
    if (!prev || tier < prev.tier || (tier === prev.tier && ((whole && !prev.whole) || (whole === prev.whole && e.raw.length < prev.entry.raw.length)))) {
      best.set(e.i, { i: e.i, tier, whole, level, entry: e, held: 0 });
    }
  }
  const hits = [...best.values()];
  const seen = {};
  for (const key of ['all', 'oral', 'single', 'combination', 'plain', 'plainOral', 'released']) seen[key] = new Array(TIERS).fill(0);
  const raise = (key, tier, n) => {
    if (n > seen[key][tier]) seen[key][tier] = n;
  };
  for (const h of hits) {
    const f = facts[h.i];
    const n = f.familyNdcs;
    raise('all', h.tier, n);
    if (f.oralSolid) raise('oral', h.tier, n);
    if (f.release) raise('released', h.tier, n);
    else if (!f.injected) {
      raise('plain', h.tier, n);
      if (f.oralSolid) raise('plainOral', h.tier, n);
      raise(f.combination ? 'combination' : 'single', h.tier, n);
    }
  }
  for (const h of hits) h.held = holdFor(facts[h.i], h.tier, q, seen);
  hits.sort((a, b) => a.tier - b.tier || (a.whole === b.whole ? 0 : a.whole ? -1 : 1) || (a.tier === TIER_OTHER ? a.level - b.level : 0) || a.held - b.held || facts[a.i].rank - facts[b.i].rank);
  return hits;
}

/**
 * How far back a product sits inside its tier, once the query has been looked at as a whole (0 is
 * not at all). A vial when the same words also find a tablet; a combination when the ingredient is
 * also listed alone; a release form when the query names none and an immediate-release form is
 * there to prefer, not a rare one, or "omeprazole" would hide OMEPRAZOLE DR; anything else when
 * tablets and capsules are at least half as widely listed.
 */
function holdFor(f, tier, q, seen) {
  if (f.injected && seen.oral[tier]) return 4;
  if (f.combination && seen.single[tier] * COMMON_SHARE >= seen.combination[tier]) return 3;
  if (f.release && !q.release && (f.oralSolid ? seen.plainOral[tier] : seen.plain[tier]) * COMMON_SHARE >= seen.released[tier]) return 2;
  if (!f.oralSolid && seen.oral[tier] * 2 >= seen.all[tier]) return 1;
  return 0;
}

function hitResult(index, h) {
  const e = h.entry;
  return { product: index.products[h.i], match: h.tier === TIER_PARTIAL ? 'partial' : MATCHES[h.level], matched: e.name, own: e.own };
}

/** The first row of a product whose NDC starts with a labeler and product code. */
function rowWithCode(product, code) {
  return product.rows.find((r) => r.ndc.startsWith(code));
}

function ndcResults(index, read) {
  const out = [];
  const add = (i, fields) => {
    if (!out.some((r) => r.product === index.products[i])) out.push({ product: index.products[i], own: false, ...fields });
  };
  if (read.kind === 'product') {
    for (const code of read.codes) {
      for (const i of index.byCode.get(code) || []) add(i, { match: 'ndc-product', matched: rowWithCode(index.products[i], code).ndc, entered: null, code });
    }
  } else {
    for (const ndc of read.ndcs) {
      const i = index.byNdc.get(ndc);
      if (i !== undefined) add(i, { match: 'ndc', matched: ndc, entered: ndc, guess: read.guess });
    }
    if (!out.length) {
      // Not in NADAC, but its labeler and product code is: the same product in another package.
      for (const ndc of read.ndcs) {
        const code = ndc.slice(0, 9);
        for (const i of index.byCode.get(code) || []) add(i, { match: 'ndc-package', matched: rowWithCode(index.products[i], code).ndc, entered: ndc, guess: read.guess });
      }
    }
  }
  const ambiguous = out.length > 1;
  for (const r of out) {
    r.ambiguous = ambiguous;
    const row = r.product.rows.find((x) => x.ndc === r.matched);
    r.printed = row && row.identity && typeof row.identity.package_ndc === 'string' ? row.identity.package_ndc : null;
  }
  // The number as typed is FDA's own form of one reading: that one first. Every reading is listed.
  if (read.digits) {
    const isPrinted = (r) => Boolean(r.printed) && r.printed.replace(/-/g, '') === read.digits;
    out.sort((a, b) => Number(isPrinted(b)) - Number(isPrinted(a)));
  }
  return out;
}

/**
 * Search products. Text that reads as an NDC (readNdc in ndc.js) resolves to its product(s):
 * match 'ndc' for the exact package, 'ndc-package' for the same labeler and product in another
 * package when the exact one is not in the file, 'ndc-product' for a labeler and product code with
 * no package. Those results also say { entered, ambiguous, guess, printed }: the NDC to keep with
 * the card (entered), that the digits fit other products too (ambiguous), that a 12-digit number
 * was read as an NDC (guess), and FDA's own form of the result's NDC (printed).
 *
 * Otherwise a name matches when every query word is a whole word of it or starts one, never
 * inside a word. match is 'exact', 'prefix' or 'tokens', or 'partial' when the letters only start
 * a word other than the name's first (see isPartial). The order is, in turn: how the product
 * meets the query (the TIER_ constants), whether every word was whole, a form to hold back
 * (nameHits), then rankProducts(). Each product appears once. `own` says the matched name is the
 * product's own.
 *
 * When no name has every query word whole (only partial matches, or names the last word merely
 * starts), the alias table passed to buildIndex is read (aliasResults): a query that is a brand in
 * it, or starts with one ("prozac 20"), lists the products of the generic names FDA gives that
 * brand, in the same order, each saying which row led there (alias) and through which generic name
 * (generic). A known name that neither NADAC nor its generic's name finds (missingName) lists
 * nothing, since what its letters start can only be another medicine.
 *
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} query
 * @param {{ limit?: number }} [opts]
 * @returns {{ product: Product, match: string, matched: string, own: boolean, [key: string]: * }[]}
 */
export function search(index, query, { limit = 20 } = {}) {
  if (typeof query !== 'string' || !query.trim()) return [];
  const read = readNdc(query);
  if (read) {
    const found = ndcResults(index, read);
    if (found.length || read.kind === 'package') return found.slice(0, limit);
  }
  const q = readQuery(query);
  if (!q) return [];
  const hits = nameHits(index, q);
  if (!hits.some(namedBy)) {
    const via = aliasResults(index, q);
    if (via.length) return via.slice(0, limit);
    if (hits.length && missingName(index, q)) return [];
  }
  return hits.slice(0, limit).map((h) => hitResult(index, h));
}

/** A product whose name has every query word whole: NADAC names the query. */
function namedBy(h) {
  return h.tier !== TIER_PARTIAL && h.whole;
}

/** The longest run of a query's first words that is a key of `map`, and the words after it. */
function leadingKey(map, q) {
  if (!(map instanceof Map) || !map.size) return null;
  for (let n = q.canon.length; n > 0; n--) {
    const value = map.get(q.canon.slice(0, n).join(' '));
    if (value) return { value, rest: n < q.canon.length ? { raw: q.raw.slice(n), canon: q.canon.slice(n), last: q.canon.length - n - 1 } : null };
  }
  return null;
}

/**
 * Whether a generic name's hit is that generic: every word whole, never a partial match, and for
 * one ingredient never a product of several (PIOGLITAZONE-METFORMIN is not pioglitazone, and
 * LIDOCAINE 1%-EPI is not lidocaine), by its own name, by FDA's name for one of its NDCs, or by
 * the name that matched.
 */
function isTheGeneric(index, h, single) {
  if (h.tier === TIER_PARTIAL || !h.whole) return false;
  if (!single) return true;
  if (index.facts[h.i].mixture) return false;
  return !(h.entry.own ? COMBINATION_NAME.test(h.entry.name) : JOINED_NAME.test(h.entry.name));
}

/**
 * The products a query reaches through the alias table: for the brand its first words name, each
 * generic name of its row searched in turn (decision 54's order), kept where isTheGeneric(), and
 * where the query's other words ("prozac 20 mg") are words of the product's names. Each result
 * also says { alias, generic }: the row, and the generic name that found it.
 */
function aliasResults(index, q) {
  const found = leadingKey(index.aliases, q);
  if (!found) return [];
  const row = found.value;
  const out = [];
  const seen = new Set();
  for (const generic of aliasGenerics(row)) {
    const g = readQuery(generic);
    if (!g) continue;
    const single = !JOINED_FDA_NAME.test(generic);
    for (const h of nameHits(index, g)) {
      if (seen.has(h.i) || !isTheGeneric(index, h, single)) continue;
      if (found.rest && !wordsStart(found.rest, index.tokensOf[h.i])) continue;
      seen.add(h.i);
      out.push({ ...hitResult(index, h), alias: row, generic });
    }
  }
  return out;
}

/** Joining words, and the words FDA adds to a generic name for its form, salt or route. */
const NOT_INGREDIENT = new Set(
  (
    'AND WITH PLUS FOR OF THE IN ' +
    'INJ INJECTION INJECTABLE SOLN SUSP TABLET CAPSULE CRM OINT LOT GEL JELLY TOPICAL ORAL FILM COATED POWDER KIT SPRAY PATCH ' +
    'EXTENDED RELEASE DELAYED CHEWABLE CONCENTRATE EMULSION SYRUP ELIXIR LIQUID DROP OPHTHALMIC OTIC NASAL RECTAL VAGINAL ' +
    'SUPPOSITORY TRANSDERMAL INHALATION AEROSOL FOAM SHAMPOO WASH CLEANSER PASTE RINSE ENTERIC ORALLY DISINTEGRATING ' +
    'LYOPHILIZED SINGLE DOSE USE INTRAVENOUS SUBCUTANEOUS INTRAMUSCULAR ' +
    'HCL HBR SOD CALCIUM MAGNESIUM SULFATE ACETATE CITRATE MALEATE MESYLATE BESYLATE TARTRATE BITARTRATE SUCCINATE FUMARATE ' +
    'PHOSPHATE BROMIDE CHLORIDE DIHYDRATE MONOHYDRATE TRIHYDRATE HEMIHYDRATE ANHYDROUS ESYLATE TOSYLATE DISODIUM HYCLATE ' +
    'MONOBASIC DIBASIC HUMAN RECOMBINANT'
  ).split(' '),
);

/** The words of a name that name its ingredients, each searched alone by missingName(). */
function ingredientWords(name) {
  return basic(name)
    .map((t) => SYNONYMS[t] || t)
    .filter((t) => t.length >= 4 && WORD_RE.test(t) && !NOT_INGREDIENT.has(t));
}

/**
 * The known name (buildIndex) a query is, or starts with, when NADAC has none of it: not one
 * ingredient word of that name or of any generic name it is known by finds a product, alone,
 * by any name, except as a partial match. So a name is never called missing while a product's
 * names have a word of it (ABACAVIR, LAMIVUDINE AND ZIDOVUDINE is not missing while ABACAVIR is
 * there). null otherwise, and for a name with no word to look for.
 */
function missingName(index, q) {
  const found = leadingKey(index.known, q);
  if (!found) return null;
  const k = found.value;
  const words = new Set([k.name, ...k.generics].flatMap(ingredientWords));
  if (!words.size) return null;
  for (const w of words) {
    if (nameHits(index, readQuery(w)).some((h) => h.tier !== TIER_PARTIAL)) return null;
  }
  return k;
}

/**
 * What Enter may open from a search's full results, or null to stay on the list: only the query's
 * one result or a product's own exact name. The top of a longer list may not be what was meant,
 * and an ambiguous NDC, a partial match, another package and a guess are for the reader to choose.
 * @param {ReturnType<typeof search>} results
 * @returns {ReturnType<typeof search>[number]|null}
 */
export function enterChoice(results) {
  if (!Array.isArray(results) || !results.length) return null;
  const top = results[0];
  // Two names can read the same once punctuation is gone; then the name typed does not settle it.
  const exact = (r) => r && r.match === 'exact' && r.own;
  if (exact(top)) return exact(results[1]) ? null : top;
  if (results.length !== 1 || top.alias || top.guess) return null;
  // Found only in another name's list of ingredients: ferrous sulfate, in one multivitamin.
  if (top.match === 'tokens' && !top.own) return null;
  return top.match === 'partial' || top.match === 'ndc-package' ? null : top;
}

/**
 * Edit distance between two strings, counting an insertion, a deletion, a substitution or a
 * swap of two neighbouring characters as one edit (optimal string alignment). Stops early and
 * returns max + 1 once the distance must exceed `max`.
 * editDistance('METFROMIN', 'METFORMIN') → 1.
 * @param {string} a
 * @param {string} b
 * @param {number} [max]
 * @returns {number}
 */
export function editDistance(a, b, max = Infinity) {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}

/**
 * Shortest query word that suggest() corrects by two edits; shorter ones take one. Two edits on a
 * shorter word are most of it: ADVIL to ADVAIR, MOTRIN to MOTION, ALEVE to ALOE (FX-09).
 */
export const SUGGEST_TWO_EDITS = 7;

/**
 * The spelling neighbours of each query word, or the word itself (d 0) when it is left alone.
 * With tableWords, the words of the tables' names (index.extra) count as spelled right and can be
 * offered; without, only product words do.
 */
function spellOptions(index, tokens, { tableWords }) {
  const vocab = index.vocab instanceof Map ? index.vocab : new Map();
  const extra = tableWords && index.extra instanceof Map ? index.extra : new Map();
  const starts = index.starts instanceof Set ? index.starts : null;
  const own = [...vocab.keys()];
  const words = [...own, ...extra.keys()];
  return tokens.map((t, k) => {
    const canon = SYNONYMS[t] || t;
    // A word that starts a product word is still being typed. One that only starts a table's word
    // finds nothing, so it is spelled out: "lenalidomid" is LENALIDOMIDE, which NADAC does not have.
    const known = vocab.has(t) || vocab.has(canon) || extra.has(t) || own.some((w) => w.startsWith(t));
    if (known || t.length < SUGGEST_MIN_LENGTH || !WORD_RE.test(t)) return [{ word: t, d: 0 }];
    const max = t.length >= SUGGEST_TWO_EDITS ? 2 : 1;
    const found = [];
    for (const w of words) {
      if (Math.abs(w.length - t.length) > max) continue;
      // The first word offered begins a name: never a word from inside one (PACK, AUTO, ACTION) or
      // a fragment NADAC's 30 characters left (AMOXICIL, ATORVAST).
      if (k === 0 && starts && !starts.has(w)) continue;
      const d = editDistance(t, w, max);
      if (d > max || (d > 1 && (w.includes(t) || w[0] !== t[0]))) continue;
      found.push({ word: w, d, n: vocab.get(w) || 0 });
    }
    found.sort((a, b) => a.d - b.d || b.n - a.n || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));
    return found.length ? found.slice(0, 3) : [{ word: t, d: 0 }];
  });
}

/**
 * Spelling suggestions for a query that finds nothing: [{ query, distance, kind }], best first, at
 * most `limit` (default 3). Each query word that is not a word of any product name or of the
 * tables (and does not start one) is compared with the index vocabulary (buildIndex): words within
 * 2 edits for query words of SUGGEST_TWO_EDITS or more letters, within 1 edit for shorter ones
 * from SUGGEST_MIN_LENGTH (see editDistance); shorter words, numbers and NDCs are never corrected.
 * A longer word that merely holds the query is not offered (STATIN is not a misspelling of
 * NYSTATIN), two edits must keep the first letter (LOPID is not RAPID; one edit may do either), and
 * the first word offered must begin a name.
 * Candidates are ranked by total edits, then by how many products use the word. Only corrected
 * queries that search() finds something for, or that are known names NADAC does not have, are
 * returned, in normalized upper case: suggest(index, 'metfromin') →
 * [{ query: 'METFORMIN', distance: 1, kind: 'close' }]. A query that already finds something gives [].
 *
 * kind 'close' is a word close in spelling (search.suggest.close). kind 'different' is for a query
 * that is itself a name the tables know, which NADAC does not have: only product words are
 * offered, each another medicine (search.suggest.different).
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} query
 * @param {{ limit?: number }} [opts]
 * @returns {{ query: string, distance: number, kind: 'close'|'different' }[]}
 */
export function suggest(index, query, { limit = 3 } = {}) {
  if (typeof query !== 'string' || !query.trim() || looksLikeNdc(query)) return [];
  if (search(index, query, { limit: 1 }).length) return [];
  const tokens = basic(query);
  if (!tokens.length) return [];
  const q = readQuery(query);
  // A known name is spelled right; what is near it in spelling is another medicine.
  const known = Boolean(q && missingName(index, q));
  const options = spellOptions(index, tokens, { tableWords: !known });
  const candidates = [options.map((o) => o[0])];
  options.forEach((o, i) => {
    for (let k = 1; k < o.length; k++) candidates.push(options.map((x, j) => (j === i ? o[k] : x[0])));
  });
  const scored = candidates
    .map((c) => ({ query: c.map((x) => x.word).join(' '), distance: c.reduce((s, x) => s + x.d, 0) }))
    .filter((c) => c.distance > 0)
    .sort((a, b) => a.distance - b.distance);
  const out = [];
  for (const c of scored) {
    if (out.length >= limit) break;
    if (out.some((o) => o.query === c.query)) continue;
    const reaches = search(index, c.query, { limit: 1 }).length > 0;
    if (known && reaches) out.push(Object.freeze({ ...c, kind: 'different' }));
    else if (!known && (reaches || missingName(index, readQuery(c.query)))) out.push(Object.freeze({ ...c, kind: 'close' }));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The tables, and what the search screen says (FX-09)

/** How the search screen names the file an alias row comes from (search.alias.source). */
export const ALIAS_SOURCES = Object.freeze({
  fda_ndc: "FDA's NDC Directory",
  orange_book: "FDA's Orange Book",
});

/**
 * The tables buildIndex() reads, from a drugs doc (schema openbill.drugs/5):
 * - aliases: one row per entry of doc.fda_names, { name, generics, source: 'fda_ndc', date }:
 *   FDA's proprietary name, upper case, and the nonproprietary names its NDC Directory lists under
 *   it, from the file of sources.fda_ndc.as_of_date. Prescription records only (the builder's
 *   choice); a table with over-the-counter names is read the same way.
 * - negotiated: doc.mfp_without_nadac grouped by selected drug, { names, ingredient, prices }: the
 *   names CMS's negotiated-price file gives the drug ("ELIQUIS; ELIQUIS SPRINKLE" is two), its
 *   ingredient, and each price row's dates, and whether it has a price (IPAY 2028 rows have none).
 * - nadacAsOf: sources.nadac.as_of_date.
 * - totals: doc.part_d_totals as it is (N7, decision 92), or null.
 * Anything missing or malformed gives an empty table, never an invented row.
 * @param {object} doc
 * @returns {{ aliases: object[], negotiated: object[], nadacAsOf: string|null, totals: object|null }}
 */
export function searchTables(doc) {
  const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const sources = doc && plain(doc.sources) ? doc.sources : {};
  const dateOf = (s) => (plain(s) && typeof s.as_of_date === 'string' ? s.as_of_date : null);
  const fdaDate = dateOf(sources.fda_ndc);
  const aliases = [];
  if (doc && plain(doc.fda_names)) {
    for (const [name, generics] of Object.entries(doc.fda_names)) {
      if (!Array.isArray(generics)) continue;
      const list = generics.filter((g) => typeof g === 'string' && g.trim());
      if (name.trim() && list.length) aliases.push(Object.freeze({ name, generics: Object.freeze(list), source: 'fda_ndc', date: fdaDate }));
    }
  }
  const byDrug = new Map();
  if (doc && plain(doc.mfp_without_nadac)) {
    for (const e of Object.values(doc.mfp_without_nadac)) {
      if (!plain(e) || typeof e.selected_drug !== 'string' || !e.selected_drug.trim()) continue;
      let d = byDrug.get(e.selected_drug);
      if (!d) {
        d = { names: e.selected_drug.split(';').map((s) => s.trim()).filter(Boolean), ingredient: typeof e.ingredient === 'string' ? e.ingredient : null, prices: [] };
        byDrug.set(e.selected_drug, d);
      }
      for (const p of Array.isArray(e.prices) ? e.prices : []) {
        if (!plain(p)) continue;
        const priced = plain(p.unit_price) && typeof p.unit_price.value === 'number';
        d.prices.push(Object.freeze({ effective_date: typeof p.effective_date === 'string' ? p.effective_date : null, end_date: typeof p.end_date === 'string' ? p.end_date : null, priced }));
      }
    }
  }
  const negotiated = [...byDrug.keys()].sort().map((k) => {
    const d = byDrug.get(k);
    return Object.freeze({ names: Object.freeze(d.names), ingredient: d.ingredient, prices: Object.freeze(d.prices) });
  });
  return { aliases, negotiated, nadacAsOf: dateOf(sources.nadac), totals: doc && plain(doc.part_d_totals) ? doc.part_d_totals : null };
}

/**
 * The year of the negotiated price in force on `today` (ISO) for any of a known name's rows: a
 * row with a price whose effective date is on or before today and whose end date is blank or on
 * or after it (rows that end before they start were left out by the builder). The latest such
 * year, or null: none in force, or no date to tell by.
 */
function negotiatedYear(k, today) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  let year = null;
  for (const n of k.negotiated) {
    for (const p of n.prices) {
      if (!p.priced || !p.effective_date || p.effective_date > today || (p.end_date && p.end_date < today)) continue;
      const y = p.effective_date.slice(0, 4);
      if (!year || y > year) year = y;
    }
  }
  return year;
}

/** The search screen's slots (the stage 2 wording spec, area "Search (FX-09)"), in this order. */
const SEARCH_KEYS = Object.freeze([
  'search.alias',
  'search.alias.guard',
  'search.alias.source',
  'search.absent',
  'search.absent.scope',
  'search.absent.report',
  'search.mfp_no_nadac',
  'search.total',
  'search.total.note',
  'search.total.outlier',
  'search.total.source',
  'search.suggest.different',
  'search.suggest.close',
  'search.no_match',
  'search.partial',
  'search.hint',
]);

/**
 * The search screen's words, read from SLOTS in words.js so there is one copy of each (stage 2
 * review S2C-07: this table was a second copy that the page showed, and nothing compared the two).
 * The facts behind each line are in its slot's comment (od-01, nadac-26, nadac-07, mfp-33).
 * searchText() fills them; the caps are SEARCH_TEXT_MAX.
 */
export const SEARCH_TEXT = Object.freeze(Object.fromEntries(SEARCH_KEYS.map((k) => [k, SLOTS[k].text])));

/** Each search slot's character cap (the spec's max_chars, counted in code points), from SLOTS. */
export const SEARCH_TEXT_MAX = Object.freeze(Object.fromEntries(SEARCH_KEYS.map((k) => [k, SLOTS[k].max])));

/** Placeholders that hold names from the data, which searchText() may shorten to keep a cap. */
const NAME_FIELDS = ['generic', 'brand', 'name', 'suggestion'];

/** Shortest a name is cut to, to keep a line within its cap. */
const NAME_MIN = 12;

const codePoints = (s) => [...s].length;

/**
 * One search slot, filled. Every placeholder must be given. The reader's own words ({query}) are
 * cut to clipText()'s 80 characters (FX-15) and no further; if the line is then still over its cap,
 * the longest of the names from the data is shortened, with "…", until it fits (or is NAME_MIN
 * characters). The text is plain: the caller escapes it.
 * searchText('search.alias.guard', { generic: 'fluoxetine hydrochloride', brand: 'PROZAC' }) →
 * 'The prices below are for fluoxetine hydrochloride, not for PROZAC.'
 * @param {string} key  a key of SEARCH_TEXT
 * @param {Record<string, string>} [values]
 * @returns {string}
 */
export function searchText(key, values = {}) {
  if (!Object.prototype.hasOwnProperty.call(SEARCH_TEXT, key)) throw new Error(`no search text ${JSON.stringify(key)}`);
  const template = SEARCH_TEXT[key];
  const vals = {};
  for (const [, field] of template.matchAll(/\{(\w+)\}/g)) {
    const v = values[field];
    if (v === undefined || v === null || String(v) === '') throw new Error(`${key} needs {${field}}`);
    vals[field] = field === 'query' ? clipText(String(v)) : String(v);
  }
  const fill = () => template.replace(/\{(\w+)\}/g, (_, f) => vals[f]);
  let text = fill();
  const max = SEARCH_TEXT_MAX[key];
  while (codePoints(text) > max) {
    const field = NAME_FIELDS.filter((f) => f in vals && vals[f].length > NAME_MIN).sort((a, b) => vals[b].length - vals[a].length)[0];
    if (!field) break;
    vals[field] = clipText(vals[field], Math.max(NAME_MIN, vals[field].length - (codePoints(text) - max) - 1));
    text = fill();
  }
  return text;
}

/** Words FDA's generic names keep as written: short all-capital ones (APAP) and mixed case (HCl). */
const KEEP_CASE = /^(?!AND$|WITH$|FOR$|OF$|IN$)[A-Z]{2,4}$|[a-z][A-Z]|^[A-Z][a-z]*[A-Z]/;

/**
 * A generic name as the search lines write it: FDA's spelling in lower case, except abbreviations
 * (Hydrocodone/APAP → hydrocodone/APAP), so it reads as a name and not as a product.
 */
function genericWords(g) {
  return g.trim().replace(/\s+/g, ' ').replace(/[A-Za-z]+/g, (w) => (KEEP_CASE.test(w) ? w : w.toLowerCase()));
}

/**
 * The Part D total (N7, decision 92) a missing name's screen shows, or null: only for a name that
 * is an FDA proprietary name (a row of doc.fda_names, which lists prescription records only) and,
 * letter for letter (totalsName), a CMS brand name in part_d_totals with a spending record. A
 * generic name the alias table taught the index is not one: no total is found through it.
 */
function missingTotal(index, gone) {
  if (!index.totals || !gone.alias || totalsName(gone.alias.name) !== totalsName(gone.name)) return null;
  const hit = totalUnderName(index.totals, gone.name);
  const rec = hit && hit.entry.spending;
  if (!rec || rec.kind !== 'usd' || typeof rec.value !== 'number' || !(rec.value > 0) || typeof rec.state !== 'string') return null;
  const p = parsePeriodYear(rec.period);
  if (!p) return null;
  return Object.freeze({ key: hit.key, name: hit.key.trim(), record: rec, outlier: hit.entry.outlier === true, pd_year: p, amount: formatFiledTotal(rec.value) });
}

/** The year a YYYY-MM-DD/YYYY-MM-DD period ends in, or null. */
function parsePeriodYear(period) {
  const m = typeof period === 'string' ? /^\d{4}-\d{2}-\d{2}\/(\d{4})-\d{2}-\d{2}$/.exec(period) : null;
  return m ? m[1] : null;
}

/** "a", "a or b", "a, b or c". */
function orList(list) {
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`;
}

/**
 * What the search screen shows for a query, from search() and suggest():
 * { kind, results, lines, suggestions }, with `lines` the slot lines to show in order, each
 * { key, text } (plus href for the report link), and each suggestion { query, distance, kind,
 * text }. kind is:
 * - 'name' or 'ndc': results, and no line here (the count and Enter lines are the page's own).
 * - 'alias': the results are a brand's generic (search()): search.alias, search.alias.source,
 *   then search.alias.guard, directly above the first result. {generic} is each generic name that
 *   found a result, in the order found.
 * - 'partial': every result is a partial match: search.partial.
 * - 'missing': a known name NADAC does not have (missingName): search.absent, then
 *   search.mfp_no_nadac when a negotiated price is in force on `today`, search.absent.scope and
 *   search.absent.report, a link to the missing-drug form. Suggestions, if any, are labelled
 *   search.suggest.different.
 * - 'none': nothing at all: search.no_match (only when there is no suggestion, as the spec's
 *   slot says), then search.hint; the suggestions (search.suggest.close) go above the hint.
 * {query} is the query as typed, trimmed and cut by clipText(). The text is plain: escape it.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} query
 * @param {{ limit?: number, today?: string|null }} [opts]
 * @returns {{ kind: string, results: ReturnType<typeof search>, lines: { key: string, text: string, href?: string }[], suggestions: { query: string, distance: number, kind: string, text: string }[] }}
 */
export function searchScreen(index, query, { limit = 20, today = null } = {}) {
  const results = search(index, query, { limit });
  const said = typeof query === 'string' ? query.trim() : '';
  const line = (key, values) => ({ key, text: searchText(key, values) });
  if (results.length) {
    const top = results[0];
    if (top.alias) {
      const brand = top.alias.name.trim().replace(/\s+/g, ' ').toUpperCase();
      const shown = [];
      const seen = new Set();
      for (const r of results) {
        const key = normalizeQuery(r.generic);
        if (seen.has(key)) continue;
        seen.add(key);
        shown.push(genericWords(r.generic));
      }
      const generic = orList(shown);
      const lines = [line('search.alias', { brand, generic })];
      const source = ALIAS_SOURCES[top.alias.source] || top.alias.source;
      if (source && top.alias.date) lines.push(line('search.alias.source', { alias_source: source, alias_date: top.alias.date }));
      lines.push(line('search.alias.guard', { generic, brand }));
      return { kind: 'alias', results, lines, suggestions: [] };
    }
    if (results.every((r) => r.match === 'partial')) return { kind: 'partial', results, lines: [line('search.partial', { query: said })], suggestions: [] };
    return { kind: top.match.startsWith('ndc') ? 'ndc' : 'name', results, lines: [], suggestions: [] };
  }
  if (!said) return { kind: 'none', results, lines: [], suggestions: [] };
  const q = looksLikeNdc(query) ? null : readQuery(query);
  const gone = q && index.nadacAsOf ? missingName(index, q) : null;
  const suggestions = suggest(index, query).map((s) => ({
    ...s,
    text: s.kind === 'different' ? searchText('search.suggest.different', { suggestion: s.query, query: said }) : searchText('search.suggest.close', { suggestion: s.query }),
  }));
  if (gone) {
    const lines = [line('search.absent', { name: gone.name, nadac_asof: index.nadacAsOf })];
    const year = negotiatedYear(gone, today);
    if (year) lines.push(line('search.mfp_no_nadac', { name: gone.name, mfp_year: year }));
    const total = missingTotal(index, gone);
    if (total) {
      const t = { key: 'search.total', text: searchText('search.total', { pd_year: total.pd_year, name: total.name, amount: total.amount, state: total.record.state }), record: total.record, amount: total.amount };
      lines.push(t, line('search.total.note', { name: total.name, pd_year: total.pd_year }));
      if (total.outlier) lines.push(line('search.total.outlier', { pd_year: total.pd_year }));
      if (total.record.source_file && total.record.as_of_date) lines.push(line('search.total.source', { file: total.record.source_file, pd_year: total.pd_year, pd_asof: total.record.as_of_date }));
    }
    lines.push(line('search.absent.scope', {}));
    const report = line('search.absent.report', {});
    report.href = issueUrl({ template: 'missing-drug.yml', title: `Missing drug: ${clipText(gone.name)}`, fields: { drug_name: clipText(said) } });
    lines.push(report);
    return { kind: 'missing', results, lines, suggestions, total };
  }
  const lines = suggestions.length ? [] : [line('search.no_match', { query: said })];
  lines.push(line('search.hint', {}));
  return { kind: 'none', results, lines, suggestions };
}
