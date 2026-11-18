import { z } from 'zod';
import { loadRootEnvironment } from '../common/config/load-root-environment.js';
import { userCodeInputSchema } from '../github/github.schemas.js';

export const IDENTITY_CONFIG = Symbol('IDENTITY_CONFIG');
export const OAUTH_ATTEMPT_TTL_MS = 10 * 60_000;

export interface IdentityConfig {
  readonly frontendUrl: string;
  readonly callbackUrl: string;
  readonly encryptionKey: Buffer;
  readonly production: boolean;
}

export function validateIdentityConfig(env: NodeJS.ProcessEnv): IdentityConfig {
  try {
    const urlSchema = userCodeInputSchema.shape.redirectUri;
    const values = z
      .object({
        FRONTEND_URL: urlSchema,
        GITHUB_CALLBACK_URL: urlSchema,
        TOKEN_ENCRYPTION_KEY_BASE64: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
        NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
      })
      .parse(env);
    const frontend = new URL(values.FRONTEND_URL);
    const callback = new URL(values.GITHUB_CALLBACK_URL);
    const key = Buffer.from(values.TOKEN_ENCRYPTION_KEY_BASE64, 'base64');
    if (
      key.length !== 32 ||
      key.toString('base64') !== values.TOKEN_ENCRYPTION_KEY_BASE64 ||
      frontend.search ||
      callback.search ||
      callback.pathname !== '/api/auth/github/callback' ||
      (values.NODE_ENV === 'production' &&
        [frontend, callback].some((url) => url.protocol !== 'https:')) ||
      frontend.hostname !== callback.hostname
    )
      throw new Error();
    return {
      frontendUrl: frontend.href,
      callbackUrl: callback.href,
      encryptionKey: key,
      production: values.NODE_ENV === 'production',
    };
  } catch {
    throw new Error(
      'Invalid identity configuration. Use same-host frontend/callback URLs (HTTPS in production) and a base64-encoded 32-byte encryption key.',
    );
  }
}

export function loadIdentityConfig(): IdentityConfig {
  loadRootEnvironment();
  return validateIdentityConfig(process.env);
}
