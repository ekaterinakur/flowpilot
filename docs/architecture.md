# FlowPilot — System Architecture

**Status:** Initial design  
**Last updated:** 2026-10-20

## 1. Overview

FlowPilot is an AI-powered platform for diagnosing failed GitHub Actions workflows and proposing human-approved repairs.

The system follows a modular monolith architecture with separate frontend, API, and background worker processes.

Currently implemented: the Next.js and NestJS starter applications, a shared pnpm
workspace and Prettier configuration, root development and verification commands, and
GitHub Actions CI. The API exposes `/api` and `/api/health`. Authentication, GitHub
integration, shared contracts, persistence, and the worker described below are planned.

## 2. Technology Stack

| Layer                 | Technology                                     |
| --------------------- | ---------------------------------------------- |
| Frontend              | Next.js, React, TypeScript                     |
| Backend               | NestJS, TypeScript                             |
| Database              | PostgreSQL, Prisma (planned)                   |
| Background processing | Redis, BullMQ (planned)                        |
| AI integration        | LLM provider with structured outputs (planned) |
| CI/CD                 | GitHub Actions checks; Docker (planned)        |
| Package management    | pnpm workspaces                                |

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

## 7. Planned Backend Modules

- IdentityModule
- GitHubModule
- WorkflowsModule
- AgentsModule
- RepairsModule
- JobsModule
- DatabaseModule
- HealthModule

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
