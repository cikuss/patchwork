import type { ConversationTurn } from './runner.js';

/**
 * Keeps the most recent whole user/assistant pairs that fit the character budget. Dropping
 * whole pairs keeps roles alternating, which the Messages API requires.
 */
export function trimHistory(history: ConversationTurn[], charBudget: number): ConversationTurn[] {
  const kept: ConversationTurn[] = [];
  let used = 0;
  for (let end = history.length; end >= 2; end -= 2) {
    const pair = history.slice(end - 2, end);
    const size = pair.reduce((total, turn) => total + turn.content.length, 0);
    if (used + size > charBudget) {
      break;
    }
    kept.unshift(...pair);
    used += size;
  }
  return kept;
}
