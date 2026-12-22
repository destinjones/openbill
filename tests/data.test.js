// data/drugs.json against the contract: docs/ARCHITECTURE.md, "Price records" and the
// `data/drugs.json` schema section, and docs/DATA_SOURCES.md. Schema `openbill.drugs/5` is /4 plus
// the part_d_totals table (N7, decision 92): what Medicare Part D spent under a brand name, by CMS's
// exact Brnd_Name. Schema `openbill.drugs/4` is /3
// plus row.mfp (Medicare negotiated prices, by NDC-9), the mfp_without_nadac table (negotiated-price
// NDC-9s no NADAC row starts with) and the medicaid_dispensing_fees table (the hand transcription of
// CMS's state table); and, from the stage 2 data work, row.nadac_history (FX-04), the join's own
// reason on every row without a Part D or Part B figure (row.part_d_unmatched, row.part_b_unmatched:
// FX-11, W11/J14), the per-maker rows of each Part D name (part_d_names[k].makers: FX-05), the
// fda_names table (FX-09) and the top Part D names (counts.part_d_top: D18). N5 (decision 95), within
// /5: sources.nadac_same_year (NADAC's own file of Part D's data year), row.nadac_same_year (the row's
// NADAC in that file's mid-year weekly file) and row.nadac_history.weekly (every weekly file of this
// year, as runs). Every record (on
// rows and in the shared tables) must pass validateRecord(), carry the provenance of the source it
// came from, and never be a zero standing in for a blank. Each check collects every problem and
// reports the first few, so one run shows the size of a regression.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateRecord, RECORD_FIELDS, OPTIONAL_RECORD_FIELDS, KINDS } from '../src/core/provenance.js';
import { isNdc11, normalizeNdc } from '../src/core/ndc.js';
import { isIsoDate, parsePeriod } from '../src/core/dates.js';
import { NADAC_EXPLANATION_CODES, NADAC_CARRIED_FORWARD_CODES } from '../src/core/sources.js';
import { MFP_CYCLES } from '../src/core/rules.js';
import { totalsName } from '../src/core/totals.js';

const DATA_URL = new URL('../data/drugs.json', import.meta.url);
const MANIFEST_URL = new URL('../tools/cache/manifest.json', import.meta.url);
const doc = JSON.parse(readFileSync(DATA_URL, 'utf8'));

const SCHEMA = 'openbill.drugs/5';
// v4 puts its two new tables after the /3 tables and before rows, so every /3 line keeps its place;
// v5 puts part_d_totals after fda_names, before rows, for the same reason.
const TOP_KEYS = ['schema', 'sources', 'counts', 'part_d_names', 'part_b_codes', 'mfp_without_nadac', 'medicaid_dispensing_fees', 'fda_names', 'part_d_totals', 'rows'];
// N4 (decision 94) adds State Drug Utilization Data and the rebate program's unit types, in /5.
// N5 (decision 95) adds NADAC's file of Part D's data year, in /5.
const REQUIRED_SOURCES = ['nadac', 'fda_ndc', 'partd', 'asp_limits', 'asp_crosswalk', 'mfp', 'medicaid_fees', 'sdud', 'mdrp', 'nadac_same_year'];
const OPTIONAL_SOURCES = ['openfda_ndc'];
const PERIOD_SOURCES = ['partd', 'asp_limits', 'asp_crosswalk', 'sdud'];
const SOURCE_FIELDS = [
  'name', 'title', 'publisher', 'license', 'source_url', 'download_url', 'source_file',
  'sha256', 'bytes', 'period', 'as_of_date', 'retrieved_date',
];
const UNITS = ['EA', 'ML', 'GM'];
const RATE_CLASSES = ['G', 'B', 'B-ANDA', 'B-BIO'];
const ROW_FIELDS = ['ndc', 'name', 'unit', 'otc', 'rate_class', 'explanation_codes', 'carried_forward', 'identity', 'nadac', 'part_d', 'part_b'];
// mfp: only on a row whose NDC-11 starts with an NDC-9 of CMS's negotiated price file.
// nadac_same_year (N5, decision 95): only on a row priced, in its current unit, in the mid-year weekly
// file of NADAC's file of Part D's data year.
const ROW_OPTIONAL = ['generic_nadac', 'mfp', 'nadac_history', 'part_d_unmatched', 'part_b_unmatched', 'medicaid_use', 'nadac_same_year'];
// N4 (decision 94): a row's State Drug Utilization Data, summed over four quarters.
const MEDICAID_USE_FIELDS = ['unit_types', 'suppressed_rows'];
// reimbursed: Total Amount Reimbursed, for the fill rule's check of Medicaid's units against NADAC's dollars (decision 94).
const MEDICAID_USE_RECORDS = ['units', 'prescriptions', 'reimbursed'];
// fee_for_service: [units, prescriptions] of the fee-for-service rows, for the fill rule's check that
// fee-for-service and managed care count a product's units alike (decision 99).
const MEDICAID_USE_OPTIONAL = [...MEDICAID_USE_RECORDS, 'fee_for_service'];
const MDRP_UNIT_TYPE_RE = /^[A-Z]{2,3}$/;
const IDENTITY_FIELDS = ['source', 'package_ndc', 'proprietary_name', 'nonproprietary_name', 'dosage_form', 'route', 'strength', 'labeler', 'package_description'];
// pharm_classes: FDA's PHARM_CLASSES for the row's FDA product, one entry per class, in FDA's
// order; left out (never null or []) when FDA gives none. rxcui: reserved, not built yet.
const IDENTITY_OPTIONAL = ['rxcui', 'pharm_classes'];
/** One PHARM_CLASSES entry: a name, then its class type in brackets ("Factor Xa Inhibitor [EPC]"). */
const PHARM_CLASS_RE = /^\S(?:.*\S)? \[[^[\]]+\]$/;
const PART_D_REF_FIELDS = ['key', 'basis'];
// Only when the row's * join depends on a route taken from FDA's product record (the FDA NDC
// Directory does not list the NDC as a package of its own): route_from = "fda_product", route =
// that record's ROUTENAME, product_ndc = its PRODUCTNDC as FDA writes it, and inner_of = the FDA
// packages of that product whose description prints this NDC inside them (possibly none).
const PART_D_REF_OPTIONAL = ['route_from', 'route', 'product_ndc', 'inner_of'];
const ROUTE_FROM_FIELDS = ['route_from', 'route', 'product_ndc', 'inner_of'];
/** The 9-digit labeler + product code of an FDA product NDC (4-4, 5-3, 5-4) or package NDC (+ -2 or -1), or null. */
const fdaCode9 = (code) => {
  const m = /^(\d{4,5})-(\d{3,4})(?:-\d{1,2})?$/.exec(String(code));
  return m && ['4,4', '5,3', '5,4'].includes(`${m[1].length},${m[2].length}`) ? m[1].padStart(5, '0') + m[2].padStart(4, '0') : null;
};
const PART_B_ROW_FIELDS = ['hcpcs', 'bill_units_per_package', 'package_size', 'package_qty', 'package_unit'];
const PART_D_NAME_FIELDS = ['brand_name', 'generic_name', 'avg_per_unit', 'claims', 'outlier', 'makers', 'makers_skipped'];
const PART_B_CODE_FIELDS = ['hcpcs', 'hcpcs_dosage', 'short_description', 'payment_limit', 'coinsurance_pct', 'labelers'];
// Records the contract lists that may be left out (a blank source cell is omitted, never 0).
const PART_D_NAME_RECORDS = ['avg_per_unit', 'claims'];
const PART_B_CODE_RECORDS = ['payment_limit', 'coinsurance_pct'];
const PART_B_ROW_RECORDS = ['bill_units_per_package', 'package_size', 'package_qty'];
// Medicare negotiated prices (schema /4). One block per NDC-9; prices holds every row of CMS's file
// for it that does not end before it starts, oldest first. Python decides nothing about which is in
// force: src/core picks by date. ndc11_listed says whether the row's own NDC-11 is in the file.
// What Part D spent under a name (schema /5, N7, decision 92), keyed by CMS's Brnd_Name as it writes it.
// Each record is left out when CMS leaves the cell blank (never 0). years: [data year, Tot_Spndng,
// Tot_Clms, Tot_Benes] for each data year in the file, oldest first, null where CMS leaves a cell blank.
const PART_D_TOTAL_FIELDS = ['brand_name', 'generic_name', 'outlier', 'years'];
const PART_D_TOTAL_RECORDS = Object.freeze({
  spending: ['usd', null, 'Tot_Spndng'],
  claims: ['count', 'claim', 'Tot_Clms'],
  beneficiaries: ['count', 'beneficiary', 'Tot_Benes'],
  per_claim: ['usd', 'claim', 'Avg_Spnd_Per_Clm'],
  per_beneficiary: ['usd', 'beneficiary', 'Avg_Spnd_Per_Bene'],
});
const MFP_FIELDS = ['ndc9', 'selected_drug', 'ingredient', 'ipay', 'ndc11_listed', 'prices'];
const MFP_WITHOUT_FIELDS = ['ndc9', 'selected_drug', 'ingredient', 'ipay', 'ndc11s', 'reason', 'prices'];
const MFP_PRICE_FIELDS = ['effective_date', 'end_date'];
// Both or neither: an entry CMS lists with a start date before it has set the price has no price yet
// (the IPAY 2028 rows of the 2026-11-02 file). A row with no start date and no price ("MFP not
// established", a drug deselected before its price was set) never applies and is left out.
const MFP_PRICE_RECORDS = ['unit_price', 'price_30day'];
const MFP_PER = Object.freeze({ unit_price: 'unit', price_30day: '30-day equivalent supply' });
const MFP_REASONS = Object.freeze({
  other_ndc9_in_nadac: 'the NADAC file has no row with this NDC-9, but has rows with another NDC-9 of the same selected drug',
  drug_not_in_nadac: 'the NADAC file has no row with any NDC-9 of this selected drug',
});
const MFP_NDC9_RE = /^\d{5}-\d{4}$/;
// State Medicaid dispensing fees (schema /4), one entry per state, DC and territory, keyed by its name.
const FEE_FIELDS = ['jurisdiction', 'type', 'tiered', 'fee_text', 'formula', 'nadac_named', 'nadac_basis', 'page', 'note'];
const FEE_RECORDS = ['fee_low', 'fee_high'];
const FEE_TYPES = ['state', 'DC', 'territory'];
const FEE_PER = 'prescription';
const FEES_CSV_URL = new URL('../tools/sources/medicaid_dispensing_fees.csv', import.meta.url);
// A negotiated price file lists prices before they take effect (the 2027-01-01 and 2028-01-01 rows), so
// a record of it may start after the file's as-of date; its price entry's dates say when it applies.
// Every other record without a period is in force by its file's as-of date.
const FUTURE_EFFECTIVE_SOURCES = ['mfp'];
const V4_COUNTS = [
  'mfp_file_rows', 'mfp_file_void_rows', 'mfp_file_undated_rows', 'mfp_ndc9', 'mfp_ndc9_void_only', 'mfp_ndc9_undated_only', 'mfp_rows', 'mfp_distinct_names', 'mfp_ndc9_joined',
  'mfp_rows_ndc11_listed', 'mfp_without_nadac', 'mfp_without_nadac_by_reason', 'medicaid_dispensing_fees', 'medicaid_dispensing_fees_with_figure',
  'part_d_join_changes', 'part_d_top', 'nadac_history', 'fda_names',
  // N4 (decision 94), within /5.
  'medicaid_use',
  // N5 (decision 95), within /5.
  'nadac_same_year',
];

const SHOW = 15;

