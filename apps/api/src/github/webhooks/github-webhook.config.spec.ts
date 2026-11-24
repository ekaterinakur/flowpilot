import { validateGitHubWebhookConfig } from './github-webhook.config.js';

describe('webhook configuration', () => {
  it('accepts an explicit high-entropy-sized secret without transforming it', () => {
    expect(validateGitHubWebhookConfig({ GITHUB_WEBHOOK_SECRET: 'a'.repeat(64) })).toEqual({
      secret: 'a'.repeat(64),
    });
  });
  it.each([undefined, '', 'private-short-secret', 'a'.repeat(1025), `${'a'.repeat(32)}\n`])(
    'fails closed without exposing invalid configuration (%s)',
    (secret) => {
      expect(() => validateGitHubWebhookConfig({ GITHUB_WEBHOOK_SECRET: secret })).toThrow(
        'GITHUB_WEBHOOK_SECRET must be a 32–1024-byte secret without whitespace.',
      );
    },
  );
});
