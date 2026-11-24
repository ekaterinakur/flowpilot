# FlowPilot

FlowPilot is a platform for diagnosing failed GitHub Actions workflows and proposing
human-approved repairs. The repository currently contains Next.js and NestJS starter
applications, PostgreSQL/Prisma infrastructure, shared development tooling, and the
FP-003A schema/adapter and FP-003B backend authentication, installation authorization,
and repository synchronization. FP-003C adds the GitHub connection screen. FP-004A adds
signed webhook intake and a PostgreSQL outbox foundation. Background
jobs and AI execution remain planned.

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
# Configure the GitHub App, fixed frontend/callback URLs, encryption key, and webhook secret below.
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
frontend requires no environment configuration. The API also requires GitHub App and
identity and webhook configuration described below; Redis is not needed. Environment files are read from the repository root regardless of the
application working directory. Existing process environment variables take precedence.

The development database uses a named volume and a loopback-only port (5432 by default).
`docker compose down` stops it without deleting its data. Do not use `down --volumes`
unless intentionally discarding that local database.

`/api/health` is a database-independent liveness endpoint. `/api/health/ready` executes a
database query and returns HTTP 200 when connected, or a sanitized HTTP 503 otherwise.
An unavailable database does not prevent HTTP startup; invalid configuration does.
The connection pool is limited to five connections, with a two-second connection/pool
timeout, two-second server statement timeout, and 2.5-second client query timeout.

## API logging

The API emits JSON logs using Nest's built-in logger. Set `LOG_LEVEL` to `error`,
`warn`, `info` (default), or `debug` in the root `.env`, then restart the API.
`debug` includes successful GitHub operations; failures remain visible at the normal level.

To investigate a failed browser request, copy its response `X-Request-ID` header from
DevTools and find that ID in the API terminal. `github.operation` events identify the
fixed operation name (for example, `getInstallation`), error code and elapsed milliseconds.
`http.request` records the route template, status and total duration. Unknown application
failures produce `application.failure`; database startup outages produce `database.unavailable`.
Successful health probes are omitted; failed readiness checks are logged.

Application events deliberately exclude callback queries, cookies, headers, bodies, tokens, raw upstream
responses and exception messages/stacks. Request IDs are server-generated. Log collection
and retention belong to the deployment platform; the API does not write local log files.
The root `pnpm dev` command adds workspace prefixes around each application's output.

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

| Command                         | Scope                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                      | Starts both applications concurrently.                                                                        |
| `pnpm build`                    | Builds both applications for production.                                                                      |
| `pnpm lint`                     | Runs frontend ESLint and API Oxlint.                                                                          |
| `pnpm typecheck`                | Generates Next.js route types, then checks both applications with TypeScript.                                 |
| `pnpm test`                     | Runs API unit tests followed by API end-to-end tests. Also runs frontend API-client/configuration unit tests. |
| `pnpm test:integration`         | Runs real PostgreSQL tests against the isolated test service.                                                 |
| `pnpm db:generate`              | Generates the Prisma Client inside the API.                                                                   |
| `pnpm db:deploy`                | Applies committed migrations, including the FP-003A foundation schema.                                        |
| `pnpm db:migrate --name <name>` | Creates/applies development migrations after a meaningful schema change.                                      |
| `pnpm format`                   | Formats supported repository files using the root Prettier configuration.                                     |
| `pnpm format:check`             | Checks repository formatting without changing files.                                                          |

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
no database is reset or truncated. FP-003B tests exercise real HTTP/Prisma session and
OAuth lifecycles, authorization, complete paginated discovery, atomic synchronization,
database rollback, and sync/disconnect races. GitHub transport is mocked; no live
credentials are used.

### Migrations

The first meaningful migration, `20261027000000_github_app_foundation`, creates users,
owned workspaces, session/OAuth-attempt storage, GitHub installations, and repositories.
FP-003B uses these existing models without a new migration. There is no synthetic
baseline migration.

Future migration directories and SQL belong in `apps/api/prisma/migrations` and must be
committed with their model changes. `db:migrate` is for development only and may require
a shadow database; the local Compose role supports this. CI and deployments use
`db:deploy`. The API never applies migrations automatically during startup.

### GitHub webhook foundation (FP-004A)

Set `GITHUB_WEBHOOK_SECRET` in the ignored root `.env` before starting the API.
Generate a dedicated random value with `openssl rand -hex 32`; the validator accepts
32–1024 bytes without whitespace. Do not reuse an OAuth client secret or commit it.
API startup validates the secret without contacting GitHub. Existing App permissions
and subscriptions are unchanged; Actions-read approval and live webhook activation
belong to FP-004C.