/** Fail with the first few problems and the total. */
function noProblems(problems, what) {
  if (problems.length === 0) return;
  const head = problems.slice(0, SHOW).map((p) => `  - ${p}`).join('\n');
  const more = problems.length > SHOW ? `\n  ... and ${problems.length - SHOW} more` : '';
  assert.fail(`${what}: ${problems.length} problem(s)\n${head}${more}`);
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const isHttps = (v) => typeof v === 'string' && /^https:\/\/[^\s/]+\.[^\s]+$/.test(v);

/** Problems with the key set of obj: missing required keys and keys the contract doesn't name. */
function keyProblems(obj, required, optional, where) {
  const out = [];
  for (const k of required) if (!hasOwn(obj, k)) out.push(`${where}: missing field "${k}"`);
  for (const k of Object.keys(obj)) {
    if (!required.includes(k) && !optional.includes(k)) out.push(`${where}: unexpected field "${k}"`);
  }
  return out;
}

const rows = Array.isArray(doc.rows) ? doc.rows : [];
const sources = isObj(doc.sources) ? doc.sources : {};
const partDNames = isObj(doc.part_d_names) ? doc.part_d_names : {};
const partBCodes = isObj(doc.part_b_codes) ? doc.part_b_codes : {};
const mfpWithout = isObj(doc.mfp_without_nadac) ? doc.mfp_without_nadac : {};
const fees = isObj(doc.medicaid_dispensing_fees) ? doc.medicaid_dispensing_fees : {};
const partDTotals = isObj(doc.part_d_totals) ? doc.part_d_totals : {};

/** The price records of an mfp block (on a row, or in mfp_without_nadac), each with its entry's start. */
function mfpRecords(m, at) {
  const out = [];
  if (!isObj(m) || !Array.isArray(m.prices)) return out;
  m.prices.forEach((p, i) => {
    if (!isObj(p)) return;
    for (const k of MFP_PRICE_RECORDS) {
      if (hasOwn(p, k)) out.push({ where: `${at}.prices[${i}].${k}`, rec: p[k], source: 'mfp', kind: 'usd', per: MFP_PER[k], effective: p.effective_date });
    }
  });
  return out;
}

/**
 * Every record in the doc, once, with where it is, which source it must come from and the
 * constraints the contract puts on it.
 * @returns {{ where: string, rec: object, source: string, kind: string, per?: string|null, effective?: string }[]}
 *   per: undefined = not checked, null = must be absent, string = must equal;
 *   effective: when set, the record's effective_date must equal it
 */
function allRecords() {
  const out = [];
  for (const r of rows) {
    if (!isObj(r)) continue;
    const at = `row ${r.ndc}`;
    out.push({ where: `${at} nadac`, rec: r.nadac, source: 'nadac', kind: 'usd', per: r.unit });
    if (hasOwn(r, 'generic_nadac')) {
      out.push({ where: `${at} generic_nadac`, rec: r.generic_nadac, source: 'nadac', kind: 'usd', per: r.unit });
    }
    // A history record's as_of_date is the weekly file it was filed in, not the newest one.
    if (isObj(r.nadac_history)) {
      for (const k of ['low', 'high']) out.push({ where: `${at} nadac_history.${k}`, rec: r.nadac_history[k], source: 'nadac', kind: 'usd', per: r.unit, week: true });
    }
    // N5 (decision 95): its as_of_date is the mid-year weekly file it was read from, not the file's newest week.
    if (hasOwn(r, 'nadac_same_year')) out.push({ where: `${at} nadac_same_year`, rec: r.nadac_same_year, source: 'nadac_same_year', kind: 'usd', per: r.unit, midYear: true });
    if (isObj(r.part_b)) {
      const b = r.part_b;
      const unit = b.package_unit;
      for (const [k, kind, per] of [
        ['bill_units_per_package', 'count', null],
        ['package_size', 'quantity', unit === null ? null : unit],
        ['package_qty', 'count', null],
      ]) {
        if (hasOwn(b, k)) out.push({ where: `${at} part_b.${k}`, rec: b[k], source: 'asp_crosswalk', kind, per });
      }
    }
    if (hasOwn(r, 'mfp')) out.push(...mfpRecords(r.mfp, `${at} mfp`));
    if (isObj(r.medicaid_use)) {
      const m = r.medicaid_use;
      const types = Array.isArray(m.unit_types) ? m.unit_types : [];
      if (hasOwn(m, 'units')) out.push({ where: `${at} medicaid_use.units`, rec: m.units, source: 'sdud', kind: 'quantity', per: types.length === 1 ? types[0] : null });
      if (hasOwn(m, 'prescriptions')) out.push({ where: `${at} medicaid_use.prescriptions`, rec: m.prescriptions, source: 'sdud', kind: 'count', per: 'prescription' });
      if (hasOwn(m, 'reimbursed')) out.push({ where: `${at} medicaid_use.reimbursed`, rec: m.reimbursed, source: 'sdud', kind: 'usd', per: null });
    }
  }
  for (const [key, e] of Object.entries(partDNames)) {
    if (!isObj(e)) continue;
    if (hasOwn(e, 'avg_per_unit')) out.push({ where: `part_d_names[${key}].avg_per_unit`, rec: e.avg_per_unit, source: 'partd', kind: 'usd' });
    if (hasOwn(e, 'claims')) out.push({ where: `part_d_names[${key}].claims`, rec: e.claims, source: 'partd', kind: 'count', per: 'claim' });
  }
  for (const [code, e] of Object.entries(partBCodes)) {
    if (!isObj(e)) continue;
    if (hasOwn(e, 'payment_limit')) {
      out.push({ where: `part_b_codes[${code}].payment_limit`, rec: e.payment_limit, source: 'asp_limits', kind: 'usd', per: e.hcpcs_dosage });
    }
    if (hasOwn(e, 'coinsurance_pct')) {
      out.push({ where: `part_b_codes[${code}].coinsurance_pct`, rec: e.coinsurance_pct, source: 'asp_limits', kind: 'percent', per: null });
    }
  }
  for (const [k, e] of Object.entries(mfpWithout)) out.push(...mfpRecords(e, `mfp_without_nadac[${k}]`));
  for (const [key, e] of Object.entries(partDTotals)) {
    if (!isObj(e)) continue;
    for (const [f, [kind, per]] of Object.entries(PART_D_TOTAL_RECORDS)) {
      if (hasOwn(e, f)) out.push({ where: `part_d_totals[${key}].${f}`, rec: e[f], source: 'partd', kind, per });
    }
  }
  // A fee takes effect on the date CMS's table is for (the end of its quarter), the same for every entry.
  const feeEffective = isObj(sources.medicaid_fees) ? sources.medicaid_fees.effective_date : undefined;
  for (const [j, e] of Object.entries(fees)) {
    if (!isObj(e)) continue;
    for (const k of FEE_RECORDS) {
      if (hasOwn(e, k)) out.push({ where: `medicaid_dispensing_fees[${j}].${k}`, rec: e[k], source: 'medicaid_fees', kind: 'usd', per: FEE_PER, effective: feeEffective });
    }
  }
  return out;
}

const RECORDS = allRecords();

// ---------------------------------------------------------------------------------------
// Top level and sources

test('data/drugs.json has schema openbill.drugs/5 and exactly the contract top-level keys, in order', () => {
  assert.equal(doc.schema, SCHEMA);
  assert.deepEqual(Object.keys(doc), TOP_KEYS);
  assert.ok(isObj(doc.sources), 'sources is an object');
  assert.ok(isObj(doc.counts), 'counts is an object');
  assert.ok(isObj(doc.part_d_names), 'part_d_names is an object');
  assert.ok(isObj(doc.part_b_codes), 'part_b_codes is an object');
  assert.ok(isObj(doc.mfp_without_nadac), 'mfp_without_nadac is an object');
  assert.ok(isObj(doc.medicaid_dispensing_fees) && Object.keys(doc.medicaid_dispensing_fees).length > 0, 'medicaid_dispensing_fees is a non-empty object');
  assert.ok(Array.isArray(doc.rows) && doc.rows.length > 0, 'rows is a non-empty array');
});

test('sources: the ten contract ids, every listed field, https URLs, a sha256 and a byte count', () => {
  const problems = [];
  for (const id of REQUIRED_SOURCES) if (!hasOwn(sources, id)) problems.push(`missing source "${id}"`);
  for (const id of Object.keys(sources)) {
    if (!REQUIRED_SOURCES.includes(id) && !OPTIONAL_SOURCES.includes(id)) problems.push(`unknown source id "${id}"`);
  }
  for (const [id, s] of Object.entries(sources)) {
    const at = `sources.${id}`;
    if (!isObj(s)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    for (const f of SOURCE_FIELDS) if (!hasOwn(s, f)) problems.push(`${at}: missing field "${f}"`);
    for (const f of ['name', 'title', 'publisher', 'source_file']) {
      if (!nonEmpty(s[f])) problems.push(`${at}.${f} must be a non-empty string, got ${JSON.stringify(s[f])}`);
    }
    for (const f of ['license', 'source_url', 'download_url']) {
      if (!isHttps(s[f])) problems.push(`${at}.${f} must be an https:// URL, got ${JSON.stringify(s[f])}`);
    }
    if (typeof s.source_file === 'string' && /[\\/]/.test(s.source_file)) {
      problems.push(`${at}.source_file must be a bare file name, got ${JSON.stringify(s.source_file)}`);
    }
    if (!(typeof s.sha256 === 'string' && /^[0-9a-f]{64}$/.test(s.sha256))) {
      problems.push(`${at}.sha256 must be 64 lowercase hex digits, got ${JSON.stringify(s.sha256)}`);
    }
    if (!(Number.isInteger(s.bytes) && s.bytes > 0)) problems.push(`${at}.bytes must be a positive integer, got ${JSON.stringify(s.bytes)}`);
    for (const f of ['as_of_date', 'retrieved_date']) {
      if (!isIsoDate(s[f])) problems.push(`${at}.${f} must be YYYY-MM-DD, got ${JSON.stringify(s[f])}`);
    }
    if (PERIOD_SOURCES.includes(id)) {
      if (parsePeriod(s.period) === null) problems.push(`${at}.period must be YYYY-MM-DD/YYYY-MM-DD (period data), got ${JSON.stringify(s.period)}`);
    } else if (s.period !== null) {
      problems.push(`${at}.period must be null (not period data), got ${JSON.stringify(s.period)}`);
    }
  }
  noProblems(problems, 'sources');
});

test('sources.mfp names its CSV member; sources.medicaid_fees names its quarter, its effective date and the transcription', () => {
  const problems = [];
  const m = sources.mfp;
  if (!(isObj(m) && nonEmpty(m.member) && /\.csv$/i.test(m.member) && !/[\\/]/.test(m.member))) problems.push(`sources.mfp.member must be the bare name of the zip's CSV member, got ${JSON.stringify(m && m.member)}`);
  const f = sources.medicaid_fees;
  if (!isObj(f)) problems.push('sources.medicaid_fees is missing');
  else {
    if (!(nonEmpty(f.quarter_ending) && /^[A-Z][a-z]+ \d{4}$/.test(f.quarter_ending))) problems.push(`sources.medicaid_fees.quarter_ending must be "Month YYYY", got ${JSON.stringify(f.quarter_ending)}`);
    if (!isIsoDate(f.effective_date)) problems.push(`sources.medicaid_fees.effective_date must be YYYY-MM-DD, got ${JSON.stringify(f.effective_date)}`);
    else if (f.effective_date > f.as_of_date) problems.push(`sources.medicaid_fees.effective_date ${f.effective_date} is after the date CMS posted the table, ${f.as_of_date}`);
    if (f.transcription !== 'tools/sources/medicaid_dispensing_fees.csv') problems.push(`sources.medicaid_fees.transcription is ${JSON.stringify(f.transcription)}`);
    if (typeof f.source_file === 'string' && !/\.pdf$/i.test(f.source_file)) problems.push(`sources.medicaid_fees.source_file ${f.source_file} is not the PDF`);
  }
  noProblems(problems, 'v4 source fields');
});

test('sources match tools/cache/manifest.json (file, sha256, bytes) when the cache is present', (t) => {
  if (!existsSync(MANIFEST_URL)) {
    t.skip('tools/cache/manifest.json not present (the raw cache is never committed)');
    return;
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_URL, 'utf8'));
  const problems = [];
  for (const [id, s] of Object.entries(sources)) {
    const m = manifest[id];
    if (!isObj(m)) {
      problems.push(`manifest has no entry "${id}"`);
      continue;
    }
    if (m.file !== s.source_file) problems.push(`${id}: data says ${s.source_file}, manifest says ${m.file}; rebuild data/drugs.json`);
    if (m.sha256 !== s.sha256) problems.push(`${id}: sha256 differs from the manifest; rebuild data/drugs.json`);
    if (m.bytes !== s.bytes) problems.push(`${id}: bytes ${s.bytes} differ from the manifest's ${m.bytes}`);
  }
  noProblems(problems, 'sources vs manifest');
});

test('counts is present and counts.rows is the number of rows', () => {
  assert.ok(isObj(doc.counts), 'counts is an object');
  assert.ok(Object.keys(doc.counts).length > 0, 'counts is not empty');
  assert.equal(doc.counts.rows, rows.length);
});

// ---------------------------------------------------------------------------------------
// Records

test('every record (rows and tables) passes validateRecord()', () => {
  assert.ok(RECORDS.length > rows.length, `found ${RECORDS.length} records for ${rows.length} rows`);
  const problems = [];
  for (const { where, rec } of RECORDS) {
    for (const p of validateRecord(rec)) problems.push(`${where}: ${p}`);
  }
  noProblems(problems, 'validateRecord');
});

test('no record has a null field: optional fields are left out, never written as null', () => {
  const problems = [];
  for (const { where, rec } of RECORDS) {
    if (!isObj(rec)) continue;
    for (const f of [...RECORD_FIELDS, ...OPTIONAL_RECORD_FIELDS]) {
      if (hasOwn(rec, f) && (rec[f] === null || rec[f] === undefined)) problems.push(`${where}: "${f}" is ${rec[f]}`);
    }
  }
  noProblems(problems, 'null record fields');
});

test('every record is filed, has the expected kind and per, and carries the provenance of its source', () => {
  const problems = [];
  const weeks = isObj(sources.nadac) && isObj(sources.nadac.history) && Array.isArray(sources.nadac.history.weeks) ? sources.nadac.history.weeks : [];
  for (const { where, rec, source, kind, per, effective, week, midYear } of RECORDS) {
    if (!isObj(rec)) {
      problems.push(`${where}: not a record object`);
      continue;
    }
    if (effective !== undefined && rec.effective_date !== effective) problems.push(`${where}: effective_date ${JSON.stringify(rec.effective_date)}, expected ${JSON.stringify(effective)}`);
    const s = sources[source];
    if (rec.state !== 'filed') problems.push(`${where}: state ${JSON.stringify(rec.state)}; the Python builders write filed facts only`);
    if (rec.kind !== kind) problems.push(`${where}: kind ${JSON.stringify(rec.kind)}, expected ${kind}`);
    if (kind === 'count' && !Number.isInteger(rec.value)) problems.push(`${where}: count ${rec.value} is not a whole number`);
    if (per === null && hasOwn(rec, 'per')) problems.push(`${where}: has per ${JSON.stringify(rec.per)}, expected none`);
    if (typeof per === 'string' && rec.per !== per) problems.push(`${where}: per ${JSON.stringify(rec.per)}, expected ${JSON.stringify(per)}`);
    if (!isObj(s)) continue;
    for (const [rf, sf] of [['source_name', 'name'], ['source_url', 'source_url'], ['source_file', 'source_file'], ['as_of_date', 'as_of_date'], ['retrieved_date', 'retrieved_date']]) {
      if (week && rf === 'as_of_date') {
        if (!weeks.includes(rec.as_of_date) || rec.as_of_date > s.as_of_date) problems.push(`${where}: as_of_date ${JSON.stringify(rec.as_of_date)} is not a week of sources.nadac.history.weeks up to ${s.as_of_date}`);
        continue;
      }
      if (midYear && rf === 'as_of_date') {
        if (rec.as_of_date !== s.mid_year_week) problems.push(`${where}: as_of_date ${JSON.stringify(rec.as_of_date)} is not sources.${source}.mid_year_week ${s.mid_year_week}`);
        continue;
      }
      if (rec[rf] !== s[sf]) problems.push(`${where}: ${rf} ${JSON.stringify(rec[rf])} differs from sources.${source}.${sf} ${JSON.stringify(s[sf])}`);
    }
    if (s.period === null) {
      if (hasOwn(rec, 'period')) problems.push(`${where}: has a period but sources.${source} is not period data`);
      // A weekly file inside the yearly NADAC file can list a rate effective a few days after its
      // own As of Date (the 2026-07-08 week has rates effective 2026-07-10): filed as written, so a
      // history record is held only to the newest file's date.
      const by = week ? s.as_of_date : rec.as_of_date;
      if (!FUTURE_EFFECTIVE_SOURCES.includes(source) && typeof rec.effective_date === 'string' && typeof by === 'string' && rec.effective_date > by) {
        problems.push(`${where}: effective_date ${rec.effective_date} is after the file's as_of_date ${by}`);
      }
    } else {
      const p = parsePeriod(s.period);
      if (rec.period !== s.period) problems.push(`${where}: period ${JSON.stringify(rec.period)}, expected sources.${source}.period ${s.period}`);
      if (p && rec.effective_date !== p.start) {
        problems.push(`${where}: effective_date ${rec.effective_date} is not the start of the period ${s.period}`);
      }
    }
  }
  noProblems(problems, 'record provenance');
});

test('no usd value is 0 or less anywhere in the file, and every record-shaped object is a valid record', () => {
  const problems = [];
  let seen = 0;
  const walk = (v, path) => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`));
      return;
    }
    if (!isObj(v)) return;
    if (hasOwn(v, 'kind') && hasOwn(v, 'value') && KINDS.includes(v.kind)) {
      seen++;
      if (v.kind === 'usd' && !(typeof v.value === 'number' && v.value > 0)) problems.push(`${path}: usd value ${JSON.stringify(v.value)}`);
      for (const p of validateRecord(v)) problems.push(`${path}: ${p}`);
    }
    for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(doc, 'doc');
  assert.equal(seen, RECORDS.length, 'records found by walking the file equal the records the contract places');
  noProblems(problems, 'usd values');
});

// ---------------------------------------------------------------------------------------
// Rows

test('rows: every field and type per the contract', () => {
  const codes = Object.keys(NADAC_EXPLANATION_CODES);
  const problems = [];
  rows.forEach((r, i) => {
    const at = `row ${i} (${isObj(r) ? r.ndc : '?'})`;
    if (!isObj(r)) {
      problems.push(`${at}: not an object`);
      return;
    }
    problems.push(...keyProblems(r, ROW_FIELDS, ROW_OPTIONAL, at));
    if (!isNdc11(r.ndc)) problems.push(`${at}: ndc ${JSON.stringify(r.ndc)} is not 11 digits`);
    if (!nonEmpty(r.name)) problems.push(`${at}: name must be a non-empty string`);
    if (!UNITS.includes(r.unit)) problems.push(`${at}: unit ${JSON.stringify(r.unit)} not in ${UNITS.join('|')}`);
    if (typeof r.otc !== 'boolean') problems.push(`${at}: otc must be a boolean`);
    if (!RATE_CLASSES.includes(r.rate_class)) problems.push(`${at}: rate_class ${JSON.stringify(r.rate_class)} not in ${RATE_CLASSES.join('|')}`);
    const ec = r.explanation_codes;
    if (!Array.isArray(ec) || ec.length === 0 || ec.some((c) => !codes.includes(c)) || new Set(ec).size !== ec.length) {
      problems.push(`${at}: explanation_codes ${JSON.stringify(ec)} must be a non-empty list of distinct NADAC codes (${codes.join(', ')})`);
    }
    if (typeof r.carried_forward !== 'boolean') problems.push(`${at}: carried_forward must be a boolean`);
    else if (Array.isArray(ec) && r.carried_forward !== ec.some((c) => NADAC_CARRIED_FORWARD_CODES.includes(c))) {
      problems.push(`${at}: carried_forward ${r.carried_forward} disagrees with explanation codes ${JSON.stringify(ec)} (only code 4 means carried forward: nadac-16)`);
    }
    if (!isObj(r.nadac)) problems.push(`${at}: nadac must be a record`);
    if (hasOwn(r, 'generic_nadac') && r.rate_class === 'G') problems.push(`${at}: generic_nadac on a generic (G) row; the contract puts it on brand rows`);

    if (r.identity !== null) {
      const id = r.identity;
      if (!isObj(id)) problems.push(`${at}: identity must be null or an object`);
      else {
        problems.push(...keyProblems(id, IDENTITY_FIELDS, IDENTITY_OPTIONAL, `${at} identity`));
        if (id.source !== 'fda_ndc') problems.push(`${at}: identity.source ${JSON.stringify(id.source)}, expected "fda_ndc"`);
        for (const f of ['package_ndc', 'package_description']) {
          if (!nonEmpty(id[f])) problems.push(`${at}: identity.${f} must be a non-empty string`);
        }
        for (const f of ['proprietary_name', 'nonproprietary_name', 'dosage_form', 'route', 'strength', 'labeler']) {
          if (id[f] !== null && !nonEmpty(id[f])) problems.push(`${at}: identity.${f} must be a non-empty string or null, got ${JSON.stringify(id[f])}`);
        }
        if (nonEmpty(id.package_ndc) && nonEmpty(id.package_description) && !id.package_description.includes(`(${id.package_ndc})`)) {
          problems.push(`${at}: identity.package_description does not name its package NDC ${id.package_ndc}`);
        }
        if (hasOwn(id, 'pharm_classes')) {
          const pc = id.pharm_classes;
          if (!Array.isArray(pc) || pc.length === 0) problems.push(`${at}: identity.pharm_classes must be a non-empty array (left out when FDA gives none), got ${JSON.stringify(pc)}`);
          else if (pc.some((c) => !nonEmpty(c) || c !== c.trim() || !PHARM_CLASS_RE.test(c))) problems.push(`${at}: identity.pharm_classes ${JSON.stringify(pc)} must be non-empty strings "<name> [<type>]"`);
          else if (new Set(pc).size !== pc.length) problems.push(`${at}: identity.pharm_classes ${JSON.stringify(pc)} repeats an entry`);
        }
      }
    }

    if (r.part_d !== null) {
      const d = r.part_d;
      if (!isObj(d)) problems.push(`${at}: part_d must be null or { key, basis }`);
      else {
        problems.push(...keyProblems(d, PART_D_REF_FIELDS, PART_D_REF_OPTIONAL, `${at} part_d`));
        if (!nonEmpty(d.key)) problems.push(`${at}: part_d.key must be a non-empty string`);
        if (d.basis !== 'brand' && d.basis !== 'generic') problems.push(`${at}: part_d.basis ${JSON.stringify(d.basis)} not brand|generic`);
        if (ROUTE_FROM_FIELDS.some((k) => hasOwn(d, k))) {
          const missing = ROUTE_FROM_FIELDS.filter((k) => !hasOwn(d, k));
          if (missing.length) problems.push(`${at}: part_d has ${ROUTE_FROM_FIELDS.filter((k) => hasOwn(d, k)).join(', ')} but not ${missing.join(', ')}`);
          if (d.route_from !== 'fda_product') problems.push(`${at}: part_d.route_from ${JSON.stringify(d.route_from)}, expected "fda_product"`);
          if (!nonEmpty(d.route)) problems.push(`${at}: part_d.route must be a non-empty string when route_from is set`);
          if (fdaCode9(d.product_ndc) !== r.ndc.slice(0, 9)) problems.push(`${at}: part_d.product_ndc ${JSON.stringify(d.product_ndc)} is not FDA's product NDC for code ${r.ndc.slice(0, 9)}`);
          if (!Array.isArray(d.inner_of)) problems.push(`${at}: part_d.inner_of must be an array`);
          else {
            if (d.inner_of.some((x) => typeof x !== 'string' || !/^\d{4,5}-\d{3,4}-\d{1,2}$/.test(x) || x.replace(/-/g, '').length !== 10 || fdaCode9(x) !== r.ndc.slice(0, 9))) {
              problems.push(`${at}: part_d.inner_of ${JSON.stringify(d.inner_of)} must hold FDA package NDCs of product code ${r.ndc.slice(0, 9)}`);
            }
            if (JSON.stringify(d.inner_of) !== JSON.stringify([...new Set(d.inner_of)].sort())) problems.push(`${at}: part_d.inner_of must be sorted and distinct`);
          }
          if (r.identity !== null) problems.push(`${at}: part_d.route_from is set on a row that has an FDA identity`);
          const e = partDNames[d.key];
          if (isObj(e) && !String(e.brand_name).includes('*')) problems.push(`${at}: part_d.route_from is set but ${d.key} is not a * name`);
        }
      }
    }

    if (r.part_b !== null) {
      const b = r.part_b;
      if (!isObj(b)) problems.push(`${at}: part_b must be null or an object`);
      else {
        problems.push(...keyProblems(b, ['hcpcs', 'package_unit'], PART_B_ROW_RECORDS, `${at} part_b`));
        if (!nonEmpty(b.hcpcs)) problems.push(`${at}: part_b.hcpcs must be a non-empty string`);
        if (b.package_unit !== null && !UNITS.includes(b.package_unit)) {
          problems.push(`${at}: part_b.package_unit ${JSON.stringify(b.package_unit)} not in ${UNITS.join('|')} or null`);
        }
        if (b.package_unit !== null && b.package_unit !== r.unit) {
          problems.push(`${at}: part_b.package_unit ${b.package_unit} is set but is not the row's NADAC unit ${r.unit}`);
        }
        for (const k of PART_B_ROW_RECORDS) if (hasOwn(b, k) && !isObj(b[k])) problems.push(`${at}: part_b.${k} must be a record`);
      }
    }

    if (hasOwn(r, 'medicaid_use')) {
      const m = r.medicaid_use;
      if (!isObj(m)) problems.push(`${at}: medicaid_use must be an object`);
      else {
        problems.push(...keyProblems(m, MEDICAID_USE_FIELDS, MEDICAID_USE_OPTIONAL, `${at} medicaid_use`));
        if (hasOwn(m, 'fee_for_service')) {
          const f = m.fee_for_service;
          if (!(Array.isArray(f) && f.length === 2 && f[0] >= 0 && Number.isInteger(f[1]) && f[1] > 0)) problems.push(`${at}: medicaid_use.fee_for_service must be [units, prescriptions], prescriptions above 0`);
          else if (!hasOwn(m, 'prescriptions') || f[1] > m.prescriptions.value || f[0] > m.units.value) problems.push(`${at}: medicaid_use.fee_for_service is more than the row's sums`);
        }
        const t = m.unit_types;
        if (!Array.isArray(t) || t.some((x) => typeof x !== 'string' || !MDRP_UNIT_TYPE_RE.test(x)) || JSON.stringify(t) !== JSON.stringify([...new Set(t)].sort())) {
          problems.push(`${at}: medicaid_use.unit_types ${JSON.stringify(t)} must be distinct rebate program unit types, sorted`);
        }
        if (!(Number.isInteger(m.suppressed_rows) && m.suppressed_rows >= 0)) problems.push(`${at}: medicaid_use.suppressed_rows must be a whole number`);
        // A row is there because the file has it: with numbers, or with every row suppressed.
        if (!hasOwn(m, 'prescriptions') && !(m.suppressed_rows > 0)) problems.push(`${at}: medicaid_use has no prescriptions and no suppressed row`);
        if (hasOwn(m, 'units') !== hasOwn(m, 'prescriptions')) problems.push(`${at}: medicaid_use has units without prescriptions, or the other way round`);
        if (hasOwn(m, 'reimbursed') && !hasOwn(m, 'prescriptions')) problems.push(`${at}: medicaid_use has an amount reimbursed without prescriptions`);
        for (const k of MEDICAID_USE_RECORDS) if (hasOwn(m, k) && !(isObj(m[k]) && m[k].value > 0)) problems.push(`${at}: medicaid_use.${k} must be a record above 0`);
      }
    }
  });
  noProblems(problems, 'row fields');
});

