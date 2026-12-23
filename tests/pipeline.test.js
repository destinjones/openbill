// The data pipeline against tiny files (tests/fixtures/pipeline/): which week, quarter and year are
// chosen, each refusal, each exit code, what a malformed new file leaves behind, and the refresh
// checks. Python runs it (python -I, standard library only) with a temporary cache and a stubbed
// network, so nothing is downloaded and tools/cache/ is never touched.
//
// Every assertion here exists to fail when a rule in tools/*.py breaks. Run
// `node tools/mutate_pipeline.mjs` to see each one do so (docs/DECISIONS.md, decision 55).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const TOOLS = path.resolve(fileURLToPath(new URL('../tools/', import.meta.url)));
const FIXTURES = path.resolve(fileURLToPath(new URL('./fixtures/pipeline/', import.meta.url)));

function python() {
  for (const exe of ['python', 'python3']) {
    const r = spawnSync(exe, ['-I', '-c', 'import sys; print(sys.version_info[:2] >= (3, 10))'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === 'True') return exe;
  }
  return null;
}

const exe = python();
let o;

before(() => {
  if (!exe) return;
  const r = spawnSync(exe, ['-I', path.join(FIXTURES, 'harness.py'), TOOLS, FIXTURES], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, PYTHONIOENCODING: 'utf-8', OPENBILL_SAMPLES: '', OPENBILL_JOIN_DUMP: '' } });
  assert.equal(r.status, 0, `the harness stopped:\n${r.stderr}`);
  o = JSON.parse(r.stdout.trim().split('\n').pop());
});

const pipelineTest = (name, fn) =>
  test(name, (t) => {
    if (!exe) {
      t.skip('Python 3.10+ is not on PATH');
      return;
    }
    fn();
  });

const NO_NETWORK = /NOT REFRESHED/;

// ---------------------------------------------------------------- choosing the newest

pipelineTest('NADAC: the newest year of the weekly dataset, never the other NADAC datasets', () => {
  assert.equal(o.nadac_year_title, 'NADAC (National Average Drug Acquisition Cost) 2026');
  assert.equal(o.nadac_retitled_year, 2027, 'a retitled next year is still found: "NADAC" and a year');
  assert.match(o.nadac_two_for_a_year, /more than one NADAC dataset for 2026/);
  assert.equal(o.nadac_lookalike_titles, 'NADAC (National Average Drug Acquisition Cost) 2026', 'not "NADAC Comparison 2026" or "First Time NADAC Rates 2026"');
});

pipelineTest('build_drugs: only the newest week of the stacked CSV', () => {
  assert.deepEqual(o.read_nadac, { latest: '2026-10-14', weeks: 2, rows: 7, weeks_kept: ['10/14/2026'] });
  assert.equal(o.built.eliquis, 5.52114, 'the 10/14 price, not the 10/07 one');
  assert.equal(o.built.as_of, '2026-10-14');
});

pipelineTest('Part B: the newest complete quarter that has already started', () => {
  assert.deepEqual(o.asp_live.quarter, [2026, 10], 'not July 2026');
  assert.equal(o.asp_live.period, '2026-10-01/2026-12-31');
  assert.deepEqual(o.asp_on_first_day.quarter, [2026, 10], 'a quarter counts from its first day');
  assert.deepEqual(o.asp_day_before.quarter, [2026, 7], 'and not the day before');
  // A future quarter is not adopted early (INFRA-09), and what was seen is printed.
  assert.deepEqual(o.asp_future_posted.quarter, [2026, 10]);
  assert.match(o.asp_future_posted.said, /2027-01 crosswalk and limits posted, not used/);
  assert.deepEqual(o.asp_future_started.quarter, [2027, 1]);
  assert.match(o.asp_all_future.error, /every complete quarter .* starts after 2026-12-20/);
  assert.match(o.asp_no_quarter.error, /no quarter .* has both/);
});

pipelineTest('Part B: missing or renamed files fail loudly, within a short grace window (INFRA-05)', () => {
  // C: the limits are posted and the crosswalk is not. Fine before the quarter starts; then a warning; then a failure.
  assert.deepEqual(o.asp_half_posted.quarter, [2026, 10]);
  assert.match(o.asp_half_posted.said, /2027-01 limits posted, not used/);
  assert.deepEqual(o.asp_half_posted_in_grace.quarter, [2026, 10]);
  assert.match(o.asp_half_posted_in_grace.warned, /ended 2026-12-31/);
  assert.match(o.asp_half_posted_past_grace.error, /ended 2026-12-31, 11 days before 2027-01-11/);
  assert.deepEqual(o.asp_nothing_new_in_grace.quarter, [2026, 10]);
  assert.match(o.asp_nothing_new_past_grace.error, /not posted, or are not named as this script expects/);
  // D, E: a newer quarter's file under a new name stops the run however early it is seen.
  assert.match(o.asp_limits_renamed.error, /may have renamed them.*January 2027 Part B Payment Limits/);
  assert.match(o.asp_crosswalk_renamed.error, /may have renamed them.*January 2027 HCPCS-NDC Crosswalk/);
  // Another file for a newer quarter is not a rename.
  assert.deepEqual(o.asp_noc_only.quarter, [2026, 10]);
  // Nor is an unmatched link for a quarter whose files are both already found, or for an older one.
  assert.deepEqual(o.asp_renamed_but_complete.quarter, [2026, 10]);
  assert.deepEqual(o.asp_renamed_older.quarter, [2026, 10]);
});

pipelineTest('Part D: the newest period; a look-alike dataset for a newer period is a failure (INFRA-05)', () => {
  assert.deepEqual(o.partd_newest, { period: '2024-01-01/2024-12-31', year: 2024, file: 'DSD_PTD_RY26_P04_V10_DY24_BGM.csv' }, 'not 2023, and not the Quarterly, Prescribers, Part B or Medicaid datasets dated 2025 or 2026');
  assert.equal(o.partd_next_year.year, 2025, 'the next year under the same title is simply taken');
  assert.match(o.partd_retitled.error, /newer dataset with a different title.*Medicare Part D Drug Spending : 2025-01-01/);
  assert.match(o.partd_nothing.error, /no CSV distribution/);
  assert.match(o.partd_late_warning, /WARNING: .*ended 2024-12-31, 915 days ago/);
});

// ---------------------------------------------------------------- what the build keeps

pipelineTest('build_drugs: a zero or blank price, a bad unit, a bad NDC and a blank name are rejected, never written', () => {
  assert.deepEqual(o.rejects.kept, ['00003089421']);
  assert.deepEqual(o.rejects.reasons, [
    'NADAC per unit is not a positive number: \'\'',
    'NADAC per unit is not a positive number: \'0.00000\'',
    'NDC is not 11 digits: \'1234\'',
    'empty NDC description',
    'unknown pricing unit \'UN\'',
  ]);
  assert.deepEqual(o.positive, ['None', 'None', 'None', 'None', 'None', '0.01451', '1234.5']);
});

// Code 4 only (stage 2 review F-A): CMS's methodology says code 2 is not currently used, and the
// "within 2%, carried forward" meaning was removed from 2024-04-17 (facts nadac-17, nadac-18,
// nadac-19), so the code-2 row 90000000022 is no longer counted as carried forward.
pipelineTest('build_drugs: explanation code 4 is carried forward, and only it', () => {
  assert.deepEqual(o.carried, { '90000000041': true, '90000000022': false, '90000000033': false, '00003089421': false });
  assert.deepEqual(o.explanation_codes, ['1', '5']);
  assert.equal(o.built.carried, 1);
});

pipelineTest('build_drugs: records carry full provenance; figures come from the right file, column and join', () => {
  assert.deepEqual(o.build_ok_exit.code, 0, o.build_ok_exit.err);
  // Schema /4 (decision 57): /3 plus row.mfp, mfp_without_nadac and medicaid_dispensing_fees; the
  // stage 2 data work, in the same bump, adds the fda_names table before the rows (FX-09). Schema /5
  // (decision 92) adds part_d_totals after it, before the rows.
  assert.equal(o.built.schema, 'openbill.drugs/5');
  assert.deepEqual(o.built.keys, ['schema', 'sources', 'counts', 'part_d_names', 'part_b_codes', 'mfp_without_nadac', 'medicaid_dispensing_fees', 'fda_names', 'part_d_totals', 'rows']);
  assert.equal(o.built.rows, 7);
  assert.equal(o.built.weeks, 2);
  assert.equal(o.built.eliquis_state, 'filed');
  assert.equal(o.built.eliquis_file, 'nadac-national-average-drug-acquisition-cost-20261014.csv');
  assert.equal(o.built.eliquis_identity, 'ELIQUIS');
  assert.equal(o.built.eliquis_join.key, 'Eliquis|Apixaban');
  assert.equal(o.built.part_d_avg, 9.6370356894, 'the 2024 column, not 2023');
  assert.equal(o.built.part_d_period, '2024-01-01/2024-12-31');
  assert.equal(o.built.ondansetron_hcpcs, 'J2405');
  assert.equal(o.built.ondansetron_units, 100);
  assert.equal(o.built.j2405, 0.084);
  assert.equal(o.built.rejected, 0);
  assert.equal(o.build_deterministic, true, 'the same cache rebuilds the same bytes');
  const r = o.nadac_record;
  assert.deepEqual(
    { value: r.value, kind: r.kind, state: r.state, file: r.source_file, effective: r.effective_date, retrieved: r.retrieved_date, asOf: r.as_of_date, per: r.per },
    { value: 5.52114, kind: 'usd', state: 'filed', file: 'f.csv', effective: '2026-09-23', retrieved: '2026-10-17', asOf: '2026-10-14', per: 'EA' },
  );
  assert.deepEqual(o.generic_record, { value: 0.02792, state: 'filed', effective_date: '2026-09-16', per: 'EA' });
});

