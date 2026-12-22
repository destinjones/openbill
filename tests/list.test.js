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

// ---- The final stage 3 review (decision 89)

/** The first products whose starting amount is a stand-in (a placeholder quantity) with a total for it. */
const standIns = (n) => {
  const out = [];
  for (const p of products) {
    const s = summarize(p, summarize(p, undefined).default_quantity.qty);
    if (s.quantity.placeholder && s.pack && !s.pack.missing) out.push(p.name);
    if (out.length === n) break;
  }
  return out;
};

test('a stand-in amount keeps its figures, says so on paper and in the copied text, and is left out of the sum (decision 89)', () => {
  // ADVAIR HFA and ALPHAGAN P were the stand-ins here until N4: they start at Medicaid's average fill
  // now (the next test). These two have no fill, so they stay at the stand-in 1.
  const named = ['ALCOHOL 70% PREP PADS', 'BETADINE 10% SOLUTION'].filter((n) => byName.has(n));
  const names = named.length === 2 ? named : standIns(2);
  assert.equal(names.length, 2, 'two stand-in products with a total');
  const v = view([...names.map((name) => ({ name, qty: null })), { name: DEFAULT, qty: '30' }]);
  const [a, b, real] = v.rows;
  for (const r of [a, b]) {
    assert.equal(r.placeholder, true, r.name);
    assert.equal(r.nadac.total, true, `${r.name}: the figure stays, as the card shows it`);
    assert.deepEqual({ ...r.standin }, { key: 'list.qty.standin', text: say('list.qty.standin'), long: say('list.qty.placeholder'), records: [] });
  }
  assert.equal(real.placeholder, false);
  assert.equal(real.standin, null);
  // The sum: the counted amount only, and the line that says what was left out names stand-ins.
  assert.equal(v.sum.n, 1);
  assert.equal(v.sum.label, 'Your own arithmetic: the average invoice prices above, added up for these amounts. 1 of 3 medicines.');
  assert.equal(v.sum.left, say('list.sum.left'));
  assert.match(v.sum.left, /stand-in/);
  assert.equal(v.sum.min.value, real.pack.min.value);
  // Copied text: each stand-in amount is said after the amount, and the left-out line follows the sum.
  const text = listText(v);
  for (const r of [a, b]) assert.ok(text.includes(`${r.name}, ${r.qty_phrase} (${say('list.qty.standin')}): average invoice price`), r.name);
  assert.ok(text.includes(`2. ${b.name}, ${b.qty_phrase} (`));
  assert.ok(text.includes(`3. ${DEFAULT}, 30 tablets: average invoice price`));
  assert.ok(text.includes(v.sum.left));
  // A list of stand-ins only adds nothing up.
  const only = view(names.map((name) => ({ name, qty: null })));
  assert.equal(only.sum.missing, true);
  assert.equal(only.sum.text, say('list.sum.none'));
  // The same product at a counted amount is added up, with no stand-in line.
  const set = view([{ name: names[0], qty: '2' }]);
  assert.equal(set.rows[0].placeholder, false);
  assert.equal(set.rows[0].standin, null);
  assert.equal(set.sum.n, 1);
});

