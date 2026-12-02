import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logStep } from './log-step.mjs';
import { parseArguments, runUntilStopped } from './run-scheduler.mjs';
import { buildEligibleIssues, prepareHighRiskPlan, validateBuildLimits } from './run-ticket-builds.mjs';
import { advanceHighRiskPlans, publishBuiltIssues, sensitivePath } from './publish-ticket-builds.mjs';
import { openWorkflowProgress } from './workflow-progress.mjs';

const allowedLevels = new Set(['low', 'medium', 'high']);
const defaultRiskTerms = [
  'authentication', 'authorization', 'credential', 'secret', 'database migration',
  'destructive data', 'breaking API', 'infrastructure', 'production deployment',
  'architecture', 'financial transaction', 'personally identifiable', 'exploit', 'intrusion',
];
const defaultStoryLabels = ['story', 'type:story'];
const defaultBugLabels = ['bug', 'type:bug'];
const defaultInactiveLabels = ['legacy', 'lagecy', 'status:in-progress', 'status:human-review', 'status:pr-created',
  'status:validation-pending', 'status:validation-failed', 'status:failed', 'status:completed'];
const implementationBranch = /^pod4\/issue-([1-9]\d*)$/;
const closingReference = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/)|(?:([\w.-]+\/[\w.-]+))?#)([1-9]\d*)\b/gi;

function labelsFor(issue) {
  return (issue.labels ?? []).map(({ name }) => name.toLowerCase());
}

function closingIssues(pr, repository) {
  return [...(pr.body ?? '').matchAll(closingReference)]
    .filter(([, urlRepo, shorthandRepo]) => (urlRepo ?? shorthandRepo ?? repository).toLowerCase() === repository.toLowerCase())
    .map(([, , , number]) => Number(number));
}

function pullRequestsForBranch(github, repository, branch, base, state = 'all') {
  const [owner] = repository.split('/');
  return github(`repos/${repository}/pulls?state=${state}&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(base)}&per_page=100`, true);
}

async function mergedImplementation(github, repository, base, issueNumber) {
  const branch = `pod4/issue-${issueNumber}`;
  const repo = repository.toLowerCase();
  const prs = await pullRequestsForBranch(github, repository, branch, base, 'closed');
  return prs.filter((pr) => pr.state === 'closed' && Number.isFinite(Date.parse(pr.merged_at))
    && Number.isSafeInteger(pr.number) && pr.number > 0
    && pr.base?.ref === base && pr.base.repo?.full_name?.toLowerCase() === repo
    && pr.head?.ref === branch && pr.head.repo?.full_name?.toLowerCase() === repo
    && /^Type:[ \t]*implementation[ \t]*$/im.test(pr.body ?? '') && closingIssues(pr, repository).includes(issueNumber))
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))[0];
}

function assess(issue, issueType, riskLevel, reason) {
  return {
    issue_number: issue.number,
    issue_type: issueType,
    assessment_stage: 'issue',
    risk_level: riskLevel,
    reason,
    requires_human_review: !['low', 'medium'].includes(riskLevel),
    automation_allowed: ['low', 'medium'].includes(riskLevel),
  };
}

function ticketPath(issue, directory) {
  const links = [...(issue.body ?? '').matchAll(/^(?:\*\*Ticket:\*\*[ \t]+([^\s]+)|\*\*Repository ticket:\*\*[ \t]+\[([^\s\]]+)\]\(https:\/\/github\.com\/[^\s)]+\))[ \t]*$/gm)];
  const paths = new Set(links.map(([, plainPath, linkedPath]) => plainPath ?? linkedPath));
  const [path] = paths;
  if (paths.size === 1 && path.startsWith(`${directory}/`) && /^[\w./-]+\.md$/.test(path)
      && !path.split('/').some((part) => ['', '.', '..'].includes(part))) return path;
}

