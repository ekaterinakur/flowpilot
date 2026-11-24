import { loadRootEnvironment } from '../../common/config/load-root-environment.js';

export const GITHUB_WEBHOOK_CONFIG = Symbol('GITHUB_WEBHOOK_CONFIG');

export interface GitHubWebhookConfig {
  readonly secret: string;
}

export function validateGitHubWebhookConfig(env: NodeJS.ProcessEnv): GitHubWebhookConfig {
  const secret = env.GITHUB_WEBHOOK_SECRET;
  if (
    !secret ||
    Buffer.byteLength(secret) < 32 ||
    Buffer.byteLength(secret) > 1024 ||
    /\s/.test(secret)
  )
    throw new Error('GITHUB_WEBHOOK_SECRET must be a 32–1024-byte secret without whitespace.');
  return { secret };
}

export function loadGitHubWebhookConfig(): GitHubWebhookConfig {
  loadRootEnvironment();
  return validateGitHubWebhookConfig(process.env);
}
