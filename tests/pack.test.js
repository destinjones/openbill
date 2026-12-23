import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { PACK_FORMAT, DRUGS_SCHEMA, TABLE_KEYS, TRANSFORMS, CHUNK_ITEMS, packDrugs, packedText, packedTextReader, unpackDrugs, createUnpacker, linkRows } from '../src/core/pack.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/drugs.v3.sample.json', import.meta.url), 'utf8'));
const viaJson = (x) => JSON.parse(JSON.stringify(x));
const roundTrip = (doc) => unpackDrugs(viaJson(packDrugs(doc)));

test('pack round trip: the fixture (schema /5), tables included', () => {
  // Schema /5 (decision 92) adds part_d_totals, a third table packed like the other two.
  assert.equal(FIXTURE.schema, 'openbill.drugs/5');
  const back = roundTrip(FIXTURE);
  assert.deepStrictEqual(back, FIXTURE);
  assert.equal(JSON.stringify(back), JSON.stringify(FIXTURE), 'same key order, byte for byte');
  assert.deepStrictEqual(unpackDrugs(packDrugs(FIXTURE)), FIXTURE, 'also without a JSON trip');
  const p = packDrugs(FIXTURE);
  assert.deepEqual(
    p.tables.map((t) => t.key),
    ['part_d_names', 'part_b_codes', 'part_d_totals'],
    'the three tables are packed column by column, not stored as is',
  );
  assert.equal(p.head.part_d_names, undefined);
  assert.equal(p.head.part_b_codes, undefined);
  assert.equal(p.head.part_d_totals, undefined);
  assert.deepEqual(p.tables[0].keys, Object.keys(FIXTURE.part_d_names));
  assert.deepEqual(p.tables[2].keys, Object.keys(FIXTURE.part_d_totals));
  assert.deepEqual([...TABLE_KEYS], ['part_d_names', 'part_b_codes', 'part_d_totals']);
});

test('pack: format version and determinism', () => {
  const p = packDrugs(FIXTURE);
  assert.equal(p.format, PACK_FORMAT);
  // pack/3 (decision 78): a row's package NDC, and what a string quotes of its own item, are written once.
  assert.equal(PACK_FORMAT, 'openbill.pack/3');
  assert.equal(JSON.stringify(packDrugs(FIXTURE)), JSON.stringify(p));
  assert.throws(() => unpackDrugs({ ...p, format: 'openbill.pack/2' }), /expected format openbill\.pack\/3/);
  assert.throws(() => unpackDrugs({ ...p, transforms: [[99]] }), /unknown transform 99/);
  assert.throws(() => unpackDrugs(null), /expected format/);
  assert.throws(() => unpackDrugs({ ...p, rows: p.rows - 1 }), /belong to no table/);
  assert.throws(() => packDrugs({ schema: 'x' }), /rows array/);
  assert.throws(() => packDrugs(null), /rows array/);
  assert.throws(() => packDrugs({ rows: [[1, 2]] }), /not arrays/);
  assert.throws(() => packDrugs({ rows: [{ a: NaN }] }), /non-finite/);
  assert.throws(() => packDrugs({ rows: [{ a: () => 1 }] }), /cannot pack/);
  assert.throws(() => packDrugs({ rows: [], part_d_names: { k: { a: Infinity } } }), /non-finite/);
});

