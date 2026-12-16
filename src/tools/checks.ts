import type { CheckReport, CheckResult } from '../types/payloads.js';
import { listWorkspaceFiles, readPackageJson, runAllowedCommand } from './workspace.js';

const SCRIPT_PATTERN = /\.(?:js|mjs|cjs)$/i;

/** The fixed QA suite: syntax-check every script and parse package.json. */
export async function runChecks(workspaceDir: string): Promise<CheckReport> {
  const files = await listWorkspaceFiles(workspaceDir);
  const checks: CheckResult[] = [];

  const scripts = files.filter((file) => SCRIPT_PATTERN.test(file));
  if (scripts.length === 0) {
    checks.push({ command: 'find scripts', passed: false, output: 'no .js, .mjs or .cjs files' });
  }
  for (const file of scripts) {
    try {
      checks.push(await runAllowedCommand(workspaceDir, { bin: 'node', args: ['--check', file] }));
    } catch (error) {
      checks.push({
        command: `node --check ${file}`,
        passed: false,
        output: error instanceof Error ? error.message : String(error),
      });
    }
  }

  checks.push(await checkPackageJson(workspaceDir));
  return { passed: checks.every((check) => check.passed), checks };
}

async function checkPackageJson(workspaceDir: string): Promise<CheckResult> {
  const command = 'parse package.json';
  try {
    await readPackageJson(workspaceDir);
    return { command, passed: true, output: 'valid JSON' };
  } catch {
    return { command, passed: false, output: 'missing or invalid JSON' };
  }
}

export function formatReport(report: CheckReport): string {
  const lines = report.checks.map(
    (check) =>
      `${check.passed ? 'PASS' : 'FAIL'} ${check.command}${check.output ? `: ${check.output}` : ''}`,
  );
  return [`Overall: ${report.passed ? 'PASS' : 'FAIL'}`, ...lines].join('\n');
}
