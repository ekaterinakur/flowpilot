import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Test } from '@nestjs/testing';
import { DatabaseModule } from '../src/database/database.module.js';
import { DATABASE_CONFIG } from '../src/database/database.config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { assertTestDatabaseUrl } from './database-target.js';

async function applyMigration(tx: Prisma.TransactionClient, name: string): Promise<void> {
  const sql = readFileSync(
    new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url),
    'utf8',
  ).replace('CREATE SCHEMA IF NOT EXISTS "public";', '');
  // These checked-in migrations contain plain DDL, with no procedural bodies or
  // semicolons in string literals. Never use this test helper with untrusted SQL.
  for (const statement of sql
    .split(';')
    .map((value) => value.trim())
    .filter(Boolean))
    await tx.$executeRawUnsafe(statement);
}

describe('FP-004A migration upgrade (isolated PostgreSQL)', () => {
  it('upgrades populated FP-003 tables without resetting foundation data', async () => {
    const url = assertTestDatabaseUrl(process.env.DATABASE_URL);
    const module = await Test.createTestingModule({ imports: [DatabaseModule] })
      .overrideProvider(DATABASE_CONFIG)
      .useValue({ url })
      .compile();
    await module.init();
    const prisma = module.get(PrismaService);
    const schema = `fp004a_${randomUUID().replaceAll('-', '')}`;
    const rollback = new Error('Rollback this test-owned schema.');
    try {
      await expect(
        prisma.$transaction(
          async (tx) => {
            // The schema name contains only a generated UUID and a fixed prefix. All
            // DDL and fixture data disappear through transaction rollback, not DROP/reset.
            await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
            await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
            await applyMigration(tx, '20261027000000_github_app_foundation');
            const user = randomUUID();
            const workspace = randomUUID();
            const installation = randomUUID();
            const repository = randomUUID();
            const session = randomUUID();
            const oauth = randomUUID();
            await tx.$executeRaw`INSERT INTO "User" ("id", "githubUserId", "login", "updatedAt")
          VALUES (${user}::uuid, 9007199254740993, 'migration-fixture', NOW())`;
            await tx.$executeRaw`INSERT INTO "Workspace" ("id", "ownerUserId", "updatedAt")
          VALUES (${workspace}::uuid, ${user}::uuid, NOW())`;
            await tx.$executeRaw`INSERT INTO "GitHubInstallation"
          ("id", "githubInstallationId", "workspaceId", "accountId", "accountLogin", "accountType", "repositorySelection", "updatedAt")
          VALUES (${installation}::uuid, 123, ${workspace}::uuid, 456, 'migration-fixture', 'USER', 'SELECTED', NOW())`;
            await tx.$executeRaw`INSERT INTO "Repository"
          ("id", "installationId", "githubRepositoryId", "owner", "name", "fullName", "isPrivate", "updatedAt")
          VALUES (${repository}::uuid, ${installation}::uuid, 789, 'migration-fixture', 'repo', 'migration-fixture/repo', true, NOW())`;
            await tx.$executeRaw`INSERT INTO "Session"
          ("id", "tokenHash", "userId", "githubUserTokenEncrypted", "expiresAt")
          VALUES (${session}::uuid, ${'a'.repeat(64)}, ${user}::uuid, ${Buffer.from('ciphertext-fixture')}, NOW() + interval '1 hour')`;
            await tx.$executeRaw`INSERT INTO "OAuthAttempt"
          ("id", "stateHash", "browserBindingHash", "purpose", "sessionId", "expiresAt")
          VALUES (${oauth}::uuid, ${'b'.repeat(64)}, ${'c'.repeat(64)}, 'LOGIN', ${session}::uuid, NOW() + interval '5 minutes')`;
            const snapshot = () => tx.$queryRaw<Array<{ name: string; data: unknown }>>`
          SELECT 'User' AS name, to_jsonb(t) AS data FROM "User" t
          UNION ALL SELECT 'Workspace', to_jsonb(t) FROM "Workspace" t
          UNION ALL SELECT 'GitHubInstallation', to_jsonb(t) FROM "GitHubInstallation" t
          UNION ALL SELECT 'Repository', to_jsonb(t) FROM "Repository" t
          UNION ALL SELECT 'Session', to_jsonb(t) FROM "Session" t
          UNION ALL SELECT 'OAuthAttempt', to_jsonb(t) FROM "OAuthAttempt" t
          ORDER BY name`;
            const before = await snapshot();
            expect(before).toHaveLength(6);
            await applyMigration(tx, '20261120000000_workflow_ingestion');
            await applyMigration(tx, '20261120000001_webhook_cascade_constraints');
            expect(await snapshot()).toEqual(before);
            const [tables] = await tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*) FROM information_schema.tables
          WHERE table_schema = ${schema} AND table_type = 'BASE TABLE'`;
            expect(tables.count).toBe(11n);
            throw rollback;
          },
          { timeout: 15_000 },
        ),
      ).rejects.toBe(rollback);
      const [remaining] = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT count(*) FROM information_schema.schemata WHERE schema_name = ${schema}`;
      expect(remaining.count).toBe(0n);
    } finally {
      await module.close();
    }
  });
});
