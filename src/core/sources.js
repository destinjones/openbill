// What each source is, how often it is published and when it counts as stale.
// The ids match `sources` in data/drugs.json. Rendered on the page and on methodology.html.
// The `measures` sentences are the stage 2 wording spec's method.source.*.measures slots (see
// words.js), kept here because the build and the page read them from SOURCE_INFO.

import { say } from './words.js';

/**
 * A NADAC figure is stale from this many days after its file date plus one (15 days and more):
 * CMS posts a new file every week (FX-03; owner call 8). A default the owner may change.
 */
export const NADAC_STALE_AFTER_DAYS = 14;

/**
 * A NADAC figure more than this many days old is out of date: the card says not to rely on it
 * (FX-03 (c), the second tier; owner call 8). A default the owner may change.
 */
export const NADAC_OUT_OF_DATE_AFTER_DAYS = 60;

/**
 * @typedef {object} SourceInfo
 * @property {string} id               key in data/drugs.json → sources
 * @property {string} label            short label shown on the card
 * @property {string} publisher
 * @property {string} cadence          how often a new file is published
 * @property {number} stale_after_days age after which the figure is shown as stale
 * @property {'as_of_date'|'period_start'|'period_end'} age_from
 *           which date of a record the age is measured from (see freshness() in rules.js)
 * @property {string} stale_note       why that threshold, in plain English
 * @property {string} measures         one plain sentence: what the source measures
 * @property {number} [out_of_date_after_days] age after which the figure is out of date, the
 *           second freshness tier (NADAC only)
 */

