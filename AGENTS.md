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

## Code organization

- Keep code inside the feature or module that owns it. Inspect existing abstractions before adding
  another implementation.
- Put request and response validation schemas in feature-specific `*.schemas.ts` files. Derive
  TypeScript types from those schemas when they describe the same contract. Environment validation
  may remain beside its loader in `*.config.ts`.
- Put contracts shared across services, controllers, or guards in feature-specific `*.types.ts`
  files. Use named types for meaningful contracts instead of inline object types or types derived
  from another service's method signature. Use `import type` for type-only dependencies.
- Keep small implementation-only types and helpers beside their sole owner. Do not create a file
  for every type, function, or constant.
- Keep services cohesive. Extract a dedicated injectable service when authorization, persistence,
  or orchestration forms a distinct responsibility; do not split solely because of file length.
  Preserve transaction boundaries, authorization order, and concurrency protections when refactoring.
- Keep substantial or repeated response/persistence mapping in feature-specific `*.mapper.ts` files.
  Return explicit public projections rather than exposing raw database entities.
- Separate HTTP concerns such as cookies and exception filters from domain services. Keep pure
  utility functions separate from injectable services when they have independent consumers.
- Promote helpers to `common` only when they are domain-independent and have demonstrated reuse.
  Do not move feature-specific types, schemas, or business rules into generic utilities or global
  types directories.
- Keep fixed protocol constants near their owner. Extract shared constants within the feature
  when needed; use environment configuration only for values that vary by deployment.
- Prefer direct imports. Avoid circular dependencies, duplicate contract definitions, forwarding
  wrappers, and barrel files added solely to hide file organization.

## Logging

- Use Nest's `Logger` with the existing JSON logger configuration for backend application logs.
  Avoid ad hoc `console.*` calls or additional logging dependencies without a concrete need.
- Emit structured events with stable event and operation names, durations, and sanitized error
  codes. Include the existing `requestContext` request ID when available; preserve the
  server-generated `X-Request-ID` response header and use route templates instead of raw URLs.
- Log explicit safe fields. Never spread request, response, database, or SDK error objects into
  logs. Never log credentials, tokens, keys, cookies, authorization headers, request bodies,
  query strings, OAuth codes/state/verifiers, or unsanitized error messages and stacks.
- Use debug for successful upstream operations, info for routine completed requests, warn for
  expected denials, rate limits, and aborted requests, and error for timeouts, unavailable
  dependencies, and unexpected failures. Suppress successful health probes while retaining failures.
- Keep request summaries at the existing HTTP boundary and upstream diagnostics in their adapters.
  Avoid duplicate failure events across layers; retain distinct events that aid diagnosis.
- When changing logging paths, test request correlation, error classification, and exclusion of
  sensitive data. Keep public error responses sanitized independently of operational logs.
- Follow the API logging guidance in `README.md` and `docs/architecture.md`. Log collection,
  retention, and external transports belong to deployment configuration.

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
