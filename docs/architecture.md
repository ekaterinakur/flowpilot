# FlowPilot — System Architecture

**Status:** Initial design  
**Last updated:** 2026-10-28

## 1. Overview

FlowPilot is an AI-powered platform for diagnosing failed GitHub Actions workflows and proposing human-approved repairs.

The system follows a modular monolith architecture with separate frontend, API, and background worker processes.

Currently implemented: the Next.js and NestJS starter applications, a shared pnpm
workspace and Prettier configuration, root development and verification commands, and
GitHub Actions CI. PostgreSQL/Prisma infrastructure, DatabaseModule, and HealthModule
are implemented. The API exposes `/api`, database-independent `/api/health`, and
database readiness at `/api/health/ready`. FP-003A adds the initial identity/GitHub
schema, meaningful migration, validated GitHub configuration and an injectable Octokit
adapter. Authentication flows, session services, installation linking, persisted
repository synchronization, frontend connections, shared contracts and workers remain
planned.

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
  controllers and is deliberately not wired into AppModule until the identity checkpoint.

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
the adapter boundary. Sessions and OAuth attempts are storage models only in FP-003A;
no session management, hashing, encryption or authorization service exists yet.

The App requests Metadata read and Organization Members read. The organization-owner
verification endpoint accepts GitHub App user access tokens with Members read. Future
linking must verify active/admin membership, matching account/user IDs, and user access
to that installation. The adapter supplies facts; it does not grant workspace access.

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

- IdentityModule
- GitHubModule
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
