import 'server-only';

import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { apiOrigin } from '../../../config/web.config';
import { ApiError } from '../api/github-api.error';
import { readApiResponse } from '../api/github-api.response';

export async function getServerSession(
  cookieHeader: string | null,
): Promise<AuthSessionDto | null> {
  const sessionCookies = (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => /^(?:__Host-)?flowpilot_session=/.test(part))
    .join('; ');
  if (!sessionCookies) return null;
  let response: Response;
  try {
    response = await fetch(`${apiOrigin()}/api/auth/session`, {
      headers: { Accept: 'application/json', Cookie: sessionCookies },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(503);
  }
  if (response.status === 401) return null;
  return readApiResponse<AuthSessionDto>(response);
}