test('pack round trip: awkward shapes', () => {
  const doc = {
    schema: 'test',
    nested: { deep: [1, { two: null }] },
    rows: [
      { a: null, b: false, c: true, d: 0, e: '', f: {}, g: [], h: ['1', '5'], i: { j: { k: 'x' } }, l: [{ m: 1 }], n: -1.5e-7, o: 1e21 },
      { a: 'now a string', b: 1, c: null, i: null, extra: 'only here' },
      { 'key with.dots': 1, 'weird"key': '\u0000 💊', __proto__x: 1 },
      {},
      'a bare string row',
      42,
      null,
      { a: null, b: false, c: true, d: 0, e: '', f: {}, g: [], h: ['1', '5'], i: { j: { k: 'x' } }, l: [{ m: 1 }], n: 2, o: 3 },
    ],
    counts: { rows: 8 },
  };
  assert.deepStrictEqual(roundTrip(doc), doc);
  assert.equal(JSON.stringify(roundTrip(doc)), JSON.stringify(doc));
  // undefined values survive an in-memory round trip.
  const withUndefined = { rows: [{ a: undefined, b: 1 }] };
  assert.deepStrictEqual(unpackDrugs(packDrugs(withUndefined)), withUndefined);
  // A "__proto__" key is kept as data, not turned into a prototype, in rows and table keys.
  const proto = JSON.parse('{"rows":[{"__proto__":{"polluted":true},"x":1}],"part_b_codes":{"__proto__":{"hcpcs":"x"}}}');
  const back = roundTrip(proto);
  assert.equal(Object.getPrototypeOf(back.rows[0]), Object.prototype);
  assert.deepEqual(Object.keys(back.rows[0]), ['__proto__', 'x']);
  assert.deepEqual(Object.keys(back.part_b_codes), ['__proto__']);
  assert.equal({}.polluted, undefined);
  // setOwn() assigns every other key directly (decision 53): keys Object.prototype also has stay
  // plain data, at the top of an item and nested inside one, in rows, tables and the doc.
  const inherited = JSON.parse('{"rows":[{"constructor":"c","toString":1,"hasOwnProperty":{"valueOf":"v","__proto__":{"deep":true}},"__defineGetter__":null,"x":{"__proto__":2}}],"part_d_names":{"constructor":{"valueOf":3}},"toString":"top"}');
  const again = roundTrip(inherited);
  assert.equal(JSON.stringify(again), JSON.stringify(inherited));
  assert.deepEqual(Object.keys(again.rows[0]), ['constructor', 'toString', 'hasOwnProperty', '__defineGetter__', 'x']);
  assert.equal(Object.getPrototypeOf(again.rows[0].hasOwnProperty), Object.prototype);
  assert.deepEqual(Object.keys(again.rows[0].hasOwnProperty), ['valueOf', '__proto__']);
  assert.equal(again.rows[0].hasOwnProperty.deep, undefined);
  assert.equal(Object.getPrototypeOf(again.rows[0].x), Object.prototype);
  assert.deepEqual(Object.keys(again.part_d_names), ['constructor']);
  assert.equal({}.deep, undefined);
  assert.deepStrictEqual(roundTrip({ rows: [] }), { rows: [] });
});

test('pack: tables that are not objects of objects are kept as is, still lossless', () => {
  const docs = [
    { rows: [{ a: 1 }], part_d_names: null, part_b_codes: { J1: 'not an object' } },
    { rows: [{ a: 1 }], part_d_names: {}, part_b_codes: [] },
    { part_b_codes: { J1: { hcpcs: 'J1', labelers: ['A', 'B'] }, J2: { hcpcs: 'J2', labelers: [] } }, rows: [], schema: 'openbill.drugs/4' },
  ];
  for (const doc of docs) {
    assert.deepStrictEqual(roundTrip(doc), doc, JSON.stringify(doc));
    assert.equal(JSON.stringify(roundTrip(doc)), JSON.stringify(doc), 'key order');
  }
  assert.deepEqual(packDrugs(docs[0]).tables, []);
  assert.deepEqual(
    packDrugs(docs[1]).tables.map((t) => t.key),
    ['part_d_names'],
  );
});

function bigDoc(n) {
  // ~n rows shaped like the fixture rows, with distinct NDCs and varied values, and tables
  // grown in proportion (one Part D name per 8 rows, one HCPCS code per 30 rows, as in the
  // real data: 30,031 rows, ~3,600 names, ~1,000 codes).
  const rows = [];
  const names = {};
  const codes = {};
  const nameKeys = Object.keys(FIXTURE.part_d_names);
  const codeKeys = Object.keys(FIXTURE.part_b_codes);
  for (let i = 0; i < n / 8; i++) {
    const e = viaJson(FIXTURE.part_d_names[nameKeys[i % nameKeys.length]]);
    e.brand_name = `${e.brand_name} ${i}`;
    e.avg_per_unit.value = Number(((i % 991) * 0.0731 + 0.01).toFixed(4));
    names[`${e.brand_name}|${e.generic_name}`] = e;
  }
  for (let i = 0; i < n / 30; i++) {
    const e = viaJson(FIXTURE.part_b_codes[codeKeys[i % codeKeys.length]]);
    e.hcpcs = `J${String(1000 + i)}`;
    e.payment_limit.value = Number(((i % 97) * 1.37 + 0.05).toFixed(3));
    codes[e.hcpcs] = e;
  }
  const nk = Object.keys(names);
  const ck = Object.keys(codes);
  for (let i = 0; i < n; i++) {
    const row = viaJson(FIXTURE.rows[i % FIXTURE.rows.length]);
    row.ndc = String(10000000000 + i * 7919);
    row.name = `${row.name} #${Math.floor(i / 5)}`;
    row.nadac.value = Number(((i % 997) * 0.01379 + 0.00153).toFixed(5));
    row.nadac.effective_date = ['2026-09-23', '2026-09-16', '2026-08-19'][i % 3];
    if (row.identity) row.identity.package_ndc = row.ndc;
    if (row.part_d) row.part_d.key = nk[i % nk.length];
    if (row.part_b) row.part_b.hcpcs = ck[i % ck.length];
    rows.push(row);
  }
  return { ...viaJson(FIXTURE), part_d_names: names, part_b_codes: codes, rows };
}

