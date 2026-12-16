import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createMemory,
  loadMemory,
  rememberMessage,
  saveMemory,
  selectUnseenMessages,
} from '../src/messaging/memory.js';
import { createBoardMessage } from '../src/types/message.js';

const toCoder = createBoardMessage({
  from: 'planner',
  to: 'coder',
  type: 'task',
  payload: { round: 1 },
});
const toQa = createBoardMessage({
  from: 'planner',
  to: 'qa',
  type: 'task',
  payload: { round: 1 },
});

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-memory-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('agent memory', () => {
  it('selects only unseen messages for the agent', () => {
    expect(selectUnseenMessages([toCoder, toQa], createMemory('coder'), 'coder')).toEqual([
      toCoder,
    ]);
  });

  it('does not redeliver seen messages', () => {
    const memory = rememberMessage(createMemory('coder'), toCoder, {
      inbound: 'task',
      reply: 'done',
    });
    expect(selectUnseenMessages([toCoder], memory, 'coder')).toEqual([]);
  });

  it('persists history and seen ids', async () => {
    const path = join(directory, 'coder.json');
    await saveMemory(
      path,
      rememberMessage(createMemory('coder'), toCoder, { inbound: 'task', reply: 'wrote files' }),
    );
    const loaded = await loadMemory(path, 'coder');
    expect(loaded.seen).toContain(toCoder.id);
    expect(loaded.history).toHaveLength(2);
  });

  it('replaces memory atomically without leaving temp files', async () => {
    const path = join(directory, 'coder.json');
    await saveMemory(path, createMemory('coder'));
    await saveMemory(
      path,
      rememberMessage(createMemory('coder'), toCoder, { inbound: 'task', reply: 'wrote files' }),
    );

    expect(await readdir(directory)).toEqual(['coder.json']);
    expect((await loadMemory(path, 'coder')).seen).toEqual([toCoder.id]);
  });

  it('starts empty when the file is missing', async () => {
    expect(await loadMemory(join(directory, 'missing.json'), 'qa')).toEqual({
      agent: 'qa',
      seen: [],
      history: [],
    });
  });
});
