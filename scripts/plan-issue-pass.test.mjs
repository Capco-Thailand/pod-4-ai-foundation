import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessIssue, completeMergedIssues, planIssuePass, verifyAutoMergeSetup } from './plan-issue-pass.mjs';

const repository = 'team/project';
const endpoint = `repos/${repository}`;
const url = (number) => `https://github.com/${repository}/issues/${number}`;
const issue = (number, ...labels) => ({ number, title: `Ticket ${number}`, html_url: url(number),
  body: `**Ticket:** docs/tickets/${number}.md`,
  labels: labels.map((name) => ({ name })) });
const story = (number) => issue(number, 'story');
const accepted = (number, field = '**Risk:** Low') => `${field}\n\n[Issue](${url(number)})`;

test('keeps an open issue with a verified merged implementation out of the build queue', async () => {
  const mergedAt = '2026-12-02T06:08:08Z';
  const pr = {
    number: 20, state: 'closed', merged_at: mergedAt, body: 'Type: implementation\n\nCloses #5',
    head: { ref: 'pod4/issue-5', repo: { full_name: repository } },
    base: { ref: 'main', repo: { full_name: repository } },
  };
  const responses = new Map([
    [endpoint, { default_branch: 'main' }],
    [`${endpoint}/commits/main`, { sha: 'new-base' }],
    [`${endpoint}/pulls?state=open&base=main&per_page=100`, []],
    [`${endpoint}/issues?state=open&sort=created&direction=asc&per_page=100`, [story(5)]],
    [`${endpoint}/contents/docs/tickets/5.md?ref=new-base`, {
      type: 'file', encoding: 'base64', content: Buffer.from(accepted(5, '**Risk:** Medium')).toString('base64'),
    }],
    [`${endpoint}/pulls?state=closed&head=team%3Apod4%2Fissue-5&base=main&per_page=100`, [pr]],
  ]);
  const report = await planIssuePass({ repository, checkMerged: true, log() {}, github: async (path) => {
    assert.ok(responses.has(path), path);
    return responses.get(path);
  } });
  assert.deepEqual(report.issue_assessments, []);
  assert.deepEqual(report.issue_completion_results, [
    { issue_number: 5, pr_number: 20, merged_at: mergedAt, status: 'pending' },
  ]);

  const lookup = `${endpoint}/pulls?state=closed&head=team%3Apod4%2Fissue-5&base=main&per_page=100`;
  for (const candidate of [{ ...pr, merged_at: null }, { ...pr, body: 'Type: ticket/UX\nCloses #5' },
    { ...pr, body: 'Type: implementation\nCloses example/other#5' }, { ...pr, base: { ...pr.base, ref: 'release' } }]) {
    responses.set(lookup, [candidate]);
    const pass = await planIssuePass({ repository, checkMerged: true, log() {}, github: async (path) => responses.get(path) });
    assert.deepEqual(pass.issue_completion_results, []);
    assert.equal(pass.issue_assessments[0].issue_number, 5);
  }
});

test('closes a still-open issue as completed and respects a later reopen', async () => {
  const mergedAt = '2026-12-02T06:08:08Z';
  const report = { repository, issue_completion_results: [5, 6, 7, 8].map((issue_number) => ({
    issue_number, pr_number: issue_number + 20, merged_at: mergedAt, status: 'pending',
  })) };
  const events = [];
  const patches = [];
  const results = await completeMergedIssues(report, {
    log() {}, progress: (type, fields) => events.push([type, fields.status]),
    async github(path, paginate) {
      if (path.endsWith('/issues/7')) return { state: 'closed' };
      if (!path.includes('/events?')) return { state: 'open' };
      assert.equal(paginate, true);
      if (path.includes('/6/')) return [{ event: 'reopened', created_at: '2026-12-02T06:10:00Z' }];
      return [{ event: 'reopened', created_at: '2026-12-02T06:00:00Z' }];
    },
    async closeIssue(path, fields) {
      patches.push([path, fields]);
      if (path.endsWith('/8')) throw new Error('Insufficient permission');
      return fields;
    },
  });
  assert.deepEqual(results.map(({ status }) => status), ['closed', 'skipped', 'already-closed', 'blocked']);
  assert.deepEqual(patches, [5, 8].map((number) => [`${endpoint}/issues/${number}`, { state: 'closed', state_reason: 'completed' }]));
  assert.deepEqual(events, results.map(({ status }) => ['issue.completion.finished', status]));
});

test('requires auto-merge, squash merging and the ticket policy status before publication', async () => {
  const policy = 'POD 4 / Ticket review policy';
  const settings = { allow_auto_merge: true, allow_squash_merge: true };
  const classic = { protected: true, protection: { required_status_checks: { contexts: [policy] } } };
  const rulesets = [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: policy }] } }];
  const get = ({ repo = settings, branch = { protected: true }, rules = [] } = {}) => async (path) => {
    if (path === endpoint) return repo;
    if (path === `${endpoint}/branches/main`) return branch;
    assert.equal(path, `${endpoint}/rules/branches/main`);
    return rules;
  };

  await verifyAutoMergeSetup(get({ branch: classic }), repository, 'main');
  await verifyAutoMergeSetup(get({ rules: rulesets }), repository, 'main');
  await assert.rejects(verifyAutoMergeSetup(get({ rules: [] }), repository, 'main'), /Require POD 4/);
  await assert.rejects(verifyAutoMergeSetup(get({ repo: { ...settings, allow_auto_merge: false } }), repository, 'main'),
    /Enable auto-merge and squash merging/);
});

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
  const events = [];
  const log = (...entry) => logs.push(entry);
  const report = await planIssuePass({ repository, maxIssues: 2, runId: 'run', log,
    progress: (type, fields) => events.push({ type, ...fields }), github: async (path, paginated) => {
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
  assert.deepEqual(events.filter(({ type }) => type === 'issue.assessed').map(({ issue_title }) => issue_title),
    ['Ticket 4', 'Ticket 5']);
  assert.ok(events.some(({ type, issue_title }) => type === 'issue.skipped' && issue_title === 'Ticket 1'));
  assert.equal(requests.length, 8);
  assert.ok(logs.some(([level, scope]) => level === 'warn' && scope === 'PR #40'));
  assert.ok(logs.some(([level, scope]) => level === 'warn' && scope === 'Issue #4'));
  assert.ok(logs.some(([level, scope]) => level === 'ok' && scope === 'Issue #5'));
  assert.equal(logs.at(-1)[1], 'Summary');
});
