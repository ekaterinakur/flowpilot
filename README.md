# FlowPilot

FlowPilot is a platform for diagnosing failed GitHub Actions workflows and proposing
human-approved repairs. The repository currently contains Next.js and NestJS starter
applications, PostgreSQL/Prisma infrastructure, shared development tooling, and the
FP-003A identity/repository schema and GitHub API adapter. User authentication,
installation linking, repository synchronization, background jobs, and AI execution
are still planned; no GitHub endpoints or connection screen exist yet.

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
- `apps/api/prisma`: Prisma schema and committed identity/GitHub foundation migration.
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
| `pnpm db:deploy`                | Applies committed migrations, including the FP-003A foundation schema.                    |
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

The suite checks real Nest/Prisma connectivity, repeatable migration deployment,
database identity, readiness/liveness, authentication failure, and query timeouts.
FP-003A tests cover identity/installation/repository relationships, uniqueness, foreign
keys, rollback, cascade isolation, repository upserts/removal, synchronization version
checks, and signed-64-bit GitHub IDs. Tests delete only their own UUID-scoped fixtures;
no database is reset or truncated.

### Migrations

The first meaningful migration, `20261027000000_github_app_foundation`, creates users,
owned workspaces, session/OAuth-attempt storage, GitHub installations, and repositories.
Session and OAuth models are persistence structures only; their application services
are deferred to FP-003B. There is no synthetic baseline migration.

Future migration directories and SQL belong in `apps/api/prisma/migrations` and must be
committed with their model changes. `db:migrate` is for development only and may require
a shadow database; the local Compose role supports this. CI and deployments use
`db:deploy`. The API never applies migrations automatically during startup.

### GitHub App adapter (FP-003A)

The injectable `GitHubApiModule` is implemented but is not yet imported by the HTTP
application. `pnpm dev`, health endpoints, and CI therefore still work without GitHub
credentials. OAuth controllers, session handling, ownership/linking services, persisted
repository synchronization, and frontend connection screens follow in later checkpoints.
The adapter's code exchange is server-side protocol support only, not a login endpoint.

For a development GitHub App:

1. Register a GitHub App with **Repository Metadata: read** (automatic) and
   **Organization Members: read**. Leave Actions, Contents, Pull requests, Workflows,
   and all write permissions disabled. No webhook receiver is implemented yet.
2. Generate a client secret and an RSA private key. Store the App ID, client ID, secret,
   and base64-encoded PEM in the root ignored `.env` using the variables in `.env.example`.
   On macOS, `base64 -i /path/to/private-key.pem | tr -d '\n'` encodes the PEM; treat
   the result as a secret. Do not place the key file inside the repository.
3. Install the App on selected repositories in a development account/organization.
   Approve the Members read permission on existing organization installations too.
   Leave device flow disabled and enable expiring user access tokens. Configure OAuth
   callback/setup URLs only when FP-003B introduces their handlers.

`GET /user/memberships/orgs/{org}` explicitly supports GitHub App **user access tokens**
with Members read permission. An installation token cannot replace the user token for
this endpoint. The adapter returns membership state, role, organization ID, and user
ID; FP-003B must require active/admin, match those IDs to the verified user/installation,
and verify `/user/installations` membership before linking. Being able to access an
installation alone is insufficient authority to claim it. See the
[membership endpoint](https://docs.github.com/en/rest/orgs/members#get-an-organization-membership-for-the-authenticated-user)
and [user-token permissions](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).
Organization restrictions, unapproved permissions, and SAML requirements must fail
closed. No live GitHub credentials are needed for automated tests.

The adapter validates credentials when its module is instantiated, signs App requests
with Octokit, exchanges OAuth codes with PKCE, and requests metadata-only installation
tokens. All GitHub IDs cross its boundary as decimal strings and are stored as PostgreSQL
`BIGINT`. Unknown membership roles and malformed provider data are rejected.

Octokit's installation authentication currently coerces installation IDs through Number.
The adapter uses its App JWT authentication plus string-safe REST token requests instead,
with a bounded 100-installation in-memory cache, concurrent-mint deduplication, and refresh
one minute before expiry. It clears the cache explicitly and forces one refresh after a
repository request returns 401. No token is persisted by the adapter. Future session
code must encrypt user tokens; the database field itself does not provide encryption.

Repository and user-installation discovery use explicit Octokit REST pagination, with
100 results per page, a five-second HTTP deadline and a thirty-second listing deadline.
This preserves cancellation and propagates every page failure (including 409), instead
of returning a partial/empty snapshot. Off-origin, wrong-path and cyclic pagination links
are rejected. Rate limits return sanitized error codes/retry guidance without sleeping.
Discovery does not write repositories or make authorization decisions in FP-003A.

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
