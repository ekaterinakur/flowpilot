# FlowPilot — System Architecture

**Status:** Initial design  
**Last updated:** 2026-11-20

## 1. Overview

FlowPilot is an AI-powered platform for diagnosing failed GitHub Actions workflows and proposing human-approved repairs.

The system follows a modular monolith architecture with separate frontend, API, and background worker processes.

Currently implemented: the Next.js and NestJS starter applications, a shared pnpm
workspace and Prettier configuration, root development and verification commands, and
GitHub Actions CI. PostgreSQL/Prisma infrastructure, DatabaseModule, and HealthModule
are implemented. The API exposes `/api`, database-independent `/api/health`, and
database readiness at `/api/health/ready`. FP-003A adds the initial identity/GitHub
schema, meaningful migration, validated GitHub configuration and an injectable Octokit
adapter. FP-003B implements backend OAuth/session services, installation authorization,
and synchronous persisted repository synchronization. FP-003C implements the GitHub connection frontend and shared public DTOs.
FP-004A implements signed webhook intake and durable PostgreSQL delivery/run/outbox
acceptance; dispatchers, workers and workflow collection remain planned.

## 2. Technology Stack

| Layer                 | Technology                                      |
| --------------------- | ----------------------------------------------- |
| Frontend              | Next.js, React, TypeScript                      |
| Backend               | NestJS, TypeScript                              |
| Database              | PostgreSQL 17, Prisma 7 with foundation models  |
| Background processing | Redis, BullMQ (planned)                         |
| AI integration        | LLM provider with structured outputs (planned)  |
| CI/CD                 | GitHub Actions checks; Docker Compose databases |
| Package management    | pnpm workspaces                                 |

## 3. Repository Structure

```text
flowpilot/
├── apps/
│   ├── web/                 # Next.js frontend
│   └── api/                 # NestJS backend
├── packages/
│   └── contracts/           # Type-only public API contracts
├── docs/
│   ├── architecture.md
│   └── tasks/
├── AGENTS.md
├── package.json
└── pnpm-workspace.yaml
```

## 4. System Components

### Frontend

The Next.js application is responsible for:

- User-facing dashboards
- Repository and workflow selection
- Displaying failure diagnoses
- Reviewing proposed code changes
- Submitting repair approvals

### Backend API

The NestJS application is responsible for:

- Authentication and authorization
- GitHub integration and webhook handling
- Workflow and repository management
- Agent execution orchestration
- Repair approval and publication
- Database access

### Background Worker

The worker will execute asynchronous tasks such as:

- Retrieving workflow logs
- Analyzing failures using AI
- Preparing repair proposals
- Monitoring CI results

The worker will initially share NestJS domain modules with the API but run as a separate process.

## 5. Data Flow

1. GitHub sends a workflow event to the NestJS API.
2. The API verifies and persists the event.
3. A background job is scheduled.
4. The worker retrieves relevant workflow logs and repository context.
5. The AI agent generates a structured diagnosis.
6. The diagnosis is stored and displayed in Next.js.
7. If a repair is supported, the system prepares a proposed patch.
8. The user reviews and approves the proposal.
9. The backend publishes an approved repair through GitHub.
10. The system observes the resulting CI status.

## 6. Architectural Principles

- Prefer a modular monolith over microservices.
- Separate business logic from controllers and UI components.
- Use explicit, validated contracts between components.
- Keep PostgreSQL as the authoritative source for durable state.
- Design background operations to tolerate retries and duplicate events.
- Require human approval for repository modifications.
- Treat repository content and CI logs as untrusted input.
- Keep secrets and GitHub installation tokens server-side.
- Favor simple solutions over premature abstractions.

## 7. Backend Modules

Implemented:

- DatabaseModule: owns the typed database configuration and injectable PrismaService.
- HealthModule: queries connectivity through PrismaService and exposes readiness.
- GitHubApiModule: validated App credentials, Octokit App/user requests, PKCE code
  exchange, installation token caching and bounded paginated discovery. It has no
  controllers and is used by the identity and connection modules.
- IdentityModule: browser-bound PKCE OAuth, single-use persisted attempts, immutable
  GitHub user identities, personal workspaces, encrypted credentials, sessions and guards.
- GitHubConnectionModule: workspace ownership, fresh GitHub installation authorization,
  transactional repository snapshots and local disconnect.
- GitHubWebhookModule: route-specific raw-body parsing, verified and validated GitHub
  deliveries, and transactional acceptance of known repository failures.
- OutboxModule: database-only outbox insertion inside the acceptance transaction;
  queue publication and consumption are not implemented.

Within GitHubConnectionModule, GitHubConnectionService owns workspace checks and
persistence/synchronization; GitHubInstallationAuthorizationService owns fresh GitHub
identity and installation authority checks. Connection response contracts and pure
mappers stay in the GitHub module. Identity cookie helpers, token utilities and the
sanitizing exception filter have separate files; shared contracts live beside their
owning feature rather than in a global types directory.