// Stage 2 review F-A: the builder gave code 2 the meaning of an out-of-date methodology ("within
// 2%", fact nadac-18) and counted it as carried forward. CMS's current methodology says code 2 is
// not currently used (nadac-17; the 2% rule was removed from 2024-04-17, nadac-19), and only code 4
// is "carried forward from the previous file" (nadac-16).
test('explanation codes: no reason gives code 2 its old 2% meaning, and a code-2 row is not carried forward', () => {
  const code2 = doc.rows.filter((r) => r.explanation_codes.includes('2'));
  for (const r of doc.rows) assert.doesNotMatch(r.nadac.reason, /within 2%|2 percent/i, r.ndc);
  for (const r of code2) {
    assert.ok(r.nadac.reason.includes(`Explanation code 2: ${NADAC_EXPLANATION_CODES['2']}`), `${r.ndc}: ${r.nadac.reason}`);
    if (!r.explanation_codes.includes('4')) assert.equal(r.carried_forward, false, `${r.ndc}: code 2 alone is not carried forward`);
  }
  assert.equal(doc.counts.carried_forward, doc.rows.filter((r) => r.explanation_codes.includes('4')).length, 'counts.carried_forward is the code-4 rows');
});

test('NDC-11 is unique across rows and rows are sorted by name, then ndc', () => {
  const problems = [];
  const seen = new Map();
  rows.forEach((r, i) => {
    if (seen.has(r.ndc)) problems.push(`ndc ${r.ndc} appears at rows ${seen.get(r.ndc)} and ${i}`);
    else seen.set(r.ndc, i);
    if (i > 0) {
      const p = rows[i - 1];
      if (p.name > r.name || (p.name === r.name && p.ndc >= r.ndc)) {
        problems.push(`rows ${i - 1} and ${i} out of order: ${JSON.stringify([p.name, p.ndc])} then ${JSON.stringify([r.name, r.ndc])}`);
      }
    }
  });
  noProblems(problems, 'NDC uniqueness and order');
});

test('NDC join: normalizeNdc(identity.package_ndc) === row.ndc for every row with an identity', () => {
  const problems = [];
  let joined = 0;
  for (const r of rows) {
    if (!isObj(r.identity)) continue;
    joined++;
    const n = normalizeNdc(r.identity.package_ndc);
    if (n !== r.ndc) problems.push(`row ${r.ndc}: identity.package_ndc ${JSON.stringify(r.identity.package_ndc)} normalizes to ${n}`);
  }
  assert.ok(joined > 0, 'at least one row has an FDA identity');
  noProblems(problems, 'NDC join');
});

// ---------------------------------------------------------------------------------------
// Tables

test('part_d_names: keyed "<Brnd_Name>|<Gnrc_Name>", contract fields, per = the NADAC unit its rows share', () => {
  const problems = [];
  for (const [key, e] of Object.entries(partDNames)) {
    const at = `part_d_names[${key}]`;
    if (!isObj(e)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...keyProblems(e, ['brand_name', 'generic_name', 'outlier', 'makers', 'makers_skipped'], PART_D_NAME_RECORDS, at));
    if (!nonEmpty(e.brand_name) || !nonEmpty(e.generic_name)) problems.push(`${at}: brand_name and generic_name must be non-empty strings`);
    else if (key !== `${e.brand_name}|${e.generic_name}`) problems.push(`${at}: key is not "${e.brand_name}|${e.generic_name}"`);
    if (!(e.outlier === true || e.outlier === false || e.outlier === null)) problems.push(`${at}: outlier must be true, false or null, got ${JSON.stringify(e.outlier)}`);
    if (hasOwn(e, 'avg_per_unit') && isObj(e.avg_per_unit) && !UNITS.includes(e.avg_per_unit.per)) {
      problems.push(`${at}: avg_per_unit.per ${JSON.stringify(e.avg_per_unit.per)} is not a NADAC unit`);
    }
  }
  // Every row pointing at a name is priced by NADAC in that name's unit, and has the same basis.
  const basis = new Map();
  for (const r of rows) {
    if (!isObj(r.part_d) || !hasOwn(partDNames, r.part_d.key)) continue;
    const e = partDNames[r.part_d.key];
    if (isObj(e.avg_per_unit) && e.avg_per_unit.per !== r.unit) {
      problems.push(`row ${r.ndc} (${r.unit}) points at ${r.part_d.key}, whose avg_per_unit is per ${e.avg_per_unit.per}`);
    }
    const b = basis.get(r.part_d.key);
    if (b === undefined) basis.set(r.part_d.key, r.part_d.basis);
    else if (b !== r.part_d.basis) problems.push(`rows pointing at ${r.part_d.key} disagree on basis (${b} and ${r.part_d.basis})`);
  }
  noProblems(problems, 'part_d_names');
});

test('part_b_codes: keyed by HCPCS, contract fields, per = hcpcs_dosage, sorted distinct labelers', () => {
  const problems = [];
  for (const [code, e] of Object.entries(partBCodes)) {
    const at = `part_b_codes[${code}]`;
    if (!isObj(e)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...keyProblems(e, ['hcpcs', 'hcpcs_dosage', 'short_description', 'labelers'], PART_B_CODE_RECORDS, at));
    if (e.hcpcs !== code) problems.push(`${at}: hcpcs ${JSON.stringify(e.hcpcs)} is not its key`);
    if (!/^[A-Z0-9]{5}$/.test(code)) problems.push(`${at}: key is not a five-character HCPCS code`);
    if (!nonEmpty(e.hcpcs_dosage)) problems.push(`${at}: hcpcs_dosage must be a non-empty string`);
    if (/^\d{5}$/.test(code)) {
      if (e.short_description !== null) problems.push(`${at}: CPT code with a short_description; it must be null (AMA licence)`);
    } else if (!nonEmpty(e.short_description)) {
      problems.push(`${at}: short_description must be a non-empty string for a non-CPT code, got ${JSON.stringify(e.short_description)}`);
    }
    const l = e.labelers;
    if (!Array.isArray(l) || l.length === 0 || l.some((x) => !nonEmpty(x))) problems.push(`${at}: labelers must be a non-empty list of names`);
    else {
      for (let i = 1; i < l.length; i++) {
        if (!(l[i - 1] < l[i])) problems.push(`${at}: labelers not sorted and distinct at ${JSON.stringify(l[i - 1])}, ${JSON.stringify(l[i])}`);
      }
    }
  }
  noProblems(problems, 'part_b_codes');
});

test('part_d_totals: keyed by CMS\'s exact Brnd_Name, only FDA prescription names, records per the contract, years as filed', () => {
  const problems = [];
  const year = Number(sources.partd && sources.partd.data_year);
  assert.ok(Number.isInteger(year), 'sources.partd.data_year is a year');
  assert.deepEqual(sources.partd.totals_columns, ['data year', 'Tot_Spndng', 'Tot_Clms', 'Tot_Benes'], 'sources.partd.totals_columns names the columns of years');
  // The names a total may be under: an FDA proprietary name of a prescription NADAC row, or a name
  // in fda_names, spacing and case aside. Nothing else: no cut name, no generic name, no * name.
  const fdaNames = new Set(Object.keys(isObj(doc.fda_names) ? doc.fda_names : {}).map(totalsName));
  for (const r of rows) if (!r.otc && isObj(r.identity) && nonEmpty(r.identity.proprietary_name)) fdaNames.add(totalsName(r.identity.proprietary_name));
  const folded = new Map();
  const byBrand = new Map(Object.values(partDNames).map((n) => [n.brand_name, n.outlier]));
  let matched = 0;
  for (const [key, e] of Object.entries(partDTotals)) {
    const at = `part_d_totals[${key}]`;
    if (!isObj(e)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...keyProblems(e, PART_D_TOTAL_FIELDS.concat(['spending']), Object.keys(PART_D_TOTAL_RECORDS), at));
    if (e.brand_name !== key) problems.push(`${at}: brand_name ${JSON.stringify(e.brand_name)} is not its key`);
    if (!nonEmpty(e.generic_name)) problems.push(`${at}: generic_name must be a non-empty string`);
    if (key.includes('*')) problems.push(`${at}: a name CMS marks with * is no FDA name`);
    if (!(e.outlier === true || e.outlier === false || e.outlier === null)) problems.push(`${at}: outlier must be true, false or null, got ${JSON.stringify(e.outlier)}`);
    // Decision 99: beside "<name>*" the plain row is only what CMS keeps apart from it, not the name's total.
    if (byBrand.has(`${key}*`) || byBrand.has(`${key} *`)) problems.push(`${at}: CMS also files this name with a *`);
    if (byBrand.has(key)) {
      matched += 1;
      if (byBrand.get(key) !== e.outlier) problems.push(`${at}: outlier is not part_d_names'`);
    }
    if (!fdaNames.has(totalsName(key))) problems.push(`${at}: not an FDA proprietary name of a prescription row or in fda_names`);
    if (folded.has(totalsName(key))) problems.push(`${at}: reads the same as ${folded.get(totalsName(key))}`);
    folded.set(totalsName(key), key);
    for (const [f, [, , column]] of Object.entries(PART_D_TOTAL_RECORDS)) {
      if (hasOwn(e, f) && isObj(e[f]) && !String(e[f].reason).includes(`${column}_${year}`)) problems.push(`${at}.${f}: reason does not name ${column}_${year}`);
    }
    const y = e.years;
    if (!Array.isArray(y) || y.length === 0 || y.length > 5) {
      problems.push(`${at}: years must list one to five data years`);
      continue;
    }
    y.forEach((v, i) => {
      if (!Array.isArray(v) || v.length !== 4 || !Number.isInteger(v[0])) problems.push(`${at}.years[${i}]: not [year, spending, claims, beneficiaries]`);
      else if (v.slice(1).some((x) => !(x === null || (typeof x === 'number' && x > 0)))) problems.push(`${at}.years[${i}]: a figure is null or above 0`);
      if (i > 0 && !(y[i - 1][0] + 1 === v[0])) problems.push(`${at}.years: not consecutive years, oldest first`);
    });
    const last = y[y.length - 1];
    if (last[0] !== year) problems.push(`${at}.years ends at ${last[0]}, not the data year ${year}`);
    const valueOf = (f) => (isObj(e[f]) ? e[f].value : null);
    if (last[1] !== valueOf('spending')) problems.push(`${at}: years' ${year} spending ${last[1]} is not spending.value`);
    if (last[2] !== valueOf('claims')) problems.push(`${at}: years' ${year} claims ${last[2]} is not claims.value`);
    if (last[3] !== valueOf('beneficiaries')) problems.push(`${at}: years' ${year} beneficiaries ${last[3]} is not beneficiaries.value`);
  }
  assert.ok(Object.keys(partDTotals).length > 0, 'part_d_totals has entries');
  assert.equal(doc.counts.part_d_totals && doc.counts.part_d_totals.names, Object.keys(partDTotals).length, 'counts.part_d_totals.names is the table size');
  assert.ok(doc.counts.part_d_totals.starred_row > 0, 'names CMS also files with a * are left out and counted');
  assert.ok(matched > 0 && [...byBrand.keys()].some((n) => n.endsWith('*')), 'some totals names, and some * names, are in part_d_names');
  noProblems(problems, 'part_d_totals');
});

test('every part_d.key and part_b.hcpcs resolves, and no table entry is an orphan', () => {
  const problems = [];
  const usedD = new Set();
  const usedB = new Set();
  for (const r of rows) {
    if (isObj(r.part_d)) {
      if (!hasOwn(partDNames, r.part_d.key)) problems.push(`row ${r.ndc}: part_d.key ${JSON.stringify(r.part_d.key)} is not in part_d_names`);
      else usedD.add(r.part_d.key);
    }
    if (isObj(r.part_b)) {
      if (!hasOwn(partBCodes, r.part_b.hcpcs)) problems.push(`row ${r.ndc}: part_b.hcpcs ${JSON.stringify(r.part_b.hcpcs)} is not in part_b_codes`);
      else usedB.add(r.part_b.hcpcs);
    }
  }
  for (const k of Object.keys(partDNames)) if (!usedD.has(k)) problems.push(`part_d_names[${k}] is not pointed at by any row`);
  for (const k of Object.keys(partBCodes)) if (!usedB.has(k)) problems.push(`part_b_codes[${k}] is not pointed at by any row`);
  noProblems(problems, 'table references');
});

// ---------------------------------------------------------------------------------------
// Join rules the contract and docs/DATA_SOURCES.md state

const routeParts = (route) => new Set(String(route || '').split(';').map((x) => x.trim().toUpperCase()).filter(Boolean));

test('a Part D name CMS marks with * is pointed at only by rows with a known FDA route they all share', () => {
  // docs/ARCHITECTURE.md: a row joins such a name only when its FDA route is known and shared by
  // every row joined to that name: the route of its FDA identity, or, for an NDC whose package is
  // not in the FDA NDC Directory, the route of the FDA product record of its product code
  // (recorded as part_d.route_from = "fda_product", part_d.route). Unknown or minority routes do
  // not join it.
  const byKey = new Map();
  for (const r of rows) {
    if (!isObj(r.part_d) || !hasOwn(partDNames, r.part_d.key)) continue;
    if (!String(partDNames[r.part_d.key].brand_name).includes('*')) continue;
    if (!byKey.has(r.part_d.key)) byKey.set(r.part_d.key, []);
    byKey.get(r.part_d.key).push(r);
  }
  assert.ok(byKey.size > 0, 'some rows point at a * name');
  const routeOf = (r) => {
    if (isObj(r.identity)) return r.identity.route;
    return r.part_d.route_from === 'fda_product' ? r.part_d.route : null;
  };
  const problems = [];
  let fromProduct = 0;
  for (const [key, rs] of byKey) {
    const noRoute = rs.filter((r) => routeParts(routeOf(r)).size === 0);
    for (const r of noRoute) problems.push(`row ${r.ndc} (${r.name}) points at ${key} with neither an FDA identity route nor route_from "fda_product"`);
    const sets = rs.filter((r) => !noRoute.includes(r)).map((r) => routeParts(routeOf(r)));
    const n = rs.filter((r) => r.part_d.route_from === 'fda_product').length;
    fromProduct += n;
    // The name's reason note says how many joined NDCs took their route from the product record.
    const reason = String(partDNames[key].avg_per_unit && partDNames[key].avg_per_unit.reason);
    let says;
    if (n === 0) says = !reason.includes("FDA's record for the same product");
    else if (rs.length === 1) says = reason.includes('The one NDC that points at this name is not listed in the FDA NDC Directory as a package of its own');
    else if (n === rs.length) says = reason.includes(`None of the ${rs.length} NDCs that point at this name is listed in the FDA NDC Directory as a package of its own`);
    else {
      says = reason.includes(
        `${n} of the ${rs.length} NDCs that point at this name ${n === 1 ? 'is not listed in the FDA NDC Directory as a package of its own' : 'are not listed in the FDA NDC Directory as packages of their own'}`,
      );
    }
    if (!says) problems.push(`${key}: ${n} of ${rs.length} rows took their route from the product record, but the reason says: ${reason}`);
    if (!sets.length) continue;
    const shared = [...sets[0]].filter((c) => sets.every((x) => x.has(c)));
    if (!shared.length) {
      const routes = [...new Set(rs.map(routeOf))].join(' / ');
      problems.push(`rows pointing at ${key} share no FDA route (${routes})`);
    } else if (!shared.some((c) => reason.includes(`FDA route includes ${c}`) || reason.includes(`FDA route including ${c}`))) {
      problems.push(`${key}: the reason does not name the route its rows share (${shared.join(', ')})`);
    }
  }
  noProblems(problems, '* names and routes');
  assert.ok(fromProduct > 0, 'some rows take their * route from the FDA product record');
  const c = doc.counts.part_d_route_from_product_code;
  assert.ok(isObj(c) && isObj(c.not_joined), 'counts.part_d_route_from_product_code is present');
  assert.equal(c.joined, fromProduct, 'counts.part_d_route_from_product_code.joined is the number of rows with route_from');
  const notJoined = Object.values(c.not_joined).reduce((a, b) => a + b, 0);
  assert.equal(c.rows, c.joined + notJoined, 'rows = joined + not_joined');
  for (const k of Object.keys(c.not_joined)) {
    assert.ok(['multi_route_minority', 'multi_route_tie', 'mixed_units', 'no_value'].includes(k), `unknown outcome ${k}`);
    assert.ok(c.not_joined[k] <= (doc.counts.part_d_unmatched[k] || 0), `not_joined.${k} is within part_d_unmatched.${k}`);
  }
  const reasons = isObj(doc.counts.part_d_unmatched) ? doc.counts.part_d_unmatched : {};
  for (const k of Object.keys(reasons)) {
    if (k.startsWith('multi_route_')) assert.ok(['multi_route_no_identity', 'multi_route_minority', 'multi_route_tie'].includes(k), `unknown * reason ${k}`);
  }
});

