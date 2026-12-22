// build.js: the bundler and generator (docs/ARCHITECTURE.md, "build.js").
//
//   node build.js          write openbill.html, methodology.html and docs/DATA-QUALITY.md
//   node build.js --check  exit 1, listing every generated file that is out of date
//
// Importing this file has no side effects: buildAll() reads the inputs and returns the
// generated files as strings, so tests/build.test.js can compare them with the committed ones.
// Nothing generated contains a build time; the same inputs give byte-identical outputs.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { packDrugs, packedText, linkRows } from './src/core/pack.js';
import { esc, safeHref } from './src/core/esc.js';
import { REPO_URL, APP_NAME, SITE_URL, FAVICON } from './src/core/config.js';
import { STATE_INFO, PRICE_STATES } from './src/core/provenance.js';
import { RULES, summarizeProduct, partDNameContext, partDTotal, defaultQuantity, medicaidFillInputs, sameYearNadac, sinceJanuaryFirst, SAME_YEAR_FORMS } from './src/core/rules.js';
import { groupProducts, buildIndex, searchTables, searchScreen } from './src/core/search.js';
import { totalUnderName } from './src/core/totals.js';
import { say, SLOTS, fill as fillSlot, HONESTY } from './src/core/words.js';
import { formatMoney, formatCount } from './src/core/money.js';
import { hashFor } from './src/core/hash.js';
import { SOURCE_INFO } from './src/core/sources.js';
import { renderMethodology } from './src/build/methodology.js';
import { ogImagePath, OG_IMAGE_TYPE, OG_WIDTH, OG_HEIGHT } from './src/build/drugpage.js';
import { renderDataQuality } from './src/build/quality.js';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));

/** The bundle's entry module, repo-relative. */
export const ENTRY = 'src/app/app.js';

/**
 * The card shown when the page opens with no #drug= in the URL: the showcase (docs/ARCHITECTURE.md,
 * "Showcase"), also the subject of the site's preview card and of og:description.
 */
export const DEFAULT_PRODUCT = Object.freeze({ drug: 'ARIPIPRAZOLE 10 MG TABLET', qty: 30 });

/**
 * The "Try:" links under the card. A name that has left data/drugs.json is replaced from
 * TRY_FALLBACKS with a warning: products leave NADAC most weeks, and that is no reason to stop a
 * refresh (decision 55). Metformin, the first showcase, stays one tap away.
 */
export const TRY_PRODUCTS = Object.freeze([
  'METFORMIN HCL 500 MG TABLET',
  'ELIQUIS 5 MG TABLET',
  'ATORVASTATIN 20 MG TABLET',
  'HUMULIN R 100 UNIT/ML VIAL',
]);

/** Common products to draw on, in order, when a Try name has left the data. */
export const TRY_FALLBACKS = Object.freeze([
  'LISINOPRIL 10 MG TABLET',
  'SERTRALINE HCL 50 MG TABLET',
  'LEVOTHYROXINE 50 MCG TABLET',
  'GABAPENTIN 300 MG CAPSULE',
  'OMEPRAZOLE DR 20 MG CAPSULE',
]);

/**
 * The Try links for this data: TRY_PRODUCTS, with any name not in the data replaced from
 * TRY_FALLBACKS. Never the default card. Fewer links rather than an invented name.
 * @param {Set<string>} names the product names in the data
 * @param {(message: string) => void} [warn]
 * @returns {string[]}
 */
export function tryProducts(names, warn = (m) => console.warn(m)) {
  const spare = TRY_FALLBACKS.filter((n) => names.has(n) && !TRY_PRODUCTS.includes(n) && n !== DEFAULT_PRODUCT.drug);
  const out = [];
  for (const n of TRY_PRODUCTS) {
    if (names.has(n)) {
      out.push(n);
      continue;
    }
    const instead = spare.shift();
    warn(`WARNING: the Try link ${JSON.stringify(n)} is not in data/drugs.json; ${instead ? `using ${JSON.stringify(instead)} instead` : 'no fallback is left, so there is one link fewer'}. Update TRY_PRODUCTS in build.js.`);
    if (instead) out.push(instead);
  }
  return out;
}

/** The site's preview image (1200×630 PNG, built on deploy by tools/site.mjs, not committed). */
export const OG_IMAGE = `${SITE_URL}${ogImagePath('site')}`;

/** What og/site.png shows: the showcase product's preview card (tools/site.mjs renders it). */
export const OG_IMAGE_ALT = say('og.image_alt_site');

/** openbill.html must stay under this many bytes; the build fails above it. */
export const SIZE_LIMIT = 5 * 1024 * 1024;
/** Above this many bytes the build prints a warning. */
export const SIZE_WARN = 3 * 1024 * 1024;

const FONTS = Object.freeze([
  { family: 'IBM Plex Sans', weight: 400, file: 'src/app/fonts/ibm-plex-sans-latin-400-normal.woff2' },
  { family: 'IBM Plex Sans', weight: 600, file: 'src/app/fonts/ibm-plex-sans-latin-600-normal.woff2' },
  { family: 'IBM Plex Mono', weight: 400, file: 'src/app/fonts/ibm-plex-mono-latin-400-normal.woff2' },
]);

// The latin subset's unicode-range, as @fontsource writes it for these files.
const LATIN_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';

const TEXT_EXT = new Set(['.js', '.css', '.html', '.json', '.md', '.txt', '.yml']);

// ---------------------------------------------------------------------------------------------
// Inputs

function readInput(rel) {
  const abs = path.join(ROOT, rel);
  const buf = fs.readFileSync(abs);
  // Text inputs are read with LF line ends whatever the checkout did, so a Windows checkout
  // with CRLF builds the same bytes as CI.
  if (TEXT_EXT.has(path.extname(rel).toLowerCase())) return Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
  return buf;
}

function readText(rel) {
  return readInput(rel).toString('utf8');
}

function listFiles(relDir) {
  const out = [];
  const abs = path.join(ROOT, relDir);
  if (!fs.existsSync(abs)) return out;
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${relDir}/${ent.name}`;
    if (ent.isDirectory()) out.push(...listFiles(rel));
    else if (ent.isFile() && ent.name !== '.gitkeep') out.push(rel);
  }
  return out;
}

/** Every file whose bytes the build depends on, repo-relative, sorted. */
export function inputFiles() {
  const files = ['build.js', 'data/drugs.json', ...listFiles('src')];
  return [...new Set(files)].sort();
}

/**
 * The build id: the first 12 hex digits of the sha256 of every input (path, length and bytes,
 * in sorted path order). Deterministic: no clock.
 * @returns {string}
 */
export function computeBuildId() {
  const h = crypto.createHash('sha256');
  for (const rel of inputFiles()) {
    const buf = readInput(rel);
    h.update(rel);
    h.update('\0');
    h.update(String(buf.length));
    h.update('\0');
    h.update(buf);
  }
  return h.digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------------------------------------
// The bundler

const IMPORT_RE = /^import \{ ([A-Za-z_$][\w$]*(?:, [A-Za-z_$][\w$]*)*) \} from '(\.\.?\/[^']+\.js)';$/;
const EXPORT_RE = /^export (async function\*? |function\*? |const |class )([A-Za-z_$][\w$]*)/;

/**
 * Modules the page carries only in part: the top-level declarations that the names the page
 * imports from them reach (pruneModule()). src/core/related.js holds the drug pages' class tables
 * beside the siblings and the generic row the card uses (decision 84); the rest stays out of the page.
 */
export const PRUNED = Object.freeze(['src/core/related.js']);

const DECL_RE = /^(?:async function\*? |function\*? |const |let |class )([A-Za-z_$][\w$]*)/;

const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

/**
 * For each line of a module, whether it starts in top-level code: not inside a string, a
 * template literal (or a ${…} inside one), a block comment or a regular expression literal.
 * A small tokenizer, enough for the bundler to tell a real `export` or `import` statement from
 * the same text inside a template literal or a comment. Throws on an unterminated literal.
 * @param {string} source
 * @returns {boolean[]} one entry per line of source.split('\n')
 */
export function codeLineStarts(source, rel = 'module') {
  const starts = [true];
  const stack = []; // template-expression brace depths; each entry is a ${…} inside a template
  let state = 'code';
  let braces = 0;
  let prev = ''; // the last significant code token's last character, or a keyword
  let word = '';
  let inClass = false;
  const n = source.length;
  for (let i = 0; i < n; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '\n') {
      if (state === 'line') state = 'code';
      else if (state === 'single' || state === 'double' || state === 'regex') throw new Error(`${rel}:${starts.length}: unterminated string or regular expression`);
      starts.push(state === 'code' && stack.length === 0);
      if (state === 'code' && word) {
        prev = word;
        word = '';
      }
      continue;
    }
    switch (state) {
      case 'line':
        break;
      case 'block':
        if (c === '*' && next === '/') {
          state = 'code';
          i++;
        }
        break;
      case 'single':
      case 'double':
        if (c === '\\') {
          i++;
          if (source[i] === '\n') starts.push(false); // a line continuation inside the string
        }
        else if ((state === 'single' && c === "'") || (state === 'double' && c === '"')) {
          state = 'code';
          prev = 'x';
        }
        break;
      case 'template':
        if (c === '\\') {
          i++;
          if (source[i] === '\n') starts.push(false);
        }
        else if (c === '`') {
          state = 'code';
          prev = 'x';
        } else if (c === '$' && next === '{') {
          stack.push(braces);
          braces = 0;
          state = 'code';
          prev = '(';
          i++;
        }
        break;
      case 'regex':
        if (c === '\\') i++;
        else if (inClass) {
          if (c === ']') inClass = false;
        } else if (c === '[') inClass = true;
        else if (c === '/') {
          state = 'code';
          while (/[a-z]/.test(source[i + 1] || '')) i++;
          prev = 'x';
        }
        break;
      default: {
        if (/[A-Za-z0-9_$]/.test(c)) {
          word += c;
          continue;
        }
        if (word) {
          prev = word;
          word = '';
        }
        if (/\s/.test(c)) continue;
        if (c === '/' && next === '/') state = 'line';
        else if (c === '/' && next === '*') {
          state = 'block';
          i++;
        } else if (c === "'") state = 'single';
        else if (c === '"') state = 'double';
        else if (c === '`') state = 'template';
        else if (c === '/') {
          const regexOk = prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORDS.has(prev);
          if (regexOk) {
            state = 'regex';
            inClass = false;
          } else prev = '/';
        } else if (c === '{') {
          braces++;
          prev = '{';
        } else if (c === '}') {
          if (braces === 0 && stack.length) {
            braces = stack.pop();
            state = 'template';
          } else {
            braces--;
            prev = '}';
          }
        } else prev = c;
      }
    }
  }
  if (state !== 'code' && state !== 'line') throw new Error(`${rel}: unterminated ${state === 'block' ? 'block comment' : state === 'template' ? 'template literal' : 'string or regular expression'} at the end of the file`);
  return starts;
}

