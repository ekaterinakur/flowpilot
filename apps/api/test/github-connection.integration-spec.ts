import { generateKeyPairSync, randomBytes } from 'node:crypto';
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
import { GitHubConnectionService } from '../src/github/github-connection.service.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { webhookConfig } from './workflow.fixture.js';
import type { GitHubInstallation, GitHubRepository } from '../src/github/github.schemas.js';
import type { GitHubRepositoryPage } from '@flowpilot/contracts/github';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { SessionService } from '../src/identity/session.service.js';
import type { SessionPrincipal } from '../src/identity/session.types.js';
import { identityConfig, githubConfig } from './identity.fixture.js';
import { assertTestDatabaseUrl } from './database-target.js';

function githubId(): string {
  return String(BigInt.asUintN(62, BigInt(`0x${randomBytes(8).toString('hex')}`)) + 1n);
}
function repository(id = '1', name = 'repo'): GitHubRepository {
  return {
    id,
    owner: 'owner',
    name,
    fullName: `owner/${name}`,
    defaultBranch: 'main',
    isPrivate: true,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('Installation authorization and synchronization (isolated PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let connections: GitHubConnectionService;
  let principal: SessionPrincipal;
  let rawSession: string;
  let remote: GitHubInstallation;
  let userIds: string[];
  const github = {
    getAuthenticatedUser: vi.fn<GitHubApiAdapter['getAuthenticatedUser']>(),
    listUserInstallations: vi.fn<GitHubApiAdapter['listUserInstallations']>(),
    getInstallation: vi.fn<GitHubApiAdapter['getInstallation']>(),
    getOrganizationMembership: vi.fn<GitHubApiAdapter['getOrganizationMembership']>(),
    listInstallationRepositories: vi.fn<GitHubApiAdapter['listInstallationRepositories']>(),
    clearAuthenticationCache: vi.fn<GitHubApiAdapter['clearAuthenticationCache']>(),
  };
  const origin = new URL(identityConfig.frontendUrl).origin;
  const path = (workspaceId = principal.workspaceId) =>
    `/api/workspaces/${workspaceId}/github/installations`;

  async function owner() {
    const token = await sessions.establish(
      { id: githubId(), login: 'owner' },
      'ghu_test_private',
      null,
    );
    const value = await sessions.authenticate(token.token);
    userIds.push(value.userId);
    return { value, raw: token.token };
  }
  async function connected() {
    return connections.connect(principal, principal.workspaceId, remote.id);
  }
  async function activeRepositories(id: string) {
    return prisma.repository.findMany({
      where: { installationId: id, removedAt: null },
      orderBy: { githubRepositoryId: 'asc' },
    });
  }

  beforeAll(async () => {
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
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
    connections = app.get(GitHubConnectionService);
  });
  beforeEach(async () => {
    userIds = [];
    const current = await owner();
    principal = current.value;
    rawSession = current.raw;
    remote = {
      id: githubId(),
      appId: githubConfig.appId,
      account: { id: principal.githubUserId, login: 'owner', type: 'User' },
      repositorySelection: 'selected',
      suspendedAt: null,
      permissions: { metadata: 'read', members: 'read' },
    };
    github.getAuthenticatedUser
      .mockReset()
      .mockResolvedValue({ id: principal.githubUserId, login: 'owner' });
    github.listUserInstallations
      .mockReset()
      .mockImplementation(async () => [structuredClone(remote)]);
    github.getInstallation.mockReset().mockImplementation(async () => structuredClone(remote));
    github.getOrganizationMembership.mockReset().mockImplementation(async () => ({
      state: 'active',
      role: 'admin',
      organization: { id: remote.account.id, login: remote.account.login },
      user: { id: principal.githubUserId, login: 'owner' },
    }));
    github.listInstallationRepositories.mockReset().mockResolvedValue([repository()]);
    github.clearAuthenticationCache.mockReset();
  });
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });
  afterAll(async () => {
    await app?.close();
  });

  it('discovers eligible installations and connects a personal installation through guarded HTTP', async () => {
    const discovery = await request(app.getHttpServer())
      .get(`${path()}/discovery`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(200);
    expect(discovery.body).toEqual({
      installations: [
        {
          githubInstallationId: remote.id,
          accountId: principal.githubUserId,
          accountLogin: remote.account.login,
          accountType: 'User',
        },
      ],
    });
    const result = await request(app.getHttpServer())
      .post(path())
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .set('Origin', origin)
      .set('X-FlowPilot-CSRF', '1')
      .send({ githubInstallationId: remote.id })
      .expect(201);
    expect(result.body).toEqual({
      id: expect.any(String),
      githubInstallationId: remote.id,
      accountId: principal.githubUserId,
      accountLogin: remote.account.login,
      accountType: 'USER',
      status: 'ACTIVE',
      repositorySelection: 'SELECTED',
      lastSyncedAt: null,
    });
    expect(JSON.stringify(result.body)).not.toMatch(/ghu_|token|Encrypted/);
    const list = await request(app.getHttpServer())
      .get(path())
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(github.getInstallation).toHaveBeenCalledTimes(2);
  });
  it('requires session authentication and CSRF protection on mutation endpoints', async () => {
    await request(app.getHttpServer()).get(`${path()}/discovery`).expect(401);
    await request(app.getHttpServer())
      .post(path())
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .send({ githubInstallationId: remote.id })
      .expect(403);
    expect(github.listUserInstallations).not.toHaveBeenCalled();
  });
  it('validates installation identifiers before GitHub calls', async () => {
    await request(app.getHttpServer())
      .post(path())
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .set('Origin', origin)
      .set('X-FlowPilot-CSRF', '1')
      .send({ githubInstallationId: 'not-an-id' })
      .expect(400);
    expect(github.getInstallation).not.toHaveBeenCalled();
  });
  it('checks workspace ownership before making any GitHub calls', async () => {
    const other = await owner();
    await request(app.getHttpServer())
      .get(`${path(other.value.workspaceId)}/discovery`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(404);
    await expect(
      connections.connect(principal, other.value.workspaceId, remote.id),
    ).rejects.toMatchObject({ status: 404 });
    expect(github.getAuthenticatedUser).not.toHaveBeenCalled();
    expect(github.getInstallation).not.toHaveBeenCalled();
  });
  it('denies installation operations across workspace boundaries before GitHub calls', async () => {
    const value = await connected();
    const other = await owner();
    github.getInstallation.mockClear();
    await expect(
      connections.sync(other.value, other.value.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      connections.repositories(other.value, other.value.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      connections.disconnect(other.value, other.value.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 404 });
    expect(github.getInstallation).not.toHaveBeenCalled();
  });
  it('refuses to claim another workspace installation, even for an organization admin', async () => {
    remote.account.type = 'Organization';
    await connected();
    const other = await owner();
    github.getInstallation.mockClear();
    await expect(
      connections.connect(other.value, other.value.workspaceId, remote.id),
    ).rejects.toMatchObject({ status: 409 });
    expect(github.getInstallation).not.toHaveBeenCalled();
  });
  it.each([
    'foreign-personal',
    'wrong-app',
    'missing-user-access',
    'different-user',
    'wrong-response-id',
    'wrong-response-account',
  ])('fails closed for %s', async (failure) => {
    if (failure === 'foreign-personal') remote.account.id = githubId();
    if (failure === 'wrong-app') remote.appId = '999';
    if (failure === 'missing-user-access') github.listUserInstallations.mockResolvedValue([]);
    if (failure === 'different-user')
      github.getAuthenticatedUser.mockResolvedValue({ id: githubId(), login: 'owner' });
    if (failure === 'wrong-response-id')
      github.getInstallation.mockResolvedValue({ ...remote, id: githubId() });
    if (failure === 'wrong-response-account')
      github.getInstallation.mockResolvedValue({
        ...remote,
        account: { ...remote.account, id: githubId() },
      });
    await expect(connected()).rejects.toMatchObject({ status: 403 });
    expect(
      await prisma.gitHubInstallation.count({ where: { workspaceId: principal.workspaceId } }),
    ).toBe(0);
  });
  it('maps racing installation claims to one connection and a controlled conflict', async () => {
    const gate = deferred<void>();
    let arrivals = 0;
    github.getInstallation.mockImplementation(async () => {
      arrivals++;
      if (arrivals === 2) gate.resolve();
      await gate.promise;
      return structuredClone(remote);
    });
    const results = await Promise.allSettled([connected(), connected()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find((result) => result.status === 'rejected');
    expect(failure?.reason).toMatchObject({ status: 409 });
    expect(
      await prisma.gitHubInstallation.count({ where: { workspaceId: principal.workspaceId } }),
    ).toBe(1);
  });

  it('accepts only verified active organization owners and revalidates membership before repository reads', async () => {
    remote.account = { id: githubId(), login: 'organization', type: 'Organization' };
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    expect(
      (await connections.repositories(principal, principal.workspaceId, value.id)).items,
    ).toHaveLength(1);
    github.getOrganizationMembership.mockResolvedValue({
      state: 'active',
      role: 'member',
      organization: { id: remote.account.id, login: 'organization' },
      user: { id: principal.githubUserId, login: 'owner' },
    });
    await expect(
      connections.repositories(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 403 });
  });
  it.each(['pending', 'member', 'wrong-user', 'wrong-organization'])(
    'rejects organization membership with %s',
    async (failure) => {
      remote.account.type = 'Organization';
      github.getOrganizationMembership.mockResolvedValue({
        state: failure === 'pending' ? 'pending' : 'active',
        role: failure === 'member' ? 'member' : 'admin',
        organization: {
          id: failure === 'wrong-organization' ? githubId() : remote.account.id,
          login: remote.account.login,
        },
        user: {
          id: failure === 'wrong-user' ? githubId() : principal.githubUserId,
          login: 'owner',
        },
      });
      await expect(connected()).rejects.toMatchObject({ status: 403 });
    },
  );
  it('filters discovery results to installations the user actually owns', async () => {
    github.listUserInstallations.mockResolvedValue([
      remote,
      { ...remote, id: githubId(), account: { ...remote.account, id: githubId() } },
      { ...remote, id: githubId(), suspendedAt: new Date().toISOString() },
      { ...remote, id: githubId(), appId: '999' },
    ]);
    expect(
      (await connections.discover(principal, principal.workspaceId)).installations,
    ).toHaveLength(1);
  });
  it('bounds repository pages, preserves ordering and excludes soft-removed repositories', async () => {
    const value = await connected();
    await prisma.repository.createMany({
      data: Array.from({ length: 106 }, (_, index) => ({
        installationId: value.id,
        githubRepositoryId: BigInt(index + 1),
        owner: 'owner',
        name: `repo-${index}`,
        fullName: `owner/repo-${index}`,
        isPrivate: true,
        removedAt: index === 105 ? new Date() : null,
      })),
    });
    const url = `${path()}/${value.id}/repositories`;
    const get = (query = '') =>
      request(app.getHttpServer())
        .get(`${url}${query}`)
        .set('Cookie', `flowpilot_session=${rawSession}`)
        .expect(200);
    expect((await get()).body.items).toHaveLength(20);
    const maximum = await get('?limit=100');
    expect(maximum.body.items).toHaveLength(100);
    expect(maximum.body.nextCursor).toEqual(expect.any(String));
    const expected = await prisma.repository.findMany({
      where: { installationId: value.id, removedAt: null },
      orderBy: { id: 'asc' },
    });
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await get(`?limit=40${cursor ? `&cursor=${cursor}` : ''}`);
      const page = response.body as GitHubRepositoryPage;
      expect(response.headers['cache-control']).toBe('no-store');
      expect(page.items.length).toBeLessThanOrEqual(40);
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(ids).toEqual(expected.map((item) => item.id));
    expect(new Set(ids).size).toBe(105);
    expect((await get()).body).toEqual((await get()).body);
  });

  it('continues after a removed cursor row, and handles exact and empty final pages', async () => {
    const value = await connected();
    const url = `${path()}/${value.id}/repositories`;
    const get = (query = '') =>
      request(app.getHttpServer())
        .get(`${url}${query}`)
        .set('Cookie', `flowpilot_session=${rawSession}`)
        .expect(200);
    expect((await get()).body).toEqual({ items: [], nextCursor: null });
    github.listInstallationRepositories.mockResolvedValue([repository('1'), repository('2')]);
    await connections.sync(principal, principal.workspaceId, value.id);
    const exact = await get('?limit=2');
    expect(exact.body.items).toHaveLength(2);
    expect(exact.body.nextCursor).toBeNull();
    const first = (await get('?limit=1')).body as GitHubRepositoryPage;
    await prisma.repository.delete({ where: { id: first.items[0].id } });
    const next = (await get(`?limit=1&cursor=${first.nextCursor}`)).body as GitHubRepositoryPage;
    expect(next.items).toHaveLength(1);
    expect(next.items[0].id).not.toBe(first.items[0].id);
    expect(next.nextCursor).toBeNull();
  });

  it('rejects invalid query parameters and cursors before GitHub requests', async () => {
    const value = await connected();
    github.getInstallation.mockClear();
    for (const query of [
      'limit=0',
      'limit=101',
      'limit=-1',
      'limit=1.5',
      'limit=1&limit=2',
      'cursor=',
      'cursor=not-json',
      'cursor=abc&cursor=def',
      'extra=1',
      `cursor=${'a'.repeat(513)}`,
      `cursor=${Buffer.from(JSON.stringify({ installationId: value.id, id: 'not-a-uuid' })).toString('base64url')}`,
    ]) {
      await request(app.getHttpServer())
        .get(`${path()}/${value.id}/repositories?${query}`)
        .set('Cookie', `flowpilot_session=${rawSession}`)
        .expect(400);
    }
    expect(github.getInstallation).not.toHaveBeenCalled();
  });

  it('binds cursors to an installation and preserves workspace isolation on later pages', async () => {
    const value = await connected();
    github.listInstallationRepositories.mockResolvedValue([repository('1'), repository('2')]);
    await connections.sync(principal, principal.workspaceId, value.id);
    const response = await request(app.getHttpServer())
      .get(`${path()}/${value.id}/repositories?limit=1`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(200);
    const { nextCursor } = response.body as GitHubRepositoryPage;
    remote.id = githubId();
    const second = await connected();
    const other = await owner();
    github.getInstallation.mockClear();
    await request(app.getHttpServer())
      .get(`${path()}/${second.id}/repositories?cursor=${nextCursor}`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(400);
    await request(app.getHttpServer())
      .get(`${path()}/${value.id}/repositories?cursor=${nextCursor}`)
      .set('Cookie', `flowpilot_session=${other.raw}`)
      .expect(404);
    expect(github.getInstallation).not.toHaveBeenCalled();
  });

  it('upserts idempotently and handles repository renames, removal and restoration', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    const first = (await activeRepositories(value.id))[0];
    await connections.sync(principal, principal.workspaceId, value.id);
    expect((await activeRepositories(value.id))[0].id).toBe(first.id);
    github.listInstallationRepositories.mockResolvedValue([
      repository('1', 'renamed'),
      repository('2', 'second'),
    ]);
    await connections.sync(principal, principal.workspaceId, value.id);
    expect((await activeRepositories(value.id))[0].fullName).toBe('owner/renamed');
    github.listInstallationRepositories.mockResolvedValue([repository('2', 'second')]);
    await connections.sync(principal, principal.workspaceId, value.id);
    expect(await activeRepositories(value.id)).toHaveLength(1);
    expect(
      (await prisma.repository.findUniqueOrThrow({ where: { id: first.id } })).removedAt,
    ).not.toBeNull();
    github.listInstallationRepositories.mockResolvedValue([repository()]);
    await connections.sync(principal, principal.workspaceId, value.id);
    expect((await activeRepositories(value.id))[0].id).toBe(first.id);
    expect(await prisma.repository.count({ where: { installationId: value.id } })).toBe(2);
  });
  it('marks all repositories removed for a genuinely empty complete snapshot', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    github.listInstallationRepositories.mockResolvedValue([]);
    await connections.sync(principal, principal.workspaceId, value.id);
    expect(await activeRepositories(value.id)).toHaveLength(0);
  });
  it('preserves the previous snapshot and sync timestamp on a partial API failure', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    const original = await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } });
    github.listInstallationRepositories.mockRejectedValue(new GitHubApiError('UNAVAILABLE'));
    await expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(await activeRepositories(value.id)).toHaveLength(1);
    expect(
      (await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } })).lastSyncedAt,
    ).toEqual(original.lastSyncedAt);
  });
  it('fetches all real Octokit pages before committing and rolls back discovery on a later-page failure', async () => {
    const value = await connected();
    const privateKey = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    }).privateKey;
    const transport = vi.fn<typeof fetch>();
    const realAdapter = new GitHubApiAdapter({ ...githubConfig, privateKey }, transport);
    const json = (body: unknown, status = 200, headers = {}) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      });
    let fail = false;
    transport.mockImplementation(async (url) => {
      const target = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (target.includes('/access_tokens'))
        return json(
          { token: 'ghs_fixture', expires_at: new Date(Date.now() + 3600_000).toISOString() },
          201,
        );
      if (target.includes('page=2')) {
        expect(await activeRepositories(value.id)).toHaveLength(fail ? 2 : 0);
        return fail
          ? json({ message: 'private-provider-diagnostic' }, 503)
          : json({
              repositories: [
                {
                  id: 2,
                  owner: { login: 'owner' },
                  name: 'second',
                  full_name: 'owner/second',
                  private: true,
                },
              ],
            });
      }
      return json(
        {
          repositories: [
            {
              id: 1,
              owner: { login: 'owner' },
              name: 'first',
              full_name: 'owner/first',
              private: true,
            },
          ],
        },
        200,
        {
          link: '<https://api.github.com/installation/repositories?page=2>; type="application/json"; rel=next',
        },
      );
    });
    github.listInstallationRepositories.mockImplementation((id) =>
      realAdapter.listInstallationRepositories(id),
    );
    await connections.sync(principal, principal.workspaceId, value.id);
    expect(await activeRepositories(value.id)).toHaveLength(2);
    fail = true;
    await expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(await activeRepositories(value.id)).toHaveLength(2);
  });
  it('rolls back earlier repository writes and timestamps when a later database write fails', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    const previous = await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } });
    // Deliberate fault injection beyond PostgreSQL BIGINT, after a valid first update.
    github.listInstallationRepositories.mockResolvedValue([
      repository('1', 'uncommitted'),
      repository('9223372036854775808'),
    ]);
    const result = await request(app.getHttpServer())
      .post(`${path()}/${value.id}/sync`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .set('Origin', origin)
      .set('X-FlowPilot-CSRF', '1')
      .expect(503);
    expect(result.body.message).toBe('Service temporarily unavailable.');
    expect((await activeRepositories(value.id)).map((entry) => entry.name)).toEqual(['repo']);
    expect(
      (await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } })).lastSyncedAt,
    ).toEqual(previous.lastSyncedAt);
  });

  it('prevents an older sync from overwriting a newer snapshot', async () => {
    const value = await connected();
    const held = deferred<GitHubRepository[]>();
    const started = deferred<void>();
    github.listInstallationRepositories.mockImplementationOnce(() => {
      started.resolve();
      return held.promise;
    });
    const first = expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 409 });
    await started.promise;
    github.listInstallationRepositories.mockResolvedValue([repository('2', 'newer')]);
    await connections.sync(principal, principal.workspaceId, value.id);
    held.resolve([repository('1', 'stale')]);
    await first;
    expect((await activeRepositories(value.id)).map((entry) => entry.name)).toEqual(['newer']);
  });
  it('does not let a stale authorization failure revoke a newer successful snapshot', async () => {
    const value = await connected();
    const held = deferred<GitHubRepository[]>();
    const started = deferred<void>();
    github.listInstallationRepositories.mockImplementationOnce(() => {
      started.resolve();
      return held.promise;
    });
    const first = expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 403 });
    await started.promise;
    github.listInstallationRepositories.mockResolvedValue([repository('2', 'newer')]);
    await connections.sync(principal, principal.workspaceId, value.id);
    github.listUserInstallations.mockResolvedValueOnce([]);
    held.resolve([repository('1', 'stale')]);
    await first;
    expect(
      (await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } })).status,
    ).toBe('ACTIVE');
    expect((await activeRepositories(value.id)).map((entry) => entry.name)).toEqual(['newer']);
  });

  it('prevents an in-flight sync from recreating data after disconnect and reconnect', async () => {
    const value = await connected();
    const held = deferred<GitHubRepository[]>();
    const started = deferred<void>();
    github.listInstallationRepositories.mockImplementationOnce(() => {
      started.resolve();
      return held.promise;
    });
    const first = expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 409 });
    await started.promise;
    await connections.disconnect(principal, principal.workspaceId, value.id);
    const reconnected = await connected();
    expect(reconnected.id).not.toBe(value.id);
    held.resolve([repository('1', 'stale')]);
    await first;
    expect(await prisma.repository.count({ where: { installationId: reconnected.id } })).toBe(0);
    expect(await prisma.gitHubInstallation.findUnique({ where: { id: value.id } })).toBeNull();
  });
  it('does not publish a snapshot if user authorization is revoked during discovery', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    github.listUserInstallations.mockResolvedValueOnce([remote]).mockResolvedValue([]);
    github.listInstallationRepositories.mockResolvedValue([repository('2', 'should-not-publish')]);
    await expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 403 });
    expect((await activeRepositories(value.id))[0].name).toBe('repo');
    expect(
      (await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } })).status,
    ).toBe('REVOKED');
  });
  it('does not publish a snapshot after logout during discovery', async () => {
    const value = await connected();
    const held = deferred<GitHubRepository[]>();
    const started = deferred<void>();
    github.listInstallationRepositories.mockImplementationOnce(() => {
      started.resolve();
      return held.promise;
    });
    const result = expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ status: 401 });
    await started.promise;
    await sessions.logout(rawSession);
    held.resolve([repository()]);
    await result;
    expect(await activeRepositories(value.id)).toHaveLength(0);
  });
  it.each(['revoked', 'suspended', 'uninstalled'])(
    'denies repository reads and records %s access without deleting the snapshot',
    async (failure) => {
      const value = await connected();
      await connections.sync(principal, principal.workspaceId, value.id);
      if (failure === 'revoked') github.listUserInstallations.mockResolvedValue([]);
      if (failure === 'suspended') remote.suspendedAt = new Date().toISOString();
      if (failure === 'uninstalled')
        github.getInstallation.mockRejectedValue(new GitHubApiError('NOT_FOUND'));
      await expect(
        connections.repositories(principal, principal.workspaceId, value.id),
      ).rejects.toMatchObject({ status: 403 });
      const stored = await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } });
      expect(stored.status).toBe(failure === 'suspended' ? 'SUSPENDED' : 'REVOKED');
      expect(await activeRepositories(value.id)).toHaveLength(1);
      // Local disconnect must work during GitHub failure and cascades only this installation.
      github.getInstallation.mockRejectedValue(new GitHubApiError('UNAVAILABLE'));
      await connections.disconnect(principal, principal.workspaceId, value.id);
      expect(await prisma.repository.count({ where: { installationId: value.id } })).toBe(0);
    },
  );
  it('returns controlled rate-limit errors without dropping a saved repository snapshot', async () => {
    const value = await connected();
    await connections.sync(principal, principal.workspaceId, value.id);
    github.listInstallationRepositories.mockRejectedValue(new GitHubApiError('RATE_LIMITED', 45));
    const result = await request(app.getHttpServer())
      .post(`${path()}/${value.id}/sync`)
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .set('Origin', origin)
      .set('X-FlowPilot-CSRF', '1')
      .expect(429);
    expect(result.headers['retry-after']).toBe('45');
    expect(result.body.code).toBe('RATE_LIMITED');
    expect(await activeRepositories(value.id)).toHaveLength(1);
  });
  it.each([
    'app-metadata',
    'app-mint',
    'installation-token',
    'user-identity',
    'user-installations',
    'user-membership',
  ] as const)('keeps credential failures separate for %s through HTTP', async (failure) => {
    if (failure === 'user-membership') remote.account.type = 'Organization';
    const value = await connected();
    const userFailure = failure.startsWith('user-');
    if (failure === 'app-metadata')
      github.getInstallation.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'app'),
      );
    if (failure === 'app-mint')
      github.listInstallationRepositories.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'app'),
      );
    if (failure === 'installation-token')
      github.listInstallationRepositories.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'installation'),
      );
    if (failure === 'user-identity')
      github.getAuthenticatedUser.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'user'),
      );
    if (failure === 'user-installations')
      github.listUserInstallations.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'user'),
      );
    if (failure === 'user-membership')
      github.getOrganizationMembership.mockRejectedValue(
        new GitHubApiError('UNAUTHORIZED', undefined, 'user'),
      );
    const call =
      failure === 'app-mint' || failure === 'installation-token'
        ? request(app.getHttpServer())
            .post(`${path()}/${value.id}/sync`)
            .set('Origin', origin)
            .set('X-FlowPilot-CSRF', '1')
        : request(app.getHttpServer()).get(path());
    const result = await call
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(userFailure ? 401 : 502);
    // Credential provenance is internal metadata, not an extension of the public response contract.
    expect(result.body).not.toHaveProperty('credentialType');
    await request(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', `flowpilot_session=${rawSession}`)
      .expect(userFailure ? 401 : 200);
    expect(
      (await prisma.gitHubInstallation.findUniqueOrThrow({ where: { id: value.id } })).status,
    ).toBe(failure === 'installation-token' ? 'REVOKED' : 'ACTIVE');
  });

  it('rolls back repository writes when a snapshot contains duplicate IDs', async () => {
    const value = await connected();
    github.listInstallationRepositories.mockResolvedValue([
      repository(),
      repository('1', 'conflicting'),
    ]);
    await expect(
      connections.sync(principal, principal.workspaceId, value.id),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(await activeRepositories(value.id)).toHaveLength(0);
  });
});
