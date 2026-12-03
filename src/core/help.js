// Help paying: official routes only (feature N6, decision 79). When a reader sees a figure and
// cannot pay, the card's "Help paying for this" block and the static /help/ page list the routes
// the government itself publishes: Extra Help, the limits in Medicare drug coverage (Part D), the
// Medicare Prescription Payment Plan, the $35 limit on covered insulin, free SHIP counseling, the
// state Medicaid agency, and generic drugs.
//
// Nothing here decides who qualifies: no income field, no checker, no result. A route says "you
// may qualify" and gives the published limits with their year; each program decides.
//
// Every sentence, figure and phone number below was read from the page it links to on
// HELP_RETRIEVED. The quoted sentence behind each dollar figure is in that figure's record (its
// reason, below) and in decision 81's table of quotes; a sentence here keeps the page's meaning in
// plainer words. Every dollar figure is a price record
// (provenance.js) in the published state, from that page, for the calendar year the page gives
// it for (its period); a figure whose year has passed shows the stale chip (helpView), and is
// still shown. The figures roll each January 1, so the table is read again every year: a data
// file from a later year than HELP_RETRIEVED fails tests/help.test.js until it is.
//
// Links go only to HELP_HOSTS. Never a discount card, coupon, drug maker's program, pharmacy site,
// or any other commercial page. Phone numbers are shown only when read on the linked page.
//
// DOM-free and pure: today is passed in; nothing reads the clock or the network.

import { makeRecord } from './provenance.js';
import { formatMoney } from './money.js';
import { NOT_YOUR_PRICE } from './words.js';
import { isIsoDate } from './dates.js';

/** The hosts a help link may go to (a subdomain of one counts as that host). */
export const HELP_HOSTS = Object.freeze(['medicare.gov', 'cms.gov', 'medicaid.gov', 'ssa.gov', 'hrsa.gov', 'fda.gov', 'acl.gov', 'shiphelp.org']);

/** The day every sentence, figure and phone number here was read from its page. */
export const HELP_RETRIEVED = '2026-12-02';

/** The FDA Established Pharmacologic Classes that make a product an insulin here, matched exactly. */
export const INSULIN_CLASSES = Object.freeze(['Insulin [EPC]', 'Insulin Analog [EPC]']);

/**
 * The line an insulin card and an insulin drug page show outside the closed block. It keeps the
 * page's own qualifier, "(other costs may apply)", so it never reads as all a reader pays (review C5).
 */
export const INSULIN_LINE = 'Medicare limits covered insulin to no more than $35 for a one-month supply of each product. Other costs may apply.';

/** The closed block's summary on the card. */
export const HELP_SUMMARY = 'Help paying for this';

/** The first line inside the block, and the /help/ page's lede. */
export const HELP_INTRO = 'Government programs that may help. Each one decides who qualifies; OpenBill does not.';

/** The pages read, by id: the URL, the site and the page's own title. */
export const HELP_PAGES = Object.freeze({
  extra_help: Object.freeze({ url: 'https://www.medicare.gov/basics/costs/help/drug-costs', site: 'Medicare.gov', title: 'Help with drug costs' }),
  part_d: Object.freeze({ url: 'https://www.medicare.gov/health-drug-plans/part-d/basics/costs', site: 'Medicare.gov', title: 'How much does Medicare drug coverage cost?' }),
  payment_plan: Object.freeze({ url: 'https://www.medicare.gov/prescription-payment-plan', site: 'Medicare.gov', title: 'What’s the Medicare Prescription Payment Plan?' }),
  insulin: Object.freeze({ url: 'https://www.medicare.gov/coverage/insulin', site: 'Medicare.gov', title: 'Insulin' }),
  ship: Object.freeze({ url: 'https://www.shiphelp.org/', site: 'shiphelp.org', title: 'Get Medicare help from your local SHIP program' }),
  medicaid: Object.freeze({ url: 'https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip', site: 'Medicaid.gov', title: 'Where Can People Get Help With Medicaid & CHIP?' }),
  generics: Object.freeze({ url: 'https://www.fda.gov/drugs/generic-drugs/generic-drugs-questions-answers', site: 'FDA', title: 'Generic Drugs: Questions & Answers' }),
  orange_book: Object.freeze({ url: 'https://www.fda.gov/drugs/drug-approvals-and-databases/approved-drug-products-therapeutic-equivalence-evaluations-orange-book', site: 'FDA', title: 'Approved Drug Products with Therapeutic Equivalence Evaluations | Orange Book' }),
});

