import { preparePaths, workerCommand, writeReport } from './supervisor/run-files.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { Command } from 'commander';
import { loadConfig } from './config/env.js';
import { appendMessage } from './messaging/board.js';
import { waitForFinal } from './supervisor/wait-for-final.js';
import { AGENT_ROLES } from './agents/roles.js';
import { finalPayloadSchema, SUPERVISOR, type KickoffPayload } from './types/payloads.js';

interface CliOptions {
  spec: string;
  out?: string;
  rounds?: string;
  timeout?: string;
}

function killChildren(children: ChildProcess[]): void {
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('patchwork')
    .description(
      'Run a framework-free autonomous dev team coordinated through a shared message board.',
    )
    .requiredOption('-s, --spec <text>', 'product spec for the generated CLI')
    .option('-o, --out <directory>', 'output directory')
    .option('-r, --rounds <number>', 'maximum revision rounds')
    .option('-t, --timeout <milliseconds>', 'run timeout in milliseconds')
    .parse(process.argv);

  const options = program.opts<CliOptions>();
  const config = loadConfig();
  const maxRounds = options.rounds === undefined ? config.maxRounds : Number(options.rounds);
  if (!Number.isInteger(maxRounds) || maxRounds < 0 || maxRounds > 3) {
    throw new Error('--rounds must be an integer between 0 and 3');
  }
  const timeoutMs = options.timeout === undefined ? config.runTimeoutMs : Number(options.timeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10_000) {
    throw new Error('--timeout must be an integer of at least 10000 ms');
  }

  const paths = preparePaths(options.out ?? config.outputDir);
  await mkdir(paths.memoryDir, { recursive: true });
  await mkdir(paths.workspaceDir, { recursive: true });
  await appendMessage(paths.boardPath, {
    from: SUPERVISOR,
    to: 'planner',
    type: 'task',
    payload: { spec: options.spec, maxRounds } satisfies KickoffPayload,
  });

  const children: ChildProcess[] = [];
  const workerFailure = new AbortController();
  let finished = false;
  const startedAt = Date.now();

  try {
    for (const role of AGENT_ROLES) {
      const { entry, args } = workerCommand(role, paths);
      const child = spawn(process.execPath, args, {
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
        cwd: process.cwd(),
      });
      child.once('error', (error) => workerFailure.abort(error));
      child.on('exit', (code, signal) => {
        if (finished || code === 0) {
          return;
        }
        const reason = `${role} exited unexpectedly (${signal ?? `code ${code ?? 'unknown'}`})`;
        console.error(`[supervisor] ${reason}`);
        workerFailure.abort(new Error(reason));
      });
      children.push(child);
      console.log(`[supervisor] started ${role} (${entry})`);
    }

    const final = await waitForFinal(paths.boardPath, {
      timeoutMs,
      maxMessages: config.maxBoardMessages,
      signal: workerFailure.signal,
    });
    finished = true;
    const payload = finalPayloadSchema.parse(final.payload);
    if (!payload.checks.passed) process.exitCode = 1;
    const reportPath = await writeReport(paths, payload, startedAt);

    console.log(`[supervisor] checks: ${payload.checks.passed ? 'passed' : 'FAILED'}`);
    console.log(`[supervisor] workspace: ${payload.workspace}`);
    console.log(`[supervisor] report: ${reportPath}`);
  } finally {
    finished = true;
    killChildren(children);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`patchwork failed: ${message}`);
  process.exitCode = 1;
});