const TOOLS_DIR = new URL('../tools/', import.meta.url);
// tools/build_drugs.py's star_route_split() on made-up rows (python -I -B, standard library, no
// cache needed). Each case is [identity route or null, product-record route or null] per row.
const STAR_SPLIT = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import build_drugs as B
out = {}
for name, rows in json.loads(sys.stdin.read()).items():
    hits = []
    for i, (ident, code) in enumerate(rows):
        row = {"ndc": f"{i:011d}", "identity": None if ident is None else {"route": ident}}
        if code is not None:
            row["_code_route"] = code
        hits.append((row, None, "generic", "name"))
    kept, dropped, route = B.star_route_split(hits)
    why = {r["ndc"]: w for r, w in dropped}
    out[name] = {"route": route, "rows": [("kept" + ("/fda_product" if h[0].get("_route_from") else "")) if h in kept else why[h[0]["ndc"]] for h in hits]}
print(json.dumps(out))
`;

test('star_route_split: a route taken from the FDA product record follows the identity rows, never outvotes them', (t) => {
  // Review finding (2026-10-18): rows whose route came from the product record are mostly a second
  // package (an inner pouch or blister) of a product whose listed package already counts. Letting
  // them vote flipped Estradiol* from TOPICAL (32 identity rows) to TRANSDERMAL (22 identity rows +
  // 22 product-record rows of the same products), Pilocarpine HCl* from OPHTHALMIC to ORAL, and
  // broke Ivermectin*'s tie. The identity rows decide; a product-record row joins only if its route
  // includes the whole kept route. Only when no row has an identity route do they decide alone.
  const exe = ['python3', 'python'].find((x) => spawnSync(x, ['-c', 'import sys; assert sys.version_info >= (3, 10)']).status === 0);
  if (!exe) {
    t.skip('Python 3.10+ is not on PATH');
    return;
  }
  const T = 'TOPICAL';
  const TD = 'TRANSDERMAL';
  const cases = {
    estradiol: [[T, null], [T, null], [T, null], [TD, null], [TD, null], [null, TD], [null, TD]],
    follows: [['ORAL', null], ['ORAL', null], [null, 'ORAL'], [null, 'NASAL']],
    tie: [['ORAL', null], ['OPHTHALMIC', null], [null, 'ORAL']],
    alone: [[null, 'ORAL'], [null, 'ORAL'], [null, 'NASAL'], [null, null]],
    whole: [['INTRAMUSCULAR; INTRAVENOUS', null], ['INTRAMUSCULAR; INTRAVENOUS', null], [null, 'INTRAVENOUS'], [null, 'INTRAMUSCULAR; INTRAVENOUS; SUBCUTANEOUS']],
    unknown: [['ORAL', null], [null, null], [null, '']],
  };
  const out = spawnSync(exe, ['-I', '-B', '-c', STAR_SPLIT, fileURLToPath(TOOLS_DIR)], { input: JSON.stringify(cases), encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const got = JSON.parse(out.stdout.trim().split('\n').pop());
  const K = 'kept';
  const KP = 'kept/fda_product';
  const MIN = 'multi_route_minority';
  assert.deepEqual(got.estradiol, { route: T, rows: [K, K, K, MIN, MIN, MIN, MIN] }, 'product-record rows do not flip the route');
  assert.deepEqual(got.follows, { route: 'ORAL', rows: [K, K, KP, MIN] });
  assert.deepEqual(got.tie, { route: '', rows: ['multi_route_tie', 'multi_route_tie', 'multi_route_tie'] }, 'product-record rows do not break a tie');
  assert.deepEqual(got.alone, { route: 'ORAL', rows: [KP, KP, MIN, 'multi_route_no_identity'] }, 'with no identity route, the product-record rows decide');
  assert.deepEqual(got.whole, { route: 'INTRAMUSCULAR and INTRAVENOUS', rows: [K, K, MIN, KP] }, 'a follower must include the whole kept route');
  assert.deepEqual(got.unknown, { route: 'ORAL', rows: [K, 'multi_route_no_identity', 'multi_route_no_identity'] });
});

const FDA_ZIP = new URL('../tools/cache/ndctext.zip', import.meta.url);
// Independent of tools/build_drugs.py: reads FDA's product.txt and package.txt (standard library,
// python -I) and prints, for each NDC-11 given on stdin, whether its package is in package.txt,
// the distinct ROUTENAMEs and PRODUCTNDCs of the product records of its 9-digit labeler + product
// code, and the packages of that code whose PACKAGEDESCRIPTION prints the NDC in parentheses.
const FDA_ROUTES = String.raw`
import csv, io, json, re, sys, zipfile
want = json.loads(sys.stdin.read())
def table(z, name):
    return list(csv.DictReader(io.StringIO(z.read(name).decode("utf-8", "replace")), delimiter="\t", quoting=csv.QUOTE_NONE))
def digits(code, widths):
    parts = code.strip().split("-")
    if len(parts) != len(widths) or not all(p.isdigit() for p in parts):
        return None
    return "".join(p.rjust(w, "0") for p, w in zip(parts, widths))
with zipfile.ZipFile(sys.argv[1]) as z:
    products, packages = table(z, "product.txt"), table(z, "package.txt")
listed = {digits(p["NDCPACKAGECODE"], (5, 4, 2)) for p in packages}
routes, pndc = {}, {}
for p in products:
    routes.setdefault(digits(p["PRODUCTNDC"], (5, 4)), set()).add(" ".join(p["ROUTENAME"].split()))
    pndc.setdefault(digits(p["PRODUCTNDC"], (5, 4)), set()).add(p["PRODUCTNDC"].strip())
inner = {}
wanted = set(want)
for p in packages:
    own = p["NDCPACKAGECODE"].strip()
    for x in re.findall(r"\(\s*([0-9-]+)\s*\)", p["PACKAGEDESCRIPTION"]):
        n = digits(x, (5, 4, 2))
        if n in wanted and x != own and digits(p["PRODUCTNDC"], (5, 4)) == n[:9]:
            inner.setdefault(n, set()).add(own)
print(json.dumps({n: {"listed": n in listed, "routes": sorted(routes.get(n[:9], [])), "product_ndcs": sorted(pndc.get(n[:9], [])),
                      "inner_of": sorted(inner.get(n, []))} for n in want}))
`;

test("a route taken from the FDA product record is that record's route, product NDC and containing packages, for a package FDA does not list (when the cache is present)", (t) => {
  if (!existsSync(FDA_ZIP)) {
    t.skip('tools/cache/ndctext.zip not present (the raw cache is never committed)');
    return;
  }
  const exe = ['python3', 'python'].find((x) => spawnSync(x, ['-c', 'import sys; assert sys.version_info >= (3, 10)']).status === 0);
  if (!exe) {
    t.skip('Python 3.10+ is not on PATH');
    return;
  }
  const want = rows.filter((r) => isObj(r.part_d) && r.part_d.route_from === 'fda_product');
  assert.ok(want.length > 0, 'some rows carry route_from');
  const out = spawnSync(exe, ['-I', '-c', FDA_ROUTES, fileURLToPath(FDA_ZIP)], {
    input: JSON.stringify(want.map((r) => r.ndc)),
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  assert.equal(out.status, 0, out.stderr);
  const fda = JSON.parse(out.stdout.trim().split('\n').pop());
  const problems = [];
  for (const r of want) {
    const f = fda[r.ndc];
    if (f.listed) problems.push(`${r.ndc} (${r.name}): route_from "fda_product", but its package is in package.txt`);
    if (f.routes.length !== 1) problems.push(`${r.ndc} (${r.name}): product code ${r.ndc.slice(0, 9)} has ${f.routes.length} distinct FDA routes (${f.routes.join(' / ')})`);
    else if (f.routes[0] !== r.part_d.route) problems.push(`${r.ndc} (${r.name}): part_d.route ${r.part_d.route}, FDA's product record says ${f.routes[0]}`);
    // The panel shows FDA's own PRODUCTNDC ("50268-662", not "50268-0662") so a reader can find it.
    if (f.product_ndcs.length !== 1 || f.product_ndcs[0] !== r.part_d.product_ndc) {
      problems.push(`${r.ndc} (${r.name}): part_d.product_ndc ${r.part_d.product_ndc}, FDA's product.txt writes ${f.product_ndcs.join(' / ')}`);
    }
    if (JSON.stringify(f.inner_of) !== JSON.stringify(r.part_d.inner_of)) {
      problems.push(`${r.ndc} (${r.name}): part_d.inner_of ${JSON.stringify(r.part_d.inner_of)}, FDA's package.txt prints it inside ${JSON.stringify(f.inner_of)}`);
    }
  }
  // Spot check, FDA NDC Directory file of this build: 50268-662-11 (PROPRANOLOL 10 MG TABLET) is
  // printed inside '50 BLISTER PACK in 1 BOX (50268-662-15) / 1 TABLET in 1 BLISTER PACK (50268-662-11)'.
  const pro = want.find((r) => r.ndc === '50268066211');
  if (pro) assert.deepEqual([pro.part_d.product_ndc, pro.part_d.inner_of], ['50268-662', ['50268-662-15']]);
  noProblems(problems, 'routes from the FDA product record');
});

test('packages of one FDA product get one Part D answer: an NDC FDA does not list never joins where its listed siblings were refused', () => {
  // Rows with no exact FDA package match are matched with their product code's FDA record, so an
  // unlisted inner package (a pouch of a carton) cannot take a Part D figure the FDA-listed
  // packages of the same product and NADAC description were refused.
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.name}|${r.ndc.slice(0, 9)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const problems = [];
  for (const rs of groups.values()) {
    const refused = rs.filter((r) => isObj(r.identity) && r.part_d === null);
    if (!refused.length) continue;
    for (const r of rs) {
      if (!isObj(r.identity) && isObj(r.part_d)) {
        problems.push(`${r.ndc} (${r.name}, no FDA identity) points at ${r.part_d.key}, but its listed sibling ${refused[0].ndc} has no Part D figure`);
      }
    }
  }
  noProblems(problems, 'product consistency');
});

/** Kits in an NDC from FDA's package description (outer chain, down to the first KIT level), or null. */
function fdaKits(desc) {
  if (typeof desc !== 'string') return null;
  const outer = desc.split(/[*+]/)[0].replace(/\(\s*[\d-]+\s*\)/g, ' ');
  let n = 1;
  for (const part of outer.split(' / ')) {
    const m = part.trim().replace(/\s+/g, ' ').match(/^([\d.]+)\s+(.+?)\s+in\s+1\s+(.+)$/i);
    if (!m) return null;
    n *= Number(m[1]);
    if (m[2].toUpperCase().split(/[ ,]/)[0] === 'KIT') return n;
  }
  return null;
}

test('Part B: a kit NADAC prices per EA is reconciled only when the crosswalk counts kits', () => {
  // NADAC prices a kit as one EA (CIMZIA 2X200 MG/ML SYRINGE KIT: $6,094.025 per EA). The
  // crosswalk's PKG SIZE x PKG QTY must then equal the kits in the NDC, not the syringes in it.
  const problems = [];
  let kits = 0;
  for (const r of rows) {
    if (!isObj(r.part_b) || r.unit !== 'EA' || !isObj(r.identity)) continue;
    const n = fdaKits(r.identity.package_description);
    const nadacKit = /\b(KIT|KT)\b/.test(r.name);
    if (n === null && !nadacKit) continue;
    kits++;
    const amount = r.part_b.package_size.value * r.part_b.package_qty.value;
    const want = n === null ? 1 : n;
    if (r.part_b.package_unit === 'EA' && amount !== want) {
      problems.push(`${r.ndc} (${r.name}): package_unit EA but PKG SIZE x PKG QTY is ${amount}, and the NDC holds ${want} kit(s)`);
    }
  }
  assert.ok(kits > 0, 'some Part B rows are kits');
  noProblems(problems, 'kit reconciliation');
});

test('Part B: where the crosswalk\'s billable-unit columns disagree, BILLUNITSPKG is used only when FDA\'s strength confirms it', () => {
  const toMg = { MG: 1, G: 1000, GM: 1000, MCG: 0.001 };
  const problems = [];
  let checked = 0;
  for (const r of rows) {
    const b = r.part_b;
    if (!isObj(b) || b.package_unit === null || !/BILLUNITSPKG is used/.test(b.bill_units_per_package.reason)) continue;
    checked++;
    const s = isObj(r.identity) && String(r.identity.strength || '').match(/^\s*(\d*\.?\d+)\s*(mg|g|mcg)\s*\/\s*(1|mL)\s*$/i);
    const code = partBCodes[b.hcpcs];
    const d = isObj(code) && String(code.hcpcs_dosage || '').match(/^\s*(\d*\.?\d+)\s*(MG|GM|G|MCG)\s*$/i);
    if (!s || !d) {
      problems.push(`${r.ndc}: BILLUNITSPKG used on FDA's strength, but strength ${JSON.stringify(r.identity && r.identity.strength)} or dosage ${JSON.stringify(code && code.hcpcs_dosage)} is not plain`);
      continue;
    }
    const amount = b.package_size.value * b.package_qty.value;
    const units = (Number(s[1]) * toMg[s[2].toUpperCase()] * amount) / (Number(d[1]) * toMg[d[2].toUpperCase()]);
    if (Math.abs(units - b.bill_units_per_package.value) > 1e-9 * Math.max(1, units)) {
      problems.push(`${r.ndc} (${r.name}): FDA strength x ${amount} / ${code.hcpcs_dosage} = ${units}, but BILLUNITSPKG is ${b.bill_units_per_package.value}`);
    }
  }
  assert.ok(checked > 0, 'some rows were reconciled on FDA\'s strength');
  noProblems(problems, 'strength-checked billable units');
});

// ---------------------------------------------------------------------------------------
// Medicare negotiated prices (schema /4): row.mfp and mfp_without_nadac

/** Problems with an mfp block (on a row or in mfp_without_nadac), apart from what ties it to its row. */
function mfpBlockProblems(m, at, fields) {
  const out = keyProblems(m, fields, [], at);
  if (!(typeof m.ndc9 === 'string' && MFP_NDC9_RE.test(m.ndc9))) out.push(`${at}: ndc9 ${JSON.stringify(m.ndc9)} is not 5-4 digits as CMS prints it`);
  if (!nonEmpty(m.selected_drug)) out.push(`${at}: selected_drug must be a non-empty string`);
  if (m.ingredient !== null && !nonEmpty(m.ingredient)) out.push(`${at}: ingredient must be a non-empty string or null`);
  if (!(Number.isInteger(m.ipay) && m.ipay >= 2026)) out.push(`${at}: ipay ${JSON.stringify(m.ipay)} is not an initial price applicability year (2026 on)`);
  const ps = m.prices;
  if (!Array.isArray(ps) || ps.length === 0) {
    out.push(`${at}: prices must be a non-empty array`);
    return out;
  }
  const asOf = isObj(sources.mfp) ? sources.mfp.as_of_date : undefined;
  ps.forEach((p, i) => {
    const pa = `${at}.prices[${i}]`;
    if (!isObj(p)) {
      out.push(`${pa}: not an object`);
      return;
    }
    out.push(...keyProblems(p, MFP_PRICE_FIELDS, MFP_PRICE_RECORDS, pa));
    if (!isIsoDate(p.effective_date)) out.push(`${pa}: effective_date must be YYYY-MM-DD, got ${JSON.stringify(p.effective_date)}`);
    // CMS withdraws a row by giving it an end date before its start; the builder leaves those out.
    if (p.end_date !== null && !(isIsoDate(p.end_date) && p.end_date >= p.effective_date)) {
      out.push(`${pa}: end_date ${JSON.stringify(p.end_date)} must be null or a date on or after effective_date ${p.effective_date}`);
    }
    const n = MFP_PRICE_RECORDS.filter((k) => hasOwn(p, k)).length;
    if (n === 1) out.push(`${pa}: has one of unit_price and price_30day; CMS files both, or neither before the price is negotiated`);
    // A price that has taken effect has a number; only an entry listed ahead of its year may have none.
    if (n === 0 && typeof asOf === 'string' && !(p.effective_date > asOf)) {
      out.push(`${pa}: no price, but it took effect on ${p.effective_date}, on or before the file's as-of date ${asOf}`);
    }
    // Oldest first, and one NDC-9 never has two prices on one day.
    const q = ps[i - 1];
    if (i > 0 && isObj(q) && !(q.end_date !== null && q.end_date < p.effective_date)) {
      out.push(`${pa}: starts ${p.effective_date}, but the entry before it runs to ${q.end_date === null ? 'no end date' : q.end_date}`);
    }
  });
  return out;
}

test("rows: mfp is the negotiated-price block of the NDC-9 the row's NDC-11 starts with, the same on every row of that NDC-9", () => {
  const problems = [];
  const by9 = new Map();
  for (const r of rows) {
    if (!hasOwn(r, 'mfp')) continue;
    const at = `row ${r.ndc} mfp`;
    const m = r.mfp;
    if (!isObj(m)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...mfpBlockProblems(m, at, MFP_FIELDS));
    if (typeof m.ndc9 === 'string' && m.ndc9.replace('-', '') !== r.ndc.slice(0, 9)) problems.push(`${at}: ndc9 ${m.ndc9} is not the first nine digits of ${r.ndc}`);
    if (typeof m.ndc11_listed !== 'boolean') problems.push(`${at}: ndc11_listed must be a boolean`);
    // Per NADAC row, never per product, and by NDC-9: every row of one NDC-9 carries the same prices.
    const { ndc11_listed: _listed, ...shared } = m;
    const k = r.ndc.slice(0, 9);
    const s = JSON.stringify(shared);
    if (!by9.has(k)) by9.set(k, { s, ndc: r.ndc });
    else if (by9.get(k).s !== s) problems.push(`${at}: differs from row ${by9.get(k).ndc}, which has the same NDC-9`);
  }
  for (const r of rows) {
    const k = r.ndc.slice(0, 9);
    if (!hasOwn(r, 'mfp') && by9.has(k)) problems.push(`row ${r.ndc}: no mfp, but row ${by9.get(k).ndc} of the same NDC-9 has one`);
  }
  assert.ok(by9.size > 0, 'some rows carry negotiated prices');
  noProblems(problems, 'row mfp');
});

