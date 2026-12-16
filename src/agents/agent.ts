import { trimHistory } from '../llm/history.js';
import type { AgentRunner } from '../llm/runner.js';
import { renderInbound } from '../messaging/render.js';
import { createBoardTools, type PostRecord } from './board-tools.js';
import type { HandlerResult, MessageHandler } from './loop.js';
import type { AgentRoleId } from './roles.js';
import { buildSystemPrompt } from './system-prompt.js';
import { createWorkspaceTools } from './workspace-tools.js';

export interface AgentOptions {
  role: AgentRoleId;
  boardPath: string;
  workspaceDir: string;
  runner: AgentRunner;
  historyCharBudget: number;
  maxPostsPerTurn: number;
}

/**
 * One generic agent: the role only changes the system prompt and which tools are on offer.
 * What to do with a message, and whom to tell, is the model's decision.
 */
export function createAgentHandler(options: AgentOptions): MessageHandler {
  const { role, boardPath, workspaceDir, runner } = options;
  const system = buildSystemPrompt(role);

  return async (message, { board, history }): Promise<HandlerResult> => {
    const inbound = renderInbound(message, board);
    const turn = createBoardTools({
      role,
      boardPath,
      workspaceDir,
      inbound: message,
      maxPostsPerTurn: options.maxPostsPerTurn,
    });

    const result = await runner.runTurn({
      system,
      history: trimHistory(history, options.historyCharBudget),
      prompt: inbound,
      tools: [...createWorkspaceTools(role, workspaceDir), ...turn.tools],
    });

    return {
      summary: summarize(role, message.from, turn.posts),
      inbound,
      reply: renderReply(result.text, turn.posts),
      stop: turn.finished(),
    };
  };
}

function summarize(role: string, from: string, posts: PostRecord[]): string {
  if (posts.length === 0) {
    return `${role} read a message from ${from} and posted nothing`;
  }
  const sent = posts.map((post) => `${post.type} to ${post.to}`).join(', ');
  return `${role} answered ${from}: ${sent}`;
}

/** The agent's own record of its turn, including the full text of everything it posted. */
function renderReply(text: string, posts: PostRecord[]): string {
  const posted = posts.map((post) => {
    const attached =
      post.attachments.length > 0 ? ` (attached ${post.attachments.join(', ')})` : '';
    return `[I posted a ${post.type} to ${post.to}${attached}]\n${post.body}`;
  });
  return [text.trim(), ...posted].filter((part) => part.length > 0).join('\n\n') || '(no reply)';
}