// N4 (decision 94): a row at Medicaid's average fill is not the reader's amount either. It keeps its
// figure, says it is Medicaid's average fill on paper and in the copied text, with the chip's one
// decimal, and is left out of the sum; an amount the reader sets is counted.
test('a row at Medicaid’s average fill keeps its figure, says so, and is left out of the sum (decision 94)', () => {
  const names = ['ADVAIR HFA 115-21 MCG INHALER', 'ALPHAGAN P 0.1% DROPS'];
  for (const n of names) assert.ok(byName.has(n), n);
  const v = view([...names.map((name) => ({ name, qty: null })), { name: DEFAULT, qty: '30' }]);
  const [a, b, real] = v.rows;
  for (const r of [a, b]) {
    assert.equal(r.placeholder, true, r.name);
    assert.equal(r.nadac.total, true, r.name);
    const { records, ...words } = r.standin;
    assert.deepEqual(words, { key: 'list.qty.fill', text: "Medicaid's average fill, derived, not your prescription", long: "Medicaid's average fill, derived, not your prescription: enter the amount on your label." });
    assert.deepEqual(records.map((x) => [x.kind, x.state]), [['quantity', 'filed'], ['count', 'filed']], 'the units and prescriptions it was worked out from');
    assert.doesNotMatch(r.standin.text, /this pack/i);
  }
  assert.equal(a.qty_phrase, '12.8 grams');
  assert.equal(b.qty_phrase, '8.3 mL');
  assert.equal(v.sum.n, 1);
  assert.equal(v.sum.min.value, real.pack.min.value);
  const text = listText(v);
  assert.ok(text.includes(`${a.name}, 12.8 grams (Medicaid's average fill, derived, not your prescription): average invoice price`), text);
  // Decision 99 (review F5): the file the amount comes from is one of the list's sources, once, in the
  // copied text and on paper; and only while a row is at Medicaid's average fill.
  const { sdud } = doc.sources;
  const sdudLine = `CMS, State Drug Utilization Data, ${sdud.period.replace('/', ' to ')} (${sdud.source_file}), file of ${sdud.as_of_date}, retrieved ${sdud.retrieved_date}: the units and prescriptions behind Medicaid's average fill`;
  assert.deepEqual(v.sources.filter((x) => x.key === 'list.source.sdud').map((x) => x.text), [sdudLine]);
  assert.ok(text.includes(sdudLine));
  const set = view([{ name: names[0], qty: '13' }]);
  assert.ok(!listText(set).includes('State Drug Utilization Data'), 'the reader’s own amount has no such source');
  assert.equal(set.rows[0].placeholder, false);
  assert.equal(set.rows[0].standin, null);
  assert.equal(set.sum.n, 1);
});

// Stage 3's open issue (decision 90): a 1 the reader typed for a stand-in product still read as the
// stand-in. An amount on the list is the reader's: typed in the row's box or kept in the list's link,
// even a 1. Only a row with no amount of its own is at its card's start, and so at a stand-in.
test('an amount of the reader’s own is never a stand-in, even the stand-in’s 1; summarize is told it is the reader’s (decision 90)', () => {
  const [name] = standIns(1);
  assert.ok(name, 'a stand-in product with a total');
  const start = String(summarize(byName.get(name), undefined).default_quantity.qty);
  assert.equal(start, '1', `${name} starts at a stand-in 1`);
  const calls = [];
  const spy = (p, q, set) => {
    calls.push({ q, set });
    return summarizeProduct(p.rows, q, { ...opts, set: Boolean(set) });
  };
  const v = listView([{ name, qty: null }, { name: DEFAULT, qty: '30' }], { find, summarize: spy, asOf: AS_OF, today: TODAY });
  assert.equal(v.rows[0].placeholder, true);
  assert.ok(v.rows[0].standin);
  assert.equal(v.sum.n, 1);
  assert.ok(calls.some((c) => c.q === start && c.set === false), 'the start is not the reader’s');
  calls.length = 0;
  for (const typed of ['1', '1.0', ' 1 ']) {
    const own = listView([{ name, qty: typed.trim() }, { name: DEFAULT, qty: '30' }], { find, summarize: spy, asOf: AS_OF, today: TODAY });
    const r = own.rows[0];
    assert.equal(r.placeholder, false, typed);
    assert.equal(r.standin, null, typed);
    assert.equal(r.nadac.total, true, typed);
    // Summed, and the sum is the two totals.
    assert.equal(own.sum.n, 2, typed);
    assert.equal(own.sum.left, null, typed);
    assert.ok(Math.abs(own.sum.min.value - (r.pack.min.value + own.rows[1].pack.min.value)) < 1e-9, typed);
    assert.ok(!listText(own).includes(say('list.qty.standin')), `${typed}: the copied text calls it no stand-in`);
  }
  assert.ok(calls.length > 0 && calls.every((c) => c.q === undefined || c.set === true), 'an amount in the entry is passed as the reader’s');
  // The same holds when summarize ignores the third argument, as a drug page's one-row sheet does.
  const plain = view([{ name, qty: '1' }]);
  assert.equal(plain.rows[0].placeholder, false);
  assert.equal(plain.rows[0].standin, null);
  assert.equal(plain.sum.n, 1);
  // The link keeps the amount, and reading it back keeps the row the reader's.
  const back = parseList(parseHash(listHash([{ name, qty: '1' }])).list).entries;
  assert.deepEqual(back.map((e) => ({ ...e })), [{ name, qty: '1' }]);
  assert.equal(view(back).rows[0].standin, null);
});

