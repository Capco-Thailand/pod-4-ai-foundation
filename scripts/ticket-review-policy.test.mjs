import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/ticket-review-policy.yml', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const script = workflow.split('          script: |\n')[1].replace(/^ {12}/gm, '');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const runPolicy = new AsyncFunction('require', 'github', 'context', 'process', script);

const ticket = 'docs/tickets/fr-01.md';
const plan = 'docs/implementation-plan/fr-01.md';
const repo = { owner: 'team', repo: 'project' };
const full_name = 'team/project';
const context = {
  repo, issue: { number: 4 }, eventName: 'pull_request_target',
  payload: { repository: { default_branch: 'main' } },
};
const processStub = { env: { TICKET_DIRECTORY: 'docs/tickets', PLAN_DIRECTORY: 'docs/implementation-plan' } };
const maintainer = { login: 'reviewer', type: 'User' };
const approval = { user: maintainer, commit_id: 'head-sha', state: 'APPROVED' };

function scenario({
  acceptedTicket = '**Risk:** Low\r\n',
  reviews = [],
  type = 'implementation',
  paths = [plan, 'src/app.js'],
  draft = false,
}) {
  const statuses = [];
  const merges = [];
  const reads = [];
  const pr = {
    changed_files: paths.length, state: 'open', body: 'Type: ' + type, draft,
    user: { login: 'author' },
    base: { ref: 'main', sha: 'base-sha', repo: { full_name } },
    head: { sha: 'head-sha', repo: { full_name } },
  };
  const github = {
    paginate: (method, params) => method(params),
    rest: {
      pulls: {
        get: async () => ({ data: pr }),
        listFiles: async () => paths.map((filename) => ({ filename, status: 'modified' })),
        listReviews: async () => reviews,
      },
      repos: {
        getContent: async ({ path, ref }) => {
          reads.push([path, ref]);
          const content = path === plan ? '**Ticket:** ' + ticket + '\r\n' : acceptedTicket;
          return { data: { type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64') } };
        },
        getCollaboratorPermissionLevel: async ({ username }) =>
          ({ data: { permission: username === maintainer.login ? 'write' : 'read' } }),
        createCommitStatus: async ({ sha, state }) => {
          assert.equal(sha, pr.head.sha);
          statuses.push(state);
        },
      },
    },
  };
  const requireStub = (name) => {
    assert.equal(name, 'node:child_process');
    return { execFileSync: (...args) => merges.push(args) };
  };
  return { run: () => runPolicy(requireStub, github, context, processStub), statuses, merges, reads };
}

test('all requirement changes need current human approval and never request auto-merge', async () => {
  const unapproved = scenario({ paths: [ticket], type: 'ticket/UX' });
  await unapproved.run();
  assert.deepEqual(unapproved.statuses, ['pending', 'failure']);

  const approved = scenario({ paths: [ticket, plan], type: 'implementation', reviews: [approval] });
  await approved.run();
  assert.deepEqual(approved.statuses, ['pending', 'success']);
  assert.equal(approved.merges.length, 0);
});

test('ticket/UX accepts a current human approval without write access', async () => {
  const visitor = { user: { login: 'visitor', type: 'User' }, state: 'APPROVED', commit_id: 'head-sha' };
  const accepted = scenario({ paths: [ticket], type: 'ticket/UX', reviews: [visitor] });
  await accepted.run();
  assert.deepEqual(accepted.statuses, ['pending', 'success']);
  assert.equal(accepted.merges.length, 0);

  for (const reviews of [
    [{ ...visitor, commit_id: 'old-sha' }],
    [{ ...visitor, user: { login: 'author', type: 'User' } }],
    [{ ...visitor, user: { login: 'app[bot]', type: 'Bot' } }],
    [visitor, { ...visitor, state: 'DISMISSED' }],
    [visitor, { ...approval, state: 'CHANGES_REQUESTED' }],
  ]) {
    const rejected = scenario({ paths: [ticket], type: 'ticket/UX', reviews });
    await rejected.run();
    assert.deepEqual(rejected.statuses, ['pending', 'failure']);
    assert.equal(rejected.merges.length, 0);
  }

  for (const options of [
    { paths: [ticket], type: 'implementation' },
    { paths: [plan, ticket], type: 'ticket/UX' },
    { acceptedTicket: '**Risk:** High' },
  ]) {
    const rejected = scenario({ ...options, reviews: [visitor] });
    await rejected.run();
    assert.deepEqual(rejected.statuses, ['pending', 'failure']);
    assert.equal(rejected.merges.length, 0);
  }
});

test('Low and Medium implementation PRs use the accepted ticket and request auto-merge for the current head', async () => {
  for (const acceptedTicket of ['**Risk:** Low\r\n', '## Severity\r\n\r\nMedium — scoped rollout\r\n']) {
    const result = scenario({ acceptedTicket });
    await result.run();
    assert.deepEqual(result.reads, [[plan, 'head-sha'], [ticket, 'base-sha']]);
    assert.deepEqual(result.statuses, ['pending', 'success']);
    assert.deepEqual(result.merges[0][1], [
      'pr', 'merge', '4', '--repo', full_name, '--auto', '--squash', '--match-head-commit', 'head-sha',
    ]);
  }

  const draft = scenario({ draft: true });
  await draft.run();
  assert.equal(draft.merges.length, 0);
});

test('High risk and Critical bug severity require approval at the current commit', async () => {
  for (const reviews of [[], [{ ...approval, commit_id: 'old-sha' }],
    [{ ...approval, user: { login: 'app[bot]', type: 'Bot' } }], [approval, { ...approval, state: 'DISMISSED' }]]) {
    const result = scenario({ acceptedTicket: '**Risk:** High', reviews });
    await result.run();
    assert.deepEqual(result.statuses, ['pending', 'failure']);
    assert.equal(result.merges.length, 0);
  }

  const critical = '### Severity\n\nCritical — service unavailable\n';
  const unapproved = scenario({ acceptedTicket: critical });
  await unapproved.run();
  assert.deepEqual(unapproved.statuses, ['pending', 'failure']);
  assert.equal(unapproved.merges.length, 0);

  const approved = scenario({ acceptedTicket: critical, reviews: [approval] });
  await approved.run();
  assert.deepEqual(approved.statuses, ['pending', 'success']);
  assert.equal(approved.merges.length, 0);
});

test('missing, invalid, or ambiguous classifications and missing plans block auto-merge', async () => {
  for (const result of [
    scenario({ acceptedTicket: '**Title:** No classification' }),
    scenario({ acceptedTicket: '**Risk:** Critical' }),
    scenario({ acceptedTicket: '**Severity:** Unknown' }),
    scenario({ acceptedTicket: '**Risk:** Low\n\n## Severity\n\nHigh\n' }),
    scenario({ paths: ['src/app.js'] }),
  ]) {
    await assert.rejects(result.run(), /Risk or Severity value|implementation plan/);
    assert.deepEqual(result.statuses, ['pending', 'failure']);
    assert.equal(result.merges.length, 0);
  }
});
