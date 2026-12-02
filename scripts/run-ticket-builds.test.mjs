import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { buildEligibleIssues, launchCodex, prepareHighRiskPlan, validateBuildLimits } from './run-ticket-builds.mjs';
import { openWorkflowProgress } from './workflow-progress.mjs';

const repository = 'team/project';
const baseSha = '0123456789abcdef0123456789abcdef01234567';
const candidate = (number, risk = 'medium') => ({ issue_number: number, ticket_path: `docs/tickets/${number}.md`,
  risk_level: risk, automation_allowed: risk === 'medium', requires_human_review: risk !== 'medium' });

for (const { model, bom, newline } of [
  { model: '', bom: false, newline: '\n' },
  { model: 'configured-test-model', bom: false, newline: '\r\n' },
  { model: '', bom: true, newline: '\n' },
  { model: 'configured-test-model', bom: true, newline: '\r\n' },
]) {
test(`builds and reuses ${newline === '\n' ? 'LF' : 'CRLF'} plans ${bom ? 'with' : 'without'} a BOM with model ${model || 'CLI default'}`, async (t) => {
  const previousModel = process.env.CODEX_MODEL;
  process.env.CODEX_MODEL = model;
  t.after(() => {
    if (previousModel === undefined) delete process.env.CODEX_MODEL;
    else process.env.CODEX_MODEL = previousModel;
  });
  const buildRoot = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(buildRoot, { recursive: true, force: true }));
  const calls = [];
  const report = { repository, base_sha: baseSha, issue_assessments: [candidate(1, 'high'), candidate(2), candidate(3)] };
  const command = (executable, args, options) => {
    calls.push({ executable, args, input: options?.input });
    if (executable === 'git' && args[0] === 'clone') {
      const checkout = args.at(-1);
      for (const path of ['docs/tickets/2.md', 'docs/tickets/3.md', '_bmad/scripts/render_skill.py',
        '.agents/skills/bmad-build-auto/SKILL.md']) {
        const file = join(checkout, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, path.endsWith('/3.md') ? '---\r\ntype: "story"\r\n---\r\n# Native ticket\r\n' : '# Plain Markdown');
      }
      writeFileSync(join(checkout, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', build: 'node build.js' } }));
    }
    if (executable === 'uv') return 'Rendered BMad workflow.';
    if (executable === 'codex' || executable === 'codex.exe') {
      assert.equal(options.env.GH_TOKEN, undefined);
      assert.equal(options.env.GITHUB_TOKEN, undefined);
      assert.match(options.input, /Rendered BMad workflow/);
      assert.match(options.input, /Leave all edits uncommitted/);
      assert.ok(args.includes('workspace-write'));
      assert.ok(args.includes('--json'));
      assert.equal(args.includes('--model'), Boolean(model));
      if (model) assert.equal(args[args.indexOf('--model') + 1], model);
      assert.equal(options.model, model);
      assert.ok(args.includes('approval_policy="on-request"'));
      assert.ok(args.includes('approvals_reviewer="auto_review"'));
      assert.match(options.title, /team\/project \| Issue #\d+ \| BMad build \| Attempt [12]\/2/);
      if (options.input.includes('issue #2.')) throw Object.assign(new Error('Private process output'), { status: 1 });
      const schema = JSON.parse(readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'));
      assert.deepEqual(schema.required, ['status', 'plan_path']);
      writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ status: 'built', plan_path: 'plan.md' }));
      const plan = '---\nstatus: built\nfollowup_review_recommended: true\n---\n\n## Auto Run Result\n\nStatus: built. Added the expected verification evidence.\n';
      writeFileSync(join(options.cwd, 'plan.md'), (bom ? '\uFEFF' : '') + plan.replaceAll('\n', newline));
    }
    if (args.includes('rev-parse')) return baseSha;
    if (args.includes('show')) return readFileSync(join(args[1], args.at(-1).split(':')[1]), 'utf8');
    if (args.includes('status')) return '?? plan.md';
    return '';
  };
  const runId = '651632e1-35cb-4f69-89e4-0c8ef86d3504';
  const record = openWorkflowProgress({ runId, repository, mode: 'build', directory: buildRoot });
  const options = { buildRoot, command, launch: command, maxAttempts: 2, log() {},
    progress: record };

  const results = await buildEligibleIssues(report, options);
  assert.deepEqual(results.map(({ issue_number, status }) => [issue_number, status]), [[2, 'failed'], [3, 'built']]);
  assert.doesNotMatch(results[0].reason, /Private/);
  const [plain, retry, native] = calls.filter(({ executable }) => /^codex(?:\.exe)?$/.test(executable));
  assert.match(plain.input, /scheduler has enabled POD4_PROGRESS/);
  assert.match(plain.input, /Dispatch docs\/tickets\/2\.md as a standalone Markdown intent file/);
  assert.match(plain.input, /Do not use tickets\.py find/);
  assert.match(retry.input, /This is process attempt 2/);
  assert.match(native.input, /Dispatch docs\/tickets\/3\.md as a native BMad ticket-tree entry/);
  const progress = readFileSync(join(buildRoot, `${runId}.jsonl`), 'utf8').trimEnd().split('\n')
    .map((line) => JSON.parse(line));
  assert.ok(progress.every((event) => event.run_id === runId && event.repository === repository
    && event.mode === 'build' && event.version === 1));
  assert.deepEqual(progress.filter(({ type }) => type === 'build.attempt.started')
    .map(({ issue_number, attempt }) => [issue_number, attempt]), [[2, 1], [2, 2], [3, 1]]);
  assert.deepEqual(progress.filter(({ type }) => type === 'build.finished')
    .map(({ issue_number, status }) => [issue_number, status]), [[2, 'failed'], [3, 'built']]);
  assert.equal(calls.filter(({ args }) => args.includes('--detach') && args.includes(baseSha)).length, 2);
  assert.ok(calls.every(({ args }) => !args.includes('push') && !args.includes('commit')));
  const existing = await buildEligibleIssues(report, options);
  assert.deepEqual(existing.map(({ status }) => status), ['blocked', 'built']);
  assert.equal(existing[1].reused, true);
  assert.deepEqual(existing[1].verified_checks, ['test', 'build']);
  assert.equal(calls.filter(({ executable }) => /^codex(?:\.exe)?$/.test(executable)).length, 3);

  const failedCheck = await buildEligibleIssues({ ...report, issue_assessments: [candidate(3)] }, {
    ...options, command(executable, ...args) {
      if (executable === process.execPath) throw Object.assign(new Error('test failure'), { status: 1 });
      return command(executable, ...args);
    },
  });
  assert.equal(failedCheck[0].status, 'blocked');

  const cleanCheckout = await buildEligibleIssues({ ...report, issue_assessments: [candidate(3)] }, {
    ...options, command(executable, args, ...rest) {
      if (executable === 'git' && args.includes('status')) return '';
      return command(executable, args, ...rest);
    },
  });
  assert.equal(cleanCheckout[0].status, 'blocked');
  assert.match(cleanCheckout[0].reason, /Could not verify a built plan and local changes/);

  writeFileSync(join(existing[1].directory, 'checkout', 'plan.md'),
    '---\nstatus: built\n---\n## Tasks & Acceptance\n- [ ] Still incomplete\n## Auto Run Result\nStatus: built\n');
  const incomplete = await buildEligibleIssues({ ...report, issue_assessments: [candidate(3)] }, options);
  assert.equal(incomplete[0].status, 'blocked');
  assert.match(incomplete[0].reason, /unfinished acceptance tasks/);
});
}

