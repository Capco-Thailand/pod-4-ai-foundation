import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/dashboard.css', ['dashboard.css', 'text/css']],
  ['/dashboard.mjs', ['dashboard.mjs', 'text/javascript']],
]);
const runIdPattern = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const runFile = new RegExp(`^(${runIdPattern})\\.jsonl$`, 'i');
const runRoute = new RegExp(`^/api/runs/(${runIdPattern})$`, 'i');
const execFileAsync = promisify(execFile);
const issueKey = (repository, number) => `${repository.toLowerCase()}#${number}`;
const normalizeTitle = (title) => typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : '';

async function readIssueTitle(repository, number) {
  const { stdout } = await execFileAsync('gh', ['api', '--hostname', 'github.com', '--method', 'GET',
    `repos/${repository}/issues/${number}`, '--jq', '.title'], { encoding: 'utf8', timeout: 3500, maxBuffer: 32 * 1024 });
  return stdout;
}

async function readEvents(path) {
  const lines = (await readFile(path, 'utf8')).split('\n');
  lines.pop(); // The writer may still be appending this line.
  const events = [];
  for (const line of lines) {
    if (!line) continue;
    try {
      const event = JSON.parse(line);
      if (event && typeof event === 'object' && typeof event.type === 'string') events.push(event);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return events;
}

function summarizeRun(events) {
  const start = events.find(({ type }) => type === 'run.started');
  const issues = new Map();
  let firstBuild;
  let firstAssessment;
  for (const { type, issue_number: number, issue_title: title } of events) {
    if (!Number.isSafeInteger(number) || number < 1) continue;
    if (!issues.has(number)) issues.set(number, undefined);
    const cleaned = normalizeTitle(title);
    if (cleaned) issues.set(number, cleaned);
    if (type === 'build.started') firstBuild ??= number;
    if (type === 'issue.assessed') firstAssessment ??= number;
  }
  const primary = firstBuild ?? firstAssessment ?? issues.keys().next().value;
  return {
    repository: typeof start?.repository === 'string' ? start.repository : undefined,
    started_at: Number.isFinite(Date.parse(start?.at)) ? start.at : undefined,
    issue_number: primary,
    issue_title: issues.get(primary),
    issue_count: issues.size,
  };
}

export function createDashboard({ directory = resolve('.pod4-progress'), lookupIssueTitle = readIssueTitle } = {}) {
  const summaries = new Map();
  const lookups = new Map();
  let activeLookups = 0;

  async function historicalIssueTitle(repository, number) {
    if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repository) || ['.', '..'].includes(repository.split('/')[1])) return;
    const key = issueKey(repository, number);
    const cached = lookups.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.title;
    if (activeLookups >= 4) return;

    activeLookups++;
    const lookup = { expiresAt: Infinity };
    lookup.title = Promise.resolve().then(() => lookupIssueTitle(repository, number)).then(normalizeTitle)
      .catch(() => '').then((title) => {
        activeLookups--;
        if (!title) lookup.expiresAt = Date.now() + 60_000;
        return title;
      });
    lookups.set(key, lookup);
    return lookup.title;
  }

  async function listRuns() {
    const entries = await readdir(directory, { withFileTypes: true });
    const runs = await Promise.all(entries.filter((entry) => entry.isFile() && runFile.test(entry.name))
      .map(async ({ name }) => {
        const { birthtime, mtime, size } = await stat(join(directory, name));
        return { name, size, id: name.match(runFile)[1], created_at: birthtime.toISOString(), updated_at: mtime.toISOString() };
      }));
    const latest = runs.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);
    const current = new Set(latest.map(({ id }) => id));
    for (const id of summaries.keys()) if (!current.has(id)) summaries.delete(id);
    const summarized = await Promise.all(latest.map(async ({ name, size, ...run }) => {
      const cached = summaries.get(run.id);
      if (cached?.size === size && cached.updatedAt === run.updated_at) return { ...run, ...cached.summary };
      const summary = summarizeRun(await readEvents(join(directory, name)));
      summaries.set(run.id, { size, updatedAt: run.updated_at, summary });
      return { ...run, ...summary };
    }));
    const recordedTitles = new Map(summarized.toReversed().filter((run) => run.repository && run.issue_number && run.issue_title)
      .map(({ repository, issue_number, issue_title }) => [issueKey(repository, issue_number), issue_title]));
    return Promise.all(summarized.map(async (run) => {
      const { repository, issue_number: number } = run;
      if (run.issue_title || typeof repository !== 'string' || !number) return run;
      const title = recordedTitles.get(issueKey(repository, number)) ?? await historicalIssueTitle(repository, number);
      return title ? { ...run, issue_title: title } : run;
    }));
  }

  return createServer(async (request, response) => {
    function send(status, body, format = 'application/json') {
      response.writeHead(status, {
        'Content-Type': `${format}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      response.end(format === 'application/json' ? JSON.stringify(body) : body);
    }

    const path = request.url?.split('?')[0];
    if (request.method !== 'GET') return send(405, { error: 'Only GET is supported.' });
    try {
      const asset = assets.get(path);
      if (asset) return send(200, await readFile(new URL(`../dashboard/${asset[0]}`, import.meta.url)), asset[1]);
      if (path === '/api/runs') {
        const runs = await listRuns().catch((error) => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
        return send(200, { runs });
      }
      const id = path?.match(runRoute)?.[1];
      if (id) {
        const filename = `${id}.jsonl`;
        const entries = await readdir(directory, { withFileTypes: true });
        if (!entries.some((entry) => entry.name === filename && entry.isFile())) return send(404, { error: 'Run not found.' });
        const events = await readEvents(join(directory, filename));
        return send(200, { events });
      }
      return send(404, { error: 'Not found.' });
    } catch (error) {
      if (error.code === 'ENOENT') return send(404, { error: 'Run not found.' });
      return send(500, { error: 'Could not read workflow progress.' });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createDashboard();
  server.listen(4173, '127.0.0.1', () => console.log('Workflow Dashboard http://127.0.0.1:4173'));
}
