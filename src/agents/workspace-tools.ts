import { z } from 'zod';
import { defineTool, type AgentTool, type ToolOutcome } from '../llm/runner.js';
import { formatReport, runChecks } from '../tools/checks.js';
import { listWorkspaceFiles, readWorkspaceFile, writeWorkspaceFile } from '../tools/workspace.js';
import type { AgentRoleId } from './roles.js';

type WorkspaceToolName = 'list_files' | 'read_file' | 'write_file' | 'run_checks';

/** Least privilege: each role gets only the workspace tools its job needs. */
const GRANTS: Record<AgentRoleId, WorkspaceToolName[]> = {
  planner: [],
  coder: ['list_files', 'read_file', 'write_file'],
  reviewer: ['list_files', 'read_file'],
  qa: ['list_files', 'read_file', 'run_checks'],
  integrator: ['list_files', 'read_file', 'write_file'],
};

export function createWorkspaceTools(role: AgentRoleId, workspaceDir: string): AgentTool[] {
  const all: Record<WorkspaceToolName, AgentTool> = {
    list_files: defineTool(
      'list_files',
      'List every file in the workspace.',
      z.object({}),
      async () => {
        const files = await listWorkspaceFiles(workspaceDir);
        return { text: files.length > 0 ? files.join('\n') : '(empty workspace)' };
      },
    ),
    read_file: defineTool(
      'read_file',
      'Read a text file from the workspace.',
      z.object({ path: z.string().min(1).describe('Path relative to the workspace root') }),
      ({ path }) => guarded(async () => ({ text: await readWorkspaceFile(workspaceDir, path) })),
    ),
    write_file: defineTool(
      'write_file',
      'Create or overwrite a text file in the workspace.',
      z.object({
        path: z.string().min(1).describe('Path relative to the workspace root'),
        content: z.string().describe('Full file content'),
      }),
      ({ path, content }) =>
        guarded(async () => {
          await writeWorkspaceFile(workspaceDir, path, content);
          return { text: `Wrote ${path} (${content.length} characters).` };
        }),
    ),
    run_checks: defineTool(
      'run_checks',
      'Run the fixed QA suite: node --check on every script and a package.json parse.',
      z.object({}),
      async () => ({ text: formatReport(await runChecks(workspaceDir)) }),
    ),
  };
  return GRANTS[role].map((name) => all[name]);
}

/** Sandbox and filesystem errors go back to the model so it can correct the path. */
async function guarded(action: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
  try {
    return await action();
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}
