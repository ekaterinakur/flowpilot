import { apiOrigin } from '../../../config/web.config';

// Only OAuth navigation needs response translation; other API traffic uses the rewrite.
export async function oauthRedirect(request: Request, callback: boolean): Promise<Response> {
  const incoming = new URL(request.url);
  const target = new URL(`/api/auth/github${callback ? '/callback' : ''}`, apiOrigin());
  if (callback) target.search = incoming.search;
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
      headers: { Cookie: request.headers.get('cookie') ?? '' },
    });
  } catch {
    upstream = new Response(null, { status: 503 });
  }
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const cookie of upstream.headers.getSetCookie()) headers.append('Set-Cookie', cookie);
  const location = upstream.headers.get('location');
  if (upstream.status === 302 && location) {
    headers.set('Location', location);
  } else {
    // Never reflect GitHub error descriptions, codes, OAuth state or credentials into the UI URL.
    headers.set('Location', `/connections/github?authError=${upstream.status}`);
    const retry = upstream.headers.get('retry-after');
    if (retry && /^\d+$/.test(retry)) headers.set('Retry-After', retry);
  }
  return new Response(null, { status: 303, headers });
}
