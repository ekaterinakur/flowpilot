# FP-003: GitHub App Integration

**Status:** FP-003A/B backend and FP-003C frontend implemented; FP-003C awaiting review

**Priority:** High  
**Branch:** `feat/fp-003-github-integration`

## Objective

Integrate FlowPilot with GitHub using a GitHub App, enabling authorized users to connect installations, discover repositories, and synchronize repository metadata into PostgreSQL.

## Checkpoints

- **FP-003A:** Initial persistence/migration, validated GitHub App configuration,
  Octokit adapter and isolated tests. No HTTP routes or frontend integration. Session
  and OAuth-attempt models are storage only; no session lifecycle is implemented.
- **FP-003B:** OAuth/session services and controllers, installation authorization/linking,
  and transactional repository synchronization (moved into this checkpoint by request).
- **FP-003C:** GitHub connections frontend, same-origin proxy, shared public DTOs and browser tests.

Stop for review after FP-003C. Members read plus a GitHub App user token supports
the organization-membership endpoint; FP-003B enforces active/admin and matching IDs.
App installation access alone does not establish ownership. A live GitHub App smoke test remains outside automated verification.

### FP-003A verification

Verified using Node.js 24.22.0: Prisma Client generation, root formatting, lint,
type-check, unit/HTTP tests, real PostgreSQL integration tests and both production
builds. The meaningful migration was deployed and redeployed on the guarded test
database without resetting any database. GitHub API tests use real Octokit clients
with a mocked HTTP transport; no live GitHub App credentials were used. Hosted CI has
not been triggered.

## Functional requirements

### GitHub App

- Support GitHub App credentials through validated environment configuration.
- Authenticate server-to-server using installation access tokens.
- Never expose GitHub App private keys or installation tokens to the frontend.
- Use least-privilege GitHub App permissions.
- Handle expired tokens, revoked installations, API failures, and rate limits.

### Identity and authorization

- Define how FlowPilot identifies the current user.
- Establish a secure flow for connecting a GitHub App installation to that user's workspace.
- Prevent users from claiming installations they do not control.
- Enforce authorization on repository and installation endpoints.
- Use secure server-side session handling where necessary.

### Repository discovery

- Retrieve repositories accessible to an authorized installation.
- Support pagination.
- Store GitHub repository identifiers, owner, name, full name, default branch, and installation association.
- Synchronize repository metadata without creating duplicates.
- Handle repository removal or loss of installation access.

### Persistence

- Introduce the minimum Prisma models needed for identity, installation ownership, and repositories.
- Generate a meaningful Prisma migration.
- Use GitHub IDs safely, accounting for large numeric identifiers.
- Keep database implementation inside `apps/api`.

### API

- Expose authenticated endpoints for connected installations and repositories.
- Validate inputs and outputs.
- Return consistent error responses.
- Do not expose credentials or internal Prisma entities.

### Testing

- Unit-test GitHub API integration using mocks.
- Test installation ownership and cross-user authorization.
- Test repository synchronization and idempotency.
- Test pagination, revoked access, and GitHub API failures.
- Add database integration tests for the new models.

### Documentation

- Document GitHub App setup for local development.
- Document required permissions and environment variables.
- Update `docs/architecture.md` after implementation.
- Document the connection and synchronization lifecycle.

## Constraints

- Follow the existing NestJS modular monolith architecture.
- Keep GitHub API interactions behind a dedicated adapter or service.
- Do not add Redis or BullMQ yet.
- Do not implement workflow log ingestion or AI agents.
- Do not implement automatic code modifications.
- Do not commit private keys, tokens, or credentials.
- Do not commit or push without explicit approval.

### FP-003B verification

Verified with Node.js 24.22.0: root formatting, lint, type checking, unit/HTTP tests,
real isolated PostgreSQL integration tests and both production builds. Authentication
tests exercise actual Nest HTTP routes and Prisma persistence. GitHub calls are mocked;
one synchronization test composes the real Octokit paginator with the persistence service.
Tests cover replay/denial/expiry, session rotation/logout, CSRF, ownership and cross-workspace
denial, renamed/removed/restored repositories, partial pages, SQL rollback and concurrent
sync/disconnect/reconnect. No new migration or dependency is needed. No live GitHub App
or hosted CI run has been performed. Frontend verification is recorded separately below.

## Acceptance criteria (backend verified with mocked GitHub transport)

