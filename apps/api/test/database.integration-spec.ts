import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { assertTestDatabaseUrl } from './database-target.js';
import { deployTestMigrations } from './database.setup.js';
import { IDENTITY_CONFIG } from '../src/identity/identity.config.js';
import { GITHUB_CONFIG } from '../src/github/github.config.js';
import { GITHUB_WEBHOOK_CONFIG } from '../src/github/webhooks/github-webhook.config.js';
import { webhookConfig } from './workflow.fixture.js';
import { identityConfig, githubConfig } from './identity.fixture.js';

describe('PostgreSQL foundation', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const testUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);

  async function createApp(url: string): Promise<INestApplication<App>> {
    // Every real connection made by this suite must pass the target guard.
    assertTestDatabaseUrl(url);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(IDENTITY_CONFIG)
      .useValue(identityConfig)
      .overrideProvider(GITHUB_CONFIG)
      .useValue(githubConfig)
      .overrideProvider(GITHUB_WEBHOOK_CONFIG)
      .useValue(webhookConfig)
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url })
      .compile();
    const instance: INestApplication<App> = module.createNestApplication();
    configureApp(instance);
    await instance.init();
    return instance;
  }

  beforeAll(async () => {
    app = await createApp(testUrl);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('connects through Nest dependency injection to the dedicated database and role', async () => {
    const result = await prisma.$queryRaw<{ database_name: string; user_name: string }[]>`
      SELECT current_database() AS database_name, current_user AS user_name
    `;
    expect(result).toEqual([{ database_name: 'flowpilot_test', user_name: 'flowpilot_test' }]);
  });

  it('deploys the meaningful migration history idempotently', async () => {
    deployTestMigrations(testUrl);
    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
    `;
    expect(tables.map((table) => table.table_name).sort()).toEqual([
      'GitHubInstallation',
      'OAuthAttempt',
      'OutboxMessage',
      'Repository',
      'Session',
      'User',
      'WebhookDelivery',
      'WorkflowJob',
      'WorkflowLog',
      'WorkflowRun',
      'Workspace',
    ]);
    const migrations = await prisma.$queryRaw<
      { migration_name: string; finished_at: Date | null }[]
    >`
      SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY migration_name
    `;
    expect(migrations).toHaveLength(3);
    expect(migrations[0].migration_name).toContain('github_app_foundation');
    expect(migrations[0].finished_at).not.toBeNull();
    expect(migrations[1].migration_name).toBe('20261120000000_workflow_ingestion');
    expect(migrations[1].finished_at).not.toBeNull();
    expect(migrations[2].migration_name).toBe('20261120000001_webhook_cascade_constraints');
    expect(migrations[2].finished_at).not.toBeNull();
  });

  it('reports real database readiness and preserves liveness', async () => {
    await request(app.getHttpServer()).get('/api/health/ready').expect(200).expect({
      status: 'ok',
      service: 'flowpilot-api',
      database: 'up',
    });
    await request(app.getHttpServer()).get('/api/health').expect(200);
  });

  it('bounds database queries and remains usable after a statement timeout', async () => {
    const started = performance.now();
    await expect(prisma.$queryRaw`SELECT pg_sleep(3)`).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(5_000);
    await expect(prisma.checkConnection()).resolves.toBe(true);
  });

  it('starts with failed database authentication, returns 503, and keeps liveness available', async () => {
    const unavailableUrl = new URL(testUrl);
    unavailableUrl.password = 'invalid-integration-fixture';
    const unavailableApp = await createApp(unavailableUrl.toString());
    try {
      const started = performance.now();
      await request(unavailableApp.getHttpServer()).get('/api/health/ready').expect(503).expect({
        status: 'unavailable',
        service: 'flowpilot-api',
        database: 'down',
      });
      expect(performance.now() - started).toBeLessThan(5_000);
      await request(unavailableApp.getHttpServer()).get('/api/health').expect(200);
    } finally {
      await unavailableApp.close();
    }
  });
});
