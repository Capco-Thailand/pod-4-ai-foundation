import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { advanceHighRiskPlans, publishBuiltIssues } from './publish-ticket-builds.mjs';

test('publishes a verified build using the project PR template and resumes after a failed PR request', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-publish-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'checkout');
  const remote = join(directory, 'remote.git');
  const repoUrl = 'https://github.com/team/project.git';
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  mkdirSync(checkout);
  git('init', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  git('config', 'user.name', 'Scheduler Test');
  git('config', 'user.email', 'scheduler@example.test');
  git('init', '--bare', remote);
  mkdirSync(join(checkout, 'docs', 'tickets'), { recursive: true });
  const ticket = 'docs/tickets/accepted.md';
  writeFileSync(join(checkout, ticket), '# Accepted ticket\n');
  mkdirSync(join(checkout, '.github'));
  writeFileSync(join(checkout, '.github', 'pull_request_template.md'),
    '\uFEFF<!-- Project PR template -->\r\nType:\r\n\r\nIssue:\r\n\r\n## Changes\r\n\r\n## Verification\r\n\r\n## Handover\r\n\r\n## Maintainer checklist\r\n\r\n- [ ] Read the handover.\r\n');
  git('add', '.');
  git('commit', '-m', 'Base');
  git('push', remote, 'main');
  const baseSha = git('rev-parse', 'HEAD');
  mkdirSync(join(checkout, 'docs', 'implementation-plan'));
  writeFileSync(join(checkout, 'docs', 'implementation-plan', 'implementation.md'),
    `**Ticket:** ${ticket}\n\n## Auto Run Result\n\nStatus: built. Preserves accepted changes during publication.\n\n- Files: work.md records the verified change.\n- Follow-up recommended: verify deployment on a second platform.\n`);
  writeFileSync(join(checkout, 'work.md'), 'Verified changes\n');
  const before = git('status', '--porcelain');
  const report = { repository: 'team/project', base_branch: 'main', base_sha: baseSha,
    issue_assessments: [{ issue_number: 5, issue_title: '[Bug] Preserve accepted project changes', ticket_path: ticket, risk_level: 'medium', automation_allowed: true,
      requires_human_review: false }],
    build_results: [{ issue_number: 5, status: 'built', directory, plan_path: 'docs/implementation-plan/implementation.md',
      verified_checks: ['test', 'test:e2e'] },
      { issue_number: 6, status: 'blocked', directory }] };
  const requests = [];
  const events = [];
  const remoteOperations = [];
  let rejectCreate = true;
  let setupError;
  const options = {
    log() {},
    draft: false,
    async verifySetup() { if (setupError) throw setupError; },
    progress: (type, fields) => events.push({ type, ...fields }),
    command(executable, args, options) {
      if (args.includes(repoUrl)) remoteOperations.push(args);
      return execFileSync(executable, args.map((arg) => arg === repoUrl ? remote : arg), {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options,
      });
    },
    async readPullRequests() { return []; },
    async createPullRequest(repository, fields) {
      requests.push({ repository, ...fields });
      if (rejectCreate) throw new Error('network request failed');
      return { number: 23, html_url: 'https://github.com/team/project/pull/23', draft: fields.draft };
    },
  };

  setupError = new Error('Required ticket policy check is missing.');
  const unprotected = await publishBuiltIssues(report, options);
  assert.equal(unprotected[0].status, 'blocked');
  assert.match(unprotected[0].reason, /policy check is missing/);
  assert.equal(remoteOperations.length, 0);
  assert.equal(requests.length, 0);
  setupError = undefined;

  const protectedFile = join(checkout, '.env.local');
  writeFileSync(protectedFile, 'EXAMPLE_TOKEN=fake\n');
  const unsafe = await publishBuiltIssues(report, options);
  assert.equal(unsafe[0].status, 'blocked');
  assert.match(unsafe[0].reason, /protected path/);
  assert.equal(remoteOperations.length, 0);
  assert.equal(requests.length, 0);
  rmSync(protectedFile);

  const first = await publishBuiltIssues(report, options);
  assert.equal(first[0]?.status, 'blocked');
  const branch = 'refs/heads/pod4/issue-5';
  const pushed = git('ls-remote', remote, branch).split('\t')[0];
  assert.match(pushed, /^[a-f0-9]{40}$/);
  rejectCreate = false;
  const second = await publishBuiltIssues(report, options);
  assert.deepEqual(second.map(({ issue_number, status, pr_number }) => [issue_number, status, pr_number]), [[5, 'published', 23]]);
  assert.equal(git('ls-remote', remote, branch).split('\t')[0], pushed);
  assert.equal(git('rev-parse', 'HEAD'), baseSha);
  assert.equal(git('status', '--porcelain'), before);
  assert.equal(requests.length, 2);
  assert.equal(remoteOperations.filter((args) => args.includes('push')).length, 1);
  assert.equal(requests[1].repository, 'team/project');
  assert.equal(requests[1].draft, false);
  assert.equal(requests[1].head, 'pod4/issue-5');
  assert.equal(requests[1].title, 'Preserve accepted project changes (#5)');
  assert.equal(requests[1].base, 'main');
  const body = requests[1].body;
  assert.equal(requests[0].body, body);
  assert.match(body, /^<!-- Project PR template -->\nType: implementation\n\nIssue: #5\n/);
  assert.match(body, /## Changes\n[\s\S]*- `work\.md`/);
  assert.match(body, /Preserves accepted changes during publication\./);
  assert.match(body, /work\.md records the verified change\./);
  assert.match(body, /Follow-up: verify deployment on a second platform\./);
  assert.match(body, /## Verification\n\n- `npm run test` passed\.\n- `npm run test:e2e` passed\./);
  assert.ok(body.includes(`https://github.com/team/project/blob/${pushed}/docs/implementation-plan/implementation.md`));
  assert.match(body, /^Closes #5$/m);
  assert.match(body, /## Maintainer checklist\n\n- \[ \] Read the handover\./);
  assert.deepEqual(events.filter(({ type }) => type === 'publish.finished').map(({ status }) => status),
    ['blocked', 'blocked', 'blocked', 'published']);
  assert.equal(events.at(-1).pr_number, 23);
  assert.equal(events.at(-1).draft, false);
});

test('publishes only a plan until a write-authorized account approves the exact revision', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-high-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'checkout');
  const remote = join(directory, 'remote.git');
  const repoUrl = 'https://github.com/team/project.git';
  const execute = (args, options) => execFileSync('git', args.map((arg) => arg === repoUrl ? remote : arg),
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const git = (...args) => execute(['-C', checkout, ...args]).trim();
  mkdirSync(checkout);
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Scheduler');
  git('config', 'user.email', 'scheduler@example.test');
  git('config', 'core.autocrlf', 'false');
  git('init', '--bare', remote);
  const ticket = 'docs/tickets/rental.md';
  mkdirSync(join(checkout, 'docs', 'tickets'), { recursive: true });
  writeFileSync(join(checkout, ticket), 'Accepted rental recovery ticket.');
  git('add', '.');
  git('commit', '-m', 'Base');
  git('push', remote, 'main');
  const base = git('rev-parse', 'HEAD');
  const report = { repository: 'team/project', base_branch: 'main', base_sha: base,
    issue_assessments: [{ issue_number: 10, ticket_path: ticket, plan_approval_required: true }] };
  const path = 'docs/implementation-plan/issue-10.md';
  const contents = `---\nstatus: draft\n---\n\n**Ticket:** ${ticket}\n\n<frozen-after-approval>\nPreserve acknowledged rentals.\n</frozen-after-approval>\n`;
  let sha;
  const comments = [];
  let labels = [];
  let prepareCount = 0;
  let extraEdit = true;
  const options = {
    draft: false, buildRoot: directory, log() {}, command: (_, args, settings) => execute(args, settings),
    async writeIssue(endpoint, method, fields) {
      if (method === 'DELETE') {
        assert.match(endpoint, /\/labels\/plan-approved$/);
        labels = [];
        return;
      }
      assert.match(endpoint, /\/issues\/10\/comments$/);
      const id = 100 + comments.length;
      comments.push({ id, body: fields.body, user: { login: 'scheduler' }, updated_at: '2026-12-02T10:00:00Z',
        html_url: `https://github.com/team/project/issues/10#issuecomment-${id}` });
    },
    async prepare(_, __, root, planPath) {
      prepareCount++;
      assert.equal(planPath, path);
      const target = join(root, 'checkout');
      execute(['clone', checkout, target]);
      execute(['-C', target, 'config', 'user.name', 'Scheduler']);
      execute(['-C', target, 'config', 'user.email', 'scheduler@example.test']);
      mkdirSync(join(target, 'docs', 'implementation-plan'), { recursive: true });
      writeFileSync(join(target, path), contents);
      if (extraEdit) writeFileSync(join(target, 'unexpected.txt'), 'Must not publish');
      return { status: 'planned', plan_path: path };
    },
    async github(endpoint) {
      if (endpoint.includes('/commits/')) return { parents: [{ sha: base }], files: [{ filename: path, status: 'added' }] };
      if (endpoint.includes('/contents/')) return { type: 'file', encoding: 'base64',
        content: Buffer.from(contents.replace('status: draft', 'status: ready-for-dev')).toString('base64') };
      if (endpoint.includes('/comments?')) return comments;
      if (endpoint.includes('/events?')) return labels;
      if (endpoint === 'user') return { login: 'scheduler' };
      return { permission: /\/(reviewer|scheduler)\/permission$/.test(endpoint) ? 'write' : 'read' };
    },
  };
  const advance = () => advanceHighRiskPlans(report, options);
  assert.equal((await advance()).results[0].status, 'blocked');
  extraEdit = false;
  labels = [{ event: 'labeled', label: { name: 'plan-approved' } }];
  const waiting = (await advance()).results[0];
  assert.equal(waiting.status, 'waiting-for-approval');
  sha = waiting.plan_sha;
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(labels.length, 0);
  assert.match(comments[0].body, new RegExp(`Plan ready: ${sha}`));
  const label = (login, id, created_at = '2026-12-02T10:00:01Z', event = 'labeled') => ({
    id, actor: { login, type: 'User' }, event, created_at, label: { name: 'plan-approved' },
  });
  for (const denied of [label('reader', 2), label('reviewer', 3, '2026-12-02T09:59:00Z'),
    label('reviewer', 4, '2026-12-02T10:00:01Z', 'unlabeled')]) {
    labels = [denied];
    assert.equal((await advance()).results[0].status, 'waiting-for-approval');
  }
  labels = [label('scheduler', 5)];
  const approval = await advance();
  assert.equal(approval.results[0].status, 'approved');
  assert.equal(prepareCount, 2);
  mkdirSync(join(checkout, 'docs', 'implementation-plan'), { recursive: true });
  writeFileSync(join(checkout, path), `${contents}\n**Plan approval:** ${comments[0].html_url}\n**Plan approval event:** 5\n`);
  writeFileSync(join(checkout, 'work.md'), 'Verified rental changes.');
  report.build_results = [{ issue_number: 10, status: 'built', directory, plan_path: path }];
  const [published] = await publishBuiltIssues(report, {
    ...options, approvedPlans: approval.approvals, async verifySetup() {}, async readPullRequests() { return []; },
    async createPullRequest() { return { number: 1, draft: false }; },
  });
  assert.equal(published.status, 'published', published.reason);
  const commit = git('ls-remote', remote, 'refs/heads/pod4/issue-10').split('\t')[0];
  assert.equal(git('rev-parse', `${commit}^`), sha);
  comments[0].body = `Plan ready: ${base}`;
  const revised = await advance();
  assert.equal(revised.results[0].status, 'waiting-for-approval');
  assert.equal(revised.approvals.size, 0);
  assert.equal(labels.length, 0);
  assert.match(comments.at(-1).body, new RegExp(`compare/${base}\\.\\.\\.${sha}`));
});
