# FlowPilot — Agent Instructions

## Project overview

FlowPilot is an AI-powered platform for diagnosing and repairing failed CI workflows.

## Tech stack

- Monorepo: pnpm workspaces
- Frontend: Next.js, TypeScript, App Router
- Backend: NestJS, TypeScript
- Database: PostgreSQL with Prisma (planned)
- Queue: Redis with BullMQ (planned)
- CI/CD: GitHub Actions (planned)

## Repository structure

- `apps/web` — Next.js frontend
- `apps/api` — NestJS backend
- `packages` — Shared packages

## Architecture rules

1. Use TypeScript with strict type checking.
2. Keep business logic out of controllers and UI components.
3. Use dependency injection for backend services.
4. Keep API contracts explicit and validated.
5. Do not introduce new dependencies without explaining why.
6. Prefer simple solutions over premature abstractions.
7. Never expose secrets or credentials.
8. Do not modify unrelated files.

## Documentation

- Read `docs/architecture.md` before making architectural changes.
- Read the relevant task specification before implementation.
- Update architecture documentation when architectural decisions change.
- Do not duplicate documentation unnecessarily.
- Clearly distinguish implemented functionality from planned functionality.

## Code formatting

- Follow the root Prettier configuration.
- Run `pnpm format:check` after making changes.
- Format only files relevant to the task.
- Avoid unrelated formatting changes.

## Agent workflow

For every implementation task:

1. Inspect the relevant existing code.
2. Explain the proposed approach before implementation.
3. Identify files that need to change.
4. Implement the smallest complete solution.
5. Add or update relevant tests.
6. Run available lint, type checks, and tests.
7. Summarize changes and any remaining risks.

## Safety rules

- Do not run destructive commands without approval.
- Do not modify production infrastructure without approval.
- Do not commit or push changes unless explicitly requested.
- Do not bypass failing tests to make CI pass.
- Do not place API keys or secrets in source code.
