import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { githubApi } from '../api/github-api';
import { ApiError } from '../api/github-api.error';

export const sessionKey = ['github', 'session'] as const;
export const protectedKey = ['github', 'protected'] as const;

export const githubKeys = {
  scope: (session: AuthSessionDto) =>
    [...protectedKey, session.user.id, session.workspace.id, session.expiresAt] as const,
  installations: (session: AuthSessionDto) =>
    [...githubKeys.scope(session), 'installations'] as const,
  discovery: (session: AuthSessionDto) => [...githubKeys.scope(session), 'discovery'] as const,
  repositories: (session: AuthSessionDto, installationId: string) =>
    [...githubKeys.scope(session), 'repositories', installationId] as const,
  repositoryPage: (session: AuthSessionDto, installationId: string, cursor: string | null) =>
    [...githubKeys.repositories(session, installationId), { limit: 20, cursor }] as const,
};

export function isCurrentSession(client: QueryClient, session: AuthSessionDto): boolean {
  const current = client.getQueryData<AuthSessionDto | null>(sessionKey);
  return (
    current?.user.id === session.user.id &&
    current.workspace.id === session.workspace.id &&
    current.expiresAt === session.expiresAt &&
    new Date(current.expiresAt).getTime() > Date.now()
  );
}

export function endSession(client: QueryClient): void {
  // Cancellation reverts query state synchronously; publish null after that rollback.
  void client.cancelQueries();
  client.setQueryData(sessionKey, null);
  client.removeQueries({ queryKey: protectedKey });
}

export async function authenticated<T>(
  client: QueryClient,
  session: AuthSessionDto,
  operation: () => Promise<T>,
): Promise<T> {
  if (!isCurrentSession(client, session)) throw new ApiError(401);
  try {
    const result = await operation();
    if (!isCurrentSession(client, session)) throw new ApiError(401);
    return result;
  } catch (error) {
    // A late response for a previous identity cannot invalidate the current one.
    if (error instanceof ApiError && error.status === 401 && isCurrentSession(client, session))
      endSession(client);
    throw error;
  }
}

export const sessionOptions = () =>
  queryOptions({
    queryKey: sessionKey,
    queryFn: async ({ signal }): Promise<AuthSessionDto | null> => {
      try {
        return await githubApi.session(signal);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });

export const installationOptions = (client: QueryClient, session: AuthSessionDto) =>
  queryOptions({
    queryKey: githubKeys.installations(session),
    queryFn: ({ signal }) =>
      authenticated(client, session, () => githubApi.installations(session.workspace.id, signal)),
  });

export const discoveryOptions = (client: QueryClient, session: AuthSessionDto) =>
  queryOptions({
    queryKey: githubKeys.discovery(session),
    queryFn: ({ signal }) =>
      authenticated(client, session, () => githubApi.discover(session.workspace.id, signal)),
  });

export const repositoryOptions = (
  client: QueryClient,
  session: AuthSessionDto,
  installationId: string,
  cursor: string | null = null,
) =>
  queryOptions({
    queryKey: githubKeys.repositoryPage(session, installationId, cursor),
    queryFn: ({ signal }) =>
      authenticated(client, session, () =>
        githubApi.repositories(session.workspace.id, installationId, cursor, signal),
      ),
  });
