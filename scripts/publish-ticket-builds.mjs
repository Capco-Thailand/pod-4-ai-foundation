import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { logStep } from './log-step.mjs';

export const sensitivePath = /(?:^|\/)(?:\.github|\.agents|\.codex|_bmad|migrations|infra|terraform|secrets?)(?:\/|$)|\.(?:tf|pem|key)$/i;
const credentialPath = /(?:^|\/)(?:\.env(?!\.example$)(?:\.[^/]+)?|\.npmrc|id_(?:rsa|ed25519))(?:\/|$)|\.(?:p12|pfx)$/i;
const writeCredentials = /^(?:GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|OPENAI_API_KEY|CODEX_API_KEY)$/i;
const credentials = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
const templatePaths = ['.github/', '', 'docs/'].flatMap((directory) =>
  ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md'].map((name) => directory + name));
const defaultTemplate = 'Type:\n\nIssue:\n\n## Changes\n\n## Verification\n\n## Handover';

export function projectCheckEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !writeCredentials.test(key)));
}

function run(executable, args, options = {}) {
  return execFileSync(executable, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], ...options });
}

function planIntent(contents, ticket) {
  const plan = contents.replaceAll('\r\n', '\n');
  const links = [...plan.matchAll(/^\*\*Ticket:\*\*[ \t]+(\S+)[ \t]*$/gm)];
  const sections = [...plan.matchAll(/^<frozen-after-approval\b[^>\n]*>\n([\s\S]*?)^<\/frozen-after-approval>[ \t]*$/gm)];
  if (links.length !== 1 || links[0][1] !== ticket || sections.length !== 1 || !sections[0][1].trim()) {
    throw new Error('The plan needs the accepted ticket link and one nonempty frozen intent block.');
  }
  return sections[0][1];
}

function pendingPlanIntent(contents, ticket, { published = false } = {}) {
  const metadata = contents.replaceAll('\r\n', '\n').match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
  const statuses = [...metadata.matchAll(/^status:[ \t]*(\S+)[ \t]*$/gm)];
  if (statuses.length !== 1 || !['draft', ...(published ? ['ready-for-dev'] : [])].includes(statuses[0][1])) {
    throw new Error('The plan must have a valid BMad planning status.');
  }
  if (/^\*\*Plan approval:\*\*/mi.test(contents)) throw new Error('The pending plan already contains an approval link.');
  return planIntent(contents, ticket);
}

export function verifyApprovedPlan(contents, approval, ticket) {
  if (planIntent(contents, ticket) !== planIntent(approval.contents, ticket)) {
    throw new Error('The plan intent differs from the approved revision.');
  }
  const links = [...contents.matchAll(/^\*\*Plan approval:\*\*[ \t]+(\S+)[ \t]*\r?$/gm)];
  if (links.length !== 1 || links[0][1] !== approval.url) throw new Error('The approved plan link changed.');
  const events = [...contents.matchAll(/^\*\*Plan approval event:\*\*[ \t]+(\d+)[ \t]*\r?$/gm)];
  if (approval.eventId && (events.length !== 1 || events[0][1] !== String(approval.eventId))) {
    throw new Error('The plan approval label event changed.');
  }
}

