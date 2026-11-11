import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';
import { loadRootEnvironment } from '../common/config/load-root-environment.js';
import { githubIdSchema } from './github.schemas.js';

export const GITHUB_CONFIG = Symbol('GITHUB_CONFIG');

export interface GitHubConfig {
  readonly appId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly privateKey: string;
}

const environmentSchema = z.object({
  GITHUB_APP_ID: z.preprocess(
    (value) => (typeof value === 'string' ? value : undefined),
    githubIdSchema,
  ),
  GITHUB_CLIENT_ID: z.string().trim().min(1),
  GITHUB_CLIENT_SECRET: z.string().trim().min(1),
  GITHUB_PRIVATE_KEY_BASE64: z
    .string()
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
    .min(1),
});

export function validateGitHubConfig(env: NodeJS.ProcessEnv): GitHubConfig {
  try {
    const values = environmentSchema.parse(env);
    const privateKey = Buffer.from(values.GITHUB_PRIVATE_KEY_BASE64, 'base64').toString('utf8');
    const key = createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
      throw new Error();
    }
    return {
      appId: values.GITHUB_APP_ID,
      clientId: values.GITHUB_CLIENT_ID,
      clientSecret: values.GITHUB_CLIENT_SECRET,
      privateKey,
    };
  } catch {
    // Zod/OpenSSL diagnostics may contain input values. Never attach the original error.
    throw new Error(
      'Invalid GitHub App configuration. Check the app ID, client credentials and base64-encoded RSA private key (2048 bits minimum).',
    );
  }
}

export function loadGitHubConfig(): GitHubConfig {
  loadRootEnvironment();
  return validateGitHubConfig(process.env);
}