/** @type {Readonly<Record<string, SourceInfo>>} */
export const SOURCE_INFO = Object.freeze({
  nadac: Object.freeze({
    id: 'nadac',
    label: 'CMS NADAC',
    publisher: 'Centers for Medicare & Medicaid Services, on data.medicaid.gov',
    cadence: 'weekly',
    stale_after_days: NADAC_STALE_AFTER_DAYS,
    out_of_date_after_days: NADAC_OUT_OF_DATE_AFTER_DAYS,
    age_from: 'as_of_date',
    stale_note: `NADAC is published every week. A file more than ${NADAC_STALE_AFTER_DAYS} days old means at least one weekly update was missed, so the price may have changed; more than ${NADAC_OUT_OF_DATE_AFTER_DAYS} days old, it is out of date and the card says not to rely on it.`,
    // facts: nadac-25, nadac-04
    measures: say('method.source.nadac.measures'),
  }),
  fda_ndc: Object.freeze({
    id: 'fda_ndc',
    label: 'FDA NDC Directory',
    publisher: 'U.S. Food and Drug Administration',
    cadence: 'daily',
    stale_after_days: 30,
    age_from: 'as_of_date',
    stale_note:
      'The FDA updates the directory every business day. It only supplies names and package details, which change slowly, so it is shown as stale after 30 days rather than after one missed day.',
    measures:
      'The FDA listing of each drug package: its NDC, brand and generic names, dosage form, strength, labeler and package description. It identifies drugs; it has no prices.',
  }),
  partd: Object.freeze({
    id: 'partd',
    label: 'Medicare Part D',
    publisher: 'Centers for Medicare & Medicaid Services, on data.cms.gov',
    cadence: 'annual',
    stale_after_days: 913,
    age_from: 'period_end',
    stale_note:
      'Part D spending is published once a year, about 18 months after the data year ends (about 548 days), and the next year follows about a year after that. So a data year is the newest one available until roughly 2.5 years (913 days) after it ends; older than that, a newer year should exist.',
    // facts: pd-01, pd-02, pd-03, pd-04, pd-20
    measures: say('method.source.partd.measures'),
  }),
  asp_limits: Object.freeze({
    id: 'asp_limits',
    label: 'Medicare Part B',
    publisher: 'Centers for Medicare & Medicaid Services, on cms.gov',
    cadence: 'quarterly',
    stale_after_days: 100,
    age_from: 'period_start',
    stale_note:
      'Part B payment limits are set for one calendar quarter (about 91 days). Once more than 100 days have passed since the quarter began, the next quarter’s file should be in use.',
    // facts: pb-01, pb-06, pb-16
    measures: say('method.source.partb.measures'),
  }),
  asp_crosswalk: Object.freeze({
    id: 'asp_crosswalk',
    label: 'Medicare Part B crosswalk',
    publisher: 'Centers for Medicare & Medicaid Services, on cms.gov',
    cadence: 'quarterly',
    stale_after_days: 100,
    age_from: 'period_start',
    stale_note:
      'The NDC-HCPCS crosswalk is published with each quarter’s payment limits. Once more than 100 days have passed since the quarter began, the next quarter’s file should be in use.',
    measures:
      'Which HCPCS billing code each NDC is paid under in Medicare Part B, and how many billing units are in one package of that NDC.',
  }),
  mfp: Object.freeze({
    id: 'mfp',
    label: say('source.mfp.name'), // facts: mfp-01, mfp-02
    publisher: 'Centers for Medicare & Medicaid Services, on cms.gov',
    // Not a fixed schedule: the same occasion as stale_note below. Worded to follow "New … files
    // come out" (rules.js) and "New file:" (methodology.js) alike; "as CMS updates it" read
    // "files come out as CMS updates it".
    cadence: 'when CMS adds, changes or ends a price',
    // A negotiated price is shown only on the dates its file row covers (method.rule.freshness);
    // the file's own age is shown, and a row that ended before today is out of date
    // (fresh.mfp.ended). 92 days: a quarter and a day.
    stale_after_days: 92,
    age_from: 'as_of_date',
    stale_note:
      'CMS replaces the negotiated price file when prices are added, changed or end. A price is shown only on the dates its row covers; a row whose end date has passed is out of date and a newer CMS file is needed.',
    // facts: mfp-02, mfp-33
    measures: say('method.source.mfp.measures'),
  }),
  medicaid_fees: Object.freeze({
    id: 'medicaid_fees',
    label: say('source.fees.name'), // facts: mcd-14
    publisher: 'Centers for Medicare & Medicaid Services, on medicaid.gov',
    cadence: 'quarterly',
    stale_after_days: 183,
    age_from: 'as_of_date',
    stale_note:
      'CMS updates its table of state Medicaid reimbursement each quarter. States change their dispensing fees rarely, so the table is shown as stale only after two quarters (183 days).',
    // facts: mcd-14, mcd-16, mcd-18
    measures: say('method.source.fees.measures'),
  }),
  // N4 (decision 94): Medicaid's average fill, from the national rows of the newest four quarters.
  sdud: Object.freeze({
    id: 'sdud',
    label: 'CMS State Drug Utilization Data',
    publisher: 'Centers for Medicare & Medicaid Services, on data.medicaid.gov',
    cadence: 'quarterly',
    // CMS posts a quarter about five months after it ends (2026 Q2, ended 2026-06-30, was posted
    // on 2026-11-24: 147 days) and the next one about a quarter later: 150 + 92 days.
    stale_after_days: 242,
    age_from: 'period_end',
    stale_note:
      'CMS posts each quarter of State Drug Utilization Data about five months after the quarter ends, and the next quarter about three months after that. So the newest four quarters should end no more than about 242 days ago; older than that, a newer quarter should exist.',
    // facts: sdud-01, sdud-02
    measures: say('method.source.sdud.measures'),
  }),
  mdrp: Object.freeze({
    id: 'mdrp',
    label: 'CMS Medicaid Drug Rebate Program product data',
    publisher: 'Centers for Medicare & Medicaid Services, on data.medicaid.gov',
    cadence: 'quarterly',
    stale_after_days: 183,
    age_from: 'as_of_date',
    stale_note:
      'CMS updates the rebate program product file each quarter. It only supplies the unit each NDC is counted in, which rarely changes, so it is shown as stale only after two quarters (183 days).',
    // facts: sdud-03
    measures: say('method.source.mdrp.measures'),
  }),
  // N5 (decision 95): NADAC's own file of Part D's data year, for the same-year check. It is as old
  // as Part D's data year and is replaced with it, so its age counts from its last weekly file, the
  // end of that year, with Part D's limit. No card shows a freshness chip for it: the check is about
  // a past year by design (owner call 95-6).
  nadac_same_year: Object.freeze({
    id: 'nadac_same_year',
    label: "CMS NADAC, Part D's data year",
    publisher: 'Centers for Medicare & Medicaid Services, on data.medicaid.gov',
    cadence: 'annual',
    stale_after_days: 913,
    age_from: 'as_of_date',
    stale_note:
      "This is NADAC's file of the year Part D's figures cover, read for the same-year check. It is replaced when Part D's next data year is published, about a year after this one, so it counts as stale when Part D's figure would: about 2.5 years (913 days) after its last weekly file.",
    // facts: nadac-34
    measures: say('method.source.nadac_same_year.measures'),
  }),
});

