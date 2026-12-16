import type { BoardMessage } from '../types/message.js';
import { agentMessagePayloadSchema } from '../types/payloads.js';

/** The text an agent reads for an incoming message, with forwarded messages inlined. */
export function renderInbound(message: BoardMessage, board: BoardMessage[]): string {
  const parts = [header(message), bodyOf(message)];

  for (const id of attachmentsOf(message)) {
    const attached = board.find((candidate) => candidate.id === id);
    parts.push(
      attached
        ? `--- Attached ${header(attached)}\n${bodyOf(attached)}`
        : `--- Attached message ${id} could not be found on the board.`,
    );
  }
  return parts.join('\n\n');
}

function header(message: BoardMessage): string {
  const reply = message.replyTo ? ` | in reply to ${message.replyTo}` : '';
  return `[message ${message.id} | from ${message.from} | type ${message.type}${reply}]`;
}

function bodyOf(message: BoardMessage): string {
  const parsed = agentMessagePayloadSchema.safeParse(message.payload);
  return parsed.success ? parsed.data.body : JSON.stringify(message.payload, null, 2);
}

function attachmentsOf(message: BoardMessage): string[] {
  const parsed = agentMessagePayloadSchema.safeParse(message.payload);
  return parsed.success ? parsed.data.attachments : [];
}