Prisma and its generated ESM client remain inside `apps/api`. The pool has bounded
connection and query timeouts and disconnects through Nest lifecycle hooks. HTTP startup
continues during a database outage so liveness remains available; invalid environment
configuration fails startup. Readiness returns 503 during an outage and rechecks on
subsequent requests.

Local development uses a persistent PostgreSQL volume. Integration tests use a separate,
ephemeral instance with a strict loopback/database/user/port guard. Client generation is
an explicit setup/CI step. The first meaningful migration creates User, Workspace,
Session, OAuthAttempt, GitHubInstallation and Repository. A user owns at most one
workspace; an installation belongs to one workspace; repositories are unique within
their installation. Numeric GitHub IDs use PostgreSQL BIGINT and decimal strings at
the adapter boundary. FP-003B reuses these models without introducing a new migration.
OAuth state and browser nonces are random 256-bit values stored as SHA-256 hashes.
Valid attempts are atomically deleted before code exchange (including denial/failure).
Browser binding cookies are named per state so unrelated callbacks and out-of-order
responses cannot clear newer bindings. The controller clears only the consumed attempt's
cookie; a new start retires known older binding cookies. Session-bound callbacks must
consume the expected, unexpired previous session inside the replacement transaction.
Concurrent logout prevents replacement if it consumes that session first; an insert
failure rolls back the consumption.
PKCE verifiers and user access tokens use AES-256-GCM with record-bound authenticated
context and a stable environment-provided key. Session tokens are opaque, stored only
as SHA-256 hashes, and rotated after login. Session expiry is the earlier of seven days
and GitHub token expiry. Refresh tokens are not persisted; expiry requires another login.
HttpOnly/SameSite=Lax cookies become Secure with `__Host-` names in production.
Mutation guards require a fixed frontend Origin plus `X-FlowPilot-CSRF: 1`; CORS permits
only that credentialed origin. OAuth callbacks use state/browser binding and always
redirect successful login to the configured frontend URL. Production requires HTTPS
and a common frontend/API hostname. Health endpoints remain public and independent of
GitHub availability, but startup validates GitHub/identity configuration.

OAuth starts are limited synchronously before database work to ten per socket peer and
fifty per process per fixed minute. The process-local map is capped at 10,000 peers;
expired-bucket pruning is capped at 100 per request. Client-supplied forwarding headers
cannot reset quotas. Proxy deployments share the proxy's peer bucket and need trusted
client-aware edge limits; quotas reset on restart and are not shared between instances.
Accepted starts coalesce expired-attempt cleanup, at most once per minute per process.
Cleanup selects at most 100 IDs using the existing `expiresAt` index and deletes only
those IDs if still expired. There is no unbounded purge, new migration, timer or worker;
idle processes do no cleanup, and large backlogs drain across subsequent intervals.
Separate instances may duplicate batch selection, but cannot delete unexpired records.

Adapter errors distinguish user, App, installation and OAuth credentials internally.
Only a confirmed user-token 401 invalidates the FlowPilot session. App/installation
authentication failures return a sanitized 502, preserving the session; App token-mint
failures also preserve installation status. Rate limits, network failures and unrelated
errors do not invalidate sessions. Credential provenance is not added to public payloads.

The App requests Metadata read and Organization Members read. The organization-owner
verification endpoint accepts GitHub App user access tokens with Members read.
Linking verifies active/admin membership, matching account/user IDs, and user access
to that installation. The adapter supplies facts; it does not grant workspace access.
Local workspace ownership is enforced before external calls. Installation claims are
globally unique and cannot move across workspaces without disconnecting. Protected reads
and synchronization revalidate GitHub identity/access; revoked/suspended connections deny
repository access. Local disconnect deliberately requires only local authorization so it
works during GitHub outages and removes that installation's snapshots with cascading deletes.

Repository synchronization reserves `syncVersion` before fetching all pages and revalidates
authorization before publishing a single transaction. A conditional version update takes
the installation row lock before repository upserts/removals. Newer requests invalidate
older snapshots even when the newer request fails; the last successfully published
snapshot remains intact. Disconnect/reconnect changes the local UUID, preventing stale
work from recreating a disconnected installation. Renames/restoration use stable GitHub
IDs and soft removal timestamps. Repository synchronization remains synchronous;
FP-004A adds webhook persistence separately, without a queue or worker.
GitHub authorization and a database commit cannot be atomic across systems; the checks
minimize that race. Large synchronous snapshots and unused expired-session housekeeping are
explicit follow-ups; no scheduler or encryption-key ring is included in this checkpoint.

