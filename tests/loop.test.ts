import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFailureError, runAgentLoop, type MessageHandler } from '../src/agents/loop.js';
import { appendMessage, readMessages } from '../src/messaging/board.js';
import { loadMemory } from '../src/messaging/memory.js';

let directory: string;
let boardPath: string;
let memoryPath: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-loop-'));
  boardPath = join(directory, 'shared', 'board.jsonl');
  memoryPath = join(directory, 'memory', 'editor.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function startLoop(handle: MessageHandler, signal?: AbortSignal) {
  return runAgentLoop({
    role: 'editor',
    boardPath,
    memoryPath,
    handle,
    pollIntervalMs: 5,
    signal,
    log: () => undefined,
  });
}

describe('agent loop', () => {
  it('keeps waiting through long quiet periods until work arrives', async () => {
    const handle = vi
      .fn<MessageHandler>()
      .mockResolvedValue({ summary: 'reviewed', inbound: 'task', reply: 'ok', stop: true });
    const loop = startLoop(handle);

    // Many poll intervals pass with nothing addressed to this agent.
    await sleep(150);
    expect(handle).not.toHaveBeenCalled();

    const task = await appendMessage(boardPath, {
      from: 'planner',
      to: 'editor',
      type: 'task',
      payload: {},
    });
    await loop;

    expect(handle.mock.calls[0]?.[0]).toEqual(task);
    expect((await loadMemory(memoryPath, 'editor')).seen).toEqual([task.id]);
  });

  it('stops on shutdown without a model call and ignores mail for others', async () => {
    const handle = vi
      .fn<MessageHandler>()
      .mockResolvedValue({ summary: 'ok', inbound: 'task', reply: 'ok' });
    await appendMessage(boardPath, { from: 'planner', to: 'coder', type: 'task', payload: {} });
    await appendMessage(boardPath, {
      from: 'supervisor',
      to: 'editor',
      type: 'shutdown',
      payload: {},
    });

    await startLoop(handle);

    expect(handle).not.toHaveBeenCalled();
  });

  it('gives the handler its own earlier turns as history', async () => {
    const handle = vi
      .fn<MessageHandler>()
      .mockResolvedValueOnce({ summary: 'one', inbound: 'first task', reply: 'first reply' })
      .mockResolvedValueOnce({ summary: 'two', inbound: 'second task', reply: 'done', stop: true });
    await appendMessage(boardPath, { from: 'planner', to: 'editor', type: 'task', payload: {} });
    await appendMessage(boardPath, { from: 'planner', to: 'editor', type: 'task', payload: {} });

    await startLoop(handle);

    expect(handle.mock.calls[0]?.[1].history).toEqual([]);
    expect(handle.mock.calls[1]?.[1].history).toEqual([
      { role: 'user', content: 'first task' },
      { role: 'assistant', content: 'first reply' },
    ]);
  });

  it('reports a handler failure to the supervisor and rejects', async () => {
    const task = await appendMessage(boardPath, {
      from: 'planner',
      to: 'editor',
      type: 'task',
      payload: {},
    });

    await expect(startLoop(() => Promise.reject(new Error('rate limited')))).rejects.toBeInstanceOf(
      AgentFailureError,
    );

    const report = (await readMessages(boardPath)).at(-1);
    expect(report).toMatchObject({
      from: 'editor',
      to: 'supervisor',
      type: 'status',
      replyTo: task.id,
    });
    expect(String(report?.payload.error)).toMatch(/rate limited/);
  });

  it('stops when its lifetime signal is aborted', async () => {
    const lifetime = new AbortController();
    const loop = startLoop(vi.fn<MessageHandler>(), lifetime.signal);
    await sleep(20);
    lifetime.abort();
    await expect(loop).resolves.toBeUndefined();
  });
});
