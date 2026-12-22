#!/usr/bin/env node
// Do the pipeline tests fail when a rule in tools/*.py breaks? For each rule below this breaks it
// in a temporary copy of tools/ and tests/fixtures/pipeline/, runs the harness and
// tests/pipeline.test.js against that copy, and reports whether the tests noticed. It exits 1 if
// any mutant survives, or if a rule's text is gone from the source (a rename must update this).
// Not part of `node --test`: run it after changing a fetcher or a rule (decision 55).
//
// Usage: node tools/mutate_pipeline.mjs [id ...]
//        node tools/mutate_pipeline.mjs --check   only that each rule's text is still there, once
//        (tests/workflows.test.js runs this one: in pipeline.test.js it would notice every mutant itself)

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

// [id, file, the rule's text, what it becomes]
const MUTANTS = [
  ['P01-newest-quarter', 'fetch_asp.py', 'q = max(started)', 'q = min(started)'],
  ['P02-newest-nadac-year', 'fetch_nadac.py', 'year = max(candidates)[0]', 'year = min(candidates)[0]'],
  ['P03-newest-partd-period', 'fetch_partd.py', 'newest = max(f[0] for f in found)', 'newest = min(f[0] for f in found)'],
  ['P04-newest-nadac-week', 'build_drugs.py', 'if latest is None or week > latest:', 'if latest is None or week < latest:'],
  ['P05-etag-compare', 'cachelib.py', 'return now_headers.get("etag") == old.get("etag") and now_headers.get("last_modified") == old.get("last_modified")', 'return True'],
  ['P05b-etag-never-same', 'cachelib.py', 'return now_headers.get("etag") == old.get("etag") and now_headers.get("last_modified") == old.get("last_modified")', 'return False'],
  ['P06-hash-check', 'cachelib.py', 'if got != entry["sha256"]:', 'if False:'],
  // Decision 76: only explanation code 4 is carried forward; code 2 is shown as filed.
  ['P07-carried-codes', 'build_drugs.py', 'CARRIED_FORWARD = {"4"}', 'CARRIED_FORWARD = {"2", "4"}'],
  ['P08-positive-price', 'build_drugs.py', 'return d if d > 0 else None', 'return d if d >= 0 else None'],
  ['P09-nadac-header', 'fetch_nadac.py', 'if header != EXPECTED_COLUMNS:', 'if False:'],
  ['P10-quarter-in-file', 'fetch_asp.py', 'if eff and eff != period:', 'if False:'],
  ['P11-fda-link', 'fetch_fda_ndc.py', 'if spec["download_url"] not in page:', 'if False:'],
  ['P12-truncated', 'cachelib.py', 'if expected is not None and int(expected) != size:', 'if False:'],
  ['P13-partd-year-column', 'fetch_partd.py', 'if max(years) != year:', 'if False:'],
  ['P14-quarters-agree', 'build_drugs.py', 'sys.exit(f"Part B files are for different quarters: {limits_src[\'period\']} vs {xwalk_src[\'period\']}")', 'pass'],
  ['P15-as-of-agrees', 'build_drugs.py', 'sys.exit(f"Manifest says NADAC as of {nadac_src.get(\'as_of_date\')}, the file\'s newest week is {as_of}. Re-run fetch_nadac.py.")', 'pass'],
  // INFRA-04, -05, -15, -16, -17.
  ['Q01-reject-share', 'build_drugs.py', 'MAX_REJECT_SHARE = 0.005', 'MAX_REJECT_SHARE = 1.0'],
  ['Q02-quarter-started', 'fetch_asp.py', 'started = [', 'started = [q for q in complete] or ['],
  ['Q03-quarter-grace', 'fetch_asp.py', 'QUARTER_GRACE_DAYS = 10', 'QUARTER_GRACE_DAYS = 10000'],
  ['Q04-nadac-retitle', 'fetch_nadac.py', 'TITLE_RE = re.compile(r"\\bNADAC\\b.*\\b(20\\d{2})$")', 'TITLE_RE = re.compile(r"^NADAC \\(National Average Drug Acquisition Cost\\) (20\\d{2})$")'],
  ['Q05-nadac-age', 'fetch_nadac.py', 'if age > MAX_AS_OF_AGE_DAYS:', 'if False:'],
  ['Q06-validate-new-file', 'cachelib.py', 'if validate is not None:\n            validate(part)', 'pass'],
  ['Q07-shape-errors', 'cachelib.py', 'except SHAPE_ERRORS as e:\n        raise FetchError(f"the source\'s response', 'except ZeroDivisionError as e:\n        raise FetchError(f"the source\'s response'],
  ['Q08-require-online', 'cachelib.py', 'if args.require_online:', 'if False:'],
  ['Q09-partd-lookalike', 'fetch_partd.py', 'newer = [ds.get("title") for ds in lookalikes if _period_end(ds) > end]', 'newer = []'],
  ['Q10-asp-renamed-link', 'fetch_asp.py', 'LOOKS_LIKE_THESE_FILES_RE = re.compile(r"limit|pricing|crosswalk|hcpcs", re.I)', 'LOOKS_LIKE_THESE_FILES_RE = re.compile(r"NOTHING", re.I)'],
  // Decision 56: the rules the 2026-11 review found untested.
  ['Q11-asp-renamed-in-complete', 'fetch_asp.py', 'if x > q and x not in complete}', 'if x > q}'],
  ['Q12-asp-renamed-older', 'fetch_asp.py', 'if x > q and x not in complete}', 'if x not in complete}'],
  ['Q13-asp-finish', 'fetch_asp.py', 'return cachelib.finish(worst, args)', 'return worst'],
  ['Q14-partd-finish', 'fetch_partd.py', 'return cachelib.finish(0, args)', 'return 0'],
  ['Q15-fda-finish', 'fetch_fda_ndc.py', 'return cachelib.finish(worst, args)', 'return worst'],
  ['Q16-nadac-not-weekly', 'fetch_nadac.py', 'if m and not NOT_THE_WEEKLY_FILE_RE.search(title):', 'if m:'],
  ['Q17-nadac-age-after-fallback', 'fetch_nadac.py', 'if not args.offline and KEY not in cachelib.FELL_BACK:', 'if not args.offline:'],
  ['Q18-broken-stream-new', 'cachelib.py', 'zipfile.BadZipFile, zlib.error, EOFError)', 'zipfile.BadZipFile)'],
  ['Q19-broken-stream-cached', 'fetch_asp.py', 'except (FetchError, zipfile.BadZipFile, UnicodeDecodeError, zlib.error, EOFError) as e:', 'except (FetchError, zipfile.BadZipFile, UnicodeDecodeError) as e:'],
  // tools/check_refresh.py
  ['R01-min-rows', 'check_refresh.py', 'MIN_ROW_SHARE = 0.97', 'MIN_ROW_SHARE = 0.5'],
  ['R02-rejects', 'check_refresh.py', 'if c["reject_share"] > MAX_REJECT_SHARE:', 'if False:'],
  ['R03-big-move', 'check_refresh.py', 'if ratio >= BIG_MOVE or ratio <= 1 / BIG_MOVE:', 'if ratio > BIG_MOVE or ratio < 1 / BIG_MOVE:'],
  ['R04-big-move-down', 'check_refresh.py', 'if ratio >= BIG_MOVE or ratio <= 1 / BIG_MOVE:', 'if ratio >= BIG_MOVE:'],
  ['R05-max-movers', 'check_refresh.py', 'MAX_BIG_MOVERS = 20', 'MAX_BIG_MOVERS = 21'],
  ['R06-median', 'check_refresh.py', 'elif not MEDIAN_RANGE[0] <= m <= MEDIAN_RANGE[1]:', 'elif False:'],
  ['R07-accept-movers', 'check_refresh.py', 'if not accept_movers and len(c["big_movers"])', 'if len(c["big_movers"])'],
  ['R08-shared', 'check_refresh.py', 'MIN_SHARED_SHARE = 0.9', 'MIN_SHARED_SHARE = 0.0'],
  ['R08b-shared-edge', 'check_refresh.py', 'c["shared"] < MIN_SHARED_SHARE * c["rows_old"]', 'c["shared"] <= MIN_SHARED_SHARE * c["rows_old"]'],
  ['R09-older-week', 'check_refresh.py', 'elif isinstance(c["as_of_old"], str) and c["as_of_new"] < c["as_of_old"]:', 'elif False:'],
  ['R09b-no-week', 'check_refresh.py', 'if not isinstance(c["as_of_new"], str) or not c["as_of_new"]:', 'if not isinstance(c["as_of_new"], str):'],
  ['R10-no-counts', 'check_refresh.py', 'if c["rejected"] is None:', 'if False:'],
  ['R11-shift-share', 'check_refresh.py', 'MAX_SHIFT_SHARE = 0.05', 'MAX_SHIFT_SHARE = 0.5'],
  ['R11b-shift-move', 'check_refresh.py', 'SHIFT_MOVE = 1.5', 'SHIFT_MOVE = 1.6'],
  ['R11c-shift-down', 'check_refresh.py', 'if ratio >= SHIFT_MOVE or ratio <= 1 / SHIFT_MOVE:', 'if ratio >= SHIFT_MOVE:'],
  ['R11d-shift-accept', 'check_refresh.py', 'if not accept_movers and c["shared"] and c["shifted"]', 'if c["shared"] and c["shifted"]'],
  ['R12-bad-values', 'check_refresh.py', 'if isinstance(ndc, str) and positive_number(v):', 'if isinstance(ndc, str) and v is not None:'],
  ['R12b-positive', 'check_refresh.py', 'math.isfinite(v) and v > 0', 'math.isfinite(v)'],
  ['R12c-finite', 'check_refresh.py', 'math.isfinite(v) and v > 0', 'v > 0'],
  ['R12d-bool', 'check_refresh.py', 'and not isinstance(v, bool) and', 'and'],
  ['R12e-old-file', 'check_refresh.py', 'for which, bad in (("new", c["bad_new"]), ("previous", c["bad_old"])):', 'for which, bad in (("new", c["bad_new"]),):'],
  // tools/reverify_spotchecks.py
  ['S01-disagree', 'reverify_spotchecks.py', 'if mine is None or not same(got["value"], mine):', 'if False:'],
  ['S02-writes-on-disagree', 'reverify_spotchecks.py', 'if r["disagree"]:\n        print(f"{len(r[\'disagree\'])} spot checks disagree', 'if False:\n        print(f"{len(r[\'disagree\'])} spot checks disagree'],
  ['S03-dry-run', 'reverify_spotchecks.py', 'write = not args.dry_run and bool(r["done"])', 'write = bool(r["done"])'],
  ['S04-api-failure', 'reverify_spotchecks.py', 'except (FetchError, *cachelib.NETWORK_ERRORS) as e:', 'except ZeroDivisionError as e:'],
  ['S07-any-manufacturer', 'reverify_spotchecks.py', 'if r["Mftr_Name"] == "Overall":', 'if True:'],
  ['S06-no-second-ask', 'reverify_spotchecks.py', 'API_TRIES = 3', 'API_TRIES = 1'],
  ['S05-as-of-condition', 'reverify_spotchecks.py', '&conditions[1][property]=as_of_date&conditions[1][value]={self.as_of}', ''],
  ['S08-newest-result', 'reverify_spotchecks.py', 'i = max(range(len(results)), key=lambda k: str(results[k].get("effective_date") or ""))', 'i = 0'],
  ['S09-names-its-result', 'reverify_spotchecks.py', '-> results[{i}]:', '-> results[0]:'],
  ['S10-same-number', 'reverify_spotchecks.py', 'return Decimal(str(api).strip()) == Decimal(str(value))', 'return str(api).strip() == str(value)'],
  ['S11-next-page', 'reverify_spotchecks.py', 'if len(page) < PARTD_PAGE:\n                    break', 'break'],
  ['S12-page-limit', 'reverify_spotchecks.py', 'PARTD_MAX_PAGES = 20', 'PARTD_MAX_PAGES = 1'],
  ['S13-busy-only', 'reverify_spotchecks.py', 'if not tries_left or not re.match(r"HTTP (503|504) ", str(e)):', 'if not tries_left:'],
  ['S14-nadac-asks-again', 'reverify_spotchecks.py', 'results = read_api(url)["results"]', 'results = cachelib.get_json(url, timeout=120)["results"]'],
  ['S15-api-distribution', 'reverify_spotchecks.py', 'if m and str(d.get("format", "")).upper() == "API" and self.period_end in ends:', 'if m and self.period_end in ends:'],
  ['S16-part-b-source', 'reverify_spotchecks.py', 'if e["where"] == "part_b_codes":\n        return "asp_limits"', 'if False:\n        return "asp_limits"'],
  ['S17-not-in-data', 'reverify_spotchecks.py', 'if mine is None or not same(got["value"], mine):', 'if mine is not None and not same(got["value"], mine):'],
  // Schema /4: Medicare negotiated prices (F3) and the state dispensing fee table (F4).
  ['M01-mfp-one-link', 'fetch_mfp.py', 'if len(found) != 1:', 'if not found:'],
  ['M02-mfp-link-date', 'fetch_mfp.py', 'if link["posted"] and link["posted"] != as_of:', 'if False:'],
  ['M03-mfp-member-date', 'fetch_mfp.py', 'if stamp_date(m.group(1)) != meta["as_of_date"]:', 'if False:'],
  ['M04-mfp-header', 'fetch_mfp.py', 'if header != COLUMNS:', 'if False:'],
  ['M05-mfp-price-shape', 'fetch_mfp.py', 'if r[col] and not PRICE_RE.match(r[col]):', 'if False:'],
  ['M06-mfp-void', 'build_drugs.py', 'if end is not None and end < start:', 'if False:'],
  ['M07-mfp-overlap', 'build_drugs.py', 'if a[1] is None or b[0] <= a[1]:', 'if False:'],
  ['M08-mfp-by-ndc11', 'build_drugs.py', 'e = mfp_by9.get(ndc[:9])', 'e = mfp_by9.get(ndc[:9]) if ndc in mfp_by9.get(ndc[:9], {}).get("ndc11", ()) else None'],
  ['M09-mfp-reason', 'build_drugs.py', 'why = "other_ndc9_in_nadac" if e["selected_drug"] in drugs_in_nadac else "drug_not_in_nadac"', 'why = "drug_not_in_nadac"'],
  ['M10-mfp-both-prices', 'build_drugs.py', 'if (unit is None) != (day30 is None):', 'if False:'],
  ['M11-mfp-one-drug', 'build_drugs.py', 'if (e["selected_drug"], e["ingredient"] or "") != (r["Selected Drug Name"], r["Active Ingredient Name or Active Moiety Name"]):', 'if False:'],
  // The 2026-11-25 file: the undated address, rows with no dates and no price, one NDC-9 under two IPAYs.
  ['M12-mfp-served-date', 'fetch_mfp.py', 'if link["posted"] != as_of:', 'if False:'],
  ['M13-mfp-served-name', 'fetch_mfp.py', 's = SERVED_NAME_RE.match(served or "")', 's = SERVED_NAME_RE.match(served or "cms_negotiation_program_selected_drug_list_and_maximum_fair_price_data_file_20261125.zip")'],
  ['M14-mfp-undated-shape', 'fetch_mfp.py', 'if undated and (r["MFP End Date"] or r["Single MFP per 30 DES"] or r["NDC-9 MFP per Unit Price"]):', 'if False:'],
  ['M15-mfp-undated-build', 'build_drugs.py', 'if r["MFP End Date"] or r["Single MFP per 30 DES"] or r["NDC-9 MFP per Unit Price"]:', 'if False:'],
  ['M16-mfp-first-ipay', 'build_drugs.py', 'e["ipay"] = min(e["ipay"], ipay)', 'e["ipay"] = ipay'],
  ['M17-mfp-ipay-per-price', 'build_drugs.py', 'f"Selected for initial price applicability year {ipay}."', 'f"Selected for initial price applicability year {min(ipay, 2027)}."'],
  ['M18-mfp-same-price-two-ipays', 'build_drugs.py', 'if e["prices"].setdefault((start, end, unit, day30), ipay) != ipay:', 'if e["prices"].setdefault((start, end, unit, day30), ipay) != ipay and False:'],
  ['F01-fees-hash', 'fetch_medicaid_fees.py', 'if digest != header["sha256"] or size != int(header["bytes"]):', 'if False:'],
  ['F02-fees-quarter', 'fetch_medicaid_fees.py', 'if name != header["source_file"] or link["quarter"] != header["quarter_ending"]:', 'if False:'],
  ['F03-fees-one-link', 'fetch_medicaid_fees.py', 'if len(found) != 1:', 'if not found:'],
  ['F04-fees-import-check', 'fetch_medicaid_fees.py', '        check_pdf(src, header)', '        None'],
  ['F05-fees-build-pair', 'build_drugs.py', 'if (header["source_file"], header["sha256"], header["bytes"]) != (src["file"], src["sha256"], str(src["bytes"])):', 'if False:'],
  ['F06-fees-tier-flag', 'build_drugs.py', 'elif (r["fee_low"] != r["fee_high"]) != (r["tiered"] == "yes"):', 'elif False:'],
  ['F07-fees-both', 'build_drugs.py', 'if bool(r["fee_low"]) != bool(r["fee_high"]):', 'if False:'],
  ['F08-fees-formula', 'build_drugs.py', 'elif not r["formula"]:', 'elif False:'],
  ['F09-user-agent-last', 'cachelib.py', 'headers={**(headers or {}), "User-Agent": USER_AGENT}', 'headers={"User-Agent": USER_AGENT, **(headers or {})}'],
  ['F10-refused-hint-only', 'cachelib.py', 'hint = REFUSED_HINTS.get(key) if re.match(r"HTTP 40[13] ", str(e)) else None', 'hint = REFUSED_HINTS.get(key)'],
  ['F11-pdf-accept', 'cachelib.py', '"medicaid_fees": "application/pdf,*/*;q=0.8",', ''],
  // Stage 4: the cut-name join (decision 91) and the totals table (decision 92).
  ['T01-cut-length', 'build_drugs.py', 'CUT_NAME_LEN = 30', 'CUT_NAME_LEN = 29'],
  ['T02-cut-last-word', 'build_drugs.py', 'and c[:-1] == f[:-1] and f[-1].startswith(c[-1])', 'and c[:-1] == f[:-1]'],
  ['T03-cut-word-count', 'build_drugs.py', 'return bool(c) and len(c) == len(f) and', 'return bool(c) and'],
  ['T04-totals-no-otc', 'build_drugs.py', 'if idn and idn.get("proprietary_name") and not r["otc"]:', 'if idn and idn.get("proprietary_name"):'],
  ['T05-totals-exact-name', 'build_drugs.py', '        if k not in wanted:\n            continue\n', ''],
  // Decision 99: the rules the stage 4 review found untested.
  ['T06-totals-several-rows', 'build_drugs.py', '        if len(rs) != 1:\n            count["several_rows"] += 1', '        if len(rs) < 1:\n            count["several_rows"] += 1'],
  ['T07-totals-no-spending', 'build_drugs.py', '        if positive(r[f"Tot_Spndng_{year}"]) is None:', '        if False:'],
  ['T08-totals-name-spacing', 'build_drugs.py', '    return " ".join((s or "").split()).upper()', '    return (s or "").upper()'],
  ['T09-totals-starred-row', 'build_drugs.py', 'if f"{k}*" in overall or f"{k} *" in overall:', 'if False:'],
  ['C01-generic-cut-of-trade-row', 'build_drugs.py', '                if generic and kind == "generic" and not e["generic"]:\n                    continue\n', ''],
  ['C02-brand-takes-generic-row', 'build_drugs.py', 'if not generic and (kind != "brand" or e["generic"]):', 'if not generic and kind != "brand":'],
  ['C03-cut-ignores-release', 'build_drugs.py', '            if e["rel"] != R:\n                continue\n            for kind, cut in e["cut"]:', '            for kind, cut in e["cut"]:'],
  ['C04-cut-ambiguity-ignored', 'build_drugs.py', '        if len(hits) > 1:\n            return None, "ambiguous_cut_name"', '        if len(hits) > 99:\n            return None, "ambiguous_cut_name"'],
  ['C05-cut-star-length', 'build_drugs.py', '(len(b) == CUT_NAME_LEN + 1 and b.endswith("*"))', '(False)'],
  ['C06-cut-brand-otc', 'build_drugs.py', 'if not by_name and "cut_name" in C and row["rate_class"] != "G" and not row["otc"]:', 'if not by_name and "cut_name" in C and row["rate_class"] != "G":'],
  ['C07-cut-generic-substance', 'build_drugs.py', '                if not same_substance(ref, ingredients(cut["row"]["Gnrc_Name"], True)):', '                if False:'],
  ['C08-cut-generic-ions', 'build_drugs.py', '                    and not (ing and not ions_agree(ing, cut["g"]))):', '                    ):'],
  ['Y01-year-mid-week-repaired', 'fetch_nadac_year.py', 'or entry.get("mid_year_week") != mid)', ')'],
  ['Y02-sdud-year-gap', 'fetch_sdud.py', '(b["year"] * 4 + b["quarter"]) - (a["year"] * 4 + a["quarter"]) != 1', '(b["year"] * 4 + b["quarter"]) - (a["year"] * 4 + a["quarter"]) > 99'],
  ['Y03-assembled-check', 'cachelib.py', '        if validate is not None:\n            try:\n                validate(part_path, meta)', '        if False:\n            try:\n                validate(part_path, meta)'],
  ['Y04-fee-for-service', 'build_drugs.py', 'if c["Utilization Type"] == "FFSU":', 'if True:'],
];

