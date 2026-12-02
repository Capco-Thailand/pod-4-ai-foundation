import { appendFileSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { logStep } from './log-step.mjs';

export function openWorkflowProgress({ runId, repository, mode, directory = resolve('.pod4-progress'), log = logStep,
  existing = false }) {
  let path;
  try {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) throw new Error('Invalid run ID.');
    path = join(directory, `${runId}.jsonl`);
    if (!existing) mkdirSync(directory, { recursive: true });
    closeSync(openSync(path, existing ? 'r+' : 'wx', 0o600));
  } catch {
    log('warn', 'Workflow progress', 'Could not create the run event file. The issue pass will continue.');
    return;
  }

  let writeFailed = false;
  return (type, details) => {
    if (writeFailed) return;
    try {
      const event = { version: 1, type, at: new Date().toISOString(), run_id: runId, repository, mode, ...details };
      appendFileSync(path, `${JSON.stringify(event)}\n`);
    } catch {
      writeFailed = true;
      log('warn', 'Workflow progress', 'Could not append to the run event file. The issue pass will continue.');
    }
  };
}
