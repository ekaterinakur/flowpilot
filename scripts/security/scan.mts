import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  commandEnvironment,
  HISTORY_OPTIONS,
  run,
  runGitScan,
  SecurityFailure,
} from './scan-process.mts';
import type { ScanOptions } from './scan-process.mts';

const POLICY_FILE = '.gitleaks.toml';
function isSensitivePath(path: string): boolean {
  const name = basename(path);
  return (
    (name !== '.env.example' && /^\.env(?:\.|$)/i.test(name)) ||
    /\.(?:p12|pfx|jks|keystore)$/i.test(name) ||
    /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|\.git-credentials|\.netrc)$/i.test(name) ||
    /(?:^|\/)\.ssh(?:\/|$)/i.test(path) ||
    /(?:^|\/)\.aws\/credentials$/i.test(path) ||
    /(?:^|\/)\.kube\/config$/i.test(path)
  );
}

async function scan(
  options: ScanOptions,
  policy: string,
  mode: 'staged' | 'history',
): Promise<void> {
  // v8.30.1 also loads source/.gitleaksignore, even with an explicit ignore path.
  // Refuse it (including symlinks) rather than silently allowing suppressions.
  if (lstatSync(join(options.cwd, '.gitleaksignore'), { throwIfNoEntry: false })) {
    throw new SecurityFailure('UNSUPPORTED_IGNORE_FILE');
  }
  const directory = mkdtempSync(join(tmpdir(), 'repo-secret-scan-'));
  try {
    const config = join(directory, POLICY_FILE);
    writeFileSync(config, policy, { mode: 0o600 });
    const args = [
      '--config',
      config,
      '--ignore-gitleaks-allow',
      '--redact=100',
      '--exit-code=10',
      '--no-banner',
      '--no-color',
      // Error diagnostics are supplementary; Git completion is checked separately.
      '--log-level=error',
      '--max-decode-depth=2',
      '--timeout=30',
    ];
    // Validate even an empty index/history: do not let a no-input shortcut hide
    // invalid scanner configuration.
    await run(options.executable ?? 'gitleaks', ['stdin', ...args], options, '');
    await runGitScan(
      [
        'git',
        ...args,
        ...(mode === 'staged' ? ['--pre-commit', '--staged'] : [`--log-opts=${HISTORY_OPTIONS}`]),
        '.',
      ],
      options,
      mode === 'staged' ? 'diff' : 'log',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function scanStaged(options: ScanOptions): Promise<void> {
  const paths = (
    await run(
      'git',
      [
        'diff',
        '--no-textconv',
        '--no-ext-diff',
        '--cached',
        '--name-only',
        '--diff-filter=ACMRT',
        '--no-renames',
        '-z',
        '--',
      ],
      options,
    )
  ).split('\0');
  if (paths.some(isSensitivePath)) throw new SecurityFailure('SENSITIVE_FILENAME');
  // Read policy from the active index, not a potentially different worktree.
  const policy = await run('git', ['show', `:${POLICY_FILE}`], options);
  await scan(options, policy, 'staged');
}

export async function scanHistory(options: ScanOptions, policyPath: string): Promise<void> {
  await scan(options, readFileSync(policyPath, 'utf8'), 'history');
}

export async function setupHook(options: ScanOptions): Promise<void> {
  const root = (await run('git', ['rev-parse', '--show-toplevel'], options)).trim();
  if (resolve(root) !== resolve(options.cwd)) throw new SecurityFailure('RUN_FROM_ROOT');
  if (!(statSync(join(root, '.githooks/pre-commit')).mode & 0o111)) {
    throw new SecurityFailure('HOOK_NOT_EXECUTABLE');
  }
  // Refuse to silently replace another repository-local hook manager.
  const existing = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
    cwd: options.cwd,
    env: commandEnvironment(),
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 4096,
  });
  if (
    existing.error ||
    existing.signal ||
    ![0, 1].includes(existing.status ?? -1) ||
    (existing.status === 0 && existing.stdout.trim() !== '.githooks')
  ) {
    throw new SecurityFailure('EXISTING_HOOK_CONFIGURATION');
  }
  await run('git', ['config', '--local', 'core.hooksPath', '.githooks'], options);
}

if (import.meta.main) {
  try {
    const options = { cwd: process.cwd() };
    const [mode, policyPath, ...extra] = process.argv.slice(2);
    if (extra.length || (policyPath && mode !== 'history')) throw new SecurityFailure('USAGE');
    if (mode === 'staged') await scanStaged(options);
    else if (mode === 'history') await scanHistory(options, resolve(policyPath ?? POLICY_FILE));
    else if (mode === 'setup') {
      await setupHook(options);
      process.stdout.write('Repository pre-commit hook enabled.\n');
    } else throw new SecurityFailure('USAGE');
  } catch (error) {
    process.stderr.write(
      `${error instanceof SecurityFailure ? error.message : 'Secret scan blocked: could not read policy or run the scan.'}\n`,
    );
    process.exitCode = 1;
  }
}