test('pack/3 writes a package NDC, a quoted string and a repeated value once, and reads them back', () => {
  const row = (ndc, pkg, desc, partB = null) => ({
    ndc,
    name: 'X',
    identity: { package_ndc: pkg, package_description: desc },
    nadac: { value: 1.5, effective_date: '2026-11-18' },
    nadac_history: { low: { value: 1.5, effective_date: '2026-11-18', as_of_date: '2026-11-18' }, high: { value: 2, effective_date: '2026-01-07', as_of_date: '2026-01-14' } },
    part_b: partB,
  });
  const doc = {
    schema: DRUGS_SCHEMA,
    rows: [
      row('69452035325', '69452-353-25', '180 TABLET in 1 BOTTLE (69452-353-25)'),
      row('70000065601', '70000-0656-1', '1 BLISTER PACK in 1 CARTON (70000-0656-1) / 10 TABLET in 1 BLISTER PACK'),
      row('00002143380', '0002-1433-80', '1 PEN in 1 CARTON (0002-1433-80) and (0002-1433-80) again', {
        hcpcs: 'J1',
        package_size: { value: 1, reason: "FDA's package description (1 PEN in 1 CARTON (0002-1433-80) and (0002-1433-80) again) gives 1 per NDC (0002-1433-80)." },
      }),
      // Not the row's NDC with dashes, and a description that does not quote it: kept as they are.
      row('12345678901', '12345-678-901', 'no NDC in here'),
      row('00002143380', '2-1433-80', ''),
    ],
    part_d_names: {
      'Abacavir|Abacavir Sulfate': { brand_name: 'Abacavir', generic_name: 'Abacavir Sulfate', claims: { value: 3, reason: 'Part D claims for Abacavir / Abacavir Sulfate, all makers.' } },
      'A|A': { brand_name: '', generic_name: 'A', claims: { value: 1, reason: 'for  / A' } },
    },
  };
  const p = packDrugs(doc);
  const used = p.transforms.map(([id]) => TRANSFORMS[id].path.join('.'));
  for (const path of ['identity.package_ndc', 'identity.package_description', 'part_b.package_size.reason', 'claims.reason', 'nadac_history.low.as_of_date']) assert.ok(used.includes(path), path);
  const json = JSON.stringify(p);
  assert.doesNotMatch(json, /69452-353-25|70000-0656-1|0002-1433-80/, 'the dashed NDCs are not stored');
  assert.match(json, /12345-678-901/, 'one that is not the NDC with dashes is stored as it is');
  assert.doesNotMatch(json, /for Abacavir \/ Abacavir Sulfate/, 'the names in the reason are marks');
  assert.equal(json.split('2026-11-18').length - 1, 1, 'a date the rows repeat is stored once');
  assert.equal(JSON.stringify(roundTrip(doc)), JSON.stringify(doc));
  assert.deepStrictEqual(roundTrip(doc), doc);

  // A doc whose strings use every mark character, with a number and true where a transform would
  // write them: those transforms are left out, and the doc still reads back exactly.
  const odd = viaJson(doc);
  odd.rows[0].identity.package_description = 'uses ~^`@|#$ all';
  odd.rows[1].identity.package_ndc = 5;
  odd.rows[2].nadac_history.low.value = true;
  const q = packDrugs(odd);
  const kept = q.transforms.map(([id]) => TRANSFORMS[id]);
  assert.deepEqual(kept.filter((t) => t.kind === 'quote'), [], 'no marks left');
  assert.ok(!kept.some((t) => t.path.join('.') === 'identity.package_ndc'), 'a number at package_ndc');
  assert.ok(!kept.some((t) => t.path.join('.') === 'nadac_history.low.value'), 'true at the low value');
  assert.equal(JSON.stringify(roundTrip(odd)), JSON.stringify(odd));
  assert.deepStrictEqual(roundTrip(odd), odd);
});