/**
 * One dollar figure as a record: published, from its page, for one calendar year, read on
 * HELP_RETRIEVED. `quote` is the page's own sentence (or sentences), kept in the record's reason (decision 81
 * lists them too). A figure the page gives with no year or date (`undated`) has no period: it is
 * in force on the day it was read, so its effective and as-of dates are HELP_RETRIEVED (review
 * C4), and `year` only says when the yearly re-read is due (helpStale).
 */
function figure(id, value, year, page, quote, { undated = false } = {}) {
  const p = HELP_PAGES[page];
  const dates = undated
    ? { effective_date: HELP_RETRIEVED, as_of_date: HELP_RETRIEVED }
    : { effective_date: `${year}-01-01`, period: `${year}-01-01/${year}-12-31` };
  return Object.freeze({
    id,
    year,
    record: makeRecord({
      value,
      kind: 'usd',
      state: 'published',
      reason: `Read on ${p.site}, “${p.title}”, on ${HELP_RETRIEVED}: ${[].concat(quote).map((q) => `“${q}”`).join(' and ')}${undated ? ' The page gives no start or end date for it, so it is shown as in force on the day it was read.' : ''}`,
      source_name: p.site,
      source_url: p.url,
      source_file: `page “${p.title}”`,
      retrieved_date: HELP_RETRIEVED,
      ...dates,
    }),
  });
}

const EH_TABLE = 'Income and resource limits in 2026: Individual $23,940 $18,090; Married couple $32,460 $36,100';
const PD_OOP = 'until your out-of-pocket spending on covered Part D drugs reaches $2,100 in 2026 ($2,400 in 2027)';
const PD_DEDUCTIBLE = 'No Medicare drug plan may have a deductible more than $615 in 2026 ($700 in 2027), and some plans have no deductible.';
// The page's lead line, with the qualifier INSULIN_LINE keeps (review C5), then its Costs sentence.
const INSULIN_LEAD = 'No more than $35 for a one-month supply of each Part B- and Part D-covered insulin product (other costs may apply)';
const INSULIN_QUOTE = 'The cost of a one-month supply of each Part B- and Part D-covered insulin product is no more than $35, and you don’t have to pay a deductible for insulin.';

/** Every dollar figure, by id. */
export const HELP_FIGURES = Object.freeze({
  eh_income_one: figure('eh_income_one', 23940, 2026, 'extra_help', EH_TABLE),
  eh_resources_one: figure('eh_resources_one', 18090, 2026, 'extra_help', EH_TABLE),
  eh_income_couple: figure('eh_income_couple', 32460, 2026, 'extra_help', EH_TABLE),
  eh_resources_couple: figure('eh_resources_couple', 36100, 2026, 'extra_help', EH_TABLE),
  pd_oop_2026: figure('pd_oop_2026', 2100, 2026, 'part_d', PD_OOP),
  pd_oop_2027: figure('pd_oop_2027', 2400, 2027, 'part_d', PD_OOP),
  pd_deductible_2026: figure('pd_deductible_2026', 615, 2026, 'part_d', PD_DEDUCTIBLE),
  pd_deductible_2027: figure('pd_deductible_2027', 700, 2027, 'part_d', PD_DEDUCTIBLE),
  // The page gives no year or date: the limit is the rule it states, in force when it was read.
  // `2026` is the year it was read in, for the yearly re-read only; no period is claimed (review C4).
  insulin_35: figure('insulin_35', 35, 2026, 'insulin', [INSULIN_LEAD, INSULIN_QUOTE], { undated: true }),
});

const F = HELP_FIGURES;

/**
 * A phone number read on the route's own page: the words before it, the number as the link shows
 * it, its tel: form, and the TTY number when the page gives one.
 */
function phone(lead, number, tty) {
  // The digits of the number in brackets when there is one ("1-800-MEDICARE (1-800-633-4227)"),
  // else of the number; a three-digit relay number (711) is dialled as it is.
  const tel = (n) => {
    const inner = /\(([^)]*)\)/.exec(n);
    const digits = (inner ? inner[1] : n).replace(/\D/g, '');
    if (/^\d{3}$/.test(digits)) return digits;
    if (/^1\d{10}$/.test(digits)) return `+${digits}`;
    throw new Error(`help: cannot dial ${JSON.stringify(n)}`);
  };
  return Object.freeze({ lead, number, tel: tel(number), tty: tty || null, ttyTel: tty ? tel(tty) : null });
}