/**
 * Parse one module under the convention in docs/ARCHITECTURE.md: single-line named imports
 * from relative paths, and `export function|async function|const|class name`. Anything else
 * that imports or exports throws, naming the file and line. Only lines that start in
 * top-level code count (codeLineStarts): `export …` at column 0 inside a template literal or
 * a block comment is text, and is left exactly as it is.
 * @param {string} rel repo-relative path
 * @param {string} source
 * @returns {{ rel: string, imports: { from: string, names: string[] }[], exports: string[], body: string }}
 */
export function parseModule(rel, source) {
  const imports = [];
  const exports = [];
  const body = [];
  const lines = source.split('\n');
  const code = codeLineStarts(source, rel);
  lines.forEach((line, i) => {
    const where = `${rel}:${i + 1}`;
    const trimmed = line.trim();
    if (!code[i]) {
      body.push(line);
      return;
    }
    if (/^import\b/.test(trimmed)) {
      if (line !== trimmed) throw new Error(`${where}: imports must start at column 0: ${trimmed}`);
      const m = IMPORT_RE.exec(trimmed);
      if (!m) throw new Error(`${where}: only single-line named imports from a relative .js path are allowed (import { a, b } from './x.js';), got: ${trimmed}`);
      const from = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[2]));
      imports.push({ from, names: m[1].split(', '), line: i + 1 });
      body.push('');
      return;
    }
    if (/\bimport\s*\(/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) throw new Error(`${where}: dynamic import() is not allowed`);
    if (/\bimport\.meta\b/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) throw new Error(`${where}: import.meta is not allowed in bundled modules`);
    if (/^export\b/.test(trimmed)) {
      if (line !== trimmed) throw new Error(`${where}: exports must start at column 0: ${trimmed}`);
      const m = EXPORT_RE.exec(trimmed);
      if (!m) throw new Error(`${where}: only export function, export async function, export const and export class are allowed (no default exports, export lists or re-exports), got: ${trimmed}`);
      if (exports.includes(m[2])) throw new Error(`${where}: ${m[2]} is exported twice`);
      exports.push(m[2]);
      body.push(line.replace(/^export /, ''));
      return;
    }
    body.push(line);
  });
  return { rel, imports, exports, body: body.join('\n') };
}

/**
 * Whether a `const` or `let` declaration (comments stripped) names more than one binding: a comma
 * outside every bracket, string, template literal and regular expression before the statement's
 * first top-level semicolon. pruneModule() keeps or drops a declaration by its first name, so
 * `const A = 1, B = 2;` would lose B along with an unused A (decision 89).
 * @param {string} code
 * @returns {boolean}
 */
export function declaresMore(code) {
  const templates = []; // the bracket depth outside each ${…} being read inside a template literal
  let depth = 0;
  let prev = '';
  const n = code.length;
  for (let i = 0; i < n; i++) {
    const c = code[i];
    if (/\s/.test(c)) continue;
    if (/[\w$]/.test(c)) {
      let j = i;
      while (j + 1 < n && /[\w$]/.test(code[j + 1])) j++;
      prev = code.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      for (i++; i < n && code[i] !== c; i++) if (code[i] === '\\') i++;
      prev = 'x';
      continue;
    }
    if (c === '`' || (c === '}' && depth === 0 && templates.length)) {
      // A template literal, or the rest of one after a ${…}: to its end or to its next ${.
      if (c === '}') depth = templates.pop();
      let j = i + 1;
      for (; j < n && code[j] !== '`' && !(code[j] === '$' && code[j + 1] === '{'); j++) if (code[j] === '\\') j++;
      if (code[j] === '$') {
        templates.push(depth);
        depth = 0;
        i = j + 1;
        prev = '(';
      } else {
        i = j;
        prev = 'x';
      }
      continue;
    }
    if (c === '/' && (prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORDS.has(prev))) {
      let inClass = false;
      for (i++; i < n; i++) {
        if (code[i] === '\\') i++;
        else if (inClass) inClass = code[i] !== ']';
        else if (code[i] === '[') inClass = true;
        else if (code[i] === '/') break;
      }
      prev = 'x';
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (depth === 0 && templates.length === 0 && c === ',') return true;
    else if (depth === 0 && templates.length === 0 && c === ';') return false;
    prev = c;
  }
  return false;
}

/**
 * Keep only the top-level declarations of a parsed module that `roots` reach: a declaration is
 * kept when a root names it, or when the code of a kept one (its comments aside) mentions its name.
 * A declaration runs from its first line to the next top-level declaration; the lines before the
 * first one are kept. One name per declaration: a top-level line that is neither a declaration, a
 * comment nor a closing bracket throws, since dropping the declaration above it would drop it too,
 * and so does a `const` or `let` that declares more than one name (declaresMore()). A name counts
 * as used after a spread (`...NAME`), never after any other dot (decision 89).
 * @param {{ rel: string, exports: string[], body: string }} mod parseModule()'s result
 * @param {Iterable<string>} roots the names other modules import from it
 * @returns {{ body: string, exports: string[], dropped: string[] }}
 */
export function pruneModule(mod, roots) {
  const lines = mod.body.split('\n');
  const code = codeLineStarts(mod.body, mod.rel);
  const decls = [];
  lines.forEach((line, i) => {
    if (!code[i] || !/^\S/.test(line) || /^(\/\/|\/\*|[}\])])/.test(line)) return;
    const m = DECL_RE.exec(line);
    if (!m) throw new Error(`${mod.rel}:${i + 1}: cannot prune a module with a top-level statement that is not a declaration: ${line.trim()}`);
    if (decls.some((d) => d.name === m[1])) throw new Error(`${mod.rel}:${i + 1}: ${m[1]} is declared twice`);
    decls.push({ name: m[1], start: i });
  });
  decls.forEach((d, k) => {
    d.end = k + 1 < decls.length ? decls[k + 1].start : lines.length;
    d.code = stripComments(lines.slice(d.start, d.end).join('\n'));
    if (/^(const|let) /.test(lines[d.start]) && declaresMore(d.code)) throw new Error(`${mod.rel}:${d.start + 1}: cannot prune a declaration of more than one name: ${lines[d.start].trim()}`);
  });
  // A use: the name not after a word character, $ or a dot, except the three dots of a spread.
  const named = (text, name) => new RegExp(`(^|[^\\w$.]|\\.\\.\\.)${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text);
  const keep = new Set();
  const todo = [...roots];
  while (todo.length) {
    const name = todo.pop();
    if (keep.has(name)) continue;
    const d = decls.find((x) => x.name === name);
    if (!d) throw new Error(`${mod.rel}: ${name} is imported but not declared at the top level`);
    keep.add(name);
    for (const o of decls) if (!keep.has(o.name) && o !== d && named(d.code, o.name)) todo.push(o.name);
  }
  const out = decls.length ? lines.slice(0, decls[0].start) : lines.slice();
  for (const d of decls) if (keep.has(d.name)) out.push(...lines.slice(d.start, d.end));
  return { body: out.join('\n'), exports: mod.exports.filter((n) => keep.has(n)), dropped: decls.filter((d) => !keep.has(d.name)).map((d) => d.name) };
}

/**
 * Bundle the entry and every module it imports, transitively, into one classic script.
 * Modules are ordered so each comes after its imports (a cycle throws), each runs in its own
 * function scope that returns its exports, and imports are wired by destructuring.
 * A module in `pruned` keeps only what the modules importing it reach (pruneModule()).
 * @param {string} [entry]
 * @param {(rel: string) => string} [read]
 * @param {readonly string[]} [pruned]
 * @returns {{ code: string, modules: string[] }}
 */
export function bundle(entry = ENTRY, read = readText, pruned = PRUNED) {
  const mods = new Map();
  const order = [];
  const top = `${entry.split('/')[0]}/`; // src/ for the page
  const state = new Map(); // rel → 'visiting' | 'done'
  const visit = (rel, chain) => {
    const s = state.get(rel);
    if (s === 'done') return;
    if (s === 'visiting') throw new Error(`import cycle: ${[...chain, rel].join(' → ')}`);
    state.set(rel, 'visiting');
    let source;
    try {
      source = read(rel);
    } catch (e) {
      throw new Error(`${chain.length ? chain[chain.length - 1] : 'entry'} imports ${rel}, which cannot be read: ${e.message}`);
    }
    const mod = parseModule(rel, source);
    mods.set(rel, mod);
    for (const imp of mod.imports) {
      // inputFiles() hashes src/** into the build id; a module outside the entry's top folder (src/) would change the
      // page without changing the id, so it is refused.
      if (!imp.from.startsWith(top)) throw new Error(`${rel}:${imp.line}: imports ${imp.from}, which is outside ${top}; the bundle takes modules from ${top} only`);
      visit(imp.from, [...chain, rel]);
    }
    state.set(rel, 'done');
    order.push(rel);
  };
  visit(entry, []);

  for (const rel of order) {
    if (!pruned.includes(rel) || rel === entry) continue;
    const roots = new Set();
    for (const m of mods.values()) for (const imp of m.imports) if (imp.from === rel) imp.names.forEach((n) => roots.add(n));
    const mod = mods.get(rel);
    const cut = pruneModule(mod, roots);
    mods.set(rel, { ...mod, body: cut.body, exports: cut.exports });
  }

  const varName = new Map(order.map((rel, i) => [rel, `__m${i}`]));
  const parts = ["(function () {\n'use strict';\n"];
  for (const rel of order) {
    const mod = mods.get(rel);
    const declared = new Set();
    let head = '';
    for (const imp of mod.imports) {
      const dep = mods.get(imp.from);
      for (const n of imp.names) {
        if (!dep.exports.includes(n)) throw new Error(`${rel}:${imp.line}: ${imp.from} does not export ${n}`);
        if (declared.has(n)) throw new Error(`${rel}:${imp.line}: ${n} is imported twice`);
        declared.add(n);
      }
      head += `const { ${imp.names.join(', ')} } = ${varName.get(imp.from)};\n`;
    }
    const ret = mod.exports.length ? `return { ${mod.exports.join(', ')} };` : 'return {};';
    parts.push(`// ---- ${rel}\nconst ${varName.get(rel)} = (function () {\n${head}${mod.body.replace(/\s+$/, '')}\n${ret}\n})();\n`);
  }
  parts.push('})();\n');
  const code = parts.join('');
  if (/<\/script|<!--/i.test(code)) throw new Error('the bundle contains "</script" or "<!--", which would end the inline script early');
  // One lookbehind stops the whole script from parsing in Safari below 16.4, before the page can
  // say it cannot unpack its data (decision 53). Text in a comment counts too, on purpose: the
  // check does not try to read JavaScript.
  if (/\(\?<[=!]/.test(code)) throw new Error('the bundle contains a regular expression lookbehind, (?<= or (?<!, which Safari below 16.4 cannot parse');
  // Compile the bundle, so a name clash between an import and a declaration fails here, then run
  // it once against an empty page: every module's top level runs, so an export that names no
  // declaration (a ReferenceError) fails the build instead of the page. The page code finds no
  // elements and stops at its own error handling.
  const script = new vm.Script(code, { filename: 'openbill-bundle.js' });
  runAgainstEmptyPage(script);
  return { code, modules: order };
}

