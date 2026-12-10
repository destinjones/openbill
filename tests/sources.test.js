import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SOURCE_INFO, NADAC_EXPLANATION_CODES, NADAC_CARRIED_FORWARD_CODES, NADAC_STALE_AFTER_DAYS, NADAC_OUT_OF_DATE_AFTER_DAYS } from '../src/core/sources.js';
import { say } from '../src/core/words.js';

// Stage 2 adds the Medicare negotiated price file (F3) and the state Medicaid fee table (F4); N4
// (decision 94) adds State Drug Utilization Data and the rebate program's unit types; N5 (decision 95)
// adds NADAC's own file of Part D's data year.
const IDS = ['nadac', 'fda_ndc', 'partd', 'asp_limits', 'asp_crosswalk', 'mfp', 'medicaid_fees', 'sdud', 'mdrp', 'nadac_same_year'];

test('SOURCE_INFO covers every contract source with complete entries', () => {
  assert.deepEqual(Object.keys(SOURCE_INFO).sort(), [...IDS].sort());
  for (const id of IDS) {
    const s = SOURCE_INFO[id];
    assert.equal(s.id, id);
    for (const f of ['label', 'publisher', 'cadence', 'stale_note', 'measures']) {
      assert.equal(typeof s[f], 'string', `${id}.${f}`);
      assert.ok(s[f].trim().length > 0, `${id}.${f}`);
    }
    assert.ok(Number.isInteger(s.stale_after_days) && s.stale_after_days > 0, `${id}.stale_after_days`);
    assert.ok(['as_of_date', 'period_start', 'period_end'].includes(s.age_from), `${id}.age_from`);
    assert.match(s.measures, /\.$/, `${id}.measures is a sentence`);
    assert.ok(Object.isFrozen(s));
  }
  assert.ok(Object.isFrozen(SOURCE_INFO));
});

test('stale thresholds', () => {
  assert.equal(SOURCE_INFO.nadac.stale_after_days, 14);
  assert.equal(SOURCE_INFO.nadac.cadence, 'weekly');
  assert.equal(SOURCE_INFO.asp_limits.stale_after_days, 100);
  assert.equal(SOURCE_INFO.asp_crosswalk.stale_after_days, 100);
  assert.equal(SOURCE_INFO.asp_limits.age_from, 'period_start');
  // Part D: ~18 months after the data year ends to release, plus a year until the next one.
  assert.equal(SOURCE_INFO.partd.stale_after_days, 913);
  assert.equal(SOURCE_INFO.partd.age_from, 'period_end');
  assert.match(SOURCE_INFO.partd.stale_note, /18 months/);
  assert.equal(SOURCE_INFO.partd.cadence, 'annual');
  // N4 (decision 94): a quarter is posted about 150 days after it ends, the next about 92 days later.
  assert.equal(SOURCE_INFO.sdud.stale_after_days, 242);
  assert.equal(SOURCE_INFO.sdud.cadence, 'quarterly');
  assert.equal(SOURCE_INFO.mdrp.stale_after_days, 183);
  // N5 (decision 95): replaced with Part D's next data year, so stale when Part D's figure is.
  assert.equal(SOURCE_INFO.nadac_same_year.stale_after_days, SOURCE_INFO.partd.stale_after_days);
  assert.equal(SOURCE_INFO.nadac_same_year.cadence, 'annual');
});

// FX-03: NADAC is stale from 15 days and out of date past 60 (owner call: one constant each).
test('NADAC freshness tiers: stale after 14 days, out of date after 60', () => {
  assert.equal(NADAC_STALE_AFTER_DAYS, 14);
  assert.equal(NADAC_OUT_OF_DATE_AFTER_DAYS, 60);
  assert.equal(SOURCE_INFO.nadac.stale_after_days, NADAC_STALE_AFTER_DAYS);
  assert.equal(SOURCE_INFO.nadac.out_of_date_after_days, NADAC_OUT_OF_DATE_AFTER_DAYS);
  for (const id of IDS.filter((x) => x !== 'nadac')) assert.equal(SOURCE_INFO[id].out_of_date_after_days, undefined, id);
  assert.doesNotMatch(SOURCE_INFO.nadac.stale_note, /this week/i);
  assert.equal(SOURCE_INFO.mfp.label, say('source.mfp.name'));
  assert.equal(SOURCE_INFO.medicaid_fees.label, say('source.fees.name'));
});

// Contract (Rules the page applies, Freshness): age is counted from the NADAC as-of date, from
// the start of a Part B quarter, and from the end of the Part D data year.
test('age_from: NADAC file date, Part B quarter start, Part D data-year end', () => {
  assert.deepEqual(
    Object.fromEntries(Object.values(SOURCE_INFO).map((s) => [s.id, s.age_from])),
    // nadac_same_year (N5): its as-of date is its year's last weekly file, a week before Part D's year ends.
    { nadac: 'as_of_date', fda_ndc: 'as_of_date', partd: 'period_end', asp_limits: 'period_start', asp_crosswalk: 'period_start', mfp: 'as_of_date', medicaid_fees: 'as_of_date', sdud: 'period_end', mdrp: 'as_of_date', nadac_same_year: 'as_of_date' },
  );
});

// Codes 1 and 2 are the wording spec's (panel.code1, panel.code2; W15: the card said code 2 is
// not used while the panel gave its old meaning). Since the stage 2 review (F-A) the builder's
// table says the same for all six codes, and only code 4 counts as carried forward (facts
// nadac-16, nadac-17, nadac-19): a code-2 row is shown as filed, not as carried over.
test('NADAC explanation codes: 1 and 2 as the spec words them, all six match the builder wording', async (t) => {
  assert.equal(NADAC_EXPLANATION_CODES['1'], say('panel.code1').replace(/^code 1: /, ''));
  assert.equal(NADAC_EXPLANATION_CODES['2'], say('panel.code2').replace(/^code 2: /, ''));
  assert.deepEqual(Object.keys(NADAC_EXPLANATION_CODES), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual([...NADAC_CARRIED_FORWARD_CODES], ['4']);
  let py = '';
  try {
    py = await readFile(new URL('../tools/build_drugs.py', import.meta.url), 'utf8');
  } catch {
    // handled below
  }
  if (!/^EXPLANATION = \{/m.test(py)) {
    t.skip('tools/build_drugs.py has no EXPLANATION table to compare with');
    return;
  }
  for (const [code, text] of Object.entries(NADAC_EXPLANATION_CODES)) {
    assert.ok(py.includes(`"${code}": "${text}"`), `code ${code} wording differs from tools/build_drugs.py`);
  }
  assert.match(py, /^CARRIED_FORWARD = \{"4"\}$/m, 'the builder counts only code 4 as carried forward');
});