test('validates retry and execution time limits', () => {
  assert.deepEqual(validateBuildLimits(), { maxAttempts: 3, timeoutMinutes: 60 });
  for (const options of [{ maxAttempts: 0 }, { maxAttempts: 11 }, { timeoutMinutes: 0 }, { timeoutMinutes: 0.1 }]) {
    assert.throws(() => validateBuildLimits(options), /maxAttempts/);
  }
});

test('uses a read-only Codex plan pass and resumes only with a verified plan supplied', async (t) => {
  const buildRoot = mkdtempSync(join(process.cwd(), '.pod4-high-build-'));
  t.after(() => rmSync(buildRoot, { recursive: true, force: true }));
  const assessment = { issue_number: 10, ticket_path: 'docs/tickets/10.md', risk_level: 'high',
    requires_human_review: true, automation_allowed: false, plan_approval_required: true };
  const report = { repository, base_sha: baseSha, issue_assessments: [assessment] };
  const path = 'docs/implementation-plan/issue-10.md';
  const contents = `---\nstatus: draft\n---\n\n**Ticket:** ${assessment.ticket_path}\n<frozen-after-approval>\nPreserve rentals.\n</frozen-after-approval>\n`;
  const url = 'https://github.com/team/project/issues/10#issuecomment-1';
  const options = {
    buildRoot, log() {},
    command(executable, args) {
      if (executable === 'uv') return 'Rendered BMad workflow';
      if (args[0] === 'clone') {
        if (process.platform === 'win32') assert.ok(args.includes('core.longpaths=true'));
        for (const file of [assessment.ticket_path, '_bmad/scripts/render_skill.py', '.agents/skills/bmad-build-auto/SKILL.md']) {
          const location = join(args.at(-1), file);
          mkdirSync(dirname(location), { recursive: true });
          writeFileSync(location, 'Project fixture');
        }
      }
      if (args.includes('rev-parse')) return baseSha;
      if (args.includes('status')) return '?? docs/implementation-plan/issue-10.md';
      return '';
    },
    async launch(_, args, { cwd, input }) {
      const output = args[args.indexOf('--output-last-message') + 1];
      const sandbox = args[args.indexOf('--sandbox') + 1];
      if (sandbox === 'read-only') {
        assert.match(input, /selects plan-only mode/);
        writeFileSync(output, JSON.stringify({ status: 'planned', plan_path: path, plan_markdown: contents }));
      } else {
        assert.match(input, /selects approved-plan mode/);
        assert.match(input, /ready-for-dev plan-file early exit/);
        assert.match(input, /Do not dispatch a ticket or run tickets\.py find or mark/);
        const plan = readFileSync(join(cwd, path), 'utf8');
        assert.match(plan, /^status: ready-for-dev$/m);
        assert.ok(plan.includes(`**Plan approval:** ${url}`));
        writeFileSync(join(cwd, path), plan.replace('ready-for-dev', 'built') + '\n## Auto Run Result\nStatus: built.\n');
        writeFileSync(output, JSON.stringify({ status: 'built', plan_path: path }));
      }
    },
  };
  assert.deepEqual(await buildEligibleIssues(report, options), []);
  const planDirectory = join(buildRoot, 'plan');
  const result = await prepareHighRiskPlan(report, assessment, planDirectory, path, options);
  assert.equal(result.status, 'planned');
  assert.equal(readFileSync(join(planDirectory, 'checkout', path), 'utf8'), contents);
  mkdirSync(join(buildRoot, repository, 'issue-10'), { recursive: true });
  const approved = await buildEligibleIssues(report, { ...options, approvedPlans: new Map([[10, { sha: baseSha, path, contents, url }]]) });
  assert.equal(approved[0].status, 'built', approved[0].reason);
  assert.equal(approved[0].directory, join(buildRoot, repository, `issue-10-${baseSha}`));
  const published = contents.replace('status: draft', 'status: ready-for-dev');
  const resumed = await buildEligibleIssues(report, { ...options, buildRoot: join(buildRoot, 'already-ready'),
    approvedPlans: new Map([[10, { sha: baseSha, path, contents: published, url }]]) });
  assert.equal(resumed[0].status, 'built', resumed[0].reason);
});

