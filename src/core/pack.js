// Lossless compact form of data/drugs.json (schema openbill.drugs/5) for inlining into
// openbill.html, and linkRows(), which joins each row to the Part D and Part B tables.
//
// The items packed are the rows and the entries of the tables in TABLE_KEYS (part_d_names,
// part_b_codes, part_d_totals). Every item is flattened to (path, leaf) pairs. The set of paths and leaf
// types of an item is its "shape"; shapes are interned, so an item is stored as one shape id
// plus its leaf values, and the values are stored column by column (one column per path).
// Strings are interned in one table shared by rows and tables, ordered by frequency, except
// in columns that are mostly unique (NDCs), which store their strings inline. Everything else
// in the doc (schema, sources, counts) is stored as is. The values come last, CHUNK_ITEMS items
// to a chunk, so the items can be rebuilt as the chunks arrive (createUnpacker).
// Before that, a few values an item repeats are written once (pack/3, decision 78): a row's
// package NDC is its 11-digit NDC with dashes, so only where the dashes go is stored, and a
// string that quotes another string of the same item (the package description quotes the package
// NDC, a reason quotes the drug's names) stores a one-character mark in its place. TRANSFORMS
// lists them; the marks are characters no string in the doc uses, so each one reads back exactly.
// unpackDrugs(packDrugs(doc)) deep-equals doc, including key order, null, false and
// undefined values, empty objects and arrays.

/**
 * Items per chunk. The items' values are stored a chunk at a time, after everything else, so a page
 * that reads the data as it arrives can rebuild the first chunks while the rest is still coming.
 */
export const CHUNK_ITEMS = 2000;

/** Format version written into every packed doc. */
export const PACK_FORMAT = 'openbill.pack/3';

/** The data/drugs.json schema linkRows() reads. */
export const DRUGS_SCHEMA = 'openbill.drugs/5';

/**
 * Top-level keys of a drugs doc that are tables keyed by name. When one is an object whose
 * values are all objects it is packed column by column with the rows; otherwise it is kept
 * as is.
 */
export const TABLE_KEYS = Object.freeze(['part_d_names', 'part_b_codes', 'part_d_totals']);

// Leaf types in a shape.
const T_STRING = 0;
const T_NUMBER = 1;
const T_TRUE = 2;
const T_FALSE = 3;
const T_NULL = 4;
const T_EMPTY_OBJECT = 5;
const T_JSON = 6; // arrays and anything else: JSON text, interned
const T_UNDEFINED = 7;

/**
 * The values packDrugs() writes once. `scope` is 'rows' or a TABLE_KEYS table. A `ndc` transform
 * stores the string at `path` as 0, 1 or 2 when it is the 11-digit NDC at `from` with dashes in
 * NDC_DASHES[0], [1] or [2]. A `quote` transform stores each string at a `from` path, where the
 * string at `path` quotes it, as that source's mark; the longest source goes first. A transform
 * reads sources already read back, so a path that is a source comes before the paths that quote it.
 * A `same` transform stores `true` where the value at `path` is the value at `from` (the low and
 * high of NADAC's history are often today's rate, and filed the week they took effect).
 */
export const TRANSFORMS = Object.freeze([
  Object.freeze({ scope: 'rows', kind: 'ndc', path: ['identity', 'package_ndc'], from: ['ndc'] }),
  Object.freeze({ scope: 'rows', kind: 'quote', path: ['identity', 'package_description'], from: [['identity', 'package_ndc']] }),
  Object.freeze({ scope: 'rows', kind: 'quote', path: ['part_b', 'package_size', 'reason'], from: [['identity', 'package_description'], ['identity', 'package_ndc']] }),
  Object.freeze({ scope: 'part_d_names', kind: 'quote', path: ['avg_per_unit', 'reason'], from: [['brand_name'], ['generic_name']] }),
  Object.freeze({ scope: 'part_d_names', kind: 'quote', path: ['claims', 'reason'], from: [['brand_name'], ['generic_name']] }),
  Object.freeze({ scope: 'part_b_codes', kind: 'quote', path: ['payment_limit', 'reason'], from: [['short_description'], ['hcpcs']] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'low', 'value'], from: ['nadac', 'value'] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'high', 'value'], from: ['nadac', 'value'] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'low', 'effective_date'], from: ['nadac', 'effective_date'] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'high', 'effective_date'], from: ['nadac', 'effective_date'] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'low', 'as_of_date'], from: ['nadac_history', 'low', 'effective_date'] }),
  Object.freeze({ scope: 'rows', kind: 'same', path: ['nadac_history', 'high', 'as_of_date'], from: ['nadac_history', 'high', 'effective_date'] }),
]);

