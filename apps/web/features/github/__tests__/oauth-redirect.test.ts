import { afterEach, describe, expect, it, vi } from 'vitest';
import { oauthRedirect } from '../server/oauth-redirect';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('OAuth navigation bridge', () => {
  it('preserves all binding/session Set-Cookie headers and the backend redirect', async () => {
    vi.stubEnv('API_ORIGIN', 'http://localhost:3001');
    const headers = new Headers({
      Location: 'https://github.com/login/oauth/authorize?state=fixture',
    });
    headers.append('Set-Cookie', 'flowpilot_oauth_fixture=; Path=/; Max-Age=0; HttpOnly');
    headers.append('Set-Cookie', 'flowpilot_session=fixture; Path=/; HttpOnly; SameSite=Lax');
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers }));
    vi.stubGlobal('fetch', fetch);
    const response = await oauthRedirect(
      new Request('http://localhost:3000/api/auth/github', {
        headers: { Cookie: 'existing=binding' },
      }),
      false,
    );
    expect(response.status).toBe(303);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get('Location')).toContain('https://github.com/login/oauth/authorize');
    expect(fetch.mock.calls[0][1]).toMatchObject({
      redirect: 'manual',
      headers: { Cookie: 'existing=binding' },
    });
  });

  it('forwards callback parameters only to Nest and redirects errors without reflecting secrets', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { message: 'private-code' },
          { status: 403, headers: { 'Set-Cookie': 'binding=; Max-Age=0' } },
        ),
      );
    vi.stubGlobal('fetch', fetch);
    const response = await oauthRedirect(
      new Request('http://localhost:3000/api/auth/github/callback?state=state&code=private-code'),
      true,
    );
    expect(String(fetch.mock.calls[0][0])).toContain('code=private-code');
    expect(response.headers.get('Location')).toBe('/connections/github?authError=403');
    expect(response.headers.getSetCookie()).toEqual(['binding=; Max-Age=0']);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('maps unavailable upstreams to a safe UI error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private')));
    const response = await oauthRedirect(
      new Request('http://localhost:3000/api/auth/github'),
      false,
    );
    expect(response.headers.get('Location')).toBe('/connections/github?authError=503');
  });
});
