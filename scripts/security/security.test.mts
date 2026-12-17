import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanStaged } from './scan.mts';
import { HISTORY_OPTIONS } from './scan-process.mts';

const source = fileURLToPath(new URL('../../', import.meta.url));
const temporaryRoot = mkdtempSync(join(tmpdir(), 'repo-security-test-'));
const home = join(temporaryRoot, 'home');
mkdirSync(home);
const environment: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: process.env.TMPDIR,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
};

// Read-only fingerprint. Every mutating Git command below is restricted to a
// freshly created fixture, never the source repository's index.
const sourceIndex = join(source, '.git/index');
function indexFingerprint(): string | undefined {
  return existsSync(sourceIndex)
    ? createHash('sha256').update(readFileSync(sourceIndex)).digest('hex')
    : undefined;
}
const originalIndex = indexFingerprint();
after(() => {
  assert.equal(indexFingerprint(), originalIndex, 'source index must remain unchanged');
  rmSync(temporaryRoot, { recursive: true, force: true });
});

function command(cwd: string, executable: string, args: string[], env = environment) {
  assert.ok(cwd.startsWith(`${temporaryRoot}/`), 'commands must target a disposable fixture');
  return spawnSync(executable, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 45_000,
    maxBuffer: 1024 * 1024,
  });
}

function git(cwd: string, ...args: string[]): string {
  const result = command(cwd, 'git', args);
  assert.equal(result.status, 0, 'fixture Git operation must succeed');
  return result.stdout;
}