// FDA writes an NDC as labeler-product-package in one of three ways; the 11-digit form pads the
// short part with a leading zero.
const NDC_DASHES = Object.freeze(['5-3-2', '5-4-1', '4-4-2']);

// Characters a quote transform may use as marks, in order of preference; packDrugs() takes the
// first ones no string in the doc contains.
const MARK_CHOICES = '~^`@|#$';

/** The package NDC of 11-digit `ndc` written with dashes in NDC_DASHES[code], or null. */
function dashedNdc(ndc, code) {
  if (typeof ndc !== 'string' || ndc.length !== 11 || !/^[0-9]{11}$/.test(ndc)) return null;
  if (code === 0) return ndc[5] === '0' ? `${ndc.slice(0, 5)}-${ndc.slice(6, 9)}-${ndc.slice(9)}` : null;
  if (code === 1) return ndc[9] === '0' ? `${ndc.slice(0, 5)}-${ndc.slice(5, 9)}-${ndc.slice(10)}` : null;
  if (code === 2) return ndc[0] === '0' ? `${ndc.slice(1, 5)}-${ndc.slice(5, 9)}-${ndc.slice(9)}` : null;
  return null;
}

// Plain assignment would treat a "__proto__" key as the prototype, so that one key is defined as
// data instead. Only that one: Object.defineProperty on every key was a quarter of the page's
// start-up at 6x CPU throttling (decision 53).
function setOwn(obj, key, value) {
  if (key === '__proto__') Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  else obj[key] = value;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isTable(v) {
  return isPlainObject(v) && Object.values(v).every(isPlainObject);
}

function flatten(value, path, out) {
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      out.push([path, T_EMPTY_OBJECT, undefined]);
      return;
    }
    for (const k of keys) flatten(value[k], path.concat([k]), out);
    return;
  }
  if (typeof value === 'string') out.push([path, T_STRING, value]);
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`packDrugs: non-finite number at ${path.join('.')}`);
    out.push([path, T_NUMBER, value]);
  } else if (value === true) out.push([path, T_TRUE, undefined]);
  else if (value === false) out.push([path, T_FALSE, undefined]);
  else if (value === null) out.push([path, T_NULL, undefined]);
  else if (value === undefined) out.push([path, T_UNDEFINED, undefined]);
  else if (Array.isArray(value)) out.push([path, T_JSON, JSON.stringify(value)]);
  else throw new Error(`packDrugs: cannot pack a ${typeof value} at ${path.join('.')}`);
}

// The value at `path` inside an unpacked item, or undefined.
function valueAt(item, path) {
  let v = item;
  for (const k of path) {
    if (!isPlainObject(v) || !hasOwn(v, k)) return undefined;
    v = v[k];
  }
  return v;
}

// The sources of a quote transform in the order they are marked: longest first, then as listed.
function quoteOrder(sources) {
  return sources
    .map((s, k) => [s, k])
    .filter(([s]) => typeof s === 'string' && s !== '')
    .sort((a, b) => b[0].length - a[0].length || a[1] - b[1]);
}

/**
 * The transforms in TRANSFORMS that hold for every item of a doc, each with the marks it uses.
 * A `ndc` transform needs no number at its path (a stored code must mean one), a `same` transform
 * no `true` there, and a quote transform marks that no string in the doc contains.
 */
function activeTransforms(scoped) {
  const used = new Set();
  const seeStrings = (v) => {
    if (typeof v === 'string') {
      for (let i = 0; i < MARK_CHOICES.length; i++) if (v.includes(MARK_CHOICES[i])) used.add(MARK_CHOICES[i]);
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        seeStrings(k);
        seeStrings(v[k]);
      }
    }
  };
  for (const items of scoped.values()) for (const item of items) seeStrings(item);
  const marks = [...MARK_CHOICES].filter((c) => !used.has(c));
  const out = [];
  TRANSFORMS.forEach((t, id) => {
    const items = scoped.get(t.scope);
    if (!items) return;
    if (t.kind === 'ndc') {
      if (items.some((item) => typeof valueAt(item, t.path) === 'number')) return;
      out.push({ id, ...t });
    } else if (t.kind === 'same') {
      if (items.some((item) => valueAt(item, t.path) === true)) return;
      out.push({ id, ...t });
    } else if (t.kind === 'quote' && marks.length >= t.from.length) {
      out.push({ id, ...t, marks: marks.slice(0, t.from.length).join('') });
    }
  });
  return out;
}

