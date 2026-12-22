// Help paying: official routes only (feature N6, decision 79). src/core/help.js and the static
// page src/build/helppage.js: every figure is a valid published record that matches the sentence
// it was read from, every link goes to a government host (or the SHIP locator), a year that has
// passed gets the stale chip, the insulin line follows FDA's class exactly, no banned or commercial
// word appears, and the page has no script and the site's CSP. The card's block is checked in the
// browser (tests/browser/openbill.spec.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';

import {
  HELP_HOSTS,
  HELP_RETRIEVED,
  HELP_PAGES,
  HELP_FIGURES,
  HELP_ROUTES,
  HELP_ALSO_READ,
  HELP_SUMMARY,
  INSULIN_CLASSES,
  INSULIN_LINE,
  isHelpHost,
  isInsulin,
  insulinNames,
  helpAmount,
  helpStale,
  helpView,
  insulinView,
  helpTexts,
} from '../src/core/help.js';
import { validateRecord } from '../src/core/provenance.js';
import { NOT_YOUR_PRICE } from '../src/core/words.js';
import { FAVICON } from '../src/core/config.js';
import { parsePeriod } from '../src/core/dates.js';
import { readData } from '../tools/site.mjs';
import { buildModel, SITE_CSP, TITLE_TARGET, META_MAX } from '../src/build/drugpage.js';
import { renderHelpPage, HELP_PATH, HELP_TITLE, HELP_META } from '../src/build/helppage.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';

// The stage 2 brief's banned phrases (as tests/words.test.js holds them), and the commercial names
// and words that must never appear in a help route: no discount card, coupon, maker's program or
// pharmacy-site price, ever (decision 79).
const BANNED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
const COMMERCIAL = ['trumprx', 'goodrx', 'singlecare', 'wellrx', 'buzzrx', 'rxsaver', 'blink health', 'mark cuban', 'costplus', 'coupon', 'discount card', 'savings card', 'copay card', 'co-pay card', 'manufacturer', 'drug maker', 'drugmaker', 'patient assistance', 'sponsored', 'affiliate', 'sign up', 'free trial'];
const norm = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'");
const hits = (list, s) => list.filter((w) => norm(s).includes(w));

const ALL_FIGURES = Object.values(HELP_FIGURES);

// ---------------------------------------------------------------- records

test('every figure is a valid record: published, from its page, for one calendar year, read on HELP_RETRIEVED', () => {
  assert.equal(ALL_FIGURES.length, 9);
  for (const f of ALL_FIGURES) {
    const r = f.record;
    assert.deepEqual(validateRecord(r), [], f.id);
    assert.ok(Object.isFrozen(r), f.id);
    assert.equal(r.kind, 'usd', f.id);
    assert.equal(r.state, 'published', f.id);
    assert.equal(r.retrieved_date, HELP_RETRIEVED, f.id);
    if (f.id === 'insulin_35') {
      // Review C4: the insulin page gives no year or date, so no period is claimed (it used to say
      // "eff. 2026-01-01 to 2026-12-31"): in force on the day it was read, and the reason says so.
      assert.equal(r.period, undefined, f.id);
      assert.equal(r.effective_date, HELP_RETRIEVED, f.id);
      assert.equal(r.as_of_date, HELP_RETRIEVED, f.id);
      assert.match(r.reason, /gives no start or end date/, f.id);
    } else {
      assert.equal(r.effective_date, `${f.year}-01-01`, f.id);
      assert.deepEqual(parsePeriod(r.period), { start: `${f.year}-01-01`, end: `${f.year}-12-31` }, f.id);
    }
    const page = Object.values(HELP_PAGES).find((p) => p.url === r.source_url);
    assert.ok(page, `${f.id}: its source_url is one of the pages read`);
    assert.equal(r.source_name, page.site, f.id);
    assert.ok(Number.isInteger(r.value) && r.value > 0, `${f.id}: whole dollars, as the page writes them`);
  }
});