export async function advanceHighRiskPlans(report, { github, writeIssue, prepare, command = run, progress, log = logStep,
  buildRoot = resolve('.pod4-builds'), planDirectory = 'docs/implementation-plan', ticketDirectory = 'docs/tickets' }) {
  const approvals = new Map();
  const results = [];
  const endpoint = `repos/${report.repository}`;
  const remote = `https://github.com/${report.repository}.git`;
  const base = `refs/heads/${report.base_branch}`;
  const remoteGit = (args, cwd) => command('git', [...credentials, ...args], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  let schedulerUser;
  for (const assessment of report.issue_assessments.filter((entry) => entry.plan_approval_required)) {
    const number = assessment.issue_number;
    const record = (type, fields) => progress?.(type, { issue_number: number, ...fields });
    const branch = `pod4/plan-${number}-${report.base_sha}`;
    const ref = `refs/heads/${branch}`;
    const path = `${planDirectory}/issue-${number}.md`;
    const result = { issue_number: number, branch, status: 'waiting-for-approval' };
    try {
      const refs = new Map(remoteGit(['ls-remote', '--refs', remote, base, ref]).trim().split('\n')
        .filter(Boolean).map((line) => line.trim().split('\t').reverse()));
      if (refs.get(base) !== report.base_sha) throw new Error('The target branch advanced during the plan pass.');
      let sha = refs.get(ref);
      if (!sha) {
        record('plan.started');
        const root = join(buildRoot, report.repository.toLowerCase());
        mkdirSync(root, { recursive: true });
        const directory = mkdtempSync(join(root, `plan-${number}-`));
        const prepared = await prepare(report, assessment, directory, path, record);
        if (prepared.status !== 'planned') throw new Error('BMad could not prepare an implementation plan.');
        const checkout = join(directory, 'checkout');
        const git = (args, options) => command('git', ['-C', checkout, ...args], options);
        if (git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']) !== `?? ${path}\0`) {
          throw new Error('The plan-only checkout contains unexpected changes.');
        }
        const { tree, files } = buildTree(report, assessment, { ...prepared, directory }, git, ticketDirectory, planDirectory);
        if (files.length !== 1 || !/^100(?:644|755) blob /.test(git(['ls-tree', tree, '--', path]))) {
          throw new Error('The plan must be a single regular Markdown file.');
        }
        pendingPlanIntent(git(['show', `${tree}:${path}`]), assessment.ticket_path);
        sha = git(['commit-tree', tree, '-p', report.base_sha, '-m', `Plan issue #${number}`]).trim();
        remoteGit(['push', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${ref}:`, remote, `${sha}:${ref}`], checkout);
      }
      result.plan_sha = sha;
      result.plan_url = `https://github.com/${report.repository}/blob/${sha}/${path}`;
      const issueEndpoint = `${endpoint}/issues/${number}`;
      schedulerUser ??= (await github('user')).login?.toLowerCase();
      if (!schedulerUser) throw new Error('The scheduler could not identify its GitHub account.');
      const comments = await github(`${issueEndpoint}/comments?per_page=100`, true);
      const announcement = comments.findLast((comment) => comment.user?.login?.toLowerCase() === schedulerUser
        && /^Plan ready: [a-f0-9]{40}\r?$/m.test(comment.body ?? ''));
      const events = await github(`${issueEndpoint}/events?per_page=100`, true);
      const label = events.filter((event) => ['labeled', 'unlabeled'].includes(event.event)
        && event.label?.name === 'plan-approved')
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id).at(-1);
      const announcedSha = announcement?.body.match(/^Plan ready: ([a-f0-9]{40})\r?$/m)?.[1];
      if (announcedSha !== sha) {
        if (label?.event === 'labeled') await writeIssue(`${issueEndpoint}/labels/plan-approved`, 'DELETE');
        const changes = announcedSha
          ? `\n\nThe plan revision changed. [Compare with the previous plan](https://github.com/${report.repository}/compare/${announcedSha}...${sha}) before approving again.`
          : '';
        await writeIssue(`${issueEndpoint}/comments`, 'POST', {
          body: `Plan ready: ${sha}\n\n[Review the implementation plan](${result.plan_url}), then add the \`plan-approved\` label.${changes}`,
        });
      } else if (refs.has(ref) && label?.event === 'labeled'
          && Date.parse(label.created_at) > Date.parse(announcement.updated_at)
          && label.actor?.type === 'User' && /^[\w-]+$/.test(label.actor.login)
          && Number.isSafeInteger(label.id)
          && Number.isSafeInteger(announcement.id)) {
        const revision = await github(`${endpoint}/commits/${sha}`);
        if (revision.parents?.length !== 1 || revision.parents[0].sha !== report.base_sha
            || revision.files?.length !== 1 || revision.files[0].filename !== path || revision.files[0].status !== 'added') {
          throw new Error('The published plan commit does not match the expected plan-only change.');
        }
        const entry = await github(`${endpoint}/contents/${path}?ref=${sha}`);
        if (entry.type !== 'file' || entry.encoding !== 'base64') throw new Error('The published plan is not a Markdown file.');
        const contents = Buffer.from(entry.content, 'base64').toString('utf8');
        pendingPlanIntent(contents, assessment.ticket_path, { published: true });
        const { permission } = await github(`${endpoint}/collaborators/${encodeURIComponent(label.actor.login)}/permission`);
        const url = `https://github.com/${report.repository}/issues/${number}#issuecomment-${announcement.id}`;
        if (['admin', 'maintain', 'write'].includes(permission) && announcement.html_url?.toLowerCase() === url.toLowerCase()) {
          approvals.set(number, { sha, path, contents, url, ref, eventId: label.id });
          result.status = 'approved';
        }
      }
    } catch {
      result.status = 'blocked';
      result.reason = 'Could not prepare or verify the High-risk implementation plan. Check the plan branch and GitHub permissions.';
    }
    record('plan.finished', { status: result.status, plan_sha: result.plan_sha, plan_url: result.plan_url });
    log(result.status === 'blocked' ? 'warn' : 'info', `Issue #${number}`,
      result.reason ?? `${result.status}: ${result.plan_url}`);
    results.push(result);
  }
  return { approvals, results };
}

function buildTree(report, assessment, result, git, ticketDirectory, planDirectory) {
  const indexDirectory = mkdtempSync(join(result.directory, 'publish-index-'));
  const index = join(indexDirectory, 'index');
  const env = { ...projectCheckEnvironment(), GIT_INDEX_FILE: index };
  const staged = (...args) => git(args, { env });
  try {
    staged('read-tree', report.base_sha);
    staged('add', '-A', '--', '.');
    const records = staged('diff', '--cached', '--raw', '-z', '--no-renames').split('\0');
    const plans = [];
    const files = [];
    let includesBuildPlan = false;
    for (let i = 0; i < records.length - 1; i += 2) {
      const [oldMode, newMode] = records[i].slice(1).split(' ');
      const path = records[i + 1];
      if (sensitivePath.test(path) || credentialPath.test(path) || [oldMode, newMode].includes('160000')) {
        throw new Error('The build touches a protected path or submodule. Publish it after manual review.');
      }
      if (path.toLowerCase().startsWith(`${ticketDirectory.toLowerCase()}/`)) {
        throw new Error('The build changes accepted requirements. Publish it after manual review.');
      }
      files.push(path);
      if (newMode === '000000') continue;
      if (path === result.plan_path.replaceAll('\\', '/')) includesBuildPlan = true;
      if (path.startsWith(`${planDirectory}/`) && path.endsWith('.md')) plans.push(path);
    }
    if (!includesBuildPlan || plans.length !== 1) {
      throw new Error(`Publication needs the verified plan and exactly one Markdown file under ${planDirectory}/.`);
    }
    const links = [...staged('show', `:${plans[0]}`).matchAll(/^\*\*Ticket:\*\*[ \t]+([^\s]+)[ \t]*\r?$/gm)];
    if (links.length !== 1 || links[0][1] !== assessment.ticket_path) {
      throw new Error('The implementation plan must link the accepted ticket on one **Ticket:** line.');
    }
    return { tree: staged('write-tree').trim(), files, handoverPath: plans[0] };
  } finally {
    rmSync(`${index}.lock`, { force: true });
    rmSync(index, { force: true });
    rmdirSync(indexDirectory);
  }
}

function readPullRequestTemplate(git, baseSha) {
  const records = git(['ls-tree', '-z', baseSha, '--', ...templatePaths]).split('\0');
  const files = new Set(records.filter((record) => /^100\d{3} blob /.test(record))
    .map((record) => record.split('\t')[1]));
  const path = templatePaths.find((candidate) => files.has(candidate));
  return path ? git(['show', `${baseSha}:${path}`]) : defaultTemplate;
}

function pullRequestBody(template, report, assessment, build, commit, files, handoverPath, planText, issueTitle) {
  let body = template.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trim();
  const typeLine = /^Type:[^\n]*$/im;
  const issueLine = /^Issue:[^\n]*$/im;
  const type = 'Type: implementation';
  const issue = `Issue: #${build.issue_number}`;
  body = typeLine.test(body) ? body.replace(typeLine, type) : `${type}\n\n${body}`;
  body = issueLine.test(body) ? body.replace(issueLine, issue) : body.replace(typeLine, `${type}\n\n${issue}`);

  const fileUrl = (sha, path) => `https://github.com/${report.repository}/blob/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const autoResult = planText.replaceAll('\r\n', '\n').split(/^## Auto Run Result[ \t]*\n/m)[1]?.split(/^##[ \t]+/m)[0] ?? '';
  const plainText = (value) => value.replace(/[@#<>&]/g, (character) => `&#${character.charCodeAt(0)};`)
    .replace(/[\\`*_\[\]]/g, '\\$&');
  const summary = /^Status:[ \t]*built\.[ \t]+([^\n]+)/m.exec(autoResult)?.[1]?.trim();
  const implementation = /^-[ \t]+Files:[ \t]+([^\n]+)/im.exec(autoResult)?.[1]?.trim();
  const followup = /^-[ \t]+Follow-up recommended:[ \t]+([^\n]+)/im.exec(autoResult)?.[1]?.trim();
  const changes = [`[Issue #${build.issue_number}](https://github.com/${report.repository}/issues/${build.issue_number}) · [Accepted ticket](${fileUrl(report.base_sha, assessment.ticket_path)})`];
  if (summary || issueTitle) changes.push('', plainText((summary || issueTitle).slice(0, 1000)));
  if (implementation) changes.push('', '**Implementation details**', '', plainText(implementation.slice(0, 1000)));
  changes.push('', '**Files changed**', '',
    ...files.slice(0, 8).map((path) => '- `' + path.replace(/[\u0000-\u001f\u007f`]/g, encodeURIComponent) + '`'));
  if (files.length > 8) changes.push('', `See **Files changed** for all ${files.length} files.`);
  const checks = build.verified_checks?.length
    ? build.verified_checks.map((check) => `- \`npm run ${check}\` passed.`)
    : ['Local build verification passed. See the build plan for the recorded evidence.'];
  const planPath = build.plan_path.replaceAll('\\', '/');
  const handover = [`- [Implementation handover](${fileUrl(commit, handoverPath)})`];
  if (planPath !== handoverPath) handover.push(`- [Verified build plan](${fileUrl(commit, planPath)})`);
  if (followup) handover.push(`- Follow-up: ${plainText(followup.slice(0, 750))}`);
  handover.push('', `Closes #${build.issue_number}`);

  for (const [section, alias, lines] of [['Changes', 'Summary', changes], ['Verification', 'Evidence', checks], ['Handover', 'Handover', handover]]) {
    const heading = new RegExp(`^#{1,6}[ \\t]+(?:${section}|${alias})[ \\t]*$`, 'im');
    const content = lines.join('\n');
    body = heading.test(body) ? body.replace(heading, (match) => `${match}\n\n${content}`) : `${body}\n\n## ${section}\n\n${content}`;
  }
  return `${body.trim()}\n`;
}

export async function publishBuiltIssues(report, { command = run, readPullRequests, createPullRequest, draft = true,
  verifySetup, ticketDirectory = 'docs/tickets', planDirectory = 'docs/implementation-plan', log = logStep, progress,
  approvedPlans = new Map() } = {}) {
  const results = [];
  let setup;
  for (const build of report.build_results) {
    if (build.status !== 'built') continue;
    const number = build.issue_number;
    const scope = `Issue #${number}`;
    const branch = `pod4/issue-${number}`;
    const result = { issue_number: number, branch };
    const record = (type, fields) => progress?.(type, { issue_number: number, ...fields });
    record('publish.started', { draft });
    log('info', scope, draft ? 'Preparing draft PR' : 'Preparing implementation PR for auto-merge');
    let stage = 'github';
    try {
      const assessment = report.issue_assessments.find(({ issue_number }) => issue_number === number);
      const approved = assessment?.plan_approval_required ? approvedPlans.get(number) : undefined;
      if (!draft) {
        if (!approved && (!assessment?.automation_allowed || assessment.requires_human_review || !['low', 'medium'].includes(assessment.risk_level))) {
          throw new Error('Automatic publication requires an eligible ticket or a verified High-risk plan approval.');
        }
        await (setup ??= verifySetup());
      }
      stage = 'git';
      const checkout = join(build.directory, 'checkout');
      const git = (args, options) => command('git', ['-C', checkout, ...args], options);
      const remote = `https://github.com/${report.repository}.git`;
      const remoteGit = (...args) => git([...credentials, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
      const ref = `refs/heads/${branch}`;
      const base = `refs/heads/${report.base_branch}`;
      if (git(['rev-parse', 'HEAD']).trim() !== report.base_sha) {
        throw new Error('The checkout baseline changed before publishing.');
      }
      const { tree, files, handoverPath } = buildTree(report, assessment, build, git, ticketDirectory, planDirectory);
      let parent = report.base_sha;
      if (approved) {
        if (handoverPath !== approved.path) throw new Error('The approved plan is missing from the implementation.');
        verifyApprovedPlan(git(['show', `${tree}:${handoverPath}`]), approved, assessment.ticket_path);
        remoteGit('fetch', '--no-tags', remote, approved.ref);
        if (git(['rev-parse', 'FETCH_HEAD']).trim() !== approved.sha) throw new Error('The approved plan branch changed.');
        parent = approved.sha;
      }
      const refs = new Map(remoteGit('ls-remote', '--refs', remote, base, ref).trim().split('\n')
        .filter(Boolean).map((line) => line.trim().split('\t').reverse()));
      if (refs.get(base) !== report.base_sha) throw new Error('The target branch advanced before publishing. Review the build baseline.');

      stage = 'github';
      const prs = await readPullRequests(report.repository, branch, report.base_branch);
      let pr = prs.find(({ state }) => state === 'open');
      if (!pr && prs.length) throw new Error('A previous PR for this branch was closed. Review it before publishing again.');
      if (!pr) {
        stage = 'git';
        const pushed = refs.get(ref);
        const template = readPullRequestTemplate(git, report.base_sha);
        let commit = pushed;
        if (pushed) {
          remoteGit('fetch', '--no-tags', remote, ref);
          if (git(['rev-parse', 'FETCH_HEAD']).trim() !== pushed
              || git(['rev-list', '--parents', '-n', '1', pushed]).trim() !== `${pushed} ${parent}`
              || git(['rev-parse', `${pushed}^{tree}`]).trim() !== tree) {
            throw new Error('The existing remote branch differs from the verified build. Review it before publishing.');
          }
        } else {
          commit = git(['commit-tree', tree, '-p', parent, '-m', `Implement issue #${number}`]).trim();
        }
        const issueTitle = assessment?.issue_title?.replace(/\s+/g, ' ').trim()
          .replace(/^\[(?:bug|story|feature)\]\s*/i, '');
        const planText = git(['show', `${tree}:${build.plan_path.replaceAll('\\', '/')}`]);
        const body = pullRequestBody(template, report, assessment, build, commit, files, handoverPath, planText, issueTitle);
        if (!pushed) {
          // An empty expected value makes this a create-only push even if another process races us.
          remoteGit('push', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${ref}:`, remote, `${commit}:${ref}`);
        }
        stage = 'github';
        const title = issueTitle ? `${issueTitle.slice(0, 230)} (#${number})` : `Implement issue #${number}`;
        pr = await createPullRequest(report.repository, { draft, title, head: branch,
          base: report.base_branch, body });
        if (pr.draft !== draft) throw new Error('GitHub returned an unexpected PR draft state. Check the repository before retrying.');
      }
      if (!Number.isSafeInteger(pr.number) || pr.number < 1) throw new Error('GitHub did not return a valid PR number.');
      Object.assign(result, { status: 'published', pr_number: pr.number, draft: pr.draft,
        pr_url: `https://github.com/${report.repository}/pull/${pr.number}` });
      log('ok', scope, `PR #${pr.number} available at ${result.pr_url}`);
    } catch (error) {
      const reason = error.status !== undefined || error.code
        ? stage === 'git' ? 'Git publication failed. Check Git identity, authentication, and branch permissions.'
          : 'GitHub publication failed. Check PR write permissions and repository settings.'
        : error.message;
      Object.assign(result, { status: 'blocked', reason });
      log('warn', scope, reason);
    }
    results.push(result);
    record('publish.finished', { status: result.status, pr_number: result.pr_number, draft: result.draft, reason: result.reason });
  }
  return results;
}
