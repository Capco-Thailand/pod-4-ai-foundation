import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { logStep } from './log-step.mjs';
import { projectCheckEnvironment, verifyApprovedPlan } from './publish-ticket-builds.mjs';

const runtime = '_bmad/scripts/render_skill.py';
const buildSkill = '.agents/skills/bmad-build-auto';
export function validateBuildLimits({ maxAttempts = 3, timeoutMinutes = 60 } = {}) {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
      || !Number.isSafeInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 1440) {
    throw new Error('Build maxAttempts must be 1–10 and timeoutMinutes must be 1–1440.');
  }
  return { maxAttempts, timeoutMinutes };
}
const schema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['built', 'blocked'] },
    plan_path: { type: ['string', 'null'] },
  },
  required: ['status', 'plan_path'],
  additionalProperties: false,
};

function run(executable, args, options = {}) {
  return execFileSync(executable, args, { encoding: 'utf8', timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'], ...options });
}

function localFile(checkout, path) {
  if (typeof path !== 'string' || isAbsolute(path)) throw new Error('Expected a checkout-relative file.');
  const file = realpathSync(resolve(checkout, path));
  const child = relative(realpathSync(checkout), file);
  if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error('File is outside the checkout.');
  }
  return file;
}

function buildIntent(path, markdown) {
  const frontmatter = markdown.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? '';
  const treeTicket = /^type:[ \t]*(['"]?)(story|bug|spike)\1[ \t]*(?:#[^\r\n]*)?$/m.test(frontmatter);
  if (treeTicket) return `Dispatch ${path} as a native BMad ticket-tree entry.`;
  return `Dispatch ${path} as a standalone Markdown intent file. Use the starting-intent branch in Step 1 and ingest the file in full. Do not use tickets.py find for this file, its feature ID, or its GitHub issue number.`;
}

function buildEnvironment({ codex = false } = {}) {
  const system = /^(?:path|pathext|systemroot|windir|comspec|home|userprofile|homedrive|homepath|localappdata|appdata|temp|tmp|tmpdir|shell|lang|lc_.*|xdg_.*)$/i;
  const codexKeys = /^(?:codex_home|openai_api_key|codex_api_key)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => system.test(name) || (codex && codexKeys.test(name))));
}

const codexSteps = new Map([
  ['command_execution', 'Shell command'], ['file_change', 'File edits'],
  ['todo_list', 'Build plan'], ['agent_message', 'Codex update'], ['mcp_tool_call', 'Tool call'],
]);

function logCodexEvent(event, scope, log) {
  if (event?.type === 'turn.started') log('info', scope, 'Codex started processing the ticket');
  if (event?.type === 'turn.completed') log('info', scope, 'Codex finished processing the ticket');
  if (event?.type === 'turn.failed' || event?.type === 'error') log('warn', scope, 'Codex reported an error. See codex.log.');
  if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') {
    const message = stripVTControlCharacters(event.item.text).replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
    if (message) log('info', scope, `Agent: ${message.slice(0, 600)}${message.length > 600 ? '…' : ''}`);
    return;
  }
  const step = codexSteps.get(event?.item?.type);
  if (!step) return;
  if (event.type === 'item.started') log('info', scope, `${step} started`);
  if (event.type === 'item.completed') {
    const code = event.item.exit_code;
    if (event.item.status === 'failed' || (Number.isInteger(code) && code !== 0)) {
      log('warn', scope, `${step} failed${Number.isInteger(code) ? ` (exit ${code})` : ''}. See codex.log.`);
    } else {
      log('info', scope, `${step} completed`);
    }
  }
}

const buildPhases = new Set(['preflight', 'planning', 'implementation', 'testing', 'review']);

function readPhase(event) {
  const text = event?.item?.text;
  const prefix = 'POD4_PROGRESS ';
  if (event?.type !== 'item.completed' || event.item?.type !== 'agent_message'
      || typeof text !== 'string' || !text.startsWith(prefix) || /[\r\n]/.test(text) || text.length > 160) return;
  let value;
  try { value = JSON.parse(text.slice(prefix.length)); } catch { return; }
  if (!value || !buildPhases.has(value.phase) || !['started', 'completed'].includes(value.state)
      || Object.keys(value).length !== 2) return;
  return { phase: value.phase, state: value.state };
}

function stopProcessTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); }
    catch { child.kill(); }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export async function launchCodex(executable, args, { cwd, input, env, timeout, logPath, log, scope,
  title = scope, model, resultPath, completionGraceMs = 15_000, onPhase, onHeartbeat, onTurnCompleted }) {
  const logFile = openSync(logPath, 'wx');
  const started = performance.now();
  let processScope = title;
  const heartbeat = setInterval(() => {
    log('info', processScope, `Codex still running (${Math.floor((performance.now() - started) / 1000)}s elapsed)`);
    onHeartbeat?.();
  }, 30_000).unref();
  try {
    const child = spawn(executable, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    if (child.pid) {
      processScope = `${title} | PID ${child.pid}`;
      writeSync(logFile, `${JSON.stringify({ type: 'scheduler.process.started', title, pid: child.pid,
        started_at: new Date().toISOString(), cwd, timeout_ms: timeout, model: model || 'CLI default' })}\n`);
      log('info', processScope, `Process started with model ${model || 'CLI default'}. Log file ${logPath}`);
    }
    let timedOut = false;
    let completionCleanup = false;
    let completionTimer;
    const deadline = setTimeout(() => {
      timedOut = true;
      log('warn', processScope, 'Codex timeout reached. Stopping the build process tree.');
      stopProcessTree(child);
    }, timeout).unref();
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let logWriteFailed = false;
    const appendLog = (chunk) => {
      if (logWriteFailed) return;
      try {
        writeSync(logFile, chunk);
      } catch {
        logWriteFailed = true;
        child.kill();
      }
    };
    child.stdout.on('data', appendLog);
    child.stderr.on('data', appendLog);
    lines.on('line', (line) => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      logCodexEvent(event, processScope, log);
      if (onPhase) {
        const phase = readPhase(event);
        if (phase) onPhase(phase);
      }
      if (event?.type !== 'turn.completed' || !resultPath || completionTimer) return;
      onTurnCompleted?.();
      log('info', processScope, 'Build turn finished. Waiting for Codex to exit.');
      completionTimer = setTimeout(() => {
        let result;
        try { result = JSON.parse(readFileSync(resultPath, 'utf8')); } catch { return; }
        if (!['built', 'blocked', 'planned'].includes(result?.status)) return;
        if (result.status !== 'blocked' && typeof result.plan_path !== 'string') return;
        completionCleanup = true;
        clearTimeout(deadline);
        log('warn', processScope, 'Codex saved its final result but stayed open. Stopping the process tree and validating the build.');
        stopProcessTree(child);
      }, completionGraceMs).unref();
    });
    child.stdin.on('error', (error) => {
      // Codex may exit before reading its input. The child exit status still reports the failure.
      if (error.code !== 'EPIPE') log('warn', processScope, 'Could not send the build prompt to Codex.');
    });
    child.stdin.end(input);
    let code, signal;
    try {
      [[code, signal]] = await Promise.all([once(child, 'close'), once(lines, 'close')]);
    } finally {
      clearTimeout(deadline);
      clearTimeout(completionTimer);
    }
    if (timedOut) throw Object.assign(new Error('Codex execution timed out. See codex.log.'), { code: 'ETIMEDOUT' });
    if (logWriteFailed) throw new Error('Could not write codex.log.');
    if (code !== 0 && !completionCleanup) throw new Error(`Codex ${signal ? `stopped (${signal})` : `exited with code ${code}`}. See codex.log.`);
  } finally {
    clearInterval(heartbeat);
    closeSync(logFile);
  }
}