test('createUnpacker rebuilds the doc a slice at a time, the same as unpackDrugs', () => {
  const p = viaJson(packDrugs(FIXTURE));
  for (const n of [1, 2, 7, 1000]) {
    const u = createUnpacker(viaJson(p));
    assert.throws(() => u.doc(), /not every item/);
    let steps = 0;
    while (!u.step(n)) steps++;
    assert.equal(steps, Math.ceil(u.total / n) - 1, `slices of ${n}`);
    assert.equal(JSON.stringify(u.doc()), JSON.stringify(FIXTURE));
  }
  // The values come in chunks of CHUNK_ITEMS items, after everything else; given one at a time, as a
  // page reading the data as it arrives gives them, the unpacker goes as far as it has them.
  const big = bigDoc(5000);
  const { chunks, ...header } = viaJson(packDrugs(big));
  const tableItems = TABLE_KEYS.reduce((n, k) => n + Object.keys(big[k] || {}).length, 0);
  assert.equal(chunks.length, Math.ceil((5000 + tableItems) / CHUNK_ITEMS));
  const u = createUnpacker({ ...header, chunks: [] });
  assert.equal(u.step(10), false, 'nothing to do before the first chunk');
  for (const c of chunks) {
    u.add(c);
    u.step(CHUNK_ITEMS / 2);
    u.step(CHUNK_ITEMS);
  }
  assert.equal(u.step(1), true);
  assert.equal(JSON.stringify(u.doc()), JSON.stringify(big));
});

test('packedText is the packed JSON with a chunk a line, and packedTextReader reads it in any pieces', () => {
  const big = bigDoc(5000);
  const packed = viaJson(packDrugs(big));
  const text = packedText(packed);
  assert.deepEqual(JSON.parse(text), packed);
  assert.equal(text.split('\n').length, packed.chunks.length + 2);
  // As the page reads it: the header, then each chunk as it completes, then the fields after them.
  for (const size of [3, 997, 65536, text.length]) {
    const reader = packedTextReader();
    const parts = [];
    for (let at = 0; at < text.length; at += size) for (const read of reader.push(text.slice(at, at + size))) parts.push(read());
    const [header, ...chunks] = parts;
    assert.deepEqual(header.chunks, [], `pieces of ${size}`);
    assert.equal(chunks.length, packed.chunks.length, `pieces of ${size}`);
    const u = createUnpacker(header);
    for (const c of chunks) {
      u.add(c);
      u.step(CHUNK_ITEMS);
    }
    for (const fields of reader.end()) Object.assign(header, fields);
    assert.equal(u.step(1), true);
    assert.equal(JSON.stringify(u.doc()), JSON.stringify(big), `pieces of ${size}`);
  }
  // JSON with no line breaks (packed some other way) is read whole at the end.
  const whole = packedTextReader();
  assert.deepEqual(whole.push(JSON.stringify(packed)), []);
  assert.deepEqual(whole.end(), [packed]);
  // A text cut short is refused, not read as far as it goes.
  const cut = packedTextReader();
  cut.push(text.slice(0, text.lastIndexOf('\n') - 5));
  assert.throws(() => cut.end());
  // A chunk after the last line break is refused by how the tail must start (review CT-5) …
  const late = packedTextReader();
  late.push(text.slice(0, text.lastIndexOf('\n') + 1));
  late.push(`${JSON.stringify(packed.chunks[0])}],"x":1}`);
  assert.throws(() => late.end(), /does not end as packedText\(\) ends it/);
  // … and a tail with a "chunks" key of its own, which would bring chunks back, by its own check.
  const twice = packedTextReader();
  twice.push(text.slice(0, text.lastIndexOf('\n') + 1));
  twice.push(`],"chunks":[${JSON.stringify(packed.chunks[0])}]}`);
  assert.throws(() => twice.end(), /a "chunks" key of its own/);
});

test('pack is small: under 35% of the full JSON', () => {
  const doc = bigDoc(10000);
  const full = JSON.stringify(doc).length;
  const packed = JSON.stringify(packDrugs(doc)).length;
  assert.ok(packed < 0.35 * full, `packed ${packed} vs full ${full} (${((100 * packed) / full).toFixed(1)}%)`);
  assert.deepStrictEqual(roundTrip(doc), doc);
  assert.equal(linkRows(doc).length, 10000);
});