pipelineTest('build_drugs: the weekly history, the join\'s own reasons, the makers, FDA\'s names and the top names (stage 2)', () => {
  const s = o.built_stage2;
  // FX-04: nadac.csv has ELIQUIS at 5.00000 in the 10/07 file (effective 09/16) and 5.52114 in the 10/14 file.
  assert.deepEqual(s.history_weeks, ['2026-10-07', '2026-10-14']);
  assert.equal(s.rows_with_history, 7, 'every row is in the newest week, so every row has a history');
  assert.deepEqual(s.eliquis_history, {
    from: '2026-10-07',
    low: [5, '2026-10-07', '2026-09-16', 'EA', 'filed', 'nadac-national-average-drug-acquisition-cost-20261014.csv'],
    high: [5.52114, '2026-10-14', '2026-09-23', 'EA'],
    series: false,
  });
  // FX-05: partd.csv's one maker row under Eliquis, as [maker, claims, average per unit].
  assert.deepEqual(s.eliquis_makers, [[['BMS Primarycare', 23500000, 9.6370356894]], 0]);
  assert.deepEqual(s.maker_columns, ['Mftr_Name', 'Tot_Clms_2024', 'Avg_Spnd_Per_Dsg_Unt_Wghtd_2024']);
  // FX-11: every row with no Part D figure says why; Ondansetron has no row in partd.csv at all.
  assert.deepEqual(s.part_d_unmatched, {
    '90000000033': { code: 'no_brand_name' },
    '90000000041': { code: 'no_generic_name' },
    '90000000022': { code: 'no_generic_name' },
    '00409000925': { code: 'no_generic_name' },
  });
  assert.deepEqual(s.part_d_unmatched_on_joined, []);
  assert.deepEqual(s.part_b_unmatched, {
    '00003089421': 'not_in_crosswalk', '90000000033': 'not_in_crosswalk', '90000000041': 'not_in_crosswalk', '90000000022': 'not_in_crosswalk',
    '00002821501': null, '00378718505': 'not_in_crosswalk', '00409000925': null,
  });
  // FX-09: product.txt's prescription records whose proprietary name differs from the nonproprietary
  // one (Metformin Hydrochloride and Ondansetron do not; Humulin R is an OTC record).
  assert.deepEqual(s.fda_names, { ELIQUIS: ['apixaban'] });
  assert.deepEqual(s.join_change_keys, ['unit_count_in_data_year', 'rx_forms_by_substance', 'exact_generic_name', 'trade_name_release_marker',
    'trade_name_substance_prefix', 'presentation_words', 'otc_needs_fda_record', 'cut_name', 'all']);
  assert.deepEqual(s.join_changes, { gained: 0, gained_names: 0, lost: 0, lost_names: 0, rows_before: 3, rows_after: 3 });
  // D18: partd.csv's Overall rows by 2024 claims, each joined by one fixture row.
  assert.deepEqual(s.top_by_claims, [
    ['Eliquis|Apixaban', 23500000, 21000000000, 1, {}],
    ['Metformin HCl|Metformin HCl', 23000000, 190000000, 1, {}],
    ['Humulin R|Insulin Regular, Human', 207421, 50000000, 1, {}],
  ]);
});

pipelineTest('build_drugs: part_d_totals holds the exact FDA prescription names, as filed, with five years at most (decision 92)', () => {
  const t = o.built_totals;
  // partd.csv's Overall rows: Eliquis is FDA's ELIQUIS; Metformin HCl is not FDA's 'Metformin
  // Hydrochloride' letter for letter; Humulin R is an OTC record. Only Eliquis has a total.
  assert.deepEqual(t.keys, ['Eliquis']);
  assert.deepEqual(t.eliquis, { spending: 21000000000, claims: 23500000, beneficiaries: 4200000, per_claim: 893.6, per_beneficiary: 5000 });
  assert.deepEqual(t.eliquis_per, { spending: null, claims: 'claim', beneficiaries: 'beneficiary', per_claim: 'claim', per_beneficiary: 'beneficiary' });
  assert.deepEqual(t.eliquis_years, [[2023, 18273451967, 21195452, 3927848], [2024, 21000000000, 23500000, 4200000]], 'every data year in the file, oldest first');
  assert.equal(t.eliquis_record.state, 'filed');
  assert.equal(t.eliquis_record.period, '2024-01-01/2024-12-31');
  assert.match(t.eliquis_record.reason, /Tot_Spndng_2024/);
  assert.deepEqual(t.columns, ['data year', 'Tot_Spndng', 'Tot_Clms', 'Tot_Benes']);
  assert.deepEqual(t.count, { names: 1 });
});

pipelineTest('build_drugs: a name with two Overall rows, a row CMS starred, or no filed spending has no total; the outlier flag is kept as filed (decision 99)', () => {
  const r = o.totals_rules;
  // CMS writes 'Fixta  Pen' with two spaces; FDA writes one. The key stays CMS's.
  assert.deepEqual(r.keys, { 'Fixta  Pen': true, Fixtory: false, Fixtra: null }, 'true and false as CMS flagged them, null where it filed no flag');
  assert.deepEqual(r.count, { names: 3, several_rows: 1, starred_row: 2, no_spending: 1 });
});

pipelineTest('build_drugs: the cut-name join refuses two rows, another release form, another substance or salt, a generic row for a brand, and an OTC brand (decisions 91 and 99)', () => {
  const j = o.cut_join;
  const refused = (code, about = null) => ({ to: null, basis: '', how: '', code, about });
  assert.deepEqual(j.generic, { to: 'Triamterene-Hydrochlorothiazid', basis: 'generic', how: 'cut_name', code: '', about: null });
  assert.equal(j.starred.to, 'Fixturol Complete Multi-Action*', "31 characters ending in CMS's * is a cut name too");
  assert.deepEqual(j.two, refused('ambiguous_cut_name'));
  assert.deepEqual(j.extended_release, refused('no_generic_name'), 'the cut row is not extended-release');
  assert.deepEqual(j.other_substance, refused('generic_name_disagrees', 'Triamterene-Hydrochlorothiazid'));
  assert.equal(j.same_salt.to, 'Fixtamol Maleate-Dorzolamide H');
  assert.deepEqual(j.other_salt, refused('no_generic_name'), 'FDA states another salt');
  assert.deepEqual(j.trade_row, refused('no_generic_name'), "a trade name's row whose generic name is cut");
  assert.deepEqual(j.brand, { to: 'Fixturol Complete Multi-Action', basis: 'brand', how: 'cut_name', code: '', about: null });
  assert.deepEqual(j.brand_generic_row, refused('no_brand_name'));
  assert.deepEqual(j.brand_otc, refused('otc_no_exact_name'));
});

pipelineTest('build_drugs: a name CMS cut at 30 characters is the full name with its last word shortened, word for word (decision 91)', () => {
  const c = o.cut;
  assert.deepEqual(c.names, [
    [['brand', 'Triamterene-Hydrochlorothiazid'], ['generic', 'Triamterene/Hydrochlorothiazid']],
    [],
    [['brand', 'Amoxicillin-Clavulanate Potas*']],
    [],
  ], '30 characters, or 31 ending in *; a shorter name is whole');
  assert.deepEqual(c.prefix, [true, true, false, false, false, false, false], 'a whole word left out, another word, another substance count, or no name at all is not a cut');
  assert.deepEqual(c.nadac_words, ['TRIAMTERENE-HYDROCHLOROTHIAZIDE', 'BUTALBITAL-ACETAMINOPHEN-CAFFEINE', 'AMOXICILLIN-CLAV']);
});

