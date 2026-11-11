import { randomBytes, randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { DatabaseModule } from '../src/database/database.module.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { assertTestDatabaseUrl } from './database-target.js';

describe('GitHub foundation persistence (isolated PostgreSQL)', () => {
  let module: TestingModule;
  let prisma: PrismaService;
  let userIds: string[];

  async function user(
    githubUserId = BigInt.asUintN(62, BigInt(`0x${randomBytes(8).toString('hex')}`)) + 1n,
  ) {
    const value = await prisma.user.create({
      data: { githubUserId, login: `fixture-${randomUUID()}` },
    });
    userIds.push(value.id);
    return value;
  }

  async function graph() {
    const owner = await user();
    const workspace = await prisma.workspace.create({ data: { ownerUserId: owner.id } });
    const installation = await prisma.gitHubInstallation.create({
      data: {
        workspaceId: workspace.id,
        githubInstallationId: owner.githubUserId,
        accountId: owner.githubUserId,
        accountLogin: owner.login,
        accountType: 'USER',
        repositorySelection: 'SELECTED',
      },
    });
    return { owner, workspace, installation };
  }

  beforeAll(async () => {
    // No connection is constructed before the existing strict target guard succeeds.
    const url = assertTestDatabaseUrl(process.env.DATABASE_URL);
    module = await Test.createTestingModule({ imports: [DatabaseModule] })
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url })
      .compile();
    await module.init();
    prisma = module.get(PrismaService);
  });
  beforeEach(() => {
    userIds = [];
  });
  afterEach(async () => {
    // Delete only this test's UUID-scoped fixtures, never reset/truncate a database.
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });
  afterAll(async () => {
    await module?.close();
  });

  it('persists users, owned workspaces, hashed session records and both OAuth attempt purposes', async () => {
    const { owner, workspace, installation } = await graph();
    const tokenHash = randomBytes(32).toString('hex');
    const session = await prisma.session.create({
      data: {
        userId: owner.id,
        tokenHash,
        githubUserTokenEncrypted: Buffer.from('opaque-ciphertext-fixture'),
        expiresAt: new Date(Date.now() + 60_000),
        oauthAttempts: {
          create: {
            purpose: 'INSTALL',
            stateHash: randomBytes(32).toString('hex'),
            browserBindingHash: randomBytes(32).toString('hex'),
            expiresAt: new Date(Date.now() + 60_000),
          },
        },
      },
      include: { oauthAttempts: true },
    });
    const login = await prisma.oAuthAttempt.create({
      data: {
        purpose: 'LOGIN',
        stateHash: randomBytes(32).toString('hex'),
        browserBindingHash: randomBytes(32).toString('hex'),
        pkceVerifierEncrypted: Buffer.from('opaque-verifier-fixture'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    try {
      expect(workspace.ownerUserId).toBe(owner.id);
      expect(installation.status).toBe('ACTIVE');
      expect(installation.syncVersion).toBe(0);
      expect(installation.lastSyncedAt).toBeNull();
      expect(session.tokenHash).toBe(tokenHash);
      expect(session.oauthAttempts[0].sessionId).toBe(session.id);
      expect(login.sessionId).toBeNull();
      await expect(
        prisma.session.create({
          data: {
            userId: owner.id,
            tokenHash,
            githubUserTokenEncrypted: Buffer.from('fixture'),
            expiresAt: session.expiresAt,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
      await expect(
        prisma.oAuthAttempt.create({
          data: {
            purpose: 'LOGIN',
            stateHash: login.stateHash,
            browserBindingHash: login.browserBindingHash,
            expiresAt: login.expiresAt,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
    } finally {
      await prisma.oAuthAttempt.delete({ where: { id: login.id } });
    }
  });

  it('enforces unique GitHub users, one workspace per owner, and exclusive installation claims', async () => {
    const { owner, workspace, installation } = await graph();
    await expect(
      prisma.user.create({ data: { githubUserId: owner.githubUserId, login: 'another-login' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.workspace.create({ data: { ownerUserId: owner.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const secondUser = await user();
    const otherWorkspace = await prisma.workspace.create({ data: { ownerUserId: secondUser.id } });
    await expect(
      prisma.gitHubInstallation.create({
        data: {
          githubInstallationId: installation.githubInstallationId,
          workspaceId: otherWorkspace.id,
          accountId: owner.githubUserId,
          accountLogin: owner.login,
          accountType: 'USER',
          repositorySelection: 'ALL',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.gitHubInstallation.count({ where: { workspaceId: workspace.id } })).toBe(1);
    expect(
      await prisma.gitHubInstallation.count({ where: { workspaceId: otherWorkspace.id } }),
    ).toBe(0);
  });

  it('rejects orphaned relationships and rolls back a failed graph transaction', async () => {
    await expect(
      prisma.workspace.create({ data: { ownerUserId: randomUUID() } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    const owner = await user();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.workspace.create({ data: { ownerUserId: owner.id } });
        await tx.gitHubInstallation.create({
          data: {
            githubInstallationId: owner.githubUserId,
            workspaceId: randomUUID(),
            accountId: owner.githubUserId,
            accountLogin: owner.login,
            accountType: 'USER',
            repositorySelection: 'ALL',
          },
        });
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    expect(await prisma.workspace.count({ where: { ownerUserId: owner.id } })).toBe(0);
  });

  it('preserves signed-64-bit GitHub identifiers above the JavaScript safe-integer limit', async () => {
    const githubId = 9223372036854775807n;
    const owner = await user(githubId);
    const workspace = await prisma.workspace.create({ data: { ownerUserId: owner.id } });
    const installation = await prisma.gitHubInstallation.create({
      data: {
        githubInstallationId: githubId,
        workspaceId: workspace.id,
        accountId: githubId,
        accountLogin: owner.login,
        accountType: 'ORGANIZATION',
        repositorySelection: 'ALL',
        repositories: {
          create: {
            githubRepositoryId: githubId,
            owner: owner.login,
            name: 'empty',
            fullName: `${owner.login}/empty`,
            isPrivate: true,
          },
        },
      },
      include: { repositories: true },
    });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(stored.githubUserId).toBe(githubId);
    expect(installation.accountId).toBe(githubId);
    expect(installation.githubInstallationId).toBe(githubId);
    expect(installation.repositories[0].githubRepositoryId).toBe(githubId);
    expect(installation.repositories[0].defaultBranch).toBeNull();
    expect(JSON.stringify({ id: String(installation.repositories[0].githubRepositoryId) })).toBe(
      '{"id":"9223372036854775807"}',
    );
  });

  it('supports idempotent repository upserts, metadata changes, removal and restoration', async () => {
    const { installation } = await graph();
    const key = { installationId: installation.id, githubRepositoryId: 321n };
    const create = {
      ...key,
      owner: 'example',
      name: 'repo',
      fullName: 'example/repo',
      defaultBranch: 'main',
      isPrivate: true,
    };
    const first = await prisma.repository.upsert({
      where: { installationId_githubRepositoryId: key },
      create,
      update: {},
    });
    const second = await prisma.repository.upsert({
      where: { installationId_githubRepositoryId: key },
      create,
      update: { name: 'renamed', fullName: 'example/renamed', defaultBranch: 'develop' },
    });
    expect(second.id).toBe(first.id);
    expect(second.defaultBranch).toBe('develop');
    expect(await prisma.repository.count({ where: { installationId: installation.id } })).toBe(1);
    await prisma.repository.update({ where: { id: first.id }, data: { removedAt: new Date() } });
    expect(
      await prisma.repository.count({
        where: { installationId: installation.id, removedAt: null },
      }),
    ).toBe(0);
    await prisma.repository.upsert({
      where: { installationId_githubRepositoryId: key },
      create,
      update: { removedAt: null },
    });
    expect(
      await prisma.repository.count({
        where: { installationId: installation.id, removedAt: null },
      }),
    ).toBe(1);
  });

  it('supports an atomic synchronization version check without committing stale writes', async () => {
    const { installation } = await graph();
    const outcomes = await Promise.all(
      [0, 1].map(() =>
        prisma.gitHubInstallation.updateMany({
          where: { id: installation.id, syncVersion: 0 },
          data: { syncVersion: { increment: 1 } },
        }),
      ),
    );
    expect(outcomes.map((value) => value.count).sort((a, b) => a - b)).toEqual([0, 1]);
  });

  it('cascades only the deleted owner graph and preserves another workspace', async () => {
    const first = await graph();
    const second = await graph();
    const session = await prisma.session.create({
      data: {
        userId: first.owner.id,
        tokenHash: randomBytes(32).toString('hex'),
        githubUserTokenEncrypted: Buffer.from('fixture'),
        expiresAt: new Date(Date.now() + 60_000),
        oauthAttempts: {
          create: {
            purpose: 'INSTALL',
            stateHash: randomBytes(32).toString('hex'),
            browserBindingHash: randomBytes(32).toString('hex'),
            expiresAt: new Date(Date.now() + 60_000),
          },
        },
      },
    });
    await prisma.repository.create({
      data: {
        installationId: first.installation.id,
        githubRepositoryId: 1n,
        owner: 'fixture',
        name: 'repo',
        fullName: 'fixture/repo',
        isPrivate: false,
      },
    });
    await prisma.user.delete({ where: { id: first.owner.id } });
    expect(await prisma.workspace.findUnique({ where: { id: first.workspace.id } })).toBeNull();
    expect(
      await prisma.repository.count({ where: { installationId: first.installation.id } }),
    ).toBe(0);
    expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
    expect(await prisma.oAuthAttempt.count({ where: { sessionId: session.id } })).toBe(0);
    expect(
      await prisma.gitHubInstallation.findUnique({ where: { id: second.installation.id } }),
    ).not.toBeNull();
  });
});