test('pack round trip on data/drugs.json (schema openbill.drugs/5)', (t) => {
  const path = new URL('../data/drugs.json', import.meta.url);
  if (!existsSync(path)) {
    t.skip('data/drugs.json does not exist yet');
    return;
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    t.skip(`data/drugs.json is not readable JSON right now (${e.message}); it may be mid-write`);
    return;
  }
  if (doc.schema !== DRUGS_SCHEMA) {
    t.skip(`data/drugs.json is schema ${JSON.stringify(doc.schema)}, not ${DRUGS_SCHEMA} yet; tools/build_drugs.py has to be re-run`);
    return;
  }
  const full = JSON.stringify(doc).length;
  const packedJson = JSON.stringify(packDrugs(doc));
  // pack/3 writes 7.9 MB of the 75 MB, where pack/2 wrote 10.3 MB (decision 78).
  assert.ok(packedJson.length < 0.15 * full, `packed ${packedJson.length} vs full ${full}`);
  const back = unpackDrugs(JSON.parse(packedJson));
  assert.deepStrictEqual(back, doc);
  assert.equal(JSON.stringify(back), JSON.stringify(doc), 'same key order, byte for byte');
  // Every row links: no dangling Part D name or HCPCS code.
  const linked = linkRows(doc);
  assert.equal(linked.length, doc.rows.length);
  for (const r of linked) {
    if (r.part_d) assert.ok('avg_per_unit' in r.part_d && 'brand_name' in r.part_d, r.ndc);
    if (r.part_b) assert.ok('payment_limit' in r.part_b && Array.isArray(r.part_b.labelers), r.ndc);
  }
});

const SAMPLE = FIXTURE.rows.find((r) => r.part_d && r.part_d.key === 'Metformin Hcl|Metformin Hcl');
const ONDANSETRON = FIXTURE.rows.find((r) => r.name.startsWith('ONDANSETRON'));

test('linkRows expands part_d and part_b exactly as the contract lists them', () => {
  const before = JSON.stringify(FIXTURE);
  const rows = linkRows(FIXTURE);
  assert.equal(JSON.stringify(FIXTURE), before, 'the doc is not modified');
  assert.equal(rows.length, FIXTURE.rows.length);
  const m = rows.find((r) => r.ndc === SAMPLE.ndc);
  assert.deepEqual(Object.keys(m.part_d), ['key', 'basis', 'brand_name', 'generic_name', 'avg_per_unit', 'claims', 'outlier']);
  assert.equal(m.part_d.key, 'Metformin Hcl|Metformin Hcl');
  assert.equal(m.part_d.basis, 'generic');
  assert.equal(m.part_d.avg_per_unit, FIXTURE.part_d_names['Metformin Hcl|Metformin Hcl'].avg_per_unit, 'the table record itself, shared');
  const o = rows.find((r) => r.ndc === ONDANSETRON.ndc);
  assert.deepEqual(Object.keys(o.part_b), [
    'hcpcs',
    'hcpcs_dosage',
    'short_description',
    'payment_limit',
    'coinsurance_pct',
    'labelers',
    'bill_units_per_package',
    'package_size',
    'package_qty',
    'package_unit',
  ]);
  assert.equal(o.part_b.payment_limit, FIXTURE.part_b_codes.J2405.payment_limit);
  assert.equal(o.part_b.package_size, ONDANSETRON.part_b.package_size);
  assert.deepEqual(o.part_b.labelers, ['Fixture Labeler A, Inc.', 'Fixture Labeler B, LLC']);
  // Everything else is the row's own, in the row's key order.
  assert.deepEqual(Object.keys(o), Object.keys(ONDANSETRON));
  assert.equal(o.nadac, ONDANSETRON.nadac);
  // null stays null.
  const apap = rows.find((r) => r.name.startsWith('ACETAMINOPHEN'));
  assert.equal(apap.part_d, null);
  assert.equal(apap.part_b, null);
});

