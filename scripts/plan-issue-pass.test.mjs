import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessIssue, planIssuePass } from './plan-issue-pass.mjs';

const repository = 'team/project';
const endpoint = `repos/${repository}`;
const url = (number) => `https://github.com/${repository}/issues/${number}`;
const issue = (number, ...labels) => ({ number, html_url: url(number),
  body: `**Ticket:** docs/tickets/${number}.md`,
  labels: labels.map((name) => ({ name })) });
const story = (number) => issue(number, 'story');
const accepted = (number, field = '**Risk:** Low') => `${field}\n\n[Issue](${url(number)})`;

test('reads accepted ticket classification using the project issue type', () => {
  assert.equal(assessIssue(story(1), accepted(1)).risk_level, 'low');
  assert.equal(assessIssue(issue(2, 'type:bug'), accepted(2, '## Severity\n\nMedium')).risk_level, 'medium');
  assert.equal(assessIssue(issue(2, 'bug'), accepted(2, '## Severity\n\nCritical')).risk_level, 'high');
  assert.equal(assessIssue(story(1)).requires_human_review, true);
  assert.equal(assessIssue(story(1), accepted(1, '**Risk:** Unknown')).risk_level, 'unknown');
  assert.equal(assessIssue(story(1), accepted(11)).risk_level, 'unknown');
  assert.equal(assessIssue(story(1), accepted(1, '**Risk:** Low\n**Severity:** Low')).risk_level, 'unknown');
  assert.equal(assessIssue(story(1), accepted(1, '**Risk:** High')).risk_level, 'high');
  assert.equal(assessIssue(story(1), `${accepted(1)}\nChanges authentication`).risk_level, 'high');
  assert.equal(assessIssue(story(1), `${accepted(1)}\nTouches billing`, ['billing']).risk_level, 'high');
  assert.equal(assessIssue(issue(1, 'type:story', 'bug'), accepted(1)).automation_allowed, false);
  assert.equal(assessIssue(issue(1, 'Feature'), accepted(1), [], { storyLabels: ['feature'] }).automation_allowed, true);
});

test('plans an independent, read-only pass and skips active issues', async () => {
  const pr = { number: 40, head: { ref: 'pod4/issue-1', sha: 'head', repo: { full_name: repository } } };
  const responses = new Map([
    [endpoint, { default_branch: 'main' }],
    [`${endpoint}/commits/main`, { sha: 'base' }],
    [`${endpoint}/pulls?state=open&base=main&per_page=100`, [
      pr, { body: 'Fixes #7\nCloses https://github.com/another/project/issues/5',
        head: { ref: 'feature/manual', repo: { full_name: repository } } },
    ]],
    [`${endpoint}/pulls/40/files?per_page=100`, [{ filename: 'src/renamed.yml', previous_filename: '.github/workflows/ci.yml' }]],
    [`${endpoint}/pulls/40`, { ...pr, changed_files: 1 }],
    [`${endpoint}/issues?state=open&sort=created&direction=asc&per_page=100`, [
      story(1), { ...story(3), pull_request: {} }, story(7),
      ...['In Progress', 'Blocked', 'In Review', 'Done'].map((status, index) => {
        const ticket = story(8 + index);
        return { ...ticket, body: `${ticket.body}\n\n## Progress & Handover\n\n- **Status:** ${status}` };
      }),
      story(4), { ...story(5), body: `**Repository ticket:** [docs/tickets/5.md](https://github.com/${repository}/blob/main/docs/tickets/5.md)\n\n## Progress & Handover\n\n**Status:** Not Started` },
      story(6), issue(12, 'story', 'LEGACY'),
    ]],
    [`${endpoint}/contents/docs/tickets/5.md?ref=base`, {
      type: 'file', encoding: 'base64', content: Buffer.from(accepted(5, '**Risk:** Medium')).toString('base64'),
    }],
  ]);
  const requests = [];
  const logs = [];
  const log = (...entry) => logs.push(entry);
  const report = await planIssuePass({ repository, maxIssues: 2, runId: 'run', log, github: async (path, paginated) => {
    requests.push(path);
    if (path.endsWith('per_page=100')) assert.equal(paginated, true);
    if (path.endsWith('/4.md?ref=base')) throw new Error('Missing ticket');
    assert.ok(responses.has(path), path);
    return responses.get(path);
  } });
  assert.equal(report.run_id, 'run');
  assert.equal(report.dry_run, true);
  assert.equal(report.open_issue_count, 10);
  assert.deepEqual(report.issue_assessments.map(({ issue_number, risk_level }) => [issue_number, risk_level]), [[4, 'unknown'], [5, 'medium']]);
  assert.deepEqual(report.skipped_issues, [
    { issue_number: 1, reason: 'Already linked to an open pull request.' },
    { issue_number: 7, reason: 'Already linked to an open pull request.' },
    ...[8, 9, 10, 11].map((number) => ({ issue_number: number, reason: 'Progress & Handover does not show Not Started.' })),
    { issue_number: 6, reason: 'Assessment limit reached for this pass.' },
    { issue_number: 12, reason: 'Has legacy.' },
  ]);
  assert.equal(report.pending_pull_requests[0].risk_level, 'high');
  assert.equal(report.pending_pull_requests[0].assessed_commit_sha, 'head');
  assert.equal(report.pending_pull_requests[0].automation_allowed, false);
  assert.equal(requests.length, 8);
  assert.ok(logs.some(([level, scope]) => level === 'warn' && scope === 'PR #40'));
  assert.ok(logs.some(([level, scope]) => level === 'warn' && scope === 'Issue #4'));
  assert.ok(logs.some(([level, scope]) => level === 'ok' && scope === 'Issue #5'));
  assert.equal(logs.at(-1)[1], 'Summary');
});
