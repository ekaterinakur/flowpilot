import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { assertTestDatabaseUrl } from './database-target.js';

export function deployTestMigrations(url: string): void {
  const target = assertTestDatabaseUrl(url);
  const result = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, DATABASE_URL: target },
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (result.error || result.status !== 0) {
    // Avoid forwarding CLI diagnostics that might contain connection details.
    throw new Error('Test migration deployment failed. Check the isolated PostgreSQL service.');
  }
}

export default function setup(project: TestProject): void {
  deployTestMigrations(assertTestDatabaseUrl(project.config.env.DATABASE_URL));
}
