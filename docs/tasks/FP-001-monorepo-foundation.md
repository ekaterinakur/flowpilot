# FP-001: Monorepo Foundation

**Status:** Completed  
**Priority:** High  
**Branch:** `feat/fp-001-monorepo-foundation`

## Objective

Establish a consistent, reproducible monorepo foundation for FlowPilot.

## Requirements

- Consolidate pnpm workspace configuration and lockfiles.
- Standardize root development, build, lint, test, and type-check scripts.
- Fix the NestJS health endpoint end-to-end test.
- Add GitHub Actions CI for prettier, linting, type checking, tests, and builds.
- Document local setup and verification instructions.

## Constraints

- Keep the existing Next.js and NestJS applications.
- Do not introduce Turborepo or Nx.
- Do not add PostgreSQL, Redis, Prisma, or AI dependencies.
- Do not modify unrelated application functionality.
- Do not commit or push without explicit approval.

## Acceptance criteria

- [ ] One authoritative pnpm workspace and lockfile.
- [ ] `pnpm dev` starts both applications.
- [ ] `pnpm lint` passes.
- [ ] `pnpm typecheck` checks both applications and passes.
- [ ] `pnpm test` runs the required tests and passes.
- [ ] `pnpm build` passes.
- [ ] GitHub Actions CI runs the required checks.
- [ ] README contains setup instructions.

## Verification

Run the checks, inspect the changes, and document any remaining limitations.
