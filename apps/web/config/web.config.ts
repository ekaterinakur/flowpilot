import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';

// pnpm runs web commands from apps/web; Next's own .env files take precedence.
export function loadWebEnvironment(): void {
  const rootFile = resolve(process.cwd(), '../../.env');
  if (existsSync(rootFile)) loadEnvFile(rootFile);
}

export function apiOrigin(env: Readonly<Record<string, string | undefined>> = process.env): string {
  try {
    const url = new URL(env.API_ORIGIN ?? 'http://localhost:3001');
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error('API_ORIGIN must be an HTTP(S) origin without credentials, path, or query.');
  }
}

export function installationUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const slug = env.GITHUB_APP_SLUG?.trim();
  if (!slug) return null;
  if (!/^[a-zA-Z0-9-]+$/.test(slug)) throw new Error('Invalid GITHUB_APP_SLUG.');
  return `https://github.com/apps/${slug}/installations/new`;
}