Octokit auth-app coerces installation IDs to Number, so token minting uses its JWT-signed
REST client with exact string IDs and a bounded in-memory cache. Explicit REST pagination
retains cancellation and propagates page errors. Requests time out after five seconds,
listings after thirty seconds, and partial results are never returned. Adapter failures
contain only safe codes and optional retry guidance; raw SDK diagnostics are not exposed.
The listing deadline includes token acquisition and refresh waits. Each caller can stop
waiting independently; shared token minting retains its own five-second HTTP timeout.
Runtime configuration, Prisma CLI configuration, and integration setup share root
environment loading from `src/common/config`. Fetch timeout handling and safe record
inspection live in `src/common/http` and `src/common/utils`; GitHub schemas, client
defaults, token caching and error mapping remain inside the GitHub module.
See README for registration, token handling, and checkpoint boundaries.

### API logging

The API uses Nest's built-in JSON ConsoleLogger and Node AsyncLocalStorage without
additional dependencies. `LOG_LEVEL` selects error, warn, info (default), or debug.
Each HTTP request receives a new server-generated `X-Request-ID`; client-provided IDs
are ignored. Correlation propagates through asynchronous GitHub calls and the header
is exposed to browser clients. Request completion logs include the matched route
template, method, status, outcome and duration; aborted responses are logged once.
Successful liveness/readiness probes are suppressed, while failed probes remain visible.

GitHub operations log fixed operation names, credential categories, sanitized error
codes and duration on failure; successful operations are debug-only. Existing five-second
request and thirty-second listing deadlines are unchanged. Unexpected protected-route
failures log only an allowlisted error type and request ID. Explicit log projections
exclude raw URLs, query parameters, request/response bodies, cookies, headers, user and
repository identifiers, tokens, keys, raw SDK errors and exception messages/stacks.
This is operational logging, not a durable audit trail. Logs go to stdout/stderr;
deployment log collection, retention and fleet-wide tracing remain deployment concerns.

### Webhook foundation (FP-004A)

`configureApp()` mounts a 1 MiB Express raw parser only at `/api/webhooks/github`, before
Nest's default JSON parsers. It rejects non-JSON/non-UTF-8 content types and compressed
bodies. Other endpoints retain normal JSON parsing. The public POST endpoint uses its
own HMAC boundary rather than browser session/CSRF guards. It verifies the exact Buffer
against `X-Hub-Signature-256` with HMAC-SHA256 and constant-time comparison, then decodes
UTF-8 JSON with Node 24's source-aware reviver to preserve large integer GitHub IDs.
`GITHUB_WEBHOOK_SECRET` is required, validated separately, and never logged. Parser and
application failures return fixed sanitized responses; raw bodies/errors are not logged.

Only completed `failure`/`timed_out` workflow attempts for locally active, connected,
nonremoved repositories create work. Signed ping/unsupported events and ineligible
resources retain ignored metadata. Malformed signed payloads retain only rejection
metadata/digest. Intake never calls GitHub or creates an installation/repository.
Top-level and run repository identities must match; fork head repositories are not
used as authorization. Events older than 30 days are ignored.

One READ COMMITTED transaction reserves the unique delivery ID using ON CONFLICT,
locks its delivery, then locks installation → repository before creating a unique
`(repositoryId, githubRunId, runAttempt)` and its unique outbox record. Delivery IDs
are normalized UUIDs; the body digest and event must match on reuse. Semantic duplicates
with different delivery IDs associate with existing work without changing collection
state. Only unknown-repository ignores can be reconsidered on explicit redelivery;
ignored records hold no local FKs, avoiding a delivery/installation lock cycle.

Disconnect uses an explicit installation lock before deleting. Repository/run/job/log
and outbox cascades remove work; accepted delivery records survive as tombstones with
nullable associations. Delivery FKs are DEFERRABLE INITIALLY DEFERRED to validate the
final graph after multiple SET NULL paths have completed. They still reject dangling
references at commit. A second additive migration establishes this constraint timing,
without rewriting or deleting foundation data. Ordinary and concurrent cascade tests
exercise PostgreSQL rather than mocked transactions.

The five new models are WebhookDelivery, WorkflowRun, WorkflowJob, WorkflowLog and
OutboxMessage. Only delivery, run and pending outbox rows are written by intake. Job/log
storage, collection/queue states, lease fields, retention indexes and per-log size
constraints are schema foundations, not implemented processing. No raw webhook bodies,
tokens or arbitrary payload JSON are persisted. Queue data, encryption, seven-day log
expiry, bounded 30-day delivery/90-day run cleanup and history endpoints belong to later
checkpoints. Prisma generation and migration deployment remain explicit setup steps.

HTTP acceptance is 202 only after commit; duplicates/ignores are 200; invalid input,
signature, conflicting delivery, oversize, unsupported content and database failures
return 400/401/409/413/415/503 respectively. A failed transaction is safe to redeliver.
Outbox rows remain PENDING; no Redis, dispatcher, worker, remote authorization refresh
or frontend is introduced here. Keep webhook activation deferred until FP-004C.

