import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { GitHubApiAdapter } from '../src/github/github-api.adapter.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GitHubConnectionService } from '../src/github/github-connection.service.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { GitHubWebhookService } from '../src/github/webhooks/github-webhook.service.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import type { SessionPrincipal } from '../src/identity/session.types.js';
import { OutboxService } from '../src/outbox/outbox.service.js';
import { assertTestDatabaseUrl } from './database-target.js';
import { githubConfig, identityConfig } from './identity.fixture.js';
import { webhookConfig, webhookHeaders, workflowPayload } from './workflow.fixture.js';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}

describe('GitHub webhook persistence (isolated PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let webhooks: GitHubWebhookService;
  let userIds: string[];
  let deliveryIds: string[];

  async function graph() {
    const githubId = BigInt.asUintN(62, BigInt(`0x${randomBytes(8).toString('hex')}`)) + 1n;
    const owner = await prisma.user.create({
      data: { githubUserId: githubId, login: 'webhook-owner' },
    });
    userIds.push(owner.id);
    const workspace = await prisma.workspace.create({ data: { ownerUserId: owner.id } });
    const installation = await prisma.gitHubInstallation.create({
      data: {
        workspaceId: workspace.id,
        githubInstallationId: githubId,
        accountId: githubId,
        accountLogin: owner.login,
        accountType: 'USER',
        repositorySelection: 'SELECTED',
      },
    });
    const repository = await prisma.repository.create({
      data: {
        installationId: installation.id,
        githubRepositoryId: githubId,
        owner: owner.login,
        name: 'repository',
        fullName: 'webhook-owner/repository',
        isPrivate: true,
      },
    });
    const principal: SessionPrincipal = {
      sessionId: randomUUID(),
      userId: owner.id,
      workspaceId: workspace.id,
      githubUserId: String(githubId),
      login: owner.login,
      expiresAt: new Date(Date.now() + 60_000),
    };
    return {
      owner,
      workspace,
      installation,
      repository,
      principal,
      payload: workflowPayload(String(githubId), String(githubId)),
    };
  }

  function delivery(body: string, event = 'workflow_run', id = randomUUID()) {
    deliveryIds.push(id);
    return { body, headers: webhookHeaders(body, id, event), id };
  }
  function http(value: ReturnType<typeof delivery>) {
    return request(app.getHttpServer())
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set(value.headers)
      .send(value.body);
  }
  async function receive(value: ReturnType<typeof delivery>) {
    return webhooks.receive(value.headers, Buffer.from(value.body));
  }

  beforeAll(async () => {
    const url = assertTestDatabaseUrl(process.env.DATABASE_URL);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
      .overrideProvider(GITHUB_WEBHOOK_CONFIG)
      .useValue(webhookConfig)
      .overrideProvider(GitHubApiAdapter)
      .useValue({ clearAuthenticationCache() {} })
      .compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    webhooks = app.get(GitHubWebhookService);
  });
  beforeEach(() => {
    userIds = [];
    deliveryIds = [];
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.webhookDelivery.deleteMany({ where: { githubDeliveryId: { in: deliveryIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });
  afterAll(async () => {
    await app?.close();
  });

  it.each(['failure', 'timed_out'])(
    'commits one authorized %s attempt and pending outbox without changing foundation data',
    async (conclusion) => {
      const { owner, installation, repository, payload } = await graph();
      payload.workflow_run.conclusion = conclusion;
      const event = delivery(JSON.stringify(payload));
      await http(event).expect(202).expect({ status: 'accepted' });
      const stored = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { githubDeliveryId: event.id },
      });
      expect(stored).toMatchObject({
        outcome: 'ACCEPTED',
        reason: null,
        installationId: installation.id,
        repositoryId: repository.id,
      });
      expect(
        await prisma.workflowRun.findUniqueOrThrow({ where: { id: stored.workflowRunId! } }),
      ).toMatchObject({
        githubRunId: 9007199254740993n,
        runAttempt: 1,
        collectionStatus: 'PENDING',
        conclusion,
        completedAt: null,
      });
      expect(
        await prisma.outboxMessage.findUniqueOrThrow({
          where: { workflowRunId: stored.workflowRunId! },
        }),
      ).toMatchObject({ state: 'PENDING', generation: 1, attemptCount: 0 });
      expect(await prisma.user.findUnique({ where: { id: owner.id } })).toMatchObject(owner);
      expect(await prisma.repository.findUnique({ where: { id: repository.id } })).toMatchObject(
        repository,
      );
      expect(stored).not.toHaveProperty('body');
      expect(stored).not.toHaveProperty('payload');
    },
  );

  it('preserves all raw numeric GitHub IDs above Number.MAX_SAFE_INTEGER', async () => {
    const fixture = await graph();
    const body = JSON.stringify(fixture.payload).replace(/"(\d{16,})"/g, '$1');
    await http(delivery(body)).expect(202);
    const run = await prisma.workflowRun.findFirstOrThrow({
      where: { repositoryId: fixture.repository.id },
    });
    expect(run.githubRunId).toBe(9007199254740993n);
    expect(run.githubWorkflowId).toBe(9007199254740995n);
    expect(
      (await prisma.webhookDelivery.findFirstOrThrow({ where: { workflowRunId: run.id } }))
        .githubInstallationId,
    ).toBe(fixture.installation.githubInstallationId);
  });

  it('deduplicates same and different delivery IDs without resetting completed work', async () => {
    const { repository, payload } = await graph();
    const event = delivery(JSON.stringify(payload));
    await http(event).expect(202);
    const run = await prisma.workflowRun.findFirstOrThrow({
      where: { repositoryId: repository.id },
    });
    await prisma.workflowRun.update({
      where: { id: run.id },
      data: { collectionStatus: 'COMPLETE' },
    });
    await prisma.outboxMessage.update({
      where: { workflowRunId: run.id },
      data: { state: 'SUCCEEDED', generation: 3, attemptCount: 2 },
    });
    await http(event).expect(200).expect({ status: 'duplicate' });
    await http(delivery(event.body)).expect(200).expect({ status: 'duplicate' });
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(1);
    expect(await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      collectionStatus: 'COMPLETE',
    });
    expect(
      await prisma.outboxMessage.findUniqueOrThrow({ where: { workflowRunId: run.id } }),
    ).toMatchObject({ state: 'SUCCEEDED', generation: 3, attemptCount: 2 });
  });

  it('rejects delivery-ID reuse with changed bytes or event headers', async () => {
    const { payload } = await graph();
    const event = delivery(JSON.stringify(payload));
    await http(event).expect(202);
    await http(delivery(`${event.body}\n`, 'workflow_run', event.id)).expect(409);
    await http(delivery(event.body, 'push', event.id)).expect(409);
    expect(await prisma.webhookDelivery.count({ where: { githubDeliveryId: event.id } })).toBe(1);
  });

  it('records signed ping and unsupported event types without storing payloads', async () => {
    for (const event of ['ping', 'push', 'installation']) {
      const value = delivery('{"private":"never-retain"}', event);
      await http(value).expect(200);
      const stored = await prisma.webhookDelivery.findUniqueOrThrow({
        where: { githubDeliveryId: value.id },
      });
      expect(stored).toMatchObject({
        outcome: 'IGNORED',
        reason: event === 'ping' ? 'PING' : 'UNSUPPORTED_EVENT',
      });
      expect(JSON.stringify(stored)).not.toContain('never-retain');
    }
  });

  it('records malformed signed JSON and invalid identities as rejected without partial work', async () => {
    const { payload, repository } = await graph();
    payload.workflow_run.repository.id = '999';
    for (const body of [
      '{"private":',
      JSON.stringify(payload),
      '[]',
      JSON.stringify({ action: 'completed' }),
    ]) {
      const value = delivery(body);
      await http(value).expect(400);
      await http(value).expect(400);
      expect(
        await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
      ).toMatchObject({ outcome: 'REJECTED', reason: 'MALFORMED_PAYLOAD' });
    }
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(0);
  });

  it.each(['SUSPENDED', 'REVOKED'] as const)(
    'ignores a locally %s installation',
    async (status) => {
      const { payload, installation, repository } = await graph();
      await prisma.gitHubInstallation.update({ where: { id: installation.id }, data: { status } });
      const value = delivery(JSON.stringify(payload));
      await http(value).expect(200);
      expect(
        await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
      ).toMatchObject({ reason: 'INACTIVE_INSTALLATION', installationId: null });
      expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(0);
    },
  );

  it('ignores disconnected/unknown installations and removed repositories without creating resources', async () => {
    const { payload, installation, repository } = await graph();
    await prisma.repository.update({
      where: { id: repository.id },
      data: { removedAt: new Date() },
    });
    const removed = delivery(JSON.stringify(payload));
    await http(removed).expect(200);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: removed.id } }),
    ).toMatchObject({ reason: 'REMOVED_REPOSITORY' });
    await prisma.gitHubInstallation.delete({ where: { id: installation.id } });
    const disconnected = delivery(JSON.stringify(payload));
    await http(disconnected).expect(200);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({
        where: { githubDeliveryId: disconnected.id },
      }),
    ).toMatchObject({ reason: 'UNKNOWN_INSTALLATION' });
    expect(
      await prisma.gitHubInstallation.findUnique({ where: { id: installation.id } }),
    ).toBeNull();
    expect(await prisma.repository.findUnique({ where: { id: repository.id } })).toBeNull();
  });

  it('cannot claim a repository belonging to a different installation/workspace', async () => {
    const first = await graph();
    const second = await graph();
    first.payload.repository.id = String(second.repository.githubRepositoryId);
    first.payload.workflow_run.repository.id = first.payload.repository.id;
    const value = delivery(JSON.stringify(first.payload));
    await http(value).expect(200);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
    ).toMatchObject({ reason: 'UNKNOWN_REPOSITORY', repositoryId: null });
    expect(
      await prisma.workflowRun.count({
        where: { repositoryId: { in: [first.repository.id, second.repository.id] } },
      }),
    ).toBe(0);
  });

  it('allows an ignored unknown repository to be explicitly redelivered after synchronization', async () => {
    const { payload, repository } = await graph();
    await prisma.repository.delete({ where: { id: repository.id } });
    const value = delivery(JSON.stringify(payload));
    await http(value).expect(200);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
    ).toMatchObject({ reason: 'UNKNOWN_REPOSITORY' });
    await prisma.repository.create({ data: repository });
    await http(value).expect(202);
    await http(value).expect(200);
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(1);
  });

  it('keeps out-of-order rerun attempts separate and ignores non-failure events', async () => {
    const { payload, repository } = await graph();
    payload.workflow_run.run_attempt = 2;
    await http(delivery(JSON.stringify(payload))).expect(202);
    payload.workflow_run.run_attempt = 1;
    await http(delivery(JSON.stringify(payload))).expect(202);
    payload.workflow_run.conclusion = 'success';
    await http(delivery(JSON.stringify(payload))).expect(200);
    payload.action = 'in_progress';
    await http(delivery(JSON.stringify(payload))).expect(200);
    const runs = await prisma.workflowRun.findMany({
      where: { repositoryId: repository.id },
      orderBy: { runAttempt: 'asc' },
    });
    expect(runs.map((run) => [run.runAttempt, run.conclusion])).toEqual([
      [1, 'failure'],
      [2, 'failure'],
    ]);
  });

  it('rolls back delivery and workflow creation when the outbox insert fails', async () => {
    const { payload, repository } = await graph();
    const value = delivery(JSON.stringify(payload));
    vi.spyOn(app.get(OutboxService), 'createWorkflowCollection').mockRejectedValueOnce(
      new Error('private-db-diagnostic'),
    );
    const result = await http(value).expect(503);
    expect(JSON.stringify(result.body)).not.toContain('private-db-diagnostic');
    expect(
      await prisma.webhookDelivery.findUnique({ where: { githubDeliveryId: value.id } }),
    ).toBeNull();
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(0);
    await http(value).expect(202);
  });

  it.each([true, false])(
    'serializes concurrent deliveries (same delivery ID: %s)',
    async (sameId) => {
      const { payload, repository } = await graph();
      const first = delivery(JSON.stringify(payload));
      const events = [
        first,
        ...Array.from({ length: 3 }, () =>
          delivery(first.body, 'workflow_run', sameId ? first.id : randomUUID()),
        ),
      ];
      const responses = await Promise.all(events.map(receive));
      expect(responses.map((value) => value.statusCode).sort((a, b) => a - b)).toEqual([
        200, 200, 200, 202,
      ]);
      expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: { workflowRun: { repositoryId: repository.id } },
        }),
      ).toBe(1);
    },
  );

  async function waitForBlockedTransaction() {
    await vi.waitFor(
      async () => {
        const [result] = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0) AS blocked`;
        expect(result.blocked).toBe(true);
      },
      { interval: 10, timeout: 1500 },
    );
  }

  it('cascades accepted work when disconnect waits for acceptance to commit', async () => {
    const { payload, repository, installation, principal, workspace } = await graph();
    const value = delivery(JSON.stringify(payload));
    const locked = gate();
    const release = gate();
    const outbox = app.get(OutboxService);
    const original = outbox.createWorkflowCollection.bind(outbox);
    vi.spyOn(outbox, 'createWorkflowCollection').mockImplementationOnce(async (tx, id) => {
      locked.resolve();
      await release.promise;
      return original(tx, id);
    });
    const acceptance = receive(value);
    await locked.promise;
    const disconnect = app
      .get(GitHubConnectionService)
      .disconnect(principal, workspace.id, installation.id);
    try {
      await waitForBlockedTransaction();
    } finally {
      release.resolve();
    }
    await expect(acceptance).resolves.toMatchObject({ statusCode: 202 });
    await disconnect;
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(0);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
    ).toMatchObject({
      outcome: 'ACCEPTED',
      installationId: null,
      repositoryId: null,
      workflowRunId: null,
    });
    // An accepted tombstone cannot resurrect a disconnected/reconnected installation.
    await http(value).expect(200).expect({ status: 'duplicate' });
  });

  it('ignores acceptance when a concurrent installation deletion commits first', async () => {
    const { payload, installation, repository } = await graph();
    const deleted = gate();
    const release = gate();
    const deletion = prisma.$transaction(async (tx) => {
      await tx.gitHubInstallation.delete({ where: { id: installation.id } });
      deleted.resolve();
      await release.promise;
    });
    await deleted.promise;
    const value = delivery(JSON.stringify(payload));
    const acceptance = receive(value);
    try {
      await waitForBlockedTransaction();
    } finally {
      release.resolve();
    }
    await deletion;
    await expect(acceptance).resolves.toMatchObject({ statusCode: 200, status: 'ignored' });
    expect(await prisma.workflowRun.count({ where: { repositoryId: repository.id } })).toBe(0);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
    ).toMatchObject({ reason: 'UNKNOWN_INSTALLATION' });
  });

  it('cascades a fully committed evidence graph while retaining its delivery tombstone', async () => {
    const { owner, payload } = await graph();
    const value = delivery(JSON.stringify(payload));
    await receive(value);
    const stored = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { githubDeliveryId: value.id },
    });
    const job = await prisma.workflowJob.create({
      data: {
        workflowRunId: stored.workflowRunId!,
        githubJobId: 123n,
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        log: { create: {} },
      },
    });
    await prisma.user.delete({ where: { id: owner.id } });
    expect(await prisma.workflowJob.findUnique({ where: { id: job.id } })).toBeNull();
    expect(await prisma.workflowLog.findUnique({ where: { workflowJobId: job.id } })).toBeNull();
    expect(
      await prisma.outboxMessage.findUnique({ where: { workflowRunId: stored.workflowRunId! } }),
    ).toBeNull();
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: stored.id } }),
    ).toMatchObject({
      outcome: 'ACCEPTED',
      installationId: null,
      repositoryId: null,
      workflowRunId: null,
    });
  });

  it('enforces job/outbox uniqueness, bounded log storage and deferred FK integrity', async () => {
    const { payload } = await graph();
    const value = delivery(JSON.stringify(payload));
    await receive(value);
    const run = await prisma.workflowRun.findFirstOrThrow({
      where: { webhookDeliveries: { some: { githubDeliveryId: value.id } } },
    });
    const data = { workflowRunId: run.id, githubJobId: 123n, name: 'test', status: 'completed' };
    const job = await prisma.workflowJob.create({ data });
    await expect(prisma.workflowJob.create({ data })).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.outboxMessage.create({ data: { workflowRunId: run.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.workflowLog.create({ data: { workflowJobId: job.id, retainedBytes: 524289 } }),
    ).rejects.toThrow();
    await expect(
      prisma.workflowLog.create({
        data: { workflowJobId: job.id, contentEncrypted: Buffer.alloc(524318) },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.webhookDelivery.update({
          where: { githubDeliveryId: value.id },
          data: { workflowRunId: randomUUID() },
        });
      }),
    ).rejects.toThrow();
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { githubDeliveryId: value.id } }),
    ).toMatchObject({ workflowRunId: run.id });
  });
});
