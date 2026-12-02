import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { logStep } from './log-step.mjs';

const usage = 'Usage: node scripts/run-scheduler.mjs [--interval-seconds SECONDS] -- EXECUTABLE [ARGS...]';
const defaultIntervalSeconds = 60;
const maxIntervalSeconds = Math.floor(2_147_483_647 / 1000);

export function parseArguments(args) {
  const separator = args.indexOf('--');
  const [command, ...commandArgs] = args.slice(separator + 1);
  if (!command || (separator !== 0 && (separator !== 2 || args[0] !== '--interval-seconds'))) {
    throw new Error(usage);
  }

  const seconds = separator === 0 ? String(defaultIntervalSeconds) : args[1];
  const intervalSeconds = Number(seconds);
  if (!/^\d+$/.test(seconds) || intervalSeconds < 1 || intervalSeconds > maxIntervalSeconds) {
    throw new Error(`--interval-seconds must be a whole number from 1 to ${maxIntervalSeconds}.`);
  }

  return { command, commandArgs, intervalMs: intervalSeconds * 1000 };
}

async function runCommand(command, commandArgs, runId) {
  const child = spawn(command, commandArgs, {
    env: { ...process.env, POD4_SCHEDULER_RUN_ID: runId },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const [code, signal] = await once(child, 'close');
  if (code !== 0) throw new Error(signal ? `terminated by ${signal}` : `exited with code ${code}`);
}

export async function runScheduler({ command, commandArgs, intervalMs, signal, recordSchedule }, runJob = runCommand) {
  while (!signal.aborted) {
    const runId = randomUUID();
    const started = performance.now();
    logStep('info', 'Scheduler', `Starting run ${runId}`);
    try {
      await runJob(command, commandArgs, runId);
      const elapsed = ((performance.now() - started) / 1000).toFixed(1);
      logStep('ok', 'Scheduler', `Run completed in ${elapsed}s`);
    } catch (error) {
      logStep('error', 'Scheduler', `Run failed (${error.message})`);
    }

    if (signal.aborted) break;
    logStep('info', 'Scheduler', `Next run in ${intervalMs / 1000}s`);
    recordSchedule?.(runId, 'scheduler.waiting', { next_at: new Date(Date.now() + intervalMs).toISOString() });
    try {
      await delay(intervalMs, undefined, { signal });
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
      recordSchedule?.(runId, 'scheduler.stopped');
    }
  }
}

async function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }

  await runUntilStopped(parseArguments(args));
}

export async function runUntilStopped(options) {
  const shutdown = new AbortController();
  const signals = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  function stop() {
    if (shutdown.signal.aborted) return;
    logStep('warn', 'Scheduler', 'Stopping the scheduler after the active job exits');
    shutdown.abort();
  }

  for (const signal of signals) process.on(signal, stop);
  try {
    logStep('info', 'Scheduler', 'Scheduler started. Press Ctrl+C to stop.');
    await runScheduler({ ...options, signal: shutdown.signal });
  } finally {
    for (const signal of signals) process.off(signal, stop);
    logStep('info', 'Scheduler', 'Scheduler stopped');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    logStep('error', 'Scheduler', error.message);
    process.exitCode = 1;
  }
}
