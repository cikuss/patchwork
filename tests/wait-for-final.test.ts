import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendMessage } from '../src/messaging/board.js';
import { RunFailedError, waitForFinal } from '../src/supervisor/wait-for-final.js';

let directory: string;
let boardPath: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-wait-'));
  boardPath = join(directory, 'board.jsonl');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('waitForFinal', () => {
  it('returns the final message addressed to the supervisor', async () => {
    const final = await appendMessage(boardPath, {
      from: 'integrator',
      to: 'supervisor',
      type: 'final',
      payload: { title: 'T', scene: 'S' },
    });
    await expect(waitForFinal(boardPath, { timeoutMs: 1_000 })).resolves.toEqual(final);
  });

  it('fails fast with the error an agent reported', async () => {
    await appendMessage(boardPath, {
      from: 'coder',
      to: 'supervisor',
      type: 'status',
      payload: { error: 'coder failed: rate limited' },
    });
    await expect(waitForFinal(boardPath, { timeoutMs: 60_000 })).rejects.toThrow(
      'coder failed: rate limited',
    );
  });

  it('fails fast when a worker dies without reporting', async () => {
    const workers = new AbortController();
    workers.abort(new Error('reviewer exited unexpectedly (code 1)'));
    await expect(
      waitForFinal(boardPath, { timeoutMs: 60_000, signal: workers.signal }),
    ).rejects.toThrow(/reviewer exited unexpectedly/);
  });

  it('times out when nothing happens', async () => {
    await expect(
      waitForFinal(boardPath, { timeoutMs: 30, pollIntervalMs: 5 }),
    ).rejects.toBeInstanceOf(RunFailedError);
  });
});

it('rejects unauthorized handoffs and enforces the budget at submission', async () => {
  const post = (from: string) =>
    appendMessage(boardPath, { from, to: 'supervisor', type: 'final', payload: {} });
  await post('other');
  const final = await post('integrator');
  await post('other');
  await expect(waitForFinal(boardPath, { timeoutMs: 100, maxMessages: 1 })).rejects.toThrow(
    /budget/,
  );
  await expect(waitForFinal(boardPath, { timeoutMs: 100, maxMessages: 2 })).resolves.toEqual(final);
});