test('linkRows: read-only results, shared part_d objects, missing fields stay missing', () => {
  const rows = linkRows(FIXTURE);
  const o = rows.find((r) => r.ndc === ONDANSETRON.ndc);
  assert.ok(Object.isFrozen(rows));
  assert.ok(Object.isFrozen(o));
  assert.ok(Object.isFrozen(o.part_b));
  assert.throws(() => {
    'use strict';
    o.part_b.package_unit = 'EA';
  }, TypeError);
  const doc = viaJson(FIXTURE);
  const twin = viaJson(SAMPLE);
  twin.ndc = '90001000102';
  doc.rows.push(twin);
  delete doc.part_d_names['Metformin Hcl|Metformin Hcl'].claims;
  const linked = linkRows(doc);
  const a = linked.find((r) => r.ndc === SAMPLE.ndc);
  const b = linked.find((r) => r.ndc === '90001000102');
  assert.equal(a.part_d, b.part_d, 'one part_d object per key and basis');
  assert.equal('claims' in a.part_d, false, 'nothing filled in for a missing field');
  delete doc.part_b_codes.J2405.labelers;
  assert.equal('labelers' in linkRows(doc).find((r) => r.ndc === ONDANSETRON.ndc).part_b, false);
});

test("linkRows passes a row's route_from, route, product_ndc and inner_of through, and packing keeps them", () => {
  // docs/ARCHITECTURE.md: a row whose * join depends on a route taken from FDA's product record
  // carries part_d = { key, basis, route_from: "fda_product", route, product_ndc, inner_of }.
  const doc = viaJson(FIXTURE);
  const twin = viaJson(SAMPLE);
  twin.ndc = '90001000103';
  twin.identity = null;
  twin.part_d = { key: SAMPLE.part_d.key, basis: SAMPLE.part_d.basis, route_from: 'fda_product', route: 'ORAL', product_ndc: '9000-100', inner_of: ['9000-100-02'] };
  doc.rows.push(twin);
  // Same key, basis and route but no inner package: its own fields must not be mixed up with the twin's.
  const lone = viaJson(twin);
  lone.ndc = '90001000104';
  lone.part_d.inner_of = [];
  doc.rows.push(lone);
  const back = roundTrip(doc);
  assert.deepStrictEqual(back, doc);
  assert.equal(JSON.stringify(back), JSON.stringify(doc), 'same key order, byte for byte');
  const linked = linkRows(doc);
  const a = linked.find((r) => r.ndc === SAMPLE.ndc);
  const b = linked.find((r) => r.ndc === '90001000103');
  assert.deepEqual(Object.keys(b.part_d), ['key', 'basis', 'route_from', 'route', 'product_ndc', 'inner_of', 'brand_name', 'generic_name', 'avg_per_unit', 'claims', 'outlier']);
  assert.equal(b.part_d.route_from, 'fda_product');
  assert.equal(b.part_d.route, 'ORAL');
  assert.equal(b.part_d.product_ndc, '9000-100');
  assert.deepEqual(b.part_d.inner_of, ['9000-100-02']);
  const c = linked.find((r) => r.ndc === '90001000104');
  assert.deepEqual(c.part_d.inner_of, [], 'an empty inner_of stays empty');
  assert.notEqual(b.part_d, c.part_d, 'rows with different inner_of do not share a part_d object');
  assert.equal(b.part_d.avg_per_unit, a.part_d.avg_per_unit, 'the same table record');
  assert.equal('route_from' in a.part_d, false, 'a row without route_from gets none');
  assert.notEqual(a.part_d, b.part_d, 'rows with and without route_from do not share a part_d object');
  assert.ok(Object.isFrozen(b.part_d));
});

test('linkRows refuses a wrong schema and dangling keys', () => {
  // Schema /5 since stage 4 (part_d_totals, decision 92): a /4 doc is refused like any other.
  assert.throws(() => linkRows({ ...FIXTURE, schema: 'openbill.drugs/4' }), /reads schema openbill\.drugs\/5/);
  assert.throws(() => linkRows({ ...FIXTURE, schema: 'openbill.drugs/3' }), /reads schema openbill\.drugs\/5/);
  assert.throws(() => linkRows(null), /rows array/);
  const d = viaJson(FIXTURE);
  d.rows.find((r) => r.ndc === SAMPLE.ndc).part_d.key = 'Nope|Nope';
  assert.throws(() => linkRows(d), /90001000101 points at Part D name "Nope\|Nope"/);
  const b = viaJson(FIXTURE);
  b.rows.find((r) => r.ndc === ONDANSETRON.ndc).part_b.hcpcs = 'J0000';
  assert.throws(() => linkRows(b), /points at HCPCS "J0000"/);
  const proto = viaJson(FIXTURE);
  proto.rows.find((r) => r.ndc === SAMPLE.ndc).part_d.key = '__proto__';
  assert.throws(() => linkRows(proto), /not in part_d_names/);
});