Planned:

- WorkflowsModule
- AgentsModule
- RepairsModule
- JobsModule

These modules will be introduced incrementally as features are implemented.

### GitHub connections frontend (FP-003C)

`/connections/github` uses a typed browser API client, feature hooks for session and
connection state, and focused installation/repository components. The root redirects
to this screen. Same-origin requests use HttpOnly cookies and the mutation CSRF header;
workspace IDs come only from the session. Local UI state stays in the feature; server
data uses a memory-only TanStack Query cache, with no browser token storage. A type-only contracts workspace contains
public DTOs shared by both apps, with no Prisma or backend runtime imports in web.

The GitHub feature separates `api/`, `components/`, `hooks/`, `mutations/`, `queries/`,
`server/`, and `__tests__/`. Connection and repository mutation option factories own
execution and cache updates; hooks retain React state, interaction guards and named actions.
The small logout mutation stays inside the session hook.
Browser journeys live in `apps/web/tests/e2e`; App Router pages and route handlers import
feature implementations directly. The web README documents the directory responsibilities.

The initial session is fetched directly from NestJS in a server-only component under
Suspense, forwarding only session cookies with no shared response caching. Anonymous
requests without session cookies need no API call; 401 renders sign-in and upstream
failures render sanitized retry feedback. A new query client per server render hydrates
only the public session DTO; the browser provider owns a separate cache. Session freshness
is 15 seconds and protected reads use 30 seconds. Query keys include user ID, workspace ID,
session expiry and installation ID where applicable. Only stale sessions refetch on focus;
automatic retries, reconnect refetches and other focus refetches are disabled.
Logout/expiry cancels reads and clears protected caches; mutation results check the current
session before publishing. Late synchronization checks that its installation still exists.
Installation listing remains client-side because it revalidates every installation against
GitHub; it does not block the initial session view. Repository loading stays on expansion,
and discovery/synchronization remain explicit. There is no persisted query cache or new
authentication provider. The `server-only` marker enforces the server import boundary.

Next.js rewrites `/api/:path*` to the server-only configured API origin. Specific OAuth
start/callback route handlers translate navigation failures into safe UI status messages
and forward every Set-Cookie header and successful backend redirect. OAuth code exchange,
state, browser binding, PKCE, ownership checks and session handling stay in NestJS.
The fixed callback and success URLs point at the frontend origin; query parameters
never establish a session or installation claim. Only the public App installation URL
is passed from server configuration to the client.

Repository listing returns `{ items, nextCursor }` with a validated limit (default 20,
maximum 100) and an opaque installation-bound cursor. Keyset filtering and stable local
UUID ordering use the existing `(installationId, removedAt, id)` index; reading one extra
row determines whether another page exists without a total-count query. Ownership and
fresh GitHub authorization still apply to every page. Cursors are navigation positions,
not authorization credentials or frozen snapshots; concurrent synchronization can change
membership between page requests. Repository names do not determine page ordering.
The UI uses 20-row server pages, Previous/Next cursor history, and query keys scoped by
session, installation, limit and cursor. Synchronization remains manual and guarded against
duplicate UI submissions. Success invalidates all cached pages, refreshes only the first
page and resets navigation; failure retains previous pages. Old in-flight results are
ignored when the session/installation view is replaced. Hiding a repository panel
preserves its in-flight sync guard. Logout/disconnect cancel and remove every cached page.

Vitest covers the API client and configuration. Playwright starts the real local Next
and Nest apps with isolated PostgreSQL and mocked GitHub only, exercising cookies,
OAuth redirects, CSRF and connection lifecycle. Browser fixtures enforce the same test
DB safety guard and delete only their generated user records. Live GitHub/organization
and production HTTPS cookie checks remain manual.

## 8. Architecture Decisions

| Decision                | Rationale                                             |
| ----------------------- | ----------------------------------------------------- |
| pnpm monorepo           | Shared tooling, dependency management, and contracts  |
| Modular NestJS monolith | Simple deployment and clear domain boundaries         |
| Separate worker process | Independent background processing and concurrency     |
| PostgreSQL              | Durable relational data and transactional consistency |
| Redis + BullMQ          | Asynchronous jobs and retry handling                  |
| Human-approved repairs  | Prevent unreviewed repository modifications           |

## 9. MVP Boundaries

The initial release focuses on GitHub Actions failures in Node.js projects.

Supported automatic repair categories will initially include:

- Incorrect working directories
- Incorrect package script commands
- Incompatible Node.js versions

Other failure categories may receive diagnoses without automatic repair proposals.

The MVP excludes automatic merging, arbitrary code execution inside FlowPilot, and support for additional CI providers.
