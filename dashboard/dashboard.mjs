const byId = (id) => document.getElementById(id);
const runSelect = byId('run');
const filter = byId('filter');
const connection = byId('connection');
const shortcuts = [...byId('issue-shortcuts').querySelectorAll('button')];
const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const formatTime = (value) => formatter.format(new Date(value));
const statusLabels = {
  eligible: 'Eligible', queued: 'Waiting to build', 'human-review': 'Human review required',
  skipped: 'Skipped', preparing: 'Preparing checkout', building: 'Building',
  verifying: 'Verifying', retry: 'Attempt failed', built: 'Built locally',
  failed: 'Failed', blocked: 'Blocked', 'timed-out': 'Timed out',
  planning: 'Preparing plan', 'waiting-for-approval': 'Waiting for plan approval', approved: 'Plan approved',
  'plan-blocked': 'Plan preparation blocked',
  publishing: 'Preparing PR', published: 'PR available', 'publish-blocked': 'PR publication blocked',
  completed: 'Issue completed', 'completion-blocked': 'Issue completion blocked',
};
const runLabels = { completed: 'Completed', 'needs-attention': 'Needs attention', failed: 'Failed' };
const statusTones = {
  built: 'success',
  published: 'success', publishing: 'active', 'publish-blocked': 'attention',
  completed: 'success', 'completion-blocked': 'attention',
  preparing: 'active', building: 'active', verifying: 'active',
  planning: 'active', approved: 'active', 'waiting-for-approval': 'attention', 'plan-blocked': 'attention',
  'human-review': 'attention', retry: 'attention', failed: 'attention', blocked: 'attention', 'timed-out': 'attention',
};
for (const [value, label] of Object.entries({
  attention: 'Needs attention', active: 'In progress', success: 'Completed', ...statusLabels,
})) {
  if (value !== 'built') filter.add(new Option(label, value));
}

const timelineLabels = {
  'issue.assessed': (event) => event.plan_approval_required ? 'High risk · Plan approval workflow'
    : event.automation_allowed ? 'Eligible for automation' : 'Human review required',
  'issue.skipped': () => 'Skipped',
  'issue.completion.finished': ({ reason }) => reason ?? 'Issue completed after merge',
  'plan.started': () => 'Preparing implementation plan',
  'plan.finished': ({ status }) => statusLabels[status === 'blocked' ? 'plan-blocked' : status],
  'build.started': () => 'Preparing checkout',
  'build.attempt.started': ({ attempt, max_attempts }) => `Started attempt ${attempt} of ${max_attempts}`,
  'build.phase': ({ phase, state, attempt }) => `Attempt ${attempt} · ${phase} ${state}`,
  'build.attempt.failed': ({ attempt, timed_out }) => `Attempt ${attempt} ${timed_out ? 'timed out' : 'failed'}`,
  'build.attempt.turn-completed': () => 'Codex turn finished · Waiting for worker verification',
  'build.verifying': ({ existing }) => existing ? 'Rechecking existing build' : 'Verifying build result',
  'build.finished': ({ status, reused }) => reused ? 'Built locally · Existing build verified' : statusLabels[status],
  'publish.started': ({ draft }) => draft === false ? 'Preparing implementation PR' : 'Preparing draft PR',
  'publish.finished': ({ status, draft, reason }) => status === 'published'
    ? draft === false ? 'PR open · GitHub checks pending' : 'PR available'
    : reason ?? 'PR publication blocked',
};

let currentRun;
let selectedIssue;
let lastEvents = [];
let refreshing = false;
let historyKey;

function showConnection(message) {
  if (connection.textContent !== message) connection.textContent = message;
}

function runLabel({ repository, started_at, created_at, issue_number, issue_title, issue_count }) {
  const name = issue_title || (issue_number ? `Issue #${issue_number}` : repository ?? 'Workflow run');
  const remaining = issue_count > 1 ? ` +${issue_count - 1}` : '';
  return `${name}${remaining} · ${formatTime(started_at ?? created_at)}`;
}

function githubLink(repository, kind, number) {
  const label = `#${number}`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !Number.isSafeInteger(number) || number < 1) {
    return document.createTextNode(label);
  }
  const link = document.createElement('a');
  link.href = `https://github.com/${repository}/${kind}/${number}`;
  link.textContent = label;
  return link;
}

