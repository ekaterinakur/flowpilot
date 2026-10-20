# FlowPilot

FlowPilot is a platform for diagnosing failed GitHub Actions workflows and proposing
human-approved repairs. The repository currently contains Next.js and NestJS starter
applications and shared development tooling. GitHub integration, persistence, background
jobs, and AI execution are planned; they are not implemented yet.

## Prerequisites

- Node.js 24.15.0 or a newer Node.js 24 release. `.nvmrc` selects Node.js 24.
- pnpm 10.34.7, pinned by the root `packageManager` field.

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
pnpm install --frozen-lockfile
pnpm dev
```

- Frontend: <http://localhost:3000>
- API: <http://localhost:3001/api>
- API health: <http://localhost:3001/api/health>

Both applications run in watch mode. Stop them with Ctrl+C. The API port defaults to
3001 and can be changed using `PORT`. Neither application currently requires an `.env`
file, database, Redis server, or external credentials.

## Workspace structure

- `apps/web`: Next.js App Router frontend.
- `apps/api`: NestJS API and its unit/end-to-end tests.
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
pnpm build
```

GitHub Actions runs these same commands on pushes and pull requests after installing
with `--frozen-lockfile` using the Node.js version selected by `.nvmrc`.

| Command             | Scope                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm dev`          | Starts both applications concurrently.                                                    |
| `pnpm build`        | Builds both applications for production.                                                  |
| `pnpm lint`         | Runs frontend ESLint and API Oxlint.                                                      |
| `pnpm typecheck`    | Generates Next.js route types, then checks both applications with TypeScript.             |
| `pnpm test`         | Runs API unit tests followed by API end-to-end tests. The frontend has no test suite yet. |
| `pnpm format`       | Formats supported repository files using the root Prettier configuration.                 |
| `pnpm format:check` | Checks repository formatting without changing files.                                      |

API end-to-end tests use the same global-prefix configuration as the running API and
verify `/api`, `/api/health`, and rejection of the unprefixed `/health` route. They bind
temporary local HTTP ports, so the test environment must allow local listening sockets.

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
