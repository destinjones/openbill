// CITATION.cff (GitHub's "Cite this repository", Zenodo) and .zenodo.json (Zenodo's record for
// each GitHub release) must agree with each other and with package.json, or a release archives
// metadata that says something else. CITATION.cff is YAML; only the few fields checked here are read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const cff = read('CITATION.cff');
const zenodo = JSON.parse(read('.zenodo.json'));
const field = (name) => {
  const m = cff.match(new RegExp('^' + name + ':\\s*"?([^"\\n]+)"?\\s*$', 'm'));
  return m ? m[1] : null;
};

test('CITATION.cff and .zenodo.json carry the package.json version', () => {
  assert.equal(field('version'), pkg.version);
  assert.equal(zenodo.version, pkg.version);
});

test('CITATION.cff and .zenodo.json name the same title, licence and authors', () => {
  assert.equal(field('title'), zenodo.title);
  assert.equal(field('license'), zenodo.license);
  assert.equal(field('license'), pkg.license);
  const given = [...cff.matchAll(/given-names:\s*"([^"]+)"/g)].map((m) => m[1]);
  const family = [...cff.matchAll(/family-names:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(given.length > 0 && given.length === family.length, 'every CITATION.cff author has given and family names');
  assert.deepEqual(zenodo.creators.map((c) => c.name), family.map((f, i) => `${f}, ${given[i]}`));
});

test('no placeholder is left in the citation files', () => {
  assert.doesNotMatch(cff + JSON.stringify(zenodo), /__[A-Z]+__/);
});

test('CITATION.cff points at the repository package.json names', () => {
  assert.equal(field('repository-code'), pkg.repository.url);
});

// Stage 2 review F-G: the archive metadata kept the stage 1 words that stage 2 retired from every
// reader-facing text. .zenodo.json's description is the zenodo.description slot, CITATION.cff's
// abstract is the same text without its markup, and neither uses a retired phrase.
const RETIRED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
const retiredIn = (s) => RETIRED.filter((p) => s.toLowerCase().replace(/[‘’]/g, "'").includes(p));

test('.zenodo.json and CITATION.cff say what the zenodo.description slot says, with no retired phrase', async () => {
  const { say, NOT_YOUR_PRICE } = await import('../src/core/words.js');
  const slot = say('zenodo.description');
  assert.equal(zenodo.description, slot);
  const abstract = cff.match(/^abstract: >-\n((?: {2}.*\n)+)/m)[1].split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
  const paras = [...slot.matchAll(/<p>(.*?)<\/p>/g)].map((m) => m[1]);
  assert.equal(abstract, paras.slice(0, 2).join(' '));
  assert.ok(abstract.includes(NOT_YOUR_PRICE));
  assert.deepEqual(retiredIn(cff), []);
  assert.deepEqual(retiredIn(JSON.stringify(zenodo)), []);
});

// N8 (decision 87): "Use this number" cites OpenBill from src/core/config.js CITATION, which the
// page carries; CITATION.cff stays the source, so the two must say the same.
test('config.js CITATION says what CITATION.cff says: title, authors, version, release date and DOI', async () => {
  const { CITATION } = await import('../src/core/config.js');
  assert.equal(CITATION.title, field('title'));
  assert.equal(CITATION.version, field('version'));
  assert.equal(CITATION.released, field('date-released'));
  assert.equal(CITATION.doi, field('doi'));
  const given = [...cff.matchAll(/given-names:\s*"([^"]+)"/g)].map((m) => m[1]);
  const family = [...cff.matchAll(/family-names:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(CITATION.authors.map((a) => [a.given, a.family]), given.map((g, i) => [g, family[i]]));
  assert.ok(Object.isFrozen(CITATION) && CITATION.authors.every((a) => Object.isFrozen(a)));
});
