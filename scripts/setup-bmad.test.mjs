import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

  return root;
}

function install(root) {
  return spawnSync(process.execPath, ['foundation/scripts/setup-bmad.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('installs all three overrides, keeps an existing project guide, and can run again', (t) => {
  const root = createProject(t);
  const ticketGuide = join(root, 'docs/TICKETING.md');
  mkdirSync(dirname(ticketGuide));
  writeFileSync(ticketGuide, '# Existing project rules\n');

  const setup = install(root);
  assert.equal(setup.status, 0, setup.stderr);
  for (const name of ['bmad-ux.toml', 'bmad-agent-po.toml', 'bmad-build.toml']) {
    assert.deepEqual(
      readFileSync(join(root, '_bmad/custom', name)),
      readFileSync(join(root, 'foundation/bmad/custom', name)),
    );
  }
  assert.ok(existsSync(join(root, 'docs/UX_THEME_FOUNDATION.md')));
  assert.ok(existsSync(join(root, 'docs/TESTING_STANDARD.md')));
  assert.equal(readFileSync(ticketGuide, 'utf8'), '# Existing project rules\n');

  const repeat = install(root);
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.doesNotMatch(repeat.stdout, /Created/);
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
});