async function runBuild(report, assessment, directory, command, launch, log, scope, limits, progress,
  { planOnly, approvedPlan } = {}) {
  const model = process.env.CODEX_MODEL?.trim();
  const modelArgs = model ? ['--model', model] : [];
  const checkout = join(directory, 'checkout');
  const git = (...args) => command('git', ['-C', checkout, ...args]);
  log('info', scope, `Preparing isolated checkout at ${report.base_sha.slice(0, 8)}`);
  const windowsConfig = process.platform === 'win32' ? ['--config', 'core.longpaths=true'] : [];
  try {
    command('git', ['clone', ...windowsConfig, '--no-checkout', '--', `https://github.com/${report.repository}.git`, checkout]);
    git('checkout', '--detach', report.base_sha);
    git('submodule', 'update', '--init', '--recursive');
  } catch (error) {
    if (error.code === 'ETIMEDOUT') throw error;
    throw new Error('Git could not prepare the checkout or initialize its submodules.', { cause: error });
  }
  const accepted = readFileSync(localFile(checkout, assessment.ticket_path), 'utf8');
  if (approvedPlan) {
    const planFile = join(checkout, approvedPlan.path);
    const frontmatter = approvedPlan.contents.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? '';
    const status = [...frontmatter.matchAll(/^status:[ \t]*(\S+)[ \t]*\r?$/gm)];
    if (status.length !== 1 || !['draft', 'ready-for-dev'].includes(status[0][1])) {
      throw new Error('The approved plan must have a valid BMad planning status.');
    }
    const ready = approvedPlan.contents.replace(frontmatter,
      frontmatter.replace(/^status:[ \t]*draft(?=[ \t]*\r?$)/m, 'status: ready-for-dev'));
    mkdirSync(dirname(planFile), { recursive: true });
    const evidence = approvedPlan.eventId ? `**Plan approval event:** ${approvedPlan.eventId}\n` : '';
    writeFileSync(planFile, `${ready.trimEnd()}\n\n**Plan approval:** ${approvedPlan.url}\n${evidence}`, { flag: 'wx' });
  }
  localFile(checkout, `${buildSkill}/SKILL.md`);
  localFile(checkout, runtime);

  log('info', scope, 'Rendering the installed BMad build workflow');
  const workflow = command('uv', ['run', '--no-cache', runtime, '--project-root', '.', '--skill', buildSkill],
    { cwd: checkout, env: buildEnvironment() });
  if (!workflow.trim() || /^HALT:/m.test(workflow)) throw new Error('BMad could not render its build workflow.');

  const prompt = [
    planOnly
      ? `The scheduler selects plan-only mode. Use the BMad planning steps to prepare an implementation plan for ${assessment.ticket_path}. The scheduler already prepared and checked out the accepted revision. This is a read-only session. Skip Git actions or workflow steps that require filesystem writes. Return the full Markdown as plan_markdown and set plan_path to ${planOnly}. The scheduler will write the file. Include status: draft in the BMad frontmatter, one **Ticket:** line, and one nonempty <frozen-after-approval> block. Return planned or blocked.`
      : approvedPlan
        ? `The scheduler selects approved-plan mode. The sole workflow entry point is the existing BMad plan at ${approvedPlan.path}. In Step 1, set plan_file to that file and take the ready-for-dev plan-file early exit to implementation. Do not dispatch a ticket or run tickets.py find or mark. Read ${assessment.ticket_path} only as the accepted requirements linked by the plan. The scheduler verified approval at ${approvedPlan.url}. Preserve the existing ticket link, approval evidence, and frozen intent.`
        : `Implement the requirements in ${assessment.ticket_path} for ${report.repository} issue #${assessment.issue_number}.`,
    ...(!approvedPlan ? [buildIntent(assessment.ticket_path, accepted)] : []),
    'The scheduler verified eligibility from the default branch. Use the accepted ticket as the implementation scope. Read repository guidance and perform the project ticket preflight before editing.',
    planOnly ? 'Use only the planning part of the rendered bmad-build-auto workflow below.'
      : 'Follow the rendered bmad-build-auto workflow below. Its entry point has already been rendered. Record the plan, implementation, and verification outcomes on disk.',
    'Send concise commentary updates to the scheduler when preflight, planning, implementation, testing, and review start or finish, and when blocked. Include observed results and the next action. While waiting for a subagent or long-running check, report what you are waiting for when you have new information. Keep secrets out of progress messages. The scheduler displays these updates live.',
    ...(progress ? ['The scheduler has enabled POD4_PROGRESS. Follow the rendered workflow instructions for structured phase updates.'] : []),
    'Leave all edits uncommitted in this checkout. At finalization, preserve the verified working tree and Auto Run Result instead of staging or committing. Keep publishing and GitHub mutations out of this run.',
    ...(!planOnly ? ['Return blocked for incomplete or failed verification. For a verified build, return built with the checkout-relative plan_path that contains the Auto Run Result.'] : []),
    `Finish within ${limits.timeoutMinutes} minutes of Codex execution across at most ${limits.maxAttempts} process attempts. Preserve progress on disk and halt as blocked when an approval, requirement, or environment dependency needs external action.`,
    '', workflow,
  ].join('\n');

  const schemaFile = join(directory, 'result-schema.json');
  writeFileSync(schemaFile, JSON.stringify(planOnly ? {
    ...schema,
    required: [...schema.required, 'plan_markdown'],
    properties: { ...schema.properties, status: { type: 'string', enum: ['planned', 'blocked'] },
      plan_markdown: { type: ['string', 'null'] } },
  } : schema));
  const deadline = performance.now() + limits.timeoutMinutes * 60_000;
  let resultFile;
  let attempts = 0;
  for (let attempt = 1; attempt <= limits.maxAttempts; attempt += 1) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) throw new Error('Codex execution timeout reached.');
    if (git('rev-parse', 'HEAD').trim() !== report.base_sha) throw new Error('Checkout HEAD changed. Review required before retry.');
    const suffix = attempt === 1 ? '' : `-attempt-${attempt}`;
    resultFile = join(directory, `codex-result${suffix}.json`);
    attempts = attempt;
    progress?.('build.attempt.started', { attempt, max_attempts: limits.maxAttempts });
    log('info', scope, `Starting Codex attempt ${attempt}/${limits.maxAttempts}, ${Math.ceil(remaining / 1000)}s remaining`);
    try {
      await launch(process.platform === 'win32' ? 'codex.exe' : 'codex', ['exec', ...modelArgs, '--json', '--sandbox', planOnly ? 'read-only' : 'workspace-write',
    '--ephemeral', '--ignore-user-config', '-c', planOnly ? 'approval_policy="never"' : 'approval_policy="on-request"', '-c', 'approvals_reviewer="auto_review"',
    '-c', 'sandbox_workspace_write.network_access=false',
    '-c', 'shell_environment_policy.exclude=["OPENAI_API_KEY","CODEX_API_KEY"]',
    '--output-schema', schemaFile, '--output-last-message', resultFile, '-'],
      { cwd: checkout, input: attempt === 1 ? prompt : `${prompt}\nThis is process attempt ${attempt}. Inspect the existing plan, files, and verification evidence before continuing the same work.`,
        env: buildEnvironment({ codex: true }), timeout: remaining,
        logPath: join(directory, `codex${suffix}.log`), log, scope, model, resultPath: resultFile,
        onPhase: progress && ((phase) => progress('build.phase', { attempt, ...phase })),
        onHeartbeat: progress && (() => progress('build.heartbeat', { attempt })),
        onTurnCompleted: progress && (() => progress('build.attempt.turn-completed', { attempt })),
        title: `${report.repository} | Issue #${assessment.issue_number} | BMad build | Attempt ${attempt}/${limits.maxAttempts}` });
      break;
    } catch (error) {
      progress?.('build.attempt.failed', { attempt, timed_out: error.code === 'ETIMEDOUT' });
      if (error.code === 'ETIMEDOUT' || attempt === limits.maxAttempts) {
        log('error', scope, error.code === 'ETIMEDOUT' ? 'Execution timeout reached.' : 'Maximum Codex attempts reached.');
        throw error;
      }
      log('warn', scope, 'Codex process failed. Retrying with the existing checkout and remaining time.');
    }
  }

  progress?.('build.verifying', { attempt: attempts });
  if (git('rev-parse', 'HEAD').trim() !== report.base_sha) throw new Error('Codex changed the checkout HEAD. Review the isolated checkout.');
  const result = JSON.parse(readFileSync(resultFile, 'utf8'));
  if (result.status === 'blocked') return { status: 'blocked', attempts, reason: 'BMad reported a blocked build. See the checkout and Codex log.' };
  if (planOnly) {
    if (result.status !== 'planned' || result.plan_path !== planOnly || !result.plan_markdown?.trim()) {
      throw new Error('Codex did not return the expected plan.');
    }
    const path = join(checkout, planOnly);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, result.plan_markdown, { flag: 'wx' });
    return { status: 'planned', plan_path: planOnly };
  }
  verifyBuiltPlan(checkout, result, git);
  return { status: 'built', attempts, plan_path: result.plan_path };
}

