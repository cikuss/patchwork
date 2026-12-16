import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineTool } from '../src/llm/runner.js';
import { ToolLoopRunner } from '../src/llm/tool-loop.js';

type LanguageModelV4GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>;
type LanguageModelV4CallOptions = Parameters<MockLanguageModelV4['doGenerate']>[0];

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

function toolCall(id: string, name: string, input: unknown): LanguageModelV4GenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId: id, toolName: name, input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
    usage,
    warnings: [],
  };
}

function text(value: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: 'text', text: value }],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage,
    warnings: [],
  };
}

function scriptedModel(responses: LanguageModelV4GenerateResult[]) {
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push(options);
      const next = responses.shift();
      if (!next) {
        throw new Error('model called more times than scripted');
      }
      return next;
    },
  });
  return { model, calls };
}

function writeTool() {
  const writes: unknown[] = [];
  const tool = defineTool(
    'write_file',
    'Write a file',
    z.object({ path: z.string(), content: z.string() }),
    async (args) => {
      writes.push(args);
      return { text: `Wrote ${args.path}` };
    },
  );
  return { tool, writes };
}

describe('ToolLoopRunner', () => {
  it('executes tool calls itself and feeds results back until the model answers', async () => {
    const { model, calls } = scriptedModel([
      toolCall('c1', 'write_file', { path: 'cli.mjs', content: 'console.log(1)' }),
      text('Built the CLI.'),
    ]);
    const { tool, writes } = writeTool();

    const result = await new ToolLoopRunner(model, 4).runTurn({
      system: 'You are the coder.',
      history: [
        { role: 'user', content: 'earlier task' },
        { role: 'assistant', content: 'earlier answer' },
      ],
      prompt: 'Build it.',
      tools: [tool],
    });

    expect(result.text).toBe('Built the CLI.');
    expect(writes).toEqual([{ path: 'cli.mjs', content: 'console.log(1)' }]);

    const firstPrompt = JSON.stringify(calls[0]?.prompt);
    expect(firstPrompt).toContain('earlier answer');
    expect(firstPrompt).toContain('Build it.');
    const secondPrompt = calls[1]?.prompt ?? [];
    expect(secondPrompt.at(-1)).toMatchObject({
      role: 'tool',
      content: [
        { type: 'tool-result', toolCallId: 'c1', output: { type: 'text', value: 'Wrote cli.mjs' } },
      ],
    });
  });

  it('returns validation errors to the model as error results', async () => {
    const { model, calls } = scriptedModel([
      toolCall('c1', 'write_file', { path: 'cli.mjs' }),
      text('Gave up.'),
    ]);
    const { tool, writes } = writeTool();

    await new ToolLoopRunner(model, 4).runTurn({
      system: 's',
      history: [],
      prompt: 'p',
      tools: [tool],
    });

    expect(writes).toEqual([]);
    const toolMessages = (calls[1]?.prompt ?? []).filter((message) => message.role === 'tool');
    expect(toolMessages).toHaveLength(1);
    expect(toolMessages[0]).toMatchObject({
      role: 'tool',
      content: [{ output: { type: 'error-text', value: expect.stringMatching(/Invalid input/) } }],
    });
  });

  it('stops a turn that never finishes', async () => {
    const { model } = scriptedModel([
      toolCall('c1', 'write_file', { path: 'a', content: '' }),
      toolCall('c2', 'write_file', { path: 'b', content: '' }),
    ]);
    const { tool } = writeTool();
    await expect(
      new ToolLoopRunner(model, 2).runTurn({
        system: 's',
        history: [],
        prompt: 'p',
        tools: [tool],
      }),
    ).rejects.toThrow(/2 model steps/);
  });
});
