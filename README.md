# FlowPilot

FlowPilot is a platform for diagnosing failed GitHub Actions workflows and proposing
human-approved repairs. The repository currently contains Next.js and NestJS starter
applications, PostgreSQL/Prisma infrastructure, and shared development tooling. Domain
models, GitHub integration, background jobs, and AI execution are planned.

## Prerequisites

- Node.js 24.15.0 or a newer Node.js 24 release. `.nvmrc` selects Node.js 24.
- pnpm 10.34.7, pinned by the root `packageManager` field.
- Docker Engine/Desktop with Docker Compose v2 for local PostgreSQL and integration tests.

With nvm and Corepack available:

```sh
nvm install
nvm use
corepack enable
corepack install
```

If Corepack is unavailable, install pnpm 10.34.7 using your preferred package manager.

## Local setup

Run all workspace commands from the repository root:

```sh
cp .env.example .env
# Generate two separate passwords with `openssl rand -hex 24`.
# Fill in POSTGRES_PASSWORD and TEST_POSTGRES_PASSWORD, and the matching URLs in .env.
pnpm install --frozen-lockfile
pnpm db:generate
docker compose up -d --wait
pnpm db:deploy
pnpm dev
```

Client generation is an explicit setup step and runs once in CI after installation.
Repeat `pnpm db:generate` after changing the Prisma schema or Prisma package versions.
Linting, tests, and other commands do not regenerate the client automatically.

- Frontend: <http://localhost:3000>
- API: <http://localhost:3001/api>
- API health: <http://localhost:3001/api/health>
- API readiness: <http://localhost:3001/api/health/ready>

Both applications run in watch mode. Stop them with Ctrl+C. The API port defaults to
3001 and can be changed using `PORT`. The API requires a valid `DATABASE_URL`; the
frontend requires no environment configuration. No Redis server or external credentials
are needed. Environment files are read from the repository root regardless of the
application working directory. Existing process environment variables take precedence.

The development database uses a named volume and a loopback-only port (5432 by default).
`docker compose down` stops it without deleting its data. Do not use `down --volumes`
unless intentionally discarding that local database.

`/api/health` is a database-independent liveness endpoint. `/api/health/ready` executes a
database query and returns HTTP 200 when connected, or a sanitized HTTP 503 otherwise.
An unavailable database does not prevent HTTP startup; invalid configuration does.
The connection pool is limited to five connections, with a two-second connection/pool
timeout, two-second server statement timeout, and 2.5-second client query timeout.

## Workspace structure

- `apps/web`: Next.js App Router frontend.
- `apps/api`: NestJS API and its unit/end-to-end tests.
- `apps/api/prisma`: Prisma configuration source schema; no domain models or migrations yet.
- `packages/*`: reserved for future shared packages; none exist yet.
- `docs/architecture.md`: planned product architecture.
- `docs/tasks`: implementation task specifications.

The root `pnpm-workspace.yaml` and `pnpm-lock.yaml` are authoritative. Install and update
dependencies from the root; do not create application-level workspaces or lockfiles.
Existing build-script exclusions for `sharp` and `unrs-resolver` are defined centrally
in `pnpm-workspace.yaml`.

## Verification

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

GitHub Actions runs these same commands on pushes and pull requests after installing
with `--frozen-lockfile` and generating Prisma Client using the Node.js version selected
by `.nvmrc`. It starts an isolated PostgreSQL test service using ephemeral credentials,
then stops it even when a verification step fails.

| Command                         | Scope                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm dev`                      | Starts both applications concurrently.                                                    |
| `pnpm build`                    | Builds both applications for production.                                                  |
| `pnpm lint`                     | Runs frontend ESLint and API Oxlint.                                                      |
| `pnpm typecheck`                | Generates Next.js route types, then checks both applications with TypeScript.             |
| `pnpm test`                     | Runs API unit tests followed by API end-to-end tests. The frontend has no test suite yet. |
| `pnpm test:integration`         | Runs real PostgreSQL tests against the isolated test service.                             |
| `pnpm db:generate`              | Generates the Prisma Client inside the API.                                               |
| `pnpm db:deploy`                | Applies committed migrations; currently succeeds with an empty migration history.         |
| `pnpm db:migrate --name <name>` | Creates/applies development migrations after a meaningful schema change.                  |
| `pnpm format`                   | Formats supported repository files using the root Prettier configuration.                 |
| `pnpm format:check`             | Checks repository formatting without changing files.                                      |

Unit and HTTP end-to-end tests run without PostgreSQL or `.env`, using injected database
configuration and a mocked connectivity provider. They preserve the production `/api`
prefix and cover liveness, readiness, and recovery. HTTP tests bind temporary local ports.

### PostgreSQL integration tests

```sh
docker compose -f compose.test.yml up -d --wait
pnpm test:integration
docker compose -f compose.test.yml down
```

The test Compose project uses temporary storage and a separate PostgreSQL instance on
127.0.0.1:5433. `TEST_DATABASE_URL` must use the `flowpilot_test` user and database, a
nonempty password, and no URL query options. Only `localhost` and `127.0.0.1` are allowed.
The guard rejects a target matching the development connection before any connection or
migration. Missing test configuration fails explicitly; it never falls back to the
development URL. Tests do not reset, drop, or truncate databases.

The suite checks real Nest/Prisma connectivity, repeated empty-history migration
deployment, database identity, readiness/liveness, authentication failure, and query
timeouts. Its temporary test data is discarded when the test container is removed.

### Migrations

The Prisma schema deliberately has no domain models. There is no synthetic baseline
migration. `pnpm db:deploy` is currently a successful no-op for application schema
changes; the integration suite verifies this against a fresh database. The first
committed migration will be created alongside the first meaningful model in a later task.

Future migration directories and SQL belong in `apps/api/prisma/migrations` and must be
committed with their model changes. `db:migrate` is for development only and may require
a shadow database; the local Compose role supports this. CI and deployments use
`db:deploy`. The API never applies migrations automatically during startup.

To run an individual application or suite:

```sh
pnpm --filter web dev
pnpm --filter api dev
pnpm --filter api test:unit
pnpm --filter api test:e2e
```

The frontend currently uses `next/font/google`; an initial frontend build needs network
access to download its Geist fonts. Generated `.next`, `dist`, and TypeScript build-cache
files are excluded from source control.

Turbopack also opens internal local worker sockets when compiling CSS. A restricted
execution environment that denies these sockets can fail the frontend production build
with `binding to a port: Operation not permitted (os error 1)`. Run the build in an
environment that permits these local sockets and font downloads; no checks are skipped
in CI.
