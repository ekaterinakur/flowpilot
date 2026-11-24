import type {
  WebhookDeliveryReason,
  WebhookDeliveryOutcome,
} from '../../generated/prisma/client.js';
import type { FailedWorkflowPayload } from './github-webhook.schemas.js';

export type ParsedWebhook =
  | { kind: 'workflow'; action: 'completed'; payload: FailedWorkflowPayload }
  | { kind: 'ignored'; action: string | null; reason: WebhookDeliveryReason }
  | { kind: 'rejected'; action: null; reason: 'MALFORMED_PAYLOAD' };

export interface WebhookReceipt {
  readonly statusCode: 200 | 202 | 400;
  readonly status: 'accepted' | 'duplicate' | 'ignored' | 'rejected';
}

export interface LockedWebhookDelivery {
  readonly id: string;
  readonly event: string;
  readonly bodyDigest: string;
  readonly outcome: WebhookDeliveryOutcome;
  readonly reason: WebhookDeliveryReason | null;
}

export interface LockedWebhookRepository {
  readonly id: string;
  readonly removedAt: Date | null;
}