function runAgainstEmptyPage(script) {
  const root = { dataset: {} };
  const context = vm.createContext({
    performance: { now: () => 0 },
    document: { getElementById: () => null, documentElement: root, querySelectorAll: () => [], title: '' },
    location: { hash: '' },
    history: {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    console: { log() {}, warn() {}, error() {} },
  });
  try {
    script.runInContext(context, { timeout: 5000 });
  } catch (e) {
    throw new Error(`the bundle fails when it runs: ${e && e.message ? e.message : e}`);
  }
}

// ---------------------------------------------------------------------------------------------
// A deterministic DEFLATE encoder (RFC 1951) with dynamic Huffman codes, and a comment stripper
// for the page's script.
// The page decodes the data with the browser's own DecompressionStream('deflate-raw'). The encoder
// is written here rather than taken from zlib because zlib's output can differ between builds and
// CPUs, and the generated page must be byte-identical everywhere. It is pure JavaScript with
// integer arithmetic only, and every choice (matches, block ends, code lengths) breaks ties the
// same way on every machine. Decision 78 has its sizes.

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// The order in which a dynamic block lists the code lengths of the code-length alphabet.
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const CL_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 7];

let symbolTables = null;
function deflateTables() {
  if (symbolTables) return symbolTables;
  const lenSym = new Uint8Array(259);
  for (let s = 0; s < 29; s++) {
    const hi = s === 28 ? 258 : LEN_BASE[s + 1] - 1;
    for (let l = LEN_BASE[s]; l <= hi; l++) lenSym[l] = s;
  }
  lenSym[258] = 28;
  const distSym = new Uint8Array(32769);
  for (let s = 0; s < 30; s++) {
    const hi = s === 29 ? 32768 : DIST_BASE[s + 1] - 1;
    for (let d = DIST_BASE[s]; d <= hi; d++) distSym[d] = s;
  }
  const fixedLit = new Uint8Array(288);
  for (let c = 0; c < 288; c++) fixedLit[c] = c < 144 ? 8 : c < 256 ? 9 : c < 280 ? 7 : 8;
  const fixedDist = new Uint8Array(30).fill(5);
  symbolTables = { lenSym, distSym, fixedLit, fixedDist, fixedLitCodes: canonicalCodes(fixedLit), fixedDistCodes: canonicalCodes(fixedDist) };
  return symbolTables;
}

/**
 * Huffman code lengths of at most maxBits bits for these symbol frequencies, by package-merge,
 * which gives the optimal lengths under that limit. An unused symbol gets 0. Ties are broken by
 * symbol number, so the result is the same everywhere.
 * @param {ArrayLike<number>} freqs
 * @param {number} maxBits
 * @returns {Uint8Array}
 */
export function huffmanLengths(freqs, maxBits) {
  const lengths = new Uint8Array(freqs.length);
  const leaves = [];
  for (let s = 0; s < freqs.length; s++) if (freqs[s] > 0) leaves.push({ w: freqs[s], s, a: null, b: null });
  if (leaves.length === 0) return lengths;
  if (leaves.length === 1) {
    lengths[leaves[0].s] = 1;
    return lengths;
  }
  if (leaves.length > 2 ** maxBits) throw new Error(`huffmanLengths: ${leaves.length} symbols do not fit in ${maxBits} bits`);
  leaves.sort((x, y) => x.w - y.w || x.s - y.s);
  let list = leaves;
  for (let level = 1; level < maxBits; level++) {
    const packages = [];
    for (let k = 0; k + 1 < list.length; k += 2) packages.push({ w: list[k].w + list[k + 1].w, s: -1, a: list[k], b: list[k + 1] });
    const merged = [];
    let i = 0;
    let j = 0;
    // A leaf goes before a package of the same weight.
    while (i < leaves.length || j < packages.length) {
      if (j >= packages.length || (i < leaves.length && leaves[i].w <= packages[j].w)) merged.push(leaves[i++]);
      else merged.push(packages[j++]);
    }
    list = merged;
  }
  const stack = list.slice(0, 2 * leaves.length - 2);
  while (stack.length) {
    const node = stack.pop();
    if (node.s >= 0) lengths[node.s]++;
    else stack.push(node.a, node.b);
  }
  return lengths;
}

/** The canonical codes for these lengths (RFC 1951 3.2.2), bit-reversed to be written LSB first. */
function canonicalCodes(lengths) {
  let maxLen = 0;
  for (const l of lengths) if (l > maxLen) maxLen = l;
  const count = new Uint16Array(maxLen + 1);
  for (const l of lengths) if (l) count[l]++;
  const next = new Uint16Array(maxLen + 1);
  let code = 0;
  for (let bits = 1; bits <= maxLen; bits++) {
    code = (code + count[bits - 1]) << 1;
    next[bits] = code;
  }
  const codes = new Uint16Array(lengths.length);
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s];
    if (!l) continue;
    let c = next[l]++;
    let r = 0;
    for (let k = 0; k < l; k++) {
      r = (r << 1) | (c & 1);
      c >>>= 1;
    }
    codes[s] = r;
  }
  return codes;
}

/** At least two used codes in each alphabet, as zlib's own deflate does, so every code is complete. */
function atLeastTwo(freqs) {
  let used = 0;
  for (let s = 0; s < freqs.length; s++) if (freqs[s]) used++;
  for (let s = 0; used < 2 && s < freqs.length; s++) {
    if (!freqs[s]) {
      freqs[s] = 1;
      used++;
    }
  }
}

/** The code lengths of a dynamic block, run-length coded with symbols 16, 17 and 18: [symbol, extra, …]. */
function runLengths(all) {
  const out = [];
  let i = 0;
  while (i < all.length) {
    const v = all[i];
    let run = 1;
    while (i + run < all.length && all[i + run] === v) run++;
    i += run;
    if (v === 0) {
      while (run >= 11) {
        const r = Math.min(run, 138);
        out.push(18, r - 11);
        run -= r;
      }
      if (run >= 3) {
        out.push(17, run - 3);
        run = 0;
      }
    } else {
      out.push(v, 0);
      run--;
      while (run >= 3) {
        const r = Math.min(run, 6);
        out.push(16, r - 3);
        run -= r;
      }
    }
    for (; run > 0; run--) out.push(v, 0);
  }
  return out;
}

