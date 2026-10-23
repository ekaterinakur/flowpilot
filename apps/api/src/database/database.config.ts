import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

export const DATABASE_CONFIG = Symbol('DATABASE_CONFIG');

export interface DatabaseConfig {
  readonly url: string;
}

export function loadRootEnvironment(): void {
  // src/database and dist/database have the same depth below the repository root.
  const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (existsSync(envFile)) loadEnvFile(envFile);
}

export function validateDatabaseConfig(env: NodeJS.ProcessEnv): DatabaseConfig {
  const value = env.DATABASE_URL?.trim();
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      url.pathname.length < 2 ||
      url.hash
    ) {
      throw new Error();
    }
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    decodeURIComponent(url.pathname);
    return { url: value };
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL with a host and database name.');
  }
}

export function loadDatabaseConfig(): DatabaseConfig {
  loadRootEnvironment();
  return validateDatabaseConfig(process.env);
}
