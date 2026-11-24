import { createHmac, randomUUID } from 'node:crypto';
import type { GitHubWebhookConfig } from '../src/github/webhooks/github-webhook.config.js';

export const webhookConfig: GitHubWebhookConfig = {
  secret: 'isolated-webhook-fixture-secret-32-bytes',
};

export function workflowPayload(installationId = '456', repositoryId = '789') {
  const timestamp = new Date().toISOString();
  return {
    action: 'completed',
    installation: { id: installationId },
    repository: { id: repositoryId },
    workflow_run: {
      id: '9007199254740993',
      workflow_id: '9007199254740995',
      run_attempt: 1,
      run_number: 42,
      name: 'CI — перевірка',
      event: 'push',
      status: 'completed',
      conclusion: 'failure',
      head_branch: 'main',
      head_sha: 'a'.repeat(40),
      created_at: timestamp,
      updated_at: timestamp,
      run_started_at: timestamp,
      repository: { id: repositoryId },
    },
  };
}

export function webhookHeaders(
  body: string | Buffer,
  deliveryId = randomUUID(),
  event = 'workflow_run',
) {
  return {
    'x-github-delivery': deliveryId,
    'x-github-event': event,
    'x-hub-signature-256': `sha256=${createHmac('sha256', webhookConfig.secret).update(body).digest('hex')}`,
  };
}