/** A dynamic block's header for these code lengths: what to write, and its size in bits. */
function dynamicHeader(litLens, distLens) {
  let hlit = 286;
  while (hlit > 257 && !litLens[hlit - 1]) hlit--;
  let hdist = 30;
  while (hdist > 1 && !distLens[hdist - 1]) hdist--;
  const all = new Uint8Array(hlit + hdist);
  all.set(litLens.subarray(0, hlit));
  all.set(distLens.subarray(0, hdist), hlit);
  const rle = runLengths(all);
  const clFreq = new Uint32Array(19);
  for (let k = 0; k < rle.length; k += 2) clFreq[rle[k]]++;
  const clLens = huffmanLengths(clFreq, 7);
  let hclen = 19;
  while (hclen > 4 && !clLens[CL_ORDER[hclen - 1]]) hclen--;
  let bits = 14 + 3 * hclen;
  for (let k = 0; k < rle.length; k += 2) bits += clLens[rle[k]] + CL_EXTRA[rle[k]];
  return { hlit, hdist, hclen, rle, clLens, bits };
}

/** Bits, least significant first, into a growing byte array. */
class BitWriter {
  constructor(size) {
    this.out = new Uint8Array(Math.max(1024, size));
    this.pos = 0;
    this.buf = 0;
    this.cnt = 0;
  }

  /** Writes the low `bits` bits of value; bits is at most 16. */
  put(value, bits) {
    this.buf |= value << this.cnt;
    this.cnt += bits;
    while (this.cnt >= 8) {
      if (this.pos >= this.out.length) {
        const bigger = new Uint8Array(this.out.length * 2);
        bigger.set(this.out);
        this.out = bigger;
      }
      this.out[this.pos++] = this.buf & 0xff;
      this.buf >>>= 8;
      this.cnt -= 8;
    }
  }

  align() {
    if (this.cnt > 0) this.put(0, 8 - this.cnt);
  }

  done() {
    this.align();
    return this.out.slice(0, this.pos);
  }
}

/**
 * LZ77 over the input with zlib's level 9 search: hash chains of up to 4,096 candidates (a
 * quarter of that past a 32-byte match), a 258-byte match ends the search, one-step lazy
 * matching. Unlike zlib, a 3-byte match is never taken, nor a 4-byte one further back than 1,024
 * bytes: in JSON text like the page's, the literals cost fewer bits than the length and distance
 * codes (measured on the packed data: 866,734 bytes against 881,950 with zlib's rule).
 * Returns the symbols: lit[k] is a literal byte (0 to 255), or 256 + the length of a match whose
 * distance is dist[k].
 * @param {Uint8Array} input
 * @returns {{ lit: Uint16Array, dist: Uint16Array }}
 */
function lz77(input) {
  const MAX_CHAIN = 4096;
  const GOOD_LENGTH = 32;
  const NICE_LENGTH = 258;
  const FAR_FOUR = 1024;
  const WSIZE = 32768;
  const HBITS = 16;
  const n = input.length;
  const head = new Int32Array(1 << HBITS).fill(-1);
  const prev = new Int32Array(Math.max(1, n)).fill(-1);
  const lit = new Uint16Array(n + 1);
  const dist = new Uint16Array(n + 1);
  let count = 0;
  const insert = (i) => {
    if (i + 2 >= n) return;
    const h = Math.imul((input[i] << 16) | (input[i + 1] << 8) | input[i + 2], 2654435761) >>> (32 - HBITS);
    prev[i] = head[h];
    head[h] = i;
  };
  let matchStart = 0;
  // The longest match at i that is longer than `atLeast`, or atLeast when there is none.
  const longest = (i, atLeast) => {
    const max = Math.min(258, n - i);
    if (max < 3) return atLeast;
    let chain = atLeast >= GOOD_LENGTH ? MAX_CHAIN >> 2 : MAX_CHAIN;
    let best = atLeast;
    const limit = i - WSIZE;
    let cand = prev[i];
    while (cand >= 0 && cand >= limit && chain-- > 0) {
      if (input[cand + best] === input[i + best] && input[cand] === input[i] && input[cand + 1] === input[i + 1]) {
        let l = 2;
        while (l < max && input[cand + l] === input[i + l]) l++;
        if (l > best) {
          best = l;
          matchStart = cand;
          if (l >= NICE_LENGTH || l >= max) break;
        }
      }
      cand = prev[cand];
    }
    return best;
  };
  let i = 0;
  let prevLen = 2;
  let prevMatch = 0;
  let pending = false; // the byte at i - 1 is not written yet
  while (i < n) {
    insert(i);
    let len = 2;
    if (prev[i] >= 0) {
      const atLeast = prevLen > 2 ? prevLen : 2;
      const got = longest(i, atLeast);
      if (got > atLeast && got >= 4 && !(got === 4 && i - matchStart > FAR_FOUR)) len = got;
    }
    if (prevLen >= 3 && len <= prevLen) {
      // The match that starts at i - 1 is at least as good as the one at i.
      lit[count] = 256 + prevLen;
      dist[count++] = i - 1 - prevMatch;
      const end = i - 1 + prevLen;
      for (let j = i + 1; j < end; j++) insert(j);
      i = end;
      pending = false;
      prevLen = 2;
      continue;
    }
    if (pending) {
      lit[count] = input[i - 1];
      dist[count++] = 0;
    }
    pending = true;
    prevLen = len;
    prevMatch = matchStart;
    i++;
  }
  if (pending) {
    lit[count] = input[n - 1];
    dist[count++] = 0;
  }
  return { lit: lit.subarray(0, count), dist: dist.subarray(0, count) };
}

/** Huffman code lengths with no length limit (for estimates only): two queues, ties by symbol. */
function quickLengths(freqs, lengths) {
  const n = freqs.length;
  const syms = [];
  for (let s = 0; s < n; s++) if (freqs[s]) syms.push(s);
  lengths.fill(0);
  const m = syms.length;
  if (m === 0) return;
  if (m === 1) {
    lengths[syms[0]] = 1;
    return;
  }
  syms.sort((a, b) => freqs[a] - freqs[b] || a - b);
  const w = new Float64Array(2 * m - 1);
  const parent = new Int32Array(2 * m - 1);
  for (let k = 0; k < m; k++) w[k] = freqs[syms[k]];
  let leaf = 0;
  let node = m;
  let next = m;
  const pick = () => (leaf < m && (node >= next || w[leaf] <= w[node]) ? leaf++ : node++);
  for (; next < 2 * m - 1; next++) {
    const a = pick();
    const b = pick();
    w[next] = w[a] + w[b];
    parent[a] = next;
    parent[b] = next;
  }
  const depth = new Uint8Array(2 * m - 1);
  for (let k = 2 * m - 3; k >= 0; k--) depth[k] = depth[parent[k]] + 1;
  // Capped, so dynamicHeader() can read them: an estimate, and lengths over 15 are rare.
  for (let k = 0; k < m; k++) lengths[syms[k]] = Math.min(15, depth[k]);
}

/** Symbols per granule, and the most granules in one block, for splitBlocks(). */
const GRANULE = 1024;
const MAX_GRANULES = 48;

/**
 * Where to end the blocks: the cut points (symbol indexes) that minimise the estimated size of
 * the blocks' codes and data, over block ends on GRANULE-symbol steps and blocks of at most
 * MAX_GRANULES of them, by dynamic programming. Extra bits are left out: they do not depend on
 * where the blocks end. The earliest of equally good cuts wins, so the result is the same
 * everywhere.
 */
function splitBlocks(t, lit, dist, count) {
  const P = Math.max(1, Math.ceil(count / GRANULE));
  const A = 286 + 30;
  const cum = new Uint32Array((P + 1) * A);
  for (let g = 0; g < P; g++) {
    const base = (g + 1) * A;
    cum.copyWithin(base, g * A, g * A + A);
    for (let k = g * GRANULE, e = Math.min(count, k + GRANULE); k < e; k++) {
      const l = lit[k];
      if (l < 256) cum[base + l]++;
      else {
        cum[base + 257 + t.lenSym[l - 256]]++;
        cum[base + 286 + t.distSym[dist[k]]]++;
      }
    }
  }
  const lf = new Uint32Array(286);
  const df = new Uint32Array(30);
  const ll = new Uint8Array(286);
  const dl = new Uint8Array(30);
  const cost = (i, j) => {
    const a = i * A;
    const b = j * A;
    for (let s = 0; s < 286; s++) lf[s] = cum[b + s] - cum[a + s];
    for (let s = 0; s < 30; s++) df[s] = cum[b + 286 + s] - cum[a + 286 + s];
    lf[256] = 1;
    atLeastTwo(lf);
    atLeastTwo(df);
    quickLengths(lf, ll);
    quickLengths(df, dl);
    let bits = 3 + dynamicHeader(ll, dl).bits;
    for (let s = 0; s < 286; s++) bits += lf[s] * ll[s];
    for (let s = 0; s < 30; s++) bits += df[s] * dl[s];
    return bits;
  };
  const best = new Float64Array(P + 1).fill(Infinity);
  const from = new Int32Array(P + 1);
  best[0] = 0;
  for (let j = 1; j <= P; j++) {
    for (let i = Math.max(0, j - MAX_GRANULES); i < j; i++) {
      const c = best[i] + cost(i, j);
      if (c < best[j]) {
        best[j] = c;
        from[j] = i;
      }
    }
  }
  const cuts = [];
  for (let j = P; j > 0; j = from[j]) cuts.push(Math.min(count, j * GRANULE));
  return cuts.reverse();
}

