import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { GitHubInstallation, Prisma } from '../../generated/prisma/client.js';
import { OutboxService } from '../../outbox/outbox.service.js';
import { GITHUB_WEBHOOK_CONFIG, type GitHubWebhookConfig } from './github-webhook.config.js';
import { parseGitHubWebhook } from './github-webhook.parser.js';
import { webhookHeadersSchema, type WebhookHeaders } from './github-webhook.schemas.js';
import { verifyGitHubSignature } from './github-webhook-signature.util.js';
import type {
  ParsedWebhook,
  WebhookReceipt,
  LockedWebhookDelivery,
  LockedWebhookRepository,
} from './github-webhook.types.js';

@Injectable()
export class GitHubWebhookService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(GITHUB_WEBHOOK_CONFIG) private readonly config: GitHubWebhookConfig,
  ) {}

  async receive(headers: Record<string, unknown>, body: Buffer): Promise<WebhookReceipt> {
    // Nothing, including JSON/header validation or persistence, precedes the HMAC check.
    if (!verifyGitHubSignature(body, headers['x-hub-signature-256'], this.config.secret))
      throw new UnauthorizedException();
    const metadata = webhookHeadersSchema.safeParse(headers);
    if (!metadata.success) throw new BadRequestException();
    const parsed = parseGitHubWebhook(metadata.data['x-github-event'], body);
    const digest = createHash('sha256').update(body).digest('hex');
    const receipt = await this.prisma.$transaction(
      (tx) => this.accept(tx, metadata.data, digest, parsed),
      { maxWait: 2_000, timeout: 5_000 },
    );
    // Malformed signed payloads retain a digest-only rejection record, then return 400.
    if (receipt.statusCode === 400) throw new BadRequestException();
    return receipt;
  }

  private async accept(
    tx: Prisma.TransactionClient,
    headers: WebhookHeaders,
    bodyDigest: string,
    parsed: ParsedWebhook,
  ): Promise<WebhookReceipt> {
    const githubDeliveryId = headers['x-github-delivery'];
    const event = headers['x-github-event'];
    // ON CONFLICT does not abort the transaction; a concurrent committed reservation
    // becomes visible to the following READ COMMITTED statement.
    const reserved = await tx.webhookDelivery.createMany({
      data: { githubDeliveryId, event, bodyDigest, outcome: 'RECEIVED' },
      skipDuplicates: true,
    });
    const [delivery] = await tx.$queryRaw<
      LockedWebhookDelivery[]
    >`SELECT "id", "event", "bodyDigest", "outcome", "reason" FROM "WebhookDelivery"
      WHERE "githubDeliveryId" = ${githubDeliveryId}::uuid FOR UPDATE`;
    if (!delivery) throw new Error('Webhook reservation unavailable.');
    if (delivery.bodyDigest !== bodyDigest || delivery.event !== event)
      throw new ConflictException();
    if (reserved.count === 0) {
      if (delivery.outcome === 'REJECTED') return { statusCode: 400, status: 'rejected' };
      // Only unknown-repository ignores can be reconsidered by an explicit redelivery.
      // Ignored rows never hold local FKs, so taking this lock before the installation
      // cannot deadlock with a disconnect's cascading FK updates.
      if (delivery.outcome !== 'IGNORED' || delivery.reason !== 'UNKNOWN_REPOSITORY')
        return {
          statusCode: 200,
          status: delivery.outcome === 'ACCEPTED' ? 'duplicate' : 'ignored',
        };
    }
    if (parsed.kind !== 'workflow') {
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          action: parsed.action,
          outcome: parsed.kind === 'rejected' ? 'REJECTED' : 'IGNORED',
          reason: parsed.reason,
        },
      });
      return parsed.kind === 'rejected'
        ? { statusCode: 400, status: 'rejected' }
        : { statusCode: 200, status: 'ignored' };
    }

    const payload = parsed.payload;
    const githubInstallationId = BigInt(payload.installation.id);
    const githubRepositoryId = BigInt(payload.repository.id);
    const [installation] = await tx.$queryRaw<GitHubInstallation[]>`
      SELECT * FROM "GitHubInstallation"
      WHERE "githubInstallationId" = ${githubInstallationId} FOR UPDATE`;
    const base = { action: parsed.action, githubInstallationId, githubRepositoryId };
    if (!installation || installation.status !== 'ACTIVE') {
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          ...base,
          outcome: 'IGNORED',
          reason: installation ? 'INACTIVE_INSTALLATION' : 'UNKNOWN_INSTALLATION',
        },
      });
      return { statusCode: 200, status: 'ignored' };
    }
    // Lock order: installation → repository → run/outbox. Disconnect already locks
    // the installation before cascading, and repository sync follows the same order.
    const [repository] = await tx.$queryRaw<LockedWebhookRepository[]>`
      SELECT "id", "removedAt" FROM "Repository"
      WHERE "installationId" = ${installation.id}::uuid
        AND "githubRepositoryId" = ${githubRepositoryId} FOR UPDATE`;
    if (!repository || repository.removedAt) {
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          ...base,
          outcome: 'IGNORED',
          reason: repository ? 'REMOVED_REPOSITORY' : 'UNKNOWN_REPOSITORY',
        },
      });
      return { statusCode: 200, status: 'ignored' };
    }

    const run = payload.workflow_run;
    const key = {
      repositoryId: repository.id,
      githubRunId: BigInt(run.id),
      runAttempt: run.run_attempt,
    };
    let stored = await tx.workflowRun.findUnique({
      where: { repositoryId_githubRunId_runAttempt: key },
      select: { id: true },
    });
    const existing = stored !== null;
    if (!stored) {
      stored = await tx.workflowRun.create({
        data: {
          ...key,
          githubWorkflowId: BigInt(run.workflow_id),
          runNumber: run.run_number,
          name: run.name,
          event: run.event,
          branch: run.head_branch,
          headSha: run.head_sha,
          status: run.status,
          conclusion: run.conclusion,
          githubCreatedAt: run.created_at,
          githubUpdatedAt: run.updated_at,
          startedAt: run.run_started_at ?? null,
        },
        select: { id: true },
      });
      await this.outbox.createWorkflowCollection(tx, stored.id);
    }
    await tx.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        ...base,
        outcome: 'ACCEPTED',
        reason: null,
        installationId: installation.id,
        repositoryId: repository.id,
        workflowRunId: stored.id,
      },
    });
    return existing
      ? { statusCode: 200, status: 'duplicate' }
      : { statusCode: 202, status: 'accepted' };
  }
}