test('a list exactly at the cap is full; one under it is not', () => {
  const at = (n) => view(products.slice(0, n).map((p) => ({ name: p.name, qty: null })));
  assert.equal(at(LIST_MAX_ROWS).m, LIST_MAX_ROWS);
  assert.equal(at(LIST_MAX_ROWS).full, true);
  assert.equal(at(LIST_MAX_ROWS - 1).full, false);
});

test('a + typed in a link is a space, as URLSearchParams reads it; listPart() never writes one', () => {
  assert.deepEqual({ ...parseList('LIPITOR+20+MG+TABLET*30').entries[0] }, { name: 'LIPITOR 20 MG TABLET', qty: '30' });
  assert.deepEqual({ ...parseList('A%2BB').entries[0] }, { name: 'A+B', qty: null });
  assert.doesNotMatch(listHash([{ name: 'A B+C', qty: '1' }]), /\+/);
});

test('a list with no Medicare figure has no line about one; a Part B row names its quarter', () => {
  const none = products.find((p) => {
    const s = summarize(p, undefined);
    return !s.reference || s.reference.missing;
  });
  const v = view([{ name: none.name, qty: null }]);
  assert.equal(v.rows[0].medicare.unknown, true);
  assert.equal(v.medicare, false);
  assert.ok(!listText(v).includes(NOT_YOUR_PRICE), `${none.name}: no Medicare figure, no line about one`);
  const partB = products.find((p) => (summarize(p, undefined).reference || {}).kind === 'part_b');
  const s = summarize(partB, undefined);
  assert.ok(s.reference.quarter, 'the Part B figure has its quarter');
  const b = view([{ name: partB.name, qty: null }]);
  assert.equal(b.rows[0].medicare.kind, 'part_b');
  assert.equal(b.rows[0].medicare.label, say('list.medicare.partb', { quarter: s.reference.quarter }));
  assert.equal(b.rows[0].medicare.quarter, s.reference.quarter);
  assert.ok(listText(b).includes(`Medicare Part B payment limit, ${s.reference.quarter}: `));
  assert.ok(listText(b).includes(NOT_YOUR_PRICE));
});

test('a link cut before its end was read says it had more than a list holds, with no count of the part never read', () => {
  const p = parseList(Array.from({ length: 4000 }, (_, i) => `DRUG${i}*1`).join('~'));
  assert.equal(p.cut, true);
  assert.equal(p.entries.length, LIST_MAX_ROWS);
  assert.ok(p.over > 0);
  const notes = listNotes(p);
  assert.deepEqual(
    notes.map((l) => l.key),
    ['list.cut', 'list.over'],
  );
  assert.equal(notes[1].text, 'This link had more medicines than the 20 a list can hold, so the rest were left out.');
  assert.doesNotMatch(notes[1].text, /\d+ more/);
  // A link read whole still gives its count.
  const whole = parseList(Array.from({ length: 27 }, (_, i) => `DRUG${i}*1`).join('~'));
  assert.equal(whole.cut, false);
  assert.equal(listNotes(whole)[0].text, say('list.over', { n: '7', max: String(LIST_MAX_ROWS) }, 0));
});

