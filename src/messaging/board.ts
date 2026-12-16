import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as lockfile from 'proper-lockfile';
import { boardMessageSchema, type BoardMessage, type NewMessage } from '../types/message.js';
import { createBoardMessage } from '../types/message.js';

const LOCK_RETRIES = { retries: 50, minTimeout: 5, maxTimeout: 100 };

async function ensureBoardFile(boardPath: string): Promise<void> {
  await mkdir(dirname(boardPath), { recursive: true });
  await writeFile(boardPath, '', { flag: 'a' });
}

export async function appendMessage(boardPath: string, input: NewMessage): Promise<BoardMessage> {
  const message = createBoardMessage(input);
  await ensureBoardFile(boardPath);

  const release = await lockfile.lock(boardPath, { retries: LOCK_RETRIES, realpath: false });
  try {
    await appendFile(boardPath, `${JSON.stringify(message)}\n`, 'utf8');
  } finally {
    await release();
  }

  return message;
}

export async function readMessages(boardPath: string): Promise<BoardMessage[]> {
  let raw: string;
  try {
    raw = await readFile(boardPath, 'utf8');
  } catch (error) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }

  const lines = raw.split('\n');
  // Writers always end a message with a newline and readers do not take the lock, so the
  // last segment is either empty or a message another process is still appending.
  lines.pop();

  const messages: BoardMessage[] = [];
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    messages.push(parseLine(trimmed, index + 1));
  }
  return messages;
}

function parseLine(line: string, lineNumber: number): BoardMessage {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (error) {
    throw new Error(`Invalid board message on line ${lineNumber}`, { cause: error });
  }
  const parsed = boardMessageSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid board message on line ${lineNumber}`, { cause: parsed.error });
  }
  return parsed.data;
}

function isNotFound(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
