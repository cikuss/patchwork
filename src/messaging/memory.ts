import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { ConversationTurn } from '../llm/runner.js';
import type { BoardMessage } from '../types/message.js';

export const memoryEntrySchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  at: z.string().datetime(),
});

export const agentMemorySchema = z.object({
  agent: z.string().min(1),
  seen: z.array(z.string().uuid()),
  history: z.array(memoryEntrySchema),
});

export type AgentMemory = z.infer<typeof agentMemorySchema>;
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;

export function createMemory(agent: string): AgentMemory {
  return { agent, seen: [], history: [] };
}

export async function loadMemory(path: string, agent: string): Promise<AgentMemory> {
  try {
    const raw = await readFile(path, 'utf8');
    return agentMemorySchema.parse(JSON.parse(raw));
  } catch (error) {
    if (isNotFound(error)) {
      return createMemory(agent);
    }
    throw error;
  }
}

export async function saveMemory(path: string, memory: AgentMemory): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // Write then rename, so a crash mid-write leaves the previous memory intact.
  const tempPath = `${path}.${process.pid}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(memory, null, 2)}\n`, 'utf8');
  await rename(tempPath, path);
}

export function selectUnseenMessages(
  messages: BoardMessage[],
  memory: AgentMemory,
  agent: string,
): BoardMessage[] {
  const seen = new Set(memory.seen);
  return messages.filter((message) => message.to === agent && !seen.has(message.id));
}

export interface Exchange {
  /** The message as the agent read it. */
  inbound: string;
  /** What the agent said and posted in response. */
  reply: string;
}

export function rememberMessage(
  memory: AgentMemory,
  message: BoardMessage,
  exchange: Exchange,
): AgentMemory {
  const at = new Date().toISOString();
  return {
    ...memory,
    seen: [...memory.seen, message.id],
    history: [
      ...memory.history,
      { role: 'user', content: exchange.inbound, at },
      { role: 'assistant', content: exchange.reply, at },
    ],
  };
}

export function historyOf(memory: AgentMemory): ConversationTurn[] {
  return memory.history.map(({ role, content }) => ({ role, content }));
}

function isNotFound(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
