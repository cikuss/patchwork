import { runChecks } from '../src/tools/checks.js';
import { symlink, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  listWorkspaceFiles,
  relativizePaths,
  readWorkspaceFile,
  resolveWorkspacePath,
  runAllowedCommand,
  validateAllowedCommand,
  writeWorkspaceFile,
  WorkspaceError,
} from '../src/tools/workspace.js';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'patchwork-workspace-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('workspace sandbox', () => {
  it('resolves relative paths inside the workspace', () => {
    expect(resolveWorkspacePath(directory, 'src/index.mjs')).toBe(
      join(directory, 'src', 'index.mjs'),
    );
  });

  it('rejects traversal', () => {
    expect(() => resolveWorkspacePath(directory, '../escape.txt')).toThrow(WorkspaceError);
  });

  it('writes, lists and reads files', async () => {
    await writeWorkspaceFile(directory, 'src/index.mjs', 'console.log("hi");\n');
    expect(await listWorkspaceFiles(directory)).toEqual(['src/index.mjs']);
    expect(await readWorkspaceFile(directory, 'src/index.mjs')).toContain('console.log');
    expect(await readFile(join(directory, 'src', 'index.mjs'), 'utf8')).toContain('hi');
  });

  it('allows only node --check and node --version', () => {
    expect(validateAllowedCommand(directory, { bin: 'node', args: ['--version'] })).toEqual([
      '--version',
    ]);
    expect(() =>
      validateAllowedCommand(directory, { bin: 'node', args: ['-e', 'process.exit(0)'] }),
    ).toThrow(WorkspaceError);
    // @ts-expect-error the allowlist type excludes bash; this checks the runtime guard too
    expect(() => validateAllowedCommand(directory, { bin: 'bash', args: ['--version'] })).toThrow(
      WorkspaceError,
    );
  });

  it('runs an allowed command', async () => {
    const result = await runAllowedCommand(directory, { bin: 'node', args: ['--version'] });
    expect(result.passed).toBe(true);
    expect(result.output).toMatch(/^v\d+/);
  });

  it('strips the workspace root from command output', async () => {
    await writeWorkspaceFile(directory, 'cli.mjs', 'console.log("hi";\n');
    const result = await runAllowedCommand(directory, {
      bin: 'node',
      args: ['--check', 'cli.mjs'],
    });
    expect(result.passed).toBe(false);
    expect(result.output).toContain('cli.mjs');
    expect(result.output).not.toContain(directory);
    expect(result.output).not.toContain(directory.replaceAll('\\', '/'));
  });

  it('relativizes both slash styles', () => {
    const forward = directory.replaceAll('\\', '/');
    const text = `${directory}${sep}a.mjs:3 and ${forward}/b.mjs:4`;
    expect(relativizePaths(text, directory)).toBe('a.mjs:3 and b.mjs:4');
  });
});

it('refuses to follow linked directories', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'patchwork-other-'));
  try {
    await symlink(outside, join(directory, 'linked'), 'junction');
    await expect(writeWorkspaceFile(directory, 'linked/foo.js', '')).rejects.toThrow(
      WorkspaceError,
    );
    await expect(readWorkspaceFile(directory, 'linked/foo.js')).rejects.toThrow(WorkspaceError);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});
it('parses the complete manifest and checks option-like script names', async () => {
  await writeWorkspaceFile(directory, '--example.js', 'const x = 1;');
  await writeWorkspaceFile(
    directory,
    'package.json',
    JSON.stringify({ description: 'x'.repeat(21000) }),
  );
  expect((await runChecks(directory)).passed).toBe(true);
  await writeWorkspaceFile(directory, 'package.json', '{}'.padEnd(20000) + 'invalid');
  expect((await runChecks(directory)).passed).toBe(false);
});
