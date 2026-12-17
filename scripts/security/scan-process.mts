import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HISTORY_OPTIONS =
  '--all --full-history --diff-merges=first-parent --no-textconv --no-ext-diff';
const MODULE_PATH = fileURLToPath(import.meta.url);
const DEFAULT_TIMEOUT_MS = 35_000;
const MAX_PATCH_BYTES = 16 * 1024 * 1024;
const TERMINATION_GRACE_MS = 250;

// Executable/timeout injection is restricted to disposable regression fixtures.
export type ScanOptions = {
  cwd: string;
  executable?: string;
  timeoutMs?: number;
};

export class SecurityFailure extends Error {
  constructor(code: string) {
    super(`Secret scan blocked: ${code}.`);
  }
}

export function commandEnvironment(): NodeJS.ProcessEnv {
  // Preserve the active index, including git commit --only's temporary index.
  // Exclude inherited credentials, scanner overrides, and Git config injection.
  return {
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    GIT_INDEX_FILE: process.env.GIT_INDEX_FILE,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

// Only the outer command creates a process group. Git shims and their children
// inherit it, so cleanup covers the scanner, Git, and ordinary descendants.
async function capture(
  command: string,
  args: string[],
  options: ScanOptions,
  env: NodeJS.ProcessEnv,
  input?: string,
  ownGroup = true,
  maxBytes = 1024 * 1024,
) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    throw new SecurityFailure('UNSUPPORTED_PLATFORM: POSIX process groups required');
  }
  const child = spawn(command, args, {
    cwd: options.cwd,
    env,
    detached: ownGroup,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let error: NodeJS.ErrnoException | undefined;
  let cleanup: Promise<void> | undefined;
  let escalation: NodeJS.Timeout | undefined;
  let drainDeadline: NodeJS.Timeout | undefined;
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  const destroyPipes = () => {
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  };
  const stop = () => {
    if (cleanup) return;
    if (ownGroup) {
      // detached:true created this group with exactly this child's PID. Never
      // use group 0, the caller's group, or a PID obtained from repository data.
      const pid = child.pid;
      const signalGroup = (signal: NodeJS.Signals) => {
        if (!pid || pid <= 1 || pid === process.pid) return false;
        try {
          process.kill(-pid, signal);
          return true;
        } catch (failure) {
          if ((failure as NodeJS.ErrnoException).code !== 'ESRCH') {
            error ??= Object.assign(new Error('Group termination failed'), {
              code: 'CLEANUP_FAILED',
            });
          }
          return false;
        }
      };
      if (!signalGroup('SIGTERM')) {
        cleanup = Promise.resolve();
        return;
      }
      cleanup = new Promise((done) => {
        setTimeout(() => {
          signalGroup('SIGKILL');
          done();
        }, TERMINATION_GRACE_MS);
      });
    } else {
      // The outer runner owns the group and stops remaining descendants before
      // returning. This shim waits for its direct Git child, not grandchildren.
      cleanup = Promise.resolve();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        escalation = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }, TERMINATION_GRACE_MS);
      }
    }
  };
  const abort = (code: string) => {
    error ??= Object.assign(new Error('Subprocess failed'), { code });
    stop();
    destroyPipes();
  };
  const deadline = setTimeout(() => abort('ETIMEDOUT'), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBytes += chunk.length;
    if (stdoutBytes > maxBytes) abort('ENOBUFS');
    else stdout.push(chunk);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length;
    if (stderrBytes > maxBytes) abort('ENOBUFS');
    else stderr.push(chunk);
  });
  child.stdin.on('error', (failure: NodeJS.ErrnoException) => {
    if (failure.code !== 'EPIPE') abort('PIPE_FAILED');
  });
  child.stdout.on('error', () => abort('PIPE_FAILED'));
  child.stderr.on('error', () => abort('PIPE_FAILED'));
  child.on('error', (failure: NodeJS.ErrnoException) => {
    error ??= failure;
    stop();
    destroyPipes();
  });
  child.on('exit', () => {
    if (escalation) clearTimeout(escalation);
    if (ownGroup) stop();
    // An escaped descendant must not keep inherited descriptors open forever.
    drainDeadline = setTimeout(() => abort('PIPE_FAILED'), 1000);
  });
  child.stdin.end(input ?? '');
  const result = await new Promise<{ status: number | null; signal: NodeJS.Signals | null }>(
    (done) => {
      child.on('close', (status, signal) => done({ status, signal }));
    },
  );
  clearTimeout(deadline);
  if (drainDeadline) clearTimeout(drainDeadline);
  if (escalation) clearTimeout(escalation);
  stop();
  await cleanup;
  return { ...result, error, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
}

export async function run(
  command: string,
  args: string[],
  options: ScanOptions,
  input?: string,
  env = commandEnvironment(),
): Promise<string> {
  const result = await capture(command, args, options, env, input);
  // Never forward diagnostics, source excerpts, filenames, or subprocess errors.
  if (result.error) {
    const code = 'code' in result.error ? result.error.code : undefined;
    if (code === 'ENOENT')
      throw new SecurityFailure('TOOL_MISSING: install Git and Gitleaks on PATH');
    if (code === 'ETIMEDOUT') throw new SecurityFailure('TIMEOUT: the scan did not finish');
  }
  if (command !== 'git' && result.status === 10) {
    throw new SecurityFailure('SECRETS_FOUND: review staged changes or history locally');
  }
  if (
    result.error ||
    result.signal ||
    result.status !== 0 ||
    (command !== 'git' && result.stderr.toString('utf8').trim() !== '')
  ) {
    throw new SecurityFailure(
      command === 'git'
        ? 'GIT_FAILED: check the repository and staged .gitleaks.toml'
        : 'SCANNER_FAILED: check scanner compatibility and policy; diagnostics withheld',
    );
  }
  return result.stdout.toString('utf8');
}