`POST /api/webhooks/github` accepts at most 1 MiB of uncompressed UTF-8 JSON. A
route-specific raw parser preserves the bytes while other endpoints retain Nest's
ordinary JSON parsing. HMAC-SHA256 verification precedes JSON decoding and database
access. Large integer IDs are decoded without Number rounding. The receiver accepts
`workflow_run/completed` failures and timeouts for existing, active, synchronized
repositories. It never creates installations/repositories or calls GitHub.

Acceptance commits delivery metadata, a unique run attempt and one `PENDING` outbox
message together. Responses are `202` for new work, `200` for accepted duplicates/ignored events,
`400` for malformed signed input, `401` for invalid signatures, `409` for conflicting
delivery-ID reuse, `413` for oversized bodies, `415` for unsupported content, and `503`
for persistence failure. `ping` and unsupported signed events are recorded without
storing their bodies. Valid signed malformed payloads retain only rejection metadata
and a digest; repeated rejected deliveries continue returning `400`.

Ignored unknown-repository deliveries can be explicitly redelivered after repository
synchronization. Accepted duplicates never reset processing, including after local
disconnect. Events older than 30 days are ignored. Installation/repository/run row
locks and cascading foreign keys serialize acceptance with disconnect; a follow-up
migration defers delivery-reference checks until commit so multiple `SET NULL` cascade
paths retain a valid tombstone.

There is no dispatcher, Redis, worker, Actions API collection, encryption implementation,
or failure-history UI yet. Outbox records remain pending until FP-004B/C. Do not enable
production traffic at this checkpoint. Delivery/history retention indexes are present;
bounded cleanup and seven-day encrypted log retention are future worker responsibilities.
GitHub does not automatically redeliver failed deliveries; unaccepted events require
manual redelivery. The local database is the only authorization check during intake;
fresh remote checks will occur before collection and protected history reads in FP-004C.

After pulling this schema change, run `pnpm db:generate` and `pnpm db:deploy`.
The two additive FP-004A migrations create the five foundation tables and correct
delivery cascade timing; neither resets existing data. Integration tests use only the
existing guarded PostgreSQL service at port 5433 and need no Redis or GitHub credentials.

### GitHub authentication and connection backend (FP-003A/B)

`IdentityModule` and `GitHubConnectionModule` use the injectable `GitHubApiModule`.
API startup validates GitHub and identity credentials without calling GitHub. Health
routes remain unauthenticated and do not call GitHub. Automated tests inject fixtures
instead of reading real credentials. FP-003C adds the Next.js connection screen at `/connections/github`.

For a development GitHub App:

1. Register a GitHub App with **Repository Metadata: read** (automatic) and
   **Organization Members: read**. Leave Actions, Contents, Pull requests, Workflows,
   and all write permissions disabled for FP-004A. A webhook receiver exists, but collection
   is not implemented; do not activate its GitHub subscription until FP-004C.
2. Generate a client secret and an RSA private key. Store the App ID, client ID, secret,
   and base64-encoded PEM in the root ignored `.env` using the variables in `.env.example`.
   On macOS, `base64 -i /path/to/private-key.pem | tr -d '\n'` encodes the PEM; treat
   the result as a secret. Do not place the key file inside the repository.
3. Install the App on selected repositories in a development account/organization.
   Approve the Members read permission on existing organization installations too.
   Leave device flow disabled and enable expiring user access tokens. Configure OAuth
   the authorization callback to `http://localhost:3000/api/auth/github/callback`.
   A setup callback or webhook URL is not needed: users explicitly discover and connect
   an already installed App through authenticated backend endpoints.
4. Set `FRONTEND_URL=http://localhost:3000/connections/github` and `GITHUB_CALLBACK_URL` to that exact
   callback. Set `TOKEN_ENCRYPTION_KEY_BASE64` using `openssl rand -base64 32`.
   Keep the key stable across restarts and instances. Production requires HTTPS and
   the same hostname for frontend/API (for example, route `/api` through the same host).
   Local development uses the same hostname on ports 3000/3001; do not mix localhost
   with 127.0.0.1. Set `GITHUB_APP_SLUG` to the App’s public slug to enable the frontend installation link. Set `API_ORIGIN=http://localhost:3001` for the server-side Next.js proxy; neither value needs a `NEXT_PUBLIC_` prefix.

`GET /user/memberships/orgs/{org}` explicitly supports GitHub App **user access tokens**
with Members read permission. An installation token cannot replace the user token for
this endpoint. The adapter returns membership state, role, organization ID, and user
ID; FP-003B requires active/admin, matches those IDs to the verified user/installation,
and verifies `/user/installations` membership before linking. Being able to access an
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
repository request returns 401. The adapter does not persist tokens. SessionService
encrypts user access tokens with AES-256-GCM, a random nonce and record-bound authenticated
context. Refresh tokens are discarded; users sign in again when their GitHub token expires.