function handoverStatuses(issue) {
  const body = (issue.body ?? '').replace(/<!-- ticket-requirements:start -->[\s\S]*?<!-- ticket-requirements:end -->/g, '');
  const handovers = body.split(/^#{1,6}[ \t]+/m).slice(1)
    .filter((section) => /^Progress[ \t]+&[ \t]+Handover[ \t]*\r?\n/i.test(section));
  return handovers.flatMap((section) => [...section.matchAll(/^[ \t]*(?:[-*][ \t]+)?\*\*Status:\*\*[ \t]*([^\r\n]+)/gim)]
    .map((match) => match[1].trim().toLowerCase()));
}

function issueSkipReason(issue, activeIssues, inactiveLabels, limitReached) {
  if (activeIssues.has(issue.number)) return 'Already linked to an open pull request.';
  const labels = labelsFor(issue);
  const inactiveLabel = labels.find((label) => inactiveLabels.has(label));
  if (inactiveLabel) return `Has ${inactiveLabel}.`;
  if (handoverStatuses(issue).some((status) => status !== 'not started')) return 'Progress & Handover does not show Not Started.';
  if (limitReached) return 'Assessment limit reached for this pass.';
}

export function assessIssue(issue, ticket, riskTerms = defaultRiskTerms,
  { storyLabels = defaultStoryLabels, bugLabels = defaultBugLabels } = {}) {
  const labels = labelsFor(issue);
  const isStory = storyLabels.some((label) => labels.includes(label.toLowerCase()));
  const isBug = bugLabels.some((label) => labels.includes(label.toLowerCase()));
  if (isStory === isBug) {
    return assess(issue, null, 'unknown', 'Issue type is missing, conflicting, or unsupported.');
  }
  const type = isStory ? 'story' : 'bug';
  const field = type === 'story' ? 'risk' : 'severity';

  const acceptedFields = [...(ticket ?? '').matchAll(/^(?:\*\*(Risk|Severity):\*\*[ \t]*([^\r\n]*)|#{2,6}[ \t]+(Severity)[ \t]*\r?\n(?:[ \t]*\r?\n)*([^\r\n]+))/gim)];
  const [, inlineField, inlineValue, headingField, headingValue] = acceptedFields[0] ?? [];
  const acceptedLevel = (inlineValue ?? headingValue)?.trim().match(/^([a-z]+)(?:[ \t]+[-–—].*)?$/i)?.[1].toLowerCase();
  const issueLinks = ticket?.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+(?=$|[\s)>\]#.,])/g) ?? [];
  if (!issueLinks.includes(issue.html_url)
      || acceptedFields.length !== 1 || (inlineField ?? headingField)?.toLowerCase() !== field) {
    return assess(issue, type, 'unknown', 'The accepted default-branch ticket or reciprocal issue link could not be verified.');
  }
  if (acceptedLevel === 'high' || (type === 'bug' && acceptedLevel === 'critical')) {
    const text = [issue.title, issue.body, ticket].join('\n').toLowerCase();
    const excluded = [...defaultRiskTerms, ...riskTerms].some((term) => text.includes(term.toLowerCase()));
    return { ...assess(issue, type, 'high', 'The accepted ticket requires human review.'),
      ...(!excluded && { plan_approval_required: true }) };
  }
  if (!allowedLevels.has(acceptedLevel)) return assess(issue, type, 'unknown', 'The accepted ticket classification is unknown or invalid.');

  const text = [issue.title, issue.body, ticket].join('\n').toLowerCase();
  const matched = riskTerms.find((term) => text.includes(term.toLowerCase()));
  if (matched) return assess(issue, type, 'high', `Matched high-risk term ${matched}.`);
  return assess(issue, type, acceptedLevel, 'Classification read from the accepted ticket.');
}

export async function planIssuePass({ github, repository, ticketDirectory = 'docs/tickets', maxIssues = 10,
  riskTerms = defaultRiskTerms, storyLabels, bugLabels, inactiveLabels = defaultInactiveLabels,
  checkMerged = false, runId = randomUUID(), log = logStep, progress }) {
  log('info', 'Repository', `Starting read-only run ${runId} for ${repository}`);
  const endpoint = `repos/${repository}`;
  const { default_branch: baseBranch } = await github(endpoint);
  const { sha: baseSha } = await github(`${endpoint}/commits/${encodeURIComponent(baseBranch)}`);
  log('ok', 'Repository', `Using ${baseBranch} at ${baseSha.slice(0, 8)}`);

  log('info', 'Pull requests', 'Loading open pull requests on the default branch');
  const pullRequests = await github(`${endpoint}/pulls?state=open&base=${encodeURIComponent(baseBranch)}&per_page=100`, true);
  const pending = [];
  const activeIssues = new Set();
  for (const pr of pullRequests) {
    for (const issueNumber of closingIssues(pr, repository)) activeIssues.add(issueNumber);
    const number = pr.head.repo?.full_name?.toLowerCase() === repository.toLowerCase()
      && pr.head.ref.match(implementationBranch)?.[1];
    if (!number) continue;
    activeIssues.add(Number(number));
    log('info', `PR #${pr.number}`, `Checking changed files and current head for issue #${number}`);
    let reason = 'Contextual pull request assessment and required checks still need verification.';
    let level = 'unknown';
    let paths = [];
    let autoMergeEnabled = false;
    try {
      const files = await github(`${endpoint}/pulls/${pr.number}/files?per_page=100`, true);
      const latest = await github(`${endpoint}/pulls/${pr.number}`);
      if (latest.head.sha !== pr.head.sha || files.length !== latest.changed_files) {
        reason = 'The pull request head changed or GitHub did not return the full list of files.';
      } else {
        paths = files.flatMap(({ filename, previous_filename }) => [filename, previous_filename].filter(Boolean));
        if (paths.some((path) => sensitivePath.test(path))) {
          level = 'high';
          reason = 'The pull request touches a sensitive path.';
        } else if (latest.auto_merge && !latest.draft) {
          autoMergeEnabled = true;
          reason = 'GitHub auto-merge is enabled and waits for required checks and reviews.';
        }
      }
    } catch {
      reason = 'Could not verify the pull request files and current head.';
    }
    pending.push({ issue_number: Number(number), pr_number: pr.number, assessed_commit_sha: pr.head.sha,
      assessment_stage: 'pull_request', risk_level: level, affected_paths: paths, reason,
      requires_human_review: !autoMergeEnabled, automation_allowed: false,
      ...(autoMergeEnabled ? { auto_merge_enabled: true } : {}) });
    progress?.(autoMergeEnabled ? 'pull-request.auto-merge-enabled' : 'pull-request.review-required',
      { issue_number: Number(number), pr_number: pr.number, risk_level: level });
    log(autoMergeEnabled ? 'ok' : 'warn', `PR #${pr.number}`, autoMergeEnabled ? reason : `${level} risk. ${reason}`);
  }
  log('ok', 'Pull requests', `Checked ${pending.length} scheduled PR(s) across ${pullRequests.length} open PR(s)`);

  log('info', 'Issues', `Loading open issues and assessing up to ${maxIssues} ticket(s)`);
  const records = await github(`${endpoint}/issues?state=open&sort=created&direction=asc&per_page=100`, true);
  const issues = records.filter((record) => !record.pull_request);
  const assessments = [];
  const skipped = [];
  const completion = [];
  const inactiveLabelsSet = new Set(inactiveLabels.map((label) => label.toLowerCase()));
  for (const issue of issues) {
    const scope = `Issue #${issue.number}`;
    const issueProgress = { issue_number: issue.number, issue_title: issue.title };
    const skipReason = issueSkipReason(issue, activeIssues, inactiveLabelsSet, assessments.length + completion.length >= maxIssues);
    if (skipReason) {
      skipped.push({ issue_number: issue.number, reason: skipReason });
      progress?.('issue.skipped', issueProgress);
      log('info', scope, `Skipped. ${skipReason}`);
      continue;
    }
    const path = ticketPath(issue, ticketDirectory);
    log('info', scope, path ? `Checking accepted ticket ${path}` : 'Checking labels and ticket reference');
    let ticket;
    if (path) {
      try {
        const file = await github(`${endpoint}/contents/${path}?ref=${encodeURIComponent(baseSha)}`);
        if (file.type === 'file' && file.encoding === 'base64') ticket = Buffer.from(file.content, 'base64').toString('utf8');
      } catch {
        const reason = 'Could not read the accepted ticket.';
        assessments.push(assess(issue, null, 'unknown', reason));
        progress?.('issue.assessed', { ...issueProgress, risk_level: 'unknown', automation_allowed: false });
        log('warn', scope, reason);
        continue;
      }
    }
    const assessment = assessIssue(issue, ticket, riskTerms, { storyLabels, bugLabels });
    if (checkMerged && (assessment.automation_allowed || assessment.plan_approval_required)) {
      let result;
      try {
        const pr = await mergedImplementation(github, repository, baseBranch, issue.number);
        if (pr) result = { issue_number: issue.number, pr_number: pr.number, merged_at: pr.merged_at, status: 'pending' };
      } catch {
        result = { issue_number: issue.number, status: 'blocked', reason: 'Could not check for an already merged implementation PR.' };
      }
      if (result) {
        completion.push(result);
        const reason = result.reason ?? `Implementation PR #${result.pr_number} already merged into ${baseBranch}.`;
        skipped.push({ issue_number: issue.number, reason });
        progress?.('issue.skipped', issueProgress);
        log(result.status === 'blocked' ? 'warn' : 'info', scope, reason);
        continue;
      }
    }
    assessments.push({ ...assessment, ticket_path: path, issue_title: issue.title });
    progress?.('issue.assessed', { ...issueProgress, risk_level: assessment.risk_level,
      automation_allowed: assessment.automation_allowed, plan_approval_required: assessment.plan_approval_required });
    const outcome = assessment.requires_human_review ? 'Human review needed' : 'Eligible for automation';
    log(assessment.requires_human_review ? 'warn' : 'ok', scope, `${outcome} (${assessment.risk_level} risk)`);
  }
  const eligible = assessments.filter(({ automation_allowed }) => automation_allowed).length;
  log('ok', 'Summary', `${issues.length} open issue(s), ${assessments.length} assessed, ${skipped.length} skipped. ${eligible} eligible, ${assessments.length - eligible} need review.`);
  return { run_id: runId, dry_run: true, repository, base_branch: baseBranch, base_sha: baseSha,
    pending_pull_requests: pending, open_issue_count: issues.length, issue_assessments: assessments, skipped_issues: skipped,
    ...(checkMerged ? { issue_completion_results: completion } : {}) };
}

export async function completeMergedIssues(report, { github, closeIssue, log = logStep, progress }) {
  const results = [];
  for (const candidate of report.issue_completion_results) {
    const result = { ...candidate };
    const endpoint = `repos/${report.repository}/issues/${result.issue_number}`;
    if (result.status === 'pending') {
      try {
        const issue = await github(endpoint);
        if (issue.state === 'closed') {
          result.status = 'already-closed';
        } else if (issue.state === 'open' && !issue.pull_request) {
          const events = await github(`${endpoint}/events?per_page=100`, true);
          if (events.some(({ event, created_at }) => event === 'reopened' && !(Date.parse(created_at) < Date.parse(result.merged_at)))) {
            Object.assign(result, { status: 'skipped', reason: 'The issue was reopened after the PR merged.' });
          } else {
            const closed = await closeIssue(endpoint, { state: 'closed', state_reason: 'completed' });
            if (closed.state !== 'closed' || closed.state_reason !== 'completed') throw new Error('Issue closure was not confirmed.');
            result.status = 'closed';
          }
        } else {
          throw new Error('The issue state could not be verified.');
        }
      } catch {
        Object.assign(result, { status: 'blocked', reason: 'Could not confirm issue completion. Check GitHub access and Issues write permission.' });
      }
    }
    const message = result.reason ?? `Issue complete after merge of PR #${result.pr_number}.`;
    log(result.status === 'blocked' ? 'warn' : result.status === 'skipped' ? 'info' : 'ok', `Issue #${result.issue_number}`, message);
    progress?.('issue.completion.finished', result);
    results.push(result);
  }
  return results;
}

function readGitHub(endpoint, paginate = false) {
  const pagination = paginate ? ['--paginate', '--slurp'] : [];
  const args = ['api', '--hostname', 'github.com', '--method', 'GET', ...pagination, endpoint];
  const result = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }));
  return paginate ? result.flat() : result;
}

function readPublicationPullRequests(repository, branch, base) {
  return pullRequestsForBranch(readGitHub, repository, branch, base);
}

function writeGitHub(endpoint, method, fields) {
  if (method === 'DELETE') {
    execFileSync('gh', ['api', '--hostname', 'github.com', '--method', method, endpoint], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
    });
    return;
  }
  return JSON.parse(execFileSync('gh', ['api', '--hostname', 'github.com', '--method', method, endpoint, '--input', '-'], {
    input: JSON.stringify(fields), encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000,
  }));
}