export async function prepareHighRiskPlan(report, assessment, directory, planPath, { command = run,
  launch = launchCodex, log = logStep, progress, ...options } = {}) {
  mkdirSync(directory, { recursive: true });
  return runBuild(report, assessment, directory, command, launch, log, `Issue #${assessment.issue_number}`,
    validateBuildLimits(options), progress, { planOnly: planPath });
}

function verifyBuiltPlan(checkout, result, git) {
  const plan = readFileSync(localFile(checkout, result.plan_path), 'utf8')
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n');
  const frontmatter = plan.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
  const autoResult = plan.split(/^## Auto Run Result[ \t]*\n/m)[1]?.split(/^##[ \t]+/m)[0] ?? '';
  if (result.status !== 'built' || !/^status:\s*built\s*$/m.test(frontmatter)
      || !/^Status:[ \t]*built(?:\.[ \t]+\S[^\n]*|\.?)?[ \t]*$/m.test(autoResult)
      || !git('status', '--porcelain').trim()) {
    throw new Error('Could not verify a built plan and local changes.');
  }
  const tasks = plan.split(/^## Tasks & Acceptance[^\n]*\n/m)[1]?.split(/^##[ \t]+/m)[0] ?? '';
  if (/^[ \t]*[-*][ \t]+\[ \]/m.test(tasks)) throw new Error('Build plan has unfinished acceptance tasks.');
}

function verifyExistingBuild(report, assessment, directory, command, log, scope, limits) {
  const checkout = join(directory, 'checkout');
  const git = (...args) => command('git', ['-C', checkout, ...args]);
  const files = readdirSync(directory).filter((name) => /^codex-result(?:-attempt-\d+)?\.json$/.test(name))
    .sort((a, b) => Number(b.match(/attempt-(\d+)/)?.[1] ?? 1) - Number(a.match(/attempt-(\d+)/)?.[1] ?? 1));
  if (!files.length) throw new Error('Existing run has no final result. It may still be running or need recovery.');
  let result;
  try { result = JSON.parse(readFileSync(join(directory, files[0]), 'utf8')); }
  catch { throw new Error('Existing run has an incomplete final result.'); }
  if (result.status !== 'built') throw new Error(`Existing run is ${result.status || 'incomplete'}. Review required.`);
  if (git('rev-parse', 'HEAD').trim() !== report.base_sha) throw new Error('Existing build baseline differs from the current assessment.');
  verifyBuiltPlan(checkout, result, git);
  const accepted = git('show', `${report.base_sha}:${assessment.ticket_path}`);
  if (readFileSync(localFile(checkout, assessment.ticket_path), 'utf8').replaceAll('\r\n', '\n') !== accepted.replaceAll('\r\n', '\n')) {
    throw new Error('Accepted requirements changed in the existing checkout.');
  }
  const packagePath = join(checkout, 'package.json');
  if (!existsSync(packagePath)) throw new Error('Existing build needs manual verification because no npm checks are configured.');
  const scripts = JSON.parse(readFileSync(packagePath, 'utf8')).scripts ?? {};
  const checks = ['test', 'lint', 'typecheck', 'build', 'test:e2e'].filter((name) => typeof scripts[name] === 'string');
  if (!checks.includes('test')) throw new Error('Existing build needs a configured test command before reuse.');
  const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const deadline = performance.now() + limits.timeoutMinutes * 60_000;
  const env = projectCheckEnvironment();
  for (const check of checks) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) throw new Error('Existing build verification timeout reached.');
    log('info', scope, `Checking build with npm run ${check}`);
    command(process.execPath, [npmCli, 'run', check], { cwd: checkout, env, timeout: remaining, maxBuffer: 16 * 1024 * 1024 });
  }
  return { status: 'built', reused: true, plan_path: result.plan_path, verified_checks: checks };
}