test('mfp_without_nadac: keyed by NDC-9 digits, only NDC-9s no row starts with, with the reason the rows give', () => {
  const problems = [];
  const rows9 = new Set(rows.map((r) => r.ndc.slice(0, 9)));
  const joinedDrugs = new Set(rows.filter((r) => isObj(r.mfp)).map((r) => r.mfp.selected_drug));
  const reasons = Object.values(MFP_REASONS);
  for (const [k, e] of Object.entries(mfpWithout)) {
    const at = `mfp_without_nadac[${k}]`;
    if (!isObj(e)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...mfpBlockProblems(e, at, MFP_WITHOUT_FIELDS));
    if (!/^\d{9}$/.test(k) || (typeof e.ndc9 === 'string' && e.ndc9.replace('-', '') !== k)) problems.push(`${at}: key is not the digits of ndc9 ${JSON.stringify(e.ndc9)}`);
    if (rows9.has(k)) problems.push(`${at}: a NADAC row starts with this NDC-9, so its prices belong on that row`);
    const n = e.ndc11s;
    if (!Array.isArray(n) || n.length === 0 || n.some((x) => !isNdc11(x) || !x.startsWith(k)) || JSON.stringify(n) !== JSON.stringify([...new Set(n)].sort())) {
      problems.push(`${at}: ndc11s ${JSON.stringify(n)} must be sorted, distinct NDC-11s of this NDC-9`);
    }
    if (!reasons.includes(e.reason)) problems.push(`${at}: reason ${JSON.stringify(e.reason)} is not one of the stated reasons`);
    else {
      const has = joinedDrugs.has(e.selected_drug);
      const want = has ? MFP_REASONS.other_ndc9_in_nadac : MFP_REASONS.drug_not_in_nadac;
      if (e.reason !== want) problems.push(`${at}: reason "${e.reason}", but ${e.selected_drug} ${has ? 'has' : 'has no'} NADAC row by another NDC-9`);
    }
  }
  noProblems(problems, 'mfp_without_nadac');
});

// Independent of tools/build_drugs.py: reads CMS's negotiated price file (standard library, python
// -I) and prints, per NDC-9, every row that does not end before it starts, as dates, the printed
// dollar amounts and the row's IPAY, plus the file's row counts. A row with no start date (and no
// price) never applies. An NDC-9 under two IPAYs of one drug (a renegotiation) has the first.
const MFP_READ = String.raw`
import csv, io, json, sys, zipfile
def iso(s):
    m, d, y = s.split("/")
    return f"{y}-{int(m):02d}-{int(d):02d}"
def money(s):
    return s.lstrip("$").replace(",", "") if s else None
with zipfile.ZipFile(sys.argv[1]) as z:
    names = [n for n in z.namelist() if n.lower().endswith(".csv")]
    text = z.read(names[0]).decode("utf-8-sig")
rows = [{(k or "").strip(): (v or "").strip() for k, v in r.items()} for r in csv.DictReader(io.StringIO(text, newline=""))]
rows = [r for r in rows if any(r.values())]
out, void9, void, undated9, undated = {}, set(), 0, set(), 0
for r in rows:
    k = r["NDC-9"].replace("-", "")
    if not r["MFP Effective Date"]:
        assert not (r["MFP End Date"] or r["NDC-9 MFP per Unit Price"] or r["Single MFP per 30 DES"]), r
        undated += 1
        undated9.add(k)
        continue
    start = iso(r["MFP Effective Date"])
    end = iso(r["MFP End Date"]) if r["MFP End Date"] else None
    if end is not None and end < start:
        void += 1
        void9.add(k)
        continue
    e = out.setdefault(k, {"ndc9": r["NDC-9"], "drug": r["Selected Drug Name"], "ingredient": r["Active Ingredient Name or Active Moiety Name"] or None,
                           "ipay": int(r["IPAY"]), "ndc11": set(), "prices": set()})
    e["ipay"] = min(e["ipay"], int(r["IPAY"]))
    e["ndc11"].add(r["NDC-11"].replace("-", ""))
    e["prices"].add((start, end, money(r["NDC-9 MFP per Unit Price"]), money(r["Single MFP per 30 DES"]), int(r["IPAY"])))
for e in out.values():
    e["ndc11"] = sorted(e["ndc11"])
    e["prices"] = sorted(e["prices"], key=lambda p: (p[0], p[1] or "9999-12-31"))
print(json.dumps({"members": names, "rows": len(rows), "void": void, "void_only": len(void9 - set(out)),
                  "undated": undated, "undated_only": len(undated9 - set(out)), "ndc9": out}))
`;

test("row.mfp and mfp_without_nadac hold every row of CMS's negotiated price file that does not end before it starts (when the cache is present)", (t) => {
  const zip = isObj(sources.mfp) ? new URL(`../tools/cache/${sources.mfp.source_file}`, import.meta.url) : null;
  if (!zip || !existsSync(zip)) {
    t.skip(`tools/cache/${sources.mfp && sources.mfp.source_file} not present (the raw cache is never committed)`);
    return;
  }
  const exe = ['python3', 'python'].find((x) => spawnSync(x, ['-c', 'import sys; assert sys.version_info >= (3, 10)']).status === 0);
  if (!exe) {
    t.skip('Python 3.10+ is not on PATH');
    return;
  }
  const out = spawnSync(exe, ['-I', '-c', MFP_READ, fileURLToPath(zip)], { encoding: 'utf8', maxBuffer: 1 << 24 });
  assert.equal(out.status, 0, out.stderr);
  const f = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.deepEqual(f.members, [sources.mfp.member], 'the zip holds one CSV, the member sources.mfp names');
  const asPrices = (ps) => (Array.isArray(ps) ? ps : []).map((p) => [p.effective_date, p.end_date, isObj(p.unit_price) ? p.unit_price.value : null, isObj(p.price_30day) ? p.price_30day.value : null]);
  const fromFile = (ps) => ps.map(([s, e, u, d]) => [s, e, u === null ? null : Number(u), d === null ? null : Number(d)]);
  // Each price's record names the IPAY of the file's row it comes from.
  const ipays = (ps) => (Array.isArray(ps) ? ps : []).map((p) => (isObj(p.unit_price) ? Number(/initial price applicability year (\d{4})\./.exec(p.unit_price.reason)?.[1]) : null));
  const rowsBy9 = new Map();
  for (const r of rows) {
    const k = r.ndc.slice(0, 9);
    if (!rowsBy9.has(k)) rowsBy9.set(k, []);
    rowsBy9.get(k).push(r);
  }
  const problems = [];
  for (const [k, e] of Object.entries(f.ndc9)) {
    const want = { ndc9: e.ndc9, selected_drug: e.drug, ingredient: e.ingredient, ipay: e.ipay };
    const rs = rowsBy9.get(k) || [];
    const blocks = rs.length ? rs.map((r) => [`row ${r.ndc} mfp`, r.mfp, r]) : [[`mfp_without_nadac[${k}]`, mfpWithout[k], null]];
    for (const [at, b, r] of blocks) {
      if (!isObj(b)) {
        problems.push(`${at}: NDC-9 ${e.ndc9} has live rows in the file but no block here`);
        continue;
      }
      for (const [field, v] of Object.entries(want)) if (b[field] !== v) problems.push(`${at}: ${field} ${JSON.stringify(b[field])}, the file says ${JSON.stringify(v)}`);
      const got = JSON.stringify(asPrices(b.prices));
      const exp = JSON.stringify(fromFile(e.prices));
      if (got !== exp) problems.push(`${at}: prices ${got}, the file gives ${exp}`);
      const gotIpay = JSON.stringify(ipays(b.prices));
      const expIpay = JSON.stringify(e.prices.map(([, , u, , y]) => (u === null ? null : y)));
      if (gotIpay !== expIpay) problems.push(`${at}: the prices name IPAYs ${gotIpay}, the file's rows ${expIpay}`);
      if (r && b.ndc11_listed !== e.ndc11.includes(r.ndc)) problems.push(`${at}: ndc11_listed ${b.ndc11_listed}, but the file ${e.ndc11.includes(r.ndc) ? 'lists' : 'does not list'} ${r.ndc}`);
      if (!r && JSON.stringify(b.ndc11s) !== JSON.stringify(e.ndc11)) problems.push(`${at}: ndc11s ${JSON.stringify(b.ndc11s)}, the file lists ${JSON.stringify(e.ndc11)}`);
    }
  }
  for (const r of rows) if (hasOwn(r, 'mfp') && !hasOwn(f.ndc9, r.ndc.slice(0, 9))) problems.push(`row ${r.ndc}: has mfp, but the file has no live row for NDC-9 ${r.ndc.slice(0, 9)}`);
  for (const k of Object.keys(mfpWithout)) if (!hasOwn(f.ndc9, k)) problems.push(`mfp_without_nadac[${k}]: the file has no live row for it`);
  const c = doc.counts;
  for (const [k, v] of [['mfp_file_rows', f.rows], ['mfp_file_void_rows', f.void], ['mfp_file_undated_rows', f.undated], ['mfp_ndc9', Object.keys(f.ndc9).length], ['mfp_ndc9_void_only', f.void_only], ['mfp_ndc9_undated_only', f.undated_only]]) {
    if (c[k] !== v) problems.push(`counts.${k} is ${JSON.stringify(c[k])}, the file gives ${v}`);
  }
  noProblems(problems, 'negotiated prices vs the file');
});

// Decision 82: panel.mfp_vs_partd names a cycle's count of prices and CMS's estimate from one table,
// MFP_CYCLES in rules.js (the card and the drug pages had a copy each, with 2026 and 2027 only).
// Every cycle the data has is in it, and its count is the number of selected drugs the file prices
// for that year: a cycle CMS adds in a refresh fails here until its fact sheet's figures are added.
test('negotiated prices: every cycle in the data is in MFP_CYCLES, with the count of drugs it prices', () => {
  const blocks = [...rows.filter((r) => isObj(r.mfp)).map((r) => r.mfp), ...Object.values(mfpWithout)];
  const priced = new Map(); // the IPAY a price's record names -> the selected drugs it prices
  for (const b of blocks) {
    for (const p of Array.isArray(b.prices) ? b.prices : []) {
      const y = isObj(p.unit_price) ? /initial price applicability year (\d{4})\./.exec(p.unit_price.reason)?.[1] : null;
      if (!y) continue;
      if (!priced.has(y)) priced.set(y, new Set());
      priced.get(y).add(b.selected_drug);
    }
  }
  const years = [...new Set([...blocks.map((b) => String(b.ipay)), ...priced.keys()])].sort();
  assert.ok(years.length >= 3, `the data has the 2026, 2027 and 2028 cycles: ${years}`);
  assert.deepEqual(years.filter((y) => !hasOwn(MFP_CYCLES, y)), [], 'a cycle the data has is missing from MFP_CYCLES');
  const NUMBER_WORDS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
  for (const [y, drugs] of priced) {
    assert.equal(NUMBER_WORDS[MFP_CYCLES[y].n_cycle], drugs.size, `${y}: MFP_CYCLES says ${MFP_CYCLES[y].n_cycle} prices; the data prices ${drugs.size} drugs for it`);
    assert.match(MFP_CYCLES[y].cms_net, /^\d{1,2}$/, `${y}: CMS's estimate is a whole percent`);
  }
});

// ---------------------------------------------------------------------------------------
// State Medicaid dispensing fees (schema /4): medicaid_dispensing_fees

test('medicaid_dispensing_fees: keyed by jurisdiction in order, contract fields, a figure or a formula, a tiered flag that agrees with the figures', () => {
  const problems = [];
  const types = [];
  const keys = Object.keys(fees);
  for (let i = 1; i < keys.length; i++) if (!(keys[i - 1] < keys[i])) problems.push(`entries out of order at ${JSON.stringify(keys[i - 1])}, ${JSON.stringify(keys[i])}`);
  for (const [j, e] of Object.entries(fees)) {
    const at = `medicaid_dispensing_fees[${j}]`;
    if (!isObj(e)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    problems.push(...keyProblems(e, FEE_FIELDS, FEE_RECORDS, at));
    if (!nonEmpty(j) || e.jurisdiction !== j) problems.push(`${at}: jurisdiction ${JSON.stringify(e.jurisdiction)} is not its key`);
    if (!FEE_TYPES.includes(e.type)) problems.push(`${at}: type ${JSON.stringify(e.type)} not in ${FEE_TYPES.join('|')}`);
    types.push(e.type);
    if (typeof e.tiered !== 'boolean') problems.push(`${at}: tiered must be a boolean`);
    const n = FEE_RECORDS.filter((k) => hasOwn(e, k)).length;
    if (n === 1) problems.push(`${at}: has one of fee_low and fee_high; a transcribed fee has both (equal when there is one fee)`);
    if (n === 2 && isObj(e.fee_low) && isObj(e.fee_high)) {
      const lo = e.fee_low.value;
      const hi = e.fee_high.value;
      if (!(lo <= hi)) problems.push(`${at}: fee_low ${lo} is above fee_high ${hi}`);
      if (e.tiered !== (lo !== hi)) problems.push(`${at}: tiered ${e.tiered}, but fee_low ${lo} and fee_high ${hi}`);
      for (const x of [lo, hi]) if (Math.round(x * 100) / 100 !== x) problems.push(`${at}: ${x} is not dollars and cents, as the table prints a fee`);
      if (!nonEmpty(e.fee_text)) problems.push(`${at}: a figure with no fee_text (the cell as printed)`);
    }
    // No figure is written for a fee the table gives only as a formula (Texas), and none is made up.
    if (n === 0 && !nonEmpty(e.formula)) problems.push(`${at}: no figure and no formula`);
    if (n === 0 && e.tiered) problems.push(`${at}: tiered with no figures`);
    for (const k of ['fee_text', 'formula', 'nadac_basis', 'note']) {
      if (e[k] !== null && !nonEmpty(e[k])) problems.push(`${at}: ${k} must be a non-empty string or null, got ${JSON.stringify(e[k])}`);
    }
    if (!['yes', 'no', 'partial'].includes(e.nadac_named)) problems.push(`${at}: nadac_named ${JSON.stringify(e.nadac_named)} not yes|no|partial`);
    if (!(typeof e.page === 'string' && /^\d+(?:-\d+)?$/.test(e.page))) problems.push(`${at}: page ${JSON.stringify(e.page)} is not a PDF page or page range`);
  }
  noProblems(problems, 'medicaid_dispensing_fees');
  assert.equal(types.filter((x) => x === 'state').length, 50, 'all 50 states');
  assert.equal(types.filter((x) => x === 'DC').length, 1, 'DC, once');
});

/** RFC 4180: fields may be quoted, with "" for a quote inside; rows end with \n. */
function parseCsv(text) {
  const out = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) out.push([...row, field]);
  return out;
}

test('medicaid_dispensing_fees is tools/sources/medicaid_dispensing_fees.csv as transcribed, and its header names the file sources.medicaid_fees cites', () => {
  const lines = readFileSync(FEES_CSV_URL, 'utf8').split('\n');
  const header = {};
  let i = 0;
  for (; i < lines.length && lines[i].startsWith('#'); i++) {
    const m = /^#\s*([a-z][a-z0-9_]*):\s*(.*?)\s*$/.exec(lines[i]);
    if (m) header[m[1]] = m[2];
  }
  const s = isObj(sources.medicaid_fees) ? sources.medicaid_fees : {};
  const problems = [];
  for (const [h, v] of [
    ['source_file', s.source_file], ['sha256', s.sha256], ['bytes', String(s.bytes)], ['posted_date', s.as_of_date],
    ['effective_date', s.effective_date], ['quarter_ending', s.quarter_ending], ['download_url', s.download_url],
    ['landing_url', s.source_url], ['title', s.title], ['retrieved_date', s.retrieved_date],
  ]) {
    if (header[h] !== v) problems.push(`the transcription's header says ${h}: ${JSON.stringify(header[h])}, sources.medicaid_fees says ${JSON.stringify(v)}`);
  }
  const [cols, ...body] = parseCsv(lines.slice(i).join('\n')).filter((r) => !(r.length === 1 && r[0] === ''));
  assert.deepEqual(cols, ['jurisdiction', 'type', 'fee_low', 'fee_high', 'tiered', 'fee_text', 'nadac_named', 'nadac_basis', 'formula', 'page', 'note']);
  assert.equal(body.length, Object.keys(fees).length, 'one table entry per transcribed row');
  for (const cells of body) {
    const r = Object.fromEntries(cols.map((c, k) => [c, cells[k]]));
    const at = `medicaid_dispensing_fees[${r.jurisdiction}]`;
    if (cells.length !== cols.length) problems.push(`${at}: ${cells.length} cells in the transcription, expected ${cols.length}`);
    const e = fees[r.jurisdiction];
    if (!isObj(e)) {
      problems.push(`${at}: transcribed but not in the table`);
      continue;
    }
    const want = {
      type: r.type, tiered: r.tiered === 'yes', fee_text: r.fee_text || null, formula: r.formula || null,
      nadac_named: r.nadac_named, nadac_basis: r.nadac_basis || null, page: r.page, note: r.note || null,
    };
    for (const [k, v] of Object.entries(want)) if (e[k] !== v) problems.push(`${at}.${k}: ${JSON.stringify(e[k])}, transcribed ${JSON.stringify(v)}`);
    for (const k of FEE_RECORDS) {
      const got = isObj(e[k]) ? e[k].value : null;
      const exp = r[k] === '' ? null : Number(r[k]);
      if (got !== exp) problems.push(`${at}.${k}: ${JSON.stringify(got)}, transcribed ${JSON.stringify(r[k])}`);
    }
  }
  noProblems(problems, 'medicaid_dispensing_fees vs the transcription');
});

test('the cached state reimbursement PDF is the file the transcription was made from (when the cache is present)', (t) => {
  const s = sources.medicaid_fees;
  const pdf = isObj(s) ? new URL(`../tools/cache/${s.source_file}`, import.meta.url) : null;
  if (!pdf || !existsSync(pdf)) {
    t.skip(`tools/cache/${s && s.source_file} not present (the raw cache is never committed)`);
    return;
  }
  const buf = readFileSync(pdf);
  assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-', 'the cached file is a PDF');
  assert.equal(buf.length, s.bytes);
  assert.equal(createHash('sha256').update(buf).digest('hex'), s.sha256);
});

// ---------------------------------------------------------------------------------------
// Counts

