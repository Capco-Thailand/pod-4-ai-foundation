import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logStep } from './log-step.mjs';
import { parseArguments, runUntilStopped } from './run-scheduler.mjs';
import { buildEligibleIssues, validateBuildLimits } from './run-ticket-builds.mjs';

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
const sensitivePath = /(?:^|\/)(?:\.github|\.agents|\.codex|_bmad|migrations|infra|terraform|secrets?)(?:\/|$)|\.(?:tf|pem|key)$/i;
const closingReference = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/)|(?:([\w.-]+\/[\w.-]+))?#)([1-9]\d*)\b/gi;

function labelsFor(issue) {
  return (issue.labels ?? []).map(({ name }) => name.toLowerCase());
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
    return assess(issue, type, 'high', 'The accepted ticket requires human review.');
  }
  if (!allowedLevels.has(acceptedLevel)) return assess(issue, type, 'unknown', 'The accepted ticket classification is unknown or invalid.');

  const text = [issue.title, issue.body, ticket].join('\n').toLowerCase();
  const matched = riskTerms.find((term) => text.includes(term.toLowerCase()));
  if (matched) return assess(issue, type, 'high', `Matched high-risk term ${matched}.`);
  return assess(issue, type, acceptedLevel, 'Classification read from the accepted ticket.');
}

export async function planIssuePass({ github, repository, ticketDirectory = 'docs/tickets', maxIssues = 10,
  riskTerms = defaultRiskTerms, storyLabels, bugLabels, inactiveLabels = defaultInactiveLabels,
  runId = randomUUID(), log = logStep }) {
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
    for (const [, urlRepo, shorthandRepo, issueNumber] of (pr.body ?? '').matchAll(closingReference)) {
      if ((urlRepo ?? shorthandRepo ?? repository).toLowerCase() === repository.toLowerCase()) {
        activeIssues.add(Number(issueNumber));
      }
    }
    const number = pr.head.repo?.full_name?.toLowerCase() === repository.toLowerCase()
      && pr.head.ref.match(implementationBranch)?.[1];
    if (!number) continue;
    activeIssues.add(Number(number));
    log('info', `PR #${pr.number}`, `Checking changed files and current head for issue #${number}`);
    let reason = 'Contextual pull request assessment and required checks still need verification.';
    let level = 'unknown';
    let paths = [];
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
        }
      }
    } catch {
      reason = 'Could not verify the pull request files and current head.';
    }
    pending.push({ issue_number: Number(number), pr_number: pr.number, assessed_commit_sha: pr.head.sha,
      assessment_stage: 'pull_request', risk_level: level, affected_paths: paths, reason,
      requires_human_review: true, automation_allowed: false });
    log('warn', `PR #${pr.number}`, `${level} risk. ${reason}`);
  }
  log('ok', 'Pull requests', `Checked ${pending.length} scheduled PR(s) across ${pullRequests.length} open PR(s)`);

  log('info', 'Issues', `Loading open issues and assessing up to ${maxIssues} ticket(s)`);
  const records = await github(`${endpoint}/issues?state=open&sort=created&direction=asc&per_page=100`, true);
  const issues = records.filter((record) => !record.pull_request);
  const assessments = [];
  const skipped = [];
  const inactiveLabelsSet = new Set(inactiveLabels.map((label) => label.toLowerCase()));
  for (const issue of issues) {
    const scope = `Issue #${issue.number}`;
    const skipReason = issueSkipReason(issue, activeIssues, inactiveLabelsSet, assessments.length >= maxIssues);
    if (skipReason) {
      skipped.push({ issue_number: issue.number, reason: skipReason });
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
        log('warn', scope, reason);
        continue;
      }
    }
    const assessment = assessIssue(issue, ticket, riskTerms, { storyLabels, bugLabels });
    assessments.push({ ...assessment, ticket_path: path });
    const outcome = assessment.requires_human_review ? 'Human review needed' : 'Eligible for automation';
    log(assessment.requires_human_review ? 'warn' : 'ok', scope, `${outcome} (${assessment.risk_level} risk)`);
  }
  const eligible = assessments.filter(({ automation_allowed }) => automation_allowed).length;
  log('ok', 'Summary', `${issues.length} open issue(s), ${assessments.length} assessed, ${skipped.length} skipped. ${eligible} eligible, ${assessments.length - eligible} need review.`);
  return { run_id: runId, dry_run: true, repository, base_branch: baseBranch, base_sha: baseSha,
    pending_pull_requests: pending, open_issue_count: issues.length, issue_assessments: assessments, skipped_issues: skipped };
}

function readGitHub(endpoint, paginate = false) {
  const pagination = paginate ? ['--paginate', '--slurp'] : [];
  const args = ['api', '--hostname', 'github.com', '--method', 'GET', ...pagination, endpoint];
  const result = JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }));
  return paginate ? result.flat() : result;
}

async function main(args) {
  const scheduled = args[0] === '--schedule';
  const build = args[Number(scheduled)] === '--build';
  const workerArgs = args.slice(Number(scheduled) + Number(build));
  const [repositoryArg, configPath, ...extra] = workerArgs;
  const repository = repositoryArg ?? process.env.GH_REPO;
  const usage = 'Usage: node scripts/plan-issue-pass.mjs [--schedule] [--build] [OWNER/REPO [CONFIG.json]]\nSet GH_REPO to omit OWNER/REPO.';
  if (workerArgs.length === 1 && ['--help', '-h'].includes(repositoryArg)) {
    console.log(usage);
    return;
  }
  if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repository ?? '') || extra.length
      || ['.', '..'].includes(repository.split('/')[1])) {
    throw new Error(usage);
  }
  const config = configPath ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  const { ticketDirectory, maxIssues, riskTerms, storyLabels, bugLabels, inactiveLabels, build: buildConfig = {} } = config;
  if (!buildConfig || typeof buildConfig !== 'object' || Array.isArray(buildConfig)) throw new Error('build must be a configuration object.');
  const buildLimits = validateBuildLimits(buildConfig);
  const invalidList = [riskTerms, storyLabels, bugLabels, inactiveLabels].some((list) => list !== undefined
    && (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string' || !entry.trim())));
  if ((ticketDirectory !== undefined && !/^[\w-]+(?:\/[\w-]+)*$/.test(ticketDirectory))
      || (maxIssues !== undefined && (!Number.isSafeInteger(maxIssues) || maxIssues < 1))
      || invalidList) {
    throw new Error('Use a relative ticketDirectory, a positive integer maxIssues, and string arrays for riskTerms and labels.');
  }
  if (scheduled) {
    const flags = build ? ['--build'] : [];
    const command = ['--', process.execPath, fileURLToPath(import.meta.url), ...flags, ...workerArgs];
    await runUntilStopped(parseArguments(command));
    return;
  }
  const report = await planIssuePass({ github: readGitHub, repository, ticketDirectory, maxIssues, riskTerms,
    storyLabels, bugLabels, inactiveLabels,
    runId: process.env.POD4_SCHEDULER_RUN_ID });
  if (build) {
    report.dry_run = false;
    report.build_results = await buildEligibleIssues(report, buildLimits);
    if (report.build_results.some(({ status }) => ['failed', 'blocked', 'timed-out'].includes(status))) process.exitCode = 1;
  }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    logStep('error', 'Issue pass', error.message);
    process.exitCode = 1;
  }
}
