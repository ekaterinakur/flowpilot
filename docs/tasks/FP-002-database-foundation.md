# FP-002: Database Foundation

**Status:** Implemented and locally verified

**Priority:** High  
**Branch:** `feat/fp-002-database-foundation`

## Objective

Integrate PostgreSQL and Prisma into the FlowPilot NestJS application, providing a reliable, testable persistence foundation.

## Requirements

### 1. PostgreSQL

- Add Docker Compose configuration for a local PostgreSQL service.
- Use a named volume for persistent local data.
- Add a health check.
- Configure credentials using environment variables.
- Do not expose database credentials in Git.

### 2. Prisma

- Install a stable Prisma version compatible with the existing Node.js and NestJS setup.
- Configure Prisma for PostgreSQL.
- Use the appropriate driver adapter if required by the selected Prisma version.
- Create the initial Prisma schema without domain models. Per the approved implementation
  adjustment, defer the first committed migration until a meaningful model is introduced;
  do not create a synthetic migration.
- Add scripts for Prisma Client generation, migration, and development workflows.
- Ensure Prisma Client generation works with pnpm.

### 3. NestJS integration

- Create a DatabaseModule.
- Implement PrismaService with proper dependency injection and connection lifecycle management.
- Add validated database environment configuration.
- Avoid importing Prisma Client directly throughout domain modules.

### 4. Health checks

- Preserve the existing `/api/health` endpoint.
- Add `/api/health/ready` to check database connectivity.
- Return an appropriate unavailable status when the database cannot be reached.

### 5. Testing

- Add database integration tests.
- Use a separate test database.
- Ensure tests cannot accidentally modify development or production data.
- Verify empty-history migration deployment and database connectivity. Verify meaningful
  schema migrations when the first model is introduced in a later task.

### 6. Documentation

- Update the root README with database setup instructions.
- Update `docs/architecture.md` to reflect implemented persistence infrastructure.
- Document required environment variables in `.env.example`.

## Constraints

- Follow the existing monorepo architecture.
- Keep Prisma inside `apps/api`.
- Do not introduce repository abstractions prematurely.
- Do not implement authentication or GitHub domain models yet.
- Do not introduce Redis, BullMQ, or AI integrations.
- Do not commit or push without approval.

## Acceptance criteria

- [x] `docker compose up -d` starts PostgreSQL.
- [x] PostgreSQL passes its health check.
- [x] Migration deployment succeeds on a fresh database with no committed migrations.
- [x] Prisma Client generates successfully.
- [x] NestJS connects to PostgreSQL.
- [x] `/api/health` responds independently of database availability.
- [x] `/api/health/ready` reflects database availability.
- [x] Database integration tests pass.
- [x] `pnpm lint` passes.
- [x] `pnpm typecheck` passes.
- [x] `pnpm test` passes.
- [x] `pnpm build` passes.
- [x] `pnpm format:check` passes, if configured.
- [x] No secrets are committed.

## Verification notes

Verified with Node.js 24.22.0 and Prisma 7.10.1: 29 unit tests, 5 HTTP end-to-end tests,
and 5 real PostgreSQL integration tests passed. Both application builds and the
frozen-lockfile install passed. The compiled API returned HTTP 200 for both liveness
and readiness against a separate verification database.

The integration suite verifies an isolated role/database, empty-history deployment,
readiness, failed authentication with working liveness, and statement timeout/recovery.
The first meaningful schema migration remains intentionally deferred. GitHub Actions
is configured to run these checks; a hosted CI run has not been triggered.
