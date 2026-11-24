import { parseJsonWithBigInt } from '../../common/http/parse-json.js';
import {
  failedWorkflowSchema,
  webhookEnvelopeSchema,
  workflowConclusionSchema,
} from './github-webhook.schemas.js';
import type { ParsedWebhook } from './github-webhook.types.js';

const MAX_EVENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Called only after signature verification. Project validated fields; never retain the raw body.
export function parseGitHubWebhook(event: string, body: Buffer): ParsedWebhook {
  try {
    const json = parseJsonWithBigInt(new TextDecoder('utf-8', { fatal: true }).decode(body));
    const envelope = webhookEnvelopeSchema.parse(json);
    const action = envelope.action ?? null;
    if (event === 'ping') return { kind: 'ignored', action, reason: 'PING' };
    if (event !== 'workflow_run') return { kind: 'ignored', action, reason: 'UNSUPPORTED_EVENT' };
    if (!action) throw new Error();
    if (action !== 'completed') return { kind: 'ignored', action, reason: 'UNSUPPORTED_ACTION' };
    const { conclusion } = workflowConclusionSchema.parse(json).workflow_run;
    if (conclusion !== 'failure' && conclusion !== 'timed_out')
      return { kind: 'ignored', action, reason: 'UNSUPPORTED_CONCLUSION' };
    const payload = failedWorkflowSchema.parse(json);
    if (payload.workflow_run.updated_at.getTime() < Date.now() - MAX_EVENT_AGE_MS)
      return { kind: 'ignored', action, reason: 'EVENT_EXPIRED' };
    return { kind: 'workflow', action: 'completed', payload };
  } catch {
    return { kind: 'rejected', action: null, reason: 'MALFORMED_PAYLOAD' };
  }
}
