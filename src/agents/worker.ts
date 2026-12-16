import { loadConfig } from '../config/env.js';
import { createLanguageModel } from '../llm/models.js';
import { ToolLoopRunner } from '../llm/tool-loop.js';
import { createAgentHandler } from './agent.js';
import { runAgentLoop } from './loop.js';
import { isAgentRole, modelForRole } from './roles.js';

async function main(): Promise<void> {
  const [roleValue, boardPath, memoryPath, workspaceDir] = process.argv.slice(2);
  if (!roleValue || !boardPath || !memoryPath || !workspaceDir) {
    throw new Error('Usage: worker <role> <board-path> <memory-path> <workspace-dir>');
  }
  if (!isAgentRole(roleValue)) {
    throw new Error(`Unknown agent role: ${roleValue}`);
  }

  const config = loadConfig();
  const role = roleValue;
  const handle = createAgentHandler({
    role,
    boardPath,
    workspaceDir,
    runner: new ToolLoopRunner(
      createLanguageModel(config, modelForRole(config, role)),
      config.maxSteps,
    ),
    historyCharBudget: config.historyCharBudget,
    maxPostsPerTurn: config.maxPostsPerTurn,
  });

  // The supervisor spawns workers with an IPC channel; when it exits or is killed the
  // channel closes, so workers never outlive the run.
  const lifetime = new AbortController();
  process.on('disconnect', () => lifetime.abort());

  console.log(`[${role}] online`);
  await runAgentLoop({
    role,
    boardPath,
    memoryPath,
    handle,
    pollIntervalMs: config.pollIntervalMs,
    signal: lifetime.signal,
  });
  releaseSupervisorChannel();
}

function releaseSupervisorChannel(): void {
  if (process.connected && process.disconnect) {
    process.disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`worker failed: ${message}`);
  process.exitCode = 1;
  releaseSupervisorChannel();
});
