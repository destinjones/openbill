// What the repository's automation and SECURITY.md promise, checked by reading them: nothing here
// runs a workflow, and there is no YAML parser, so these are text checks on files this repository
// writes by hand (decision 55). The one exception is the deploy gate's shell script, which is run
// here with git stubbed, because what it does on a failed answer is not visible in its text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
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
  assert.equal(refresh.jobs.propose.if, "needs.push.outputs.pushed == 'true'");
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
  assert.ok(open.includes('gh issue create --title "${title}: open the pull request by hand" --body-file "${issue}"'));
  assert.equal(stepNamed('propose', 'Run CI on the branch').run.trim(), 'gh workflow run ci.yml --ref "${BRANCH}"');
});

/** A step's script run as the runner runs it (bash -eo pipefail), with `stubs` defined first. */
function runStep(script, stubs, env) {
  const dir = mkdtempSync(join(tmpdir(), 'openbill-refresh-'));
  writeFileSync(join(dir, 'step.sh'), `${stubs}\n${script}`);
  for (const f of ['output', 'summary', 'calls']) writeFileSync(join(dir, f), '');
  const r = spawnSync('bash', ['-eo', 'pipefail', 'step.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), CALLS: join(dir, 'calls'), ...env } });
  const read1 = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined);
  const out = { status: r.status, stderr: r.stderr, stdout: r.stdout, output: read1('output'), calls: read1('calls'), issue: read1('issue-body') };
  rmSync(dir, { recursive: true, force: true });
  return out;
}

test('propose, run with gh stubbed: GitHub refusing the pull request opens the issue with the compare link', { skip: NO_BASH }, () => {
  const script = stepNamed('propose', 'Open a pull request, or an issue with the compare link if GitHub refuses it').run;
  const env = (dir) => ({ GH_REPO: 'owner/repo', SERVER: 'https://github.com', RUN_URL: 'https://github.com/owner/repo/actions/runs/1', BRANCH: 'data/refresh-2026-12-16', FILE_DATE: '2026-12-16', NOTES: dir });
  const gh = (pr) => `gh() { echo "gh $*" >> "$CALLS"; if [ "$1 $2" = "pr create" ]; then return ${pr}; fi; if [ "$1 $2" = "issue create" ]; then cp "\${@: -1}" "$RUNNER_TEMP/issue-body"; fi; }`;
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
