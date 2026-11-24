-- Multiple SET NULL paths can update the delivery while a sibling reference is
-- still being cascaded. Validate the final graph at commit, keeping every FK intact.
ALTER TABLE "WebhookDelivery" ALTER CONSTRAINT "WebhookDelivery_installationId_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "WebhookDelivery" ALTER CONSTRAINT "WebhookDelivery_repositoryId_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "WebhookDelivery" ALTER CONSTRAINT "WebhookDelivery_workflowRunId_fkey" DEFERRABLE INITIALLY DEFERRED;
