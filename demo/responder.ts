import {
  lastUserText,
  messageText,
  systemText,
  type ChatMessage,
  type Responder,
} from './stub-server.js';

/**
 * Scripted replies for patchwork. The coder's first build has a syntax error, QA catches it, and
 * the planner sends the coder back, so a demo run shows a failed check being fixed through
 * messages. Each agent's turn is a few tool calls, chosen by how many results it has seen.
 * Nothing here was written by a model.
 */

const BROKEN = 'console.log("hello from patchwork";\n';
const FIXED = '#!/usr/bin/env node\nconsole.log("hello from patchwork");\n';
const PACKAGE = '{\n  "name": "greet",\n  "version": "1.0.0",\n  "type": "module"\n}\n';

type Step = { tool: { name: string; args: unknown } };

function post(args: { to: string; type: string; body: string; attachments?: string[] }): Step {
  return { tool: { name: 'post_message', args } };
}

function write(path: string, content: string): Step {
  return { tool: { name: 'write_file', args: { path, content } } };
}

/** The most recent id of a message from `from` of `type` anywhere in the conversation. */
function lastId(request: Parameters<Responder>[0], from: string, type: string): string | undefined {
  const text = request.messages.map(messageText).join('\n');
  const pattern = new RegExp(`\\[message (\\S+) \\| from ${from} \\| type ${type}`, 'g');
  return [...text.matchAll(pattern)].at(-1)?.[1];
}

function resultsThisTurn(messages: ChatMessage[]): ChatMessage[] {
  const lastUser = messages.map((message) => message.role).lastIndexOf('user');
  return messages.slice(lastUser + 1).filter((message) => message.role === 'tool');
}

export const respond: Responder = (request) => {
  const system = systemText(request);
  const prompt = lastUserText(request);
  const from = /\| from (\S+) \| type/.exec(prompt)?.[1];
  const done = resultsThisTurn(request.messages);
  const steps: Step[] = [];

  if (system.includes('You are the Planner')) {
    if (from === 'supervisor') {
      steps.push(
        post({
          to: 'coder',
          type: 'task',
          body: 'Plan: one cli.mjs that prints a greeting, plus package.json.',
          attachments: [lastId(request, 'supervisor', 'task') ?? ''].filter(Boolean),
        }),
      );
    } else if (from === 'coder') {
      steps.push(post({ to: 'qa', type: 'task', body: 'Please run the checks on the workspace.' }));
    } else if (from === 'qa' && prompt.includes('RESULT: fail')) {
      steps.push(
        post({
          to: 'coder',
          type: 'task',
          body: 'QA failed. Fix the syntax error in cli.mjs.',
          attachments: [lastId(request, 'qa', 'qa') ?? ''].filter(Boolean),
        }),
      );
    } else if (from === 'qa') {
      steps.push(
        post({ to: 'integrator', type: 'task', body: 'Checks pass. Write the handoff and close.' }),
      );
    }
  } else if (system.includes('You are the Coder')) {
    const revising = prompt.includes('Fix the syntax error');
    steps.push(write('cli.mjs', revising ? FIXED : BROKEN), write('package.json', PACKAGE));
    steps.push(
      post({
        to: 'planner',
        type: 'draft',
        body: revising ? 'Fixed the syntax error in cli.mjs.' : 'Wrote cli.mjs and package.json.',
      }),
    );
  } else if (system.includes('You are the QA Runner')) {
    steps.push({ tool: { name: 'run_checks', args: {} } });
    const report = messageText(done[0]);
    const verdict = report.includes('Overall: PASS') ? 'pass' : 'fail';
    steps.push(post({ to: 'planner', type: 'qa', body: `RESULT: ${verdict}\n${report}` }));
  } else if (system.includes('You are the Integrator')) {
    steps.push(
      write(
        'NOTES.md',
        '# Handoff\n\nRun with `node cli.mjs`. Written by a scripted demo, not a model.\n',
      ),
      {
        tool: {
          name: 'submit_final',
          args: { summary: 'A greeting CLI; run it with node cli.mjs.', notes: [] },
        },
      },
    );
  }

  const next = steps[done.length];
  return next ?? { text: 'Done for this turn.' };
};
