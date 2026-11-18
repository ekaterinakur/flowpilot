import { afterEach, describe, expect, it, vi } from 'vitest';
import { getServerSession } from '../server/github-api.server';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('server session transport', () => {
  it('does not call the backend when no session cookie is present', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await getServerSession('theme=dark; flowpilot_oauth_state=binding')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the configured backend directly and forwards only session cookies, including duplicates', async () => {
    vi.stubEnv('API_ORIGIN', 'https://api.example.test');
    const session = { user: { id: 'one' } };
    const fetch = vi.fn().mockResolvedValue(Response.json(session));
    vi.stubGlobal('fetch', fetch);
    expect(
      await getServerSession(
        'theme=dark; flowpilot_session=one; flowpilot_session=two; __Host-flowpilot_session=secure',
      ),
    ).toEqual(session);
    expect(fetch).toHaveBeenCalledWith(
      'https://api.example.test/api/auth/session',
      expect.objectContaining({
        cache: 'no-store',
        redirect: 'error',
        signal: expect.any(AbortSignal),
        headers: {
          Accept: 'application/json',
          Cookie: 'flowpilot_session=one; flowpilot_session=two; __Host-flowpilot_session=secure',
        },
      }),
    );
  });

  it('keeps concurrent requests isolated instead of sharing a session cache', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, options) => Response.json({ user: { id: options.headers.Cookie } })),
    );
    const [first, second] = await Promise.all([
      getServerSession('flowpilot_session=one'),
      getServerSession('flowpilot_session=two'),
    ]);
    expect(first?.user.id).toBe('flowpilot_session=one');
    expect(second?.user.id).toBe('flowpilot_session=two');
  });

  it('treats only 401 as unauthenticated and sanitizes other failures', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    expect(await getServerSession('flowpilot_session=invalid')).toBeNull();
    fetch.mockResolvedValue(Response.json({ secret: 'credential' }, { status: 503 }));
    await expect(getServerSession('flowpilot_session=valid')).rejects.toMatchObject({
      status: 503,
      message: 'FlowPilot is temporarily unavailable. Try again shortly.',
    });
    fetch.mockRejectedValue(new Error('private connection information'));
    await expect(getServerSession('flowpilot_session=valid')).rejects.toMatchObject({
      status: 503,
    });
  });
});