const lines = (s) => s.replace(/\r\n/g, '\n');
if (process.argv.includes('--check')) {
  // Only that every rule's text is still in its file, once: a mutant whose text a change moved tests
  // nothing. tests/workflows.test.js runs this, so node --test says so (decision 99).
  const ids = new Set();
  let wrong = 0;
  for (const [id, file, from, to] of MUTANTS) {
    const n = lines(readFileSync(path.join(ROOT, 'tools', file), 'utf8')).split(from).length - 1;
    const why = ids.has(id) ? 'two mutants have this name' : n !== 1 ? `the rule's text is ${n} times in tools/${file}, not once` : from === to ? 'it changes nothing' : '';
    ids.add(id);
    if (why) {
      console.log(`${id}: ${why}`);
      wrong += 1;
    }
  }
  console.log(`${MUTANTS.length - wrong} of ${MUTANTS.length} mutants still name their rule.`);
  process.exit(wrong ? 1 : 0);
}

const only = process.argv.slice(2);
const chosen = only.length ? MUTANTS.filter((m) => only.includes(m[0])) : MUTANTS;
const work = mkdtempSync(path.join(tmpdir(), 'openbill-mutants-'));
let survivors = 0;
let missing = 0;
let lastCrash = false; // the harness stopped, rather than an assertion noticing: a weaker kill