function write(cwd: string, name: string, content = 'synthetic fixture\n'): void {
  const path = join(cwd, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function fixture(): string {
  const cwd = mkdtempSync(join(temporaryRoot, 'repo-'));
  git(cwd, 'init', '--quiet');
  git(cwd, 'config', 'user.name', 'Synthetic Security Fixture');
  git(cwd, 'config', 'user.email', 'fixture@example.invalid');
  git(cwd, 'config', 'commit.gpgsign', 'false');
  for (const name of [
    '.gitleaks.toml',
    '.githooks/pre-commit',
    'scripts/security/scan.mts',
    'scripts/security/scan-process.mts',
  ]) {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    copyFileSync(join(source, name), join(cwd, name));
  }
  chmodSync(join(cwd, '.githooks/pre-commit'), 0o755);
  git(cwd, 'add', '.');
  const setup = security(cwd, 'setup');
  assert.equal(setup.status, 0, 'fixture hook setup must succeed');
  return cwd;
}

function security(cwd: string, mode: string, env = environment, policy?: string) {
  return command(
    cwd,
    process.execPath,
    [join(cwd, 'scripts/security/scan.mts'), mode, ...(policy ? [policy] : [])],
    env,
  );
}

function commit(cwd: string, env = environment, ...extra: string[]) {
  return command(
    cwd,
    'git',
    ['commit', '--quiet', '-m', 'Synthetic fixture change', ...extra],
    env,
  );
}

function ciScan(cwd: string, base?: string, env = environment) {
  return command(
    cwd,
    'bash',
    [join(source, 'scripts/security/ci-scan.sh'), ...(base ? [base] : [])],
    env,
  );
}

const permissiveCandidatePolicy = '[extend]\nuseDefault = true\n[[allowlists]]\nregexes = [".*"]\n';

function canary(): string {
  // Generated only in disposable fixtures, never a registered credential.
  return ['gh', 'p_'].join('') + randomBytes(18).toString('hex');
}

function scannerStub(cwd: string, body: string): string {
  const path = join(cwd, 'fake-bin/gitleaks');
  write(cwd, 'fake-bin/gitleaks', `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const historicalPlaceholderCommit = 'ec74d1a094675177e71af90b7644a3c4bd20d327';
const starterPlaceholder = ['abc123', 'def456'].join('');
const starterBadge = `https://img.shields.io/circleci/build/github/nestjs/nest/master?token=${starterPlaceholder}\n`;

function fixtureException(commit: string): string {
  const policy = readFileSync(join(source, '.gitleaks.toml'), 'utf8');
  assert.equal(policy.split(historicalPlaceholderCommit).length, 2);
  // Substitute only the commit selector for a disposable repository.
  return policy.replace(historicalPlaceholderCommit, commit);
}

function nativeHistoryStatus(cwd: string, policy: string) {
  const config = join(mkdtempSync(join(temporaryRoot, 'allowlist-')), 'policy.toml');
  writeFileSync(config, policy);
  return command(cwd, 'gitleaks', [
    'git',
    '--config',
    config,
    `--log-opts=${HISTORY_OPTIONS}`,
    '--redact=100',
    '--exit-code=10',
    '--no-banner',
    '--log-level=error',
    '--ignore-gitleaks-allow',
    '.',
  ]).status;
}

test('historical exception requires every selector to match', () => {
  const cases = [
    { name: 'reviewed placeholder', expected: 0 },
    { name: 'different commit', differentCommit: true },
    { name: 'different value', content: `api_key = "${randomBytes(32).toString('base64url')}"\n` },
    { name: 'value substring', content: `api_key = "prefix${starterPlaceholder}suffix"\n` },
    { name: 'different file', path: 'apps/api/other.md' },
    { name: 'path prefix', path: 'nested/apps/api/README.md' },
    { name: 'path suffix', path: 'apps/api/README.md.bak' },
    { name: 'different rule', differentRule: true },
  ];
  for (const {
    name,
    expected = 10,
    path = 'apps/api/README.md',
    content = starterBadge,
    differentCommit,
    differentRule,
  } of cases) {
    const cwd = fixture();
    write(cwd, path, content);
    git(cwd, 'add', '--', path);
    assert.equal(commit(cwd, environment, '--no-verify').status, 0);
    const revision = git(cwd, 'rev-parse', 'HEAD').trim();
    let policy = fixtureException(differentCommit ? historicalPlaceholderCommit : revision);
    if (differentRule)
      policy += `
[[rules]]
id = "fixture-placeholder-rule"
regex = '''token=(${starterPlaceholder})'''
secretGroup = 1
`;
    assert.equal(nativeHistoryStatus(cwd, policy), expected, name);
  }
});

test('historical exception needs trusted base policy and does not allow later commits', () => {
  const cwd = fixture();
  write(cwd, 'apps/api/README.md', starterBadge);
  git(cwd, 'add', 'apps/api/README.md');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  const historical = git(cwd, 'rev-parse', 'HEAD').trim();
  write(cwd, '.gitleaks.toml', fixtureException(historical));
  git(cwd, 'add', '.gitleaks.toml');
  assert.equal(commit(cwd).status, 0);
  const reviewedBase = git(cwd, 'rev-parse', 'HEAD').trim();
  assert.match(ciScan(cwd, historical).stderr, /SECRETS_FOUND/);
  assert.equal(ciScan(cwd, reviewedBase).status, 0);
  assert.equal(security(cwd, 'history').status, 0);
  git(cwd, 'rm', 'apps/api/README.md');
  assert.equal(commit(cwd).status, 0);
  write(cwd, 'apps/api/README.md', starterBadge);
  git(cwd, 'add', 'apps/api/README.md');
  assert.match(commit(cwd).stderr, /SECRETS_FOUND/);
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  assert.match(security(cwd, 'history').stderr, /SECRETS_FOUND/);
  assert.match(ciScan(cwd, reviewedBase).stderr, /SECRETS_FOUND/);
});

test('clean staged content and initial commits pass; setup is explicit and idempotent', () => {
  const cwd = fixture();
  assert.equal(git(cwd, 'config', '--local', '--get', 'core.hooksPath').trim(), '.githooks');
  assert.equal(security(cwd, 'setup').status, 0);
  write(cwd, 'clean.txt');
  git(cwd, 'add', 'clean.txt');
  assert.equal(commit(cwd).status, 0);
  assert.equal(security(cwd, 'staged').status, 0);
});

test('setup refuses to replace another hook manager', () => {
  const cwd = fixture();
  git(cwd, 'config', '--local', 'core.hooksPath', 'other-hooks');
  assert.notEqual(security(cwd, 'setup').status, 0);
  assert.equal(git(cwd, 'config', '--local', '--get', 'core.hooksPath').trim(), 'other-hooks');
});

test('initial staged secrets fail without leaking values in output', () => {
  const cwd = fixture();
  const value = canary();
  write(cwd, 'source.txt', `api_key = "${value}"\n`);
  git(cwd, 'add', 'source.txt');
  const result = commit(cwd);
  assert.notEqual(result.status, 0);
  assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
  assert.match(result.stderr, /SECRETS_FOUND/);
});

test('staged secrets cannot be hidden by a clean unstaged working copy', () => {
  const cwd = fixture();
  write(cwd, 'partial.txt', `api_key = "${canary()}"\n`);
  git(cwd, 'add', 'partial.txt');
  write(cwd, 'partial.txt', 'clean working copy\n');
  assert.notEqual(commit(cwd).status, 0);
});

test('unstaged secrets are not mistaken for staged content', () => {
  const cwd = fixture();
  write(cwd, 'partial.txt', 'clean staged content\n');
  git(cwd, 'add', 'partial.txt');
  write(cwd, 'partial.txt', `api_key = "${canary()}"\n`);
  assert.equal(commit(cwd).status, 0);
});

test('Git temporary indexes used by path-limited commits are preserved', () => {
  const cwd = fixture();
  write(cwd, 'selected.txt');
  git(cwd, 'add', 'selected.txt');
  assert.equal(commit(cwd).status, 0);
  write(cwd, 'unselected.txt', `api_key = "${canary()}"\n`);
  git(cwd, 'add', 'unselected.txt');
  write(cwd, 'selected.txt', 'clean selected change\n');
  assert.equal(commit(cwd, environment, '--only', '--', 'selected.txt').status, 0);
  write(cwd, 'selected.txt', `api_key = "${canary()}"\n`);
  const result = commit(cwd, environment, '--only', '--', 'selected.txt');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SECRETS_FOUND/);
});

for (const name of [
  '.env',
  '.env.local',
  'nested/.env.production',
  'nested/.ENV',
  '.env.example.local',
  'archive.p12',
  'archive.pfx',
  'id_ed25519',
  '.aws/credentials',
  '.git-credentials',
  '.netrc',
  '.kube/config',
  'folder with spaces/.env',
  'folder\nwith-newline/.env',
]) {
  test(`sensitive filename is blocked: ${JSON.stringify(name)}`, () => {
    const cwd = fixture();
    write(cwd, name);
    git(cwd, 'add', '--force', '--', name);
    const result = commit(cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SENSITIVE_FILENAME/);
  });
}

test('ordinary configuration, certificates and synthetic fixture filenames are allowed', () => {
  const cwd = fixture();
  write(cwd, '.npmrc', 'registry=https://registry.npmjs.org/\n');
  write(cwd, 'public.pem', '-----BEGIN CERTIFICATE-----\nsynthetic-public-fixture\n');
  write(cwd, 'fixture.key');
  write(cwd, 'credentials.json', '{"synthetic":true}\n');
  write(cwd, '.aws/config', '[default]\nregion=eu-west-1\n');
  git(cwd, 'add', '.');
  assert.equal(commit(cwd).status, 0);
});

test('allowed filenames still undergo content scanning', () => {
  const cwd = fixture();
  write(cwd, '.npmrc', `api_key = "${canary()}"\n`);
  git(cwd, 'add', '.npmrc');
  assert.notEqual(commit(cwd).status, 0);
});

test('exact .env.example basenames are allowed at any depth, but still scanned', () => {
  const cwd = fixture();
  write(cwd, '.env.example', 'VALUE=REPLACE_ME\n');
  write(cwd, 'nested/.env.example', 'VALUE=REPLACE_ME\n');
  git(cwd, 'add', '--force', '.env.example', 'nested/.env.example');
  assert.equal(commit(cwd).status, 0);
  write(cwd, 'nested/.env.example', `api_key = "${canary()}"\n`);
  git(cwd, 'add', 'nested/.env.example');
  assert.notEqual(commit(cwd).status, 0);
});

test('deleting a previously tracked sensitive filename remains possible', () => {
  const cwd = fixture();
  write(cwd, '.env.local');
  git(cwd, 'add', '--force', '.env.local');
  // Only disposable fixture setup deliberately bypasses the hook.
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  git(cwd, 'rm', '.env.local');
  assert.equal(commit(cwd).status, 0);
});

test('renaming a normal file to a sensitive filename is blocked', () => {
  const cwd = fixture();
  write(cwd, 'ordinary.txt');
  git(cwd, 'add', 'ordinary.txt');
  assert.equal(commit(cwd).status, 0);
  git(cwd, 'mv', 'ordinary.txt', '.env');
  assert.notEqual(commit(cwd).status, 0);
});

test('policy is taken from the active index, not the working tree', () => {
  const cwd = fixture();
  write(cwd, '.gitleaks.toml', 'invalid = [\n');
  assert.equal(commit(cwd).status, 0);
});

test('invalid staged policy fails closed even when no source files changed', () => {
  const cwd = fixture();
  assert.equal(commit(cwd).status, 0);
  write(cwd, '.gitleaks.toml', 'invalid = [\n');
  git(cwd, 'add', '.gitleaks.toml');
  const result = commit(cwd);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SCANNER_FAILED/);
});

test('missing policy fails closed', () => {
  const cwd = fixture();
  git(cwd, 'rm', '--cached', '.gitleaks.toml');
  assert.notEqual(commit(cwd).status, 0);
});

test('missing scanner blocks the executable hook', () => {
  const cwd = fixture();
  const bin = join(cwd, 'limited-bin');
  mkdirSync(bin);
  // A tiny controlled PATH containing only the runtime and Git, not Gitleaks.
  for (const name of ['node', 'git']) {
    const executable = name === 'node' ? process.execPath : '/usr/bin/git';
    write(cwd, `limited-bin/${name}`, `#!/bin/sh\nexec '${executable}' "$@"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const result = commit(cwd, { ...environment, PATH: bin });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /TOOL_MISSING/);
});

test('failing scanners cannot print canaries through the hook', () => {
  const cwd = fixture();
  const value = canary();
  scannerStub(cwd, `printf '%s\\n' '${value}' >&2\nexit 42`);
  const result = commit(cwd, {
    ...environment,
    PATH: `${join(cwd, 'fake-bin')}:${environment.PATH}`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SCANNER_FAILED/);
  assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
});

test('scanner error diagnostics fail closed even with a zero exit status', () => {
  const cwd = fixture();
  scannerStub(cwd, "printf '%s\\n' 'ERR failed to scan source' >&2\nexit 0");
  const result = commit(cwd, {
    ...environment,
    PATH: `${join(cwd, 'fake-bin')}:${environment.PATH}`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SCANNER_FAILED/);
  assert.equal(result.stderr.includes('ERR failed to scan source'), false);
});

test('scanner timeouts fail closed', async () => {
  const cwd = fixture();
  const executable = scannerStub(
    cwd,
    `exec '${process.execPath}' -e 'setInterval(() => {}, 1000)'`,
  );
  await assert.rejects(scanStaged({ cwd, executable, timeoutMs: 100 }), /TIMEOUT/);
});

test('inline allow comments cannot bypass scanning', () => {
  const cwd = fixture();
  write(cwd, 'source.txt', `api_key = "${canary()}" # gitleaks:allow\n`);
  git(cwd, 'add', 'source.txt');
  assert.notEqual(commit(cwd).status, 0);
});

test('candidate ignore files cannot suppress actual finding fingerprints', () => {
  const cwd = fixture();
  write(cwd, 'source.txt', `api_key = "${canary()}"\n`);
  git(cwd, 'add', 'source.txt');
  const report = join(cwd, 'redacted-report.json');
  const result = command(cwd, 'gitleaks', [
    'git',
    '--pre-commit',
    '--staged',
    '--redact=100',
    '--no-banner',
    '--config',
    '.gitleaks.toml',
    '--report-format=json',
    '--report-path',
    report,
  ]);
  assert.notEqual(result.status, 0);
  const findings: { Fingerprint: string }[] = JSON.parse(readFileSync(report, 'utf8'));
  assert.ok(findings.length > 0);
  write(cwd, '.gitleaksignore', findings.map((finding) => finding.Fingerprint).join('\n') + '\n');
  git(cwd, 'add', '.gitleaksignore');
  // Prove these are effective native suppressions, then prove the adapter
  // refuses them. Do not mistake an invalid ignore entry for bypass resistance.
  assert.equal(
    command(cwd, 'gitleaks', [
      'git',
      '--pre-commit',
      '--staged',
      '--redact=100',
      '--no-banner',
      '--config',
      '.gitleaks.toml',
    ]).status,
    0,
  );
  const blocked = commit(cwd);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /UNSUPPORTED_IGNORE_FILE/);
  const history = security(cwd, 'history');
  assert.notEqual(history.status, 0);
  assert.match(history.stderr, /UNSUPPORTED_IGNORE_FILE/);
  assert.match(ciScan(cwd).stderr, /ignore/);
});

test('history scan detects a synthetic secret committed and subsequently deleted', () => {
  const cwd = fixture();
  const value = canary();
  write(cwd, 'historical.txt', `api_key = "${value}"\n`);
  git(cwd, 'add', 'historical.txt');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  git(cwd, 'rm', 'historical.txt');
  assert.equal(commit(cwd).status, 0);
  const result = security(cwd, 'history');
  assert.notEqual(result.status, 0);
  assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
});

test('history scan can use explicit trusted policy despite weakened candidate policy', () => {
  const cwd = fixture();
  const trustedPolicy = join(temporaryRoot, 'trusted-policy.toml');
  copyFileSync(join(source, '.gitleaks.toml'), trustedPolicy);
  write(cwd, 'source.txt', `api_key = "${canary()}"\n`);
  git(cwd, 'add', 'source.txt');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  write(cwd, '.gitleaks.toml', 'title = "Candidate policy must not be trusted"\n');
  assert.notEqual(security(cwd, 'history', environment, trustedPolicy).status, 0);
});

test('CI scan step passes clean fetched history', () => {
  const cwd = fixture();
  assert.equal(commit(cwd).status, 0);
  assert.equal(ciScan(cwd, git(cwd, 'rev-parse', 'HEAD').trim()).status, 0);
  assert.equal(ciScan(cwd).status, 0);
});

test('CI uses base policy and detects a deleted secret despite permissive candidate policy', () => {
  const cwd = fixture();
  assert.equal(commit(cwd).status, 0);
  const base = git(cwd, 'rev-parse', 'HEAD').trim();
  const value = canary();
  write(cwd, '.gitleaks.toml', permissiveCandidatePolicy);
  write(cwd, 'historical.txt', `api_key = "${value}"\n`);
  git(cwd, 'add', '.gitleaks.toml', 'historical.txt');
  // Accepted limitation: staged policy can suppress secrets in the same commit.
  assert.equal(commit(cwd).status, 0);
  const beforeDeletion = ciScan(cwd, base);
  assert.notEqual(beforeDeletion.status, 0);
  assert.match(beforeDeletion.stderr, /SECRETS_FOUND/);
  assert.equal(`${beforeDeletion.stdout}${beforeDeletion.stderr}`.includes(value), false);
  git(cwd, 'rm', 'historical.txt');
  assert.equal(commit(cwd).status, 0);
  assert.equal(security(cwd, 'history').status, 0, 'candidate policy really suppresses findings');
  const result = ciScan(cwd, base);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SECRETS_FOUND/);
  assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
});

test('CI bootstrap uses upstream defaults when the base has no policy', () => {
  const cwd = fixture();
  git(cwd, 'rm', '--force', '.gitleaks.toml');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  const base = git(cwd, 'rev-parse', 'HEAD').trim();
  write(cwd, '.gitleaks.toml', permissiveCandidatePolicy);
  write(cwd, 'source.txt', `api_key = "${canary()}"\n`);
  git(cwd, 'add', '.gitleaks.toml', 'source.txt');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  const result = ciScan(cwd, base);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SECRETS_FOUND/);
});

test('CI refuses an invalid existing base policy instead of falling back', () => {
  const cwd = fixture();
  write(cwd, '.gitleaks.toml', 'invalid = [\n');
  git(cwd, 'add', '.gitleaks.toml');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  const base = git(cwd, 'rev-parse', 'HEAD').trim();
  write(cwd, '.gitleaks.toml', permissiveCandidatePolicy);
  const result = ciScan(cwd, base);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SCANNER_FAILED/);
});

