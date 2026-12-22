// What the repository's automation and SECURITY.md promise, checked by reading them: nothing here
// runs a workflow, and there is no YAML parser, so these are text checks on files this repository
// writes by hand (decision 55). The one exception is the deploy gate's shell script, which is run
// here with git stubbed, because what it does on a failed answer is not visible in its text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

import { SITE_CSP } from '../src/build/drugpage.js';
import { cspFor } from '../build.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const WORKFLOWS = readdirSync(join(ROOT, '.github', 'workflows')).filter((f) => f.endsWith('.yml'));
const ci = read('.github/workflows/ci.yml');
const pages = read('.github/workflows/pages.yml');

/** The text of a top-level job: from its key to the next two-space key. */
function job(workflow, name) {
  const m = new RegExp(`^  ${name}:\\n[\\s\\S]*?(?=^  [a-z-]+:\\n|(?![\\s\\S]))`, 'm').exec(workflow);
  assert.ok(m, `job ${name}`);
  return m[0];
}

test('every Action is pinned to a full commit SHA, with its version in a comment', () => {
  let seen = 0;
  for (const f of WORKFLOWS) {
    for (const [line] of read(`.github/workflows/${f}`).matchAll(/^\s*(?:- )?uses:.*$/gm)) {
      seen += 1;
      assert.match(line, /uses: [\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/, `${f}: ${line.trim()}`);
    }
  }
  assert.ok(seen >= 10, `${seen} uses: lines`);
});

test('dependabot watches the Actions and npm, monthly and grouped', () => {
  const d = read('.github/dependabot.yml');
  for (const e of ['github-actions', 'npm']) assert.match(d, new RegExp(`package-ecosystem: ${e}\\n\\s+directory: /\\n\\s+schedule:\\n\\s+interval: monthly\\n\\s+groups:`), e);
});

test('the required checks keep their names, and links does not depend on an outside site', () => {
  assert.match(ci, /^name: CI$/m);
  for (const name of ['test', 'links']) assert.doesNotMatch(job(ci, name), /^    name:/m, `the ${name} job's check is named ${name}`);
  const links = job(ci, 'links');
  assert.doesNotMatch(links, /continue-on-error/);
  assert.doesNotMatch(links, /OPENBILL_CHECK_EXTERNAL/);
  assert.match(links, /OPENBILL_SITE_DIR:/);
  const external = read('.github/workflows/external-links.yml');
  assert.match(external, /schedule:/);
  assert.match(external, /workflow_dispatch:/);
  assert.match(external, /OPENBILL_CHECK_EXTERNAL: "1"/);
  assert.doesNotMatch(external, /^  (test|links):$/m, 'not a job a required check could match');
});

test('CI runs once per pull request commit, and cancels only pull request runs', () => {
  assert.match(ci, /^on:\n  push:\n    branches: \[main\]\n  pull_request:\n  workflow_dispatch:\n/m);
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  assert.match(job(ci, 'test'), /timeout 180 npm ci \|\| \{.*timeout 180 npm ci; \}/);
});

test('the site deploys only what CI passed on a push to main of this repository', () => {
  assert.match(pages, /^on:\n  workflow_run:\n    workflows: \[CI\]\n    types: \[completed\]\n    branches: \[main\]\n  workflow_dispatch:\n/m);
  const gate = job(pages, 'gate');
  for (const needed of ["conclusion == 'success'", "event == 'push'", 'head_repository.full_name == github.repository']) assert.ok(gate.includes(needed), needed);
  const build = job(pages, 'build');
  assert.match(build, /needs: gate\n\s+if: needs\.gate\.outputs\.deploy == 'true'/);
  assert.match(build, /ref: \$\{\{ needs\.gate\.outputs\.sha \}\}/);
  assert.match(build, /run: node --test/, 'the deploy keeps its own test step');
  const deploy = job(pages, 'deploy');
  assert.match(deploy, /needs: build/);
  assert.match(deploy, /pages: write\n\s+id-token: write/);
  for (const other of ['gate', 'build']) assert.doesNotMatch(job(pages, other), /pages: write|id-token: write/, `${other} holds no write scope`);
});

/** A workflow's text without its comment lines, so a rule cannot be met by a comment. */
const code = (text) => text.replace(/^\s*#.*\n/gm, '');
const external = read('.github/workflows/external-links.yml');

/** The script of the first `run: |` step in some text, as the runner is given it. */
function runBlock(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s+run: \|$/.test(l));
  assert.ok(start >= 0, 'a run: | step');
  const indent = lines[start].search(/\S/) + 2;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() !== '' && l.search(/\S/) < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

const bash = spawnSync('bash', ['-c', 'echo ok'], { encoding: 'utf8' });
const NO_BASH = bash.status === 0 && bash.stdout.trim() === 'ok' ? false : 'no bash here; CI runs this on Linux';

/** The gate step, run as the runner runs it (bash -e), with `git ls-remote` answering `answer`. */
function runGate({ tested = '', dispatched = 'cccc', answer }) {
  const dir = mkdtempSync(join(tmpdir(), 'openbill-gate-'));
  const output = join(dir, 'output');
  writeFileSync(output, '');
  writeFileSync(join(dir, 'gate.sh'), `git() { ${answer}; }\n${runBlock(job(pages, 'gate'))}`);
  const r = spawnSync('bash', ['-e', 'gate.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, TESTED: tested, DISPATCHED: dispatched, REPOSITORY: 'owner/repo', GITHUB_OUTPUT: 'output' } });
  const out = Object.fromEntries(
    readFileSync(output, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('=')),
  );
  return { status: r.status, stderr: r.stderr, out };
}

const mainAt = (sha) => `printf '%s\\trefs/heads/main\\n' ${sha}`;

// R03: `main=$(git ls-remote … | cut -f1)` took cut's exit status, so a failed answer read as "main
// has moved on": no deploy, and a green run that nothing would follow.
test('the deploy gate stops, red, when it cannot learn which commit main is at', { skip: NO_BASH }, () => {
  for (const [label, answer] of [
    ['git fails', 'echo "fatal: unable to access" >&2; return 128'],
    ['git answers nothing', 'return 0'],
  ]) {
    const r = runGate({ tested: 'aaaa', answer });
    assert.notEqual(r.status, 0, label);
    assert.equal(r.out.deploy, undefined, label);
  }
});

// R07, WF09: older code must never go back on the site.
test('the deploy gate deploys the commit main is at, never an older one, and a dispatch as asked', { skip: NO_BASH }, () => {
  let r = runGate({ tested: 'aaaa', answer: mainAt('aaaa') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out, { sha: 'aaaa', deploy: 'true' });
  r = runGate({ tested: 'aaaa', answer: mainAt('bbbb') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out, { sha: 'aaaa', deploy: 'false' });
  assert.match(r.stderr, /main is now at bbbb;/);
  r = runGate({ answer: mainAt('bbbb') });
  assert.deepEqual(r.out, { sha: 'cccc', deploy: 'true' });
});

// R07: the rules below are each stated in a comment of the workflow they are about.
test('every workflow starts from read-only permissions; only the deploy job writes to Pages', () => {
  for (const f of WORKFLOWS) {
    assert.deepEqual(code(read(`.github/workflows/${f}`)).match(/^permissions:.*(?:\n {2}\S.*)*/gm), ['permissions:\n  contents: read'], f);
  }
  assert.match(job(code(pages), 'build'), /\n {4}permissions:\n {6}contents: read\n {6}pages: read\n {4}\S/);
});

test('no required job and no deploy step may fail quietly or run after a failure', () => {
  for (const [f, text] of [
    ['ci.yml', ci],
    ['pages.yml', pages],
    ['external-links.yml', external],
  ]) {
    assert.doesNotMatch(code(text), /continue-on-error|always\(\)/, f);
  }
  const deploy = job(code(pages), 'deploy');
  assert.match(deploy, /\n {4}needs: build\n {4}if: needs\.build\.result == 'success'\n/);
  // Its branch policy is what stops a dispatch from another branch deploying.
  assert.match(deploy, /\n {4}environment:\n {6}name: github-pages\n/);
  // A deployment that has started finishes.
  assert.match(code(pages), /^concurrency:\n {2}group: pages\n {2}cancel-in-progress: false\n/m);
});

test('CI runs every check the deploy relies on, in all three browsers', () => {
  const t = job(code(ci), 'test');
  for (const step of ['node build.js --check', 'node --test', 'node tools/site.mjs --out "$RUNNER_TEMP/openbill-site" --no-og', 'npx playwright install --with-deps chromium firefox webkit', 'npx playwright test']) {
    assert.ok(t.includes(`\n        run: ${step}\n`), step);
  }
});

test('every checkout leaves no credential behind, and the deploy checks out the full history', () => {
  // Each step, from its "- " to the next.
  const checkouts = (text) => code(text).split(/\n(?=\s+- )/).filter((s) => /uses: actions\/checkout@/.test(s));
  for (const f of WORKFLOWS) {
    const found = checkouts(read(`.github/workflows/${f}`));
    assert.ok(found.length > 0, f);
    for (const s of found) assert.match(s, /\n\s+persist-credentials: false$/m, f);
  }
  // The sitemap's dates come from the history; a shallow clone would date every page today.
  const [deployCheckout] = checkouts(job(pages, 'build'));
  assert.match(deployCheckout, /\n\s+fetch-depth: 0$/m);
});

test('one Action is pinned to one commit, under one version, in every workflow', () => {
  const pins = new Map();
  for (const f of WORKFLOWS) {
    for (const [, action, sha, version] of read(`.github/workflows/${f}`).matchAll(/uses: ([\w./-]+)@([0-9a-f]{40}) # (v[\d.]+)$/gm)) {
      assert.doesNotMatch(sha, /^0+$/, `${f}: ${action}`);
      if (!pins.has(action)) pins.set(action, `${sha} ${version}`);
      assert.equal(`${sha} ${version}`, pins.get(action), `${f}: ${action}`);
    }
  }
  assert.ok(pins.size >= 5, `${pins.size} Actions`);
});

// The page registers sw.js and names manifest.webmanifest on the website (decision 90): a site
// without them would leave it asking for files that are not there.
test('the deploy refuses a site without the page’s offline helper or its manifest', () => {
  const build = job(pages, 'build');
  assert.match(build, /for f in sw\.js manifest\.webmanifest; do\n\s+test -s "_site\/\$\{f\}" \|\| \{ echo "[^"]*" >&2; exit 1; \}\n\s+done\n/);
});

test('the deploy refuses a site over the 900 MB guard', () => {
  const build = job(pages, 'build');
  assert.match(build, /bytes=\$\(du -sb _site \| cut -f1\)/);
  assert.match(build, /limit=900000000\n/);
  assert.match(build, /if \[ "\$\{bytes\}" -gt "\$\{limit\}" \]; then[\s\S]*?exit 1/);
});

test('SECURITY.md states the CSP of both kinds of page, as the builders write them', () => {
  const doc = read('SECURITY.md').replace(/\s+/g, ' ');
  assert.ok(doc.includes(`\`${SITE_CSP}\``), 'the static pages: SITE_CSP, exactly');
  // openbill.html with the website's own worker and manifest (decision 90); methodology.html without.
  const app = cspFor(['script'], ['style'], { offline: true }).replace(/'sha256-[^']*'/g, "'sha256-…'");
  assert.ok(doc.includes(`\`${app}\``), `the app page: ${app}`);
  const method = cspFor([], ['style']).replace(/'sha256-[^']*'/g, "'sha256-…'");
  assert.ok(doc.includes(`\`${method}\``), `methodology.html: ${method}`);
  assert.match(cspFor([], ['style']), /script-src 'none'/);
  assert.ok(doc.includes("`script-src 'none'` on `methodology.html`"));
  assert.doesNotMatch(doc, /Every generated page carries a CSP meta tag built from/, 'the sentence that was false for the static pages');
  assert.doesNotMatch(doc, /The workflow runs with read-only repository permissions/, 'and the one that was false for the deploy job');
  assert.match(doc, /Only the deploy job holds `pages: write` and `id-token: write`/);
});

// ---------------------------------------------------------------- the weekly refresh (decision 98)

import { parseYaml } from './yaml.js';

const refreshText = read('.github/workflows/refresh.yml');
const refresh = parseYaml(refreshText);
const steps = (jobName) => refresh.jobs[jobName].steps;
const stepNamed = (jobName, name) => {
  const s = steps(jobName).find((x) => x.name === name);
  assert.ok(s, `${jobName}: a step named ${name}`);
  return s;
};
// The files a refresh changes, and the only ones it commits.
const REFRESHED = ['data/drugs.json', 'tests/spotchecks.json', 'openbill.html', 'methodology.html', 'docs/DATA-QUALITY.md'];

test('every workflow is read by the YAML reader the refresh checks use', () => {
  for (const f of WORKFLOWS) {
    const w = parseYaml(read(`.github/workflows/${f}`));
    assert.equal(typeof w.name, 'string', f);
    assert.ok(w.on && typeof w.on === 'object', `${f}: on`);
    assert.deepEqual(w.permissions, { contents: 'read' }, f);
    for (const [name, j] of Object.entries(w.jobs)) assert.ok(Array.isArray(j.steps) && j.steps.length > 0, `${f}: ${name} has steps`);
  }
  // CI can be started on a branch by hand, or by the refresh.
  assert.ok('workflow_dispatch' in parseYaml(ci).on);
});

test('the refresh runs weekly, the day after CMS posts the NADAC file, and by hand; two never overlap', () => {
  assert.equal(refresh.name, 'Refresh data');
  assert.deepEqual(Object.keys(refresh.on), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(refresh.on.schedule, [{ cron: '17 15 * * 3' }]);
  const [minute, hour, dom, month, dow] = refresh.on.schedule[0].cron.split(' ');
  assert.deepEqual([dom, month, dow], ['*', '*', '3'], 'every Wednesday');
  assert.ok(Number(hour) * 60 + Number(minute) > 0, 'after midnight UTC on Wednesday: past the latest posting seen, Tuesday 22:02 UTC');
  assert.equal(refresh.on.workflow_dispatch, null);
  assert.deepEqual(refresh.concurrency, { group: 'refresh', 'cancel-in-progress': false });
  assert.equal(refresh.jobs.refresh.if, "github.ref == 'refs/heads/main'", 'only from main');
});

test('the refresh: least privilege for each job; only push writes contents, only propose opens and dispatches', () => {
  assert.deepEqual(refresh.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(refresh.jobs), ['refresh', 'push', 'propose']);
  assert.deepEqual(refresh.jobs.refresh.permissions, { contents: 'read' });
  assert.deepEqual(refresh.jobs.push.permissions, { contents: 'write' });
  assert.deepEqual(refresh.jobs.propose.permissions, { contents: 'read', 'pull-requests': 'write', issues: 'write', actions: 'write' });
  assert.equal(refresh.jobs.push.needs, 'refresh');
  assert.equal(refresh.jobs.push.if, "needs.refresh.outputs.changed == 'true'");
  assert.deepEqual(refresh.jobs.propose.needs, ['refresh', 'push']);
  // A branch an earlier run pushed gets to propose too: it asks GitHub for the pull request (decision 99).
  assert.equal(refresh.jobs.propose.if, "needs.refresh.outputs.changed == 'true'");
  assert.equal(stepNamed('propose', 'Run CI on the branch').if, "needs.push.outputs.pushed == 'true' || steps.open.outputs.opened == 'true'");
  // The jobs that can write run no package, no fetcher and no test: no command line starts one.
  for (const j of ['push', 'propose']) {
    const commands = steps(j)
      .flatMap((s) => (s.run || '').split('\n'))
      .map((l) => l.trim().split(/\s+/)[0]);
    for (const c of ['npm', 'npx', 'node', 'python', 'python3', 'bash', 'sh']) assert.ok(!commands.includes(c), `${j} runs ${c}`);
    assert.ok(!steps(j).some((s) => /setup-node|setup-python|actions\/cache@/.test(s.uses || '')), `${j}: no packages restored`);
  }
  // propose does not even check the repository out.
  assert.ok(!steps('propose').some((s) => /checkout@/.test(s.uses || '')));
});

test('the refresh: fetch with --require-online, build, check_refresh, reverify_spotchecks, then the node tests, in that order', () => {
  const runs = steps('refresh').map((s) => s.run || '');
  const at = (cmd) => {
    const k = runs.findIndex((r) => r.trim() === cmd);
    assert.ok(k >= 0, cmd);
    return k;
  };
  const order = [
    'python3 tools/fetch_all.py --require-online',
    'python3 tools/build_drugs.py',
    'python3 tools/check_refresh.py --summary "$RUNNER_TEMP/refresh-notes/check.md"',
    'python3 tools/reverify_spotchecks.py',
    'node build.js',
    'node build.js --check',
    'node --test',
    'node tools/site.mjs --out "$RUNNER_TEMP/openbill-site" --no-og',
  ].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  // No step restores tools/cache: every source is downloaded (fetch_all.py's docstring).
  for (const s of steps('refresh')) assert.doesNotMatch(JSON.stringify(s.with || {}), /tools\/cache/, s.name || s.uses);
  // A step that fails stops the job: nothing is allowed to fail quietly.
  assert.doesNotMatch(code(refreshText), /continue-on-error|always\(\)/);
});

test('the refresh: only the five refreshed files travel to the push job, which commits those and nothing else', () => {
  const kept = steps('refresh').find((s) => s.name === 'Keep the refreshed files');
  assert.equal(kept.if, "steps.what.outputs.changed == 'true'");
  assert.deepEqual(kept.with.path.trim().split('\n'), REFRESHED);
  const put = stepNamed('push', 'Put the refreshed files in place').run;
  assert.ok(put.includes(`for f in ${REFRESHED.join(' ')}; do`), 'copied by name');
  const commit = stepNamed('push', 'Commit to data/refresh-<file date> and push that branch, never main').run;
  assert.ok(commit.includes(`git add -- ${REFRESHED.join(' ')}\n`), 'added by name');
  assert.doesNotMatch(commit, /git add (-A|\.|--all)/);
});

test('the refresh pushes data/refresh-<file date> only, never main, and never merges', () => {
  const commit = stepNamed('push', 'Commit to data/refresh-<file date> and push that branch, never main');
  assert.equal(commit.id, 'push');
  assert.match(commit.run, /grep -Eqx '\[0-9\]\{4\}-\[0-9\]\{2\}-\[0-9\]\{2\}'/, 'the file date is checked before it names a branch');
  assert.ok(commit.run.includes('branch="data/refresh-${FILE_DATE}"'));
  const pushes = [...commit.run.matchAll(/git push .*/g)].map((m) => m[0]);
  assert.deepEqual(pushes, ['git push origin "HEAD:refs/heads/${branch}"']);
  for (const [f, text] of WORKFLOWS.map((w) => [w, code(read(`.github/workflows/${w}`))])) {
    assert.doesNotMatch(text, /gh pr merge|--auto\b|enable-auto-merge|merge_method|git push[^\n]*\bmain\b/, `${f}: no merge, no push to main`);
  }
  // The token reaches git in the environment for the push only; the checkout leaves none behind.
  assert.match(commit.run, /export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http\.https:\/\/github\.com\/\.extraheader"/);
  assert.match(commit.run, /echo "::add-mask::\$\{auth\}"/);
  assert.doesNotMatch(commit.run, /git config[^\n]*extraheader/);
});

test('no untrusted value is written into a run line: every ${{ }} goes through env', () => {
  for (const f of WORKFLOWS) {
    const w = parseYaml(read(`.github/workflows/${f}`));
    for (const [name, j] of Object.entries(w.jobs)) {
      for (const s of j.steps) if (s.run) assert.doesNotMatch(s.run, /\$\{\{/, `${f}: ${name}: ${s.name || s.run.slice(0, 40)}`);
    }
  }
});

test('the refresh primes CI’s LFS cache with the new data, under CI’s own key', () => {
  const save = steps('push').find((s) => /^actions\/cache\/save@/.test(s.uses || ''));
  assert.ok(save, 'a cache save step');
  assert.equal(save.if, "steps.push.outputs.pushed == 'true'");
  assert.deepEqual(save.with, { path: '.git/lfs', key: "lfs-${{ hashFiles('.lfs-assets-id') }}" });
  const ciKey = parseYaml(ci).jobs.test.steps.find((s) => /^actions\/cache@/.test(s.uses || '')).with;
  assert.deepEqual(ciKey, save.with, 'the key CI restores');
  const list = stepNamed('push', 'List the LFS objects the new commit needs').run.trim();
  assert.equal(list, parseYaml(ci).jobs.test.steps.find((s) => s.name === 'List the LFS objects this commit needs').run.trim());
});

test('propose: a pull request into main from the branch, an issue with the compare link if refused, then CI on the branch', () => {
  const open = stepNamed('propose', 'Open a pull request, or an issue with the compare link if GitHub refuses it').run;
  assert.ok(open.includes('if gh pr create --base main --head "${BRANCH}" --title "${title}" --body-file "${body}"; then'));
  assert.ok(open.includes('compare="${SERVER}/${GH_REPO}/compare/main...${BRANCH}?expand=1"'));
  assert.ok(open.includes('by_hand="${title}: open the pull request by hand"'));
  assert.ok(open.includes('gh issue create --title "${by_hand}" --body-file "${issue}"'));
  assert.equal(stepNamed('propose', 'Run CI on the branch').run.trim(), 'gh workflow run ci.yml --ref "${BRANCH}"');
});

/** A step's script run as the runner runs it (bash -eo pipefail), with `stubs` defined first. */
function runStep(script, stubs, env) {
  const dir = mkdtempSync(join(tmpdir(), 'openbill-refresh-'));
  writeFileSync(join(dir, 'step.sh'), `${stubs}\n${script}`);
  for (const f of ['output', 'summary', 'calls']) writeFileSync(join(dir, f), '');
  const r = spawnSync('bash', ['-eo', 'pipefail', 'step.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), CALLS: join(dir, 'calls'), ...env } });
  const read1 = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined);
  const out = { status: r.status, stderr: r.stderr, stdout: r.stdout, output: read1('output'), calls: read1('calls'), issue: read1('issue-body'), full: read1('full.md') };
  rmSync(dir, { recursive: true, force: true });
  return out;
}

test('a new quarter: the refresh names the spot checks a person must redo and goes on; the same tests anywhere else fail on them (decision 99)', () => {
  const VAR = 'OPENBILL_BY_HAND';
  const tests = steps('refresh').filter((s) => (s.run || '').trim() === 'node --test');
  assert.deepEqual(tests.map((s) => s.env), [{ [VAR]: '${{ runner.temp }}/refresh-notes/by-hand.md' }]);
  for (const f of WORKFLOWS) if (f !== 'refresh.yml') assert.ok(!read(`.github/workflows/${f}`).includes(VAR), `${f}: the required check keeps its floors`);

  // The spot-check tests on a small copy of the data: the rows and entries they name, and no more.
  const dir = mkdtempSync(join(tmpdir(), 'openbill-floors-'));
  try {
    for (const d of ['data', 'tests', 'src/core']) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ['tests/spotchecks.test.js', 'tests/spotchecks.json', 'src/core/dates.js', 'src/core/ndc.js']) writeFileSync(join(dir, f), read(f));
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    const full = JSON.parse(read('data/drugs.json'));
    const checks = JSON.parse(read('tests/spotchecks.json'));
    const small = { sources: full.sources, rows: full.rows.filter((r) => checks.some((e) => e.ndc === r.ndc)) };
    for (const e of checks) if (e.where !== 'row') (small[e.where] ??= {})[e.key] = full[e.where][e.key];
    const run = (sources, notes) => {
      writeFileSync(join(dir, 'data', 'drugs.json'), JSON.stringify({ ...small, sources }));
      const env = { ...process.env, ...(notes ? { [VAR]: join(dir, notes) } : {}) };
      if (!notes) delete env[VAR];
      delete env.NODE_TEST_CONTEXT;
      const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(dir, 'tests', 'spotchecks.test.js')], { cwd: dir, encoding: 'utf8', env, maxBuffer: 1 << 26 });
      return { status: r.status, failed: [...r.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]), notes: notes && existsSync(join(dir, notes)) ? readFileSync(join(dir, notes), 'utf8') : '' };
    };
    const newFile = (...ids) => Object.fromEntries(Object.entries(full.sources).map(([id, s]) => [id, ids.includes(id) ? { ...s, source_file: `new-${s.source_file}` } : s]));
    // Between a rebuild and tools/reverify_spotchecks.py the data's own floors fail; they are not this test's.
    const before = run(full.sources, 'a.md');
    assert.equal(before.notes, '', 'no new file: nothing to name');
    const HANDS = ['asp_limits', 'asp_crosswalk', 'mfp', 'medicaid_fees', 'sdud', 'mdrp'];
    const quarter = run(newFile(...HANDS), 'b.md');
    assert.deepEqual([quarter.status, quarter.failed], [before.status, before.failed]);
    for (const id of HANDS) assert.ok(quarter.notes.includes(`(\`${id}\`), now \`new-${full.sources[id].source_file}\`: 0 of at least `), id);
    assert.equal(quarter.notes.split('## Spot checks for a person').length, 2, 'one heading');
    // Without the variable, as in CI on the pull request, the same data fails, once for each source.
    assert.equal(run(newFile(...HANDS)).failed.length, HANDS.length + before.failed.length);
    // A source the refresh reads again by itself stops it either way.
    for (const id of ['nadac', 'partd', 'nadac_same_year']) {
      const r = run(newFile(id), `${id}.md`);
      assert.ok(r.failed.some((n) => n.includes(`the ${id} file`)), id);
      assert.equal(r.notes, '', id);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The help table's yearly review (decision 79) goes the same way, or no NADAC file of a new year
  // could reach a pull request.
  assert.match(read('tests/help.test.js'), /if \(process\.env\.OPENBILL_BY_HAND && readYear < dataYear\) \{\n    appendFileSync\(process\.env\.OPENBILL_BY_HAND, `## The yearly review/);
  // The two lists are one: what reverify_spotchecks.py can read, and what is named for a person.
  const readers = [...read('tools/reverify_spotchecks.py').matchAll(/"(\w+)": (?:Nadac|PartD)\(|readers\["(\w+)"\] = /g)].map((m) => m[1] || m[2]);
  assert.deepEqual(readers, ['nadac', 'partd', 'nadac_same_year']);
  assert.ok(read('tests/spotchecks.test.js').includes(`READ_BY_API = Object.freeze(['${readers.join("', '")}'])`));
});

test('every mutant of tools/mutate_pipeline.mjs still names a rule, once (decision 99)', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'mutate_pipeline.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^(\d+) of \1 mutants still name their rule\.$/m);
});

test('propose, run with gh stubbed: GitHub refusing the pull request opens the issue with the compare link', { skip: NO_BASH }, () => {
  const script = stepNamed('propose', 'Open a pull request, or an issue with the compare link if GitHub refuses it').run;
  const env = (dir) => ({ GH_REPO: 'owner/repo', SERVER: 'https://github.com', RUN_URL: 'https://github.com/owner/repo/actions/runs/1', BRANCH: 'data/refresh-2026-12-16', PUSHED: 'true', FILE_DATE: '2026-12-16', NOTES: dir });
  const gh = (pr, { prs = '', issues = '', list = 0 } = {}) => `gh() { echo "gh $*" >> "$CALLS"; case "$1 $2" in "pr create") return ${pr} ;; "issue create") cp "\${@: -1}" "$RUNNER_TEMP/issue-body" ;; "pr list") printf '%s' '${prs}'; return ${list} ;; "issue list") printf '%s' '${issues}'; return ${list} ;; esac; }`;
  const notes = mkdtempSync(join(tmpdir(), 'openbill-notes-'));
  writeFileSync(join(notes, 'check.md'), 'All checks passed.\n');
  let r = runStep(script, gh(1), env(notes));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /^gh pr create --base main --head data\/refresh-2026-12-16 /m);
  assert.match(r.calls, /^gh issue create --title Data: the NADAC file of 2026-12-16: open the pull request by hand /m);
  const { issue } = r;
  assert.ok(issue.includes('Open it by hand: https://github.com/owner/repo/compare/main...data/refresh-2026-12-16?expand=1'), issue);
  assert.ok(issue.includes('All checks passed.'));
  assert.ok(issue.includes('Nothing merges this.'));
  // GitHub opens the pull request: no issue.
  r = runStep(script, gh(0), env(notes));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.calls, /issue create/);
  assert.equal(r.output, 'opened=true\n');
  assert.match(r.calls, /^gh pr list --head data\/refresh-2026-12-16 --state open /m, 'a branch this run pushed: only an open pull request is its own');
  assert.ok(!r.full.includes('A person has something to finish'), 'nothing for a person this week');

  // The branch was there from an earlier run, whose pull request never opened (decision 99): this one opens it.
  const there = { ...env(notes), PUSHED: 'false' };
  r = runStep(script, gh(0), there);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /^gh pr list --head data\/refresh-2026-12-16 --state all /m);
  assert.match(r.calls, /^gh pr create /m);
  assert.equal(r.output, 'opened=true\n');
  // Its pull request, open or closed, or its issue is there: nothing is opened twice.
  r = runStep(script, gh(0, { prs: 'https://github.com/owner/repo/pull/7\n' }), there);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.calls, / create /);
  assert.equal(r.output, '');
  r = runStep(script, gh(0, { issues: 'Data: the NADAC file of 2026-12-16: open the pull request by hand\n' }), there);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.calls, / create /);
  r = runStep(script, gh(0, { issues: 'Data: the NADAC file of 2026-12-09: open the pull request by hand\n' }), there);
  assert.match(r.calls, /^gh pr create /m, "another week's issue is not this one's");
  // GitHub does not answer: red, and nothing opened on a guess.
  r = runStep(script, gh(0, { list: 1 }), there);
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.calls, / create /);

  // A new Part B quarter: the body says what a person has to do, and that `test` is red until then.
  writeFileSync(join(notes, 'by-hand.md'), '## Spot checks for a person\n\n- Medicare Part B payment limits\n');
  r = runStep(script, gh(0), env(notes));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.full, /A person has something to finish on this branch before this can merge \(below\)\. The check "test" stays red here until it is done\./);
  assert.ok(r.full.includes('- Medicare Part B payment limits'));
  // A branch that is not data/refresh-<its date> stops it before gh is called.
  r = runStep(script, gh(0), { ...env(notes), BRANCH: 'main' });
  assert.notEqual(r.status, 0);
  assert.equal(r.calls, '');
  rmSync(notes, { recursive: true, force: true });
});

test('push, run with git stubbed: a bad date or an unanswered question stops it; an existing branch is left alone; else it pushes the branch', { skip: NO_BASH }, () => {
  const script = stepNamed('push', 'Commit to data/refresh-<file date> and push that branch, never main').run;
  const git = (lsRemote) => `git() { echo "git $*" >> "$CALLS"; case "$1" in ls-remote) return ${lsRemote} ;; show) printf 'version https://git-lfs.github.com/spec/v1\\noid sha256:x\\n' ;; esac; }`;
  const env = { FILE_DATE: '2026-12-16', GH_TOKEN: 'token' };
  let r = runStep(script, git(2), env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /^git push origin HEAD:refs\/heads\/data\/refresh-2026-12-16$/m);
  assert.match(r.output, /^pushed=true$/m);
  assert.match(r.output, /^branch=data\/refresh-2026-12-16$/m);
  assert.doesNotMatch(r.calls, /token/, 'the token is never an argument');
  r = runStep(script, git(0), env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /^pushed=false$/m);
  assert.match(r.output, /^branch=data\/refresh-2026-12-16$/m, 'propose needs its name to look for the pull request');
  assert.doesNotMatch(r.stdout, /pull request or issue is there/, 'nobody has asked GitHub yet');
  assert.doesNotMatch(r.calls, /git push|git commit/);
  r = runStep(script, git(128), env);
  assert.notEqual(r.status, 0, 'no answer from GitHub stops it, red');
  assert.doesNotMatch(r.calls, /git push/);
  for (const bad of ['main', '2026-12-16; rm -rf /', '', '../x']) {
    r = runStep(script, git(2), { ...env, FILE_DATE: bad });
    assert.notEqual(r.status, 0, bad);
    assert.equal(r.calls, '', `${bad}: git is not called`);
  }
});
