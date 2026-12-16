import { setTimeout as sleep } from 'node:timers/promises';
import type { ConversationTurn } from '../llm/runner.js';
import { appendMessage, readMessages } from '../messaging/board.js';
import {
  historyOf,
  loadMemory,
  rememberMessage,
  saveMemory,
  selectUnseenMessages,
} from '../messaging/memory.js';
import type { BoardMessage } from '../types/message.js';
import { SUPERVISOR } from '../types/payloads.js';

export interface TurnContext {
  /** The board as read at the start of the turn, for resolving forwarded messages. */
  board: BoardMessage[];
  /** This agent's own earlier turns, from its memory file. */
  history: ConversationTurn[];
}

export interface HandlerResult {
  summary: string;
  inbound: string;
  reply: string;
  stop?: boolean;
}

export type MessageHandler = (
  message: BoardMessage,
  context: TurnContext,
) => Promise<HandlerResult>;

export interface AgentLoopOptions {
  role: string;
  boardPath: string;
  memoryPath: string;
  handle: MessageHandler;
  pollIntervalMs: number;
  /** Aborted by the worker when the supervisor goes away, or by tests. */
  signal?: AbortSignal;
  log?: (line: string) => void;
}

export class AgentFailureError extends Error {
  constructor(
    readonly role: string,
    readonly failedMessageId: string,
    cause: unknown,
  ) {
    super(`${role} failed while handling message ${failedMessageId}: ${describe(cause)}`, {
      cause,
    });
    this.name = 'AgentFailureError';
  }
}

/**
 * Polls the board until the agent is told to stop. There is deliberately no idle limit:
 * downstream agents legitimately wait for several upstream model calls before their first
 * task arrives, and the supervisor owns the run timeout.
 */
export async function runAgentLoop(options: AgentLoopOptions): Promise<void> {
  const { role, boardPath, memoryPath, pollIntervalMs, signal } = options;
  const log = options.log ?? ((line: string) => console.log(line));
  let memory = await loadMemory(memoryPath, role);

  while (!signal?.aborted) {
    const board = await readMessages(boardPath);
    const unseen = selectUnseenMessages(board, memory, role);

    if (unseen.length === 0) {
      await sleep(pollIntervalMs, undefined, { signal }).catch(() => undefined);
      continue;
    }

    for (const message of unseen) {
      if (message.type === 'shutdown') {
        log(`[${role}] shutting down`);
        return;
      }

      const result = await handleOrReport(options, message, {
        board,
        history: historyOf(memory),
      });
      memory = rememberMessage(memory, message, result);
      await saveMemory(memoryPath, memory);
      log(`[${role}] ${result.summary}`);

      if (result.stop) {
        return;
      }
    }
  }
}

async function handleOrReport(
  options: AgentLoopOptions,
  message: BoardMessage,
  context: TurnContext,
): Promise<HandlerResult> {
  try {
    return await options.handle(message, context);
  } catch (error) {
    const failure = new AgentFailureError(options.role, message.id, error);
    await appendMessage(options.boardPath, {
      from: options.role,
      to: SUPERVISOR,
      type: 'status',
      payload: { error: failure.message },
      replyTo: message.id,
    });
    throw failure;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
