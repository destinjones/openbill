// The README's showcase and its words (FX-13; docs/DECISIONS.md, decisions 45, 55, 57 and 61).
// The README states the showcase's figures in prose, so a refresh moves them. This holds the
// README to the figures the core computes from data/drugs.json whenever it claims this data's
// NADAC file, and to the stage 2 wording (src/core/words.js, the readme.* slots) always: the
// average invoice price, never "pharmacies pay"; NADAC + the median Medicaid fee, never a
// cost-plus figure; and "Medicare's price is not your price." beside the Medicare figure.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { showcaseFigures, readmeCheck } from '../tools/showcase.mjs';
import { NOT_YOUR_PRICE, say, choices } from '../src/core/words.js';
import { medicaidFeeMedian, formatSpreadMultiple } from '../src/core/rules.js';

const ROOT = new URL('../', import.meta.url);
const README = readFileSync(new URL('README.md', ROOT), 'utf8');
const DOC = JSON.parse(readFileSync(new URL('data/drugs.json', ROOT), 'utf8'));
const F = showcaseFigures(DOC);

// The phrases stage 2 retired from reader-facing text (F1, F4), straight or curly apostrophe.
const BANNED = [
  'pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays',
  'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx',
];

// A slot as a pattern whose words are fixed and whose figures may move: the slots were written
// for the 2026-11-04 file, and the figures test below holds the figures to the data. Amounts,
// dates, years, counts and month names move; every other character must be the slot's.
const FIGURE = String.raw`(?:\$[\d,]+(?:\.\d+)?|\d{4}-\d{2}-\d{2}|\d[\d,]*(?:\.\d+)?|(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)`;
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function slotPattern(text) {
  return new RegExp(text.split(new RegExp(FIGURE)).map(escRe).join(FIGURE));
}
const hasSlot = (text) => slotPattern(text).test(README);

test('the README uses none of the phrases stage 2 retired', () => {
  const t = README.toLowerCase().replace(/[‘’]/g, "'");
  assert.deepEqual(BANNED.filter((p) => t.includes(p)), []);
});