test('stops a stalled Codex process at the execution deadline', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  await assert.rejects(launchCodex(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: directory, input: '', timeout: 250, logPath: join(directory, 'codex.log'),
    scope: 'Issue #42', log() {},
  }), { code: 'ETIMEDOUT' });
});

test('streams Codex milestones and keeps raw process output in the per-ticket log', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const logPath = join(directory, 'codex.log');
  const fixture = `
    console.log(JSON.stringify({ type: 'turn.started' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Testing complete.\\nAPI tests passed.\\u001b[31m' } }));
    console.log(JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: 'private shell input' } }));
    setTimeout(() => {
      console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', exit_code: 1 } }));
      console.error('raw CLI diagnostic');
      console.log(JSON.stringify({ type: 'turn.completed' }));
    }, 30);
  `;
  const messages = [];
  await launchCodex(process.execPath, ['-e', fixture], {
    cwd: directory, input: '', timeout: 5000, logPath, scope: 'Issue #42',
    title: 'team/project | Issue #42 | BMad build | Attempt 1/3',
    log: (...entry) => messages.push(entry),
  });
  assert.ok(messages.every(([, scope]) => /^team\/project \| Issue #42 \| BMad build \| Attempt 1\/3 \| PID \d+$/.test(scope)));
  assert.match(messages[0][2], /Process started with model CLI default. Log file/);
  assert.deepEqual(messages.slice(1).map(([level, , message]) => [level, message]), [
    ['info', 'Codex started processing the ticket'],
    ['info', 'Agent: Testing complete. API tests passed.'],
    ['info', 'Shell command started'],
    ['warn', 'Shell command failed (exit 1). See codex.log.'],
    ['info', 'Codex finished processing the ticket'],
  ]);
  const raw = readFileSync(logPath, 'utf8');
  const header = JSON.parse(raw.split('\n')[0]);
  assert.equal(header.type, 'scheduler.process.started');
  assert.equal(header.title, 'team/project | Issue #42 | BMad build | Attempt 1/3');
  assert.ok(Number.isInteger(header.pid));
  assert.equal(header.model, 'CLI default');
  assert.match(raw, /private shell input/);
  assert.match(raw, /raw CLI diagnostic/);
});

test('accepts only standalone BMad phase events on the progress channel', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const line = 'POD4_PROGRESS {"phase":"testing","state":"started"}';
  const messages = [
    { type: 'command_execution', text: line },
    { type: 'agent_message', text: `Quoted example: ${line}` },
    { type: 'agent_message', text: 'POD4_PROGRESS {"phase":"testing","state":"completed","extra":"private"}' },
    { type: 'agent_message', text: 'POD4_PROGRESS {"phase":"review","state":"built"}' },
    { type: 'agent_message', text: line },
    { type: 'agent_message', text: 'POD4_PROGRESS {"phase":"testing","state":"completed"}' },
  ];
  const fixture = messages.map((item) =>
    `console.log(${JSON.stringify(JSON.stringify({ type: 'item.completed', item }))});`).join('\n');
  const events = [];
  await launchCodex(process.execPath, ['-e', fixture], {
    cwd: directory, input: '', timeout: 5000, logPath: join(directory, 'codex.log'),
    scope: 'Issue #42', log() {}, onPhase: (event) => events.push(event),
  });
  assert.deepEqual(events, [
    { phase: 'testing', state: 'started' },
    { phase: 'testing', state: 'completed' },
  ]);
});

