// A strict reader for the part of YAML this repository's workflows are written in (decision 98), so
// the tests can check a workflow's structure, not only its text. No YAML package is installed, and
// none is added for this. It reads block mappings and sequences, plain, single- and double-quoted
// scalars, flow sequences ([a, b]), literal (|, |-, |+) and folded (>, >-) block scalars, and
// comments. Anything else, such as anchors, tags, flow mappings with content, a multi-line plain
// scalar or a tab in the indentation, throws with its line number, so a workflow that needs more is
// noticed rather than misread. Values are typed as YAML 1.2's core schema types them (true, false,
// null, integers); so "on" is a key, as GitHub reads it. Checked against PyYAML on every workflow
// on 2026-12-09 (decision 98).

const KEY = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:[ ]+(.*))?$/;

/**
 * @param {string} text
 * @returns {unknown}
 */
export function parseYaml(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  const fail = (why, at = i) => {
    throw new Error(`yaml line ${at + 1}: ${why}: ${JSON.stringify(lines[at] ?? '')}`);
  };
  const indentOf = (l) => l.length - l.trimStart().length;
  const insignificant = (l) => /^\s*(#.*)?$/.test(l);
  const skip = () => {
    while (i < lines.length && insignificant(lines[i])) i += 1;
  };
  for (const [n, l] of lines.entries()) if (/^\s*\t/.test(l)) fail('a tab in the indentation', n);

  function block(min) {
    skip();
    if (i >= lines.length || indentOf(lines[i]) < min) return null;
    const ind = indentOf(lines[i]);
    const body = lines[i].slice(ind);
    return body === '-' || body.startsWith('- ') ? sequence(ind) : mapping(ind);
  }

  function mapping(ind) {
    const out = {};
    for (;;) {
      skip();
      if (i >= lines.length) return out;
      const li = indentOf(lines[i]);
      if (li < ind) return out;
      if (li > ind) fail('more indented than its mapping');
      const body = lines[i].slice(ind);
      if (body === '-' || body.startsWith('- ')) fail('a sequence item where a mapping key belongs');
      const m = KEY.exec(body);
      if (!m) fail('not a "key: value" line');
      const [, key, rest] = m;
      if (Object.hasOwn(out, key)) fail(`the key ${key} twice`);
      out[key] = value(rest, ind);
    }
  }

  function sequence(ind) {
    const out = [];
    for (;;) {
      skip();
      if (i >= lines.length) return out;
      const li = indentOf(lines[i]);
      if (li < ind) return out;
      if (li > ind) fail('more indented than its sequence');
      const body = lines[i].slice(ind);
      if (!(body === '-' || body.startsWith('- '))) return out;
      const rest = body === '-' ? '' : body.slice(2);
      if (rest.trim() === '' || /^\s*#/.test(rest)) {
        i += 1;
        out.push(block(ind + 1));
      } else if (KEY.test(rest.trimEnd()) && !/^["'[{]/.test(rest)) {
        // "- key: value": a mapping whose keys line up two columns in.
        lines[i] = `${' '.repeat(ind + 2)}${rest}`;
        out.push(mapping(ind + 2));
      } else {
        i += 1;
        out.push(scalar(rest, i - 1));
        noContinuation(ind);
      }
    }
  }

  // The value after "key:", on its line or in the block under it.
  function value(rest, ind) {
    const at = i;
    i += 1;
    const r = rest === undefined ? '' : rest;
    if (r.trim() === '' || /^#/.test(r.trim())) return block(ind + 1);
    const header = /^([|>])([+-]?)\s*(?:#.*)?$/.exec(r.trim());
    if (header) return blockScalar(header[1], header[2], ind);
    const v = scalar(r, at);
    noContinuation(ind);
    return v;
  }

  // A plain scalar may not go on to the next line here: that would be read wrongly, so it throws.
  function noContinuation(ind) {
    skip();
    if (i < lines.length && indentOf(lines[i]) > ind && !/^\s*- /.test(lines[i])) fail('a value that goes on to the next line (multi-line plain scalars are not read)');
  }

  function blockScalar(style, chomp, ind) {
    const raw = [];
    while (i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > ind)) {
      raw.push(lines[i]);
      i += 1;
    }
    // Trailing blank lines belong to chomping, not to the next key.
    let end = raw.length;
    while (end > 0 && raw[end - 1].trim() === '') end -= 1;
    const content = raw.slice(0, end);
    i -= raw.length - end;
    if (!content.length) return '';
    const at = indentOf(content.find((l) => l.trim() !== ''));
    const body = content.map((l) => (l.trim() === '' ? '' : l.slice(at)));
    let text;
    if (style === '|') text = body.join('\n');
    else {
      if (body.some((l) => /^\s/.test(l))) fail('a more-indented line in a folded scalar');
      text = body.reduce((acc, l, k) => (k === 0 ? l : l === '' ? `${acc}\n` : acc.endsWith('\n') || acc === '' ? acc + l : `${acc} ${l}`), '');
    }
    if (chomp === '-') return text;
    if (chomp === '+') return `${text}\n${'\n'.repeat(raw.length - end)}`;
    return `${text}\n`;
  }

  function scalar(raw, at) {
    const s = raw.trim();
    if (s.startsWith('"')) return quoted(s, '"', at);
    if (s.startsWith("'")) return quoted(s, "'", at);
    if (s.startsWith('[')) return flowSequence(s, at);
    if (s === '{}') return {};
    if (/^[{&*!%@`|>]/.test(s)) fail('a YAML feature this reader does not take', at);
    const plain = s.replace(/\s+#.*$/, '');
    if (/:\s|:$/.test(plain)) fail('": " inside a plain value', at);
    return typed(plain);
  }

  function typed(plain) {
    if (plain === 'true') return true;
    if (plain === 'false') return false;
    if (plain === 'null' || plain === '~' || plain === '') return null;
    if (/^-?(0|[1-9]\d*)$/.test(plain)) return Number(plain);
    return plain;
  }

  function quoted(s, q, at) {
    let out = '';
    let k = 1;
    for (; k < s.length; k += 1) {
      const c = s[k];
      if (q === "'" && c === "'") {
        if (s[k + 1] === "'") {
          out += "'";
          k += 1;
          continue;
        }
        break;
      }
      if (q === '"' && c === '\\') {
        const e = s[k + 1];
        const map = { '"': '"', '\\': '\\', n: '\n', t: '\t', '/': '/' };
        if (!(e in map)) fail(`the escape \\${e}`, at);
        out += map[e];
        k += 1;
        continue;
      }
      if (q === '"' && c === '"') break;
      out += c;
    }
    if (k >= s.length) fail('a quoted value that does not end', at);
    const after = s.slice(k + 1).trim();
    if (after !== '' && !after.startsWith('#')) fail('text after a quoted value', at);
    return out;
  }

  function flowSequence(s, at) {
    const inner = /^\[(.*)\]\s*(?:#.*)?$/.exec(s);
    if (!inner) fail('a flow sequence that does not end on its line', at);
    const parts = [];
    let cur = '';
    let q = null;
    for (const c of inner[1]) {
      if (q) {
        cur += c;
        if (c === q) q = null;
      } else if (c === '"' || c === "'") {
        q = c;
        cur += c;
      } else if (c === ',') {
        parts.push(cur);
        cur = '';
      } else if (c === '[' || c === '{') fail('a nested flow collection', at);
      else cur += c;
    }
    if (cur.trim() !== '' || parts.length) parts.push(cur);
    return parts.map((p) => {
      const t = p.trim();
      if (t === '') fail('an empty item in a flow sequence', at);
      return t.startsWith('"') || t.startsWith("'") ? quoted(t, t[0], at) : typed(t);
    });
  }

  const doc = block(0);
  skip();
  if (i < lines.length) fail('text after the document');
  return doc;
}