function render(events, { onlyRun = false } = {}) {
  const start = events[0];
  byId('overview').hidden = !start;
  if (!start) return;

  const finish = events.findLast(({ type }) => type === 'run.finished');
  const latest = events.at(-1).at;
  const stale = Date.now() - Date.parse(latest) > 150_000;
  const runStatus = finish ? runLabels[finish.status] : stale ? 'No recent progress' : 'Running';
  byId('run-title').textContent = `${start.repository} · ${start.mode === 'build' ? 'Build' : 'Dry run'}`;
  const schedule = events.at(-1);
  const nextRun = schedule.type === 'scheduler.waiting' && Date.parse(schedule.next_at) > Date.now()
    ? ` · Next run expected ${formatTime(schedule.next_at)}`
    : '';
  byId('run-status').textContent = `${runStatus} · Started ${formatTime(start.at)} · Last event ${formatTime(latest)}${nextRun}`;
  if (onlyRun) return;

  const issues = new Map();
  const prs = document.createDocumentFragment();
  for (const event of events) {
    const { type, issue_number: number } = event;
    if (type === 'pull-request.review-required' || type === 'pull-request.auto-merge-enabled') {
      const pr = document.createElement('li');
      const label = type === 'pull-request.auto-merge-enabled' ? 'Auto-merge enabled' : `${event.risk_level} risk`;
      pr.append('PR ', githubLink(start.repository, 'pull', event.pr_number), ` · Issue #${number} · ${label}`);
      prs.append(pr);
    }
    if (!Object.hasOwn(timelineLabels, type)) continue;
    const issue = issues.get(number) ?? { status: 'eligible', timeline: [] };
    issues.set(number, issue);
    issue.timeline.push(event);
    switch (type) {
      case 'issue.assessed':
        issue.status = event.automation_allowed ? (start.mode === 'build' ? 'queued' : 'eligible') : 'human-review';
        issue.risk = event.risk_level;
        break;
      case 'issue.skipped': issue.status = 'skipped'; break;
      case 'issue.completion.finished':
        issue.status = event.status === 'blocked' ? 'completion-blocked'
          : event.status === 'skipped' ? 'skipped' : 'completed';
        break;
      case 'build.started': issue.status = 'preparing'; break;
      case 'plan.started': issue.status = 'planning'; break;
      case 'plan.finished':
        issue.status = event.status === 'blocked' ? 'plan-blocked' : event.status;
        if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[a-f0-9]{40}\/[\w./-]+\.md$/.test(event.plan_url ?? '')) {
          issue.planUrl = event.plan_url;
        }
        break;
      case 'build.attempt.started': issue.status = 'building'; break;
      case 'build.attempt.failed': issue.status = 'retry'; break;
      case 'build.attempt.turn-completed':
      case 'build.verifying': issue.status = 'verifying'; break;
      case 'build.finished': issue.status = event.status; break;
      case 'publish.started': issue.status = 'publishing'; break;
      case 'publish.finished':
        issue.status = event.status === 'published' ? 'published' : 'publish-blocked';
        break;
    }
  }
  byId('pr-review').hidden = !prs.childElementCount;
  byId('pull-requests').replaceChildren(prs);

  const list = byId('issues');
  const activeIssueButton = list.contains(document.activeElement) ? document.activeElement.dataset.issue : undefined;
  const counts = { '': issues.size, attention: 0, active: 0, success: 0 };
  for (const { status } of issues.values()) {
    const tone = statusTones[status];
    if (tone) counts[tone]++;
  }
  for (const shortcut of shortcuts) {
    const { filter: value } = shortcut.dataset;
    shortcut.querySelector('span').textContent = counts[value];
    shortcut.setAttribute('aria-pressed', String(value === filter.value));
  }
  const priority = { attention: 0, active: 1, success: 3 };
  const visible = [...issues]
    .filter(([, { status }]) => !filter.value || status === filter.value || statusTones[status] === filter.value)
    .sort(([, a], [, b]) => (priority[statusTones[a.status]] ?? 2) - (priority[statusTones[b.status]] ?? 2));
  const rows = visible.map(([number, issue]) => {
    const row = document.createElement('li');
    const description = document.createElement('span');
    const phase = issue.timeline.findLast((event) => event.type === 'build.phase'
      || event.type === 'build.attempt.started');
    const identifier = document.createElement('strong');
    identifier.append('Issue ', githubLink(start.repository, 'issues', number));
    const chip = document.createElement('span');
    chip.className = 'status-chip';
    chip.dataset.tone = statusTones[issue.status] ?? 'neutral';
    chip.textContent = statusLabels[issue.status];
    description.className = 'issue-summary';
    description.append(identifier, chip);
    if (issue.planUrl) {
      const plan = document.createElement('a');
      plan.href = issue.planUrl;
      plan.textContent = 'View plan';
      description.append(plan);
    }
    const details = [];
    if (issue.status === 'waiting-for-approval') details.push('Review the plan, then add plan-approved on GitHub');
    if (issue.status === 'building' && phase?.phase) details.push(`${phase.phase} ${phase.state}`);
    if (issue.risk) details.push(`${issue.risk} risk`);
    if (details.length) {
      const metadata = document.createElement('span');
      metadata.className = 'issue-metadata';
      metadata.textContent = details.join(' · ');
      description.append(metadata);
    }
    const button = document.createElement('button');
    const expanded = number === selectedIssue;
    button.textContent = expanded ? 'Hide timeline' : 'View timeline';
    button.dataset.issue = number;
    button.setAttribute('aria-label', `Timeline for issue #${number}`);
    button.setAttribute('aria-controls', `issue-detail-${number}`);
    button.setAttribute('aria-expanded', String(expanded));
    button.addEventListener('click', () => {
      selectedIssue = number === selectedIssue ? undefined : number;
      render(lastEvents);
    });
    const line = document.createElement('div');
    line.className = 'issue-line';
    line.append(description, button);
    const timeline = document.createElement('ol');
    timeline.className = 'issue-timeline';
    timeline.id = `issue-detail-${number}`;
    timeline.hidden = !expanded;
    if (expanded) {
      for (const event of issue.timeline) {
        const entry = document.createElement('li');
        const time = document.createElement('time');
        time.dateTime = event.at;
        time.textContent = formatTime(event.at);
        const activity = event.type === 'issue.assessed' && issue.planUrl
          ? { ...event, plan_approval_required: true }
          : event;
        entry.append(time, ` · ${timelineLabels[event.type](activity)}`);
        if (['publish.finished', 'issue.completion.finished'].includes(event.type) && event.pr_number) {
          entry.append(' · PR ', githubLink(start.repository, 'pull', event.pr_number));
        }
        timeline.append(entry);
      }
    }
    row.append(line, timeline);
    return row;
  });
  list.replaceChildren(...rows);
  if (activeIssueButton) [...list.querySelectorAll('button')].find((button) => button.dataset.issue === activeIssueButton)?.focus();
  byId('empty-issues').textContent = visible.length ? '' : issues.size ? 'No issues match this status.' : 'No issues recorded yet.';
}

