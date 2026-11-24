import { parseGitHubWebhook } from './github-webhook.parser.js';
import { workflowPayload } from '../../../test/workflow.fixture.js';

describe('verified webhook payload parser', () => {
  it('projects only required workflow evidence and preserves fork head repository identity', () => {
    const payload = {
      ...workflowPayload(),
      secret: 'do-not-retain',
      head_repository: { id: '999' },
    };
    const result = parseGitHubWebhook('workflow_run', Buffer.from(JSON.stringify(payload)));
    expect(result.kind).toBe('workflow');
    expect(JSON.stringify(result)).not.toContain('do-not-retain');
  });
  it.each(['requested', 'in_progress'])('ignores unsupported action %s', (action) => {
    expect(
      parseGitHubWebhook('workflow_run', Buffer.from(JSON.stringify({ action }))),
    ).toMatchObject({ kind: 'ignored', reason: 'UNSUPPORTED_ACTION' });
  });
  it('ignores old signed events instead of recreating purged history', () => {
    const payload = workflowPayload();
    payload.workflow_run.updated_at = new Date(Date.now() - 31 * 86400_000).toISOString();
    expect(parseGitHubWebhook('workflow_run', Buffer.from(JSON.stringify(payload)))).toMatchObject({
      kind: 'ignored',
      reason: 'EVENT_EXPIRED',
    });
  });
  it('rejects repository ID mismatch', () => {
    const payload = workflowPayload();
    payload.workflow_run.repository.id = '999';
    expect(parseGitHubWebhook('workflow_run', Buffer.from(JSON.stringify(payload)))).toMatchObject({
      kind: 'rejected',
    });
  });
  it('rejects invalid UTF-8 before decoding JSON', () => {
    expect(parseGitHubWebhook('ping', Buffer.from([0xff]))).toMatchObject({ kind: 'rejected' });
  });
});