test('each figure is in the sentence it was read from, with its year', () => {
  for (const f of ALL_FIGURES) {
    const amount = helpAmount(f);
    assert.match(amount, /^\$\d{1,3}(,\d{3})*$/, f.id);
    assert.ok(f.record.reason.includes(amount), `${f.id}: ${amount} in ${f.record.reason}`);
    assert.ok(f.record.reason.includes(HELP_RETRIEVED), f.id);
    // The page states the year beside the figure, except the insulin limit, a standing rule read as in force in 2026.
    if (f.id !== 'insulin_35') assert.ok(f.record.reason.includes(String(f.year)), `${f.id}: ${f.year} in the quote`);
  }
});

test('the figures as read on 2026-12-02 (decision 79)', () => {
  const v = Object.fromEntries(ALL_FIGURES.map((f) => [f.id, [f.record.value, f.year]]));
  assert.deepEqual(v, {
    eh_income_one: [23940, 2026],
    eh_resources_one: [18090, 2026],
    eh_income_couple: [32460, 2026],
    eh_resources_couple: [36100, 2026],
    pd_oop_2026: [2100, 2026],
    pd_oop_2027: [2400, 2027],
    pd_deductible_2026: [615, 2026],
    pd_deductible_2027: [700, 2027],
    insulin_35: [35, 2026],
  });
  assert.equal(HELP_RETRIEVED, '2026-12-02');
});

test('every route: a name, sentences, links on its own page or one read for it, and figures only from its own page', () => {
  const ids = HELP_ROUTES.map((r) => r.id);
  assert.deepEqual(ids, ['extra-help', 'part-d-limits', 'payment-plan', 'insulin', 'ship', 'medicaid', 'generics']);
  for (const r of HELP_ROUTES) {
    assert.ok(r.name && r.lines.length > 0, r.id);
    assert.ok(HELP_PAGES[r.page], r.id);
    assert.ok(r.links.length > 0, `${r.id}: links to its page`);
    assert.equal(HELP_PAGES[r.links[0].page].url, HELP_PAGES[r.page].url, `${r.id}: its first link is the page it was read from`);
    for (const l of r.links) assert.ok(HELP_PAGES[l.page], `${r.id}: ${l.page}`);
    for (const x of HELP_ALSO_READ[r.id] || []) assert.ok(HELP_PAGES[x], `${r.id} also read ${x}`);
    if (r.table) {
      for (const row of r.table.rows) for (const f of row.cells) assert.equal(f.record.source_url, HELP_PAGES[r.page].url, `${r.id}: ${f.id} is from the route's own page`);
      assert.ok(r.table.rows.every((row) => row.cells.length === r.table.cols.length), `${r.id}: a cell per column`);
    }
  }
  // Every figure is shown somewhere.
  const shown = HELP_ROUTES.flatMap((r) => (r.table ? r.table.rows.flatMap((row) => row.cells.map((f) => f.id)) : []));
  assert.deepEqual([...shown].sort(), ALL_FIGURES.map((f) => f.id).sort());
});

test('a route that shows a Medicare limit says Medicare’s price is not your price', () => {
  for (const id of ['part-d-limits', 'insulin']) assert.ok(HELP_ROUTES.find((r) => r.id === id).notes.includes(NOT_YOUR_PRICE), id);
  assert.equal(insulinView('2026-12-02').notYours, NOT_YOUR_PRICE);
});

// ---------------------------------------------------------------- hosts

