import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ISSUE_TEMPLATES, ISSUE_URL_MAX, issueUrl } from '../src/core/report.js';
import { REPO_URL } from '../src/core/config.js';

const query = (url) => new URL(url).searchParams;

test('issue templates carry the contract field ids', () => {
  assert.deepEqual([...ISSUE_TEMPLATES['wrong-price.yml']], ['product', 'ndc', 'figure', 'shown_value', 'source_file', 'what_is_wrong', 'evidence', 'build_id']);
  assert.deepEqual([...ISSUE_TEMPLATES['missing-drug.yml']], ['drug_name', 'ndc', 'where_seen', 'notes']);
  assert.deepEqual([...ISSUE_TEMPLATES['bug.yml']], ['what_happened', 'steps', 'device', 'build_id']);
  assert.equal(ISSUE_URL_MAX, 5000); // GitHub errors between 6,000 and 7,000 characters (decision 55)
});

test('issueUrl builds a prefilled issue-form URL', () => {
  const url = issueUrl({
    template: 'wrong-price.yml',
    title: 'Wrong price: METFORMIN HCL 500 MG TABLET',
    fields: { product: 'METFORMIN HCL 500 MG TABLET', ndc: '00378-7185-05', shown_value: '$0.01451 per EA', build_id: 'abc123' },
  });
  assert.equal(
    url,
    `${REPO_URL}/issues/new?template=wrong-price.yml&title=Wrong%20price%3A%20METFORMIN%20HCL%20500%20MG%20TABLET&product=METFORMIN%20HCL%20500%20MG%20TABLET&ndc=00378-7185-05&shown_value=%240.01451%20per%20EA&build_id=abc123`,
  );
});

