import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class OutboxService {
  // Require the acceptance transaction; never publish work outside its run's commit.
  async createWorkflowCollection(
    tx: Prisma.TransactionClient,
    workflowRunId: string,
  ): Promise<void> {
    await tx.outboxMessage.create({ data: { workflowRunId }, select: { id: true } });
  }
}
