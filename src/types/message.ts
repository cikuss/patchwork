import { z } from 'zod';

export const messageTypeSchema = z.enum([
  'task',
  'question',
  'answer',
  'draft',
  'review',
  'qa',
  'final',
  'status',
  'shutdown',
]);

export const boardMessageSchema = z.object({
  id: z.string().uuid(),
  from: z.string().min(1),
  to: z.string().min(1),
  type: messageTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
  replyTo: z.string().uuid().nullable(),
});

export type MessageType = z.infer<typeof messageTypeSchema>;
export type BoardMessage = z.infer<typeof boardMessageSchema>;

export interface NewMessage {
  from: string;
  to: string;
  type: MessageType;
  payload: Record<string, unknown>;
  replyTo?: string | null;
  id?: string;
  createdAt?: string;
}

export function createBoardMessage(input: NewMessage): BoardMessage {
  return boardMessageSchema.parse({
    id: input.id ?? crypto.randomUUID(),
    from: input.from,
    to: input.to,
    type: input.type,
    payload: input.payload,
    createdAt: input.createdAt ?? new Date().toISOString(),
    replyTo: input.replyTo ?? null,
  });
}
