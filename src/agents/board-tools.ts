import { z } from 'zod';
import { defineTool, type AgentTool } from '../llm/runner.js';
import { appendMessage, readMessages } from '../messaging/board.js';
import { runChecks } from '../tools/checks.js';
import type { BoardMessage } from '../types/message.js';
import { SUPERVISOR, type FinalPayload } from '../types/payloads.js';
import { AGENT_ROLES, type AgentRoleId } from './roles.js';

const POSTABLE_TYPES = ['task', 'question', 'answer', 'draft', 'review', 'qa'] as const;

export interface PostRecord {
  to: string;
  type: string;
  body: string;
  attachments: string[];
}

export interface BoardTools {
  tools: AgentTool[];
  /** What the agent posted during the turn, for its own memory. */
  posts: PostRecord[];
  /** Set once the integrator has submitted the final handoff. */
  finished(): boolean;
}

export interface BoardToolOptions {
  role: AgentRoleId;
  boardPath: string;
  workspaceDir: string;
  inbound: BoardMessage;
  maxPostsPerTurn: number;
}

/**
 * Board tools for one turn. The rules that keep agents isolated live here, in code: no posting
 * to yourself, no forwarding a message you were not party to, and a per-turn cap on posts.
 */
export function createBoardTools(options: BoardToolOptions): BoardTools {
  const { role, boardPath, workspaceDir, inbound, maxPostsPerTurn } = options;
  const posts: PostRecord[] = [];
  let finished = false;
  const recipients = AGENT_ROLES.filter((other) => other !== role);

  const tools: AgentTool[] = [
    defineTool(
      'post_message',
      'Post a message to another agent on the shared board. This is the only way to reach them.',
      z.object({
        to: z.enum(recipients as [AgentRoleId, ...AgentRoleId[]]).describe('Recipient agent'),
        type: z.enum(POSTABLE_TYPES).describe('task, question, answer, draft, review or qa'),
        body: z.string().min(1).describe('The message text'),
        attachments: z
          .array(z.string())
          .default([])
          .describe('Ids of messages you sent or received to forward with this one'),
      }),
      async (args) => {
        if (posts.length >= maxPostsPerTurn) {
          return { text: `Post limit of ${maxPostsPerTurn} per turn reached.`, isError: true };
        }
        const problem = await checkAttachments(boardPath, role, args.attachments);
        if (problem) {
          return { text: problem, isError: true };
        }
        const posted = await appendMessage(boardPath, {
          from: role,
          to: args.to,
          type: args.type,
          payload: { body: args.body, attachments: args.attachments },
          replyTo: inbound.id,
        });
        posts.push({
          to: args.to,
          type: args.type,
          body: args.body,
          attachments: args.attachments,
        });
        return { text: `Posted message ${posted.id} to ${args.to}.` };
      },
    ),
  ];

  if (role === 'integrator') {
    tools.push(
      defineTool(
        'submit_final',
        'Close the run with a handoff summary. The QA checks are re-run when you submit.',
        z.object({
          summary: z.string().min(1).describe('What was built and how to run it'),
          notes: z.array(z.string()).default([]).describe('Open issues and caveats'),
        }),
        async (args) => {
          if (finished) {
            return { text: 'The run was already closed.', isError: true };
          }
          const payload: FinalPayload = {
            summary: args.summary,
            notes: args.notes,
            workspace: workspaceDir,
            checks: await runChecks(workspaceDir),
          };
          await appendMessage(boardPath, {
            from: role,
            to: SUPERVISOR,
            type: 'final',
            payload,
            replyTo: inbound.id,
          });
          finished = true;
          posts.push({ to: SUPERVISOR, type: 'final', body: args.summary, attachments: [] });
          return {
            text: `Run closed. Checks ${payload.checks.passed ? 'passed' : 'failed'} at submission.`,
          };
        },
      ),
    );
  }

  return { tools, posts, finished: () => finished };
}

async function checkAttachments(
  boardPath: string,
  role: string,
  attachments: string[],
): Promise<string | undefined> {
  if (attachments.length === 0) {
    return undefined;
  }
  const board = await readMessages(boardPath);
  for (const id of attachments) {
    const message = board.find((candidate) => candidate.id === id);
    if (!message) {
      return `Attachment ${id} does not exist on the board.`;
    }
    if (message.from !== role && message.to !== role) {
      return `You can only forward messages you sent or received; ${id} was not yours.`;
    }
  }
  return undefined;
}
