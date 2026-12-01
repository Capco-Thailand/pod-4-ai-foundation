import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

function createProject(t) {
  const root = mkdtempSync(join(tmpdir(), 'pod4-bmad-'));
  t.after(() => rmSync(root, { recursive: true }));

  for (const relativePath of ['bmad', 'scripts/setup-bmad.mjs']) {
    const destination = join(root, 'foundation', relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(new URL(`../${relativePath}`, import.meta.url), destination, { recursive: true });
  }

  const git = (...args) => execFileSync('git', ['-C', join(root, 'foundation'), ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '--quiet', '-m', 'Foundation fixture');
  return root;
}

function install(root, args = [], nodeOptions = []) {
  return spawnSync(process.execPath, [...nodeOptions, 'foundation/scripts/setup-bmad.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

function mockGitHub(root, initialSettings) {
  const statePath = join(root, 'github-settings.json');
  const logPath = join(root, 'github-calls.jsonl');
  const mockPath = join(root, 'mock-github.cjs');
  writeFileSync(logPath, '');
  writeFileSync(statePath, JSON.stringify({ full_name: 'team/project', ...initialSettings }));
  writeFileSync(mockPath, `
    const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
    const childProcess = require('node:child_process');
    const original = childProcess.execFileSync;
    childProcess.execFileSync = (command, args, options) => {
      if (command !== 'gh') return original(command, args, options);
      appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
      const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, 'utf8'));
      if (args.includes('PATCH')) {
        if (state.denyUpdate) {
          throw Object.assign(new Error('Forbidden'), { stderr: 'gh: Resource not accessible (HTTP 403)' });
        }
        for (const setting of ['allow_auto_merge', 'allow_squash_merge']) {
          if (args.includes(setting + '=true')) state[setting] = true;
        }
        writeFileSync(${JSON.stringify(statePath)}, JSON.stringify(state));
      }
      return JSON.stringify(state);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  return {
    nodeOptions: ['--require', mockPath],
    calls: () => readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}

test('installs overrides and a pinned policy caller, keeps an existing guide, and can run again', (t) => {
  const root = createProject(t);
  const ticketGuide = join(root, 'docs/TICKETING.md');
  mkdirSync(dirname(ticketGuide));
  writeFileSync(ticketGuide, '# Existing project rules\n');

  const setup = install(root);
  assert.equal(setup.status, 0, setup.stderr);
  assert.match(setup.stdout, /foundation\/docs\/TICKETING\.md#github-setup/);
  for (const name of ['bmad-ux.toml', 'bmad-agent-po.toml', 'bmad-build.toml']) {
    assert.deepEqual(
      readFileSync(join(root, '_bmad/custom', name)),
      readFileSync(join(root, 'foundation/bmad/custom', name)),
    );
  }
  assert.ok(existsSync(join(root, 'docs/UX_THEME_FOUNDATION.md')));
  assert.ok(existsSync(join(root, 'docs/TESTING_STANDARD.md')));
  assert.equal(readFileSync(ticketGuide, 'utf8'), '# Existing project rules\n');
  const caller = join(root, '.github/workflows/pod4-ticket-policy.yml');
  const revision = execFileSync('git', ['-C', join(root, 'foundation'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.ok(readFileSync(caller, 'utf8').includes(`ticket-review-policy.yml@${revision}`));

  const repeat = install(root);
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.doesNotMatch(repeat.stdout, /Created/);

  writeFileSync(caller, '# Existing project workflow\n');
  const customized = install(root);
  assert.equal(customized.status, 0, customized.stderr);
  assert.match(customized.stderr, /Kept .+pod4-ticket-policy.yml/);
  assert.equal(readFileSync(caller, 'utf8'), '# Existing project workflow\n');
});

test('reports a conflicting override before installing any other files', (t) => {
  const root = createProject(t);
  const customPo = join(root, '_bmad/custom/bmad-agent-po.toml');
  mkdirSync(dirname(customPo), { recursive: true });
  writeFileSync(customPo, '[agent]\npersistent_facts = ["project rule"]\n');

  const setup = install(root);
  assert.equal(setup.status, 1);
  assert.match(setup.stderr, /git diff --no-index -- _bmad\/custom\/bmad-agent-po\.toml/);
  assert.equal(readFileSync(customPo, 'utf8'), '[agent]\npersistent_facts = ["project rule"]\n');
  assert.ok(!existsSync(join(root, '_bmad/custom/bmad-ux.toml')));
  assert.ok(!existsSync(join(root, '_bmad/custom/bmad-build.toml')));
  assert.ok(!existsSync(join(root, 'docs')));
  assert.ok(!existsSync(join(root, '.github')));
});

test('configures and verifies only the requested repository merge settings', (t) => {
  const root = createProject(t);
  const github = mockGitHub(root, { allow_auto_merge: false, allow_squash_merge: false });
  const args = ['--configure-github', 'team/project'];

  assert.equal(install(root, [], github.nodeOptions).status, 0);
  assert.deepEqual(github.calls(), []);

  const configured = install(root, args, github.nodeOptions);
  assert.equal(configured.status, 0, configured.stderr);
  assert.match(configured.stdout, /Verified auto-merge and squash merging in team\/project/);
  const command = ['api', '--hostname', 'github.com', '--method'];
  const get = [...command, 'GET', 'repos/team/project'];
  assert.deepEqual(github.calls(), [
    get,
    [...command, 'PATCH', 'repos/team/project', '--field', 'allow_auto_merge=true', '--field', 'allow_squash_merge=true'],
    get,
  ]);

  assert.equal(install(root, args, github.nodeOptions).status, 0);
  assert.deepEqual(github.calls().slice(3), [get]);
});

test('reports the administrator handoff when GitHub denies the update', (t) => {
  const root = createProject(t);
  const github = mockGitHub(root, { allow_auto_merge: false, allow_squash_merge: true, denyUpdate: true });
  const setup = install(root, ['--configure-github', 'team/project'], github.nodeOptions);

  assert.equal(setup.status, 1);
  assert.match(setup.stderr, /HTTP 403/);
  assert.match(setup.stderr, /GitHub setup pending for team\/project/);
  assert.ok(existsSync(join(root, '.github/workflows/pod4-ticket-policy.yml')));
  assert.deepEqual(github.calls()[1].slice(5), ['repos/team/project', '--field', 'allow_auto_merge=true']);
});