/** One block's symbols [from, to), its input bytes [start, end) and the cheapest way to write it. */
function planBlock(t, lit, dist, from, to, start) {
  const lf = new Uint32Array(286);
  const df = new Uint32Array(30);
  let end = start;
  for (let k = from; k < to; k++) {
    const l = lit[k];
    if (l < 256) {
      lf[l]++;
      end++;
    } else {
      lf[257 + t.lenSym[l - 256]]++;
      df[t.distSym[dist[k]]]++;
      end += l - 256;
    }
  }
  lf[256] = 1;
  const dataBits = (litLens, distLens) => {
    let bits = 0;
    for (let s = 0; s < 286; s++) if (lf[s]) bits += lf[s] * (litLens[s] + (s >= 257 ? LEN_EXTRA[s - 257] : 0));
    for (let s = 0; s < 30; s++) if (df[s]) bits += df[s] * (distLens[s] + DIST_EXTRA[s]);
    return bits;
  };
  const fixedBits = 3 + dataBits(t.fixedLit, t.fixedDist);
  atLeastTwo(lf);
  atLeastTwo(df);
  const litLens = huffmanLengths(lf, 15);
  const distLens = huffmanLengths(df, 15);
  const header = dynamicHeader(litLens, distLens);
  const dynamicBits = 3 + header.bits + dataBits(litLens, distLens);
  const storedBits = Math.max(1, Math.ceil((end - start) / 65535)) * (3 + 7 + 32) + 8 * (end - start);
  const kind = storedBits < fixedBits && storedBits < dynamicBits ? 'stored' : fixedBits <= dynamicBits ? 'fixed' : 'dynamic';
  return { from, to, start, end, kind, litLens, distLens, header };
}

/** Input bytes [start, end) as stored blocks of at most 65,535 bytes. */
function writeStored(w, input, start, end, last) {
  let p = start;
  do {
    const len = Math.min(65535, end - p);
    w.put(last && p + len === end ? 1 : 0, 1);
    w.put(0, 2);
    w.align();
    w.put(len, 16);
    w.put(~len & 0xffff, 16);
    for (let q = p; q < p + len; q++) w.put(input[q], 8);
    p += len;
  } while (p < end);
}

/** A block with the fixed codes or its own. */
function writeCoded(w, t, lit, dist, b, last) {
  let litL = t.fixedLit;
  let litC = t.fixedLitCodes;
  let distL = t.fixedDist;
  let distC = t.fixedDistCodes;
  w.put(last ? 1 : 0, 1);
  if (b.kind === 'fixed') w.put(1, 2);
  else {
    const h = b.header;
    w.put(2, 2);
    w.put(h.hlit - 257, 5);
    w.put(h.hdist - 1, 5);
    w.put(h.hclen - 4, 4);
    for (let k = 0; k < h.hclen; k++) w.put(h.clLens[CL_ORDER[k]], 3);
    const clCodes = canonicalCodes(h.clLens);
    for (let k = 0; k < h.rle.length; k += 2) {
      const s = h.rle[k];
      w.put(clCodes[s], h.clLens[s]);
      if (CL_EXTRA[s]) w.put(h.rle[k + 1], CL_EXTRA[s]);
    }
    litL = b.litLens;
    litC = canonicalCodes(b.litLens);
    distL = b.distLens;
    distC = canonicalCodes(b.distLens);
  }
  for (let k = b.from; k < b.to; k++) {
    const l = lit[k];
    if (l < 256) {
      w.put(litC[l], litL[l]);
      continue;
    }
    const len = l - 256;
    const ls = t.lenSym[len];
    w.put(litC[257 + ls], litL[257 + ls]);
    if (LEN_EXTRA[ls]) w.put(len - LEN_BASE[ls], LEN_EXTRA[ls]);
    const d = dist[k];
    const ds = t.distSym[d];
    w.put(distC[ds], distL[ds]);
    if (DIST_EXTRA[ds]) w.put(d - DIST_BASE[ds], DIST_EXTRA[ds]);
  }
  w.put(litC[256], litL[256]);
}

/**
 * Compress bytes as raw DEFLATE (no zlib or gzip header): lz77() above, cut into blocks where
 * splitBlocks() says, each written as the smallest of a block with its own (dynamic) codes of
 * at most 15 bits, one with the fixed codes, and stored bytes; neighbouring stored blocks are
 * written as one. Pure and deterministic. zlib.inflateRawSync() of the result gives the input back.
 * @param {Uint8Array} input
 * @returns {Uint8Array}
 */
export function deflateRaw(input) {
  const t = deflateTables();
  const { lit, dist } = lz77(input);
  const count = lit.length;
  const blocks = [];
  let from = 0;
  let start = 0;
  for (const to of splitBlocks(t, lit, dist, count)) {
    const b = planBlock(t, lit, dist, from, to, start);
    blocks.push(b);
    from = to;
    start = b.end;
  }
  const w = new BitWriter((input.length >>> 2) + 1024);
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].kind !== 'stored') {
      writeCoded(w, t, lit, dist, blocks[i], i === blocks.length - 1);
      continue;
    }
    let j = i;
    while (j + 1 < blocks.length && blocks[j + 1].kind === 'stored') j++;
    writeStored(w, input, blocks[i].start, blocks[j].end, j === blocks.length - 1);
    i = j;
  }
  return w.done();
}

/**
 * The bundle as the page carries it: without comments, blank lines, indentation and trailing
 * spaces, and with runs of spaces in code made one. Strings, template literals and regular
 * expression literals are kept byte for byte, and a line that starts inside one is left alone.
 * A block comment that spans lines becomes a line break, so automatic semicolons fall where they
 * did. It reads the code with the same small tokenizer as codeLineStarts(), and throws where that
 * throws. The comments stay in src/; the page's copy is smaller to download and parse.
 * @param {string} source
 * @returns {string}
 */