/**
 * NADAC "Explanation Code" meanings, from the NADAC data dictionary; codes 1 and 2 as the stage 2
 * wording spec gives them (panel.code1, panel.code2: CMS's methodology says code 2 is not
 * currently used, but the file still carries it). tools/build_drugs.py writes its own reasons.
 * @type {Readonly<Record<string, string>>}
 */
export const NADAC_EXPLANATION_CODES = Object.freeze({
  // facts: nadac-32
  1: say('panel.code1').replace(/^code 1: /, ''),
  // facts: nadac-17, nadac-18, nadac-19 (W15: the card contradicted its panel)
  2: say('panel.code2').replace(/^code 2: /, ''),
  3: 'the survey-based NADAC was adjusted for changes in published pricing, or after a help-desk inquiry',
  4: 'carried forward from the previous file',
  5: 'calculated based on package size',
  6: 'the CMS Covered Outpatient Drug Product File S/I/N drug category was not applied when grouping drugs for the calculation',
});

/**
 * Explanation codes that mean the NADAC was carried forward rather than newly surveyed: code 4 only.
 * Code 2's old meaning ("within 2%, carried forward") is from an out-of-date PDF and its rule was
 * removed from 2024-04-17; CMS's methodology says code 2 is not currently used (facts: nadac-16,
 * nadac-17, nadac-18, nadac-19). tools/build_drugs.py CARRIED_FORWARD is the same set.
 * @type {readonly string[]}
 */
export const NADAC_CARRIED_FORWARD_CODES = Object.freeze(['4']);

/**
 * data.medicaid.gov publishes each calendar year's NADAC files as one dataset, and its datastore
 * answers /api/1/datastore/query/<id>/0 by ndc and as_of_date. The ids, by year, as the
 * data.medicaid.gov metastore listed them on 2026-12-03; each was queried by hand that day for
 * NDC 00003089421 in its December file (decision 87). A dated link (#…&asof=) to a NADAC file
 * this page does not hold points at its year's dataset; a year not listed gets the dataset page
 * the data was built from.
 * @type {Readonly<Record<string, string>>}
 */
export const NADAC_DATASETS = Object.freeze({
  2021: 'd5eaf378-dcef-5779-83de-acdd8347d68e',
  2022: 'dfa2ab14-06c2-457a-9e36-5cb6d80f8d93',
  2023: '4a00010a-132b-4e4d-a611-543c9521280f',
  2024: '99315a95-37ac-4eee-946a-3c523b4c481e',
  2025: 'f38d0706-1239-442c-a3cc-40ef1b686ac0',
  2026: 'fbb83258-11c7-47f5-8b18-5f8e79f7e704',
});

/**
 * The data.cms.gov API distribution of Medicare Part D Spending by Drug, by data year: the same
 * dataset as the CSV, read row by row (/data-api/v1/dataset/<id>/data, filtered by Brnd_Name,
 * Gnrc_Name and Mftr_Name). tools/reverify_spotchecks.py finds it in the CMS catalog; the id for
 * the data year in data/drugs.json must be here (tests/cite.test.js), or the card gives no Part D
 * link to check (decision 87).
 * @type {Readonly<Record<string, string>>}
 */
export const PARTD_API_DATASETS = Object.freeze({
  2024: '7e0b4365-fd63-4a29-8f5e-e0ac9f66a81b',
});
