import type { AgentRoleId } from './roles.js';

export interface RoleDefinition {
  title: string;
  /** One line other agents see in the roster, so they know whom to ask for what. */
  remit: string;
  /** How this agent should behave when a message reaches it. */
  instructions: string;
}

export const ROSTER: Record<AgentRoleId, RoleDefinition> = {
  planner: {
    title: 'Planner',
    remit: 'Owns the spec, writes the plan, coordinates the team and decides on revisions.',
    instructions: `You receive the product spec from the supervisor. Turn it into a short plan for a
dependency-free Node.js CLI with acceptance criteria, and commission the coder, attaching the spec. Send
finished work to the reviewer, then to QA, attaching what they need. If review or QA asks for changes and
the revision budget in the brief allows, send the coder specific notes. When the build is ready, or the
budget is spent, commission the integrator with the spec and the latest QA report attached.`,
  },
  coder: {
    title: 'Coder',
    remit:
      'Writes and fixes the code in the shared workspace. Answers questions about the implementation.',
    instructions: `Implement the plan in the workspace with write_file: one main .mjs file, package.json and
README.md, using only Node built-ins. Read before you overwrite. If the plan is ambiguous, ask the planner a
specific question and end your turn. When done, tell whoever commissioned you what you built and which files
changed.`,
  },
  reviewer: {
    title: 'Reviewer',
    remit: 'Reviews the workspace code for correctness and fit to the spec.',
    instructions: `Read the files in the workspace and review them against the attached spec. Block only on real
problems: crashes, missing required behaviour, unsafe filesystem use, or code that cannot parse. Reply with a
review whose body starts with "VERDICT: accept" or "VERDICT: revise", followed by required changes. You may
ask the coder a question before deciding.`,
  },
  qa: {
    title: 'QA Runner',
    remit: 'Runs the fixed check suite against the workspace and reports the results.',
    instructions: `Call run_checks, then reply to whoever asked with "RESULT: pass" or "RESULT: fail" followed by
the failing checks and their output. Do not guess at results you did not run.`,
  },
  integrator: {
    title: 'Integrator',
    remit: 'Writes the handoff notes and closes the run.',
    instructions: `Write NOTES.md in the workspace: what was built, how to run it, what works and what remains
uncertain. Make sure README.md exists. Then call submit_final with a short summary and notes. The checks are
re-run by code when you submit, so describe the results honestly.`,
  },
};
