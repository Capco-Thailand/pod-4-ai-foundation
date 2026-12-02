import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDashboard } from './workflow-dashboard.mjs';
import { openWorkflowProgress } from './workflow-progress.mjs';

test('serves local workflow runs and ignores an unfinished event line', async (t) => {
  const root = mkdtempSync(join(process.cwd(), '.pod4-dashboard-test-'));
  const directory = join(root, 'progress');
  const titleRequests = [];
  const server = createDashboard({ directory, async lookupIssueTitle(repository, number) {
    titleRequests.push([repository, number]);
    if (number === 27) return '[Bug] Return restored rentals';
  } });
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => (await fetch(base + path)).json();
  assert.deepEqual(await get('/api/runs'), { runs: [] });

  const runId = '651632e1-35cb-4f69-89e4-0c8ef86d3504';
  const record = openWorkflowProgress({ runId, repository: 'team/project', mode: 'build', directory });
  record('run.started');
  const initial = (await get('/api/runs')).runs[0];
  assert.equal(initial.repository, 'team/project');
  assert.equal(initial.issue_count, 0);
  record('issue.assessed', { issue_number: 43, issue_title: 'Requires a human plan review' });
  record('issue.assessed', { issue_number: 42, issue_title: 'Return restored rentals' });
  record('build.started', { issue_number: 42 });
  appendFileSync(join(directory, `${runId}.jsonl`), '{"type":');

  const { runs } = await get('/api/runs');
  assert.deepEqual(runs.map(({ id }) => id), [runId]);
  const { events } = await get(`/api/runs/${runId}`);
  assert.deepEqual(events.map(({ type }) => type), ['run.started', 'issue.assessed', 'issue.assessed', 'build.started']);
  assert.equal(runs[0].started_at, events[0].at);
  assert.equal(runs[0].issue_number, 42);
  assert.equal(runs[0].issue_title, 'Return restored rentals');
  assert.equal(runs[0].issue_count, 2);

  const oldRunId = '651632e1-35cb-4f69-89e4-0c8ef86d3505';
  const oldRecord = openWorkflowProgress({ runId: oldRunId, repository: 'team/project', mode: 'build', directory });
  oldRecord('run.started');
  oldRecord('build.started', { issue_number: 27 });
  const oldRun = (await get('/api/runs')).runs.find(({ id }) => id === oldRunId);
  assert.equal(oldRun.issue_number, 27);
  assert.equal(oldRun.issue_count, 1);
  assert.equal(oldRun.issue_title, '[Bug] Return restored rentals');
  await get('/api/runs');
  assert.deepEqual(titleRequests, [['team/project', 27]]);
  oldRecord('issue.assessed', { issue_number: 27, issue_title: 'Recorded historical title' });
  assert.equal((await get('/api/runs')).runs.find(({ id }) => id === oldRunId).issue_title, 'Recorded historical title');
  assert.deepEqual(titleRequests, [['team/project', 27]]);
  assert.equal((await fetch(base + '/api/runs/%2e%2e%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/api/runs', { method: 'POST' })).status, 405);
  assert.match(await (await fetch(base)).text(), /Workflow Dashboard/);
  assert.match((await fetch(base + '/dashboard.mjs')).headers.get('content-type'), /text\/javascript/);
});
