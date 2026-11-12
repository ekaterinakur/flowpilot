# FlowPilot — System Architecture

**Status:** Initial design  
**Last updated:** 2026-11-12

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
and synchronous persisted repository synchronization. Frontend connections, shared
contracts and workers remain planned.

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
│   └── contracts/           # Shared API contracts (planned)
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
IDs and soft removal timestamps. No queue, worker, webhook or frontend is introduced.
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

Planned:

- WorkflowsModule
- AgentsModule
- RepairsModule
- JobsModule

These modules will be introduced incrementally as features are implemented.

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
