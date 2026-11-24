# FP-004: GitHub Actions Workflow Failure Ingestion

**Status:** FP-004A implemented and verified; awaiting review  
**Priority:** High  
**Branch:** `feat/fp-004-workflow-ingestion`

## Objective

Automatically detect failed GitHub Actions workflow runs from authorized GitHub App installations, process events reliably, retrieve failed job information and logs, and persist structured failure data for later AI diagnosis.

## Checkpoints

- **FP-004A — Webhook Foundation:** raw-body HMAC verification, lossless ID parsing,
  local connection checks, transactional delivery/run/outbox acceptance and the five
  additive persistence models. No queue, worker, remote collection, log encryption or UI.
- **FP-004B — Background Processing:** Redis/BullMQ, separate worker, durable outbox
  dispatch, recovery, retries, dead-letter state and bounded housekeeping. Planned.
- **FP-004C — Workflow and Log Collection:** Actions-read permission approval, fresh
  installation/repository authorization, attempt-specific jobs and bounded encrypted
  logs retained seven days, protected history/detail/log APIs and collection retry. Planned.
- **FP-004D — Failure History UI:** history/detail/log frontend and explicit collection
  retry interactions. Planned.

FP-004A accepts completed failures and timeouts. It records unknown/inactive/removed
resources as ignored and never creates repository connections from payloads. A signed
unknown-repository delivery can be explicitly redelivered after synchronization.
Delivery ID and run-attempt constraints prevent duplicate work. Local disconnect
serializes on the installation row and cascades evidence while preserving delivery
tombstones. Delivery foreign keys are deferred until commit to make their multiple
SET NULL paths safe; they remain enforced. Two additive migrations implement the new
schema and this constraint correction without resetting existing data.

The webhook secret is mandatory at API startup. GitHub settings/subscriptions remain
unchanged, and activation must wait until collection is operational in FP-004C.
Live GitHub ingestion and later-checkpoint acceptance criteria remain unverified.

### FP-004A verification

Verified with Node.js 24.22.0: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
`pnpm test`, `pnpm test:integration` and `pnpm build`. The suites pass 203 API unit,
43 frontend unit, 28 HTTP and 114 real PostgreSQL integration tests. Both NestJS and
Next.js production builds pass. The migration upgrade test applies the original
FP-003 schema, populates all six foundation tables, applies both FP-004A migrations,
and checks unchanged data inside a test-owned schema rolled back afterward.

Regression tests exercise HMAC ordering, exact bytes/Unicode, body limits and content
rejection, ID precision, signed malformed input, semantic/delivery deduplication,
rollback, unknown/inactive/removed resources, both disconnect race orderings and
deferred-FK enforcement. Existing OAuth, health and repository suites remain passing.
New migrations were deployed only to the guarded test database. No local development
database reset, GitHub API call, App-setting change, Redis, worker or frontend feature
was introduced. Live GitHub and browser ingestion journeys await later checkpoints.

### FP-004A file inventory

Created or modified files (generated Prisma Client files remain ignored):

```text
.env.example
README.md
apps/api/package.json
apps/api/prisma/migrations/20261120000000_workflow_ingestion/migration.sql
apps/api/prisma/migrations/20261120000001_webhook_cascade_constraints/migration.sql
apps/api/prisma/schema.prisma
apps/api/src/app.module.ts
apps/api/src/common/http/parse-json.spec.ts
apps/api/src/common/http/parse-json.ts
apps/api/src/configure-app.ts
apps/api/src/github/github-connection.service.ts
apps/api/src/github/webhooks/github-webhook-error.filter.ts
apps/api/src/github/webhooks/github-webhook-signature.util.spec.ts
apps/api/src/github/webhooks/github-webhook-signature.util.ts
apps/api/src/github/webhooks/github-webhook.config.spec.ts
apps/api/src/github/webhooks/github-webhook.config.ts
apps/api/src/github/webhooks/github-webhook.controller.ts
apps/api/src/github/webhooks/github-webhook.middleware.ts
apps/api/src/github/webhooks/github-webhook.module.ts
apps/api/src/github/webhooks/github-webhook.parser.spec.ts
apps/api/src/github/webhooks/github-webhook.parser.ts
apps/api/src/github/webhooks/github-webhook.schemas.ts
apps/api/src/github/webhooks/github-webhook.service.ts
apps/api/src/github/webhooks/github-webhook.types.ts
apps/api/src/outbox/outbox.module.ts
apps/api/src/outbox/outbox.service.ts
apps/api/test/app.e2e-spec.ts
apps/api/test/database.integration-spec.ts
apps/api/test/frontend-server.ts
apps/api/test/github-connection.integration-spec.ts
apps/api/test/github-webhook.e2e-spec.ts
apps/api/test/github-webhook.integration-spec.ts
apps/api/test/identity.integration-spec.ts
apps/api/test/workflow-persistence.integration-spec.ts
apps/api/test/workflow.fixture.ts
docs/architecture.md
docs/tasks/FP-004-workflow-ingestion.md
pnpm-lock.yaml
```