async function get(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const { runs } = await get('/api/runs');
    const requested = runSelect.value;
    const options = runs.map((run) => [runLabel(run), run.id]);
    const key = JSON.stringify(options);
    if (key !== historyKey) {
      const choices = options.map(([label, id]) => new Option(label, id));
      runSelect.replaceChildren(new Option('Follow recent activity', ''), ...choices);
      runSelect.value = runs.some(({ id }) => id === requested) ? requested : '';
      historyKey = key;
    }
    runSelect.disabled = !runs.length;
    const recent = runs.reduce((latest, run) => !latest || run.updated_at > latest.updated_at ? run : latest, undefined);
    const id = runSelect.value || recent?.id;
    if (!id) {
      currentRun = undefined;
      lastEvents = [];
      render(lastEvents);
      showConnection('No workflow runs yet.');
      return;
    }
    const { events } = await get(`/api/runs/${encodeURIComponent(id)}`);
    const onlyRun = id === currentRun && events.length === lastEvents.length;
    if (id !== currentRun) selectedIssue = undefined;
    currentRun = id;
    lastEvents = events;
    render(events, { onlyRun });
    showConnection(events.length ? (runSelect.value ? 'Viewing run history' : 'Following recent activity') : 'Waiting for workflow events…');
  } catch {
    showConnection('Could not refresh workflow progress. Retrying…');
  } finally {
    refreshing = false;
  }
}

runSelect.addEventListener('change', refresh);
filter.addEventListener('change', () => render(lastEvents));
for (const shortcut of shortcuts) {
  shortcut.addEventListener('click', () => {
    filter.value = shortcut.dataset.filter;
    render(lastEvents);
  });
}
refresh();
setInterval(refresh, 5000);