test('counts that are simple counts equal the counts recomputed from the rows and tables', () => {
  const c = doc.counts;
  const tally = (items) => {
    const out = {};
    for (const k of items) out[k] = (out[k] || 0) + 1;
    return out;
  };
  const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const pd = rows.filter((r) => isObj(r.part_d));
  const pb = rows.filter((r) => isObj(r.part_b));
  const nameOf = (r) => partDNames[r.part_d.key] || {};
  const classes = [...new Set(rows.map((r) => r.rate_class))].sort();
  const mfpRows = rows.filter((r) => hasOwn(r, 'mfp'));
  const reasonId = new Map(Object.entries(MFP_REASONS).map(([id, text]) => [text, id]));
  const expected = {
    rows: rows.length,
    rows_by_state: sortKeys(tally(rows.map((r) => r.nadac.state))),
    records_by_state: sortKeys(tally(RECORDS.map((x) => x.rec.state))),
    distinct_names: new Set(rows.map((r) => r.name)).size,
    identity_matched: rows.filter((r) => isObj(r.identity)).length,
    identity_with_pharm_classes: rows.filter((r) => isObj(r.identity) && hasOwn(r.identity, 'pharm_classes')).length,
    epc_classes: new Set(rows.flatMap((r) => (isObj(r.identity) && Array.isArray(r.identity.pharm_classes) ? r.identity.pharm_classes : [])).filter((x) => x.endsWith(' [EPC]'))).size,
    part_d_matched: pd.length,
    part_d_by_basis: sortKeys(tally(pd.map((r) => r.part_d.basis))),
    part_d_by_rate_class: Object.fromEntries(
      classes.map((k) => [k, { rows: rows.filter((r) => r.rate_class === k).length, matched: pd.filter((r) => r.rate_class === k).length }]),
    ),
    part_d_otc: { rows: rows.filter((r) => r.otc).length, matched: pd.filter((r) => r.otc).length },
    part_d_outliers: pd.filter((r) => nameOf(r).outlier === true).length,
    part_d_outlier_flag_blank: pd.filter((r) => nameOf(r).outlier === null).length,
    part_d_multiple_routes: pd.filter((r) => String(nameOf(r).brand_name).includes('*')).length,
    part_b_matched: pb.length,
    part_b_unit_reconciled: pb.filter((r) => r.part_b.package_unit !== null).length,
    part_d_names: Object.keys(partDNames).length,
    part_b_codes: Object.keys(partBCodes).length,
    part_b_single_labeler_codes: Object.values(partBCodes).filter((e) => Array.isArray(e.labelers) && e.labelers.length === 1).length,
    carried_forward: rows.filter((r) => r.carried_forward === true).length,
    with_generic_nadac: rows.filter((r) => hasOwn(r, 'generic_nadac')).length,
    // Schema /4.
    mfp_rows: mfpRows.length,
    mfp_distinct_names: new Set(mfpRows.map((r) => r.name)).size,
    mfp_ndc9_joined: new Set(mfpRows.map((r) => r.ndc.slice(0, 9))).size,
    mfp_rows_ndc11_listed: mfpRows.filter((r) => isObj(r.mfp) && r.mfp.ndc11_listed === true).length,
    mfp_without_nadac: Object.keys(mfpWithout).length,
    mfp_without_nadac_by_reason: sortKeys(tally(Object.values(mfpWithout).map((e) => reasonId.get(e.reason) || String(e.reason)))),
    medicaid_dispensing_fees: Object.keys(fees).length,
    medicaid_dispensing_fees_with_figure: Object.values(fees).filter((e) => hasOwn(e, 'fee_low')).length,
    // Stage 2: the join's own reasons, the history and the FDA name table.
    part_d_unmatched: tally(rows.filter((r) => isObj(r.part_d_unmatched)).map((r) => r.part_d_unmatched.code)),
    part_b_unmatched: tally(rows.filter((r) => hasOwn(r, 'part_b_unmatched')).map((r) => r.part_b_unmatched)),
    fda_names: Object.keys(isObj(doc.fda_names) ? doc.fda_names : {}).length,
    // N4 (decision 94): rows with State Drug Utilization Data; the file's own counts are as built.
    // N5 (decision 95): rows with a same-year NADAC; the rows of the file in another unit are as built.
    nadac_same_year: {
      rows: rows.filter((r) => hasOwn(r, 'nadac_same_year')).length,
      ...(isObj(c.nadac_same_year) && hasOwn(c.nadac_same_year, 'rows_other_unit') ? { rows_other_unit: c.nadac_same_year.rows_other_unit } : {}),
    },
    medicaid_use: (() => {
      const used = rows.filter((r) => isObj(r.medicaid_use));
      const file = isObj(c.medicaid_use) ? Object.fromEntries(Object.entries(c.medicaid_use).filter(([k]) => k.startsWith('file_'))) : {};
      return {
        rows: used.length,
        rows_with_prescriptions: used.filter((r) => hasOwn(r.medicaid_use, 'prescriptions')).length,
        rows_all_suppressed: used.filter((r) => !hasOwn(r.medicaid_use, 'prescriptions')).length,
        rows_by_unit_types: sortKeys(tally(used.map((r) => String(r.medicaid_use.unit_types.length)))),
        ...file,
      };
    })(),
  };
  const problems = [];
  // The /4 counts must be there: "compare the ones present" below would pass a build that dropped them.
  for (const k of V4_COUNTS) if (!hasOwn(c, k)) problems.push(`counts.${k} is missing`);
  let compared = 0;
  for (const [k, v] of Object.entries(expected)) {
    if (!hasOwn(c, k)) continue; // counts are builder-defined; compare the ones present
    compared++;
    try {
      assert.deepStrictEqual(c[k], v);
    } catch {
      problems.push(`counts.${k} is ${JSON.stringify(c[k])}, recomputed ${JSON.stringify(v)}`);
    }
  }
  // Breakdowns of the unmatched rows must add up with the matched ones to every row.
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const breakdowns = [
    ['part_d_unmatched', rows.length - pd.length],
    ['part_b_unmatched', rows.length - pb.length],
    ['part_d_by_join', pd.length],
    ['part_b_unit_reconciled_by', pb.filter((r) => r.part_b.package_unit !== null).length],
  ];
  for (const [k, total] of breakdowns) {
    if (!hasOwn(c, k)) continue;
    compared++;
    if (!isObj(c[k]) || Object.values(c[k]).some((n) => !(Number.isInteger(n) && n >= 0))) problems.push(`counts.${k} must map reasons to whole numbers`);
    else if (sum(c[k]) !== total) problems.push(`counts.${k} adds up to ${sum(c[k])}, expected ${total}`);
  }
  // Every NDC-9 with a live row in the negotiated price file is on rows or in mfp_without_nadac.
  if (hasOwn(c, 'mfp_ndc9')) {
    compared++;
    if (c.mfp_ndc9 !== expected.mfp_ndc9_joined + expected.mfp_without_nadac) {
      problems.push(`counts.mfp_ndc9 is ${c.mfp_ndc9}, but ${expected.mfp_ndc9_joined} NDC-9s are on rows and ${expected.mfp_without_nadac} are in mfp_without_nadac`);
    }
  }
  assert.ok(compared >= 10, `only ${compared} counts were comparable; counts lost its summary keys`);
  noProblems(problems, 'counts');
});

// ---------------------------------------------------------------------------------------
// The join's own reasons (FX-11, W11/J14): every row without a figure says why, in a code

// tools/build_drugs.py PART_D_UNMATCHED: every code a row can carry.
const PART_D_CODES = Object.freeze([
  'release_form_conflict', 'ambiguous_name', 'generic_name_disagrees', 'otc_no_exact_name', 'otc_monograph', 'otc_generic_name',
  'ambiguous_presentation', 'ambiguous_salt', 'no_brand_name', 'ambiguous_generic', 'no_generic_name', 'no_value', 'mixed_units',
  'multi_route_no_identity', 'multi_route_minority', 'multi_route_tie', 'not_in_data_year', 'presentation_price_gap', 'otc_no_fda_record',
  'ambiguous_cut_name',
]);
// Codes about one Part D row, which the reason names (CMS's Brnd_Name); codes about several rows,
// or about none, name none. no_brand_name and no_generic_name name a row only when Part D has the
// product's name in another form or release (wording reason.partd.other_form; reason.partd.no_row otherwise).
const PART_D_CODES_NAMED = Object.freeze([
  'generic_name_disagrees', 'otc_generic_name', 'no_value', 'mixed_units', 'multi_route_no_identity', 'multi_route_minority',
  'multi_route_tie', 'not_in_data_year', 'presentation_price_gap',
]);
const PART_D_CODES_MAY_NAME = Object.freeze(['no_brand_name', 'no_generic_name']);
const PART_B_CODES = Object.freeze(['not_in_crosswalk', 'ambiguous_crosswalk']);
const MAJORITY_UNIT_SHARE = 0.9; // tools/build_drugs.py
const JOIN_CHANGES = Object.freeze([
  'unit_count_in_data_year', 'rx_forms_by_substance', 'exact_generic_name', 'trade_name_release_marker',
  'trade_name_substance_prefix', 'presentation_words', 'otc_needs_fda_record', 'cut_name',
]);

test('part_d_unmatched is on exactly the rows with no Part D figure, with a known code and only the facts that code uses', () => {
  const problems = [];
  const pdEnd = isObj(sources.partd) && typeof sources.partd.period === 'string' ? sources.partd.period.split('/')[1] : undefined;
  const brands = new Set(Object.values(partDNames).map((e) => e.brand_name));
  for (const r of rows) {
    const at = `row ${r.ndc} (${r.name})`;
    const u = r.part_d_unmatched;
    if (r.part_d !== null) {
      if (u !== undefined) problems.push(`${at}: has a Part D figure and a part_d_unmatched reason`);
      continue;
    }
    if (!isObj(u)) {
      problems.push(`${at}: no Part D figure and no part_d_unmatched reason`);
      continue;
    }
    problems.push(...keyProblems(u, ['code'], ['name', 'units', 'start'], `${at} part_d_unmatched`));
    if (!PART_D_CODES.includes(u.code)) problems.push(`${at}: part_d_unmatched.code ${JSON.stringify(u.code)} is not a code of the build`);
    if (PART_D_CODES_NAMED.includes(u.code) && !nonEmpty(u.name)) problems.push(`${at}: ${u.code} is about one Part D row, but names none`);
    if (!PART_D_CODES_NAMED.includes(u.code) && !PART_D_CODES_MAY_NAME.includes(u.code) && hasOwn(u, 'name')) problems.push(`${at}: ${u.code} names a Part D row (${u.name})`);
    if (hasOwn(u, 'name') && !nonEmpty(u.name)) problems.push(`${at}: part_d_unmatched.name must be a non-empty string`);
    if (hasOwn(u, 'name') && brands.has(u.name) && u.code === 'no_value') problems.push(`${at}: no_value for ${u.name}, which has a figure`);
    if (u.code === 'mixed_units' && !hasOwn(u, 'units')) problems.push(`${at}: mixed_units without its unit counts`);
    if (hasOwn(u, 'units')) {
      if (u.code !== 'mixed_units' && u.code !== 'not_in_data_year') problems.push(`${at}: ${u.code} carries unit counts`);
      const units = u.units;
      if (!isObj(units) || Object.keys(units).length === 0 || Object.entries(units).some(([k, n]) => !UNITS.includes(k) || !Number.isInteger(n) || n <= 0)) {
        problems.push(`${at}: part_d_unmatched.units ${JSON.stringify(units)} must map NADAC units to positive counts`);
      } else {
        const total = Object.values(units).reduce((a, b) => a + b, 0);
        const share = (units[r.unit] || 0) / total;
        if (share >= MAJORITY_UNIT_SHARE) problems.push(`${at}: ${u.code}, but ${r.unit} is ${units[r.unit]} of ${total} NDCs (${MAJORITY_UNIT_SHARE} or more)`);
        if (u.code === 'mixed_units' && !hasOwn(units, r.unit)) problems.push(`${at}: mixed_units, but the row's own unit ${r.unit} is not counted`);
        if (u.code === 'not_in_data_year' && hasOwn(units, r.unit)) problems.push(`${at}: not_in_data_year, but the row's unit ${r.unit} is counted (an earlier NDC has it)`);
      }
    }
    if ((u.code === 'not_in_data_year') !== hasOwn(u, 'start')) problems.push(`${at}: start must be there exactly for not_in_data_year`);
    if (hasOwn(u, 'start') && (!isIsoDate(u.start) || !(pdEnd && u.start > pdEnd))) problems.push(`${at}: start ${JSON.stringify(u.start)} must be an ISO date after the Part D period end ${pdEnd}`);
  }
  noProblems(problems, 'part_d_unmatched');
});

test('part_b_unmatched is on exactly the rows with no Part B figure, with a known code', () => {
  const problems = [];
  for (const r of rows) {
    const at = `row ${r.ndc}`;
    if (r.part_b !== null && hasOwn(r, 'part_b_unmatched')) problems.push(`${at}: has a Part B figure and a part_b_unmatched reason`);
    if (r.part_b === null && !PART_B_CODES.includes(r.part_b_unmatched)) problems.push(`${at}: part_b_unmatched ${JSON.stringify(r.part_b_unmatched)} is not one of ${PART_B_CODES.join(', ')}`);
  }
  noProblems(problems, 'part_b_unmatched');
});

test('every product without a Medicare figure has a specific reason: the join codes replace the one shared paragraph (W11/J14)', () => {
  // Before stage 2 rows had no reason field, so 2,579 of 2,681 such cards showed one 448-character
  // paragraph. Now each NDC carries its code; the distinct codes in use must be more than the generic one.
  const codes = new Set(rows.filter((r) => isObj(r.part_d_unmatched)).map((r) => r.part_d_unmatched.code));
  assert.ok(codes.size >= 10, `only ${codes.size} distinct Part D reason codes in use`);
  const products = new Map();
  for (const r of rows) {
    if (!products.has(r.name)) products.set(r.name, []);
    products.get(r.name).push(r);
  }
  const noReason = [...products].filter(([, rs]) => rs.every((r) => r.part_d === null && r.part_b === null) && rs.some((r) => !isObj(r.part_d_unmatched) || !nonEmpty(r.part_d_unmatched.code)));
  assert.deepEqual(noReason.map(([n]) => n), [], 'products with no Medicare figure and no reason code');
});

test('counts.part_d_join_changes: every join change, with rows gained and lost, adding up to the rows joined', () => {
  const j = doc.counts.part_d_join_changes;
  assert.ok(isObj(j), 'counts.part_d_join_changes is an object');
  assert.deepEqual(Object.keys(j), [...JOIN_CHANGES, 'all']);
  const problems = [];
  for (const [k, v] of Object.entries(j)) {
    for (const f of ['gained', 'gained_names', 'lost', 'lost_names']) if (!Number.isInteger(v[f]) || v[f] < 0) problems.push(`${k}.${f} must be a whole number`);
  }
  const all = j.all;
  if (all.rows_after !== rows.filter((r) => r.part_d !== null).length) problems.push(`all.rows_after ${all.rows_after} is not the rows with a Part D figure`);
  if (all.rows_before + all.gained - all.lost !== all.rows_after) problems.push(`all: ${all.rows_before} + ${all.gained} - ${all.lost} is not ${all.rows_after}`);
  noProblems(problems, 'part_d_join_changes');
});

// The join outcomes the 2026-11 review asked for (FX-11), on this build's rows. A product NADAC
// no longer lists is skipped; any other change is a regression to look at by hand (decision 12).
// Prescription rows only: an OTC product of the same name is refused on purpose (Part D excludes OTC drugs, pd-05).
const byName = (prefix) => rows.filter((r) => r.name.startsWith(prefix) && !r.otc);
function joinedTo(t, prefix, key, { some = false } = {}) {
  const rs = byName(prefix);
  if (rs.length === 0) {
    t.skip(`no ${prefix} row in this week's NADAC`);
    return;
  }
  const bad = rs.filter((r) => !isObj(r.part_d) || r.part_d.key !== key);
  if (some) assert.ok(bad.length < rs.length, `no ${prefix} row joins ${key}`);
  else assert.deepEqual(bad.map((r) => `${r.ndc} ${r.name} ${JSON.stringify(r.part_d_unmatched)}`), [], `${prefix} rows that do not join ${key}`);
}

test('D05: Ozempic and Wegovy pens join their names; their 2026 tablets are not in the data year', (t) => {
  const pens = byName('OZEMPIC').filter((r) => r.unit === 'ML');
  const tabs = byName('OZEMPIC').filter((r) => r.unit === 'EA');
  if (pens.length === 0) return t.skip('no Ozempic pen in this NADAC week');
  assert.deepEqual(pens.filter((r) => !isObj(r.part_d) || r.part_d.key !== 'Ozempic|Semaglutide').map((r) => r.ndc), []);
  assert.deepEqual(tabs.filter((r) => !isObj(r.part_d_unmatched) || r.part_d_unmatched.code !== 'not_in_data_year').map((r) => r.ndc), []);
  joinedTo(t, 'WEGOVY', 'Wegovy|Semaglutide', { some: true });
});

test('D06: omeprazole DR joins Omeprazole; pantoprazole DR joins Pantoprazole Sodium*', (t) => {
  joinedTo(t, 'OMEPRAZOLE DR', 'Omeprazole|Omeprazole');
  joinedTo(t, 'PANTOPRAZOLE SOD DR 40 MG TAB', 'Pantoprazole Sodium*|Pantoprazole Sodium', { some: true });
});

test('D07: an exact generic name settles a same-named row, but not for submicronized meloxicam capsules', (t) => {
  // Some NDCs have no FDA record, so FDA's nonproprietary name cannot settle the name for them.
  joinedTo(t, 'MELOXICAM 15 MG TABLET', 'Meloxicam|Meloxicam', { some: true });
  const caps = byName('MELOXICAM 10 MG CAPSULE');
  if (caps.length === 0) return t.skip('no meloxicam capsule in this NADAC week');
  assert.deepEqual(caps.filter((r) => r.part_d !== null).map((r) => `${r.ndc} ${r.part_d.key}`), [], 'meloxicam capsules are CMS\'s Meloxicam, Submicronized product');
});

test('D07: the exact generic name does not settle fentanyl vials, zoledronic acid bottles or Solu-Cortef', (t) => {
  // EXACT_GENERIC_EXCEPTIONS in tools/build_drugs.py, reviewed 2026-11-08. The pick was another product
  // or another unit: Teva's 'Fentanyl Citrate' (7.82x; the vials' makers are under 'Fentanyl Citrate/PF'),
  // the 4 mg/5 mL zoledronic concentrate (46.3x; the bottles' makers are under 'Zoledronic Acid/
  // Mannitol-Water'), and a Solu-Cortef row that counts mL where NADAC prices the vial (0.23x-0.49x).
  const rs = rows.filter((r) => !r.otc && /^(FENTANYL [\d,]+ MCG\/[\d.]+ ML VIAL|ZOLEDRONIC ACID 5 MG\/100 ML|SOLU-CORTEF )/.test(r.name));
  if (rs.length === 0) return t.skip('none of these products in this NADAC week');
  assert.deepEqual(rs.filter((r) => r.part_d !== null).map((r) => `${r.ndc} ${r.name} ${r.part_d.key}`), [], 'these NDCs have no Part D figure');
  assert.deepEqual(rs.filter((r) => !isObj(r.part_d_unmatched) || r.part_d_unmatched.code !== 'ambiguous_name').map((r) => `${r.ndc} ${JSON.stringify(r.part_d_unmatched)}`), [], 'they stay ambiguous_name');
});

