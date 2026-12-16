import { generateText, tool, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import {
  RunnerError,
  type AgentRunner,
  type AgentTool,
  type TurnRequest,
  type TurnResult,
} from './runner.js';

/**
 * The agent loop, written out instead of delegated to the SDK. The AI SDK is used only to make
 * one provider-neutral model call per step. Tools are declared without `execute`, so the SDK
 * hands the calls back here; this loop runs them, appends the results and asks again.
 */
export class ToolLoopRunner implements AgentRunner {
  constructor(
    private readonly model: LanguageModel,
    private readonly maxSteps: number,
  ) {}

  async runTurn(request: TurnRequest): Promise<TurnResult> {
    const messages: ModelMessage[] = [
      ...request.history,
      { role: 'user', content: request.prompt },
    ];
    const declared = declareTools(request.tools);

    for (let step = 0; step < this.maxSteps; step += 1) {
      const result = await generateText({
        model: this.model,
        system: request.system,
        messages,
        tools: declared,
      });

      if (result.toolCalls.length === 0) {
        return { text: result.text };
      }

      messages.push(...result.response.messages);
      for (const call of result.toolCalls) {
        // The SDK has already validated this call against the schema and appended an error
        // result to response.messages; answering it again would duplicate the tool result.
        if (call.invalid) {
          continue;
        }
        const outcome = await execute(request.tools, call.toolName, call.input);
        messages.push({
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              output: { type: outcome.isError ? 'error-text' : 'text', value: outcome.text },
            },
          ],
        });
      }
    }
    throw new RunnerError(`Turn did not finish within ${this.maxSteps} model steps`);
  }
}

function declareTools(tools: AgentTool[]): ToolSet {
  return Object.fromEntries(
    tools.map((agentTool) => [
      agentTool.name,
      tool({ description: agentTool.description, inputSchema: agentTool.schema }),
    ]),
  );
}

async function execute(tools: AgentTool[], name: string, input: unknown) {
  const found = tools.find((candidate) => candidate.name === name);
  return found ? found.execute(input) : { text: `Unknown tool: ${name}`, isError: true };
}