FP-003B review corrections preserve the backend endpoint/payload contracts. Session
replacement consumes the expected, unexpired previous session transactionally, with
rollback on insert failure. Adapter error provenance restricts session invalidation to
confirmed user-token rejection; App/installation authentication errors now return 502.
OAuth starts have process-local per-peer/global limits and coalesced, indexed cleanup
of at most 100 expired attempts per minute. Binding cookies are isolated per attempt,
cleared only after matching-state consumption, and cannot interfere across late responses.
The cookie-name correction requires restarting any already pending legacy login flow.

Regressions cover logout/expiry during code exchange, replacement-insert rollback,
App/user/installation/OAuth error categories, network/rate-limit preservation, concurrent
initiation and 429 behavior, bounded cleanup, stale/malformed/replayed callbacks, valid
denial/failure, and an older valid callback finishing after a newer login starts.
Process-local quota resets, shared proxy-peer buckets, idle cleanup, fleet-wide limits,
and expired-session housekeeping remain documented deployment limitations. No dependency,
migration, frontend, queue or worker was added by these corrections.

- [x] GitHub App configuration is validated.
- [x] GitHub App authentication/installation access is covered using real Octokit and mocked HTTP.
- [x] A user cannot access another user's installation.
- [x] Installation ownership is verified before linking.
- [x] Repositories are synchronized into PostgreSQL.
- [x] Repeated synchronization does not create duplicates.
- [x] Repository removal and revoked access are handled.
- [x] GitHub API failures produce controlled errors.
- [x] Required unit and integration tests pass.
- [x] Lint, type-check, build, and formatting checks pass.
- [x] Local setup instructions are documented.
- [ ] Live GitHub App and production-cookie smoke test.
- [x] FP-003C frontend connection screen.

## FP-003C scope and verification

Implemented `/connections/github`, typed same-origin API integration, OAuth navigation/error
bridging, sign-in/logout/expiry, installation discovery/connection/status/disconnect, manual
repository synchronization and accessible server cursor pagination. Backend authentication and
authorization behavior is unchanged. Public response types now live in a type-only contracts
workspace. NextAuth, queues, workers, workflow ingestion and AI are not included.

The repository endpoint returns `{ items, nextCursor }`, accepting an optional cursor and a
validated limit (default 20, maximum 100). Previous/Next navigation uses server pages and
resets after successful synchronization. Existing authorization checks and atomic full
GitHub snapshot synchronization are preserved. Installation creation
opens GitHub and requires explicit discovery/connection afterward. The root example environment
now points the fixed OAuth callback and frontend URL at the Next.js origin.

Unit coverage includes all required HTTP errors, CSRF request headers, exact paths/payloads,
configuration, cookie forwarding and sanitized OAuth failures. Browser coverage uses the real
Next/Nest/PostgreSQL stack with mocked GitHub transport. Live GitHub user consent, installation
changes, organization-owner policy/SAML and production Secure cookies require manual verification;
no live GitHub mutations or hosted CI run is claimed. The local `.env` must provide a stable
`TOKEN_ENCRYPTION_KEY_BASE64` before real sign-in; tests use an ephemeral fixture key.

Verified on 2026-11-13 with Node.js 24.22.0:

- `pnpm format`, `pnpm format:check`, `pnpm lint`, and `pnpm typecheck` passed.
- `pnpm test` passed twice: 161 API unit tests, 5 API HTTP tests, and 20 frontend unit tests per run.
- `pnpm test:integration` passed all 89 real PostgreSQL integration tests.
- `pnpm --filter web test:e2e` passed all 13 Chrome tests, including the real
  Next/Nest/PostgreSQL cookie, OAuth, CSRF and connection lifecycle with mocked GitHub.
- `pnpm build` passed for both applications. Desktop/mobile screenshots were inspected;
  generated browser reports and screenshots are ignored.

CI now installs Chromium and runs the browser suite. Hosted CI was not triggered.

Cursor pagination follow-up verified on 2026-11-17: formatting, lint, type checking,
43 frontend unit tests, 161 API unit tests, 5 API HTTP tests, 93 isolated PostgreSQL
integration tests, 19 browser tests and both production builds passed. Earlier integration
runs had database/timing failures; the final standalone run passed without weakening checks.
Next.js interrupted the first browser/build runs with its existing security upgrade notice;
both passed on retry. No migration or dependency was added. Live GitHub remains untested.