/**
 * The routes, in the order the block lists them. Each has a name, its page (the source of every
 * sentence, figure and number in it), its sentences, at most one table of figures, notes, the
 * links (on HELP_HOSTS only) and the phone numbers. `card: false` routes are on /help/ only; the
 * insulin route shows on an insulin card as INSULIN_LINE instead.
 */
export const HELP_ROUTES = Object.freeze([
  Object.freeze({
    id: 'extra-help',
    name: 'Extra Help',
    page: 'extra_help',
    card: true,
    lines: Object.freeze([
      'A Medicare program that helps people with limited income and resources pay the premiums, deductibles, coinsurance and other costs of Medicare drug coverage (Part D).',
      'You may qualify if your income and resources are below these limits. Some people get Extra Help automatically; others have to apply.',
    ]),
    table: Object.freeze({
      caption: 'Extra Help limits in 2026',
      year: 2026,
      cols: Object.freeze([Object.freeze({ label: 'Income' }), Object.freeze({ label: 'Resources' })]),
      rows: Object.freeze([
        Object.freeze({ label: 'One person', cells: Object.freeze([F.eh_income_one, F.eh_resources_one]) }),
        Object.freeze({ label: 'Married couple', cells: Object.freeze([F.eh_income_couple, F.eh_resources_couple]) }),
      ]),
    }),
    notes: Object.freeze([
      'Income limits are higher in Alaska and Hawaii.',
      'Extra Help is not available in Puerto Rico, the U.S. Virgin Islands, Guam, the Northern Mariana Islands or American Samoa. Other programs there help people with limited income and resources: ask the Medical Assistance (Medicaid) office.',
    ]),
    links: Object.freeze([Object.freeze({ page: 'extra_help', text: 'Extra Help on Medicare.gov, and how to apply' })]),
    phones: Object.freeze([
      phone('Already get Extra Help but think you are paying the wrong amount? Call', '1-800-MEDICARE (1-800-633-4227)', '1-877-486-2048'),
      phone('Qualify for Extra Help or Medicaid but not in a Medicare drug plan yet? Medicare’s LI NET program gives temporary Part D coverage. Call', '1-800-783-1307', '711'),
    ]),
  }),
  Object.freeze({
    id: 'part-d-limits',
    name: 'Limits in Medicare drug coverage (Part D)',
    page: 'part_d',
    card: true,
    lines: Object.freeze([
      'Once your out-of-pocket spending on covered Part D drugs reaches the yearly limit, you pay nothing more for covered Part D drugs for the rest of the calendar year.',
      'No Medicare drug plan may have a deductible higher than the limit below, and some have none.',
    ]),
    table: Object.freeze({
      caption: 'Part D limits by year',
      year: null,
      cols: Object.freeze([Object.freeze({ label: '2026', year: 2026 }), Object.freeze({ label: '2027', year: 2027 })]),
      rows: Object.freeze([
        Object.freeze({ label: 'Out-of-pocket limit', cells: Object.freeze([F.pd_oop_2026, F.pd_oop_2027]) }),
        Object.freeze({ label: 'Highest deductible', cells: Object.freeze([F.pd_deductible_2026, F.pd_deductible_2027]) }),
      ]),
    }),
    notes: Object.freeze([NOT_YOUR_PRICE]),
    links: Object.freeze([Object.freeze({ page: 'part_d', text: 'Costs for Medicare drug coverage on Medicare.gov' })]),
    phones: Object.freeze([]),
  }),
  Object.freeze({
    id: 'payment-plan',
    name: 'Medicare Prescription Payment Plan',
    page: 'payment_plan',
    card: true,
    lines: Object.freeze([
      'Spreads your out-of-pocket costs for covered drugs across the calendar year: your plan sends a monthly bill instead of you paying the pharmacy.',
      'It does not save you money or lower your drug costs. Every Medicare drug plan offers it, and there is no cost to take part.',
    ]),
    table: null,
    notes: Object.freeze([]),
    links: Object.freeze([Object.freeze({ page: 'payment_plan', text: 'The Payment Plan on Medicare.gov' })]),
    phones: Object.freeze([]),
  }),
  Object.freeze({
    id: 'insulin',
    name: 'Insulin with Medicare',
    page: 'insulin',
    card: false,
    lines: Object.freeze([INSULIN_LINE, 'You do not pay a deductible for it.']),
    table: Object.freeze({
      caption: 'The insulin limit',
      year: 2026,
      cols: Object.freeze([Object.freeze({ label: 'Most you pay' })]),
      rows: Object.freeze([Object.freeze({ label: 'One-month supply of each covered insulin', cells: Object.freeze([F.insulin_35]) })]),
    }),
    notes: Object.freeze([NOT_YOUR_PRICE]),
    links: Object.freeze([Object.freeze({ page: 'insulin', text: 'Insulin coverage on Medicare.gov' })]),
    phones: Object.freeze([]),
  }),
  Object.freeze({
    id: 'ship',
    name: 'Free Medicare counseling (SHIP)',
    page: 'ship',
    card: true,
    lines: Object.freeze(['Your State Health Insurance Assistance Program (SHIP) gives free one-on-one Medicare counseling, including help applying for Extra Help.']),
    table: null,
    notes: Object.freeze([]),
    links: Object.freeze([Object.freeze({ page: 'ship', text: 'Find your SHIP on shiphelp.org' })]),
    phones: Object.freeze([]),
  }),
  Object.freeze({
    id: 'medicaid',
    name: 'Medicaid',
    page: 'medicaid',
    card: true,
    lines: Object.freeze(['To apply for Medicaid, or to see if you are eligible, contact your state Medicaid agency.']),
    table: null,
    notes: Object.freeze([]),
    links: Object.freeze([Object.freeze({ page: 'medicaid', text: 'Find your state Medicaid agency on Medicaid.gov' })]),
    phones: Object.freeze([]),
  }),
  Object.freeze({
    id: 'generics',
    name: 'A generic or a lower-cost drug',
    page: 'generics',
    card: true,
    lines: Object.freeze([
      'Ask your doctor if you can take a generic drug, or a cheaper brand-name drug if there is one.',
      'FDA says a generic is made to be the same as the brand-name drug in dosage form, safety, strength, route, quality, performance and intended use. Its Orange Book shows whether a drug has a generic version.',
    ]),
    table: null,
    notes: Object.freeze([]),
    links: Object.freeze([
      Object.freeze({ page: 'generics', text: 'Generic drugs: questions and answers, FDA' }),
      Object.freeze({ page: 'orange_book', text: 'The Orange Book, FDA' }),
    ]),
    phones: Object.freeze([]),
  }),
]);

