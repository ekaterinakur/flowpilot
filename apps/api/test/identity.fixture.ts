import { randomBytes } from 'node:crypto';
import type { IdentityConfig } from '../src/identity/identity.config.js';
import type { GitHubConfig } from '../src/github/github.config.js';

// Test providers bypass environment loading and never need real GitHub credentials.
export const identityConfig: IdentityConfig = {
  frontendUrl: 'http://localhost:3000/connect',
  callbackUrl: 'http://localhost:3001/api/auth/github/callback',
  encryptionKey: randomBytes(32),
  production: false,
};
export const githubConfig: GitHubConfig = {
  appId: '123',
  clientId: 'client-fixture',
  clientSecret: 'secret-fixture',
  privateKey: 'unused-test-key',
};