test('D08, D09, D10: OxyContin, Biktarvy and Humira(CF) join their trade names', (t) => {
  joinedTo(t, 'OXYCONTIN ER', 'Oxycontin|Oxycodone HCl');
  joinedTo(t, 'BIKTARVY', 'Biktarvy|Bictegrav/Emtricit/Tenofov Ala');
  joinedTo(t, 'HUMIRA(CF) 40 MG/0.4 ML SYRINGE', 'Humira(Cf)|Adalimumab', { some: true });
  const myrbetriq = byName('MYRBETRIQ ER');
  if (myrbetriq.length) assert.ok(myrbetriq.every((r) => isObj(r.part_d_unmatched) && r.part_d_unmatched.code === 'mixed_units'), 'Myrbetriq stays withheld: its suspension mixes units');
});

// Decision 91: CMS cuts Brnd_Name and Gnrc_Name at 30 characters (31 with its *). Each join below was
// checked by hand against the raw CMS file: the cut name is the product's name with its last word
// shortened, and the NADAC labelers are among the row's makers.
test('decision 91: a name CMS cut at 30 characters joins the one row it names', (t) => {
  // Some NDCs have no FDA record, so FDA's name cannot settle the generic join for them (some: true).
  joinedTo(t, 'TRIAMTERENE-HYDROCHLOROTHIAZIDE', 'Triamterene-Hydrochlorothiazid|Triamterene/Hydrochlorothiazid', { some: true });
  joinedTo(t, 'TELMISARTAN-HYDROCHLOROTHIAZIDE', 'Telmisartan-Hydrochlorothiazid|Telmisartan/Hydrochlorothiazid', { some: true });
  joinedTo(t, 'CANDESARTAN-HYDROCHLOROTHIAZIDE', 'Candesartan-Hydrochlorothiazid|Candesartan/Hydrochlorothiazid', { some: true });
  joinedTo(t, 'BUTALBITAL-ACETAMINOPHEN-CAFFEINE 50-325-40 MG TABLET', 'Butalbital-Acetaminophen-Caffe|Butalb/Acetaminophen/Caffeine', { some: true });
  // The exact name still wins: a product CMS files under its own full name never takes a cut row.
  const amlo = byName('TELMISARTAN-AMLODIPINE');
  if (amlo.length) assert.ok(amlo.every((r) => !isObj(r.part_d) || r.part_d.key !== 'Telmisartan-Hydrochlorothiazid|Telmisartan/Hydrochlorothiazid'));
});

// ---------------------------------------------------------------------------------------
// D18: the top Part D names by claims, joined or reviewed

// Top-100 Part D names (by 2024 claims) that no NADAC row joins, each with the reviewed reason.
// A new name here fails until someone looks at why and adds it; a name that starts to join fails
// until it is taken off. Reviewed 2026-11-08 against counts.part_d_top and the rows' codes.
const TOP_UNJOINED_REVIEWED = Object.freeze({
  'Furosemide*|Furosemide': 'One * average over tablets (per EA), oral solution and injection (per mL): no unit is 90% of the NDCs joined to it (mixed_units), and the vials are the minority route.',
  'Potassium Chloride*|Potassium Chloride': 'ER tablets have no generic row of their release form (no_generic_name); the rest mix EA and mL (mixed_units). The 2026-11 review (D07) expected it to stay withheld.',
  'Famotidine*|Famotidine': 'Tablets per EA beside suspension and injection per mL, under the 90% unit rule (mixed_units); OTC tablets are not the prescription row. The 2026-11 review (D07) expected it to stay withheld.',
  'Fluticasone Propionate*|Fluticasone Propionate': 'One * average over nasal spray, cream, ointment and inhaler: mixed units and minority routes.',
  'Amoxicillin|Amoxicillin': 'Capsules and tablets per EA beside suspensions per mL, about half each (mixed_units; J14 traced it).',
  'Oxycodone HCl|Oxycodone HCl': 'Tablets per EA beside oral solution per mL (mixed_units).',
  'Azithromycin*|Azithromycin': 'Tablets per EA beside suspension and vials per mL (mixed_units).',
  'Lorazepam*|Lorazepam': 'Tablets per EA beside oral concentrate and injection per mL (mixed_units); the vials are the minority route.',
  'Amoxicillin-Clavulanate Potass|Amoxicillin/Potassium Clav': "NADAC writes AMOX-CLAV and CMS cuts the generic name to 'Amoxicillin/Potassium Clav', so the generic join finds no row (no_generic_name). Not one of the 2026-11 join fixes.",
  'Cephalexin|Cephalexin': 'Capsules and tablets per EA beside suspension per mL (mixed_units).',
  'Diclofenac Sodium*|Diclofenac Sodium': 'One * average over tablets, gel, eye drops and solution: mixed units and routes; DR and ER tablets have no generic row of their release form.',
  'Triamcinolone Acetonide*|Triamcinolone Acetonide': 'One * average over cream and ointment (per GM), injection, paste and spray: mixed units and minority routes.',
  'Ciprofloxacin HCl*|Ciprofloxacin HCl': 'One * average over tablets (per EA) and eye and ear drops (per mL): mixed units and minority routes.',
  'Sulfamethoxazole-Trimethoprim*|Sulfamethoxazole/Trimethoprim': 'Tablets per EA beside suspension per mL (mixed_units).',
  'Ketoconazole*|Ketoconazole': 'One * average over tablets, cream and shampoo: mixed units and minority routes.',
  'Nitrofurantoin Mono-Macro|Nitrofurantoin Monohyd/M-Cryst': "NADAC's NITROFURANTOIN MCR and MONO-MCR capsules find no generic row under CMS's cut name 'Nitrofurantoin Monohyd/M-Cryst' (no_generic_name). Not one of the 2026-11 join fixes.",
  'Ondansetron HCl*|Ondansetron HCl': 'One * average over tablets (per EA), oral solution and injection (per mL): mixed units and the minority route.',
  'Estradiol*|Estradiol': 'One * average over tablets, patches, cream, vaginal ring and injection: mixed units and routes.',
  'Shingrix|Varicella-Zoster Ge/As01b/PF': 'A vaccine: no SHINGRIX NDC is in the NADAC file.',
  'Mupirocin|Mupirocin': "Part D lists Mupirocin and Mupirocin Calcium; NADAC's MUPIROCIN 2% names no salt (ambiguous_salt).",
});

test('counts.part_d_top: the top Part D names by claims and by spending, with what joined them', () => {
  const top = doc.counts.part_d_top;
  assert.ok(isObj(top), 'counts.part_d_top is an object');
  const problems = [];
  const joined = new Map();
  for (const r of rows) if (isObj(r.part_d)) joined.set(r.part_d.key, (joined.get(r.part_d.key) || 0) + 1);
  for (const list of ['by_claims', 'by_spending']) {
    const xs = top[list];
    if (!Array.isArray(xs) || xs.length !== top.n) {
      problems.push(`${list} must hold ${top.n} names`);
      continue;
    }
    const col = list === 'by_claims' ? 1 : 2;
    xs.forEach((x, i) => {
      const [key, claims, spend, nJoined, refused] = x;
      if (!nonEmpty(key) || !key.includes('|')) problems.push(`${list}[${i}]: key ${JSON.stringify(key)}`);
      if (!Number.isInteger(claims) || claims < 0 || typeof spend !== 'number' || spend < 0) problems.push(`${list}[${i}] ${key}: claims and spending must be non-negative numbers`);
      if (i > 0 && xs[i - 1][col] < x[col]) problems.push(`${list} is not sorted at ${i}`);
      if (nJoined !== (joined.get(key) || 0)) problems.push(`${list}[${i}] ${key}: rows_joined ${nJoined}, but ${joined.get(key) || 0} rows point at it`);
      if (nJoined > 0 && !hasOwn(partDNames, key)) problems.push(`${list}[${i}] ${key}: joined but not in part_d_names`);
      if (!isObj(refused) || Object.entries(refused).some(([c, n]) => !PART_D_CODES.includes(c) || !Number.isInteger(n) || n <= 0)) problems.push(`${list}[${i}] ${key}: rows_refused_by_code ${JSON.stringify(refused)}`);
    });
  }
  noProblems(problems, 'counts.part_d_top');
});

test('D18: every top-100 Part D name by claims is joined, or unjoined for a reviewed reason', () => {
  const top = doc.counts.part_d_top.by_claims.slice(0, 100);
  const unjoined = top.filter((x) => x[3] === 0);
  const problems = [];
  for (const [key, claims, , , refused] of unjoined) {
    const why = TOP_UNJOINED_REVIEWED[key];
    if (!nonEmpty(why)) problems.push(`${key} (${claims.toLocaleString('en-US')} claims; refused: ${JSON.stringify(refused)}) is a top-100 Part D name no NADAC row joins: find out why, then add it to TOP_UNJOINED_REVIEWED with the reason`);
  }
  const names = new Set(unjoined.map((x) => x[0]));
  for (const key of Object.keys(TOP_UNJOINED_REVIEWED)) {
    if (!names.has(key)) problems.push(`${key} is in TOP_UNJOINED_REVIEWED but is now joined or out of the top 100: take it off`);
  }
  noProblems(problems, 'top-100 Part D names');
});

const PARTD_TOP = String.raw`
import csv, json, sys
y = sys.argv[2]
rows = [r for r in csv.DictReader(open(sys.argv[1], encoding="utf-8-sig", newline="")) if r["Mftr_Name"] == "Overall"]
def n(s):
    try:
        v = float(s)
    except ValueError:
        return 0.0
    return v if v > 0 else 0.0
key = lambda r: r["Brnd_Name"] + "|" + r["Gnrc_Name"]
out = {}
for col in ("Tot_Clms_" + y, "Tot_Spndng_" + y):
    out[col] = [[key(r), r[col]] for r in sorted(rows, key=lambda r: (-n(r[col]), key(r)))[:int(sys.argv[3])]]
print(json.dumps(out))
`;

function cachedFile(id) {
  if (!existsSync(MANIFEST_URL)) return undefined;
  const m = JSON.parse(readFileSync(MANIFEST_URL, 'utf8'))[id];
  if (!m || !m.file) return undefined;
  const f = fileURLToPath(new URL(`../tools/cache/${m.file}`, import.meta.url));
  return existsSync(f) ? f : undefined;
}
function python() {
  return ['python3', 'python'].find((x) => spawnSync(x, ['-c', 'import sys; assert sys.version_info >= (3, 10)']).status === 0);
}

test("counts.part_d_top is the Part D file's own top names (when the cache is present)", (t) => {
  const csvPath = cachedFile('partd');
  const exe = python();
  if (!csvPath || !exe) return t.skip(csvPath ? 'Python 3.10+ is not on PATH' : 'the Part D CSV is not in tools/cache (the raw cache is never committed)');
  const y = String(sources.partd.data_year);
  const top = doc.counts.part_d_top;
  const out = spawnSync(exe, ['-I', '-c', PARTD_TOP, csvPath, y, String(top.n)], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(out.status, 0, out.stderr);
  const want = JSON.parse(out.stdout);
  assert.deepEqual(top.by_claims.map((x) => [x[0], x[1]]), want[`Tot_Clms_${y}`].map(([k, v]) => [k, Number(v)]));
  assert.deepEqual(top.by_spending.map((x) => [x[0], x[2]]), want[`Tot_Spndng_${y}`].map(([k, v]) => [k, Number(v)]));
});

// ---------------------------------------------------------------------------------------
// FX-05: the per-maker rows of each Part D name

test('part_d_names[k].makers: [maker, claims, average per unit] rows with positive figures, and a count of the rest', () => {
  const problems = [];
  const cols = sources.partd.maker_columns;
  if (!Array.isArray(cols) || cols.length !== 3 || cols[0] !== 'Mftr_Name') problems.push(`sources.partd.maker_columns ${JSON.stringify(cols)} must name the three columns`);
  for (const [key, e] of Object.entries(partDNames)) {
    const at = `part_d_names[${key}]`;
    if (!Array.isArray(e.makers)) {
      problems.push(`${at}: makers must be an array`);
      continue;
    }
    if (!Number.isInteger(e.makers_skipped) || e.makers_skipped < 0) problems.push(`${at}: makers_skipped must be a whole number`);
    for (const m of e.makers) {
      if (!Array.isArray(m) || m.length !== 3 || !nonEmpty(m[0]) || !Number.isInteger(m[1]) || m[1] <= 0 || typeof m[2] !== 'number' || !(m[2] > 0)) {
        problems.push(`${at}: maker row ${JSON.stringify(m)} must be [name, positive claims, positive average]`);
      }
    }
    if (m0Over(e)) problems.push(`${at}: makers' claims add up to more than the name's claims`);
  }
  noProblems(problems, 'part_d_names makers');
});
function m0Over(e) {
  if (!isObj(e.claims)) return false;
  return e.makers.reduce((a, m) => a + m[1], 0) > e.claims.value;
}

const PARTD_MAKERS = String.raw`
import csv, json, sys
y = sys.argv[2]
want = set(json.load(sys.stdin))
out = {}
for r in csv.DictReader(open(sys.argv[1], encoding="utf-8-sig", newline="")):
    k = r["Brnd_Name"] + "|" + r["Gnrc_Name"]
    if k not in want or r["Mftr_Name"] == "Overall":
        continue
    e = out.setdefault(k, {"makers": [], "skipped": 0})
    c, a = r["Tot_Clms_" + y].strip(), r["Avg_Spnd_Per_Dsg_Unt_Wghtd_" + y].strip()
    try:
        ok = float(c) > 0 and float(a) > 0
    except ValueError:
        ok = False
    if ok:
        e["makers"].append([r["Mftr_Name"], c, a])
    else:
        e["skipped"] += 1
print(json.dumps(out))
`;

test("part_d_names[k].makers are the Part D file's maker rows of that name, in file order (when the cache is present)", (t) => {
  const csvPath = cachedFile('partd');
  const exe = python();
  if (!csvPath || !exe) return t.skip(csvPath ? 'Python 3.10+ is not on PATH' : 'the Part D CSV is not in tools/cache (the raw cache is never committed)');
  const out = spawnSync(exe, ['-I', '-c', PARTD_MAKERS, csvPath, String(sources.partd.data_year)], { input: JSON.stringify(Object.keys(partDNames)), encoding: 'utf8', maxBuffer: 1 << 27 });
  assert.equal(out.status, 0, out.stderr);
  const csvMakers = JSON.parse(out.stdout);
  const problems = [];
  for (const [key, e] of Object.entries(partDNames)) {
    const w = csvMakers[key] || { makers: [], skipped: 0 };
    const want = w.makers.map(([m, c, a]) => [m, Number(c), Number(a)]);
    if (JSON.stringify(e.makers) !== JSON.stringify(want)) problems.push(`${key}: makers ${JSON.stringify(e.makers).slice(0, 200)}, the CSV gives ${JSON.stringify(want).slice(0, 200)}`);
    if (e.makers_skipped !== w.skipped) problems.push(`${key}: makers_skipped ${e.makers_skipped}, the CSV gives ${w.skipped}`);
  }
  noProblems(problems, 'makers vs the Part D CSV');
});

// ---------------------------------------------------------------------------------------
// FX-04: the weekly NADAC history of every NDC

test('nadac_history: every row, its lowest and highest filed weekly values around the current one, from its first week', () => {
  const h = sources.nadac.history;
  assert.ok(isObj(h) && Array.isArray(h.weeks) && h.weeks.length > 0, 'sources.nadac.history.weeks');
  assert.deepEqual(h.weeks, [...h.weeks].sort(), 'weeks are sorted');
  assert.equal(h.weeks.length, sources.nadac.weeks_in_file, 'one entry per weekly file');
  assert.equal(h.weeks[h.weeks.length - 1], sources.nadac.as_of_date, 'the last week is the file the rows are from');
  const problems = [];
  for (const r of rows) {
    const at = `row ${r.ndc}`;
    const x = r.nadac_history;
    if (!isObj(x)) {
      problems.push(`${at}: no nadac_history (every row is in the newest week of the yearly file)`);
      continue;
    }
    problems.push(...keyProblems(x, ['from', 'low', 'high'], ['series', 'weekly'], `${at} nadac_history`));
    if (!isObj(x.low) || !isObj(x.high)) continue;
    if (!h.weeks.includes(x.from) || x.from > x.low.as_of_date || x.from > x.high.as_of_date) problems.push(`${at}: from ${x.from} must be a week no later than low and high`);
    if (!(x.low.value <= r.nadac.value && r.nadac.value <= x.high.value)) problems.push(`${at}: current ${r.nadac.value} is not between low ${x.low.value} and high ${x.high.value}`);
    if (hasOwn(x, 'series')) {
      const s = x.series;
      let ok = Array.isArray(s) && s.length > 0;
      for (let i = 0; ok && i < s.length; i++) {
        const [a, b, v] = s[i];
        ok = Number.isInteger(a) && Number.isInteger(b) && a <= b && b < h.weeks.length && v > 0 && (i === 0 || (a > s[i - 1][1] && !(a === s[i - 1][1] + 1 && v === s[i - 1][2])));
      }
      if (!ok) {
        problems.push(`${at}: series ${JSON.stringify(s).slice(0, 120)} must be sorted, separate runs [first, last, value]`);
        continue;
      }
      const vals = s.map((q) => q[2]);
      if (Math.min(...vals) !== x.low.value || Math.max(...vals) !== x.high.value) problems.push(`${at}: series runs from ${Math.min(...vals)} to ${Math.max(...vals)}, low/high say ${x.low.value}/${x.high.value}`);
      if (h.weeks[s[0][0]] !== x.from) problems.push(`${at}: series starts ${h.weeks[s[0][0]]}, from is ${x.from}`);
      const last = s[s.length - 1];
      if (last[1] !== h.weeks.length - 1 || last[2] !== r.nadac.value) problems.push(`${at}: series must end in the newest week at the current value`);
      if (h.weeks[s.find((q) => q[2] === x.low.value)[0]] !== x.low.as_of_date) problems.push(`${at}: low's week is not the first week at that value`);
      if (h.weeks[s.find((q) => q[2] === x.high.value)[0]] !== x.high.as_of_date) problems.push(`${at}: high's week is not the first week at that value`);
    }
  }
  noProblems(problems, 'nadac_history');
});

test('nadac_history.series is on every row of a product whose lower median could move series_from times, and no other', () => {
  const k = sources.nadac.history.series_from;
  const products = new Map();
  for (const r of rows) {
    if (!products.has(r.name)) products.set(r.name, []);
    products.get(r.name).push(r);
  }
  const problems = [];
  for (const [name, rs] of products) {
    const hs = rs.filter((r) => isObj(r.nadac_history));
    const need = hs.length >= 2 && Math.max(...hs.map((r) => r.nadac_history.high.value)) >= k * Math.min(...hs.map((r) => r.nadac_history.low.value)) - 1e-9;
    for (const r of hs) if (hasOwn(r.nadac_history, 'series') !== need) problems.push(`${name} ${r.ndc}: series ${need ? 'missing' : 'not needed'}`);
  }
  noProblems(problems, 'nadac_history.series');
});

const NADAC_HISTORY = String.raw`
import csv, json, sys
want = set(json.load(sys.stdin))
out = {}
for r in csv.DictReader(open(sys.argv[1], encoding="utf-8-sig", newline="")):
    n = r["NDC"].strip()
    if n not in want:
        continue
    m, d, y = r["As of Date"].strip().split("/")
    week = f"{y}-{int(m):02d}-{int(d):02d}"
    m, d, y = r["Effective Date"].strip().split("/")
    eff = f"{y}-{int(m):02d}-{int(d):02d}"
    known = out.setdefault(n, {}).get(week)
    if known is None or eff > known[0]:
        out[n][week] = [eff, r["NADAC Per Unit"].strip(), r["Pricing Unit"].strip()]
print(json.dumps(out))
`;

test('nadac_history is the yearly NADAC file, week by week, for a sample of rows (when the cache is present)', (t) => {
  const csvPath = cachedFile('nadac');
  const exe = python();
  if (!csvPath || !exe) return t.skip(csvPath ? 'Python 3.10+ is not on PATH' : 'the NADAC CSV is not in tools/cache (the raw cache is never committed)');
  // Every 97th row, plus every row that carries a series.
  const sample = rows.filter((r, i) => i % 97 === 0 || hasOwn(r.nadac_history || {}, 'series'));
  const out = spawnSync(exe, ['-I', '-c', NADAC_HISTORY, csvPath], { input: JSON.stringify(sample.map((r) => r.ndc)), encoding: 'utf8', maxBuffer: 1 << 27 });
  assert.equal(out.status, 0, out.stderr);
  const weeksOf = JSON.parse(out.stdout);
  const idx = new Map(sources.nadac.history.weeks.map((w, i) => [w, i]));
  const problems = [];
  for (const r of sample) {
    const pts = Object.entries(weeksOf[r.ndc] || {}).sort(([a], [b]) => (a < b ? -1 : 1))
      .filter(([, [, v, u]]) => u === r.unit && Number(v) > 0).map(([w, [eff, v]]) => ({ w, eff, v: Number(v) }));
    if (pts.length === 0) {
      problems.push(`${r.ndc}: no weekly value in the CSV`);
      continue;
    }
    const lo = pts.reduce((a, p) => (p.v < a.v ? p : a));
    const hi = pts.reduce((a, p) => (p.v > a.v ? p : a));
    const x = r.nadac_history;
    const got = [x.from, x.low.value, x.low.as_of_date, x.low.effective_date, x.high.value, x.high.as_of_date, x.high.effective_date];
    const want = [pts[0].w, lo.v, lo.w, lo.eff, hi.v, hi.w, hi.eff];
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${r.ndc}: ${JSON.stringify(got)}, the CSV gives ${JSON.stringify(want)}`);
    if (hasOwn(x, 'series')) {
      const runs = [];
      for (const p of pts) {
        const i = idx.get(p.w);
        const q = runs[runs.length - 1];
        if (q && q[1] === i - 1 && q[2] === p.v) q[1] = i;
        else runs.push([i, i, p.v]);
      }
      if (JSON.stringify(runs) !== JSON.stringify(x.series)) problems.push(`${r.ndc}: series differs from the CSV's weeks`);
    }
  }
  noProblems(problems, 'nadac_history vs the yearly NADAC CSV');
});