test('merge-only secrets are detected locally and in CI, including after deletion', () => {
  const cwd = fixture();
  write(cwd, 'resolution.txt', 'base\n');
  git(cwd, 'add', 'resolution.txt');
  assert.equal(commit(cwd).status, 0);
  const main = git(cwd, 'symbolic-ref', '--short', 'HEAD').trim();
  const base = git(cwd, 'rev-parse', 'HEAD').trim();
  git(cwd, 'checkout', '--quiet', '-b', 'side');
  write(cwd, 'resolution.txt', 'side parent is clean\n');
  git(cwd, 'add', 'resolution.txt');
  assert.equal(commit(cwd).status, 0);
  git(cwd, 'checkout', '--quiet', main);
  write(cwd, 'resolution.txt', 'first parent is clean\n');
  git(cwd, 'add', 'resolution.txt');
  assert.equal(commit(cwd).status, 0);
  // Both parents and all their ancestors pass the real scanner.
  assert.equal(security(cwd, 'history').status, 0);
  assert.equal(ciScan(cwd, base).status, 0);
  assert.equal(command(cwd, 'git', ['merge', '--no-commit', '--no-ff', 'side']).status, 1);
  const value = canary();
  write(cwd, 'resolution.txt', `api_key = "${value}"\n`);
  git(cwd, 'add', 'resolution.txt');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  assert.equal(git(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length, 3);
  // Demonstrate the original omission with the actual pinned scanner.
  assert.equal(
    command(cwd, 'gitleaks', [
      'git',
      '--config',
      '.gitleaks.toml',
      '--log-opts=--all --full-history',
      '--redact=100',
      '--no-banner',
      '--log-level=error',
      '.',
    ]).status,
    0,
  );
  for (const deleted of [false, true]) {
    if (deleted) {
      git(cwd, 'rm', 'resolution.txt');
      assert.equal(commit(cwd).status, 0);
    }
    for (const result of [security(cwd, 'history'), ciScan(cwd, base)]) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /SECRETS_FOUND/);
      assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
    }
  }
});

