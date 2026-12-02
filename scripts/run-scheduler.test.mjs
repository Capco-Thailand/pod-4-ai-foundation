import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArguments, runScheduler } from './run-scheduler.mjs';

test('parses a portable command and preserves its arguments', () => {
  assert.deepEqual(parseArguments(['--', 'node', 'a worker.mjs', '--dry-run']), {
    command: 'node',
    commandArgs: ['a worker.mjs', '--dry-run'],
    intervalMs: 60_000,
  });
  assert.equal(parseArguments(['--interval-seconds', '2', '--', 'node']).intervalMs, 2000);
  for (const seconds of ['0', '-1', '0.5', 'abc', '2147484']) {
    assert.throws(() => parseArguments(['--interval-seconds', seconds, '--', 'node']), /whole number/);
  }
  assert.throws(() => parseArguments(['node']), /Usage/);
  assert.throws(() => parseArguments(['--']), /Usage/);
});

test('runs immediately, waits between jobs, and continues after a failure', async (t) => {
  t.mock.method(console, 'error', () => {});
  const shutdown = new AbortController();
  const runIds = [];
  let firstFinishedAt;

  const completion = runScheduler({ intervalMs: 20, signal: shutdown.signal }, async (_, __, runId) => {
    runIds.push(runId);
    if (runIds.length === 1) {
      await delay(30);
      firstFinishedAt = performance.now();
      throw new Error('worker failed');
    }
    shutdown.abort();
  });

  assert.equal(runIds.length, 1);
  await completion;
  assert.equal(runIds.length, 2);
  assert.notEqual(runIds[0], runIds[1]);
  assert.ok(performance.now() - firstFinishedAt >= 15);
  const messages = console.error.mock.calls.map(({ arguments: [message] }) => message);
  assert.ok(messages.some((message) => /ERROR.*Run failed \(worker failed\)/.test(message)));
  assert.ok(messages.some((message) => /INFO.*Next run/.test(message)));
});

test('shutdown waits for the active job and prevents a subsequent job', async (t) => {
  t.mock.method(console, 'error', () => {});
  const shutdown = new AbortController();
  let finish;
  const activeJob = new Promise((resolve) => { finish = resolve; });
  const worker = t.mock.fn(() => activeJob);
  const completion = runScheduler({ intervalMs: 60_000, signal: shutdown.signal }, worker);

  shutdown.abort();
  assert.equal(await Promise.race([completion.then(() => 'stopped'), delay(1, 'running')]), 'running');
  finish();
  await completion;
  assert.equal(worker.mock.callCount(), 1);
});

test('shutdown interrupts the wait between jobs', async (t) => {
  t.mock.method(console, 'error', () => {});
  const shutdown = new AbortController();
  const worker = t.mock.fn(async () => {});
  const recordSchedule = t.mock.fn();
  const completion = runScheduler({ intervalMs: 60_000, signal: shutdown.signal, recordSchedule }, worker);
  await delay(1);
  shutdown.abort();
  await completion;
  assert.equal(worker.mock.callCount(), 1);
  const [waiting, stopped] = recordSchedule.mock.calls.map(({ arguments: args }) => args);
  assert.equal(waiting[1], 'scheduler.waiting');
  assert.ok(Date.parse(waiting[2].next_at) > Date.now());
  assert.deepEqual(stopped, [waiting[0], 'scheduler.stopped']);
});
