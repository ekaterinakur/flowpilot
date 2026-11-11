# FP-003: GitHub App Integration

**Status:** FP-003A implemented and locally verified; awaiting checkpoint review

**Priority:** High  
**Branch:** `feat/fp-003-github-integration`

## Objective

Integrate FlowPilot with GitHub using a GitHub App, enabling authorized users to connect installations, discover repositories, and synchronize repository metadata into PostgreSQL.

## Checkpoints

- **FP-003A:** Initial persistence/migration, validated GitHub App configuration,
  Octokit adapter and isolated tests. No HTTP routes or frontend integration. Session
  and OAuth-attempt models are storage only; no session lifecycle is implemented.
- **FP-003B:** OAuth/session services and controllers, authorization and installation linking.
- **FP-003C:** Persisted repository synchronization and minimal frontend connection screen.

Stop for review after FP-003A. The full-task acceptance criteria below remain pending
until all checkpoints are complete. Members read plus a GitHub App user token supports
the proposed organization-membership endpoint; active/admin and matching IDs must be
enforced by FP-003B. App installation access alone does not establish ownership.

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

## Acceptance criteria

- [ ] GitHub App configuration is validated.
- [ ] GitHub App can authenticate and access authorized installations.
- [ ] A user cannot access another user's installation.
- [ ] Installation ownership is verified before linking.
- [ ] Repositories are synchronized into PostgreSQL.
- [ ] Repeated synchronization does not create duplicates.
- [ ] Repository removal and revoked access are handled.
- [ ] GitHub API failures produce controlled errors.
- [ ] Required unit and integration tests pass.
- [ ] Lint, type-check, build, and formatting checks pass.
- [ ] Local setup instructions are documented.
