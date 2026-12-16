import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_READ_CHARS = 20_000;
const COMMAND_TIMEOUT_MS = 15_000;

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

export function resolveWorkspacePath(root: string, relativePath: string): string {
  const base = resolve(root);
  const target = resolve(base, relativePath);
  const inside = relative(base, target);
  if (
    !inside ||
    isAbsolute(relativePath) ||
    inside === '..' ||
    inside.startsWith('..' + sep) ||
    isAbsolute(inside) ||
    relativePath.includes(':')
  ) {
    throw new WorkspaceError(`Path escapes the workspace: ${relativePath}`);
  }
  // Check existing ancestors as well as the leaf, including dangling links.
  let current = base;
  for (const component of inside.split(sep)) {
    current = join(current, component);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) {
      throw new WorkspaceError('Linked workspace paths are not allowed');
    }
  }
  return target;
}

export async function writeWorkspaceFile(
  root: string,
  relativePath: string,
  content: string,
): Promise<void> {
  const target = resolveWorkspacePath(root, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
}

export async function readWorkspaceFile(root: string, relativePath: string): Promise<string> {
  const content = await readFile(resolveWorkspacePath(root, relativePath), 'utf8');
  return content.slice(0, MAX_READ_CHARS);
}

export async function readPackageJson(root: string): Promise<unknown> {
  // QA must parse the complete manifest, even when it exceeds the model preview.
  return JSON.parse(await readFile(resolveWorkspacePath(root, 'package.json'), 'utf8'));
}

export async function listWorkspaceFiles(root: string): Promise<string[]> {
  const base = resolve(root);
  const files: string[] = [];

  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(relative(base, fullPath).replaceAll('\\', '/'));
      }
    }
  }

  await walk(base);
  return files.sort();
}

export interface AllowedCommand {
  bin: 'node';
  args: string[];
}

export function validateAllowedCommand(root: string, command: AllowedCommand): string[] {
  if (command.bin !== 'node') {
    throw new WorkspaceError(`Only the node binary is allowed, received ${command.bin}`);
  }

  if (command.args.length === 1 && command.args[0] === '--version') {
    return command.args;
  }

  const [first, second, ...rest] = command.args;
  if (first !== '--check' || !second || rest.length > 0) {
    throw new WorkspaceError('Only "node --check <file>" and "node --version" are allowed');
  }
  if (!/\.(?:js|mjs|cjs)$/i.test(second)) {
    throw new WorkspaceError('node --check must target a .js, .mjs or .cjs file');
  }
  return ['--check', resolveWorkspacePath(root, second)];
}

/**
 * Node reports syntax errors with absolute paths. Showing the model, the board and the report
 * workspace-relative paths is shorter and keeps the machine's directory layout out of them.
 */
export function relativizePaths(text: string, root: string): string {
  const absolute = resolve(root);
  const variants = new Set([absolute, absolute.replaceAll('\\', '/')]);
  let result = text;
  for (const variant of variants) {
    result = result.split(`${variant}\\`).join('').split(`${variant}/`).join('');
  }
  return result;
}

export interface CommandResult {
  command: string;
  passed: boolean;
  output: string;
}

export async function runAllowedCommand(
  root: string,
  command: AllowedCommand,
): Promise<CommandResult> {
  const args = validateAllowedCommand(root, command);
  const rendered = `${command.bin} ${command.args.join(' ')}`;

  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, shell: false });
    let output = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(new WorkspaceError(`Command timed out: ${rendered}`));
    }, COMMAND_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      resolvePromise({
        command: rendered,
        passed: code === 0,
        output: relativizePaths(output.trim(), root),
      });
    });
  });
}