function failingGit(
  cwd: string,
  operation: 'diff' | 'log',
  partial: boolean,
  fault?: 'overflow' | 'timeout',
) {
  const executable = command(cwd, '/bin/sh', ['-c', 'command -v git']).stdout.trim();
  assert.ok(executable.startsWith('/'));
  const patch = git(
    cwd,
    ...(operation === 'diff'
      ? ['diff', '-U0', '--cached', '--', 'clean.txt']
      : ['log', '-p', '-U0', '-1', '--', 'clean.txt']),
  );
  assert.ok(patch.includes('diff --git'), 'partial fixture must contain a real clean patch');
  const value = canary();
  const directory = `controlled-${value}`;
  const failure =
    fault === 'overflow'
      ? 'process.stdout.write(Buffer.alloc(17 * 1024 * 1024, 32));'
      : fault === 'timeout'
        ? 'setInterval(() => {}, 1000);'
        : `process.stdout.write(${JSON.stringify(partial ? patch : '')}, () => { process.exitCode = 43; });`;
  const body = `#!/bin/sh
exec '${process.execPath}' - "$@" <<'JS'
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const operation = args[0] === '-C' ? args[2] : args[0];
if (operation === ${JSON.stringify(operation)} && args.includes('-U0')) {
  ${failure}
} else {
  const result = spawnSync(${JSON.stringify(executable)}, args, { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}

JS
`;
  write(cwd, `${directory}/git`, body);
  chmodSync(join(cwd, directory, 'git'), 0o755);
  return { value, env: { ...environment, PATH: `${join(cwd, directory)}:${environment.PATH}` } };
}