test('the README carries the readme slots word for word', () => {
  assert.equal(README.split('\n')[0], say('readme.h1'));
  assert.ok(hasSlot(`[![${say('readme.gif_alt')}](`), 'the clip’s alt text');
  for (const key of ['readme.what', 'readme.state_derived']) assert.ok(hasSlot(say(key)), key);
  for (const item of choices('readme.list')) assert.ok(hasSlot(`\n${item}\n`), `list item: ${item}`);
  const f4 = say('readme.f4', { decision_link: '\u0000' }).split('\u0000');
  assert.ok(hasSlot(f4[0]) && hasSlot(f4[1]), 'readme.f4');
  assert.ok(hasSlot(`![${say('readme.screenshot_alt', { n_ndc: F.ndcs })}](docs/img/card-360.png)`), 'readme.screenshot_alt');
  assert.match(README, /\(\[decision 61\]\(docs\/DECISIONS\.md#61-[a-z0-9-]+\)\)\./, 'readme.f4 links the decision that replaced decision 39');
});

// H8 (decision 89): search results, the generic's second line, "your number", the list's rows and
// its sum show a state and leave the dates to the card, so the list never promises every number's dates.
test('the README’s list promises a state for every number, and the dates only for each figure read from a file', () => {
  const items = README.split('\n').filter((l) => /^\d+\. /.test(l));
  assert.ok(items.length >= 10, 'the card list');
  for (const l of items) assert.doesNotMatch(l, /(source|file|effective date|retrieved date)[^.;]* of every number/, l);
  assert.ok(items.includes('7. the state of every number, and for each figure read from a file its source, file, effective date and retrieved date (see below)'));
  assert.match(README, /Search results and the reader's own row \("your number"\) show a state and leave the dates to/);
});

test('the showcase paragraph is the slot, and says the Medicare line', () => {
  assert.ok(hasSlot(say('readme.showcase')), 'readme.showcase');
  // The pattern is strict about words: last file's lead fails it.
  assert.ok(!slotPattern(say('readme.showcase')).test(README.replace('the average invoice price is', 'pharmacies pay')));
  assert.ok(slotPattern(say('readme.showcase')).test(say('readme.showcase').replace('$3.56', '$3.35').replace('13.1 times', '13.9 times')));
  const lead = README.slice(0, README.indexOf('## What it shows'));
  assert.ok(lead.includes(NOT_YOUR_PRICE), 'the Medicare line in the showcase');
  assert.ok(README.includes(`with the line “${NOT_YOUR_PRICE}”`), 'the screenshot’s alt text quotes the card’s line');
});

// Decision 73: alt text describes only what the picture shows. The 360×780 screenshot ends at the
// comparison's figure, above the fee estimate (decision 70), so its alt text does not name the fee
// estimate, and gives the multiple in words, as a screen reader should hear it. The multiple is this
// data's only when the README claims this data's file: until a person updates it for a refresh, the
// picture and its words are the file before's (decision 55; refresh.yml does not carry the README, so
// a refresh that moves the showcase must still pass: decision 99).
function altProblem(readme, f) {
  const alt = /!\[([^\]]*)\]\(docs\/img\/card-360\.png\)/.exec(readme);
  if (!alt) return 'the README does not show docs/img/card-360.png';
  if (/Medicaid|fee/i.test(alt[1])) return `the fee estimate is below the picture's edge: ${alt[1]}`;
  if (/\d×/.test(alt[1])) return `the multiple is in words, not the hero sign: ${alt[1]}`;
  if (!/How the two compare: [\d,]+(?:\.\d+)? times, estimated\.$/.test(alt[1])) return `the alt text ends with the comparison: ${alt[1]}`;
  if (readmeCheck(readme, f).current && !alt[1].endsWith(`How the two compare: ${f.spreadWords}, estimated.`)) return `the picture is of this data's file, whose comparison is ${f.spreadWords}: ${alt[1]}`;
  return null;
}
test('the screenshot’s alt text describes only what the 360×780 picture shows', () => {
  assert.equal(altProblem(README, F), null);
  assert.ok(!/Medicaid|fee/i.test(say('readme.screenshot_alt', { n_ndc: F.ndcs })), 'the slot too');
});

test('a README that still describes the file before passes with that file’s multiple; one that claims this data’s file does not (a refresh opens its pull request before a person updates the README)', () => {
  const claimed = readmeCheck(README, F).week;
  // The same README beside the next file's figures, as in refresh.yml's job.
  const next = { ...F, asOf: '2099-01-07', spreadWords: '99.9 times', spread: '99.9×' };
  assert.equal(readmeCheck(README, next).current, false);
  assert.equal(altProblem(README, next), null);
  // Claiming that file with the old multiple is a mistake, and is caught.
  const updated = README.split(claimed).join(next.asOf);
  assert.equal(readmeCheck(updated, next).current, true);
  assert.match(altProblem(updated, next), /whose comparison is 99\.9 times/);
  assert.match(altProblem(README.replace(/(How the two compare: [\d.,]+) times, estimated\.\]/, '$1×, estimated.]'), next), /in words/);
});

// The figures. Until a refresh updates the README it describes the file before, which is true of
// that file (decision 55), so the figures are held only when the README claims this data's file.
test('the README, when it claims this data’s NADAC file, states this data’s showcase figures from the core', (t) => {
  const c = readmeCheck(README, F);
  assert.ok(c.week, 'the README says which NADAC file it describes: "NADAC file of YYYY-MM-DD"');
  if (!c.current) {
    t.diagnostic(`The README describes the NADAC file of ${c.week}; this data is ${F.asOf}. Update it for this refresh (node tools/showcase.mjs).`);
    return;
  }
  assert.deepEqual(c.missing, [], 'the figures readmeCheck holds');
  assert.equal(F.qty, 30, 'the showcase starts at 30 (decision 45)');
  const fee = medicaidFeeMedian(DOC.medicaid_dispensing_fees).text;
  const multipleWords = F.spread.replace('×', ' times');
  assert.equal(F.spreadWords, multipleWords);
  const must = [
    `the average invoice price is ${F.pharmacy} (CMS NADAC, file of ${F.asOf})`,
    `Medicare Part D's ${F.year} gross cost, one average per tablet across all strengths, comes to ${F.medicare} for ${F.qty}: ${multipleWords} as much, \`estimated\``,
    `NADAC file of ${F.asOf}; Medicare Part D data year ${F.year}`,
    `${F.ndcs} package codes (NDCs)`,
    `Average invoice price (NADAC) ${F.pharmacy}, filed: ${F.qty} × ${F.nadacUnit} per tablet, CMS NADAC, file of ${F.asOf}`,
    `Medicare Part D gross cost, ${F.year}: ${F.medicare}, filed: ${F.qty} × ${F.medicareUnit} per tablet`,
    `How the two compare: ${multipleWords}, estimated.](docs/img/card-360.png)`,
    `[![Data as of ${F.asOf}](https://img.shields.io/badge/data%20as%20of-${F.asOf.replace(/-/g, '--')}-informational)]`,
  ];
  for (const s of must) assert.ok(README.includes(s), `the README should say: ${s}`);
  // The F4 figure is the NADAC total plus the fee, to the cent.
  const cents = (m) => Math.round(Number(m.replace(/[$,]/g, '')) * 100);
  assert.equal(cents(F.f4), cents(F.pharmacy) + cents(fee));
  // The card link opens the showcase at its starting quantity.
  assert.ok(README.includes(`(https://destinjones.github.io/openbill/#drug=${encodeURIComponent(F.drug)}&qty=${F.qty})`));
});

// The check itself, so a README that claims the file with last file's numbers is caught.
test('readmeCheck catches a README that claims this file with other figures', () => {
  const stale = `NADAC file of ${F.asOf}. The average invoice price is $0.01. Medicare Part D's figure is $0.02: 2.0 times.`;
  const bad = readmeCheck(stale, F);
  assert.equal(bad.current, true);
  assert.deepEqual(bad.missing, [F.pharmacy, F.medicare, F.spreadWords]);
  assert.equal(readmeCheck('NADAC file of 2001-01-01.', F).current, false);
  assert.equal(readmeCheck('NADAC week of 2001-01-01.', F).week, '2001-01-01', 'the stage 1 wording is still read');
  assert.equal(formatSpreadMultiple(13.1), '13.1×');
});