// Apply the transforms to the leaves of one item, reading the item's own (original) values.
function encodeLeaves(item, leaves, transforms) {
  const at = new Map();
  for (let k = 0; k < leaves.length; k++) at.set(JSON.stringify(leaves[k][0]), k);
  const leafAt = (path) => {
    const k = at.get(JSON.stringify(path));
    return k === undefined ? null : leaves[k];
  };
  for (const t of transforms) {
    const leaf = leafAt(t.path);
    if (t.kind === 'same') {
      if (leaf && (leaf[1] === T_STRING || leaf[1] === T_NUMBER) && valueAt(item, t.from) === valueAt(item, t.path)) {
        leaf[1] = T_TRUE;
        leaf[2] = undefined;
      }
      continue;
    }
    if (!leaf || leaf[1] !== T_STRING) continue;
    if (t.kind === 'ndc') {
      const ndc = valueAt(item, t.from);
      for (let code = 0; code < NDC_DASHES.length; code++) {
        if (dashedNdc(ndc, code) === leaf[2]) {
          leaf[1] = T_NUMBER;
          leaf[2] = code;
          break;
        }
      }
    } else {
      let s = leaf[2];
      for (const [source, k] of quoteOrder(t.from.map((p) => valueAt(item, p)))) s = s.split(source).join(t.marks[k]);
      leaf[2] = s;
    }
  }
}

function hasMark(s, marks) {
  for (let i = 0; i < marks.length; i++) if (s.includes(marks[i])) return true;
  return false;
}

// `s` with every `mark` replaced by `source`.
function swapMark(s, mark, source) {
  let i = s.indexOf(mark);
  if (i < 0) return s;
  let out = '';
  let from = 0;
  while (i >= 0) {
    out += s.slice(from, i) + source;
    from = i + 1;
    i = s.indexOf(mark, from);
  }
  return out + s.slice(from);
}

// A quoting string read back: each mark replaced by its source, the last one marked first.
function unquote(v, marks, sources) {
  let s = v;
  const order = quoteOrder(sources);
  for (let o = order.length - 1; o >= 0; o--) s = swapMark(s, marks[order[o][1]], order[o][0]);
  return s;
}

/**
 * Pack a drugs doc (any object with a `rows` array of JSON values) into a compact,
 * JSON-serializable form. The rows and the entries of the TABLE_KEYS tables share one set of
 * columns and one string table.
 * @param {{ rows: any[] }} doc
 * @returns {object}
 */