Repository and user-installation discovery use explicit Octokit REST pagination, with
100 results per page, a five-second HTTP deadline and a thirty-second listing deadline.
This preserves cancellation and propagates every page failure (including 409), instead
of returning a partial/empty snapshot. Off-origin, wrong-path and cyclic pagination links
are rejected. Rate limits return sanitized error codes/retry guidance without sleeping.
The connection service makes authorization decisions and persists complete snapshots.

#### Backend API

All routes use the `/api` prefix. UUID parameters identify local workspaces/installations;
GitHub IDs in request/response bodies are decimal strings.

| Method | Route                                                                        | Behavior                                                                                          |
| ------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/auth/github`                                                               | Starts browser-bound, ten-minute, single-use OAuth with PKCE S256.                                |
| GET    | `/auth/github/callback`                                                      | Consumes state, exchanges the code, rotates the session, and redirects to the fixed frontend URL. |
| GET    | `/auth/session`                                                              | Returns the authenticated user, personal workspace and expiry.                                    |
| POST   | `/auth/logout`                                                               | Deletes the local session and clears its cookie.                                                  |
| GET    | `/workspaces/:workspaceId/github/installations/discovery`                    | Discovers user-owned personal or verified organization-owner installations.                       |
| GET    | `/workspaces/:workspaceId/github/installations`                              | Lists local connections with fresh GitHub authorization/status checks.                            |
| POST   | `/workspaces/:workspaceId/github/installations`                              | Connects an installation using `{ "githubInstallationId": "123" }`.                               |
| POST   | `/workspaces/:workspaceId/github/installations/:installationId/sync`         | Synchronizes a complete repository snapshot.                                                      |
| GET    | `/workspaces/:workspaceId/github/installations/:installationId/repositories` | Returns a cursor page of active repositories after fresh authorization.                           |
| DELETE | `/workspaces/:workspaceId/github/installations/:installationId`              | Disconnects locally and removes its repository snapshots.                                         |

Navigate a browser to `/api/auth/github` to sign in. OAuth errors return sanitized
HTTP errors; success always redirects to `FRONTEND_URL`. The callback consumes a valid
attempt before exchange, including denial or upstream failure. Each attempt uses its own
`flowpilot_oauth_<state>` binding cookie (`__Host-` prefixed in production). Only a validated,
consumed callback clears that attempt's cookie, so invalid callbacks and late responses
cannot erase a newer binding. Starting again retires older binding cookies present in the
request; parallel starts can coexist. Pending attempts created before this cookie-name
change must restart sign-in. Session-cookie names and API response bodies are unchanged.
Server-side state and browser-binding values are hashed;
the PKCE verifier is encrypted. Session tokens are random 256-bit values and only their
SHA-256 hashes are stored. Sessions expire after seven days or at GitHub token expiry,
whichever is earlier. Cookies are HttpOnly and SameSite=Lax, and use Secure and `__Host-`
names in production. Identity responses use `Cache-Control: no-store`.
Session-bound callbacks atomically consume the expected, unexpired previous session
inside the replacement transaction. If logout deletes it first, replacement fails;
if the replacement insert fails, the deletion rolls back and the old session remains.

OAuth initiation uses fixed one-minute windows: **10 requests per socket peer** and
**50 total per API process**, returning 429 with `Retry-After` before database work.
The limiter keeps at most 10,000 peer buckets and prunes at most 100 per request without
evicting live quotas. Limits are process-local, reset on restart, and multiply across
instances. Forwarded IP headers are not trusted; all clients behind the same proxy share
a peer bucket. Public deployments need trusted client-aware and fleet-wide edge limits.
An accepted initiation opportunistically cleans at most 100 expired OAuth attempts once
per minute per process. Concurrent starts share one cleanup; the existing expiry index
supports the bounded selection, and deletion is restricted to the selected expired IDs.
Cleanup has no worker, does not run while idle, and drains large backlogs over multiple
requests/intervals. Multiple instances can select overlapping cleanup batches.

Browser API requests must send credentials (`credentials: 'include'`). Every POST/DELETE
also requires `Origin` matching the configured frontend origin and `X-FlowPilot-CSRF: 1`.
CORS allows only that origin and these headers. OAuth uses state/browser binding instead
of the mutation-header mechanism. GitHub errors expose safe codes and optional `Retry-After`;
database and cryptographic diagnostics are never returned or logged by the route filter.
GitHub errors retain credential provenance internally. Only confirmed user-token 401s
invalidate a FlowPilot session. App JWT, installation-token, OAuth-code, rate-limit and
transport failures preserve it. App/installation authentication failures return 502
rather than claiming the browser session is unauthenticated; provenance is not exposed
in the response body. App token-mint failures do not mark an installation revoked.

Workspace ownership is checked before GitHub calls. Protected installation operations
verify current user identity, installation access, App/account IDs, and personal ownership
or active organization-admin membership. Suspension/revocation blocks repository access.
Local disconnect remains available during GitHub outages and does not uninstall the App
or revoke GitHub's user grant. It clears cached App authentication.

Synchronization runs on demand without workers: reserve an installation version, fetch
every page, revalidate authorization, then apply metadata/upserts/removals in one transaction.
Stable GitHub IDs preserve renamed/restored rows. A newer sync invalidates older work;
disconnect deletes the installation, so a reconnect's new UUID cannot be overwritten by
old work. Any page or database-write failure preserves the previous repository snapshot.
Database publication has a fifteen-second transaction limit. Large installations may need
batching/background processing later; cross-system GitHub revocation cannot be atomic
with a local database commit.

Expired sessions are rejected and removed on access. Unused expired sessions still need
periodic housekeeping before a public rollout. Encryption-key rotation currently
requires deleting old sessions and signing in again; there is no key ring or token refresh.
Live GitHub App registration, organization-policy/SAML behavior and production HTTPS cookies
still require a real-environment smoke test.

### GitHub connections frontend (FP-003C)

Open <http://localhost:3000/connections/github>. The root route redirects there.
Next.js reads the root `.env` as a fallback after its own environment files. Requests
use same-origin `/api` URLs and browser-managed HttpOnly cookies; mutations include
`X-FlowPilot-CSRF: 1`. The general rewrite forwards to the server-only `API_ORIGIN`.
Restart/rebuild the frontend after changing its proxy destination or App slug. Do not
put GitHub credentials, database URLs, or the encryption key in `NEXT_PUBLIC_` variables.

Register `http://localhost:3000/api/auth/github/callback` as the GitHub authorization
callback and set `FRONTEND_URL=http://localhost:3000/connections/github`. The callback
now enters through Next.js, including in production behind HTTPS. OAuth navigation
handlers preserve Nest’s redirects and all Set-Cookie headers, but redirect sanitized
failure statuses to the connection screen. Backend state, PKCE, session rotation and
authorization remain authoritative. Existing direct API callback registrations can
still work on the same hostname, but bypass the frontend error screen.
Next.js development access logs omit OAuth paths. Deployment proxy/access logs must
also omit callback query strings containing authorization codes and state.