test('every link and page is on a government host or the SHIP locator, over https', () => {
  assert.deepEqual([...HELP_HOSTS], ['medicare.gov', 'cms.gov', 'medicaid.gov', 'ssa.gov', 'hrsa.gov', 'fda.gov', 'acl.gov', 'shiphelp.org']);
  const urls = [...Object.values(HELP_PAGES).map((p) => p.url), ...ALL_FIGURES.map((f) => f.record.source_url)];
  for (const r of helpView('2026-12-02', { page: true }).routes) for (const l of r.links) urls.push(l.url);
  for (const u of urls) {
    assert.ok(isHelpHost(u), u);
    assert.match(u, /^https:\/\//, u);
  }
});

test('isHelpHost refuses look-alikes, other schemes and commercial sites', () => {
  for (const ok of ['https://www.medicare.gov/x', 'https://medicare.gov/', 'https://www.cms.gov/a?b=c', 'https://www.shiphelp.org/', 'https://www.fda.gov/drugs/x', 'https://acl.gov/x']) assert.ok(isHelpHost(ok), ok);
  for (const bad of [
    'http://www.medicare.gov/',
    'https://evilmedicare.gov/',
    'https://medicare.gov.example.com/',
    'https://www.medicare.gov@example.com/',
    'https://user@www.medicare.gov/',
    'https://www.medicare.gov:8443/',
    'https://trumprx.gov/',
    'https://www.goodrx.com/',
    'https://costplusdrugs.com/',
    'javascript:alert(1)',
    'tel:+18006334227',
    '',
    null,
    'https://shiphelp.org.example/',
  ]) assert.equal(isHelpHost(bad), false, String(bad));
});

// ---------------------------------------------------------------- phones

test('phone numbers: only those read on the routes’ own pages, dialled as written', () => {
  const phones = HELP_ROUTES.flatMap((r) => r.phones.map((p) => ({ route: r.id, ...p })));
  assert.deepEqual(
    phones.map((p) => [p.route, p.number, p.tel, p.tty, p.ttyTel]),
    [
      ['extra-help', '1-800-MEDICARE (1-800-633-4227)', '+18006334227', '1-877-486-2048', '+18774862048'],
      ['extra-help', '1-800-783-1307', '+18007831307', '711', '711'],
    ],
  );
  // No SHIP or SSA number: neither was read on a page as a line for people with Medicare.
  assert.equal(HELP_ROUTES.find((r) => r.id === 'ship').phones.length, 0);
});

// ---------------------------------------------------------------- stale

test('stale: a figure whose year has passed, judged on the date passed in (no clock)', () => {
  assert.equal(helpStale(2026, '2026-12-31'), false);
  assert.equal(helpStale(2026, '2027-01-01'), true);
  assert.equal(helpStale(null, '2099-01-01'), false);
  assert.throws(() => helpStale(2026, '2026-13-01'), RangeError);

  const now = helpView('2026-12-02');
  // Review CT-4: which routes the card shows and which only /help/ shows. The insulin route is never
  // in a card's closed block (an insulin card shows INSULIN_LINE outside it instead).
  assert.deepEqual(now.routes.map((r) => r.id), ['extra-help', 'part-d-limits', 'payment-plan', 'ship', 'medicaid', 'generics']);
  assert.deepEqual(helpView('2026-12-02', { page: true }).routes.map((r) => r.id), ['extra-help', 'part-d-limits', 'payment-plan', 'insulin', 'ship', 'medicaid', 'generics']);
  const eh = now.routes.find((r) => r.id === 'extra-help').table;
  const pd = now.routes.find((r) => r.id === 'part-d-limits').table;
  assert.equal(eh.stale, false);
  assert.deepEqual(pd.cols.map((c) => c.stale), [false, false]);
  assert.equal(insulinView('2026-12-02').stale, false);

  const jan = helpView('2027-01-01');
  assert.equal(jan.routes.find((r) => r.id === 'extra-help').table.stale, true, 'the 2026 Extra Help limits are stale in 2027');
  const pd27 = jan.routes.find((r) => r.id === 'part-d-limits').table;
  assert.deepEqual(pd27.cols.map((c) => [c.label, c.stale]), [['2026', true], ['2027', false]]);
  assert.deepEqual(pd27.rows[0].cells.map((c) => c.stale), [true, false]);
  assert.equal(insulinView('2027-01-01').stale, true);
  // A stale figure is still shown, with its amount.
  assert.equal(jan.routes.find((r) => r.id === 'extra-help').table.rows[0].cells[0].text, '$23,940');

  const later = helpView('2028-03-01').routes.find((r) => r.id === 'part-d-limits').table;
  assert.deepEqual(later.cols.map((c) => c.stale), [true, true]);
  assert.throws(() => helpView('soon'), RangeError);
});

// The yearly review (decision 79): the figures roll each January 1, and a data refresh from a later
// year than the help table was read in fails here until every page is read again and the figures,
// quotes and HELP_RETRIEVED are updated. Deterministic: it reads the committed data, not a clock.
// The weekly refresh sets OPENBILL_BY_HAND (tests/spotchecks.test.js, decision 99): there the review is
// written into the pull request instead, whose own run, without the variable, fails here until it is done.
test('the yearly review: the help table was read in the year of the data’s NADAC file, or later', (t) => {
  const { doc } = readData();
  const dataYear = Number(String(doc.sources.nadac.as_of_date).slice(0, 4));
  const readYear = Number(HELP_RETRIEVED.slice(0, 4));
  const say = `The NADAC file is from ${dataYear}, but the help routes were read on ${HELP_RETRIEVED}. Read every page in src/core/help.js again (decision 79), update the figures, the quotes and HELP_RETRIEVED.`;
  if (process.env.OPENBILL_BY_HAND && readYear < dataYear) {
    appendFileSync(process.env.OPENBILL_BY_HAND, `## The yearly review of the help table, for a person\n\n${say} The check \`test\` stays red until that is on this branch.\n\n`);
    t.skip(`for a person: read on ${HELP_RETRIEVED}, the data is from ${dataYear}; written to the refresh's notes`);
    return;
  }
  assert.ok(readYear >= dataYear, say);
});

// ---------------------------------------------------------------- insulin

const { doc } = readData();
const products = groupProducts(linkRows(doc));
const byName = new Map(products.map((p) => [p.name, p]));

test('insulin: FDA’s Insulin or Insulin Analog class, exactly; never a GIP agonist, never by name', () => {
  assert.deepEqual([...INSULIN_CLASSES], ['Insulin [EPC]', 'Insulin Analog [EPC]']);
  const row = (classes) => ({ identity: { pharm_classes: classes } });
  assert.equal(isInsulin([row(['Insulin Analog [EPC]', 'Insulin [CS]'])]), true);
  assert.equal(isInsulin([row(['Insulin [EPC]'])]), true);
  assert.equal(isInsulin([row(['Glucose-dependent Insulinotropic Polypeptide Receptor Agonist [EPC]', 'GLP-1 Receptor Agonist [EPC]'])]), false);
  assert.equal(isInsulin([row(['Insulin Analog [MoA]'])]), false, 'only the EPC entry counts');
  assert.equal(isInsulin([row(['Insulin Analogue [EPC]'])]), false, 'exact names only');
  assert.equal(isInsulin({ name: 'INSULIN LISPRO 100 UNIT/ML VL', rows: [{ identity: null }] }), false, 'the name is never used');
  assert.equal(isInsulin({ rows: [] }), false);
  assert.equal(isInsulin(null), false);
  // Review C6: a product FDA lists with no class is an insulin when every FDA name on it is one the
  // data classes as an insulin; a product with any other class never is, whatever its name.
  const named = (n, classes) => ({ identity: { nonproprietary_name: n, ...(classes ? { pharm_classes: classes } : {}) } });
  const names = insulinNames([{ rows: [named('Insulin Human', ['Insulin [EPC]'])] }, { rows: [named('TIRZEPATIDE', ['Glucose-dependent Insulinotropic Polypeptide Receptor Agonist [EPC]'])] }]);
  assert.deepEqual([...names], ['INSULIN HUMAN']);
  assert.equal(isInsulin([named('INSULIN HUMAN')]), false, 'without the names, no class means no line');
  assert.equal(isInsulin([named('INSULIN HUMAN')], names), true);
  assert.equal(isInsulin([named('INSULIN HUMAN', [])], names), true, 'an empty class list is no class');
  assert.equal(isInsulin([named('INSULIN HUMAN'), named('SODIUM CHLORIDE')], names), false, 'every FDA name must be an insulin');
  assert.equal(isInsulin([named('TIRZEPATIDE')], names), false);
  assert.equal(isInsulin([named('INSULIN HUMAN', ['Diluent [EPC]'])], names), false, 'another class decides');
  assert.equal(isInsulin([{ identity: null }], names), false);

  // The real data: a LANTUS-class product has the line; a GIP agonist does not.
  const lantus = byName.get('LANTUS SOLOSTAR 100 UNIT/ML');
  if (lantus) assert.equal(isInsulin(lantus), true);
  for (const p of products.filter((x) => /^(MOUNJARO|ZEPBOUND) /.test(x.name))) assert.equal(isInsulin(p), false, p.name);
  const dataNames = insulinNames(products);
  const insulins = products.filter((p) => isInsulin(p, dataNames));
  assert.ok(insulins.length >= 60 && insulins.length <= 90, `${insulins.length} insulin products (75 on 2026-12-02: 72 by class, 3 Afrezza kits by name)`);
  for (const p of products.filter((x) => /^(MOUNJARO|ZEPBOUND) /.test(x.name))) assert.equal(isInsulin(p, dataNames), false, p.name);
  // The Afrezza kits FDA lists with no class are INSULIN HUMAN, an inhaled insulin Medicare.gov says
  // Part D may cover, so they carry the line too (they used to get only the general block; review C6).
  const kits = products.filter((x) => /^AFREZZA/.test(x.name) && !x.rows.some((r) => r.identity && Array.isArray(r.identity.pharm_classes) && r.identity.pharm_classes.length));
  for (const p of kits) {
    assert.equal(isInsulin(p), false, `${p.name}: no class`);
    assert.equal(isInsulin(p, dataNames), true, `${p.name}: INSULIN HUMAN, by FDA's name`);
  }
  assert.equal(insulinView('2026-12-02').text, INSULIN_LINE);
  // Review C5: the page's own qualifier, "(other costs may apply)", stays with the $35.
  assert.equal(INSULIN_LINE, 'Medicare limits covered insulin to no more than $35 for a one-month supply of each product. Other costs may apply.');
});

// ---------------------------------------------------------------- words

test('no banned phrase and no commercial word in anything the help routes show', () => {
  const texts = helpTexts();
  assert.ok(texts.length > 40, `${texts.length} strings`);
  for (const t of texts) {
    assert.deepEqual(hits(BANNED, t), [], t);
    assert.deepEqual(hits(COMMERCIAL, t), [], t);
  }
  assert.ok(texts.includes(HELP_SUMMARY));
  assert.equal(HELP_SUMMARY, 'Help paying for this');
});

test('no eligibility decision: "you may qualify", the limits, the territories, and no promise', () => {
  const all = helpTexts().join('\n');
  assert.match(all, /You may qualify if your income and resources are below these limits\./);
  assert.match(all, /not available in Puerto Rico, the U\.S\. Virgin Islands, Guam, the Northern Mariana Islands or American Samoa/);
  assert.match(all, /does not save you money or lower your drug costs/);
  // What the routes say (not the pages' own titles, one of which is FDA's "Approved Drug Products").
  // "to see if you are eligible" is a question for the agency, not a result.
  const said = HELP_ROUTES.flatMap((r) => [...r.lines, ...r.notes, ...r.phones.map((p) => p.lead)]).join('\n');
  assert.doesNotMatch(said,/\byou (?:will )?qualify\b(?! if)|(?<!if )\byou are eligible\b|\bguarantee|\bapproved\b/i);
  // The territories sentence is on the card, not only on the help page.
  assert.ok(helpView('2026-12-02').routes.find((r) => r.id === 'extra-help').notes.some((n) => /Puerto Rico/.test(n)));
});

// ---------------------------------------------------------------- the static page

const model = buildModel(doc, { dataDate: '2026-12-02' });
const page = renderHelpPage(model);

function hrefsOf(html) {
  return [...html.matchAll(/<(?:a|link)\s[^>]*href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
}

test('the help page: no script at all, the site CSP, no inline style, no form or field', () => {
  assert.equal(page.path, HELP_PATH);
  assert.equal(page.file, 'help/index.html');
  assert.ok(page.html.startsWith('<!doctype html>\n<html lang="en">'));
  assert.ok(page.html.includes(`<meta http-equiv="Content-Security-Policy" content="${SITE_CSP.replace(/'/g, '&#39;')}">`), 'the site CSP');
  assert.doesNotMatch(page.html, /<script/i, 'no script, not even JSON-LD');
  assert.doesNotMatch(page.html, /\son[a-z]+\s*=/i, 'no event handler');
  assert.doesNotMatch(page.html, /\sstyle\s*=|<style|javascript:/i);
  assert.doesNotMatch(page.html, /<(?:form|input|select|textarea|button)\b/i, 'no income field, no checker');
  assert.match(page.html, /<link rel="stylesheet" href="\.\.\/assets\/site\.css">/);
  assert.ok(HELP_TITLE.length <= TITLE_TARGET, HELP_TITLE);
  assert.ok(HELP_META.length <= META_MAX, `${HELP_META.length}`);
  // Review C2: the Payment Plan "doesn't save you money or lower your drug costs" (Medicare.gov), so
  // the page's own summary never promises a lower cost; the og and twitter copies are the same text.
  for (const t of [HELP_TITLE, HELP_META]) assert.doesNotMatch(t, /lower|sav(e|ing)|cheaper|less/i, t);
  const metas = [...page.html.matchAll(/<meta [^>]*(?:name|property)="(?:description|og:description|twitter:description)"[^>]*>/g)].map((m) => m[0]);
  assert.equal(metas.length, 3, 'description, og:description and twitter:description');
  for (const m of metas) assert.doesNotMatch(m, /lower|sav(e|ing)|cheaper/i, m);
  assert.ok(page.html.includes(`<link rel="canonical" href="https://destinjones.github.io/openbill/help/">`));
});

test('the help page: every link is in the site, on a government host, or a verified phone number', () => {
  const tels = [];
  for (const href of hrefsOf(page.html)) {
    if (href === FAVICON) continue; // the site's icon, inline (SITE-03, decision 97)
    if (href.startsWith('tel:')) {
      tels.push(href.slice(4));
      continue;
    }
    if (/^https:\/\//.test(href)) {
      assert.ok(isHelpHost(href) || href.startsWith('https://destinjones.github.io/openbill/') || href.startsWith('https://github.com/destinjones/openbill'), href);
      continue;
    }
    assert.match(href, /^\.\.\/(?:[a-z0-9-]+\/)*(?:[a-z0-9.-]+)?$|^#main$/, href);
  }
  assert.deepEqual(tels.sort(), ['+18006334227', '+18007831307', '+18774862048', '711'].sort());
});

test('the help page: every route, every figure with its state and source, the insulin line and Medicare’s line', () => {
  const html = page.html;
  for (const r of HELP_ROUTES) assert.ok(html.includes(`id="${r.id}"`), r.id);
  for (const f of ALL_FIGURES) {
    const m = new RegExp(`data-help="${f.id}">([^<]*)<`).exec(html);
    assert.ok(m, f.id);
    assert.equal(m[1], helpAmount(f), f.id);
  }
  assert.equal((html.match(/<span class="chip chip-published">published<\/span>/g) || []).length, 3, 'a state chip on each table');
  assert.doesNotMatch(html, /chip-stale/, 'nothing stale on 2026-12-02');
  assert.ok(html.includes(INSULIN_LINE.replace(/'/g, '&#39;')));
  assert.ok(html.includes(NOT_YOUR_PRICE.replace(/'/g, '&#39;')));
  assert.ok(html.includes('Medicare.gov · page “Help with drug costs” · eff. 2026-01-01 to 2026-12-31 · retrieved 2026-12-02'));
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  assert.deepEqual(hits(BANNED, text), []);
  assert.deepEqual(hits(COMMERCIAL, text), []);
});

test('the help page in 2027: the 2026 figures carry the stale chip and stay shown', () => {
  const p27 = renderHelpPage(buildModel(doc, { dataDate: '2027-01-08' })).html;
  assert.match(p27, /<caption>Extra Help limits in 2026 <span class="chip chip-published">published<\/span> <span class="chip chip-stale">stale<\/span><\/caption>/);
  assert.match(p27, /<th scope="col">2026 <span class="chip chip-stale">stale<\/span><\/th><th scope="col">2027<\/th>/);
  assert.ok(p27.includes('data-help="eh_income_one">$23,940<'));
});

test('the help page is deterministic', () => {
  assert.equal(renderHelpPage(model).html, page.html);
});

// ---------------------------------------------------------------- the leftovers this change carries

test('docs: decision 79 records every page read, with the date', () => {
  const decisions = readFileSync(new URL('../docs/DECISIONS.md', import.meta.url), 'utf8');
  const at = decisions.indexOf('## 79. ');
  assert.ok(at >= 0, 'decision 79 is written');
  const d = decisions.slice(at, decisions.indexOf('\n## ', at + 5) === -1 ? undefined : decisions.indexOf('\n## ', at + 5));
  for (const p of Object.values(HELP_PAGES)) assert.ok(d.includes(p.url), `decision 79 cites ${p.url}`);
  assert.ok(d.includes(HELP_RETRIEVED));
});
