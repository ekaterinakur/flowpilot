// Browser-test fixture: real Nest controllers/services and isolated PostgreSQL, mocked GitHub only.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { spawnSync } from 'node:child_process';
import { Test } from '@nestjs/testing';
import type { Request, Response, NextFunction } from 'express';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { GitHubApiAdapter } from '../src/github/github-api.adapter.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { webhookConfig } from './workflow.fixture.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { assertTestDatabaseUrl } from './database-target.js';

const rootEnv = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) loadEnvFile(rootEnv);
const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);
const migration = spawnSync('pnpm', ['db:deploy'], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: url },
  encoding: 'utf8',
  timeout: 30_000,
});
if (migration.error || migration.status !== 0)
  throw new Error(
    'Browser-test migration deployment failed. Check the isolated PostgreSQL service.',
  );
const userId = String(BigInt.asUintN(62, BigInt(`0x${randomBytes(8).toString('hex')}`)) + 1n);
const appId = '123';
const user = { id: userId, login: 'browser-owner' };
const otherUserId = String(BigInt(userId) + 1n);
const otherUser = { id: otherUserId, login: 'browser-other-owner' };
const installation = {
  id: '9007199254740993',
  appId,
  account: { id: userId, login: user.login, type: 'User' as const },
  repositorySelection: 'selected' as const,
  suspendedAt: null,
  permissions: { metadata: 'read', members: 'read' },
};
const github = {
  exchangeUserCode: async (code: string) => ({
    accessToken: code === 'other-user' ? 'ghu_other_fixture' : 'ghu_browser_fixture',
    expiresAt: code === 'expires-soon' ? new Date(Date.now() + 4_000) : null,
  }),
  getAuthenticatedUser: async (token: string) => (token === 'ghu_other_fixture' ? otherUser : user),
  listUserInstallations: async () => [installation],
  getInstallation: async () => installation,
  listInstallationRepositories: async () =>
    Array.from({ length: 25 }, (_, index) => ({
      id: String(index + 1),
      owner: user.login,
      name: `repository-${index + 1}`,
      fullName: `${user.login}/repository-${index + 1}`,
      defaultBranch: 'main',
      isPrivate: index % 2 === 0,
    })),
  clearAuthenticationCache() {},
};
const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(GITHUB_WEBHOOK_CONFIG)
  .useValue(webhookConfig)
  .overrideProvider(DATABASE_CONFIG)
  .useValue({ url })
  .overrideProvider(IDENTITY_CONFIG)
  .useValue({
    frontendUrl: 'http://127.0.0.1:3100/connections/github',
    callbackUrl: 'http://127.0.0.1:3100/api/auth/github/callback',
    encryptionKey: randomBytes(32),
    production: false,
  })
  .overrideProvider(GITHUB_CONFIG)
  .useValue({ appId, clientId: 'browser-fixture', clientSecret: 'fixture', privateKey: 'unused' })
  .overrideProvider(GitHubApiAdapter)
  .useValue(github)
  .compile();
const app = module.createNestApplication({ logger: false });
// Exercise streamed SSR loading without bypassing the real session guard.
app.use('/api/auth/session', (request: Request, _response: Response, next: NextFunction) => {
  if (request.headers.cookie === 'flowpilot_session=delayed-invalid-session')
    setTimeout(() => next(), 1_500);
  else next();
});
configureApp(app);
await app.listen(3101, '127.0.0.1');
console.log('Isolated frontend-test API ready on port 3101. GitHub transport is mocked.');
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await app
      .get(PrismaService)
      .user.deleteMany({ where: { githubUserId: { in: [BigInt(userId), BigInt(otherUserId)] } } });
  } finally {
    await app.close();
  }
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