/**
 * The page each route's sentences come from, besides its own (decision 79): the SHIP sentence
 * also rests on Medicare.gov's "free help applying", and the first generics sentence on
 * Medicare.gov's "Ask your doctor if you can take a generic drug".
 */
export const HELP_ALSO_READ = Object.freeze({ ship: Object.freeze(['extra_help']), generics: Object.freeze(['extra_help']) });

/**
 * True when a URL is an https:// page on one of HELP_HOSTS (or a subdomain of one).
 * @param {*} url
 * @returns {boolean}
 */
export function isHelpHost(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return HELP_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const rowsOf = (product) => (Array.isArray(product) ? product : product && Array.isArray(product.rows) ? product.rows : []);
const classesOf = (r) => (r && r.identity && Array.isArray(r.identity.pharm_classes) ? r.identity.pharm_classes : []);
const insulinRow = (r) => classesOf(r).some((c) => typeof c === 'string' && INSULIN_CLASSES.includes(c.trim()));
const fdaName = (r) => (r && r.identity && typeof r.identity.nonproprietary_name === 'string' ? r.identity.nonproprietary_name.trim().toUpperCase() : '');

/**
 * The FDA nonproprietary names of the rows FDA classes as an insulin (INSULIN_CLASSES), from the
 * data: "INSULIN HUMAN", "INSULIN GLARGINE" … isInsulin() uses them for a product FDA lists with
 * no class at all (review C6: the Afrezza kits, "INSULIN HUMAN", an inhaled insulin Part D covers).
 * @param {{ rows: object[] }[]} products
 * @returns {Set<string>}
 */
export function insulinNames(products) {
  const out = new Set();
  for (const p of Array.isArray(products) ? products : []) for (const r of rowsOf(p)) if (insulinRow(r) && fdaName(r)) out.add(fdaName(r));
  return out;
}

/**
 * True for an insulin: a row's identity.pharm_classes has "Insulin [EPC]" or "Insulin Analog
 * [EPC]" exactly; or, when no row of the product has any FDA class, every row with an FDA name
 * has one of `names` (insulinNames(): the names FDA classes as an insulin elsewhere in the data).
 * A NADAC name is never used, and a product with another class is never one, so a
 * Glucose-dependent Insulinotropic Polypeptide agonist is not one.
 * @param {{ rows: object[] }|object[]} product a product ({ name, rows }) or its rows
 * @param {Set<string>} [names] insulinNames() of the whole data
 * @returns {boolean}
 */
export function isInsulin(product, names) {
  const rows = rowsOf(product);
  if (rows.some(insulinRow)) return true;
  if (!(names instanceof Set) || rows.some((r) => classesOf(r).length)) return false;
  const named = rows.map(fdaName).filter(Boolean);
  return named.length > 0 && named.every((n) => names.has(n));
}

/**
 * A dollar figure as the page writes it: whole dollars without cents ("$23,940", "$35").
 * @param {{ record: { value: number } }} fig
 * @returns {string}
 */
export function helpAmount(fig) {
  return formatMoney(fig.record.value).replace(/\.00$/, '');
}

function yearOf(iso) {
  if (!isIsoDate(iso)) throw new RangeError(`helpView needs today as YYYY-MM-DD, got ${JSON.stringify(iso)}`);
  return Number(iso.slice(0, 4));
}

/**
 * True when a year's figures are past: the year is before today's.
 * @param {number|null} year
 * @param {string} todayIso
 * @returns {boolean}
 */
export function helpStale(year, todayIso) {
  return Number.isInteger(year) && year < yearOf(todayIso);
}

/**
 * What a renderer needs: the routes for the card (card: true) or for /help/ (all), each with its
 * page, links and phones resolved, and every table cell's amount, record and stale flag worked out
 * for today. `stale` on a table means its one year has passed; on a column, that column's year.
 * @param {string} todayIso
 * @param {{ page?: boolean }} [opts] page: true for /help/ (every route)
 */
export function helpView(todayIso, { page = false } = {}) {
  yearOf(todayIso);
  const routes = HELP_ROUTES.filter((r) => page || r.card).map((r) => ({
    id: r.id,
    name: r.name,
    source: HELP_PAGES[r.page],
    lines: r.lines,
    notes: r.notes,
    links: r.links.map((l) => ({ url: HELP_PAGES[l.page].url, text: l.text })),
    phones: r.phones,
    table: r.table
      ? {
          caption: r.table.caption,
          stale: helpStale(r.table.year, todayIso),
          state: 'published',
          cols: r.table.cols.map((c) => ({ label: c.label, stale: helpStale(c.year ?? null, todayIso) })),
          rows: r.table.rows.map((row) => ({
            label: row.label,
            cells: row.cells.map((f) => ({ id: f.id, text: helpAmount(f), record: f.record, stale: helpStale(f.year, todayIso) })),
          })),
        }
      : null,
  }));
  return { summary: HELP_SUMMARY, intro: HELP_INTRO, retrieved: HELP_RETRIEVED, routes };
}

/**
 * The insulin line for an insulin card or page: the sentence, its figure (with its stale flag)
 * and the page it was read on.
 * @param {string} todayIso
 */
export function insulinView(todayIso) {
  const f = F.insulin_35;
  return { text: INSULIN_LINE, notYours: NOT_YOUR_PRICE, record: f.record, stale: helpStale(f.year, todayIso), source: HELP_PAGES.insulin, retrieved: HELP_RETRIEVED };
}

/**
 * Every string a reader can see from this module, for the banned-phrase and commercial-word tests.
 * @returns {string[]}
 */
export function helpTexts() {
  const out = [INSULIN_LINE, HELP_SUMMARY, HELP_INTRO];
  for (const r of HELP_ROUTES) {
    out.push(r.name, ...r.lines, ...r.notes, ...r.links.map((l) => l.text));
    for (const p of r.phones) out.push(p.lead, p.number, p.tty || '');
    if (r.table) out.push(r.table.caption, ...r.table.cols.map((c) => c.label), ...r.table.rows.map((x) => x.label));
  }
  for (const p of Object.values(HELP_PAGES)) out.push(p.site, p.title);
  return out.filter(Boolean);
}
