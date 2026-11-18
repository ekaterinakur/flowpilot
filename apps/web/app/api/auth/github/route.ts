import { oauthRedirect } from '@/features/github/server/oauth-redirect';

export function GET(request: Request) {
  return oauthRedirect(request, false);
}
