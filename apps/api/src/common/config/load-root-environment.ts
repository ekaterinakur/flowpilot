import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

export function loadRootEnvironment(): void {
  const envFile = fileURLToPath(new URL('../../../../../.env', import.meta.url));
  if (existsSync(envFile)) loadEnvFile(envFile);
}