test('a link read whole is written back whole: the rows kept are bounded as listHash() writes them', () => {
  // A fragment may hold ! $ , and ' as they are; listPart() escapes some at three times the length.
  for (const ch of ['!', '$', ',', "'", 'A']) {
    const raw = Array.from({ length: LIST_MAX_ROWS }, (_, i) => `${ch.repeat(195)}${String(i).padStart(3, '0')}`).join('~');
    const first = parseList(parseHash(`#list=${raw}`).list);
    const written = listHash(first.entries);
    assert.ok(written.length - '#list='.length <= LIST_MAX_CHARS, `${ch}: ${written.length}`);
    const again = parseList(parseHash(written).list);
    assert.deepEqual(
      again.entries.map((e) => ({ ...e })),
      first.entries.map((e) => ({ ...e })),
      ch,
    );
    assert.equal(again.cut, false, ch);
    // Only what would not fit was left out, and the screen says the link was cut.
    if (ch === 'A') assert.equal(first.cut, false);
    else {
      assert.equal(first.cut, true, ch);
      assert.ok(first.entries.length < LIST_MAX_ROWS && first.entries.length > 0, `${ch}: ${first.entries.length}`);
    }
  }
});

// M4's fixtures (decision 89): three branches the shipped data does not reach. A sum whose low and
// high ends come from inputs of different states is estimated (S6); a row whose NDC totals differ in
// state takes the card's own NADAC state, not the low end's (S15); a Medicare figure whose sources
// differ in age shows the older one's chip (S13).
test('fixtures: a sum of mixed states is estimated; a row of mixed states keeps the card’s; the older source’s chip wins', () => {
  // S6: the low ends from filed inputs, the high ends from an estimated one.
  const sum = listTotal([{ min: rec(3.5, 'filed'), max: rec(3.9, 'estimated') }]);
  assert.equal(sum.same, false);
  assert.notEqual(sum.min.state, 'estimated');
  assert.equal(sum.max.state, 'estimated');
  assert.equal(sum.state, 'estimated');
  // S15: a row whose low end is estimated and high end filed takes the card's NADAC state.
  const s = summarize(byName.get(DEFAULT), 30);
  const mixed = (p, q) => {
    const x = summarize(p, q);
    return p.name === DEFAULT ? { ...x, pack: { ...x.pack, same: false, min: rec(3.5, 'estimated'), max: rec(3.9, 'filed') } } : x;
  };
  const row = listView([{ name: DEFAULT, qty: '30' }], { find, summarize: mixed, asOf: AS_OF, today: TODAY, buildId: 'test-build' }).rows[0];
  assert.notEqual(s.nadac.state, 'estimated', 'the fixture needs the low end to differ from the card');
  assert.equal(row.nadac.state, s.nadac.state);
  assert.equal(row.nadac.text, '$3.50 – $3.90');
  const partB = products.find((p) => {
    const x = summarize(p, undefined);
    return !x.reference.missing && x.reference.kind === 'part_b' && x.freshness_inputs.some((f) => f.source === 'asp_limits');
  });
  assert.ok(partB, 'a Part B product');
  const older = (p, q) => {
    const x = summarize(p, q);
    if (p !== partB) return x;
    const lim = x.freshness_inputs.find((f) => f.source === 'asp_limits');
    const old = { source: 'asp_crosswalk', record: { ...lim.record, period: '2020-01-01/2020-03-31', as_of_date: '2020-01-01', effective_date: '2020-01-01' } };
    return { ...x, freshness_inputs: [lim, old] };
  };
  const fresh = listView([{ name: partB.name, qty: null }], { find, summarize, asOf: AS_OF, today: TODAY, buildId: 'test-build' }).rows[0].medicare.fresh;
  const stale = listView([{ name: partB.name, qty: null }], { find, summarize: older, asOf: AS_OF, today: TODAY, buildId: 'test-build' }).rows[0].medicare.fresh;
  assert.equal(fresh, null, 'this Part B figure is fresh');
  assert.ok(stale && stale.tier !== 'ok', 'the older source’s chip');
});
