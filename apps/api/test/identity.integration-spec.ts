import { createHash, randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { GitHubApiAdapter } from '../src/github/github-api.adapter.js';
import { GitHubApiError } from '../src/github/github-api.error.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { webhookConfig } from './workflow.fixture.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { CredentialService } from '../src/identity/credential.service.js';
import { tokenHash, randomToken } from '../src/identity/token.util.js';
import { SessionService } from '../src/identity/session.service.js';
import { OAuthService } from '../src/identity/oauth.service.js';
import * as tokenUtilities from '../src/identity/token.util.js';
import { OAuthAttemptCleanupService } from '../src/identity/oauth-attempt-cleanup.service.js';
import {
  OAUTH_INITIATION_POLICY,
  oauthInitiationPolicy,
  type OAuthInitiationPolicy,
} from '../src/identity/oauth-initiation.config.js';
import { identityConfig, githubConfig } from './identity.fixture.js';
import { assertTestDatabaseUrl } from './database-target.js';
import { oauthCookieName } from '../src/identity/identity.cookies.js';

describe('GitHub identity HTTP lifecycle (isolated PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let oauth: OAuthService;
  let githubUserId: string;
  let states: string[];
  const github = {
    exchangeUserCode: vi.fn<GitHubApiAdapter['exchangeUserCode']>(),
    getAuthenticatedUser: vi.fn<GitHubApiAdapter['getAuthenticatedUser']>(),
  };
  const origin = new URL(identityConfig.frontendUrl).origin;

  async function createApp(
    policy: OAuthInitiationPolicy = { ...oauthInitiationPolicy, limit: 1000, globalLimit: 1000 },
  ): Promise<INestApplication<App>> {
    const url = assertTestDatabaseUrl(process.env.DATABASE_URL);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GITHUB_WEBHOOK_CONFIG)
      .useValue(webhookConfig)
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
      .overrideProvider(GitHubApiAdapter)
      .useValue(github)
      .overrideProvider(OAUTH_INITIATION_POLICY)
      .useValue(policy)
      .compile();
    const instance: INestApplication<App> = module.createNestApplication();
    configureApp(instance);
    await instance.init();
    return instance;
  }
  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
    oauth = app.get(OAuthService);
  });
  beforeEach(() => {
    githubUserId = String(BigInt.asUintN(62, BigInt(`0x${randomBytes(8).toString('hex')}`)) + 1n);
    states = [];
    github.exchangeUserCode.mockReset().mockResolvedValue({
      accessToken: 'ghu_private_fixture',
      expiresAt: new Date(Date.now() + 3600_000),
    });
    github.getAuthenticatedUser.mockReset().mockResolvedValue({ id: githubUserId, login: 'owner' });
  });
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { githubUserId: BigInt(githubUserId) } });
    await prisma.oAuthAttempt.deleteMany({ where: { stateHash: { in: states.map(tokenHash) } } });
  });
  afterAll(async () => {
    await app?.close();
  });

  async function start(cookie?: string) {
    const call = request(app.getHttpServer()).get('/api/auth/github');
    if (cookie) call.set('Cookie', cookie);
    const result = await call.expect(302);
    const location = new URL(String(result.headers.location));
    const state = location.searchParams.get('state')!;
    states.push(state);
    const cookies = result.headers['set-cookie'] as unknown as string[];
    return {
      state,
      location,
      binding: cookies
        .find((value) => value.startsWith(`${oauthCookieName(identityConfig, state)}=`))!
        .split(';')[0],
    };
  }
  async function login(previousCookie?: string) {
    const attempt = await start(previousCookie);
    const callback = await request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .query({ state: attempt.state, code: 'code-fixture', redirect: 'https://attacker.example' })
      .set('Cookie', [attempt.binding, ...(previousCookie ? [previousCookie] : [])].join('; '))
      .expect(302);
    const cookies = callback.headers['set-cookie'] as unknown as string[];
    const cookie = cookies.find((value) => value.startsWith('flowpilot_session='))!.split(';')[0];
    return { callback, cookie, raw: cookie.split('=')[1], attempt };
  }

  it('authorizes using PKCE, consumes state, creates one workspace and persists only protected credentials', async () => {
    const attempt = await start();
    expect(attempt.location.origin).toBe('https://github.com');
    expect(attempt.location.searchParams.get('code_challenge_method')).toBe('S256');
    const stored = await prisma.oAuthAttempt.findUniqueOrThrow({
      where: { stateHash: tokenHash(attempt.state) },
    });
    const verifier = app
      .get(CredentialService)
      .decrypt(stored.pkceVerifierEncrypted!, `oauth:${stored.stateHash}`);
    expect(attempt.location.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier).digest('base64url'),
    );
    expect(stored.browserBindingHash).toBe(tokenHash(attempt.binding.split('=')[1]));
    const result = await request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .set('Cookie', attempt.binding)
      .query({ state: attempt.state, code: 'code-fixture' })
      .expect(302);
    expect(result.headers.location).toBe(identityConfig.frontendUrl);
    expect(github.exchangeUserCode).toHaveBeenCalledWith(
      'code-fixture',
      verifier,
      identityConfig.callbackUrl,
    );
    const cookies = result.headers['set-cookie'] as unknown as string[];
    const sessionCookie = cookies.find((value) => value.startsWith('flowpilot_session='))!;
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    const raw = sessionCookie.split(';')[0].split('=')[1];
    const session = await prisma.session.findUniqueOrThrow({
      where: { tokenHash: tokenHash(raw) },
    });
    expect(
      Buffer.from(session.githubUserTokenEncrypted).includes(Buffer.from('ghu_private_fixture')),
    ).toBe(false);
    expect(await prisma.oAuthAttempt.findUnique({ where: { id: stored.id } })).toBeNull();
    const me = await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', sessionCookie.split(';')[0])
      .expect(200);
    expect(me.body.user.githubUserId).toBe(githubUserId);
    expect(me.body.workspace.id).toBeTypeOf('string');
    expect(JSON.stringify(me.body)).not.toMatch(/private_fixture|tokenHash|Encrypted/);
  });

  it('rotates sessions, retrieves the same immutable user/workspace, and never accepts an arbitrary redirect', async () => {
    const first = await login();
    const owner = await prisma.user.findUniqueOrThrow({
      where: { githubUserId: BigInt(githubUserId) },
      include: { workspace: true },
    });
    github.getAuthenticatedUser.mockResolvedValue({ id: githubUserId, login: 'renamed-owner' });
    const second = await login(first.cookie);
    expect(second.raw).not.toBe(first.raw);
    expect(second.callback.headers.location).toBe(identityConfig.frontendUrl);
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', first.cookie)
      .expect(401);
    const me = await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', second.cookie)
      .expect(200);
    expect(me.body.user.id).toBe(owner.id);
    expect(me.body.user.login).toBe('renamed-owner');
    expect(me.body.workspace.id).toBe(owner.workspace!.id);
    expect(await prisma.session.count({ where: { userId: owner.id } })).toBe(1);
  });

  it('rejects denial after consuming the browser-bound authorization attempt', async () => {
    const attempt = await start();
    const response = await request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .set('Cookie', attempt.binding)
      .query({ state: attempt.state, error: 'access_denied', error_description: 'private data' })
      .expect(403);
    expect(String(response.headers['set-cookie'])).toContain(
      `${oauthCookieName(identityConfig, attempt.state)}=;`,
    );
    expect(
      await prisma.oAuthAttempt.count({ where: { stateHash: tokenHash(attempt.state) } }),
    ).toBe(0);
    expect(github.exchangeUserCode).not.toHaveBeenCalled();
  });
  it.each(['invalid-state', 'missing-binding', 'wrong-binding', 'expired', 'missing-code'])(
    'rejects %s before a GitHub exchange',
    async (failure) => {
      const attempt = await start();
      if (failure === 'expired')
        await prisma.oAuthAttempt.update({
          where: { stateHash: tokenHash(attempt.state) },
          data: { expiresAt: new Date(0) },
        });
      const call = request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .query({
          state: failure === 'invalid-state' ? randomToken() : attempt.state,
          ...(failure === 'missing-code' ? {} : { code: 'code-fixture' }),
        });
      if (failure !== 'missing-binding')
        call.set(
          'Cookie',
          failure === 'wrong-binding'
            ? `${oauthCookieName(identityConfig, attempt.state)}=${randomToken()}`
            : attempt.binding,
        );
      await call.expect(400);
      expect(github.exchangeUserCode).not.toHaveBeenCalled();
    },
  );
  it('prevents concurrent callbacks and replay from exchanging a code twice', async () => {
    const attempt = await start();
    const callback = () =>
      request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', attempt.binding)
        .query({ state: attempt.state, code: 'code-fixture' });
    const results = await Promise.all([callback(), callback()]);
    expect(results.map((value) => value.status).sort((first, second) => first - second)).toEqual([
      302, 400,
    ]);
    expect(github.exchangeUserCode).toHaveBeenCalledOnce();
    await callback().expect(400);
  });
  it('consumes failed code exchanges and sanitizes upstream diagnostics', async () => {
    const attempt = await start();
    github.exchangeUserCode.mockRejectedValueOnce(new Error('client-secret-must-not-leak'));
    const call = () =>
      request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', attempt.binding)
        .query({ state: attempt.state, code: 'code-fixture' });
    const result = await call().expect(503);
    expect(JSON.stringify(result.body)).not.toContain('client-secret');
    expect(String(result.headers['set-cookie'])).toContain(
      `${oauthCookieName(identityConfig, attempt.state)}=;`,
    );
    await call().expect(400);
    expect(github.exchangeUserCode).toHaveBeenCalledOnce();
  });
  it('rejects expired sessions and caps session expiry at the GitHub token lifetime', async () => {
    const loggedIn = await login();
    const session = await prisma.session.findUniqueOrThrow({
      where: { tokenHash: tokenHash(loggedIn.raw) },
    });
    expect(session.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3600_000);
    await prisma.session.update({ where: { id: session.id }, data: { expiresAt: new Date(0) } });
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', loggedIn.cookie)
      .expect(401);
    expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
  });
  it('rejects a rotation callback after its original session was logged out', async () => {
    const loggedIn = await login();
    const attempt = await start(loggedIn.cookie);
    await sessions.logout(loggedIn.raw);
    await request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .set('Cookie', `${loggedIn.cookie}; ${attempt.binding}`)
      .query({ state: attempt.state, code: 'code-fixture' })
      .expect(400);
  });
  it.each(['logout', 'expiry'] as const)(
    'rejects session replacement after %s during code exchange',
    async (failure) => {
      const loggedIn = await login();
      const attempt = await start(loggedIn.cookie);
      let exchangeEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        exchangeEntered = resolve;
      });
      let releaseExchange!: () => void;
      const held = new Promise<void>((resolve) => {
        releaseExchange = resolve;
      });
      github.exchangeUserCode.mockImplementationOnce(async () => {
        exchangeEntered();
        await held;
        return { accessToken: 'ghu_replacement_fixture', expiresAt: null };
      });
      const pending = request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', `${loggedIn.cookie}; ${attempt.binding}`)
        .query({ state: attempt.state, code: 'held-exchange' })
        .then((result) => result);
      await entered;
      try {
        if (failure === 'logout')
          await request(app.getHttpServer())
            .post('/api/auth/logout')
            .set('Cookie', loggedIn.cookie)
            .set('Origin', origin)
            .set('X-FlowPilot-CSRF', '1')
            .expect(204);
        else
          await prisma.session.update({
            where: { tokenHash: tokenHash(loggedIn.raw) },
            data: { expiresAt: new Date(0) },
          });
      } finally {
        releaseExchange();
      }
      const result = await pending;
      expect(result.status).toBe(401);
      expect(String(result.headers['set-cookie'])).not.toContain('flowpilot_session=');
      expect(
        await prisma.session.count({
          where: { user: { githubUserId: BigInt(githubUserId) }, expiresAt: { gt: new Date() } },
        }),
      ).toBe(0);
      expect(
        await prisma.oAuthAttempt.count({ where: { stateHash: tokenHash(attempt.state) } }),
      ).toBe(0);
    },
  );

  it('rolls back consumption of the previous session if replacement creation fails', async () => {
    const loggedIn = await login();
    const otherSession = await sessions.establish(
      { id: githubUserId, login: 'owner' },
      'ghu_other_fixture',
      null,
    );
    const attempt = await start(loggedIn.cookie);
    // Force a unique-key failure at the actual SQL INSERT, after the old session's DELETE.
    const random = vi.spyOn(tokenUtilities, 'randomToken').mockReturnValueOnce(otherSession.token);
    try {
      await request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', `${loggedIn.cookie}; ${attempt.binding}`)
        .query({ state: attempt.state, code: 'collision' })
        .expect(503);
    } finally {
      random.mockRestore();
    }
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', loggedIn.cookie)
      .expect(200);
    await expect(sessions.authenticate(otherSession.token)).resolves.toHaveProperty(
      'githubUserId',
      githubUserId,
    );
    expect(
      await prisma.session.count({ where: { user: { githubUserId: BigInt(githubUserId) } } }),
    ).toBe(2);
  });

  it.each(['stale', 'malformed', 'unrelated', 'replayed'] as const)(
    'preserves a newer browser binding when an older callback is %s',
    async (failure) => {
      const older = await start();
      if (failure === 'replayed')
        await oauth.consumeCallback(
          { state: older.state, code: 'fixture' },
          older.binding.split('=')[1],
        );
      const newer = await start();
      const state =
        failure === 'malformed'
          ? 'malformed'
          : failure === 'unrelated'
            ? randomToken()
            : older.state;
      const rejected = await request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', newer.binding)
        .query({ state, code: 'fixture' })
        .expect(400);
      expect(rejected.headers['set-cookie']).toBeUndefined();
      expect(github.exchangeUserCode).not.toHaveBeenCalled();
      const accepted = await request(app.getHttpServer())
        .get('/api/auth/github/callback')
        .set('Cookie', newer.binding)
        .query({ state: newer.state, code: 'fixture' })
        .expect(302);
      expect(String(accepted.headers['set-cookie'])).toContain(
        `${oauthCookieName(identityConfig, newer.state)}=;`,
      );
    },
  );

  it('isolates a newer binding cookie from an older valid callback that finishes later', async () => {
    const older = await start();
    let exchangeEntered!: () => void;
    let releaseExchange!: () => void;
    const entered = new Promise<void>((resolve) => {
      exchangeEntered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      releaseExchange = resolve;
    });
    github.exchangeUserCode.mockImplementationOnce(async () => {
      exchangeEntered();
      await held;
      return { accessToken: 'ghu_older_fixture', expiresAt: null };
    });
    const pending = request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .set('Cookie', older.binding)
      .query({ state: older.state, code: 'held' })
      .then((result) => result);
    await entered;
    let newer: Awaited<ReturnType<typeof start>>;
    try {
      newer = await start(older.binding);
    } finally {
      releaseExchange();
    }
    const result = await pending;
    expect(result.status).toBe(302);
    const cookies = result.headers['set-cookie'] as unknown as string[];
    expect(
      cookies.some((value) =>
        value.startsWith(`${oauthCookieName(identityConfig, older.state)}=;`),
      ),
    ).toBe(true);
    expect(
      cookies.some((value) => value.startsWith(`${oauthCookieName(identityConfig, newer.state)}=`)),
    ).toBe(false);
    await request(app.getHttpServer())
      .get('/api/auth/github/callback')
      .set('Cookie', newer.binding)
      .query({ state: newer.state, code: 'newer' })
      .expect(302);
  });

  it('throttles concurrent HTTP initiation before creating extra attempts despite spoofed forwarding headers', async () => {
    const throttledApp = await createApp({ ...oauthInitiationPolicy, limit: 2 });
    try {
      await throttledApp.listen(0, '127.0.0.1');
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          request(throttledApp.getHttpServer())
            .get('/api/auth/github')
            .set('X-Forwarded-For', `192.0.2.${index + 1}`),
        ),
      );
      const accepted = results.filter((result) => result.status === 302);
      for (const result of accepted)
        states.push(new URL(String(result.headers.location)).searchParams.get('state')!);
      expect(accepted).toHaveLength(2);
      const rejected = results.filter((result) => result.status === 429);
      expect(rejected).toHaveLength(10);
      for (const result of rejected) {
        expect(Number(result.headers['retry-after'])).toBeGreaterThan(0);
        expect(result.headers['set-cookie']).toBeUndefined();
      }
      expect(
        await prisma.oAuthAttempt.count({ where: { stateHash: { in: states.map(tokenHash) } } }),
      ).toBe(2);
    } finally {
      await throttledApp.close();
    }
  });

  it('cleans only one indexed batch of expired attempts and preserves unexpired attempts', async () => {
    const expiredStates = Array.from({ length: 101 }, () => randomToken());
    const futureState = randomToken();
    states.push(...expiredStates, futureState);
    await prisma.oAuthAttempt.createMany({
      data: [
        ...expiredStates.map((state) => ({
          stateHash: tokenHash(state),
          browserBindingHash: tokenHash(randomToken()),
          purpose: 'LOGIN' as const,
          expiresAt: new Date(0),
        })),
        {
          stateHash: tokenHash(futureState),
          browserBindingHash: tokenHash(randomToken()),
          purpose: 'LOGIN',
          expiresAt: new Date(Date.now() + 60_000),
        },
      ],
    });
    const before = await prisma.oAuthAttempt.count({ where: { expiresAt: { lte: new Date() } } });
    const cleanup = new OAuthAttemptCleanupService(prisma);
    await Promise.all([cleanup.run(), cleanup.run(), cleanup.run()]);
    expect(
      before - (await prisma.oAuthAttempt.count({ where: { expiresAt: { lte: new Date() } } })),
    ).toBe(100);
    expect(
      await prisma.oAuthAttempt.count({
        where: { stateHash: { in: expiredStates.map(tokenHash) } },
      }),
    ).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.oAuthAttempt.findUnique({ where: { stateHash: tokenHash(futureState) } }),
    ).not.toBeNull();
    const indexes = await prisma.$queryRaw<
      { indexname: string }[]
    >`SELECT indexname FROM pg_indexes WHERE tablename = 'OAuthAttempt' AND indexname = 'OAuthAttempt_expiresAt_idx'`;
    expect(indexes).toHaveLength(1);
    await cleanup.run();
    expect(
      before - (await prisma.oAuthAttempt.count({ where: { expiresAt: { lte: new Date() } } })),
    ).toBe(100);
  });

  it('protects logout with Origin and a custom header, then clears the session and cookie', async () => {
    const loggedIn = await login();
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', loggedIn.cookie)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', loggedIn.cookie)
      .set('Origin', 'https://attacker.example')
      .set('X-FlowPilot-CSRF', '1')
      .expect(403);
    const result = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', loggedIn.cookie)
      .set('Origin', origin)
      .set('X-FlowPilot-CSRF', '1')
      .expect(204);
    expect(String(result.headers['set-cookie'])).toContain('flowpilot_session=;');
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', loggedIn.cookie)
      .expect(401);
  });
  it('rejects forged and ambiguous session cookies', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', `flowpilot_session=${randomToken()}`)
      .expect(401);
    const loggedIn = await login();
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', `${loggedIn.cookie}; ${loggedIn.cookie}`)
      .expect(401);
  });
  it('invalidates a session when GitHub revokes its user token', async () => {
    const loggedIn = await login();
    const principal = await sessions.authenticate(loggedIn.raw);
    await expect(
      sessions.withGitHubToken(principal, async () => {
        throw new GitHubApiError('UNAUTHORIZED', undefined, 'user');
      }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(sessions.authenticate(loggedIn.raw)).rejects.toMatchObject({ status: 401 });
  });
  it.each([
    ['App JWT rejection', new GitHubApiError('UNAUTHORIZED', undefined, 'app')],
    ['installation token rejection', new GitHubApiError('UNAUTHORIZED', undefined, 'installation')],
    ['OAuth code rejection', new GitHubApiError('UNAUTHORIZED', undefined, 'oauth')],
    ['unclassified rejection', new GitHubApiError('UNAUTHORIZED')],
    ['network failure', new Error('Private transport diagnostic')],
    ['rate limiting', new GitHubApiError('RATE_LIMITED', 60, 'user')],
    ['forbidden resource', new GitHubApiError('FORBIDDEN', undefined, 'user')],
    ['missing resource', new GitHubApiError('NOT_FOUND', undefined, 'user')],
    ['timeout', new GitHubApiError('TIMEOUT')],
    ['upstream outage', new GitHubApiError('UNAVAILABLE')],
    ['malformed response', new GitHubApiError('INVALID_RESPONSE')],
  ] as const)('preserves a valid session after %s', async (_name, error) => {
    const loggedIn = await login();
    const principal = await sessions.authenticate(loggedIn.raw);
    await expect(
      sessions.withGitHubToken(principal, async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', loggedIn.cookie)
      .expect(200);
  });

  it('uses the same single-use contract when invoked without HTTP', async () => {
    const attempt = await oauth.start();
    const state = new URL(attempt.url).searchParams.get('state')!;
    states.push(state);
    await expect(
      oauth.completeCallback(
        await oauth.consumeCallback({ state, code: 'fixture' }, attempt.browserBinding),
      ),
    ).resolves.toHaveProperty('token');
    await expect(
      oauth.consumeCallback({ state, code: 'fixture' }, attempt.browserBinding),
    ).rejects.toMatchObject({ status: 400 });
  });
});
