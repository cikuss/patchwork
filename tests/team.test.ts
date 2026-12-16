import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAgentHandler } from '../src/agents/agent.js';
import { runAgentLoop } from '../src/agents/loop.js';
import { AGENT_ROLES, type AgentRoleId } from '../src/agents/roles.js';
import type { AgentRunner, TurnRequest } from '../src/llm/runner.js';
import { appendMessage, readMessages } from '../src/messaging/board.js';
import { waitForFinal } from '../src/supervisor/wait-for-final.js';
import { finalPayloadSchema } from '../src/types/payloads.js';

/**
 * The whole team with scripted models that only use what a real model gets: the prompt, their
 * own history and their tools. The coder writes a broken file first, so the run exercises a
 * real QA failure and a revision driven by messages.
 */
type Script = (request: TurnRequest) => Promise<void>;

function lastId(request: TurnRequest, from: string, type: string): string {
  const text = [...request.history.map((turn) => turn.content), request.prompt].join('\n');
  const pattern = new RegExp(`\\[message (\\S+) \\| from ${from} \\| type ${type}`, 'g');
  const id = [...text.matchAll(pattern)].at(-1)?.[1];
  if (!id) {
    throw new Error(`no ${type} from ${from} in context`);
  }
  return id;
}

async function call(request: TurnRequest, name: string, args: unknown): Promise<string> {
  const outcome = await request.tools.find((tool) => tool.name === name)?.execute(args);
  if (!outcome || outcome.isError) {
    throw new Error(`${name} failed: ${outcome?.text ?? 'missing tool'}`);
  }
  return outcome.text;
}

function sender(request: TurnRequest): string | undefined {
  return /\| from (\S+) \| type/.exec(request.prompt)?.[1];
}

const scripts: Record<AgentRoleId, Script> = {
  planner: async (request) => {
    const from = sender(request);
    if (from === 'supervisor') {
      await call(request, 'post_message', {
        to: 'coder',
        type: 'task',
        body: 'Plan: one cli.mjs that prints a greeting, plus package.json.',
        attachments: [lastId(request, 'supervisor', 'task')],
      });
    } else if (from === 'coder') {
      await call(request, 'post_message', { to: 'qa', type: 'task', body: 'Check the build.' });
    } else if (from === 'qa' && request.prompt.includes('RESULT: fail')) {
      await call(request, 'post_message', {
        to: 'coder',
        type: 'task',
        body: 'QA failed. Fix the syntax error.',
        attachments: [lastId(request, 'qa', 'qa')],
      });
    } else if (from === 'qa') {
      await call(request, 'post_message', { to: 'integrator', type: 'task', body: 'Ship it.' });
    }
  },
  coder: async (request) => {
    const isRevision = request.prompt.includes('Fix the syntax error');
    await call(request, 'write_file', {
      path: 'cli.mjs',
      content: isRevision ? 'console.log("hello");\n' : 'console.log("hello";\n',
    });
    await call(request, 'write_file', { path: 'package.json', content: '{"name":"greet"}' });
    await call(request, 'post_message', { to: 'planner', type: 'draft', body: 'Wrote cli.mjs.' });
  },
  reviewer: async () => undefined,
  qa: async (request) => {
    const report = await call(request, 'run_checks', {});
    const verdict = report.includes('Overall: PASS') ? 'pass' : 'fail';
    await call(request, 'post_message', {
      to: 'planner',
      type: 'qa',
      body: `RESULT: ${verdict}\n${report}`,
    });
  },
  integrator: async (request) => {
    await call(request, 'write_file', { path: 'NOTES.md', content: '# Handoff\n' });
    await call(request, 'submit_final', { summary: 'A greeting CLI.', notes: [] });
  },
};

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-team-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('dev team', () => {
  it('recovers from a failing QA run through board messages and closes green', async () => {
    const boardPath = join(directory, 'shared', 'board.jsonl');
    const workspaceDir = join(directory, 'workspace');
    const lifetime = new AbortController();
    await appendMessage(boardPath, {
      from: 'supervisor',
      to: 'planner',
      type: 'task',
      payload: { spec: 'A CLI that prints a greeting.', maxRounds: 1 },
    });

    const loops = AGENT_ROLES.map((role) => {
      const runner: AgentRunner = {
        runTurn: async (request) => {
          await scripts[role](request);
          return { text: 'done' };
        },
      };
      return runAgentLoop({
        role,
        boardPath,
        memoryPath: join(directory, 'memory', `${role}.json`),
        handle: createAgentHandler({
          role,
          boardPath,
          workspaceDir,
          runner,
          historyCharBudget: 50_000,
          maxPostsPerTurn: 3,
        }),
        pollIntervalMs: 5,
        signal: lifetime.signal,
        log: () => undefined,
      });
    });

    const final = await waitForFinal(boardPath, { timeoutMs: 15_000, pollIntervalMs: 5 });
    lifetime.abort();
    await Promise.all(loops);

    const payload = finalPayloadSchema.parse(final.payload);
    expect(payload.checks.passed).toBe(true);

    const board = await readMessages(boardPath);
    const qaReports = board.filter((message) => message.type === 'qa');
    expect(qaReports.map((message) => String(message.payload.body).split('\n')[0])).toEqual([
      'RESULT: fail',
      'RESULT: pass',
    ]);
    // Nobody messaged the reviewer: an agent is only involved when another agent needs it.
    expect(board.some((message) => message.to === 'reviewer')).toBe(false);
  });
});