export function stripComments(source) {
  const out = [];
  const stack = []; // template-expression brace depths, as in codeLineStarts()
  let state = 'code';
  let braces = 0;
  let prev = '';
  let word = '';
  let inClass = false;
  let lineStart = 0; // where the current line begins in out
  let lineInCode = true; // the current line began in code, not inside a literal
  let lineBlank = true; // nothing but spaces on the current line so far
  const n = source.length;
  const emit = (c) => {
    out.push(c);
    lineBlank = false;
  };
  const newline = () => {
    while (out.length > lineStart && (out[out.length - 1] === ' ' || out[out.length - 1] === '\t')) out.pop();
    if (lineBlank && lineInCode) out.length = lineStart;
    else out.push('\n');
    lineStart = out.length;
    lineInCode = true;
    lineBlank = true;
  };
  const space = (c) => {
    if (lineBlank && lineInCode) return;
    const last = out[out.length - 1];
    if (last !== ' ' && last !== '\t' && last !== '\n') out.push(c);
  };
  for (let i = 0; i < n; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (state !== 'code') {
      if (c === '\n') {
        if (state === 'single' || state === 'double' || state === 'regex') throw new Error(`stripComments: unterminated string or regular expression at offset ${i}`);
        out.push('\n');
        lineStart = out.length;
        lineInCode = false;
        lineBlank = false;
        continue;
      }
      emit(c);
      if (state === 'regex') {
        if (c === '\\') emit(source[++i]);
        else if (inClass) {
          if (c === ']') inClass = false;
        } else if (c === '[') inClass = true;
        else if (c === '/') {
          state = 'code';
          while (/[a-z]/.test(source[i + 1] || '')) emit(source[++i]);
          prev = 'x';
        }
      } else if (c === '\\') {
        // An escaped character, or a line continuation inside the literal.
        const e = source[++i];
        if (e === '\n') {
          out.push('\n');
          lineStart = out.length;
          lineInCode = false;
        } else if (e !== undefined) emit(e);
      } else if ((state === 'single' && c === "'") || (state === 'double' && c === '"') || (state === 'template' && c === '`')) {
        state = 'code';
        prev = 'x';
      } else if (state === 'template' && c === '$' && next === '{') {
        emit(next);
        i++;
        stack.push(braces);
        braces = 0;
        state = 'code';
        prev = '(';
      }
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      word += c;
      emit(c);
      continue;
    }
    if (word) {
      prev = word;
      word = '';
    }
    if (c === '\n') {
      newline();
      continue;
    }
    if (c === ' ' || c === ' ') throw new Error(`stripComments: a line separator in code at offset ${i}`);
    if (/\s/.test(c)) {
      space(c === '\t' ? '\t' : ' ');
      continue;
    }
    if (c === '/' && next === '/') {
      while (i + 1 < n && source[i + 1] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error(`stripComments: unterminated block comment at offset ${i}`);
      const multiline = source.slice(i + 2, end).includes('\n');
      i = end + 1;
      if (multiline) newline();
      else space(' ');
      continue;
    }
    emit(c);
    if (c === "'") state = 'single';
    else if (c === '"') state = 'double';
    else if (c === '`') state = 'template';
    else if (c === '/') {
      const regexOk = prev === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || REGEX_AFTER_WORDS.has(prev);
      if (regexOk) {
        state = 'regex';
        inClass = false;
      } else prev = '/';
    } else if (c === '{') {
      braces++;
      prev = '{';
    } else if (c === '}') {
      if (braces === 0 && stack.length) {
        braces = stack.pop();
        state = 'template';
      } else {
        braces--;
        prev = '}';
      }
    } else prev = c;
  }
  if (state !== 'code') throw new Error(`stripComments: unterminated ${state === 'template' ? 'template literal' : 'string or regular expression'} at the end of the code`);
  newline();
  return out.join('');
}

/**
 * The script the page carries: bundle()'s code through stripComments(), checked again as bundle()
 * checks it (nothing that ends the script element early, no lookbehind), then compiled and run
 * once against an empty page, so a fault in the stripping fails the build and not the page.
 * @param {string} code bundle().code
 * @returns {string}
 */
export function pageScript(code) {
  const out = stripComments(code);
  if (/<\/script|<!--/i.test(out)) throw new Error('the page script contains "</script" or "<!--", which would end the inline script early');
  if (/\(\?<[=!]/.test(out)) throw new Error('the page script contains a regular expression lookbehind, (?<= or (?<!, which Safari below 16.4 cannot parse');
  runAgainstEmptyPage(new vm.Script(out, { filename: 'openbill-page.js' }));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Page pieces

function sha256Base64(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('base64');
}

/**
 * The CSP for a page with these inline scripts and styles: each allowed by its own sha256 hash.
 * With `offline` (openbill.html only, decision 90), the page may also register the website's own
 * service worker and name its manifest: `worker-src 'self'; manifest-src 'self'`, files of the same
 * site and nothing else. No other directive changes, and no page gets 'unsafe-inline'.
 * @param {string[]} scripts
 * @param {string[]} styles
 * @param {{ offline?: boolean }} [opts]
 * @returns {string}
 */
export function cspFor(scripts, styles, { offline = false } = {}) {
  const list = (xs) => (xs.length ? xs.map((x) => `'sha256-${sha256Base64(x)}'`).join(' ') : "'none'");
  const own = offline ? "; worker-src 'self'; manifest-src 'self'" : '';
  return `default-src 'none'; script-src ${list(scripts)}; style-src ${list(styles)}; font-src data:; img-src data:${own}; base-uri 'none'; form-action 'none'`;
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function fontFaces() {
  return FONTS.map((f) => {
    const b64 = readInput(f.file).toString('base64');
    return `@font-face {\n  font-family: '${f.family}';\n  font-style: normal;\n  font-weight: ${f.weight};\n  font-display: swap;\n  src: url(data:font/woff2;base64,${b64}) format('woff2');\n  unicode-range: ${LATIN_RANGE};\n}\n`;
  }).join('');
}

function fill(template, values, what) {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    const token = `{{${key}}}`;
    const count = out.split(token).length - 1;
    if (count !== 1) throw new Error(`${what}: placeholder ${token} appears ${count} times, expected once`);
    out = out.split(token).join(value);
  }
  const left = /\{\{[A-Z_]+\}\}/.exec(out);
  if (left) throw new Error(`${what}: placeholder ${left[0]} was not filled`);
  return out;
}

function honestyText(id) {
  const line = HONESTY.find((h) => h.id === id);
  if (!line) throw new Error(`HONESTY has no line ${id}`);
  return line;
}

function honestyHtml(id) {
  return honestyText(id)
    .parts.map((p) => (p.strong ? `<strong>${esc(p.text)}</strong>` : esc(p.text)))
    .join('');
}

/** The disclaimer, from HONESTY "disclaimer" without its "Disclaimer footer:" label. */
export function disclaimerText() {
  const t = honestyText('disclaimer').text;
  const m = /^Disclaimer footer:\s*(.+)$/.exec(t);
  return m ? `Disclaimer: ${m[1]}` : t;
}

function periodText(p) {
  if (!p) return '';
  const [a, b] = String(p).split('/');
  return `${a} to ${b}`;
}

function sourceLines(doc) {
  const order = ['nadac', 'fda_ndc', 'partd', 'asp_limits', 'asp_crosswalk', 'mfp', 'medicaid_fees', 'sdud', 'mdrp', 'nadac_same_year'];
  const ids = [...order.filter((k) => doc.sources[k]), ...Object.keys(doc.sources).filter((k) => !order.includes(k)).sort()];
  return ids
    .map((id) => {
      const s = doc.sources[id];
      // A source link comes from the data; only an https:// URL with a plain host is linked.
      if (!safeHref(s.source_url) || !/^https:/.test(s.source_url)) throw new Error(`data/drugs.json sources.${id}.source_url is not an https:// URL: ${JSON.stringify(s.source_url)}`);
      const bits = [
        s.source_file,
        s.period ? `period ${periodText(s.period)}` : null,
        s.as_of_date ? `as of ${s.as_of_date}` : null,
        `retrieved ${s.retrieved_date}`,
      ].filter(Boolean);
      return `<li><a href="${esc(s.source_url)}" rel="noopener">${esc(s.name || (SOURCE_INFO[id] && SOURCE_INFO[id].label) || id)}</a> <span class="mono">${bits.map(esc).join(' · ')}</span></li>`;
    })
    .join('\n');
}

function footerHtml(doc, buildId, { home }) {
  return `<footer class="site-footer">
<p class="disclaimer">${esc(disclaimerText())}</p>
<p class="footer-who">${esc(say('footer.who'))}</p>
<p>${honestyHtml('range')}</p>
<h2 class="footer-head">Sources in this build</h2>
<ul class="footer-sources">
${sourceLines(doc)}
</ul>
<ul class="footer-links">
<li><a href="${home ? 'methodology.html' : 'openbill.html'}">${home ? 'Methodology' : 'Back to OpenBill'}</a></li>
${home ? '' : '<li><a href="methodology.html">Methodology</a></li>\n'}<li><a href="${esc(REPO_URL)}" rel="noopener">Source code on GitHub</a></li>
<li><a href="data/drugs.json">data/drugs.json</a></li>
<li><a href="${esc(`${SITE_URL}drugs/`)}">Browse every drug A–Z</a> <span class="mono">(on the website)</span></li>
<li><a href="${esc(`${SITE_URL}help/`)}">Help paying for a drug</a> <span class="mono">(on the website)</span></li>
</ul>
<p class="mono build-line">build ${esc(buildId)}</p>
</footer>`;
}

/**
 * A chip slot's meaning without its leading name, which the chip beside it already shows:
 * "Filed: copied from a government file." → "Copied from a government file."
 */
export function chipMeaning(key) {
  const text = say(key);
  const rest = text.slice(text.indexOf(': ') + 2);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function howToReadHtml() {
  // app.intro: below the card, at the top of this block, never above the search box (owner call 18).
  // app.terms spells out NADAC and NDC once, here, where it costs the first screen nothing (decision 86).
  // The meanings are the spec's chip.* slots (stage 2 review, behaviour F-A), and every card chip
  // points here with aria-describedby="legend-<state>" (app.js chip()).
  const items = PRICE_STATES.map(
    (s) => `<li><span class="chip chip-${esc(s)}">${esc(STATE_INFO[s].label)}</span> <span id="legend-${esc(s)}">${esc(chipMeaning(`chip.${s}`))}</span></li>`,
  ).join('\n');
  return `<section class="howto" aria-labelledby="howto-title">
<h2 id="howto-title">How to read a card</h2>
<p class="intro">${esc(say('app.intro'))}</p>
<p class="terms">${esc(say('app.terms'))}</p>
<p>Every number carries a label that says how we know it, strongest first:</p>
<ul class="howto-states">
${items}
<li><span class="chip chip-yours">your number</span> <span id="legend-yours">${esc(chipMeaning('chip.yours'))}</span></li>
<li><span class="chip chip-stale">stale</span> <span id="legend-stale">${esc(chipMeaning('chip.stale'))} The figure is still shown, never hidden or zeroed.</span></li>
<li><span class="chip chip-out-of-date">${esc(say('chip.out_of_date.label'))}</span> <span id="legend-out-of-date">${esc(chipMeaning('chip.out_of_date'))}</span></li>
</ul>
<p>Under each number is its source line: the dataset, the exact file, the date the price took effect, the file’s own date and the date we downloaded it. “Sources and method” on the card opens every figure in full.</p>
</section>`;
}

/**
 * The masthead. On the page itself the stamp links to # (the default card, with nothing to
 * download again, and it works from file: too); on any other page, to the page.
 */
function stampHtml(doc, buildId, { home }) {
  const nadac = doc.sources.nadac;
  const stamp = `<a class="stamp" href="${home ? '#' : 'openbill.html'}" aria-label="${esc(APP_NAME)} drug price receipt, home"><span class="stamp-name">${esc(APP_NAME)}</span> <span class="stamp-sub">drug price receipt</span></a>`;
  // On the page itself the stamp is the page's one h1, and each card's title an h2: the home page's
  // heading is OpenBill, not the example drug (SITE-03, decision 97). methodology.html has its own h1.
  return `<header class="masthead">
${home ? `<h1 class="masthead-title">${stamp}</h1>` : stamp}
<p class="mono masthead-line">${esc(say('fresh.masthead', { nadac_asof: nadac.as_of_date }))}</p>
</header>`;
}

/**
 * The card before the script has drawn one. Its way out needs no script, because this may be all a
 * reader ever gets: scripts turned off or blocked, or a browser that cannot parse the bundle.
 */
function cardLoadingHtml(doc) {
  const az = esc(`${SITE_URL}drugs/`);
  return `<header class="card-head"><h2 id="card-title" class="card-title" tabindex="-1">Drug prices</h2></header>
<p class="card-loading card-loading-script">${esc(say('fresh.loading', { nadac_asof: doc.sources.nadac.as_of_date }))} Or <a href="${az}">browse every drug as a plain page</a>.</p>
<noscript><p class="card-loading">The search and the cards here need JavaScript, which is turned off. Every drug also has a plain page that needs none: <a href="${az}">browse every drug A–Z</a> on the website.</p></noscript>`;
}

// ---------------------------------------------------------------------------------------------
// buildAll

function sourceDates(doc) {
  const out = {};
  for (const [id, s] of Object.entries(doc.sources)) {
    out[id] = {
      name: s.name,
      source_url: s.source_url,
      source_file: s.source_file,
      period: s.period === undefined ? null : s.period,
      as_of_date: s.as_of_date === undefined ? null : s.as_of_date,
      retrieved_date: s.retrieved_date,
    };
  }
  return out;
}

/**
 * The doc the page carries (decision 92): data/drugs.json with part_d_totals cut to what the page
 * shows. An entry stays when a card shows it (partDTotal() of the product's rows) or the search
 * shows it for a name NADAC does not have (searchScreen()'s total for the name), and it keeps only
 * its spending record, with `outlier: true` when CMS flags the name (decision 99). Claims, beneficiaries, the per-claim and per-beneficiary averages and the
 * five years are for the static drug pages, which read data/drugs.json itself. Every other key is
 * the doc's own, in its order. A doc without the table is returned as it is.
 *
 * The rows lose medicaid_use (decision 94): its per-NDC sums are for the static pages. Instead the
 * lowest NDC of a product whose card uses Medicaid's average fill (it starts there, or it is an oral
 * solid with the fill's line) carries medicaid_fill, the fill's two summed records as
 * medicaidFillInputs() makes them from the full rows; a product that stays a placeholder although it
 * has data carries why there is no fill ({ missing, code, reason }), for its details panel. The card
 * reads these where the first card reads its rows, so nothing else is decoded for them.
 *
 * N5 (decision 95): the rows lose nadac_same_year and nadac_history.weekly too, the weekly values
 * being for the static pages' chart and table (pageTimes()). The lowest NDC of a product whose card
 * can show the same-year check carries same_year, and of one whose card has a since-January line,
 * since_january; sources.nadac_same_year gains page_blocks: true, so a product without a block
 * shows no same-year check on the page rather than a reason it does not have.
 * @param {object} doc
 * @returns {object}
 */
export function pageDoc(doc) {
  const totals = doc && doc.part_d_totals;
  if (!totals || typeof totals !== 'object' || Array.isArray(totals)) return doc;
  const keep = new Set();
  const products = groupProducts(linkRows(doc));
  const fills = pageFills(products);
  const times = pageTimes(products, doc);
  for (const p of products) {
    const t = partDTotal(p.rows, totals);
    if (t) keep.add(t.key);
  }
  const index = buildIndex(products, searchTables(doc));
  for (const name of Object.keys(doc.fda_names || {}).sort()) {
    if (!totalUnderName(totals, name)) continue;
    const screen = searchScreen(index, name);
    if (screen.total) keep.add(screen.total.key);
  }
  const out = {};
  for (const k of Object.keys(doc)) {
    if (k === 'part_d_totals') out[k] = Object.fromEntries(Object.keys(totals).filter((n) => keep.has(n)).map((n) => [n, { spending: totals[n].spending, ...(totals[n].outlier === true ? { outlier: true } : {}) }]));
    else if (k === 'rows') out[k] = doc.rows.map((r) => pageRow(r, fills.get(r.ndc), times.get(r.ndc)));
    else if (k === 'sources' && doc.sources && doc.sources.nadac_same_year) out[k] = { ...doc.sources, nadac_same_year: { ...doc.sources.nadac_same_year, page_blocks: true } };
    else out[k] = doc[k];
  }
  return out;
}

// The row keys the page leaves out: Medicaid's per-NDC sums (decision 94) and the same-year NADAC (decision 95).
const PAGE_DROPS = new Set(['medicaid_use', 'nadac_same_year']);

/**
 * A row as the page carries it: without medicaid_use, nadac_same_year and nadac_history.weekly, with
 * the product's medicaid_fill, same_year and since_january on its lowest NDC.
 */
function pageRow(r, fillBlock, timeBlock) {
  const weekly = r && r.nadac_history && typeof r.nadac_history === 'object' && 'weekly' in r.nadac_history;
  if (!r || typeof r !== 'object' || (!Object.keys(r).some((k) => PAGE_DROPS.has(k)) && !weekly && !fillBlock && !timeBlock)) return r;
  const o = {};
  for (const k of Object.keys(r)) {
    if (PAGE_DROPS.has(k)) continue;
    o[k] = k === 'nadac_history' && weekly ? Object.fromEntries(Object.entries(r.nadac_history).filter(([h]) => h !== 'weekly')) : r[k];
  }
  if (fillBlock) o.medicaid_fill = fillBlock;
  if (timeBlock && timeBlock.same_year) o.same_year = timeBlock.same_year;
  if (timeBlock && timeBlock.since_january) o.since_january = timeBlock.since_january;
  return o;
}

/**
 * NDC → { same_year?, since_january? } (decision 95), on the lowest NDC of each product that needs
 * one. same_year goes to a product whose card, at a quantity the reader set, shows the same-year
 * check (a Part D card in the forms SAME_YEAR_FORMS) or shows a negotiated price, which a later date
 * may end: sameYearNadac()'s value, effective date and NDC count, or { ndcs: 0 } when it is 'none'.
 * The page rebuilds the record from sources.nadac_same_year. since_january goes to a product with a
 * sinceJanuaryFirst() value whose NDCs all have one other NADAC today. Each holds what the page
 * cannot work out: a value, its date and how many NDCs it stands for.
 * @param {{ rows: object[] }[]} products groupProducts() of the full doc
 * @param {object} doc the full doc
 * @returns {Map<string, object>}
 */
export function pageTimes(products, doc) {
  const out = new Map();
  const sources = doc.sources;
  const bare = (x) => ({ value: x.record.value, effective_date: x.record.effective_date, ndcs: x.ndcs });
  let context = null;
  for (const p of products) {
    const rows = [...p.rows].sort((a, b) => (a.ndc < b.ndc ? -1 : a.ndc > b.ndc ? 1 : 0));
    const block = {};
    const n = rows.some((r) => r.part_d) ? sameYearNadac(rows, sources) : null;
    if (n && (!n.missing || n.code === 'none')) {
      if (!context) context = partDNameContext(linkRows(doc));
      // The largest quantity the card takes, set by the reader: never held, never under a cent.
      const form = summarizeProduct(rows, 9999, { partDContext: context, sources, set: true }).compare.form;
      if (SAME_YEAR_FORMS.has(form) || form === 'mfp') block.same_year = n.missing ? { ndcs: 0 } : bare(n);
    }
    const f = sinceJanuaryFirst(rows, sources);
    const today = new Set(rows.map((r) => r.nadac && r.nadac.value));
    if (f && today.size === 1 && !today.has(f.record.value)) block.since_january = bare(f);
    if (block.same_year || block.since_january) out.set(rows[0].ndc, block);
  }
  return out;
}

/**
 * NDC → medicaid_fill (decision 94), for each product whose card shows Medicaid's average fill (an
 * oral tablet or capsule, or a placeholder that starts at it) or says why it has none: the two summed
 * records without their reasons, or { missing, code, reason }. A product with no block reads as
 * 'no_data' on the page (medicaidFillInputs), so that code needs none.
 * @param {{ rows: object[] }[]} products groupProducts() of the full doc
 * @returns {Map<string, object>}
 */
export function pageFills(products) {
  const out = new Map();
  for (const p of products) {
    if (!p.rows.some((r) => r.medicaid_use)) continue;
    const rows = [...p.rows].sort((a, b) => (a.ndc < b.ndc ? -1 : a.ndc > b.ndc ? 1 : 0));
    const f = defaultQuantity(rows).fill;
    if (!f) continue;
    if (!f.missing) {
      const x = medicaidFillInputs(rows);
      // The two reasons say only how many NDCs were summed; the page writes them again from ndcs
      // and of (medicaidFillInputs), so they are left out here.
      const bare = (rec) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== 'reason'));
      out.set(rows[0].ndc, { units: bare(x.units), prescriptions: bare(x.prescriptions), ndcs: x.ndcs, of: x.of });
    } else if (f.code !== 'no_data') {
      out.set(rows[0].ndc, { missing: true, code: f.code, reason: f.reason });
    }
  }
  return out;
}

/**
 * Encode the packed data for the page: the JSON text of packDrugs(doc), a chunk to a line
 * (packedText, so the page can unpack the chunks that have arrived while the rest downloads),
 * compressed with deflateRaw (dynamic Huffman codes) and base64-encoded, wrapped in a small JSON
 * descriptor.
 * @param {object} doc
 * @returns {{ descriptor: object, jsonText: string }}
 */
export function encodeData(doc) {
  const jsonText = packedText(packDrugs(doc));
  const raw = Buffer.from(jsonText, 'utf8');
  const z = deflateRaw(raw);
  return {
    jsonText,
    descriptor: {
      format: 'openbill.inline/1',
      encoding: 'deflate-raw+base64',
      json_bytes: raw.length,
      sha256: crypto.createHash('sha256').update(raw).digest('hex'),
      data: Buffer.from(z).toString('base64'),
    },
  };
}

/**
 * Wrap body HTML in the shared shell (CSS, fonts, CSP from this page's own hashes).
 * @param {{ title: string, description: string, bodyHtml: string, css: string, scripts?: string[], tail?: string }} p
 */
function shell({ title, description, bodyHtml, css, script, tail = '', social = '' }) {
  const csp = cspFor(script ? [script] : [], [css]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${social ? `${social}\n` : ''}<link rel="icon" href="${esc(FAVICON)}">
<style>${css}</style>
</head>
<body>
${bodyHtml}
${tail}${script ? `<script>${script}</script>\n` : ''}</body>
</html>
`;
}

/**
 * The canonical URL and the link-preview tags (Open Graph, and Twitter's card type) of a page on
 * the website. Nothing here is fetched by the page itself, so the CSP is unchanged.
 * @param {{ title: string, description: string, url: string, image?: string }} p
 * @returns {string}
 */
export function socialMeta({ title, description, url, image = OG_IMAGE, imageAlt = OG_IMAGE_ALT }) {
  for (const [k, v] of Object.entries({ url, image })) {
    if (!/^https:\/\/[^\s"'<>]+$/.test(String(v))) throw new Error(`socialMeta: ${k} must be an absolute https:// URL, got ${JSON.stringify(v)}`);
  }
  if (!title || !description || !imageAlt) throw new Error('socialMeta needs a title, a description and image alt text');
  return [
    `<link rel="canonical" href="${esc(url)}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${esc(APP_NAME)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta property="og:image:type" content="${esc(OG_IMAGE_TYPE)}">`,
    `<meta property="og:image:width" content="${OG_WIDTH}">`,
    `<meta property="og:image:height" content="${OG_HEIGHT}">`,
    `<meta property="og:image:alt" content="${esc(imageAlt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:image" content="${esc(image)}">`,
    `<meta name="twitter:image:alt" content="${esc(imageAlt)}">`,
  ].join('\n');
}

function packText(range) {
  const a = formatMoney(range.min.value);
  const b = formatMoney(range.max.value);
  return a === b ? a : `${a} to ${b}`;
}

/**
 * The link-preview description of openbill.html (build.showcase_text), from the showcase's own
 * figures (summarizeProduct on data/drugs.json), each with its state; never a hard-coded number.
 * "ARIPIPRAZOLE 10 MG TABLET, for 30 tablets: average invoice price $3.56 (CMS NADAC, file of
 * 2026-11-04, filed); Medicare Part D gross cost, 2024 $46.50 (2024-01-01 to 2024-12-31, filed);
 * Medicare's price is not your price; compared, 13.1 times (estimated); NADAC + median Medicaid
 * fee $14.06 (estimated). Source and date on every number." A part whose figure is absent is left
 * out, and the required line with the Medicare figure.
 * @param {object} doc data/drugs.json
 * @param {{ drug: string, qty: number }} [product]
 * @returns {string}
 */
export function showcaseDescription(doc, product = DEFAULT_PRODUCT) {
  const linked = linkRows(doc);
  const rows = linked.filter((r) => r.name === product.drug);
  if (!rows.length) throw new Error(`the showcase ${JSON.stringify(product.drug)} is not in data/drugs.json`);
  // As the static pages work it out: no clock, so the negotiated price is judged on the NADAC file date.
  const s = summarizeProduct(rows, product.qty, { partDContext: partDNameContext(linked), fees: doc.medicaid_dispensing_fees, sources: doc.sources });
  if (s.pack.missing) throw new Error(`the showcase ${product.drug} has no pack total at ${product.qty}: ${s.pack.reason}`);
  const state = (range) => (range.min.state === range.max.state ? range.min.state : 'estimated');
  const ref = s.reference;
  const c = s.compare;
  const m = s.medicaid_fee;
  const parts = SLOTS['build.showcase_text'].text.split('; ');
  const out = [fillSlot(parts[0], { name: product.drug, qty_phrase: s.quantity.vars.qty_phrase, nadac_pack: packText(s.pack), nadac_asof: doc.sources.nadac.as_of_date, nadac_state: state(s.pack) })];
  if (!ref.missing && !ref.pack.missing) {
    const when = ref.range.min.period ? periodText(ref.range.min.period) : `eff. ${ref.range.min.effective_date}`;
    out.push(fillSlot(parts[1], { medicare_label: ref.label, medicare_pack: packText(ref.pack), medicare_when: when, medicare_state: state(ref.pack) }), fillSlot(parts[2], {}));
  }
  if (c.shown) out.push(fillSlot(parts[3], { multiple_words: c.words, compare_state: c.multiple.state }));
  const tail = parts[4].split('. ');
  if (!m.missing && !m.held) out.push(fillSlot(parts[4], { f4_total: packText(m) }));
  else out.push(`${out.pop()}. ${tail.slice(1).join('. ')}`);
  return out.join('; ');
}

/**
 * Build every generated file. Reads inputs; writes nothing.
 * @returns {{ files: Record<string, string>, buildId: string, modules: string[], sizes: Record<string, number> }}
 */
export function buildAll() {
  const dataText = readText('data/drugs.json');
  // data/drugs.json is stored in Git LFS. A clone without git-lfs has only the small pointer file.
  if (dataText.startsWith('version https://git-lfs.github.com/spec/')) {
    throw new Error('data/drugs.json is a Git LFS pointer, not the data. Install Git LFS (https://git-lfs.com), then run: git lfs install && git lfs pull');
  }
  const doc = JSON.parse(dataText);
  if (!doc || !Array.isArray(doc.rows) || !doc.sources || !doc.sources.nadac) throw new Error('data/drugs.json has no rows or no nadac source');
  const names = new Set(doc.rows.map((r) => r.name));
  // The default card is the showcase (decision 45): the page has no first screen without it.
  if (!names.has(DEFAULT_PRODUCT.drug)) throw new Error(`build.js names the default product ${JSON.stringify(DEFAULT_PRODUCT.drug)}, which is not in data/drugs.json. Choose a new showcase (decision 45).`);
  const tried = tryProducts(names);
  for (const r of RULES) if (!/^[a-z0-9][a-z0-9-]*$/.test(r.id)) throw new Error(`rule id ${JSON.stringify(r.id)} cannot be an anchor`);

  const buildId = computeBuildId();
  const css = fontFaces() + readText('src/app/styles.css');
  if (/<\/style/i.test(css)) throw new Error('styles.css contains "</style"');
  const { code: bundled, modules } = bundle();
  const code = pageScript(bundled);
  const { descriptor } = encodeData(pageDoc(doc));

  const buildInfo = {
    build_id: buildId,
    schema: doc.schema,
    sources: sourceDates(doc),
    default: { drug: DEFAULT_PRODUCT.drug, qty: DEFAULT_PRODUCT.qty },
    try: tried,
  };

  const tryLinks = tried.map((n) => `<li><a href="${esc(hashFor(n))}">${esc(n)}</a></li>`).join('\n');
  const template = readText('src/app/index.html');
  // The page's title and description are core's words (app.title, app.meta).
  const pageTitle = say('app.title');
  const page = fill(
    template,
    {
      CSP: esc(cspFor([code], [css], { offline: true })),
      STYLE: css,
      TITLE: esc(pageTitle),
      DESCRIPTION: esc(say('app.meta')),
      FAVICON: esc(FAVICON),
      SOCIAL: socialMeta({ title: pageTitle, description: showcaseDescription(doc), url: SITE_URL }),
      MASTHEAD: stampHtml(doc, buildId, { home: true }),
      CARD_LOADING: cardLoadingHtml(doc),
      TRY_LINKS: tryLinks,
      HOWTO: howToReadHtml(),
      FOOTER: footerHtml(doc, buildId, { home: true }),
      BUILD_JSON: jsonForScript(buildInfo),
      DATA_JSON: jsonForScript(descriptor),
      SCRIPT: code,
    },
    'src/app/index.html',
  );

  const m = renderMethodology({
    doc,
    buildId,
    build: buildInfo,
    sources: doc.sources,
    repoUrl: REPO_URL,
    appName: APP_NAME,
  });
  if (!m || typeof m.bodyHtml !== 'string' || !m.title) throw new Error('renderMethodology must return { title, description, bodyHtml }');
  const methodology = shell({
    title: m.title,
    description: m.description || '',
    social: socialMeta({ title: m.title, description: m.description || m.title, url: `${SITE_URL}methodology.html` }),
    css,
    bodyHtml: `${stampHtml(doc, buildId, { home: false })}\n<main id="main" class="doc">\n${m.bodyHtml}\n</main>\n${footerHtml(doc, buildId, { home: false })}`,
  });

  let quality = renderDataQuality(doc);
  if (typeof quality !== 'string') throw new Error('renderDataQuality must return a string');
  quality = quality.replace(/\r\n/g, '\n');
  if (!quality.endsWith('\n')) quality += '\n';

  const files = {
    'openbill.html': page,
    'methodology.html': methodology,
    'docs/DATA-QUALITY.md': quality,
  };
  for (const [rel, text] of Object.entries(files)) {
    if (/ style\s*=/i.test(text.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '')) && rel.endsWith('.html')) {
      throw new Error(`${rel} has a style= attribute, which the CSP blocks`);
    }
  }
  const sizes = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.byteLength(v, 'utf8')]));
  if (sizes['openbill.html'] >= SIZE_LIMIT) {
    throw new Error(`openbill.html is ${sizes['openbill.html']} bytes, over the ${SIZE_LIMIT}-byte budget`);
  }
  return { files, buildId, modules, sizes };
}

// ---------------------------------------------------------------------------------------------
// CLI

function mb(n) {
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function main(argv) {
  const check = argv.includes('--check');
  const { files, buildId, sizes } = buildAll();
  const stale = [];
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(ROOT, rel);
    const current = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (current === text) continue;
    if (check) stale.push(rel);
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text, 'utf8');
    }
  }
  for (const [rel, n] of Object.entries(sizes)) {
    const warn = rel === 'openbill.html' && n > SIZE_WARN ? `  WARNING: over ${mb(SIZE_WARN)}` : '';
    console.log(`${rel.padEnd(22)} ${String(n).padStart(9)} bytes  ${mb(n)}${warn}`);
  }
  console.log(`build ${buildId}`);
  if (check) {
    if (stale.length) {
      console.error(`Out of date (run node build.js): ${stale.join(', ')}`);
      return 1;
    }
    console.log('All generated files are up to date.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