for (const operation of ['diff', 'log'] as const) {
  for (const partial of [false, true]) {
    test(`silent Git ${operation} failure blocks actual scans (${partial ? 'partial clean patch' : 'no output'})`, () => {
      const cwd = fixture();
      assert.equal(commit(cwd).status, 0);
      write(cwd, 'clean.txt', 'clean patch content\n');
      git(cwd, 'add', 'clean.txt');
      if (operation === 'log') assert.equal(commit(cwd).status, 0);
      const { value, env } = failingGit(cwd, operation, partial);
      // Verify this is the upstream failure, not a preliminary inspection error:
      // native 8.30.1 silently accepts the failing patch-producing Git command.
      const native = command(
        cwd,
        'gitleaks',
        [
          'git',
          '--config',
          '.gitleaks.toml',
          '--redact=100',
          '--no-banner',
          '--log-level=error',
          ...(operation === 'diff'
            ? ['--pre-commit', '--staged']
            : ['--log-opts=--all --full-history --diff-merges=first-parent']),
          '.',
        ],
        env,
      );
      assert.equal(native.status, 0, 'fixture must reproduce the scanner subprocess defect');
      assert.equal(native.stderr, '', 'actual generation failure must be silent');
      const results = [security(cwd, operation === 'diff' ? 'staged' : 'history', env)];
      if (operation === 'log') results.push(ciScan(cwd, undefined, env));
      for (const result of results) {
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /GIT_FAILED/);
        assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
        assert.equal(result.stderr.includes('clean patch content'), false);
      }
    });
  }
}