pipelineTest('build_drugs stops, and writes nothing, when the manifest, the quarters, the hashes or the reject share are wrong', () => {
  assert.equal(o.build_as_of_mismatch.code, 1);
  assert.match(o.build_as_of_mismatch.err, /Manifest says NADAC as of 2026-10-07, the file's newest week is 2026-10-14/);
  assert.equal(o.build_as_of_mismatch.wrote, false);
  assert.equal(o.build_quarter_mismatch.code, 1);
  assert.match(o.build_quarter_mismatch.err, /Part B files are for different quarters/);
  assert.equal(o.build_quarter_mismatch.wrote, false);
  assert.equal(o.build_hash_mismatch.code, 1);
  assert.match(o.build_hash_mismatch.err, /Hash mismatch for ndctext\.zip/);
  assert.equal(o.build_hash_mismatch.wrote, false);
  // INFRA-04: a high reject share is a non-zero exit, with the reasons.
  assert.equal(o.build_reject_share.code, 1);
  assert.match(o.build_reject_share.err, /5 of 6 NADAC rows were rejected \(83\.3%, the limit is 0\.5%\)/);
  assert.match(o.build_reject_share.err, /unknown pricing unit 'UN'/);
  assert.equal(o.build_reject_share.wrote, false);
  assert.equal(o.reject_share_one_percent, null, '0.5% exactly passes');
  assert.equal(o.reject_share_over.type, 'SystemExit', 'over 0.5% stops');
});

// ---------------------------------------------------------------- fetching: flow and exit codes

pipelineTest('fetch_nadac: a good run records the file, the as-of date and the weeks; unchanged means not downloaded', () => {
  assert.equal(o.nadac_flow.code, 0);
  assert.equal(o.nadac_flow.as_of, '2026-10-14');
  assert.equal(o.nadac_flow.weeks, 2);
  assert.equal(o.nadac_unchanged.code, 0);
  assert.equal(o.nadac_unchanged.downloads, 0, 'same ETag: not downloaded');
  assert.equal(o.nadac_unchanged.said, true);
  assert.equal(o.nadac_new_etag.downloads, 1, 'a changed ETag is downloaded');
});

pipelineTest('a cached file that fails its hash stops the run with exit 3', () => {
  assert.equal(o.nadac_hash_mismatch.code, 3);
  assert.match(o.nadac_hash_mismatch.err, /HASH CHECK FAILED/);
  assert.equal(o.verify_hash_mismatch.type, 'HashMismatch');
  assert.match(o.verify_hash_mismatch.message, /sha256 .*manifest says/);
});

pipelineTest('a malformed new file leaves the last good cache and the manifest untouched (INFRA-15)', () => {
  const m = o.nadac_malformed;
  assert.equal(m.code, 4);
  assert.match(m.err, /unexpected NADAC header/);
  assert.match(m.err, /The new file was not kept; the cached copy and the manifest are as they were/);
  assert.equal(m.old_file_kept, true);
  assert.equal(m.manifest_unchanged, true);
  assert.equal(m.new_file_absent, true);
  assert.equal(m.no_part_left, true);
  assert.equal(m.removed_message, false);
  assert.equal(o.nadac_malformed_offline, 0, '--offline still works');
  assert.deepEqual(o.nadac_superseded, { code: 0, old_gone: true, said: true, as_of: '2026-10-15' }, 'a good new file does replace the old one');
  // The same for each other source, including a new file under the same name.
  assert.equal(o.fda_bad_new_file.code, 4);
  assert.match(o.fda_bad_new_file.err, /unexpected header in product\.txt/);
  assert.equal(o.fda_bad_new_file.old_file_kept, true);
  assert.equal(o.fda_bad_new_file.manifest_unchanged, true);
  assert.equal(o.asp_wrong_quarter.code, 4);
  assert.equal(o.asp_wrong_quarter.old_file_kept, true);
  assert.equal(o.asp_wrong_quarter.manifest_unchanged, true);
  assert.equal(o.partd_bad_new_file.code, 4);
  assert.match(o.partd_bad_new_file.err, /lacks columns/);
  assert.equal(o.partd_bad_new_file.kept, true);
  assert.equal(o.asp_no_rows.code, 4);
  assert.match(o.asp_no_rows.err, /a header but no rows/);
  assert.equal(o.asp_bad_zip.code, 4);
  assert.match(o.asp_bad_zip.err, /not a readable zip/);
  // A zip whose directory reads but whose deflate stream does not (decision 56): a reason, not a traceback.
  assert.equal(o.asp_broken_stream.code, 4);
  assert.match(o.asp_broken_stream.err, /not readable as expected \(error: Error -3 while decompressing/);
  assert.match(o.asp_broken_stream.err, /The new file was not kept/);
  assert.doesNotMatch(o.asp_broken_stream.err, /Traceback/);
  assert.equal(o.asp_broken_stream_cached.code, 4);
  assert.match(o.asp_broken_stream_cached.err, /FAILED: Error -3 while decompressing/);
  assert.doesNotMatch(o.asp_broken_stream_cached.err, /Traceback/);
});

pipelineTest('fetch_nadac: an old as-of date is a failure online, not offline (INFRA-05)', () => {
  assert.equal(o.nadac_age_10, 0, 'exactly 10 days passes');
  assert.equal(o.nadac_age_11.code, 4);
  assert.match(o.nadac_age_11.err, /2026-10-14, 11 days old/);
  assert.equal(o.nadac_age_offline, 0);
  assert.match(o.summarise_bad_header, /unexpected NADAC header/);
  assert.match(o.summarise_no_rows, /has a header but no rows/);
});

pipelineTest('a response of the wrong shape is exit 4 with a message, never a traceback (INFRA-16)', () => {
  assert.equal(o.nadac_maintenance.code, 4);
  assert.match(o.nadac_maintenance.err, /not the shape expected \(KeyError: 'results'\)/);
  assert.equal(o.nadac_not_json.code, 4);
  assert.match(o.nadac_not_json.err, /not the shape expected \(JSONDecodeError/);
  assert.equal(o.partd_string_temporal.code, 4);
  assert.match(o.partd_string_temporal.err, /not the shape expected \(AttributeError/);
});

pipelineTest('a truncated or empty download is refused and leaves nothing behind', () => {
  assert.match(o.truncated, /truncated download: got 5 bytes, server said 99/);
  assert.equal(o.truncated_left_nothing, true);
  assert.match(o.empty_download, /empty file/);
});

pipelineTest('--require-online: a fallback to the cache says NOT REFRESHED, and fails only when required (INFRA-17)', () => {
  assert.equal(o.fallback_plain.code, 0);
  assert.match(o.fallback_plain.err, NO_NETWORK);
  assert.match(o.fallback_plain.out, /network failed; using cached copy \(NOT REFRESHED\)/);
  assert.equal(o.fallback_required.code, 5);
  assert.match(o.fallback_required.err, NO_NETWORK);
  assert.equal(o.offline_flag, 0);
  assert.equal(o.offline_and_required_refused, 2, 'argparse refuses both');
  assert.equal(o.no_cache_no_network, 2);
  // Every fetcher, not only NADAC's: the fallback passes plainly and fails when required.
  for (const name of ['asp_required', 'partd_required', 'fda_required', 'mfp_required', 'fees_required']) {
    assert.equal(o[name].online, 0, `${name} online`);
    assert.equal(o[name].plain, 0, `${name} plain`);
    assert.equal(o[name].code, 5, `${name} required`);
    assert.match(o[name].err, NO_NETWORK, name);
  }
  // A cached NADAC week past the age limit, kept because the network failed, is NOT REFRESHED, not FAILED.
  assert.equal(o.nadac_old_fallback.code, 0);
  assert.match(o.nadac_old_fallback.err, NO_NETWORK);
  assert.doesNotMatch(o.nadac_old_fallback.err, /FAILED/);
  assert.equal(o.nadac_old_fallback_required.code, 5);
});

pipelineTest('fetch_all: the summary names what was not refreshed; only --require-online or a real failure is non-zero', () => {
  assert.equal(o.fetch_all_plain.code, 0);
  assert.match(o.fetch_all_plain.out, /fetch_fda_ndc\.py\s+NOT REFRESHED/);
  assert.match(o.fetch_all_plain.out, /fetch_nadac\.py\s+ok/);
  assert.match(o.fetch_all_plain.err, /NOT REFRESHED: fetch_fda_ndc\.py, fetch_asp\.py/);
  assert.ok(o.fetch_all_plain.flags.includes('--require-online'), 'every online child reports a fallback by its exit code');
  assert.equal(o.fetch_all_required, 1);
  assert.equal(o.fetch_all_failed.code, 1);
  assert.match(o.fetch_all_failed.out, /FAILED \(exit 4\)/);
  assert.equal(o.fetch_all_offline.code, 0);
  assert.deepEqual(o.fetch_all_offline.flags, ['--offline']);
  // Seven fetchers, in the refresh order: the four of /3, then negotiated prices, the state fee
  // table and, since N4 (decision 94), State Drug Utilization Data with the rebate program's units.
  assert.deepEqual(
    [...o.fetch_all_plain.out.matchAll(/^=== (\S+)$/gm)].map((m) => m[1]),
    // N5 (decision 95): fetch_nadac_year.py reads Part D's data year, so it runs after fetch_partd.py.
    ['fetch_nadac.py', 'fetch_fda_ndc.py', 'fetch_partd.py', 'fetch_nadac_year.py', 'fetch_asp.py', 'fetch_mfp.py', 'fetch_medicaid_fees.py', 'fetch_sdud.py', 'summary'],
  );
  assert.match(o.fetch_all_plain.out, /fetch_medicaid_fees\.py\s+ok/);
  assert.match(o.fetch_all_plain.out, /fetch_sdud\.py\s+ok/);
});

// ---------------------------------------------------------------- Medicare negotiated prices (F3)

pipelineTest('fetch_mfp: the one data file the page links, dated by the link and the name the server gives it; the link, the zip and its CSV member must agree', () => {
  const f = o.mfp_flow;
  assert.equal(f.code, 0, f.err);
  // Since 2026-11-25 the link is one undated address; the server names the dated file
  // (Content-Disposition), too long for a cache path on Windows, so the cache adds the date to the address's name.
  assert.equal(f.url, 'https://www.cms.gov/files/zip/selected-drug-list-mfp-data-file.zip');
  assert.equal(f.file, 'selected-drug-list-mfp-data-file-20261125.zip');
  assert.equal(f.served, 'cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip');
  assert.equal(f.member, 'CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_20261125.csv', 'the CSV, not the Excel copy beside it');
  assert.equal(f.as_of, '2026-11-25');
  assert.equal(f.posted, '2026-11-25', 'the date printed after the link');
  assert.equal(f.period, null);
  assert.match(f.out, /served as cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125\.zip/);
  assert.match(f.out, /rows {12}17 {2}\(10 NDC-9s, 13 NDC-11s; by IPAY \{'2026': 9, '2027': 3, '2028': 4, '2029': 1\}\)/);
  assert.match(f.out, /2 end before they start \(void\); 1 have no start date and no price; 2 carry no price/);
  assert.equal(o.mfp_offline.code, 0, o.mfp_offline.err);
  assert.match(o.mfp_offline.out, /offline; using cached copy/);
  // The page also links explanation zips; exactly one data file, and the same link twice is one.
  assert.match(o.mfp_link_none, /links 0 negotiated price data files/);
  assert.match(o.mfp_link_two, /links 2 negotiated price data files/);
  assert.equal(o.mfp_link_twice, '2026-11-25');
  // The dated address CMS used until 2026-11-02 still works, dated by its name.
  assert.deepEqual(o.mfp_link_dated, { as_of_date: '2026-11-02', file: 'cms-negotiation-program-selected-drug-list-maximum-fair-price-data-file-20261102.zip', served_name: null });
  assert.match(o.mfp_link_date_differs, /the link text says 2026-11-03, the file name says 2026-11-02/);
  // The undated address needs a date by the link, and a dated name from the server that agrees with it.
  assert.match(o.mfp_link_stable_no_date, /the link to selected-drug-list-mfp-data-file\.zip prints no date/);
  assert.match(o.mfp_link_stable_date_differs, /the link text says 2026-11-26, the file name says 2026-11-25/);
  assert.match(o.mfp_link_stable_not_served, /is served as None, not as a dated negotiated price data file/);
});

pipelineTest('fetch_mfp: a new file of another shape is refused and the last good one kept; every row is checked', () => {
  for (const name of ['mfp_bad_header', 'mfp_member_date']) {
    assert.equal(o[name].code, 4, name);
    assert.equal(o[name].old_file_kept, true, name);
    assert.match(o[name].err, /The new file was not kept/, name);
  }
  assert.match(o.mfp_bad_header.err, /unexpected header .*'Unit Price'/);
  assert.equal(o.mfp_bad_header.manifest_unchanged, true);
  assert.match(o.mfp_member_date.err, /is dated 2026-10-26, the zip 2026-11-25/);
  assert.equal(o.mfp_rows_ok, null, 'the fixture file passes, dates with and without leading zeros');
  // A row with neither dates nor a price is CMS's "MFP not established"; one with a price needs its start date.
  assert.equal(o.mfp_rows_undated_ok, null);
  const b = o.mfp_rows_bad;
  assert.match(b.price_no_dollar, /line 2: NDC-9 MFP per Unit Price '4\.145072'/);
  assert.match(b.one_price_blank, /one of the two prices is blank and the other is not/);
  assert.match(b.ndc11_of_other_ndc9, /NDC-11 '00003-0893-21' for NDC-9 '00003-0894'/);
  assert.match(b.date, /MFP Effective Date '2026-01-01'/);
  assert.match(b.no_date, /no MFP Effective Date, but an end date or a price/);
  assert.match(b.no_date_price_only, /no MFP Effective Date, but an end date or a price/);
  assert.match(b.not_a_day, /MFP End Date '02\/30\/2026'/);
  assert.match(b.hcpcs_date, /HCPCS MFP Effective Date '2028-01-01'/);
  assert.match(b.ipay, /IPAY '26'/);
  assert.match(b.no_rows, /a header but no rows/);
});

pipelineTest('build_drugs: every row of an NDC-9 that does not end before it starts, on each NADAC row of that NDC-9; the rest listed with why', () => {
  const m = o.built_mfp;
  assert.deepEqual(m.eliquis, { ndc9: '00003-0894', selected_drug: 'ELIQUIS; ELIQUIS SPRINKLE', ingredient: 'APIXABAN', ipay: 2026, ndc11_listed: true });
  // 2026, the inflation-adjusted 2027 price to 2027-12-31, then 2028's with no end (dates with and
  // without leading zeros); the withdrawn Deselect row is not written.
  assert.deepEqual(m.eliquis_prices, [['2026-01-01', '2026-12-31', 4.145072, 231], ['2027-01-01', '2027-12-31', 4.257193, 237.25], ['2028-01-01', null, 4.40044, 245.23]]);
  const r = m.eliquis_record;
  assert.deepEqual(
    { value: r.value, kind: r.kind, state: r.state, file: r.source_file, effective: r.effective_date, asOf: r.as_of_date, per: r.per, name: r.source_name },
    { value: 4.257193, kind: 'usd', state: 'filed', file: 'selected-drug-list-mfp-data-file-20261125.zip', effective: '2027-01-01', asOf: '2026-11-25', per: 'unit', name: 'CMS Medicare negotiated price file' },
  );
  assert.match(r.reason, /The file does not name the unit\./);
  assert.equal(m.eliquis_30day_per, '30-day equivalent supply');
  // A mid-year recalculation is two entries. The join is by NDC-9: this row's own NDC-11 is not in the
  // file (it lists 00002-8215-10 and -17), and it still carries the NDC-9's prices, saying so.
  assert.deepEqual(m.humulin_prices, [['2026-01-01', '2026-05-31', 1.229167, 35], ['2026-06-01', '2026-12-31', 5.521349, 35]]);
  assert.equal(m.humulin_listed, false);
  assert.deepEqual(m.rows_with_mfp, ['00002821501', '00003089421']);
  // The IPAY 2028 prices are written like the others. TRADJENTA's NDC-9 is under IPAY 2027 and,
  // renegotiated, IPAY 2028: the entry keeps 2027, and each price names its own row's IPAY. A
  // selection CMS lists with a start date and no price yet (the fixture's IPAY 2029) has neither
  // price. XELJANZ's row has no dates and no price ("MFP not established"), so it is counted and left out.
  assert.deepEqual(m.without, {
    '000030893': ['ELIQUIS; ELIQUIS SPRINKLE', 'the NADAC file has no row with this NDC-9, but has rows with another NDC-9 of the same selected drug', ['00003089321'], [['2026-01-01', '2026-12-31', 4.145072, 231]]],
    '000032187': ['ORENCIA', 'the NADAC file has no row with any NDC-9 of this selected drug', ['00003218713'], [['2028-01-01', null, 469.987256, 1750]]],
    '001730869': ['ANORO ELLIPTA', 'the NADAC file has no row with any NDC-9 of this selected drug', ['00173086906'], [['2028-01-01', null, 2.213106, 130]]],
    '005970140': ['TRADJENTA', 'the NADAC file has no row with any NDC-9 of this selected drug', ['00597014030'], [['2027-01-01', '2027-12-31', 2.794808, 78], ['2028-01-01', null, 2.900133, 81]]],
    '579620007': ['IMBRUVICA', 'the NADAC file has no row with any NDC-9 of this selected drug', ['57962000712'], [['2026-01-01', '2026-12-31', 59.130971, 9319]]],
    '999990002': ['FIXTURE SELECTED', 'the NADAC file has no row with any NDC-9 of this selected drug', ['99999000201'], [['2029-01-01', null, null, null]]],
  });
  assert.deepEqual(m.without_ipay, { '000030893': 2026, '000032187': 2028, '001730869': 2028, '005970140': 2027, '579620007': 2026, '999990002': 2029 });
  assert.deepEqual(m.price_ipays, {
    '000030894': ['2026.', '2026.', '2026.'], '000030893': ['2026.'], '000032187': ['2028.'], '001730869': ['2028.'],
    '005970140': ['2027.', '2028.'], '579620007': ['2026.'], '999990002': [null],
  });
  assert.deepEqual(m.counts, {
    mfp_file_rows: 17, mfp_file_void_rows: 2, mfp_file_undated_rows: 1, mfp_ndc9: 8, mfp_ndc9_void_only: 1, mfp_ndc9_undated_only: 1,
    mfp_rows: 2, mfp_distinct_names: 2, mfp_ndc9_joined: 2, mfp_rows_ndc11_listed: 1, mfp_without_nadac: 6,
    mfp_without_nadac_by_reason: { drug_not_in_nadac: 5, other_ndc9_in_nadac: 1 },
  });
  assert.equal(m.source.member, 'CMS_Negotiation_Program_Selected_Drug_List_and_Maximum_Fair_Price_Data_File_20261125.csv');
  assert.equal(m.source.served_name, 'cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip');
  assert.equal(m.source.period, null);
  // Two prices for one day, one of a row's two prices blank, one NDC-9 under two drugs, a price with
  // no start date, or one price and dates under two IPAYs: refused, never picked.
  for (const [name, re] of [
    ['build_mfp_overlap', /MFP NDC-9 00003-0894: rows from 2026-01-01 and 2026-07-01 overlap/],
    ['build_mfp_one_blank', /one negotiated price is blank and the other is not/],
    ['build_mfp_two_names', /NDC-9 00003-0894 is listed under two selected drugs; refusing/],
    ['build_mfp_undated_price', /no MFP Effective Date, but an end date or a price; refusing/],
    ['build_mfp_two_ipays_same', /NDC-9 00003-0894 has the same price and dates under two IPAYs; refusing/],
  ]) {
    assert.equal(o[name].code, 1, name);
    assert.match(o[name].err, re, name);
    assert.equal(o[name].wrote, false, name);
  }
});

// ---------------------------------------------------------------- state Medicaid dispensing fees (F4)

pipelineTest('fetch_medicaid_fees: the one PDF the page links, for the quarter the transcription names, with its sha256 and size', () => {
  const f = o.fees_flow;
  assert.equal(f.code, 0, f.err);
  assert.equal(f.file, 'medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf');
  assert.equal(f.quarter, 'September 2026');
  assert.equal(f.as_of, '2026-10-22', "CMS's posting date, from the transcription's header");
  assert.equal(f.sha256, 'b103212ad340cf1c3c3bd3e138bd2662cb05fe28946ecb49c7184cb116322e39');
  assert.equal(f.imported, null);
  assert.match(f.out, /transcription {3}3 entries, 2 with a dollar figure/);
  // A plain Accept header and nothing else; OpenBill's own User-Agent is set under it, always.
  assert.deepEqual(f.page_headers, [{ Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }]);
  assert.deepEqual(f.pdf_headers, [{ Accept: 'application/pdf,*/*;q=0.8' }]);
  assert.match(o.user_agent, /^OpenBill\//);
  assert.deepEqual(o.http_headers, [
    { Accept: 'application/pdf,*/*;q=0.8', 'User-agent': o.user_agent },
    { 'User-agent': o.user_agent, Accept: '*/*' },
  ], 'a caller cannot replace the User-Agent');
  assert.equal(o.fees_offline.code, 0, o.fees_offline.err);
  assert.match(o.fees_no_link, /links 0 reimbursement tables/, 'the old HTML page of the same name is not the PDF');
  assert.match(o.fees_two_links, /links 2 reimbursement tables/);
});

pipelineTest('fetch_medicaid_fees: another PDF or another quarter fails loudly and keeps nothing new; a refusal says what to do', () => {
  for (const name of ['fees_changed', 'fees_mismatch_first']) {
    assert.equal(o[name].code, 4, name);
    assert.match(o[name].err, /CMS has changed the table: re-read it, update the transcription and its header/, name);
    assert.match(o[name].err, /The new file was not kept/, name);
    assert.doesNotMatch(o[name].err, /--import/, `${name}: the refusal hint is for a refusal only`);
  }
  assert.equal(o.fees_changed.old_file_kept, true);
  assert.equal(o.fees_changed.manifest_unchanged, true);
  assert.equal(o.fees_mismatch_first.kept, false);
  assert.equal(o.fees_mismatch_first.manifest, false);
  assert.equal(o.fees_new_quarter.code, 4);
  assert.match(o.fees_new_quarter.err, /CMS now links medicaid-prescription-reimbursement-quarter-ending-dec-2026\.pdf \(quarter ending December 2026\).*Transcribe the new table/);
  assert.equal(o.fees_new_quarter.manifest, false);
  // HTTP 403 on the page or the PDF: a failure, asked once, with the way round it that changes nothing about the request.
  for (const name of ['fees_refused', 'fees_pdf_refused']) {
    assert.equal(o[name].code, 4, name);
    assert.match(o[name].err, /HTTP 403 Forbidden/, name);
    assert.match(o[name].err, /does not change it to get past a refusal/, name);
    assert.match(o[name].err, /python tools\/fetch_medicaid_fees\.py --import <that file>/, name);
  }
  assert.equal(o.fees_pdf_refused.asked_pdf, 1, 'a refused download is not retried');
  assert.equal(o.fees_pdf_refused.manifest, false);
});

pipelineTest('fetch_medicaid_fees --import: a PDF downloaded by hand is cached only if it is the transcribed file', () => {
  const i = o.fees_import;
  assert.equal(i.code, 0, i.err);
  assert.equal(i.imported, true);
  assert.equal(i.cached, true);
  assert.equal(i.file, 'medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf');
  assert.equal(i.as_of, '2026-10-22');
  assert.equal(i.retrieved, '2026-11-08');
  assert.equal(i.offline, 0, 'and an offline run then verifies it');
  assert.equal(o.fees_import_again_keeps_date, '2026-11-08', 'the same bytes again keep their first retrieval date');
  assert.equal(o.fees_import_bad.code, 4);
  assert.match(o.fees_import_bad.err, /this PDF has sha256 [0-9a-f]{64} \(23 bytes\); medicaid_fees\.csv was transcribed from sha256 b103212a[0-9a-f]{56} \(62 bytes\)\. CMS has changed the table/,
    'the import names the mismatch before it copies anything');
  assert.match(o.fees_import_bad.err, /Nothing was imported/);
  assert.doesNotMatch(o.fees_import_bad.err, /Traceback/);
  assert.equal(o.fees_import_bad.kept, false);
  assert.equal(o.fees_import_bad.manifest, false);
  assert.equal(o.fees_import_not_pdf.code, 4, 'a saved refusal page is not a PDF');
  assert.match(o.fees_import_not_pdf.err, /saved-page\.pdf is not a PDF\. Nothing was imported/);
  assert.equal(o.fees_import_not_pdf.kept, false);
  assert.equal(o.fees_import_not_pdf.manifest, false);
  assert.equal(o.fees_import_with_offline, 2, 'argparse refuses --import with --offline');
});

pipelineTest('build_drugs: medicaid_dispensing_fees is the transcription, as filed records per prescription; a new PDF needs a new transcription', () => {
  const f = o.built_fees;
  assert.deepEqual(f.keys, ['Kansas', 'Ohio', 'Texas']);
  assert.deepEqual(f.ohio, [true, 8.3, 15.47, '21']);
  assert.deepEqual(f.kansas, [false, 10.5, 10.5, null]);
  // A formula only: no figure is made up for it.
  assert.equal(f.texas.fee_low, null);
  assert.equal(f.texas.fee_high, null);
  assert.equal(f.texas.tiered, false);
  assert.match(f.texas.formula, /^\(\(Acquisition Cost \+ Fixed Component\) divided by \(1 \u2013 the percentage/);
  const r = f.record;
  assert.deepEqual(
    { value: r.value, kind: r.kind, state: r.state, file: r.source_file, effective: r.effective_date, asOf: r.as_of_date, per: r.per, name: r.source_name },
    { value: 8.3, kind: 'usd', state: 'filed', file: 'medicaid-prescription-reimbursement-quarter-ending-sep-2026.pdf', effective: '2026-09-30', asOf: '2026-10-22', per: 'prescription', name: 'CMS state Medicaid reimbursement table' },
  );
  assert.match(r.reason, /transcribed by hand/);
  assert.deepEqual(f.counts, { medicaid_dispensing_fees: 3, medicaid_dispensing_fees_with_figure: 2 });
  assert.equal(f.source.quarter_ending, 'September 2026');
  assert.equal(f.source.effective_date, '2026-09-30');
  assert.equal(f.source.transcription, 'tools/sources/medicaid_dispensing_fees.csv');
  assert.equal(o.build_fees_stale.code, 1);
  assert.match(o.build_fees_stale.err, /Transcribe the new table first/);
  assert.equal(o.build_fees_stale.wrote, false);
  // A transcription row that contradicts itself stops the build: the figures are never guessed at.
  for (const [name, re] of [['tier_flag', /Kansas: the tiered flag disagrees with the two fees/], ['one_fee', /Kansas: one fee is blank and the other is not/], ['nothing', /Texas: no fee and no formula/], ['not_cents', /Kansas: a fee is not dollars and cents/], ['posted', /says CMS posted the table on 2026-10-23, the manifest says 2026-10-22/]]) {
    const b = o.build_fees_bad[name];
    assert.equal(b.code, 1, name);
    assert.match(b.err, re, name);
    assert.equal(b.wrote, false, name);
  }
});

pipelineTest('fetch_asp: both zips, the member, the posted date and the period; the file must agree with the link', () => {
  assert.equal(o.asp_flow.code, 0, o.asp_flow.err);
  assert.equal(o.asp_flow.limits_period, '2026-10-01/2026-12-31');
  assert.match(o.asp_flow.limits_member, /Payment Limit File/);
  assert.equal(o.asp_flow.xwalk_quarter, '2026-10');
  assert.equal(o.asp_flow.effective_in_file, '2026-10-01/2026-12-31');
  assert.equal(o.asp_flow.as_of, '2026-09-17');
  assert.match(o.asp_wrong_quarter.err, /file says effective 2026-07-01\/2026-09-30, link text says quarter 2026-10-01\/2026-12-31/);
  assert.equal(o.asp_wrong_quarter_cached.code, 4);
  assert.match(o.asp_wrong_quarter_cached.err, /file says effective/);
});

pipelineTest('fetch_partd: the year on the catalog and the columns in the file must agree', () => {
  assert.equal(o.partd_flow.code, 0, o.partd_flow.err);
  assert.equal(o.partd_flow.year, 2024);
  assert.equal(o.partd_flow.dictionary, 'https://data.cms.gov/dict.pdf');
  assert.match(o.partd_newer_column, /lacks columns|newest year column is 2025, catalog period says 2023/);
  assert.match(o.partd_missing_year, /lacks columns/);
  assert.equal(o.partd_column_ok, null);
});

pipelineTest('fetch_fda_ndc: the landing page must still link the zip; a good run dates it by Last-Modified', () => {
  assert.equal(o.fda_flow.code, 0, o.fda_flow.err);
  assert.equal(o.fda_flow.as_of, '2026-10-16');
  assert.match(o.fda_landing_moved, /no longer links/);
});

// ---------------------------------------------------------------- check_refresh

pipelineTest('check_refresh: the row, reject, mover and median limits, each at its boundary (INFRA-04)', () => {
  const ok = (name) => assert.equal(o[name].code, 0, `${name} should pass:\n${o[name].out}`);
  const bad = (name, re) => {
    assert.equal(o[name].code, 1, `${name} should fail:\n${o[name].out}`);
    assert.match(o[name].out, re, name);
  };
  ok('refresh_same');
  ok('refresh_20_movers');
  bad('refresh_21_movers', /21 NDCs moved 5× or more, over 20/);
  bad('refresh_21_movers_down', /21 NDCs moved 5× or more/);
  ok('refresh_21_movers_accepted');
  ok('refresh_21_at_4x');
  bad('refresh_21_at_5x', /21 NDCs moved/);
  bad('refresh_21_at_fifth', /21 NDCs moved/);
  ok('refresh_rows_970');
  bad('refresh_rows_969', /rows fell from 1,000 to 969, below 97% of the previous count/);
  ok('refresh_rejects_5');
  bad('refresh_rejects_6', /6 rows were rejected/);
  ok('refresh_median_edge');
  bad('refresh_median_up', /median new ÷ old NADAC is 1\.110/);
  bad('refresh_median_down', /median new ÷ old NADAC is 0\.890/);
  bad('refresh_unit_shift', /median new ÷ old NADAC is 100\.000/);
  assert.match(o.refresh_nothing_shared.problems.join(' '), /no NDC is in both files/);
});

pipelineTest('check_refresh: the shared, week, count and shift limits, each at its boundary (decision 56)', () => {
  const ok = (name) => assert.equal(o[name].code, 0, `${name} should pass:\n${o[name].out}`);
  const bad = (name, re) => {
    assert.equal(o[name].code, 1, `${name} should fail:\n${o[name].out}`);
    assert.match(o[name].out, re, name);
  };
  // Same row count, other NDCs: the row limit alone let 990 of 1,000 be replaced.
  ok('refresh_shared_900');
  bad('refresh_shared_899', /only 899 of the previous 1,000 NDCs are in the new file, below 90%/);
  bad('refresh_990_replaced', /only 10 of the previous 1,000 NDCs/);
  bad('refresh_older_week', /NADAC is as of 2026-10-28, older than the previous file's 2026-11-04/);
  bad('refresh_no_week', /names no NADAC as-of date/);
  bad('refresh_empty_week', /names no NADAC as-of date/);
  bad('refresh_no_counts', /no count of rejected rows/);
  assert.match(o.refresh_no_counts.out, /rejected not counted\./);
  // Under 21 NDCs at 5×, over 5% of them at 1.5×: a shifted part of the file.
  ok('refresh_shift_50');
  bad('refresh_shift_51', /51 of 1,000 shared NDCs \(5\.1%\) moved 1\.5× or more, over 5%/);
  bad('refresh_shift_51_down', /51 of 1,000 shared NDCs/);
  ok('refresh_shift_51_under');
  ok('refresh_shift_51_accepted');
  bad('refresh_499_at_4x', /499 of 1,000 shared NDCs/);
  assert.doesNotMatch(o.refresh_499_at_4x.out, /NDCs moved 5×/, 'under the 5× limit');
});

pipelineTest('check_refresh: a NADAC value that is not a positive number is a reason, never a traceback', () => {
  for (const label of ['zero', 'negative', 'null', 'text', 'nan', 'infinite', 'true', 'missing']) {
    const r = o[`refresh_value_${label}`];
    assert.equal(r.code, 1, `${label}:\n${r.out}`);
    assert.match(r.out, /1 row of the new file has no NADAC value that is a positive number, the first 00000000000; it is left out of the comparison/, label);
    assert.doesNotMatch(r.out, /Traceback/, label);
  }
  assert.match(o.refresh_value_old_summary, /^## Data refresh check\n\n\*\*FAILED:\*\*\n- 1 row of the previous file has no NADAC value/);
  assert.match(o.refresh_value_old_summary, /NADAC as of 2026-11-04 → 2026-11-04; 999 NDCs in both\./);
});

pipelineTest('check_refresh: the summary is ready for a pull request body, biggest moves first', () => {
  assert.match(o.refresh_summary_file, /^## Data refresh check\n\n\*\*FAILED:\*\*\n- 21 NDCs moved/);
  assert.match(o.refresh_summary_file, /\| 00000000000 \| DRUG 0 \| 1\.0 \| 100\.0 \| 100\.000 \|/);
  assert.match(o.refresh_summary_file, /Rows 1,000 → 1,000 \(\+0, −0\); 21 NADAC values changed; rejected 0\./);
  assert.equal(o.refresh_movers_top, '00000000002', 'a tenfold fall outranks a threefold rise');
});

// ---------------------------------------------------------------- reverify_spotchecks

pipelineTest('reverify_spotchecks: agreement rewrites the value, file, method and date; only what has an API (INFRA-06)', () => {
  const r = o.reverify_ok;
  assert.equal(r.code, 0, r.err);
  const n1 = r.checks.n1;
  assert.equal(n1.value, 5.52144);
  assert.equal(n1.source_file, 'nadac-national-average-drug-acquisition-cost-11-04-2026.csv');
  assert.equal(n1.verified_on, '2026-11-06');
  assert.match(n1.verified_via, /datastore\/query\/fbb83258-11c7-47f5-8b18-5f8e79f7e704\/0\?conditions\[0\]\[property\]=ndc&conditions\[0\]\[value\]=00003089421&conditions\[1\]\[property\]=as_of_date&conditions\[1\]\[value\]=2026-11-04/);
  assert.match(n1.verified_via, /nadac_per_unit "5\.52144"/);
  assert.equal(r.checks.n2.value, '2026-10-21', 'the effective date field');
  assert.equal(r.checks.n3.value, 'EA', 'the unit field');
  assert.equal(r.checks.pd.value, 9.6370356894);
  assert.equal(r.checks.pd.source_file, 'PARTD.csv');
  assert.match(r.checks.pd.verified_via, /da5ff50b-e5da-42de-b68b-6cfac1f64f35\/data\?size=5000&offset=0/);
  // What the API cannot answer stays pinned to its old file, so it stops counting.
  assert.equal(r.checks.gone.source_file, 'nadac-national-average-drug-acquisition-cost-20261014.csv', 'an NDC that left');
  assert.equal(r.checks.gone.value, 1);
  for (const id of ['join', 'limit', 'xwalk']) {
    assert.equal(r.checks[id].verified_via, 'old', `${id} has no API`);
    assert.match(r.out, new RegExp(`\\b${id}\\b`));
  }
  assert.equal(r.checks['pd-current'].verified_via, 'old', 'an entry already current is not re-read by default');
  assert.equal(o.reverify_current_untouched.asked.length, 0);
  assert.equal(o.reverify_all.checks.n1.verified_on, '2026-11-06', '--all re-reads it');
  assert.equal(o.reverify_all.checks['pd-current'].verified_on, '2026-11-06');
  // The newest result is the one compared and the one named, wherever it is in the answer.
  const newest = o.reverify_newest_second;
  assert.equal(newest.code, 0, newest.err);
  assert.equal(newest.checks.n1.value, 5.52144);
  assert.match(newest.checks.n1.verified_via, /-> results\[1\]: .*nadac_per_unit "5\.52144", .*effective_date "2026-10-21"/);
  assert.equal(o.reverify_same_decimal.code, 0, '"5.521440" is the same number as 5.52144');
  // Part D's second page, asked at the page size; a Part B entry pinned to the current file is not listed.
  const pages = o.reverify_partd_two_pages;
  assert.equal(pages.code, 0, pages.err);
  assert.match(pages.checks.pd.verified_via, /size=3&offset=3/);
  assert.ok(pages.asked.includes('https://data.cms.gov/data-api/v1/dataset/da5ff50b-e5da-42de-b68b-6cfac1f64f35/data?size=3&offset=0'));
  assert.equal(o.reverify_current_part_b.code, 0);
  assert.doesNotMatch(o.reverify_current_part_b.out, /limit-current/);
  // A dry run says it agreed, not that it rewrote.
  assert.match(o.reverify_dry_run.out, /^Agreed with the API: 4$/m);
  assert.match(o.reverify_ok.out, /^Agreed with the API and rewritten: 4$/m);
  // Negotiated prices and state fees have no API: listed for a person, nothing asked, nothing written.
  const v4 = o.reverify_v4_sources;
  assert.equal(v4.code, 0, v4.err);
  assert.equal(v4.written, false);
  assert.deepEqual(v4.asked, []);
  assert.match(v4.out, /No API, for a person \(docs\/HAND-CHECK\.md\): 3\n {2}mfp-old\n {2}mfp-without-old\n {2}fee-old/);
  assert.deepEqual(o.reverify_v4_source_of, { 'mfp-old': 'mfp', 'mfp-without-old': 'mfp', 'fee-old': 'medicaid_fees' });
});

pipelineTest('reverify_spotchecks: a disagreement or an unreadable API writes nothing and fails', () => {
  assert.equal(o.reverify_dry_run.code, 0);
  assert.equal(o.reverify_dry_run.written, false);
  assert.equal(o.reverify_ok.written, true);
  for (const [name, re] of [['reverify_nadac_disagrees', /DISAGREES n1: the API says '5\.52000', data\/drugs\.json has 5\.52144/], ['reverify_partd_disagrees', /DISAGREES pd: the API says '9\.7'/]]) {
    assert.equal(o[name].code, 1, name);
    assert.equal(o[name].written, false, name);
    assert.match(o[name].err, re);
    assert.match(o[name].err, /Do not merge this refresh/);
  }
  // data.cms.gov answers 503 to a cold filter and the same request moments later (seen 2026-11-06).
  assert.equal(o.reverify_partd_busy_once.code, 0, 'a busy answer is asked again');
  assert.equal(o.reverify_partd_busy_once.written, true);
  assert.match(o.reverify_partd_busy_once.err, /HTTP 503 .*asking again/);
  assert.equal(o.reverify_nadac_busy_once.code, 0, 'and so is NADAC’s');
  assert.equal(o.reverify_nadac_busy_once.written, true);
  assert.match(o.reverify_nadac_busy_once.err, /HTTP 503 .*data\.medicaid\.gov.*asking again/);
  assert.equal(o.reverify_nadac_404.code, 2, 'a 404 is not asked again');
  assert.equal(o.reverify_nadac_404.nadac_asks, 1);
  // An entry whose NDC is not in data/drugs.json disagrees; it is never taken as agreeing.
  assert.equal(o.reverify_not_in_data.code, 1);
  assert.equal(o.reverify_not_in_data.written, false);
  assert.match(o.reverify_not_in_data.err, /DISAGREES elsewhere: the API says '5\.52144', data\/drugs\.json has None/);
  for (const name of ['reverify_api_down', 'reverify_api_refuses', 'reverify_api_shape', 'reverify_partd_busy_always']) {
    assert.equal(o[name].code, 2, name);
    assert.equal(o[name].written, false, name);
    assert.match(o[name].err, /nothing was written/, name);
  }
});

// ---------------------------------------------------------------- State Drug Utilization Data (N4, decision 94)

const SDUD_QUARTERS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2'];

pipelineTest('fetch_sdud: the newest four quarters of national rows, found through the metastore, one file with one header; the rebate program units beside it', () => {
  const r = o.sdud_ok;
  assert.equal(r.code, 0, r.err);
  // 2026 Q3 and Q4 have no rows yet, so the window ends at 2026 Q2 and reaches back into 2025's dataset.
  assert.deepEqual(r.sdud.quarters, SDUD_QUARTERS);
  assert.equal(r.sdud.file, 'sdud-national-2025q3-2026q2.csv');
  assert.equal(r.sdud.period, '2025-07-01/2026-06-30');
  assert.equal(r.sdud.as_of_date, '2026-11-24', 'the newest modified date of the datasets used');
  assert.equal(r.sdud.landing_url, 'https://data.medicaid.gov/dataset/sdud26', 'the newest dataset, never the look-alike title');
  assert.deepEqual(r.sdud.datasets.map((d) => d.id), ['sdud25', 'sdud26']);
  assert.deepEqual(o.sdud_file, { header: true, rows: 9, first_quarter: ['2025', '3'], last_quarter: ['2026', '2'] });
  assert.equal(r.mdrp.file, 'mdrp-unit-types-2025q1-2026q3.csv', 'from the oldest SDUD year, to the newest quarter the distribution names');
  assert.equal(r.mdrp.newest_quarter, '2026Q3');
  assert.equal(r.mdrp.dataset_id, 'mdrp1', 'the dataset titled exactly, not its archive');
  assert.equal(r.mdrp.period, null);
  assert.equal(r.downloads, 5, 'four quarters and the unit types');
  assert.deepEqual(r.files, ['mdrp-unit-types-2025q1-2026q3.csv', 'sdud-national-2025q3-2026q2.csv']);
});

pipelineTest('fetch_sdud: unchanged datasets are not downloaded again; a new modified date or a new quarter is', () => {
  assert.equal(o.sdud_unchanged.code, 0);
  assert.equal(o.sdud_unchanged.downloads, 0);
  assert.match(o.sdud_unchanged.out, /unchanged/);
  assert.equal(o.sdud_modified.code, 0);
  assert.equal(o.sdud_modified.downloads, 4, 'the four quarters again; the unit types are unchanged');
  assert.equal(o.sdud_modified.sdud.as_of_date, '2026-12-01');
  assert.equal(o.sdud_offline.code, 0);
  assert.equal(o.sdud_offline.downloads, 4, 'offline asks nothing');
  assert.match(o.sdud_offline.out, /offline; using cached copy/);
  assert.equal(o.sdud_next.code, 0);
  assert.deepEqual(o.sdud_next.sdud.quarters, ['2025Q4', '2026Q1', '2026Q2', '2026Q3']);
  assert.equal(o.sdud_next.sdud.file, 'sdud-national-2025q4-2026q3.csv');
  assert.equal(o.sdud_next.sdud.period, '2025-10-01/2026-09-30');
});

pipelineTest('fetch_sdud: a gap, a short download, another state, unreadable numbers or amounts and a suppressed row with numbers are refused, and nothing is kept', () => {
  const cases = {
    gap: /2026 Q1 has no national rows, but a later quarter has/,
    short: /1 rows downloaded, the datastore counted 2/,
    state: /a row for State 'CA'/,
    numbers: /units '12\.5x'/,
    suppressed_numbers: /00378718505 is suppressed but has numbers/,
    amount: /00003089421: Total Amount Reimbursed '32,000\.00'/,
  };
  for (const [k, re] of Object.entries(cases)) {
    const r = o[`sdud_refused_${k}`];
    assert.equal(r.code, 4, k);
    assert.match(r.err, re, k);
    assert.deepEqual(r.files, [], `${k}: nothing kept`);
    assert.equal(r.sdud.file, null, `${k}: no manifest entry`);
  }
  // Four quarters found, with a year missing between two datasets.
  assert.match(o.sdud_year_gap, /not in a row: \[\(2024, 3\), \(2024, 4\), \(2026, 1\), \(2026, 2\)\]/);
});

pipelineTest('cachelib.ensure_assembled: a file its own check refuses is not kept and gets no manifest entry', () => {
  assert.match(o.assembled_refused.why, /not what it should be\. The new file was not kept; the cached copy and the manifest are as they were\./);
  assert.deepEqual([o.assembled_refused.files, o.assembled_refused.entry], [[], false]);
  assert.deepEqual(o.assembled_kept, { why: null, files: ['assembled.csv'] }, 'the same file, its check passed');
});

pipelineTest('fetch_sdud: the rebate program file must be one dataset, read cleanly, covering every quarter the utilization file uses', () => {
  assert.equal(o.sdud_refused_two_mdrp.code, 4);
  assert.match(o.sdud_refused_two_mdrp.err, /expected one 'Drug Products in the Medicaid Drug Rebate Program' dataset, found 2/);
  assert.equal(o.sdud_refused_mdrp_unit.code, 4);
  assert.match(o.sdud_refused_mdrp_unit.err, /an unexpected row \['00409000925', '2025', '1', 'each'\]/);
  assert.equal(o.sdud_refused_mdrp_unit.mdrp.file, null);
  assert.equal(o.sdud_refused_mdrp_missing_quarter.code, 4);
  assert.match(o.sdud_refused_mdrp_missing_quarter.err, /no unit types for 2025Q3/);
});

pipelineTest('fetch_sdud --require-online: a fallback to the cache says NOT REFRESHED for both files, and fails only when required', () => {
  assert.deepEqual([o.sdud_required.online, o.sdud_required.plain, o.sdud_required.code], [0, 0, 5]);
  assert.match(o.sdud_required.err, /NOT REFRESHED: mdrp, sdud/);
});

pipelineTest('build_drugs: medicaid_use sums each NDC\'s national units, prescriptions and amount reimbursed over the four quarters, as filed records with the rebate program unit types', () => {
  const b = o.built_sdud;
  const u = b.eliquis.units;
  // 6000 + 24000.5 + 3000 + 1500.25 units and 100 + 400 + 50 + 25 prescriptions; 2025 Q4 was suppressed.
  assert.equal(u.value, 34500.75);
  assert.deepEqual([u.kind, u.state, u.per, u.period, u.effective_date, u.source_file, u.as_of_date], ['quantity', 'filed', 'TAB', '2025-07-01/2026-06-30', '2025-07-01', 'sdud-national-2025q3-2026q2.csv', '2026-11-24']);
  assert.equal(b.eliquis.prescriptions.value, 575);
  assert.deepEqual([b.eliquis.prescriptions.kind, b.eliquis.prescriptions.per], ['count', 'prescription']);
  assert.deepEqual(b.eliquis.unit_types, ['TAB']);
  assert.equal(b.eliquis.suppressed_rows, 1);
  // Decision 94: the total amount reimbursed, $32,000 + $128,000 + $16,000 + $8,000, for the fill
  // rule's check of Medicaid's units against NADAC's dollars.
  const paid = b.eliquis.reimbursed;
  assert.deepEqual([paid.value, paid.kind, paid.state, paid.per, paid.period, paid.effective_date], [184000, 'usd', 'filed', undefined, '2025-07-01/2026-06-30', '2025-07-01']);
  assert.equal(b.ondansetron.reimbursed.value, 30);
  // Its unit type in the period only: the EA of 2025 Q1 is before it.
  assert.deepEqual([b.ondansetron.units.value, b.ondansetron.units.per, b.ondansetron.prescriptions.value, b.ondansetron.unit_types], [40, 'ML', 20, ['ML']]);
  // Every row suppressed: no numbers at all, never a zero.
  assert.deepEqual(b.metformin, { unit_types: ['TAB'], suppressed_rows: 2 });
  // Fee-for-service's own units and prescriptions (Utilization Type FFSU), the rest being managed care's.
  assert.deepEqual(b.eliquis.fee_for_service, [6000, 100]);
  assert.deepEqual(b.ondansetron.fee_for_service, [40, 20]);
  assert.equal('fee_for_service' in b.metformin, false, 'every row suppressed: no split to give');
  assert.equal(b.not_in_file, false);
  assert.deepEqual(b.counts, { rows: 3, rows_with_prescriptions: 2, rows_all_suppressed: 1, rows_by_unit_types: { 1: 3 }, file_rows: 9, file_suppressed_rows: 3, file_ndcs: 4, file_ndcs_not_in_nadac: 1 });
  assert.deepEqual(b.sdud, { name: 'CMS State Drug Utilization Data', source_file: 'sdud-national-2025q3-2026q2.csv', period: '2025-07-01/2026-06-30', as_of_date: '2026-11-24', quarters: SDUD_QUARTERS });
  assert.deepEqual(b.mdrp, { name: 'CMS Medicaid Drug Rebate Program product data', source_file: 'mdrp-unit-types-2025q1-2026q3.csv', period: null, newest_quarter: '2026Q3', dataset_id: 'mdrp1' });
});

pipelineTest('build_drugs: a State Drug Utilization Data file that is not four quarters of national rows stops the build', () => {
  assert.equal(o.build_sdud_three_quarters.code, 1);
  assert.match(o.build_sdud_three_quarters.err, /names 3 quarters, not 4/);
  assert.equal(o.build_sdud_other_state.code, 1);
  assert.match(o.build_sdud_other_state.err, /a row outside the national rows/);
});

// ---------------------------------------------------------------- N5 (decision 95): price over time

pipelineTest("fetch_nadac_year: NADAC's own file of Part D's data year, with its mid-year weekly file; a new Part D year takes the new year's file", () => {
  const ok = o.nadac_year_ok;
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(ok.entry, {
    file: 'nadac-fixture-d2024.csv',
    year: 2024,
    dataset_id: 'd2024',
    as_of_date: '2024-12-25',
    weeks_in_file: 3,
    mid_year_week: '2024-07-03',
    title: "NADAC (National Average Drug Acquisition Cost) 2024 (the year of Part D's data)",
  });
  assert.match(ok.out, /mid-year file {3}2024-07-03 {2}\(the first weekly file on or after 2024-07-01\)/);
  // The year rollover: Part D's data year 2025 takes NADAC's 2025 file, not 2024's or the newest.
  const next = o.nadac_year_rollover;
  assert.equal(next.code, 0, next.err);
  assert.equal(next.entry.year, 2025);
  assert.equal(next.entry.dataset_id, 'd2025');
  assert.equal(next.entry.mid_year_week, '2025-07-03');
  assert.equal(o.nadac_year_mid_week, '2024-07-03');
  // The manifest's own mid-year week is wrong and nothing else is: put right, with nothing downloaded.
  assert.deepEqual(o.nadac_year_mid_week_repaired, { code: 0, downloads: 0, mid_year_week: '2024-07-03' });
});

pipelineTest('fetch_nadac_year: no Part D year, no dataset for it, a week of another year or no week after 1 July is refused, and nothing is kept', () => {
  assert.equal(o.nadac_year_no_partd.code, 4);
  assert.match(o.nadac_year_no_partd.err, /no Part D data year; run tools\/fetch_partd\.py first/);
  assert.equal(o.nadac_year_missing_year.code, 4);
  assert.match(o.nadac_year_missing_year.err, /no NADAC dataset for 2022 found; the years found are \[2023, 2024, 2025, 2026\]/);
  assert.equal(o.nadac_year_other_year.code, 4);
  assert.match(o.nadac_year_other_year.err, /weekly files from 2024-01-03 to 2025-01-01, expected 2024 only/);
  assert.equal(o.nadac_year_no_july.code, 4);
  assert.match(o.nadac_year_no_july.err, /no weekly file on or after 2024-07-01/);
  for (const k of ['nadac_year_no_partd', 'nadac_year_missing_year', 'nadac_year_other_year', 'nadac_year_no_july']) assert.equal(o[k].entry.file, null, `${k}: nothing in the manifest`);
});

pipelineTest("build_drugs: nadac_same_year is each row's own filed NADAC in the mid-year weekly file of Part D's year, in today's unit; the stand-in measure is worked out from the file", () => {
  const y = o.built_same_year;
  // nadac_2024.csv: ELIQUIS at 4.80000, 5.10000 (effective 06/19/2024) and 5.10000 in the files of
  // 01/03, 07/03 and 12/25/2024.
  assert.deepEqual(y.eliquis, {
    value: 5.1,
    kind: 'usd',
    state: 'filed',
    reason: "Read from NADAC's 2024 file: this NDC's NADAC in its weekly file of 2024-07-03, dollars per EA.",
    source_name: 'CMS NADAC',
    source_url: 'https://data.medicaid.gov/dataset/d2024',
    source_file: 'nadac-fixture-12-25-2024.csv',
    effective_date: '2024-06-19',
    retrieved_date: '2026-10-17',
    as_of_date: '2024-07-03',
    per: 'EA',
  });
  assert.deepEqual(y.humulin, { value: 4.4, per: 'ML', effective_date: '2024-06-19', as_of_date: '2024-07-03', state: 'filed', source_file: 'nadac-fixture-12-25-2024.csv' });
  assert.equal(y.ondansetron_other_unit, false, 'priced per EA in 2024 and per ML today: no same-year figure');
  assert.equal(y.not_in_file, false);
  assert.deepEqual(y.counts, { rows: 3, rows_other_unit: 1 });
  // |mid − mean| ÷ mean over the three NDCs in every weekly file: ELIQUIS |5.1 − 5.0| ÷ 5.0 = 2%,
  // METFORMIN |0.018 − 0.018| = 0%, HUMULIN |4.4 − 4.1333| ÷ 4.1333 = 6.45%: median 2, nearest-rank
  // 90th percentile 6.5.
  assert.deepEqual(y.source, {
    name: 'CMS NADAC',
    source_file: 'nadac-fixture-12-25-2024.csv',
    data_year: 2024,
    weeks_in_file: 3,
    first_week: '2024-01-03',
    last_week: '2024-12-25',
    mid_year_week: '2024-07-03',
    ndcs_in_mid_year_week: 4,
    stand_in: { ndcs: 3, median_pct: 2, p90_pct: 6.5 },
    as_of_date: '2024-12-25',
  });
  // Every weekly file of the current year as runs [first week, last week, value, effective date].
  assert.deepEqual(y.weekly, [[0, 0, 5, '2026-09-16'], [1, 1, 5.52114, '2026-09-23']]);
  assert.deepEqual(y.weekly_columns, ['first week index', 'last week index', 'NADAC per unit', 'effective date']);
});

pipelineTest("build_drugs: a same-year file of another year than Part D's, or another mid-year week than the manifest's, stops the build (the year rollover)", () => {
  const a = o.build_same_year_other_year;
  assert.equal(a.code, 1);
  assert.equal(a.wrote, false);
  assert.match(a.err, /weekly files from 2025-01-03 to 2025-12-25, not all of 2024, Part D's data year\. Re-run tools\/fetch_nadac_year\.py\./);
  const b = o.build_same_year_mid_week;
  assert.equal(b.code, 1);
  assert.equal(b.wrote, false);
  assert.match(b.err, /the mid-year NADAC file of 2024 is 2024-07-03; the file's is 2024-07-10/);
});

pipelineTest("reverify_spotchecks: a same-year entry is read from NADAC's dataset of Part D's year at its mid-year week; data without that source leaves it to a person (decision 95)", () => {
  assert.equal(o.reverify_same_year_source_of, 'nadac_same_year');
  const r = o.reverify_same_year;
  assert.equal(r.code, 0, r.err);
  assert.equal(r.written, true);
  const e = r.checks.sy;
  assert.equal(e.value, 5.1);
  assert.equal(e.source_file, 'nadac-national-average-drug-acquisition-cost-12-31-2025.csv');
  assert.equal(e.verified_on, '2026-11-06');
  assert.match(e.verified_via, /datastore\/query\/d2025\/0\?conditions\[0\]\[property\]=ndc&conditions\[0\]\[value\]=00003089421&conditions\[1\]\[property\]=as_of_date&conditions\[1\]\[value\]=2025-07-02/);
  assert.match(e.note, /As of Date 2025-07-02, the mid-year week of nadac-national-average-drug-acquisition-cost-12-31-2025\.csv/);
  assert.ok(r.asked.every((u) => !u.includes('fbb83258')), 'never the current NADAC dataset');
  const d = o.reverify_same_year_disagrees;
  assert.equal(d.code, 1);
  assert.equal(d.written, false);
  const n = o.reverify_same_year_no_source;
  assert.equal(n.code, 0, n.err);
  assert.equal(n.written, false);
  assert.match(n.out, /No API, for a person \(docs\/HAND-CHECK\.md\): 1\n {2}sy/);
});
