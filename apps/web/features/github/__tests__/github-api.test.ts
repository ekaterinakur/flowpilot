import { afterEach, describe, expect, it, vi } from 'vitest';
import { githubApi } from '../api/github-api';
import { ApiError, errorMessage } from '../api/github-api.error';

afterEach(() => vi.unstubAllGlobals());

describe('GitHub browser API contracts', () => {
  it('requests one bounded repository page and encodes its opaque cursor', async () => {
    const page = { items: [], nextCursor: 'next' };
    const fetch = vi.fn().mockResolvedValue(Response.json(page));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    await expect(githubApi.repositories('w', 'i', 'opaque+/=', controller.signal)).resolves.toEqual(
      page,
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/workspaces/w/github/installations/i/repositories?limit=20&cursor=opaque%2B%2F%3D',
      expect.objectContaining({ method: 'GET' }),
    );
  });
  it('forwards query cancellation and preserves the abort reason', async () => {
    const controller = new AbortController();
    let received!: AbortSignal;
    vi.stubGlobal(
      'fetch',
      vi.fn((_path, options) => {
        received = options.signal;
        return new Promise((_resolve, reject) =>
          received.addEventListener('abort', () => reject(received.reason)),
        );
      }),
    );
    const pending = githubApi.installations('workspace', controller.signal);
    const rejection = expect(pending).rejects.toHaveProperty('name', 'AbortError');
    controller.abort();
    await rejection;
    expect(received.aborted).toBe(true);
  });
  it('uses same-origin cookies, no cache, and no browser token storage', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ workspace: { id: 'workspace' } }));
    vi.stubGlobal('fetch', fetch);
    await githubApi.session();
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/session',
      expect.objectContaining({
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        method: 'GET',
      }),
    );
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('X-FlowPilot-CSRF');
  });

  it('sends the exact connect payload and CSRF header; encodes path segments', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'installation' }));
    vi.stubGlobal('fetch', fetch);
    await githubApi.connect('a/b', '9007199254740993');
    expect(fetch).toHaveBeenCalledWith(
      '/api/workspaces/a%2Fb/github/installations',
      expect.objectContaining({
        method: 'POST',
        body: '{"githubInstallationId":"9007199254740993"}',
        headers: expect.objectContaining({
          'X-FlowPilot-CSRF': '1',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('uses actual list/discovery/repository/sync/disconnect/logout endpoints', async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json([]));
    vi.stubGlobal('fetch', fetch);
    await githubApi.installations('w');
    await githubApi.discover('w');
    await githubApi.repositories('w', 'i');
    await githubApi.sync('w', 'i');
    fetch.mockResolvedValue(new Response(null, { status: 204 }));
    await githubApi.disconnect('w', 'i');
    await githubApi.logout();
    expect(fetch.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      ['/api/workspaces/w/github/installations', 'GET'],
      ['/api/workspaces/w/github/installations/discovery', 'GET'],
      ['/api/workspaces/w/github/installations/i/repositories?limit=20', 'GET'],
      ['/api/workspaces/w/github/installations/i/sync', 'POST'],
      ['/api/workspaces/w/github/installations/i', 'DELETE'],
      ['/api/auth/logout', 'POST'],
    ]);
    for (const [, options] of fetch.mock.calls.filter(([, options]) => options.method !== 'GET'))
      expect(options.headers['X-FlowPilot-CSRF']).toBe('1');
  });

  it.each([401, 403, 404, 409, 429, 502, 503])(
    'sanitizes status %s without reflecting upstream credentials',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            Response.json(
              { message: 'private-token' },
              { status, headers: { 'Retry-After': '12' } },
            ),
          ),
      );
      try {
        await githubApi.session();
        throw new Error('Expected failure');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toHaveProperty('status', status);
        expect(errorMessage(error)).toContain('12 seconds');
        expect(errorMessage(error)).not.toContain('private-token');
      }
    },
  );

  it('handles network and malformed JSON failures', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('credentials'));
    vi.stubGlobal('fetch', fetch);
    await expect(githubApi.session()).rejects.toHaveProperty('status', 0);
    fetch.mockResolvedValue(new Response('invalid-json'));
    await expect(githubApi.session()).rejects.toHaveProperty('status', 503);
  });
});