test('issueUrl encodes every value; fields in form order; empty values left out; labels', () => {
  const tricky = 'a&b=c#d?e/f +g\n"h" <i> 4.9× 💊';
  const url = issueUrl({
    template: 'bug.yml',
    title: tricky,
    labels: ['bug', 'needs triage'],
    fields: { device: 'Pixel 7, Chrome', what_happened: tricky, steps: '', build_id: null },
  });
  const q = query(url);
  assert.equal(q.get('title'), tricky);
  assert.equal(q.get('what_happened'), tricky);
  assert.equal(q.get('labels'), 'bug,needs triage');
  assert.equal(q.get('steps'), null);
  assert.equal(q.get('build_id'), null);
  assert.deepEqual([...q.keys()], ['template', 'title', 'labels', 'what_happened', 'device']);
  assert.doesNotMatch(url.split('?')[1], /[ #\n"<>]/);
  assert.equal(issueUrl({ template: 'missing-drug.yml' }), `${REPO_URL}/issues/new?template=missing-drug.yml`);
  assert.equal(query(issueUrl({ template: 'missing-drug.yml', fields: { notes: 0 } })).get('notes'), '0');
});

test('issueUrl rejects unknown templates and field ids', () => {
  assert.throws(() => issueUrl({ template: 'nope.yml' }), /unknown issue template/);
  assert.throws(() => issueUrl({ template: 'bug.yml', fields: { product: 'x' } }), /has no field "product"/);
  assert.throws(() => issueUrl(), /unknown issue template/);
});

test('issueUrl keeps URLs under ISSUE_URL_MAX characters by cutting the longest fields with "…"', () => {
  const evidence = 'E'.repeat(20000);
  const what = 'W'.repeat(2000);
  const url = issueUrl({ template: 'wrong-price.yml', title: 'T', fields: { product: 'P', evidence, what_is_wrong: what } });
  assert.ok(url.length <= ISSUE_URL_MAX, `${url.length}`);
  assert.ok(url.length > ISSUE_URL_MAX - 20, 'uses the room it has');
  const q = query(url);
  assert.equal(q.get('product'), 'P');
  assert.equal(q.get('title'), 'T');
  assert.ok(q.get('evidence').endsWith('…'));
  assert.ok(/^E+…$/.test(q.get('evidence')));
  assert.equal(q.get('what_is_wrong'), what, 'the shorter field fits without cutting');
});

test('issueUrl truncation: several long fields, multi-byte text, lone surrogates', () => {
  const pills = '💊'.repeat(3000); // each encodes to 12 characters
  const url = issueUrl({ template: 'bug.yml', title: 'x'.repeat(5000), fields: { what_happened: pills, steps: 'é'.repeat(4000), device: 'phone' } });
  assert.ok(url.length <= ISSUE_URL_MAX, `${url.length}`);
  const q = query(url); // decodes: proves no surrogate pair was split
  assert.ok(q.get('what_happened').endsWith('…'));
  assert.ok([...q.get('what_happened').slice(0, -1)].every((c) => c === '💊'));
  assert.equal(q.get('device'), 'phone');
  const lone = issueUrl({ template: 'bug.yml', fields: { what_happened: 'a\ud800b' } });
  assert.equal(query(lone).get('what_happened'), 'a�b');
  // Decision 53: the form without a lookbehind treats every case as the old one did.
  for (const [input, output] of [
    ['\ud83d\ude00', '\ud83d\ude00'],
    ['\ude00', '�'],
    ['\ud83d', '�'],
    ['\ude00\ud83d', '��'],
    ['\ud83d\ud83d\ude00', '�\ud83d\ude00'],
    ['\ud83d\ude00\ude00', '\ud83d\ude00�'],
    ['a\ud83d\ude00b\ude00c\ud83dd', 'a\ud83d\ude00b�c�d'],
    ['plain é', 'plain é'],
  ]) {
    assert.equal(query(issueUrl({ template: 'bug.yml', fields: { what_happened: input } })).get('what_happened'), output, JSON.stringify(input));
  }
});

// Review regressions: the longest field was cut all the way down to "…" while shorter long
// fields were kept whole; and template names inherited from Object.prototype crashed with a
// TypeError instead of the "unknown issue template" error.
test('issueUrl cuts long values to one common length instead of wiping the longest', () => {
  const url = issueUrl({
    template: 'wrong-price.yml',
    title: 'T'.repeat(9000),
    fields: { evidence: '💊'.repeat(5000), what_is_wrong: 'w'.repeat(3000), product: 'p' },
  });
  assert.ok(url.length <= ISSUE_URL_MAX, `${url.length}`);
  assert.ok(url.length > ISSUE_URL_MAX - 30, 'uses the room it has');
  const q = query(url);
  assert.equal(q.get('product'), 'p');
  assert.ok(q.get('evidence').length > 100, 'the longest field keeps a fair share');
  assert.ok([...q.get('evidence').slice(0, -1)].every((c) => c === '💊'));
  assert.ok(q.get('title').endsWith('…'));
  assert.ok(q.get('what_is_wrong').endsWith('…'));
  const enc = (k) => encodeURIComponent(q.get(k)).length;
  assert.ok(Math.abs(enc('title') - enc('what_is_wrong')) <= 12, `${enc('title')} vs ${enc('what_is_wrong')}`);
  for (const t of ['toString', '__proto__', 'constructor', 'hasOwnProperty']) {
    assert.throws(() => issueUrl({ template: t }), /unknown issue template/, t);
  }
});

// The issue templates are reader-facing (stage 2 house rules): no banned phrase, and the figure
// field names the card's stage 2 labels. wrong-price.yml said "what pharmacies pay".
test('issue templates: no banned phrase, and the stage 2 labels for the figure', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  // The stage 2 brief's list, as tests/words.test.js and tests/site.test.js hold it.
  const BANNED = ['pharmacies pay', 'what pharmacies pay', 'pharmacy pays', 'part d paid', 'medicare paid', 'medicare pays', 'cost-plus', 'cost plus', '$5.00 fee', "this week's", 'typical cash price', 'goodrx'];
  const { say } = await import('../src/core/words.js');
  const dir = new URL('../.github/ISSUE_TEMPLATE/', import.meta.url);
  const norm = (s) => s.toLowerCase().replace(/[‘’]/g, "'");
  const files = readdirSync(dir).filter((f) => f.endsWith('.yml'));
  assert.ok(files.includes('wrong-price.yml'));
  for (const f of files) {
    const text = norm(readFileSync(new URL(f, dir), 'utf8'));
    assert.deepEqual(BANNED.filter((b) => text.includes(b)), [], f);
  }
  const wrong = readFileSync(new URL('wrong-price.yml', dir), 'utf8');
  const figure = /id: figure\n[\s\S]*?description: (.+)/.exec(wrong)[1];
  for (const label of [say('label.nadac'), say('label.compare'), say('label.f4')]) assert.ok(norm(figure).includes(norm(label)), `${label} in: ${figure}`);
  assert.doesNotMatch(figure, /reference price|the spread/i);
});

// W21 and SITE-13 (decision 97): every form says, before anything is typed, that what is written is
// public; question.yml is the form the press kit sends questions and interview requests to, since
// blank issues are off. No form asks for an email address or a phone number.
test('issue forms: each says it is public; a question form exists; none asks for contact details', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../.github/ISSUE_TEMPLATE/', import.meta.url);
  const forms = readdirSync(dir).filter((f) => f.endsWith('.yml') && f !== 'config.yml').sort();
  assert.deepEqual(forms, ['bug.yml', 'missing-drug.yml', 'question.yml', 'wrong-price.yml']);
  for (const f of forms) {
    const text = readFileSync(new URL(f, dir), 'utf8');
    assert.match(text, /Issues are public: anyone can read what you write here/, f);
    assert.doesNotMatch(text, /\bid: (email|phone|contact)\b/i, `${f}: no field for contact details`);
  }
  const q = readFileSync(new URL('question.yml', dir), 'utf8');
  assert.match(q, /needs a free GitHub account/);
  assert.deepEqual([...q.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1]), ['kind', 'question', 'deadline']);
  assert.match(readFileSync(new URL('config.yml', dir), 'utf8'), /^blank_issues_enabled: false$/m, 'blank issues stay off: the forms are the way in');
});
