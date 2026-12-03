// My list (N3, decision 88): the list's address, its bounds, its rows and its one sum, over the
// committed data. The page's own checks are in tests/browser/list.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LIST_MAX_ROWS,
  LIST_MAX_CHARS,
  listPart,
  listHash,
  listLink,
  parseList,
  listNotes,
  resolveList,
  addToList,
  removeFromList,
  listTotal,
  listView,
  listText,
  listCount,
} from '../src/core/list.js';
import { parseHash, caselessNames, nameKey, QUERY_MAX_CHARS } from '../src/core/hash.js';
import { linkRows } from '../src/core/pack.js';
import { groupProducts } from '../src/core/search.js';
import { summarizeProduct, partDNameContext, unitTotal, RULES } from '../src/core/rules.js';
import { makeRecord } from '../src/core/provenance.js';
import { NOT_YOUR_PRICE, say } from '../src/core/words.js';
import { SITE_URL } from '../src/core/config.js';

const doc = JSON.parse(readFileSync(new URL('../data/drugs.json', import.meta.url), 'utf8'));
const linked = linkRows(doc);
const partDContext = partDNameContext(linked);
const products = groupProducts(linked);
const byName = new Map(products.map((p) => [p.name, p]));
const caseless = caselessNames(byName.keys());
// As the page looks a name up (findProduct() in app.js): exactly, then in any case and spacing.
const find = (n) => byName.get(n) || byName.get(caseless.get(nameKey(n))) || null;
const TODAY = '2026-12-03';
const opts = { partDContext, fees: doc.medicaid_dispensing_fees, sources: doc.sources, date: TODAY };
const summarize = (p, q) => summarizeProduct(p.rows, q, opts);
const AS_OF = doc.sources.nadac.as_of_date;
const view = (entries) => listView(entries, { find, summarize, asOf: AS_OF, today: TODAY, buildId: 'test-build' });
// The stage 2 brief's banned phrases, as tests/words.test.js holds them.
const BANNED = Object.freeze(['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx']);
const banned = (s) => BANNED.filter((b) => s.toLowerCase().replace(/[‘’]/g, "'").includes(b));

const DEFAULT = 'ARIPIPRAZOLE 10 MG TABLET';
const ELIQUIS = 'ELIQUIS 5 MG TABLET';
const GONE = 'NOT A DRUG IN ANY FILE 10 MG TABLET';

/** The address's list value as parseHash() gives it from a page address. */
const listOf = (hash) => {
  const h = parseHash(hash);
  assert.equal(h.kind, 'list', hash);
  return parseList(h.list);
};

