import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentRoleId } from '../agents/roles.js';
import { readMessages } from '../messaging/board.js';
import { formatReport } from '../tools/checks.js';
import type { FinalPayload } from '../types/payloads.js';

interface RunPaths {
  runDir: string;
  boardPath: string;
  memoryDir: string;
  workspaceDir: string;
}

export function preparePaths(outputDir: string): RunPaths {
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const runDir = join(outputDir, runId);
  return {
    runDir,
    boardPath: join(runDir, 'shared', 'board.jsonl'),
    memoryDir: join(runDir, 'memory'),
    workspaceDir: join(runDir, 'workspace'),
  };
}

export function workerCommand(
  role: AgentRoleId,
  paths: RunPaths,
): { entry: string; args: string[] } {
  const builtEntry = fileURLToPath(new URL('../agents/worker.js', import.meta.url));
  const sourceEntry = fileURLToPath(new URL('../agents/worker.ts', import.meta.url));
  const entry = existsSync(builtEntry) ? builtEntry : sourceEntry;
  const memoryPath = join(paths.memoryDir, `${role}.json`);
  const args = entry.endsWith('.ts')
    ? ['--import', 'tsx', entry, role, paths.boardPath, memoryPath, paths.workspaceDir]
    : [entry, role, paths.boardPath, memoryPath, paths.workspaceDir];
  return { entry, args };
}

export async function writeReport(
  paths: RunPaths,
  final: FinalPayload,
  startedAt: number,
): Promise<string> {
  const messages = await readMessages(paths.boardPath);
  const byRole: Record<string, number> = {};
  for (const message of messages) {
    byRole[message.from] = (byRole[message.from] ?? 0) + 1;
  }
  const report = {
    summary: final.summary,
    notes: final.notes,
    checksPassed: final.checks.passed,
    checks: final.checks.checks,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    messageCount: messages.length,
    messagesByRole: byRole,
    workspace: paths.workspaceDir,
    boardPath: paths.boardPath,
  };
  const reportPath = join(paths.runDir, 'run-report.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(
    join(paths.runDir, 'report.md'),
    [
      '# Patchwork run',
      final.summary,
      final.notes.map((note) => `- ${note}`).join('\n'),
      `## Checks (run by code at submission)\n\n\`\`\`text\n${formatReport(final.checks)}\n\`\`\``,
      `Workspace: \`${paths.workspaceDir}\``,
    ]
      .filter((section) => section.length > 0)
      .join('\n\n') + '\n',
    'utf8',
  );
  return reportPath;
}