function testsPass() {
  const r = spawnSync(process.execPath, ['--test', path.join(work, 'tests', 'pipeline.test.js')], { encoding: 'utf8', maxBuffer: 1 << 26 });
  lastCrash = /the harness stopped/.test(r.stdout);
  return r.status === 0;
}

function copyIn() {
  rmSync(path.join(work, 'tools'), { recursive: true, force: true });
  cpSync(path.join(ROOT, 'tools'), path.join(work, 'tools'), { recursive: true, filter: (p) => !/[\\/](cache|__pycache__)([\\/]|$)/.test(p) });
}

try {
  cpSync(path.join(ROOT, 'tests', 'fixtures', 'pipeline'), path.join(work, 'tests', 'fixtures', 'pipeline'), { recursive: true });
  cpSync(path.join(ROOT, 'tests', 'pipeline.test.js'), path.join(work, 'tests', 'pipeline.test.js'));
  copyIn();
  if (!testsPass()) {
    console.error('The tests fail before any mutation, so this run would prove nothing.');
    process.exit(2);
  }
  for (const [id, file, from, to] of chosen) {
    const p = path.join(work, 'tools', file);
    const source = lines(readFileSync(p, 'utf8'));
    if (!source.includes(from)) {
      console.log(`MISSING   ${id}: the rule's text is not in tools/${file}`);
      missing += 1;
      continue;
    }
    writeFileSync(p, source.replace(from, to));
    const survived = testsPass();
    writeFileSync(p, source);
    console.log(`${survived ? 'SURVIVED' : lastCrash ? 'crashed ' : 'killed  '}  ${id}`);
    if (survived) survivors += 1;
  }
} finally {
  if (existsSync(work)) rmSync(work, { recursive: true, force: true });
}
console.log(`${chosen.length - survivors - missing} of ${chosen.length} mutants killed.`);
process.exit(survivors || missing ? 1 : 0);
