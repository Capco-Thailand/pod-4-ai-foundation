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

const planRevision = '0123456789abcdef0123456789abcdef01234567';
const planApprovalUrl = 'https://github.com/team/project/issues/12#issuecomment-42';
const approvedPlan = '**Ticket:** ' + ticket + '\n<frozen-after-approval>\nApproved intent.\n</frozen-after-approval>\n';
const planComment = {
  html_url: planApprovalUrl, user: maintainer, body: 'Plan approved: ' + planRevision,
};

function scenario({
  acceptedTicket = '**Risk:** Low\r\n',
  reviews = [],
  type = 'implementation',
  paths = [plan, 'src/app.js'],
  draft = false,
  autoMerge = null,
  planText = '**Ticket:** ' + ticket + '\r\n',
  reviewedPlan = approvedPlan,
  approvalComment = planComment,
  issueComments = [approvalComment],
  issueEvents = [],
  comparison = 'ahead',
  headRef = 'feature/fr-01',
}) {
  const statuses = [];
  const merges = [];
  const reads = [];
  const pr = {
    changed_files: paths.length, state: 'open', body: 'Type: ' + type, draft, auto_merge: autoMerge,
    user: { login: 'author' },
    base: { ref: 'main', sha: 'base-sha', repo: { full_name } },
    head: { ref: headRef, sha: 'head-sha', repo: { full_name } },
  };
  const github = {
    paginate: (method, params) => method(params),
    rest: {
      pulls: {
        get: async () => ({ data: pr }),
        listFiles: async () => paths.map((filename) => ({ filename, status: 'modified' })),
        listReviews: async () => reviews,
      },
      issues: {
        listComments: async () => issueComments,
        listEvents: async () => issueEvents,
        getComment: async ({ comment_id }) => {
          assert.equal(comment_id, 42);
          return { data: approvalComment };
        },
      },
      repos: {
        compareCommitsWithBasehead: async ({ basehead }) => {
          assert.equal(basehead, planRevision + '...head-sha');
          return { data: { status: comparison } };
        },
        getContent: async ({ path, ref }) => {
          reads.push([path, ref]);
          const content = path === plan ? (ref === planRevision ? reviewedPlan : planText) : acceptedTicket;
          return { data: { type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64') } };
        },
        getCollaboratorPermissionLevel: async ({ username }) =>
          ({ data: { permission: [maintainer.login, 'author'].includes(username) ? 'write' : 'read' } }),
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

test('requirements PRs pass without a review and use manual merge', async () => {
  for (const options of [
    { type: 'ticket/UX' },
    { paths: [ticket, plan], type: 'implementation' },
  ]) {
    const result = scenario(options);
    await result.run();
    assert.deepEqual(result.statuses, ['pending', 'success']);
    assert.equal(result.merges.length, 0);
  }

  const queued = scenario({ paths: [ticket], type: 'ticket/UX', autoMerge: {} });
  await queued.run();
  assert.deepEqual(queued.statuses, ['pending', 'success']);
  assert.equal(queued.merges[0][1].includes('--disable-auto'), true);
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

test('scheduled Low and Medium PRs enable auto-merge only when ready and eligible', async () => {
  const headRef = 'pod4/issue-42';
  for (const acceptedTicket of ['**Risk:** Low', '**Risk:** Medium']) {
    const result = scenario({ headRef, acceptedTicket });
    await result.run();
    assert.deepEqual(result.statuses, ['pending', 'success']);
    assert.deepEqual(result.merges[0]?.[1], [
      'pr', 'merge', '4', '--repo', full_name, '--auto', '--squash', '--match-head-commit', 'head-sha',
    ]);
  }
  const draft = scenario({ headRef, acceptedTicket: '**Risk:** Medium', draft: true });
  await draft.run();
  assert.equal(draft.merges.length, 0);

  const sensitive = scenario({ headRef, acceptedTicket: '**Risk:** Medium', paths: [plan, 'infra/deploy.js'] });
  await sensitive.run();
  assert.deepEqual(sensitive.statuses, ['pending', 'failure']);
  assert.equal(sensitive.merges.length, 0);
});

test('scheduled High-risk PRs enable auto-merge after passing the plan approval gate', async () => {
  const headRef = 'pod4/issue-42';
  const planText = approvedPlan + '**Plan approval:** ' + planApprovalUrl + '\n';
  const approved = scenario({ headRef, acceptedTicket: '**Risk:** High', planText });
  await approved.run();
  assert.deepEqual(approved.statuses, ['pending', 'success']);
  assert.equal(approved.merges.length, 1);

  const unapproved = scenario({ headRef, acceptedTicket: '**Risk:** High' });
  await unapproved.run();
  assert.deepEqual(unapproved.statuses, ['pending', 'failure']);
  assert.equal(unapproved.merges.length, 0);
  const protectedChange = scenario({ headRef, acceptedTicket: '**Risk:** High', planText, paths: [plan, 'infra/deploy.js'] });
  await protectedChange.run();
  assert.deepEqual(protectedChange.statuses, ['pending', 'failure']);
  assert.equal(protectedChange.merges.length, 0);
});

test('High risk and Critical bug severity use plan approval to enable auto-merge', async () => {
  const planText = approvedPlan + '**Plan approval:** ' + planApprovalUrl + '\n';
  for (const acceptedTicket of ['**Risk:** High', '### Severity\n\nCritical — service unavailable\n']) {
    const result = scenario({ acceptedTicket, planText });
    await result.run();
    assert.deepEqual(result.reads, [[plan, 'head-sha'], [ticket, 'base-sha'], [plan, planRevision]]);
    assert.deepEqual(result.statuses, ['pending', 'success']);
    assert.equal(result.merges[0][1].includes('--auto'), true);
    assert.equal(result.merges[0][1].at(-1), 'head-sha');
  }

  for (const options of [
    { planText: approvedPlan },
    { planText: planText.replace('/team/project/', '/other/project/') },
    { planText, approvalComment: { ...planComment, user: { login: 'author', type: 'User' } } },
    { planText, approvalComment: { ...planComment, user: { login: 'visitor', type: 'User' } } },
    { planText, approvalComment: { ...planComment, body: 'Looks good' } },
    { planText, comparison: 'diverged' },
    { planText, reviewedPlan: approvedPlan.replace('Approved intent.', 'Earlier intent.') },
  ]) {
    const result = scenario({ acceptedTicket: '**Risk:** High', reviews: [approval], ...options });
    await result.run();
    assert.deepEqual(result.statuses, ['pending', 'failure']);
    assert.equal(result.merges.length, 0);
  }
});

test('checks the current issue label against the latest scheduler plan announcement', async () => {
  const announcement = { id: 42, html_url: planApprovalUrl, body: `Plan ready: ${planRevision}`,
    user: { login: 'author', type: 'User' }, updated_at: '2026-12-02T11:00:00Z' };
  const label = { id: 50, event: 'labeled', label: { name: 'plan-approved' }, actor: maintainer,
    created_at: '2026-12-02T11:00:01Z' };
  const options = { headRef: 'pod4/issue-12',
    acceptedTicket: '**Risk:** High\nhttps://github.com/team/project/issues/12\n',
    planText: `${approvedPlan}**Plan approval:** ${planApprovalUrl}\n**Plan approval event:** 50\n`,
    approvalComment: announcement, issueEvents: [label] };
  const result = scenario(options);
  await result.run();
  assert.deepEqual(result.statuses, ['pending', 'success']);
  const sameAccount = scenario({ ...options, issueEvents: [{ ...label, actor: announcement.user }] });
  await sameAccount.run();
  assert.deepEqual(sameAccount.statuses, ['pending', 'success']);
  for (const invalid of [
    { issueEvents: [label, { ...label, id: 51, event: 'unlabeled' }] },
    { issueEvents: [{ ...label, created_at: announcement.updated_at }] },
    { issueEvents: [{ ...label, actor: { login: 'visitor', type: 'User' } }] },
    { issueComments: [announcement, { ...announcement, id: 43, body: 'Plan ready: ' + 'a'.repeat(40) }] },
  ]) {
    const rejected = scenario({ ...options, ...invalid });
    await rejected.run();
    assert.deepEqual(rejected.statuses, ['pending', 'failure']);
  }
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