export async function buildEligibleIssues(report, { buildRoot = resolve('.pod4-builds'), command = run,
  launch = launchCodex, log = logStep, progress, recheckNewBuilds = false, approvedPlans = new Map(), ...options } = {}) {
  const limits = validateBuildLimits(options);
  const results = [];
  const candidates = report.issue_assessments.filter(({ issue_number, automation_allowed, requires_human_review, risk_level, plan_approval_required }) =>
    (automation_allowed && !requires_human_review && ['low', 'medium'].includes(risk_level))
      || (plan_approval_required && approvedPlans.has(issue_number)));
  for (const assessment of candidates) {
    const scope = `Issue #${assessment.issue_number}`;
    const approvedPlan = approvedPlans.get(assessment.issue_number);
    const issueDirectory = resolve(buildRoot, report.repository.toLowerCase(), `issue-${assessment.issue_number}`);
    const directory = approvedPlan ? `${issueDirectory}-${approvedPlan.sha}` : issueDirectory;
    const result = { issue_number: assessment.issue_number, directory };
    const record = progress && ((type, fields) => progress(type, { issue_number: assessment.issue_number, ...fields }));
    record?.('build.started');
    try {
      mkdirSync(dirname(directory), { recursive: true });
      try {
        mkdirSync(directory);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        record?.('build.verifying', { existing: true });
        log('info', scope, 'Existing build found. Verifying completion and rerunning project checks.');
        try {
          Object.assign(result, verifyExistingBuild(report, assessment, directory, command, log, scope, limits));
          log('ok', scope, 'Existing task verified complete. Reusing the build.');
        } catch (verificationError) {
          const reason = verificationError.status !== undefined || verificationError.code
            ? 'Existing build verification failed. Review the checkout and rerun the project checks.' : verificationError.message;
          Object.assign(result, { status: 'blocked', reason });
          log('warn', scope, reason);
        }
        continue;
      }
      Object.assign(result, await runBuild(report, assessment, directory, command, launch, log, scope, limits, record, { approvedPlan }));
      if (recheckNewBuilds && result.status === 'built') {
        record?.('build.verifying');
        const { verified_checks } = verifyExistingBuild(report, assessment, directory, command, log, scope, limits);
        result.verified_checks = verified_checks;
      }
      log(result.status === 'built' ? 'ok' : 'warn', scope, `BMad build ${result.status}. Output saved to ${directory}`);
    } catch (error) {
      // Child-process errors can include the command and output. Keep those out of the scheduler report.
      const reason = error.code === 'ETIMEDOUT' ? 'Codex execution timeout reached.'
        : error.status !== undefined || error.code ? 'Build command or file operation failed.' : error.message;
      Object.assign(result, { status: error.code === 'ETIMEDOUT' ? 'timed-out' : 'failed', reason });
      log('error', scope, `${reason} Build directory ${directory}`);
    } finally {
      if (approvedPlan && result.status === 'built') {
        try {
          if (result.plan_path !== approvedPlan.path) throw new Error('The approved plan path changed.');
          const checkout = join(directory, 'checkout');
          verifyApprovedPlan(readFileSync(localFile(checkout, result.plan_path), 'utf8'), approvedPlan, assessment.ticket_path);
        } catch {
          result.status = 'blocked';
          result.reason = 'The implementation changed or removed the approved plan.';
        }
      }
      record?.('build.finished', { status: result.status, reused: result.reused === true });
      results.push(result);
    }
  }
  return results;
}
