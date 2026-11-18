import { describe, expect, it } from 'vitest';
import { apiOrigin, installationUrl } from './web.config';

describe('Server-only web configuration', () => {
  it('defaults to the local API and builds only a validated public App link', () => {
    expect(apiOrigin({})).toBe('http://localhost:3001');
    expect(installationUrl({})).toBeNull();
    expect(installationUrl({ GITHUB_APP_SLUG: 'flowpilot-dev' })).toBe(
      'https://github.com/apps/flowpilot-dev/installations/new',
    );
  });
  it.each([
    'https://user:secret@host',
    'https://host/path',
    'https://host?key=secret',
    'file:///tmp/file',
  ])('rejects invalid proxy configuration without leaking %s', (value) => {
    expect(() => apiOrigin({ API_ORIGIN: value })).toThrow('API_ORIGIN must be an HTTP(S) origin');
  });
  it('rejects App slugs containing URL components', () => {
    expect(() => installationUrl({ GITHUB_APP_SLUG: '../other?key=secret' })).toThrow(
      'Invalid GITHUB_APP_SLUG.',
    );
  });
});
