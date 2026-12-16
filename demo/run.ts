import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { respond } from './responder.js';
import { startStubServer } from './stub-server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const outputDir = process.argv[2] ?? join(root, 'output', 'demo');

const SPEC = 'A small CLI that prints a greeting.';

/** Runs the real CLI against a scripted local endpoint, so no API key or network is needed. */
async function main(): Promise<void> {
  const server = await startStubServer(respond);
  console.log(`Scripted model endpoint at ${server.url} (not a real model)`);
  await mkdir(outputDir, { recursive: true });

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          join(root, 'src', 'index.ts'),
          '--spec',
          SPEC,
          '--out',
          outputDir,
          '--rounds',
          '1',
          '--timeout',
          '120000',
        ],
        {
          cwd: root,
          stdio: 'inherit',
          env: {
            ...process.env,
            MODEL_PROVIDER: 'openai-compatible',
            MODEL_API_KEY: 'demo-not-a-real-key',
            MODEL_BASE_URL: server.url,
            // Workers are separate processes; polling faster keeps the demo short.
            POLL_INTERVAL_MS: '100',
          },
        },
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code ?? 1));
    });
    process.exitCode = exitCode;
  } finally {
    await server.close();
  }
}

main().catch((error: unknown) => {
  console.error(`demo failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
