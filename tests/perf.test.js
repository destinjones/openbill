// The load budget of decision 78: the bytes openbill.html costs to download, and the work the page
// does before its first card, measured in Node on the data inlined in the committed page.
// The phone figures (6x CPU, slow 4G) are in decision 78; CI measures the bytes and the work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { createUnpacker, linkRows } from '../src/core/pack.js';
import { groupProducts, buildIndexSteps, searchTables } from '../src/core/search.js';
import { partDNameContext, summarizeProduct } from '../src/core/rules.js';

const html = readFileSync(new URL('../openbill.html', import.meta.url), 'utf8');

// openbill.html gzipped (level 9), as built from the data of 2026-12-02 with stage 4's Part D
// totals (N7), Medicaid's average fill (N4) and the same-year and since-January blocks (N5):
// 1,196,519 bytes. Decision 78 set 1,067,296; decision 93 moved it to 1,122,932 for the totals;
// decision 96 moves it here, because N5's blocks add about 21 KB gzipped that the 5% could not
// hold, and the phone's first card, longest task and layout shift still meet decision 78's bounds.
// A build that grows past this by more than 5% fails here; a bigger page has to be a decision.
const GZIP_BUDGET = 1_196_519;

test('openbill.html gzipped stays within the budget of decisions 78, 93 and 96, plus 5%', () => {
  const gz = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 9 }).length;
  assert.ok(gz <= GZIP_BUDGET * 1.05, `openbill.html is ${gz} bytes gzipped; the budget is ${GZIP_BUDGET} + 5% (decisions 78, 93 and 96)`);
});

function inlineData() {
  const m = /<script type="application\/json" id="openbill-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'openbill.html has the openbill-data block');
  return zlib.inflateRawSync(Buffer.from(JSON.parse(m[1]).data, 'base64')).toString('utf8');
}

// The work is measured against parsing the same text whole, in the same run, so that a slower
// machine, or one busy with the other test files, moves both alike. The best of RUNS runs counts.
const RUNS = 5;
// The work before the first card, in the page's order: unpack (in slices of 250 items, as the page
// does), link, the Part D name context, products, and the showcase card's summary. On the machine
// that set the bound it cost about 7.5 parses of the text (about 400 ms); the bound is twice that.
const FIRST_CARD_PARSES = 15;
// The longest single slice of unpacking or of the search index. It cost about 0.4 of a parse; no
// slice may cost a whole one. A phone at 6x CPU parsed the text whole in 150 to 250 ms (the page's
// parse_ms, when it reads the block whole), so a slice inside this bound stays well inside the
// 600 ms longest task of decision 78.
const SLICE_PARSES = 1;

test('the work before the first card, and every slice after it, stay within their bounds', () => {
  const text = inlineData();
  let work = Infinity;
  let slice = Infinity;
  let ms = null;
  for (let run = 0; run < RUNS; run++) {
    const p0 = performance.now();
    const packed = JSON.parse(text);
    const parse = performance.now() - p0;
    let slowest = 0;
    const t0 = performance.now();
    const unpacker = createUnpacker(packed);
    for (let done = false; !done; ) {
      const t = performance.now();
      done = unpacker.step(250);
      slowest = Math.max(slowest, performance.now() - t);
    }
    const doc = unpacker.doc();
    const rows = linkRows(doc);
    const partDContext = partDNameContext(rows);
    const products = groupProducts(rows);
    const showcase = products.find((p) => p.name === 'ARIPIPRAZOLE 10 MG TABLET');
    assert.ok(showcase, 'the showcase product is in the data');
    const s = summarizeProduct(showcase.rows, 30, { partDContext, fees: doc.medicaid_dispensing_fees, sources: doc.sources, date: '2026-12-02', set: true });
    assert.ok(s, 'the showcase card has a summary');
    const spent = performance.now() - t0;
    const steps = buildIndexSteps(products, searchTables(doc));
    for (let done = false; !done; ) {
      const t = performance.now();
      done = steps.next().done;
      slowest = Math.max(slowest, performance.now() - t);
    }
    if (spent / parse < work) ms = { parse: Math.round(parse), spent: Math.round(spent) };
    work = Math.min(work, spent / parse);
    slice = Math.min(slice, slowest / parse);
  }
  assert.ok(work <= FIRST_CARD_PARSES, `the work before the first card cost ${work.toFixed(1)} parses of the text (${ms.spent} ms against ${ms.parse} ms, best of ${RUNS}); the bound is ${FIRST_CARD_PARSES}`);
  assert.ok(slice <= SLICE_PARSES, `the longest slice cost ${slice.toFixed(2)} parses of the text (best of ${RUNS}); the bound is ${SLICE_PARSES}`);
});