function createPullRequest(repository, fields) {
  return writeGitHub(`repos/${repository}/pulls`, 'POST', fields);
}

export async function verifyAutoMergeSetup(github, repository, baseBranch) {
  const endpoint = `repos/${repository}`;
  const requiredPolicy = 'POD 4 / Ticket review policy';
  const branch = encodeURIComponent(baseBranch);
  const { allow_auto_merge, allow_squash_merge } = await github(endpoint);
  if (allow_auto_merge !== true || allow_squash_merge !== true) {
    throw new Error('Enable auto-merge and squash merging in GitHub Settings > General before publishing.');
  }
  const { protected: isProtected, protection } = await github(`${endpoint}/branches/${branch}`);
  if (isProtected === true && protection?.required_status_checks?.contexts?.includes(requiredPolicy)) return;
  const rules = await github(`${endpoint}/rules/branches/${branch}`);
  if (isProtected !== true || !rules.some(({ type, parameters }) => type === 'required_status_checks'
      && parameters?.required_status_checks?.some(({ context }) => context === requiredPolicy))) {
    throw new Error(`Require ${requiredPolicy} on ${baseBranch} in GitHub Settings > Rules or Branches before publishing.`);
  }
}

async function main(args) {
  const scheduled = args[0] === '--schedule';
  const build = args[Number(scheduled)] === '--build';
  let modeArgs = Number(scheduled) + Number(build);
  let publicationFlag;
  while (build && ['--publish', '--publish-drafts'].includes(args[modeArgs])) {
    publicationFlag = args[modeArgs++];
  }
  const publish = Boolean(publicationFlag);
  const checkMerged = publicationFlag === '--publish';
  const workerArgs = args.slice(modeArgs);
  const [repositoryArg, configPath, ...extra] = workerArgs;
  const repository = repositoryArg ?? process.env.GH_REPO;
  const usage = 'Usage: node scripts/plan-issue-pass.mjs [--schedule] [--build [--publish | --publish-drafts]] [OWNER/REPO [CONFIG.json]]\nSet GH_REPO to omit OWNER/REPO.';
  if (workerArgs.length === 1 && ['--help', '-h'].includes(repositoryArg)) {
    console.log(usage);
    return;
  }
  if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repository ?? '') || extra.length
      || ['.', '..'].includes(repository.split('/')[1])) {
    throw new Error(usage);
  }
  const config = configPath ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  const { ticketDirectory, planDirectory, maxIssues, riskTerms, storyLabels, bugLabels, inactiveLabels, build: buildConfig = {} } = config;
  if (!buildConfig || typeof buildConfig !== 'object' || Array.isArray(buildConfig)) throw new Error('build must be a configuration object.');
  const buildLimits = validateBuildLimits(buildConfig);
  const invalidList = [riskTerms, storyLabels, bugLabels, inactiveLabels].some((list) => list !== undefined
    && (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string' || !entry.trim())));
  if ([ticketDirectory, planDirectory].some((directory) => directory !== undefined
      && (typeof directory !== 'string' || !/^[\w-]+(?:\/[\w-]+)*$/.test(directory)))
      || (maxIssues !== undefined && (!Number.isSafeInteger(maxIssues) || maxIssues < 1))
      || invalidList) {
    throw new Error('Use relative ticketDirectory and planDirectory paths, a positive integer maxIssues, and string arrays for riskTerms and labels.');
  }
  const mode = build ? 'build' : 'dry-run';
  if (scheduled) {
    const flags = build ? ['--build', ...(publish ? [publicationFlag] : [])] : [];
    const command = ['--', process.execPath, fileURLToPath(import.meta.url), ...flags, ...workerArgs];
    await runUntilStopped({
      ...parseArguments(command),
      recordSchedule(runId, type, fields) {
        const progress = openWorkflowProgress({ runId, repository, mode, existing: true });
        progress?.(type, fields);
      },
    });
    return;
  }
  const runId = process.env.POD4_SCHEDULER_RUN_ID ?? randomUUID();
  const progress = openWorkflowProgress({ runId, repository, mode });
  progress?.('run.started');
  try {
    const report = await planIssuePass({ github: readGitHub, repository, ticketDirectory, maxIssues, riskTerms,
      storyLabels, bugLabels, inactiveLabels, checkMerged, runId, progress });
    if (build) {
      report.dry_run = false;
      if (checkMerged) {
        report.issue_completion_results = await completeMergedIssues(report, { github: readGitHub, progress,
          closeIssue: (endpoint, fields) => writeGitHub(endpoint, 'PATCH', fields) });
        if (report.issue_completion_results.some(({ status }) => status === 'blocked')) process.exitCode = 1;
      }
      let approvedPlans;
      if (checkMerged) {
        const { approvals, results } = await advanceHighRiskPlans(report, {
          github: readGitHub, writeIssue: writeGitHub, planDirectory, ticketDirectory, progress,
          prepare: (current, assessment, directory, path, onProgress) =>
            prepareHighRiskPlan(current, assessment, directory, path, {
              ...buildLimits, progress: (type, fields) => onProgress(type.replace(/^build\./, 'plan.'), fields),
            }),
        });
        approvedPlans = approvals;
        report.plan_results = results;
        if (results.some(({ status }) => status === 'blocked')) process.exitCode = 1;
      }
      report.build_results = await buildEligibleIssues(report, { ...buildLimits, progress, recheckNewBuilds: publish, approvedPlans });
      if (report.build_results.some(({ status }) => ['failed', 'blocked', 'timed-out'].includes(status))) process.exitCode = 1;
      if (publish) {
        report.publish_results = await publishBuiltIssues(report, { readPullRequests: readPublicationPullRequests,
          createPullRequest, draft: publicationFlag === '--publish-drafts', ticketDirectory, planDirectory, progress, approvedPlans,
          verifySetup: () => verifyAutoMergeSetup(readGitHub, repository, report.base_branch) });
        if (report.publish_results.some(({ status }) => status === 'blocked')) process.exitCode = 1;
      }
    }
    progress?.('run.finished', { status: process.exitCode ? 'needs-attention' : 'completed' });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    progress?.('run.finished', { status: 'failed' });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    logStep('error', 'Issue pass', error.message);
    process.exitCode = 1;
  }
}
