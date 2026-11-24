-- CreateEnum
CREATE TYPE "WebhookDeliveryOutcome" AS ENUM ('RECEIVED', 'ACCEPTED', 'IGNORED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WebhookDeliveryReason" AS ENUM ('PING', 'UNSUPPORTED_EVENT', 'UNSUPPORTED_ACTION', 'UNSUPPORTED_CONCLUSION', 'UNKNOWN_INSTALLATION', 'INACTIVE_INSTALLATION', 'UNKNOWN_REPOSITORY', 'REMOVED_REPOSITORY', 'EVENT_EXPIRED', 'MALFORMED_PAYLOAD');

-- CreateEnum
CREATE TYPE "WorkflowCollectionStatus" AS ENUM ('PENDING', 'PROCESSING', 'RETRY_WAIT', 'COMPLETE', 'PARTIAL', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "WorkflowLogStatus" AS ENUM ('PENDING', 'READY', 'TRUNCATED', 'UNAVAILABLE', 'EXPIRED', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "OutboxState" AS ENUM ('PENDING', 'ENQUEUED', 'PROCESSING', 'SUCCEEDED', 'DEAD', 'CANCELED');

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" UUID NOT NULL,
    "githubDeliveryId" UUID NOT NULL,
    "event" VARCHAR(64) NOT NULL,
    "action" VARCHAR(64),
    "bodyDigest" CHAR(64) NOT NULL,
    "outcome" "WebhookDeliveryOutcome" NOT NULL,
    "reason" "WebhookDeliveryReason",
    "githubInstallationId" BIGINT,
    "githubRepositoryId" BIGINT,
    "installationId" UUID,
    "repositoryId" UUID,
    "workflowRunId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowRun" (
    "id" UUID NOT NULL,
    "repositoryId" UUID NOT NULL,
    "githubRunId" BIGINT NOT NULL,
    "githubWorkflowId" BIGINT NOT NULL,
    "runAttempt" INTEGER NOT NULL,
    "runNumber" INTEGER NOT NULL,
    "name" VARCHAR(512),
    "event" VARCHAR(64) NOT NULL,
    "branch" VARCHAR(255),
    "headSha" VARCHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "conclusion" VARCHAR(32) NOT NULL,
    "githubCreatedAt" TIMESTAMP(3) NOT NULL,
    "githubUpdatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "collectionStatus" "WorkflowCollectionStatus" NOT NULL DEFAULT 'PENDING',
    "collectionErrorCode" VARCHAR(64),
    "firstCollectedAt" TIMESTAMP(3),
    "logsExpireAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowJob" (
    "id" UUID NOT NULL,
    "workflowRunId" UUID NOT NULL,
    "githubJobId" BIGINT NOT NULL,
    "name" VARCHAR(512) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "conclusion" VARCHAR(32),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "steps" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowLog" (
    "id" UUID NOT NULL,
    "workflowJobId" UUID NOT NULL,
    "status" "WorkflowLogStatus" NOT NULL DEFAULT 'PENDING',
    "contentEncrypted" BYTEA,
    "retainedBytes" INTEGER NOT NULL DEFAULT 0,
    "contentDigest" CHAR(64),
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "sourceIncomplete" BOOLEAN NOT NULL DEFAULT false,
    "unavailableReason" VARCHAR(64),
    "collectedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboxMessage" (
    "id" UUID NOT NULL,
    "workflowRunId" UUID NOT NULL,
    "state" "OutboxState" NOT NULL DEFAULT 'PENDING',
    "generation" INTEGER NOT NULL DEFAULT 1,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" UUID,
    "leaseExpiresAt" TIMESTAMP(3),
    "firstAttemptAt" TIMESTAMP(3),
    "lastManualRetryAt" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(64),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebhookDelivery_githubDeliveryId_key" ON "WebhookDelivery"("githubDeliveryId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_receivedAt_id_idx" ON "WebhookDelivery"("receivedAt", "id");

-- CreateIndex
CREATE INDEX "WebhookDelivery_installationId_idx" ON "WebhookDelivery"("installationId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_repositoryId_idx" ON "WebhookDelivery"("repositoryId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_workflowRunId_idx" ON "WebhookDelivery"("workflowRunId");

-- CreateIndex
CREATE INDEX "WorkflowRun_repositoryId_createdAt_id_idx" ON "WorkflowRun"("repositoryId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "WorkflowRun_collectionStatus_id_idx" ON "WorkflowRun"("collectionStatus", "id");

-- CreateIndex
CREATE INDEX "WorkflowRun_createdAt_id_idx" ON "WorkflowRun"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowRun_repositoryId_githubRunId_runAttempt_key" ON "WorkflowRun"("repositoryId", "githubRunId", "runAttempt");

-- CreateIndex
CREATE INDEX "WorkflowJob_workflowRunId_conclusion_id_idx" ON "WorkflowJob"("workflowRunId", "conclusion", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowJob_workflowRunId_githubJobId_key" ON "WorkflowJob"("workflowRunId", "githubJobId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowLog_workflowJobId_key" ON "WorkflowLog"("workflowJobId");

-- CreateIndex
CREATE INDEX "WorkflowLog_status_expiresAt_id_idx" ON "WorkflowLog"("status", "expiresAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OutboxMessage_workflowRunId_key" ON "OutboxMessage"("workflowRunId");

-- CreateIndex
CREATE INDEX "OutboxMessage_state_availableAt_id_idx" ON "OutboxMessage"("state", "availableAt", "id");

-- CreateIndex
CREATE INDEX "OutboxMessage_state_leaseExpiresAt_idx" ON "OutboxMessage"("state", "leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "GitHubInstallation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowJob" ADD CONSTRAINT "WorkflowJob_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowLog" ADD CONSTRAINT "WorkflowLog_workflowJobId_fkey" FOREIGN KEY ("workflowJobId") REFERENCES "WorkflowJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboxMessage" ADD CONSTRAINT "OutboxMessage_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Evidence and queue invariants also apply to future non-webhook writers.
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_positive_identifiers_check"
  CHECK ("githubRunId" > 0 AND "githubWorkflowId" > 0 AND "runAttempt" > 0 AND "runNumber" > 0);
ALTER TABLE "WorkflowJob" ADD CONSTRAINT "WorkflowJob_positive_identifier_check" CHECK ("githubJobId" > 0);
ALTER TABLE "WorkflowLog" ADD CONSTRAINT "WorkflowLog_content_size_check"
  CHECK ("retainedBytes" BETWEEN 0 AND 524288 AND ("contentEncrypted" IS NULL OR octet_length("contentEncrypted") <= 524317));
ALTER TABLE "OutboxMessage" ADD CONSTRAINT "OutboxMessage_counters_check"
  CHECK ("generation" > 0 AND "attemptCount" >= 0 AND "failureCount" >= 0);
ALTER TABLE "OutboxMessage" ADD CONSTRAINT "OutboxMessage_lease_check"
  CHECK (("leaseToken" IS NULL) = ("leaseExpiresAt" IS NULL));