function gitExecutable(options: ScanOptions): string {
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const path = resolve(options.cwd, entry, 'git');
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Continue searching the original PATH before inserting the supervisor.
    }
  }
  throw new SecurityFailure('TOOL_MISSING: install Git and Gitleaks on PATH');
}

export async function runGitScan(
  args: string[],
  options: ScanOptions,
  operation: 'diff' | 'log',
): Promise<void> {
  const executable = gitExecutable(options);
  const directory = mkdtempSync(join(tmpdir(), 'repo-scan-process-'));
  try {
    const records = join(directory, 'records');
    mkdirSync(records);
    const quote = (value: string) => `'${value.replaceAll("'", "'\"'\"'")}'`;
    writeFileSync(
      join(directory, 'git'),
      `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(MODULE_PATH)} supervise-git "$@"\n`,
      { mode: 0o700 },
    );
    await run(options.executable ?? 'gitleaks', args, options, undefined, {
      ...commandEnvironment(),
      PATH: `${directory}${delimiter}${process.env.PATH ?? ''}`,
      REPO_SCAN_GIT: executable,
      REPO_SCAN_RECORDS: records,
      REPO_SCAN_OPERATION: operation,
      REPO_SCAN_PATH: process.env.PATH,
      // Finish Git before Gitleaks's own deadline and the outer process limit.
      REPO_SCAN_GIT_TIMEOUT: String(
        Math.max(1, (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) - 10_000),
      ),
    });
    // v8.30.1 can return success after Git fails silently. Require a positive
    // completion record from every actual patch-producing invocation instead.
    const entries = readdirSync(records);
    if (
      !entries.length ||
      entries.some((entry) => readFileSync(join(records, entry), 'utf8') !== '0')
    ) {
      throw new SecurityFailure('GIT_FAILED: patch generation did not complete successfully');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function superviseGit(args: string[]): Promise<void> {
  const operation = args[0] === '-C' ? args[2] : args[0];
  let record: string | undefined;
  if (operation === process.env.REPO_SCAN_OPERATION) {
    // One file per invocation; an earlier failure cannot be hidden by a retry.
    record = join(process.env.REPO_SCAN_RECORDS!, randomUUID());
    writeFileSync(record, 'running', { mode: 0o600 });
  }
  const operationIndex = args[0] === '-C' ? 2 : 0;
  if (operation === 'diff' || operation === 'log') {
    args.splice(operationIndex + 1, 0, '--no-textconv', '--no-ext-diff');
  }
  const result = await capture(
    process.env.REPO_SCAN_GIT!,
    args,
    { cwd: process.cwd(), timeoutMs: Number(process.env.REPO_SCAN_GIT_TIMEOUT) },
    { ...commandEnvironment(), PATH: process.env.REPO_SCAN_PATH },
    undefined,
    false,
    MAX_PATCH_BYTES,
  );
  // Preserve Git's protocol diagnostics for native remote discovery, etc.
  // These go only to Gitleaks; the outer runner captures and withholds them.
  if (result.stderr?.length) process.stderr.write(result.stderr);
  if (result.error || result.signal || result.status !== 0) {
    if (record) writeFileSync(record, 'failed');
    process.exitCode = 1;
    return;
  }
  // Keep the native Git patch format. Do not turn patches into stdin text scans:
  // that changes removed-line handling and loses filename/rule context.
  process.stdout.on('error', () => {
    process.exitCode = 1;
  });
  process.stdout.write(result.stdout, (error) => {
    if (!error && record) writeFileSync(record, '0');
  });
}

if (import.meta.main) {
  try {
    if (process.argv[2] === 'supervise-git') await superviseGit(process.argv.slice(3));
    else {
      const [policy, ...extra] = process.argv.slice(2);
      if (!policy || extra.length) throw new SecurityFailure('USAGE');
      const options = { cwd: process.cwd(), timeoutMs: 305_000 };
      const args = [
        '--config',
        policy,
        '--redact=100',
        '--exit-code=10',
        '--no-banner',
        '--no-color',
        '--log-level=error',
        '--ignore-gitleaks-allow',
        '--max-decode-depth=2',
      ];
      await run(
        'gitleaks',
        ['stdin', ...args, '--timeout=30'],
        { ...options, timeoutMs: 35_000 },
        '',
      );
      await runGitScan(
        ['git', ...args, `--log-opts=${HISTORY_OPTIONS}`, '--timeout=300', '.'],
        options,
        'log',
      );
    }
  } catch (error) {
    process.stderr.write(
      `${error instanceof SecurityFailure ? error.message : 'Secret scan blocked: subprocess supervision failed; diagnostics withheld.'}\n`,
    );
    process.exitCode = 1;
  }
}
