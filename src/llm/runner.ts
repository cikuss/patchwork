import { z } from 'zod';

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ToolOutcome {
  text: string;
  isError?: boolean;
}

/**
 * A provider-neutral tool. Arguments arrive as untrusted model output, so `execute` validates
 * them and reports problems back to the model as an error outcome instead of throwing.
 */
export interface AgentTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  execute(rawArgs: unknown): Promise<ToolOutcome>;
}

export function defineTool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  run: (args: z.infer<S>) => Promise<ToolOutcome>,
): AgentTool {
  return {
    name,
    description,
    schema,
    async execute(rawArgs) {
      const parsed = schema.safeParse(rawArgs);
      if (!parsed.success) {
        return { text: `Invalid arguments: ${z.prettifyError(parsed.error)}`, isError: true };
      }
      return run(parsed.data);
    },
  };
}

export interface TurnRequest {
  system: string;
  /** The agent's own earlier turns, oldest first. */
  history: ConversationTurn[];
  prompt: string;
  tools: AgentTool[];
}

export interface TurnResult {
  /** The model's closing text after any tool calls. */
  text: string;
}

export interface AgentRunner {
  runTurn(request: TurnRequest): Promise<TurnResult>;
}

export class RunnerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RunnerError';
  }
}