test('scanner success without actual Git generation cannot satisfy supervision', () => {
  const cwd = fixture();
  scannerStub(cwd, 'exit 0');
  const env = { ...environment, PATH: `${join(cwd, 'fake-bin')}:${environment.PATH}` };
  const result = security(cwd, 'staged', env);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT_FAILED/);
});

for (const operation of ['diff', 'log'] as const) {
  test(`Git ${operation} output overflow fails closed`, () => {
    const cwd = fixture();
    assert.equal(commit(cwd).status, 0);
    write(cwd, 'clean.txt', 'clean patch content\n');
    git(cwd, 'add', 'clean.txt');
    if (operation === 'log') assert.equal(commit(cwd).status, 0);
    const { value, env } = failingGit(cwd, operation, false, 'overflow');
    const results = [security(cwd, operation === 'diff' ? 'staged' : 'history', env)];
    if (operation === 'log') results.push(ciScan(cwd, undefined, env));
    for (const result of results) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /GIT_FAILED/);
      assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
    }
  });
}

test('actual Git generation timeout fails closed before the scanner deadline', () => {
  const cwd = fixture();
  write(cwd, 'clean.txt', 'clean patch content\n');
  git(cwd, 'add', 'clean.txt');
  const { env } = failingGit(cwd, 'diff', false, 'timeout');
  // Run the injected deadline in a separate Node process, without changing the
  // real process environment or any index outside this fixture.
  const result = command(
    cwd,
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { scanStaged } from './scripts/security/scan.mts'; try { await scanStaged({ cwd: process.cwd(), timeoutMs: 10500 }); } catch (error) { process.stderr.write(error.message.includes('GIT_FAILED') ? 'SANITIZED_SCAN_FAILURE' : 'UNEXPECTED_FAILURE'); process.exitCode = 1; }",
    ],
    env,
  );
  assert.notEqual(result.status, 0);
  assert.equal(result.error, undefined, 'fixture outer timeout must not be the failure mechanism');
  assert.equal(result.stderr, 'SANITIZED_SCAN_FAILURE');
});