Sign in, discover eligible installations, connect one, then open its repositories and
synchronize. The App installation link opens GitHub in a new tab; return and discover
after installation. No installation callback parameter links an account. Organization
installations require the backend’s verified active/admin membership check. Disconnect
asks for confirmation and removes only FlowPilot’s local connection/snapshot, leaving
the GitHub App installed. Expiry and user-token 401s remove protected UI; other errors
preserve the session. Failed repository synchronization preserves the displayed snapshot.

Repository listing accepts `?limit=20&cursor=...` and returns
`{ items: GitHubRepositoryDto[], nextCursor: string | null }`. The limit defaults to 20
and is capped at 100; omit the cursor for the first page. Invalid parameters or a cursor
for another installation return 400. Each page revalidates GitHub authorization.
The UI uses Previous/Next with cursor history and session-scoped page caches, without a
total-count query. Successful synchronization invalidates all pages, refreshes the first
page and resets navigation; failed synchronization preserves the previous pages.
Ordering uses stable local repository IDs and the existing database index. Pages do not
freeze a snapshot across concurrent synchronization from another client; synchronization
still fetches all GitHub pages before publishing atomically. Public DTOs are shared through
the type-only `@flowpilot/contracts` workspace package; Prisma remains API-only.

```sh
pnpm --filter web test
# Requires the configured isolated PostgreSQL service on port 5433.
docker compose -f compose.test.yml up -d --wait
pnpm --filter web test:e2e
# For environments without Chrome:
pnpm --filter web exec playwright install chromium
PLAYWRIGHT_CHANNEL=chromium pnpm --filter web test:e2e
```

Browser tests start Next.js on 3100 and the real Nest app on 3101 with the existing strict
`TEST_DATABASE_URL` guard, meaningful migrations, an ephemeral encryption key, and mocked
GitHub transport only. They verify the rewrite, OAuth navigation and HttpOnly cookies,
CSRF, discovery/connect/sync/disconnect/logout, pagination and UI failures in Chrome.
Fixture cleanup deletes only its generated user and cascaded records. Unit tests run in
`pnpm test`; CI also installs Chromium and runs the browser suite. Live GitHub authorization,
organization policy/SAML and production Secure cookies still need manual smoke testing.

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