// ---------------------------------------------------------------------------------------
// N5 (decision 95): price over time. Every weekly file of this year, and the same-year NADAC.

test('nadac_history.weekly: every row, sorted runs of the weekly files from its first week to the newest, matching low, high and today', () => {
  const h = sources.nadac.history;
  assert.deepEqual(h.weekly_columns, ['first week index', 'last week index', 'NADAC per unit', 'effective date']);
  const problems = [];
  for (const r of rows) {
    const x = r.nadac_history;
    const at = `row ${r.ndc}`;
    if (!isObj(x)) continue;
    const w = x.weekly;
    if (!Array.isArray(w) || w.length === 0) {
      problems.push(`${at}: no nadac_history.weekly`);
      continue;
    }
    let ok = true;
    for (let i = 0; ok && i < w.length; i++) {
      const [a, b, v, eff] = w[i];
      ok = w[i].length === 4 && Number.isInteger(a) && Number.isInteger(b) && a <= b && b < h.weeks.length && typeof v === 'number' && v > 0 && isIsoDate(eff)
        && (i === 0 || (a > w[i - 1][1] && !(a === w[i - 1][1] + 1 && v === w[i - 1][2] && eff === w[i - 1][3])));
    }
    if (!ok) {
      problems.push(`${at}: weekly ${JSON.stringify(w).slice(0, 120)} must be sorted, separate runs [first, last, value, effective date]`);
      continue;
    }
    const vals = w.map((q) => q[2]);
    if (Math.min(...vals) !== x.low.value || Math.max(...vals) !== x.high.value) problems.push(`${at}: weekly runs from ${Math.min(...vals)} to ${Math.max(...vals)}, low/high say ${x.low.value}/${x.high.value}`);
    if (h.weeks[w[0][0]] !== x.from) problems.push(`${at}: weekly starts ${h.weeks[w[0][0]]}, from is ${x.from}`);
    const last = w[w.length - 1];
    if (last[1] !== h.weeks.length - 1 || last[2] !== r.nadac.value || last[3] !== r.nadac.effective_date) problems.push(`${at}: weekly must end in the newest week at today's value and effective date`);
    const lo = w.find((q) => q[2] === x.low.value);
    const hi = w.find((q) => q[2] === x.high.value);
    if (h.weeks[lo[0]] !== x.low.as_of_date || lo[3] !== x.low.effective_date) problems.push(`${at}: low is not the first week at that value`);
    if (h.weeks[hi[0]] !== x.high.as_of_date || hi[3] !== x.high.effective_date) problems.push(`${at}: high is not the first week at that value`);
    for (const q of w) if (q[3] > h.weeks[q[0]] && q[3] > sources.nadac.as_of_date) problems.push(`${at}: effective date ${q[3]} after the newest file`);
  }
  noProblems(problems, 'nadac_history.weekly');
});

test("sources.nadac_same_year: NADAC's own file of Part D's data year, every week of that year, its mid-year week and the stand-in measure", () => {
  const s = sources.nadac_same_year;
  const pdYear = Number(sources.partd.period.slice(0, 4));
  assert.equal(s.data_year, pdYear, "the year of Part D's data");
  assert.ok(Number.isInteger(s.weeks_in_file) && s.weeks_in_file >= 52 && s.weeks_in_file <= 53, `${s.weeks_in_file} weekly files`);
  for (const k of ['first_week', 'last_week', 'mid_year_week']) assert.ok(isIsoDate(s[k]) && s[k].startsWith(`${pdYear}-`), `${k} ${s[k]} is a date of ${pdYear}`);
  assert.ok(s.first_week <= s.mid_year_week && s.mid_year_week <= s.last_week);
  assert.equal(s.last_week, s.as_of_date, "the file's newest week is its as-of date");
  assert.ok(s.mid_year_week >= `${pdYear}-07-01` && s.mid_year_week <= `${pdYear}-07-07`, 'the first weekly file on or after 1 July');
  assert.ok(Number.isInteger(s.ndcs_in_mid_year_week) && s.ndcs_in_mid_year_week > 0);
  assert.deepEqual(Object.keys(s.stand_in), ['ndcs', 'median_pct', 'p90_pct']);
  assert.ok(Number.isInteger(s.stand_in.ndcs) && s.stand_in.ndcs > 0 && s.stand_in.ndcs <= s.ndcs_in_mid_year_week);
  assert.ok(s.stand_in.median_pct >= 0 && s.stand_in.median_pct <= s.stand_in.p90_pct, `median ${s.stand_in.median_pct}% p90 ${s.stand_in.p90_pct}%`);
  for (const k of ['median_pct', 'p90_pct']) assert.equal(Math.round(s.stand_in[k] * 10) / 10, s.stand_in[k], `${k} has one decimal`);
  const withIt = rows.filter((r) => hasOwn(r, 'nadac_same_year'));
  assert.ok(withIt.length > 0 && withIt.length <= s.ndcs_in_mid_year_week);
  const problems = [];
  for (const r of withIt) {
    const y = r.nadac_same_year;
    if (y.effective_date > s.mid_year_week) problems.push(`row ${r.ndc}: effective ${y.effective_date} after the mid-year week`);
    if (y.reason !== `Read from NADAC's ${pdYear} file: this NDC's NADAC in its weekly file of ${s.mid_year_week}, dollars per ${r.unit}.`) problems.push(`row ${r.ndc}: reason ${y.reason}`);
  }
  noProblems(problems, 'nadac_same_year');
});

// ---------------------------------------------------------------------------------------
// FX-09: FDA's proprietary names, with the nonproprietary names FDA lists under each

test('fda_names: upper-case FDA proprietary names, each with the distinct nonproprietary names FDA gives it', () => {
  const t = doc.fda_names;
  assert.ok(isObj(t) && Object.keys(t).length > 0, 'fda_names is a non-empty object');
  const keys = Object.keys(t);
  assert.deepEqual(keys, [...keys].sort(), 'fda_names is sorted by name');
  const problems = [];
  for (const [k, v] of Object.entries(t)) {
    if (k !== k.toUpperCase() || k !== k.split(/\s+/).join(' ').trim() || k === '') problems.push(`${JSON.stringify(k)}: not an upper-case, single-spaced name`);
    if (!Array.isArray(v) || v.length === 0 || v.some((g) => !nonEmpty(g) || g.toUpperCase() === k) || JSON.stringify(v) !== JSON.stringify([...new Set(v)].sort())) {
      problems.push(`${k}: ${JSON.stringify(v)} must be sorted distinct nonproprietary names other than the name itself`);
    }
  }
  noProblems(problems, 'fda_names');
});

const FDA_NAMES = String.raw`
import json, sys, zipfile
from collections import Counter, defaultdict
with zipfile.ZipFile(sys.argv[1]) as z:
    lines = z.read("product.txt").decode("cp1252").split("\r\n")
head = lines[0].split("\t")
spell, names = defaultdict(Counter), defaultdict(set)
for line in lines[1:]:
    if not line:
        continue
    p = dict(zip(head, line.split("\t")))
    if p["PRODUCTTYPENAME"].strip() != "HUMAN PRESCRIPTION DRUG":
        continue
    b = " ".join(p["PROPRIETARYNAME"].split()).upper()
    g = " ".join(p["NONPROPRIETARYNAME"].split())
    if b and g and b != g.upper():
        spell[g.upper()][g] += 1
        names[b].add(g.upper())
best = {g: sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] for g, c in spell.items()}
print(json.dumps({b: sorted(best[g] for g in gs) for b, gs in sorted(names.items())}))
`;

test("fda_names is FDA's product file: prescription products whose proprietary name is not their nonproprietary name (when the cache is present)", (t) => {
  const exe = python();
  if (!existsSync(FDA_ZIP) || !exe) return t.skip(exe ? 'tools/cache/ndctext.zip not present (the raw cache is never committed)' : 'Python 3.10+ is not on PATH');
  const out = spawnSync(exe, ['-I', '-c', FDA_NAMES, fileURLToPath(FDA_ZIP)], { encoding: 'utf8', maxBuffer: 1 << 27 });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(doc.fda_names, JSON.parse(out.stdout));
});


// ---------------------------------------------------------------------------------------
// identity.pharm_classes (docs/ARCHITECTURE.md, "Phase 2": the class pages use its [EPC] entries)

test('counts.identity_with_pharm_classes and counts.epc_classes are present; ambiguous classes are a whole number within identity_matched', () => {
  const c = doc.counts;
  for (const k of ['identity_with_pharm_classes', 'epc_classes', 'identity_pharm_classes_ambiguous']) {
    assert.ok(Number.isInteger(c[k]) && c[k] >= 0, `counts.${k} is a whole number`);
  }
  assert.ok(c.identity_with_pharm_classes + c.identity_pharm_classes_ambiguous <= c.identity_matched, 'rows with classes, plus ambiguous ones, are rows with an identity');
  // Values are checked against the rows in "counts that are simple counts ..." above. Floors, so a
  // build that silently lost the field fails: FDA NDC Directory file of this build, 24,902 of
  // 27,083 identity rows, 329 distinct [EPC] classes.
  assert.ok(c.identity_with_pharm_classes >= 0.8 * c.identity_matched, `only ${c.identity_with_pharm_classes} of ${c.identity_matched} identity rows carry pharm_classes`);
  assert.ok(c.epc_classes >= 250, `only ${c.epc_classes} distinct [EPC] classes`);
});

test('identity.pharm_classes spot checks (FDA NDC Directory product.txt, PHARM_CLASSES, file of this build)', (t) => {
  const byNdc = new Map(rows.map((r) => [r.ndc, r]));
  const classes = (ndc) => {
    const r = byNdc.get(ndc);
    assert.ok(r && isObj(r.identity), `row ${ndc} has an FDA identity`);
    return r.identity.pharm_classes;
  };
  // An NDC can leave NADAC in any week. Each is checked while it is here, and at least one must be.
  let checked = 0;
  const pinned = (ndc, want) => {
    if (!byNdc.has(ndc)) {
      t.diagnostic(`${ndc} has left the data, so its check did not run`);
      return;
    }
    assert.deepEqual(classes(ndc), want);
    checked += 1;
  };
  // The contract's example: ELIQUIS 5 MG TABLET, 0003-0894-21, "Factor Xa Inhibitor [EPC], Factor Xa Inhibitors [MoA]".
  pinned('00003089421', ['Factor Xa Inhibitor [EPC]', 'Factor Xa Inhibitors [MoA]']);
  // The showcase product: ARIPIPRAZOLE 10 MG TABLET, 0904-7368-06, "Atypical Antipsychotic [EPC]".
  pinned('00904736806', ['Atypical Antipsychotic [EPC]']);
  // A class name holding ", " stays one entry: IBUPROFEN 800 MG TABLET, 0904-5855-40,
  // "Anti-Inflammatory Agents, Non-Steroidal [CS], Cyclooxygenase Inhibitors [MoA], Nonsteroidal Anti-inflammatory Drug [EPC]".
  pinned('00904585540', ['Anti-Inflammatory Agents, Non-Steroidal [CS]', 'Cyclooxygenase Inhibitors [MoA]', 'Nonsteroidal Anti-inflammatory Drug [EPC]']);
  // FDA repeats an entry once per active ingredient; each is kept once, in FDA's order:
  // DEXTROAMPH-AMPHET ER 50 MG CAP, 57664-953-88, "Central Nervous System Stimulant [EPC]" x4, "Central Nervous System Stimulation [PE]" x4.
  pinned('57664095388', ['Central Nervous System Stimulant [EPC]', 'Central Nervous System Stimulation [PE]']);
  assert.ok(checked >= 1, 'at least one pinned NDC is still in the data; pin others');
  // No row without an FDA identity carries classes (they belong to the identity object).
  assert.ok(rows.every((r) => !hasOwn(r, 'pharm_classes')), 'pharm_classes is only ever inside identity');
});

// Independent of tools/build_drugs.py: reads FDA's product.txt and package.txt (standard library,
// python -I) and prints, for each FDA package NDC given on stdin, the PHARM_CLASSES strings of the
// product records package.txt lists it under.
const FDA_PHARM = String.raw`
import json, sys, zipfile
want = set(json.loads(sys.stdin.read()))
def table(z, name):
    lines = z.read(name).decode("cp1252").split("\r\n")
    head = lines[0].split("\t")
    return [dict(zip(head, l.split("\t"))) for l in lines[1:] if l]
with zipfile.ZipFile(sys.argv[1]) as z:
    products = {p["PRODUCTID"]: p["PHARM_CLASSES"] for p in table(z, "product.txt")}
    out = {}
    for p in table(z, "package.txt"):
        code = p["NDCPACKAGECODE"].strip()
        if code in want and p["PRODUCTID"] in products:
            out.setdefault(code, []).append(products[p["PRODUCTID"]])
print(json.dumps(out))
`;

test("identity.pharm_classes is FDA's PHARM_CLASSES for the row's product, split into entries, or left out when FDA gives none (when the cache is present)", (t) => {
  if (!existsSync(FDA_ZIP)) {
    t.skip('tools/cache/ndctext.zip not present (the raw cache is never committed)');
    return;
  }
  const exe = ['python3', 'python'].find((x) => spawnSync(x, ['-c', 'import sys; assert sys.version_info >= (3, 10)']).status === 0);
  if (!exe) {
    t.skip('Python 3.10+ is not on PATH');
    return;
  }
  const want = rows.filter((r) => isObj(r.identity));
  const out = spawnSync(exe, ['-I', '-c', FDA_PHARM, fileURLToPath(FDA_ZIP)], {
    input: JSON.stringify(want.map((r) => r.identity.package_ndc)),
    encoding: 'utf8',
    maxBuffer: 1 << 27,
  });
  assert.equal(out.status, 0, out.stderr);
  const fda = JSON.parse(out.stdout.trim().split('\n').pop());
  // FDA joins entries with ", "; a ", " inside a class name ("Anti-Inflammatory Agents,
  // Non-Steroidal [CS]") is not a boundary, since every entry ends with its bracketed type.
  const entries = (s) => [...new Set(s.split(/ +/).join(' ').trim().split(/(?<=\]), /).filter(Boolean))];
  const problems = [];
  for (const r of want) {
    const raw = fda[r.identity.package_ndc];
    if (!raw) {
      problems.push(`${r.ndc}: package ${r.identity.package_ndc} not found in package.txt`);
      continue;
    }
    const lists = [...new Set(raw.map((s) => JSON.stringify(entries(s))))];
    const pc = r.identity.pharm_classes;
    if (lists.length !== 1) {
      if (pc !== undefined) problems.push(`${r.ndc}: FDA lists the package under products with different PHARM_CLASSES, but the row carries ${JSON.stringify(pc)}`);
      continue;
    }
    const expected = JSON.parse(lists[0]);
    if (expected.length === 0) {
      if (hasOwn(r.identity, 'pharm_classes')) problems.push(`${r.ndc}: FDA gives no PHARM_CLASSES, but the row carries ${JSON.stringify(pc)}`);
    } else if (JSON.stringify(pc) !== JSON.stringify(expected)) {
      problems.push(`${r.ndc} (${r.name}): pharm_classes ${JSON.stringify(pc)}, FDA's PHARM_CLASSES gives ${JSON.stringify(expected)}`);
    }
  }
  noProblems(problems, 'identity.pharm_classes vs product.txt');
});
