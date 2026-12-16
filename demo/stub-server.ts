import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** The subset of an OpenAI chat-completions request that demo responders look at. */
export interface ChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: unknown;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  tools?: Array<{ function?: { name?: string } }>;
  tool_choice?: unknown;
  response_format?: { type?: string };
}

export type ScriptedReply =
  | { text: string }
  /** Structured output: sent as a forced tool call or as JSON content, whichever was asked for. */
  | { json: unknown }
  | { tool: { name: string; args: unknown } };

export type Responder = (request: ChatRequest) => ScriptedReply;

export interface StubServer {
  /** Base URL to use as MODEL_BASE_URL. */
  url: string;
  requests: number;
  close(): Promise<void>;
}

/**
 * A local OpenAI-compatible endpoint that answers from a script. It exists so each project can
 * be run end to end without an API key; it does not imitate a model's quality or behaviour.
 */
export async function startStubServer(respond: Responder): Promise<StubServer> {
  const state = { requests: 0 };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        state.requests += 1;
        const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatRequest;
        const body = completion(request, respond(request), state.requests);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: describe(error) } }));
      }
    });
  });

  await listen(server);
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    get requests() {
      return state.requests;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function completion(request: ChatRequest, reply: ScriptedReply, id: number) {
  const toolCall = toolCallFor(request, reply, id);
  const message = toolCall
    ? { role: 'assistant', content: null, tool_calls: [toolCall] }
    : { role: 'assistant', content: contentFor(reply) };
  return {
    id: `stub-${id}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: request.model ?? 'stub',
    choices: [{ index: 0, message, finish_reason: toolCall ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

function toolCallFor(request: ChatRequest, reply: ScriptedReply, id: number) {
  const forced = forcedToolName(request);
  const call =
    'tool' in reply
      ? reply.tool
      : 'json' in reply && forced
        ? { name: forced, args: reply.json }
        : undefined;
  if (!call) {
    return undefined;
  }
  return {
    id: `call_${id}`,
    type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  };
}

function contentFor(reply: ScriptedReply): string {
  if ('text' in reply) {
    return reply.text;
  }
  return 'json' in reply ? JSON.stringify(reply.json) : '';
}

function forcedToolName(request: ChatRequest): string | undefined {
  const choice = request.tool_choice;
  if (choice !== null && typeof choice === 'object' && 'function' in choice) {
    const fn = (choice as { function?: { name?: unknown } }).function;
    return typeof fn?.name === 'string' ? fn.name : undefined;
  }
  return undefined;
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function messageText(message: ChatMessage | undefined): string {
  const content = message?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) =>
        part !== null && typeof part === 'object' && 'text' in part && typeof part.text === 'string'
          ? part.text
          : '',
      )
      .join('');
  }
  return '';
}

export function systemText(request: ChatRequest): string {
  return messageText(request.messages.find((m) => m.role === 'system' || m.role === 'developer'));
}

export function lastUserText(request: ChatRequest): string {
  return messageText(request.messages.filter((m) => m.role === 'user').at(-1));
}