for (const script of ['scan.mts', 'scan-process.mts']) {
  for (const invocation of ['canonical', 'directory symlink', 'script symlink']) {
    test(`${script} rejects secrets through ${invocation} invocation`, () => {
      const cwd = fixture();
      const value = canary();
      write(cwd, 'source.txt', `api_key = "${value}"\n`);
      git(cwd, 'add', 'source.txt');
      if (script === 'scan-process.mts') {
        assert.equal(commit(cwd, environment, '--no-verify').status, 0);
      }
      const canonical = realpathSync(join(cwd, 'scripts/security', script));
      let path = canonical;
      if (invocation === 'directory symlink') {
        const link = join(cwd, 'linked-scripts');
        symlinkSync(dirname(canonical), link, 'dir');
        path = join(link, script);
      } else if (invocation === 'script symlink') {
        path = join(cwd, 'linked-script.mts');
        symlinkSync(canonical, path);
      }
      const result = command(cwd, process.execPath, [
        path,
        script === 'scan.mts' ? 'staged' : join(cwd, '.gitleaks.toml'),
      ]);
      assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /SECRETS_FOUND/);
    });
  }
}

test('module imports have no CLI side effects; unresolved entry points fail', () => {
  const cwd = fixture();
  const imported = command(cwd, process.execPath, [
    '--input-type=module',
    '-e',
    "await import('./scripts/security/scan.mts'); await import('./scripts/security/scan-process.mts'); process.stdout.write('IMPORTED');",
  ]);
  assert.equal(imported.status, 0);
  assert.equal(imported.stdout, 'IMPORTED');
  assert.equal(imported.stderr, '');
  symlinkSync(join(cwd, 'missing.mts'), join(cwd, 'broken.mts'));
  const missing = command(cwd, process.execPath, [join(cwd, 'broken.mts'), 'staged']);
  assert.notEqual(missing.status, 0);
});

