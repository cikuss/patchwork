import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoardTools } from '../src/agents/board-tools.js';
import type { AgentRoleId } from '../src/agents/roles.js';
import { createWorkspaceTools } from '../src/agents/workspace-tools.js';
import type { AgentTool } from '../src/llm/runner.js';
import { appendMessage, readMessages } from '../src/messaging/board.js';
import { writeWorkspaceFile } from '../src/tools/workspace.js';
import type { BoardMessage } from '../src/types/message.js';
import { finalPayloadSchema } from '../src/types/payloads.js';

let directory: string;
let boardPath: string;
let workspaceDir: string;
let inbound: BoardMessage;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-tools-'));
  boardPath = join(directory, 'board.jsonl');
  workspaceDir = join(directory, 'workspace');
  inbound = await appendMessage(boardPath, {
    from: 'planner',
    to: 'coder',
    type: 'task',
    payload: { body: 'Build it.' },
  });
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function boardTools(role: AgentRoleId) {
  return createBoardTools({ role, boardPath, workspaceDir, inbound, maxPostsPerTurn: 2 });
}

function find(tools: AgentTool[], name: string): AgentTool {
  const found = tools.find((tool) => tool.name === name);
  if (!found) {
    throw new Error(`missing tool ${name}`);
  }
  return found;
}

describe('workspace tool grants', () => {
  it('gives each role only the tools its job needs', () => {
    const names = (role: AgentRoleId) =>
      createWorkspaceTools(role, workspaceDir).map((tool) => tool.name);
    expect(names('planner')).toEqual([]);
    expect(names('coder')).toEqual(['list_files', 'read_file', 'write_file']);
    expect(names('reviewer')).toEqual(['list_files', 'read_file']);
    expect(names('qa')).toEqual(['list_files', 'read_file', 'run_checks']);
  });

  it('returns sandbox violations to the model instead of throwing', async () => {
    const write = find(createWorkspaceTools('coder', workspaceDir), 'write_file');
    const outcome = await write.execute({ path: '../escape.mjs', content: 'x' });
    expect(outcome).toMatchObject({ isError: true, text: expect.stringMatching(/escapes/) });
  });

  it('runs the real check suite for QA', async () => {
    await writeWorkspaceFile(workspaceDir, 'cli.mjs', 'export const broken = ;\n');
    await writeWorkspaceFile(workspaceDir, 'package.json', '{"name":"cli"}');
    const outcome = await find(createWorkspaceTools('qa', workspaceDir), 'run_checks').execute({});
    expect(outcome.text).toMatch(/Overall: FAIL/);
    expect(outcome.text).toMatch(/FAIL node --check cli\.mjs/);
    expect(outcome.text).toMatch(/PASS parse package\.json/);
  });
});

describe('board tools', () => {
  it('posts replies and refuses self-posts and foreign attachments', async () => {
    const foreign = await appendMessage(boardPath, {
      from: 'reviewer',
      to: 'planner',
      type: 'review',
      payload: { body: 'VERDICT: accept' },
    });
    const post = find(boardTools('coder').tools, 'post_message');

    expect((await post.execute({ to: 'coder', type: 'draft', body: 'x' })).isError).toBe(true);
    expect(
      (await post.execute({ to: 'qa', type: 'task', body: 'x', attachments: [foreign.id] }))
        .isError,
    ).toBe(true);
    const ok = await post.execute({ to: 'planner', type: 'draft', body: 'Built cli.mjs' });
    expect(ok.isError).toBeFalsy();
    expect((await readMessages(boardPath)).at(-1)).toMatchObject({
      from: 'coder',
      to: 'planner',
      replyTo: inbound.id,
    });
  });

  it('lets only the integrator close the run, with checks run by code', async () => {
    expect(boardTools('coder').tools.map((tool) => tool.name)).toEqual(['post_message']);

    await writeWorkspaceFile(workspaceDir, 'cli.mjs', 'console.log("ok");\n');
    await writeWorkspaceFile(workspaceDir, 'package.json', '{"name":"cli"}');
    const turn = boardTools('integrator');
    await find(turn.tools, 'submit_final').execute({ summary: 'A CLI.', notes: ['None'] });

    expect(turn.finished()).toBe(true);
    const final = (await readMessages(boardPath)).at(-1);
    expect(final).toMatchObject({ to: 'supervisor', type: 'final' });
    const payload = finalPayloadSchema.parse(final?.payload);
    expect(payload.checks.passed).toBe(true);
    expect(payload.checks.checks.map((check) => check.command)).toEqual([
      'node --check cli.mjs',
      'parse package.json',
    ]);
  });
});
