import { setTimeout as sleep } from 'node:timers/promises';
import { readMessages } from '../messaging/board.js';
import type { BoardMessage } from '../types/message.js';
import { agentErrorPayloadSchema, SUPERVISOR } from '../types/payloads.js';

export interface WaitOptions {
  timeoutMs: number;
  /** Fails the run once the board holds more messages than this, to bound cost and loops. */
  maxMessages?: number;
  pollIntervalMs?: number;
  /** Aborted when a worker process dies; the abort reason becomes the error. */
  signal?: AbortSignal;
}

export class RunFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunFailedError';
  }
}

/**
 * Resolves with the final message, or fails as soon as an agent reports an error, a worker
 * dies, or the deadline passes. The board is read before the signal is checked so that an
 * agent's own error report wins over the less specific "process exited" reason.
 */
export async function waitForFinal(boardPath: string, options: WaitOptions): Promise<BoardMessage> {
  const {
    timeoutMs,
    maxMessages = Number.POSITIVE_INFINITY,
    pollIntervalMs = 250,
    signal,
  } = options;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const board = await readMessages(boardPath);
    const messages = board.filter((message) => message.to === SUPERVISOR);

    const final = messages.find(
      (message) => message.type === 'final' && message.from === 'integrator',
    );
    // Count only traffic up to the accepted handoff, even if polling observed later posts.
    const count = final ? board.indexOf(final) + 1 : board.length;
    if (count > maxMessages) {
      throw new RunFailedError(`Agents exceeded the budget of ${maxMessages} board messages`);
    }
    if (final) {
      return final;
    }

    const failure = messages.find(
      (message) =>
        message.type === 'status' && agentErrorPayloadSchema.safeParse(message.payload).success,
    );
    if (failure) {
      const { error } = agentErrorPayloadSchema.parse(failure.payload);
      throw new RunFailedError(error);
    }

    if (signal?.aborted) {
      throw new RunFailedError(describe(signal.reason));
    }
    if (Date.now() >= deadline) {
      throw new RunFailedError(`Run timed out after ${timeoutMs} ms without a final message`);
    }

    await sleep(pollIntervalMs, undefined, { signal }).catch(() => undefined);
  }
}

function describe(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