export function packDrugs(doc) {
  if (!isPlainObject(doc) || !Array.isArray(doc.rows)) throw new Error('packDrugs needs a doc object with a rows array');
  for (const r of doc.rows) {
    if (Array.isArray(r)) {
      // Arrays inside rows are stored as JSON text; a whole row that is an array is not supported.
      throw new Error('packDrugs: rows must be objects or scalars, not arrays');
    }
  }
  const tables = TABLE_KEYS.filter((k) => hasOwn(doc, k) && isTable(doc[k]));
  const items = [...doc.rows];
  const scoped = new Map([['rows', doc.rows]]);
  for (const k of tables) {
    const entries = Object.values(doc[k]);
    items.push(...entries);
    scoped.set(k, entries);
  }
  const transforms = activeTransforms(scoped);
  const transformsOf = (scope) => transforms.filter((t) => t.scope === scope);
  const scopeOf = [];
  for (const [scope, list] of scoped) for (let k = 0; k < list.length; k++) scopeOf.push(transformsOf(scope));

  const pathIds = new Map();
  const paths = [];
  const shapeIds = new Map();
  const shapes = [];
  const itemShapes = [];
  const columns = []; // per path: [type, value] of its T_STRING, T_NUMBER and T_JSON leaves, in item order

  items.forEach((item, at) => {
    const leaves = [];
    flatten(item, [], leaves);
    if (scopeOf[at].length) encodeLeaves(item, leaves, scopeOf[at]);
    const shape = [];
    for (const [path, type] of leaves) {
      const key = JSON.stringify(path);
      let id = pathIds.get(key);
      if (id === undefined) {
        id = paths.length;
        pathIds.set(key, id);
        paths.push(path);
        columns.push([]);
      }
      shape.push(id, type);
    }
    const sk = shape.join(',');
    let sid = shapeIds.get(sk);
    if (sid === undefined) {
      sid = shapes.length;
      shapeIds.set(sk, sid);
      shapes.push(shape);
    }
    itemShapes.push(sid);
    for (let k = 0; k < leaves.length; k++) {
      const [, type, v] = leaves[k];
      if (type === T_STRING || type === T_NUMBER || type === T_JSON) columns[shape[2 * k]].push([type, v, Math.floor(at / CHUNK_ITEMS)]);
    }
  });

  // Decide per column whether strings are interned or inline; count interned strings.
  const counts = new Map();
  const firstSeen = new Map();
  const inline = columns.map((col) => {
    const strs = col.filter(([t]) => t !== T_NUMBER);
    if (strs.length === 0) return false;
    const distinct = new Set(strs.map(([, v]) => v)).size;
    return distinct > strs.length * 0.5 && strs.length > 16;
  });
  let order = 0;
  columns.forEach((col, ci) => {
    if (inline[ci]) return;
    for (const [t, v] of col) {
      if (t === T_NUMBER) continue;
      counts.set(v, (counts.get(v) || 0) + 1);
      if (!firstSeen.has(v)) firstSeen.set(v, order++);
    }
  });
  const strings = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || firstSeen.get(a) - firstSeen.get(b));
  const stringId = new Map(strings.map((s, i) => [s, i]));

  const chunks = [];
  for (let at = 0; at < items.length; at += CHUNK_ITEMS) chunks.push({ items: itemShapes.slice(at, at + CHUNK_ITEMS), columns: paths.map(() => []) });
  columns.forEach((col, ci) => {
    for (const [t, v, c] of col) chunks[c].columns[ci].push(t === T_NUMBER || inline[ci] ? v : stringId.get(v));
  });

  const head = {};
  for (const k of Object.keys(doc)) if (k !== 'rows' && !tables.includes(k)) setOwn(head, k, doc[k]);

  return {
    format: PACK_FORMAT,
    keys: Object.keys(doc),
    tables: tables.map((k) => ({ key: k, keys: Object.keys(doc[k]) })),
    transforms: transforms.map((t) => (t.marks ? [t.id, t.marks] : [t.id])),
    strings,
    paths,
    shapes,
    inline: inline.map((x) => (x ? 1 : 0)),
    rows: doc.rows.length,
    chunks,
    head,
  };
}

// Steps of a plan: make an object, or set a leaf read in one of these ways.
const K_OBJECT = 0;
const K_STRING = 1; // an interned string
const K_RAW = 2; // a number, or a string stored inline
const K_JSON = 3; // interned JSON text
const K_JSON_RAW = 4; // JSON text stored inline
const K_TRUE = 5;
const K_FALSE = 6;
const K_NULL = 7;
const K_EMPTY_OBJECT = 8;
const K_UNDEFINED = 9;