test('textconv and external diff drivers cannot execute or suppress plain-text findings', () => {
  const cwd = fixture();
  const marker = join(cwd, 'driver-ran');
  const driver = join(cwd, 'driver.sh');
  write(cwd, 'driver.sh', `#!/bin/sh\nprintf ran > '${marker}'\nprintf 'clean replacement\\n'\n`);
  chmodSync(driver, 0o755);
  git(cwd, 'config', 'diff.fixture.textconv', driver);
  git(cwd, 'config', 'diff.fixture.command', driver);
  write(cwd, '.gitattributes', 'source.txt diff=fixture\n');
  const value = canary();
  write(cwd, 'source.txt', `api_key = "${value}"\n`);
  git(cwd, 'add', '.gitattributes', 'source.txt');
  // Prove the fixture's driver really executes and hides the plaintext first.
  git(cwd, 'diff', '--cached', '--textconv', '--no-ext-diff', '--', 'source.txt');
  assert.equal(existsSync(marker), true);
  rmSync(marker);
  const staged = security(cwd, 'staged');
  assert.equal(commit(cwd, environment, '--no-verify').status, 0);
  for (const result of [staged, security(cwd, 'history'), ciScan(cwd)]) {
    assert.equal(`${result.stdout}${result.stderr}`.includes(value), false);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SECRETS_FOUND/);
  }
  assert.equal(existsSync(marker), false);
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
  // Node cannot reap arbitrary grandchildren. A reparented Linux zombie is
  // terminated, and must be reaped by its adopter rather than this test process.
  if (process.platform === 'linux') {
    try {
      if (/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))) return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
  return true;
}

for (const fault of ['timeout', 'overflow'] as const) {
  test(`Git ${fault} cleanup stops a real descendant and preserves unrelated processes`, async () => {
    const cwd = fixture();
    write(cwd, 'clean.txt', 'clean\n');
    git(cwd, 'add', 'clean.txt');
    const gitPath = command(cwd, '/bin/sh', ['-c', 'command -v git']).stdout.trim();
    const pidFile = join(cwd, 'descendant.pid');
    const helper = join(cwd, 'descendant.cjs');
    const parent = join(cwd, 'controlled-git.cjs');
    write(
      cwd,
      'descendant.cjs',
      `
const fs = require('node:fs');
process.on('SIGTERM', () => {});
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);
`,
    );
    write(
      cwd,
      'controlled-git.cjs',
      `
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const args = process.argv.slice(2);
const operation = args[0] === '-C' ? args[2] : args[0];
if (operation === 'diff' && args.includes('-U0')) {
  spawn(process.execPath, [${JSON.stringify(helper)}], { stdio: 'ignore' });
  const wait = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(pidFile)})) return;
    clearInterval(wait);
    ${fault === 'overflow' ? 'process.stdout.write(Buffer.alloc(17 * 1024 * 1024, 32));' : ''}
  }, 10);
  setInterval(() => {}, 1000);
} else {
  const result = spawnSync(${JSON.stringify(gitPath)}, args, { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}
`,
    );
    write(cwd, 'controlled-bin/git', `#!/bin/sh\nexec '${process.execPath}' '${parent}' "$@"\n`);
    chmodSync(join(cwd, 'controlled-bin/git'), 0o755);
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      env: environment,
      stdio: 'ignore',
    });
    const unrelatedClosed = new Promise<void>((done) => unrelated.once('close', () => done()));
    let descendant: number | undefined;
    const before = readdirSync(tmpdir()).filter((name) =>
      /^(repo-scan-process-|repo-secret-scan-)/.test(name),
    );
    try {
      const started = Date.now();
      const result = command(
        cwd,
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import { scanStaged } from './scripts/security/scan.mts'; try { await scanStaged({ cwd: process.cwd(), timeoutMs: 11500 }); } catch (error) { process.stderr.write(error.message); process.exitCode = 1; }",
        ],
        { ...environment, PATH: `${join(cwd, 'controlled-bin')}:${environment.PATH}` },
      );
      assert.equal(result.error, undefined, 'outer fixture timeout must not trigger');
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /GIT_FAILED/);
      assert.ok(Date.now() - started < 8000, 'Git deadline and escalation must be bounded');
      descendant = Number(readFileSync(pidFile, 'utf8'));
      assert.ok(Number.isSafeInteger(descendant) && descendant > 1);
      const until = Date.now() + 2000;
      while (isRunning(descendant) && Date.now() < until) {
        await new Promise((done) => setTimeout(done, 25));
      }
      assert.equal(isRunning(descendant), false, 'descendant must no longer be running');
      assert.equal(isRunning(unrelated.pid!), true, 'unrelated process must survive');
      assert.deepEqual(
        readdirSync(tmpdir()).filter((name) =>
          /^(repo-scan-process-|repo-secret-scan-)/.test(name),
        ),
        before,
      );
    } finally {
      if (descendant && isRunning(descendant)) process.kill(descendant, 'SIGKILL');
      unrelated.kill('SIGKILL');
      await unrelatedClosed;
    }
  });
}