test('the address round-trips every awkward name: * ~ % & + # spaces, quotes, brackets and non-ASCII', () => {
  const names = ['ACETIC ACID 2% EAR SOLUTION', 'A*B~C', 'TEA & HONEY + LEMON #2', "O'BRIEN (TEST) 1/2 TAB!", 'ÉPINÉPHRINE 0,3 MG', '止痛 10 MG', 'EMOJI 😀 50 MG', 'PERCENT %2A %7E', DEFAULT];
  const entries = names.map((name, i) => ({ name, qty: i % 2 ? null : String(i + 1) }));
  const hash = listHash(entries);
  // Only unreserved characters, percent escapes and the list's own separators are written.
  assert.match(hash, /^#list=[A-Za-z0-9%._\-*~]*$/);
  // Inside a name, * and ~ are escaped, so they can only be separators.
  assert.equal(listPart('A*B~C'), 'A%2AB%7EC');
  assert.equal(listPart("(x)!'"), '%28x%29%21%27');
  const back = listOf(hash);
  assert.deepEqual(
    back.entries.map((e) => ({ ...e })),
    entries,
  );
  assert.equal(back.over + back.unreadable + back.repeated, 0);
  assert.equal(back.cut, false);
  // A lone surrogate cannot be encoded; it is written as U+FFFD instead of throwing.
  assert.equal(listPart('A\ud800B'), 'A%EF%BF%BDB');
  assert.equal(listLink([{ name: DEFAULT, qty: '30' }]), `${SITE_URL}#list=ARIPIPRAZOLE%2010%20MG%20TABLET*30`);
  assert.equal(listHash([]), '#list=');
});

test('parseHash: #list= is the list whatever else the address holds, and #add= adds one drug', () => {
  assert.deepEqual(parseHash('#list='), { kind: 'list', list: '' });
  assert.deepEqual(parseHash('#list'), { kind: 'anchor', anchor: 'list' });
  // The value as written: %2A and %7E stay escaped, so they cannot become separators.
  assert.deepEqual(parseHash('#list=A%2AB*30~C'), { kind: 'list', list: 'A%2AB*30~C' });
  assert.equal(parseHash('#drug=X&list=A*1').kind, 'list');
  assert.equal(parseHash('#utm_source=x&list=A*1').list, 'A*1');
  assert.deepEqual(parseHash(`#add=${encodeURIComponent(DEFAULT)}&qty=30`), { kind: 'add', add: DEFAULT, qty: '30' });
  assert.deepEqual(parseHash('#add=X'), { kind: 'add', add: 'X', qty: null });
  assert.equal(parseHash('#add=').kind, 'bad');
  assert.equal(parseHash('#add=%00%01').kind, 'bad');
  assert.equal(parseHash(`#add=${'A'.repeat(500)}`).add.length, QUERY_MAX_CHARS);
});

test(`a list holds ${LIST_MAX_ROWS} medicines; a link with more keeps the first ones and says how many it left out`, () => {
  const entries = Array.from({ length: LIST_MAX_ROWS + 5 }, (_, i) => ({ name: `DRUG ${i}`, qty: '30' }));
  const p = listOf(listHash(entries));
  assert.equal(p.entries.length, LIST_MAX_ROWS);
  assert.deepEqual(
    p.entries.map((e) => e.name),
    entries.slice(0, LIST_MAX_ROWS).map((e) => e.name),
  );
  assert.equal(p.over, 5);
  assert.deepEqual(
    listNotes(p).map((l) => l.text),
    [say('list.over', { n: '5', max: String(LIST_MAX_ROWS) }, 0)],
  );
  assert.equal(listNotes({ over: 1, unreadable: 0, repeated: 0, cut: false })[0].text, say('list.over', { max: String(LIST_MAX_ROWS) }, 1));
  // Adding to a full list leaves it as it is and says it is full.
  const full = addToList(p.entries, 'ONE MORE', '1');
  assert.equal(full.full, true);
  assert.equal(full.entries.length, LIST_MAX_ROWS);
  assert.equal(say('list.full', { max: String(LIST_MAX_ROWS) }), 'Your list holds 20 medicines, the most a list can. Remove one to add another.');
});

test('a crafted link is bounded: length, rows, each name, each amount; bad escapes and repeats are counted, never thrown', () => {
  // Length: only LIST_MAX_CHARS are read, cut back to a whole row, quickly.
  const long = Array.from({ length: 200_000 }, (_, i) => `N${i}*1`).join('~');
  const t = performance.now();
  const p = parseList(long);
  assert.ok(performance.now() - t < 500, 'read quickly');
  assert.equal(p.cut, true);
  assert.equal(p.entries.length, LIST_MAX_ROWS);
  assert.ok(listNotes(p).some((l) => l.key === 'list.cut'));
  const huge = parseList('A'.repeat(3_000_000));
  assert.equal(huge.cut, true);
  assert.equal(huge.entries.length, 0);
  assert.ok(LIST_MAX_CHARS >= LIST_MAX_ROWS * 100, 'twenty of the longest names fit');
  // Characters: control characters go, each name is cut to QUERY_MAX_CHARS, a name of nothing is no row.
  const c = parseList(`A%00B%1F*2~${'Z'.repeat(400)}*3~%00%07~%20%20*4`);
  assert.equal(c.entries[0].name, 'AB');
  assert.equal(c.entries[1].name.length, QUERY_MAX_CHARS);
  assert.equal(c.unreadable, 2);
  // A bad escape is a name that could not be read; an amount that could not be read is no amount.
  const b = parseList('%E0%A4%A*1~GOOD*%E0~GOOD2*1');
  assert.deepEqual(
    b.entries.map((e) => ({ ...e })),
    [
      { name: 'GOOD', qty: null },
      { name: 'GOOD2', qty: '1' },
    ],
  );
  assert.equal(b.unreadable, 1);
  // An amount is kept as written for the quantity guard to judge, unless it is longer than any usable one.
  const q = parseList(`A*1e300000000~B*${'9'.repeat(40)}~C*%20%2030%20~D*-5`);
  assert.deepEqual(
    q.entries.map((e) => e.qty),
    ['1e300000000', null, '30', '-5'],
  );
  // The same name twice, in another case or spacing, is one row.
  const r = parseList('aripiprazole%2010%20mg%20tablet*30~ARIPIPRAZOLE%20%2010%20MG%20TABLET*60~~');
  assert.equal(r.entries.length, 1);
  assert.equal(r.repeated, 1);
  for (const bad of [null, undefined, '', '~~~', '*', '%', '%%%', '*~*', '\ud800']) assert.doesNotThrow(() => parseList(bad), String(bad));
  assert.equal(parseList('%').unreadable, 1);
});

test('resolveList writes each name as its card does and keeps one row per product; a name not in the file stays as written', () => {
  const r = resolveList(
    [
      { name: 'eliquis 5 mg tablet', qty: '60' },
      { name: ELIQUIS, qty: '30' },
      { name: GONE, qty: '30' },
    ],
    find,
  );
  assert.deepEqual(
    r.entries.map((e) => ({ ...e })),
    [
      { name: ELIQUIS, qty: '60' },
      { name: GONE, qty: '30' },
    ],
  );
  assert.equal(r.repeated, 1);
});

test('addToList adds at the end or sets the amount of the row already there; removeFromList takes one row out', () => {
  let l = addToList([], DEFAULT, '30');
  assert.equal(l.added, true);
  l = addToList(l.entries, ELIQUIS, null);
  assert.deepEqual(
    l.entries.map((e) => e.name),
    [DEFAULT, ELIQUIS],
  );
  const again = addToList(l.entries, 'aripiprazole 10 mg tablet', '60');
  assert.equal(again.updated, true);
  assert.deepEqual({ ...again.entries[0] }, { name: DEFAULT, qty: '60' });
  // Added again with no amount, a row keeps its own.
  assert.equal(addToList(again.entries, DEFAULT, null).entries[0].qty, '60');
  assert.deepEqual(
    removeFromList(again.entries, 0).map((e) => e.name),
    [ELIQUIS],
  );
  assert.equal(listCount(0), 'No medicines on the list.');
  assert.equal(listCount(1), '1 medicine on the list.');
  assert.equal(listCount(3), '3 medicines on the list.');
});

function rec(value, state = 'filed', file = 'nadac-test.csv') {
  return makeRecord({
    value,
    kind: 'usd',
    state,
    reason: 'A test figure.',
    source_name: 'CMS NADAC',
    source_url: 'https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704',
    source_file: file,
    effective_date: '2026-11-18',
    as_of_date: '2026-12-02',
    retrieved_date: '2026-12-03',
    per: '30 EA',
  });
}

test('listTotal: one RULES entry, through deriveRecord; added up exactly; a range adds low ends and high ends; the state is the weakest the inputs allow', () => {
  const rule = RULES.find((r) => r.id === 'list-total');
  assert.ok(rule, 'RULES has list-total');
  const one = (v) => ({ min: rec(v), max: rec(v) });
  const t = listTotal([one(0.1), one(0.2)]);
  assert.equal(t.min.value, 0.3, 'exact, not 0.30000000000000004');
  assert.equal(t.same, true);
  assert.equal(t.min.source_url, 'methodology.html#list-total');
  assert.equal(t.min.source_name, 'OpenBill calculation');
  assert.equal(t.state, 'derived', 'filed totals added up are derived');
  assert.match(t.min.reason, /\$0\.10 \+ \$0\.20 = \$0\.30/);
  const range = listTotal([one(3.71), { min: rec(10), max: rec(12.5) }]);
  assert.equal(range.same, false);
  assert.equal(range.min.value, 13.71);
  assert.equal(range.max.value, 16.21);
  const weak = listTotal([one(3.71), { min: rec(1, 'estimated'), max: rec(1, 'estimated') }]);
  assert.equal(weak.state, 'estimated', 'one estimated total makes the sum estimated');
  assert.equal(listTotal([]).missing, true);
});

test('listView: each row at its amount, as its card shows it; a name not in the file says so and is left out of the sum; no Medicare total', () => {
  const v = view([
    { name: DEFAULT, qty: '30' },
    { name: ELIQUIS, qty: '60' },
    { name: GONE, qty: '30' },
  ]);
  assert.equal(v.m, 3);
  assert.deepEqual(
    v.rows.map((r) => r.kind),
    ['drug', 'drug', 'gone'],
  );
  for (const r of v.rows.filter((x) => x.kind === 'drug')) {
    const s = summarize(byName.get(r.name), r.qty_text);
    // The row's average invoice price is the card's total, with the card's chip.
    const total = s.pack.min.value === s.pack.max.value ? s.pack.min.value : null;
    assert.equal(r.nadac.total, true);
    if (total !== null) assert.equal(r.nadac.text, `$${total.toFixed(2)}`);
    assert.equal(r.nadac.when, `NADAC file of ${AS_OF}`);
    assert.equal(r.href, `#drug=${encodeURIComponent(r.name)}&qty=${r.qty_text}`);
    if (!s.reference.missing) {
      assert.equal(r.medicare.unknown, false);
      assert.match(r.medicare.label, /\b20\d\d\b/, `${r.name}: Medicare's figure names its year`);
      assert.equal(r.medicare.state, s.reference.range.state);
    }
  }
  const gone = v.rows[2];
  assert.equal(gone.line.text, `We don't know yet: ${GONE} is not in the NADAC file of ${AS_OF}.`);
  // The sum: only the average invoice price totals of the rows that have one.
  assert.equal(v.sum.n, 2);
  assert.equal(v.sum.label, `Your own arithmetic: the average invoice prices above, added up for these amounts. 2 of 3 medicines.`);
  assert.ok(v.sum.left);
  const expected = v.rows.filter((r) => r.pack).reduce((a, r) => a + Math.round(r.pack.min.value * 100), 0);
  assert.equal(Math.round(v.sum.min.value * 100), expected);
  assert.ok(
    [v.sum.min, v.sum.max].every((r) => r.reason.split('Inputs: ')[1].split('; ').every((i) => i.startsWith('CMS NADAC'))),
    'every input of the sum is an average invoice price',
  );
  const text = listText(v);
  assert.equal(text.split(NOT_YOUR_PRICE).length - 1, 1, "Medicare's price is not your price. once");
  assert.doesNotMatch(text, /Medicare[^\n]*added up/i, 'no Medicare total');
  assert.deepEqual(banned(text), []);
  assert.ok(text.includes(`3. We don't know yet: ${GONE}`));
  assert.ok(text.includes('OpenBill build test-build.'));
});

test('listView: a row with no amount of its own opens at its card’s starting amount; an unusable amount is said and left out of the sum', () => {
  const v = view([
    { name: DEFAULT, qty: null },
    { name: ELIQUIS, qty: '0' },
  ]);
  const start = summarize(byName.get(DEFAULT), undefined).default_quantity.qty;
  assert.equal(v.rows[0].qty_text, String(start));
  assert.equal(v.rows[0].qty, null, 'the address keeps no amount for it');
  assert.equal(v.rows[1].nadac.total, false);
  assert.match(v.rows[1].nadac.reason, /^Quantity 0 is not usable/);
  assert.equal(v.sum.n, 1);
  assert.equal(v.sum.label, 'Your own arithmetic: the average invoice prices above, added up for these amounts. 1 of 2 medicines.');
  const solo = view([{ name: GONE, qty: null }]);
  assert.equal(solo.sum.missing, true);
  assert.equal(solo.sum.text, say('list.sum.none'));
  assert.equal(solo.medicare, false);
  assert.ok(!listText(solo).includes(NOT_YOUR_PRICE), 'no Medicare figure, no line about one');
  assert.equal(view([]).sum, null);
  assert.equal(view([{ name: DEFAULT, qty: '30' }]).sum.label, 'Your own arithmetic: the average invoice prices above, added up for these amounts. 1 of 1 medicine.');
});

test('listView over many products: every row at its starting amount has a figure or a reason, and no text uses a banned phrase', () => {
  const step = Math.max(1, Math.floor(products.length / 400));
  for (let i = 0; i < products.length; i += step * LIST_MAX_ROWS) {
    const entries = products.slice(i, i + step * LIST_MAX_ROWS).filter((_, k) => k % step === 0).map((p) => ({ name: p.name, qty: null }));
    const v = view(entries);
    for (const r of v.rows) {
      assert.equal(r.kind, 'drug', r.name);
      assert.ok(r.nadac.text, r.name);
      assert.ok(r.nadac.total || r.nadac.reason, r.name);
      assert.ok(r.medicare.text, r.name);
    }
    assert.deepEqual(banned(listText(v)), []);
  }
});