test('releases the scheduler when Codex saves a result and stays open after turn completion', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const resultPath = join(directory, 'result.json');
  const logs = [];
  const fixture = `
    require('node:fs').writeFileSync(process.argv[1], JSON.stringify({status: 'built', plan_path: 'plan.md'}));
    console.log(JSON.stringify({type: 'turn.completed'}));
    setInterval(() => {}, 1000);
  `;
  await launchCodex(process.execPath, ['-e', fixture, resultPath], {
    cwd: directory, input: '', timeout: 10_000, completionGraceMs: 50, resultPath,
    logPath: join(directory, 'codex.log'), scope: 'Issue #42',
    log: (...entry) => logs.push(entry),
  });
  assert.ok(logs.some(([, , message]) => message.includes('saved its final result but stayed open')));
});

test('turn completion without a valid saved result remains subject to the execution timeout', async (t) => {
  const directory = mkdtempSync(join(process.cwd(), '.pod4-build-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const resultPath = join(directory, 'result.json');
  writeFileSync(resultPath, '');
  await assert.rejects(launchCodex(process.execPath,
    ['-e', `console.log(JSON.stringify({type:'turn.completed'})); setInterval(() => {}, 1000);`], {
      cwd: directory, input: '', timeout: 1500, completionGraceMs: 10, resultPath,
      logPath: join(directory, 'codex.log'), scope: 'Issue #42', log() {},
    }), { code: 'ETIMEDOUT' });
});