// Every path and every path prefix as a number, so plans compare numbers, not path text.
function pathIndex(paths) {
  const ids = new Map();
  const idOf = (path) => {
    const key = JSON.stringify(path);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
  const prefixes = paths.map((path) => path.slice(0, -1).map((_, d) => idOf(path.slice(0, d + 1))));
  const full = paths.map(idOf);
  return { prefixes, full, idOf };
}

// An item's shape as steps: make the nested objects as their first leaf needs them, then set each
// leaf. A step is [kind, parent slot, key, slot or path id]: K_OBJECT puts a new object in the slot,
// every other kind sets a leaf, reading the path's column where it has one. A shape whose only leaf
// has the empty path is a bare value (`root`). Then `fixes` undo the transforms of the item's scope
// on the objects in their slots, in order.
function planOf(shape, paths, index, inline, transforms) {
  const slots = new Map();
  const leaves = new Map();
  const steps = [];
  let root = null;
  let size = 1;
  for (let k = 0; k < shape.length; k += 2) {
    const pid = shape[k];
    const type = shape[k + 1];
    const path = paths[pid];
    if (type < T_STRING || type > T_UNDEFINED) throw new Error(`unpackDrugs: unknown leaf type ${type}`);
    if (path.length === 0) {
      root = [type, pid];
      continue;
    }
    let parent = 0;
    const prefixes = index.prefixes[pid];
    for (let d = 0; d < prefixes.length; d++) {
      let slot = slots.get(prefixes[d]);
      if (slot === undefined) {
        slot = size++;
        slots.set(prefixes[d], slot);
        steps.push(K_OBJECT, parent, path[d], slot);
      }
      parent = slot;
    }
    let kind;
    if (type === T_STRING) kind = inline[pid] ? K_RAW : K_STRING;
    else if (type === T_NUMBER) kind = K_RAW;
    else if (type === T_JSON) kind = inline[pid] ? K_JSON_RAW : K_JSON;
    else kind = [0, 0, K_TRUE, K_FALSE, K_NULL, K_EMPTY_OBJECT, 0, K_UNDEFINED][type];
    steps.push(kind, parent, path[path.length - 1], pid);
    leaves.set(index.full[pid], { slot: parent, key: path[path.length - 1], type });
  }
  const fixes = [];
  if (!root) {
    const leafAt = (path) => leaves.get(index.idOf(path)) || null;
    for (const t of transforms) {
      const target = leafAt(t.path);
      if (!target) continue;
      if (t.kind === 'quote') {
        if (target.type === T_STRING) fixes.push({ kind: t.kind, target, marks: t.marks, sources: t.from.map(leafAt) });
        continue;
      }
      const source = leafAt(t.from);
      if (source && target.type === (t.kind === 'same' ? T_TRUE : T_NUMBER)) fixes.push({ kind: t.kind, target, source });
    }
  }
  return { root, steps, fixes };
}

/**
 * Unpack packDrugs() output a slice at a time, so a page can hand the main thread back between
 * slices. `packed` may come without its chunks, or only some of them: add(chunk) gives the next one
 * as it arrives. step(n) rebuilds up to n more items from the chunks given so far and says whether
 * all are done; doc() returns the doc once they are. Throws on an unknown format.
 * @param {object} packed
 * @returns {{ step: (n: number) => boolean, add: (chunk: object) => void, caughtUp: () => boolean, doc: () => object, total: number }}
 */
export function createUnpacker(packed) {
  if (!packed || packed.format !== PACK_FORMAT) {
    throw new Error(`unpackDrugs: expected format ${PACK_FORMAT}, got ${packed && JSON.stringify(packed.format)}`);
  }
  const { strings, paths, shapes, inline } = packed;
  const total = packed.rows + packed.tables.reduce((n, t) => n + t.keys.length, 0);
  const chunks = [...(packed.chunks || [])];
  let chunkAt = 0;
  let inChunk = 0;
  const cursor = new Uint32Array(paths.length);
  const index = pathIndex(paths);
  const items = new Array(total);
  const stack = [];
  // Transforms by scope, and the item range of each scope (rows first, then tables in order).
  const active = (packed.transforms || []).map(([id, marks]) => {
    const t = TRANSFORMS[id];
    if (!t) throw new Error(`unpackDrugs: unknown transform ${id}`);
    return { ...t, marks };
  });
  const ranges = [['rows', packed.rows]];
  for (const t of packed.tables) ranges.push([t.key, t.keys.length]);
  const scopeEnds = [];
  let end = 0;
  for (const [scope, n] of ranges) {
    end += n;
    scopeEnds.push([end, active.filter((t) => t.scope === scope), new Array(shapes.length)]);
  }
  let scopeAt = 0;
  let next = 0;
  // A bare item's value (a row that is a string or a number, say).
  const value = (type, pid, columns) => {
    switch (type) {
      case T_STRING:
        return inline[pid] ? columns[pid][cursor[pid]++] : strings[columns[pid][cursor[pid]++]];
      case T_NUMBER:
        return columns[pid][cursor[pid]++];
      case T_JSON:
        return JSON.parse(inline[pid] ? columns[pid][cursor[pid]++] : strings[columns[pid][cursor[pid]++]]);
      case T_TRUE:
        return true;
      case T_FALSE:
        return false;
      case T_NULL:
        return null;
      case T_EMPTY_OBJECT:
        return {};
      case T_UNDEFINED:
        return undefined;
      default:
        return undefined;
    }
  };
  const step = (n) => {
    const stop = Math.min(total, next + n);
    for (; next < stop; next++) {
      const chunk = chunks[chunkAt];
      if (!chunk) break; // the rest has not arrived yet
      const columns = chunk.columns;
      if (inChunk === 0) cursor.fill(0);
      const sid = chunk.items[inChunk++];
      if (inChunk >= chunk.items.length) {
        chunkAt++;
        inChunk = 0;
      }
      while (scopeAt < scopeEnds.length - 1 && next >= scopeEnds[scopeAt][0]) scopeAt++;
      const [, transforms, plans] = scopeEnds[scopeAt];
      const plan = plans[sid] || (plans[sid] = planOf(shapes[sid], paths, index, inline, transforms));
      let item;
      if (plan.root) item = value(plan.root[0], plan.root[1], columns);
      else {
        item = {};
        stack[0] = item;
        const s = plan.steps;
        for (let o = 0; o < s.length; o += 4) {
          const at = s[o + 3];
          let v;
          switch (s[o]) {
            case K_OBJECT:
              v = {};
              stack[at] = v;
              break;
            case K_STRING:
              v = strings[columns[at][cursor[at]++]];
              break;
            case K_RAW:
              v = columns[at][cursor[at]++];
              break;
            case K_JSON:
              v = JSON.parse(strings[columns[at][cursor[at]++]]);
              break;
            case K_JSON_RAW:
              v = JSON.parse(columns[at][cursor[at]++]);
              break;
            case K_TRUE:
              v = true;
              break;
            case K_FALSE:
              v = false;
              break;
            case K_NULL:
              v = null;
              break;
            case K_EMPTY_OBJECT:
              v = {};
              break;
            default:
              v = undefined;
          }
          const key = s[o + 2];
          if (key === '__proto__') setOwn(stack[s[o + 1]], key, v);
          else stack[s[o + 1]][key] = v;
        }
        for (const f of plan.fixes) {
          const obj = stack[f.target.slot];
          const key = f.target.key;
          if (f.kind === 'same') setOwn(obj, key, stack[f.source.slot][f.source.key]);
          else if (f.kind === 'ndc') setOwn(obj, key, dashedNdc(stack[f.source.slot][f.source.key], obj[key]));
          else if (hasMark(obj[key], f.marks)) {
            const [a, b] = f.sources;
            const one = a ? stack[a.slot][a.key] : undefined;
            if (f.sources.length === 1) setOwn(obj, key, typeof one === 'string' && one !== '' ? swapMark(obj[key], f.marks[0], one) : obj[key]);
            else setOwn(obj, key, unquote(obj[key], f.marks, f.sources.length === 2 ? [one, b ? stack[b.slot][b.key] : undefined] : f.sources.map((src) => (src ? stack[src.slot][src.key] : undefined))));
          }
        }
      }
      items[next] = item;
    }
    return next >= total;
  };
  const doc = () => {
    const packedItems = chunks.reduce((n, c) => n + c.items.length, 0);
    if (packedItems > total) throw new Error(`unpackDrugs: ${packedItems - total} packed items belong to no table`);
    if (next < total) throw new Error('unpackDrugs: not every item is unpacked yet');
    const rows = items.slice(0, packed.rows);
    const tables = new Map();
    let at = packed.rows;
    for (const t of packed.tables) {
      const table = {};
      for (const k of t.keys) setOwn(table, k, items[at++]);
      tables.set(t.key, table);
    }
    const out = {};
    for (const k of packed.keys) {
      if (k === 'rows') setOwn(out, k, rows);
      else if (tables.has(k)) setOwn(out, k, tables.get(k));
      else setOwn(out, k, packed.head[k]);
    }
    return out;
  };
  let arrived = chunks.reduce((n, c) => n + c.items.length, 0);
  // Another chunk, as it arrives; step() goes on into it.
  const add = (chunk) => {
    chunks.push(chunk);
    arrived += chunk.items.length;
  };
  // Whether every item that has arrived is rebuilt.
  const caughtUp = () => next >= Math.min(total, arrived);
  return { step, add, caughtUp, doc, total };
}

/**
 * The JSON text of packDrugs() output with each chunk on a line of its own, and the fields after
 * `chunks` (the doc's `head`) on the last line: JSON.parse() reads it as it reads
 * JSON.stringify(packed), and packedTextReader() reads it a line at a time. The page's inline data
 * is this text (build.js).
 * @param {object} packed
 * @returns {string}
 */
export function packedText(packed) {
  const keys = Object.keys(packed);
  const at = keys.indexOf('chunks');
  if (at < 0 || !packed.chunks.length) return JSON.stringify(packed);
  const pick = (list) => {
    const out = {};
    for (const k of list) setOwn(out, k, packed[k]);
    return out;
  };
  // ...,"chunks":[ then a chunk a line, then ],"head":...} (or ]} when nothing follows the chunks).
  const before = JSON.stringify({ ...pick(keys.slice(0, at)), chunks: [] }).slice(0, -2);
  const after = `]${keys.length > at + 1 ? `,${JSON.stringify(pick(keys.slice(at + 1))).slice(1)}` : '}'}`;
  return `${before}\n${packed.chunks.map((c) => JSON.stringify(c)).join(',\n')}\n${after}`;
}

/**
 * Reads packedText() a piece at a time, as it arrives. push(piece) returns what the pieces so far
 * complete, in order, each as a function that parses it (so a page can hand the main thread back
 * between them): the packed doc's fields before its chunks (with chunks: []), then each chunk.
 * end() returns what is left: the fields after the chunks, as one object; or, for JSON text without
 * line breaks (packed some other way), the whole packed doc. JSON.stringify() writes no line break
 * inside a value, so every line break is packedText()'s own.
 */
export function packedTextReader() {
  let pending = '';
  let started = false;
  return {
    push(piece) {
      const out = [];
      let from = pending.length;
      pending += piece;
      let i = pending.indexOf('\n', from);
      let lineStart = 0;
      while (i >= 0) {
        const line = pending.slice(lineStart, i);
        if (!started) {
          started = true;
          out.push(() => JSON.parse(`${line}]}`));
        } else out.push(() => JSON.parse(line.endsWith(',') ? line.slice(0, -1) : line));
        lineStart = i + 1;
        from = lineStart;
        i = pending.indexOf('\n', from);
      }
      pending = pending.slice(lineStart);
      return out;
    },
    end() {
      const rest = pending;
      pending = '';
      if (!started) return [JSON.parse(rest)];
      // A chunk after the last line break makes the tail start with '{', not ']', and is refused here.
      if (!rest.startsWith(']')) throw new Error('packedTextReader: the text does not end as packedText() ends it');
      const { chunks, ...fields } = JSON.parse(`{"chunks":[${rest}`);
      // The tail closes the chunks at once, so only a second "chunks" key in it can bring chunks back
      // (JSON.parse keeps the last); the read would lose them, so it is refused (review CT-5).
      if (chunks.length) throw new Error('packedTextReader: the tail after the chunks has a "chunks" key of its own');
      return [fields];
    },
  };
}

/**
 * Rebuild the original doc from packDrugs() output. Throws on an unknown format.
 * @param {object} packed
 * @returns {object}
 */
export function unpackDrugs(packed) {
  const u = createUnpacker(packed);
  u.step(u.total);
  return u.doc();
}

// Fields a row's own part_d may carry beside key and basis: route_from ("fda_product"), route,
// product_ndc and inner_of, when the row's * join depends on a route taken from FDA's product
// record (docs/ARCHITECTURE.md).
const PART_D_ROW_FIELDS = Object.freeze(['route_from', 'route', 'product_ndc', 'inner_of']);
const PART_B_CODE_FIELDS = Object.freeze(['hcpcs_dosage', 'short_description', 'payment_limit', 'coinsurance_pct', 'labelers']);
const PART_B_ROW_FIELDS = Object.freeze(['bill_units_per_package', 'package_size', 'package_qty', 'package_unit']);

/**
 * The rows of a schema openbill.drugs/5 doc with `part_d` and `part_b` expanded to the full
 * objects the rules in rules.js read. Every other row field is passed through as it is, among
 * them the stage 2 fields (docs/DATA_SOURCES.md): `mfp` (null, or { ndc9, selected_drug,
 * ingredient, ipay, ndc11_listed, prices: [{ effective_date, end_date, unit_price?, price_30day? }] },
 * the Medicare negotiated prices CMS lists for the row's own NDC-9; rules.js picks the one in
 * force by date), `nadac_history`, `part_d_unmatched` and `part_b_unmatched`:
 *
 * - part_d: null, or { key, basis, brand_name, generic_name, avg_per_unit, claims, outlier }:
 *   the row's key and basis, then the row's route_from, route, product_ndc and inner_of when it
 *   has them (a * join whose route came from FDA's product record), then the fields of the
 *   part_d_names entry for that key
 * - part_b: null, or { hcpcs, hcpcs_dosage, short_description, payment_limit,
 *   coinsurance_pct, labelers, bill_units_per_package, package_size, package_qty,
 *   package_unit }: the part_b_codes entry for row.part_b.hcpcs, then the row's own
 *   crosswalk fields
 *
 * A field missing from the table entry or the row stays missing; nothing is filled in.
 * Linked rows and their part_d and part_b objects are frozen; the records and arrays inside
 * them are the doc's own objects, shared by every row that points at the same entry, so treat
 * all of it as read-only. Rows with the same Part D key, basis and own fields (route_from, route,
 * product_ndc, inner_of) share one part_d object.
 * The doc is not modified. Throws if the doc is not schema openbill.drugs/5, or if a row
 * points at a key its table does not have (a broken build, which must not show as "not found").
 * @param {{ schema: string, rows: object[], part_d_names?: object, part_b_codes?: object }} doc
 * @returns {readonly object[]}
 */
export function linkRows(doc) {
  if (!isPlainObject(doc) || !Array.isArray(doc.rows)) throw new Error('linkRows needs a doc object with a rows array');
  if (doc.schema !== DRUGS_SCHEMA) throw new Error(`linkRows reads schema ${DRUGS_SCHEMA}, got ${JSON.stringify(doc.schema)}`);
  const names = isPlainObject(doc.part_d_names) ? doc.part_d_names : {};
  const codes = isPlainObject(doc.part_b_codes) ? doc.part_b_codes : {};
  const partDCache = new Map();

  const linkPartD = (row) => {
    const { key, basis } = row.part_d;
    if (typeof key !== 'string' || !hasOwn(names, key) || !isPlainObject(names[key])) {
      throw new Error(`linkRows: row ${row.ndc} points at Part D name ${JSON.stringify(key)}, which is not in part_d_names`);
    }
    const own = PART_D_ROW_FIELDS.filter((k) => hasOwn(row.part_d, k));
    const ck = JSON.stringify([key, basis, ...own.map((k) => [k, row.part_d[k]])]);
    let out = partDCache.get(ck);
    if (!out) {
      out = { key, basis };
      for (const k of own) out[k] = row.part_d[k];
      for (const [k, v] of Object.entries(names[key])) if (k !== 'key' && k !== 'basis' && !own.includes(k)) setOwn(out, k, v);
      Object.freeze(out);
      partDCache.set(ck, out);
    }
    return out;
  };

  const linkPartB = (row) => {
    const code = row.part_b.hcpcs;
    if (typeof code !== 'string' || !hasOwn(codes, code) || !isPlainObject(codes[code])) {
      throw new Error(`linkRows: row ${row.ndc} points at HCPCS ${JSON.stringify(code)}, which is not in part_b_codes`);
    }
    const entry = codes[code];
    const out = { hcpcs: code };
    for (const k of PART_B_CODE_FIELDS) if (hasOwn(entry, k)) out[k] = entry[k];
    for (const k of PART_B_ROW_FIELDS) if (hasOwn(row.part_b, k)) out[k] = row.part_b[k];
    return Object.freeze(out);
  };

  return Object.freeze(
    doc.rows.map((row) => {
      if (!isPlainObject(row)) throw new Error('linkRows: every row must be an object');
      const linked = {};
      for (const k of Object.keys(row)) {
        let v = row[k];
        if (k === 'part_d' && v) v = linkPartD(row);
        else if (k === 'part_b' && v) v = linkPartB(row);
        setOwn(linked, k, v);
      }
      return Object.freeze(linked);
    }),
  );
}