## Functional requirements

### 1. Webhook ingestion

- Expose a public GitHub webhook endpoint.
- Verify GitHub's `X-Hub-Signature-256` using the raw request body and configured webhook secret.
- Reject invalid signatures before parsing or processing events.
- Validate supported event types, actions, and payload structure.
- Support `workflow_run` events, initially focusing on completed runs with failure conclusions.
- Deduplicate deliveries using GitHub's delivery identifier.
- Associate events with known installations and repositories.
- Never trust installation or repository IDs without checking local authorization and active connection status.
- Return successful responses quickly without fetching workflow logs synchronously.
- Do not expose webhook secrets or payload credentials in errors or logs.

### 2. Persistence

Introduce the minimum models needed for:

- `WebhookDelivery`
- `WorkflowRun`
- `WorkflowJob`
- `WorkflowLog` or an equivalent bounded log-storage representation
- `OutboxMessage` for durable dispatch

Use unique GitHub identifiers and appropriate indexes.

Preserve relationships to existing installations and repositories.

Do not reset existing database data.

### 3. Background processing

- Add Redis to local Docker Compose infrastructure.
- Introduce BullMQ for asynchronous processing.
- Run workers separately from the NestJS HTTP server.
- Use a PostgreSQL transactional outbox or an equivalently reliable handoff mechanism.
- Ensure accepted events cannot be silently lost between PostgreSQL persistence and queue publication.
- Implement idempotent processing and bounded retries.
- Support recovery after API, Redis, or worker restarts.
- Track processing state and failures.
- Do not introduce microservices.

### 4. Workflow collection

- Retrieve workflow-run details and associated jobs using GitHub installation authentication.
- Retrieve logs for failed jobs.
- Handle pagination, rate limits, missing permissions, expired tokens, and unavailable logs.
- Store bounded log content and relevant metadata.
- Preserve raw failure evidence for future AI analysis while avoiding unnecessary sensitive-data retention.
- Do not store GitHub access tokens or secrets in logs.
- Handle duplicate and out-of-order webhook events safely.

### 5. API

Expose authenticated endpoints for:

- Listing workflow runs belonging to a connected repository.
- Viewing workflow-run details.
- Viewing failed jobs and collection status.
- Viewing bounded diagnostic log content.

Enforce workspace ownership and existing GitHub authorization policies.

Use shared DTO contracts where appropriate.

### 6. Frontend

- Add a failure-history view for connected repositories.
- Show workflow name, run status, conclusion, branch, commit, and timestamps.
- Show failed jobs and relevant diagnostic logs.
- Display ingestion and processing status.
- Support loading, empty, error, and retry states.

### 7. Testing

- Valid and invalid webhook signatures.
- Unsupported events and malformed payloads.
- Duplicate deliveries.
- Disconnected or unauthorized installations.
- Out-of-order workflow events.
- Database transaction failures.
- Redis unavailability and outbox recovery.
- Worker retries and idempotency.
- Workflow job pagination and log retrieval failures.
- Cross-workspace access denial.
- End-to-end failure ingestion using a controlled test repository.

## Constraints

- Follow the existing modular monolith.
- Preserve FP-003 authentication and authorization behavior.
- Use existing Prisma and Octokit infrastructure.
- Do not implement AI diagnosis or automatic repairs.
- Avoid unrestricted log retention.
- Do not commit credentials or webhook secrets.
- Do not commit or push without approval.

## Acceptance criteria

- [x] Signed GitHub webhook events are verified securely.
- [x] Duplicate webhook deliveries do not create duplicate work.
- [x] Failed workflow runs are persisted correctly.
- [ ] Accepted events survive Redis and worker outages.
- [ ] Failed jobs and bounded logs are collected.
- [ ] Worker retries do not duplicate stored results.
- [ ] Cross-workspace access is denied.
- [ ] Failure history is visible in the frontend.
- [x] Database migrations preserve existing data.
- [ ] Unit, integration, browser, and production-build checks pass.
- [ ] A real failed GitHub Actions run is successfully ingested.
