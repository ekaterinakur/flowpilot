import { mutationOptions, type QueryClient } from '@tanstack/react-query';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import type { GitHubInstallationDto } from '@flowpilot/contracts/github';
import { githubApi } from '../api/github-api';
import { authenticated, githubKeys, repositoryOptions } from '../queries/github-queries';

export function repositorySyncMutationOptions(
  client: QueryClient,
  session: AuthSessionDto,
  installationId: string,
) {
  const options = repositoryOptions(client, session, installationId);
  const repositoryKey = githubKeys.repositories(session, installationId);

  return mutationOptions({
    mutationKey: [...repositoryKey, 'sync'],
    mutationFn: async () => {
      await client.cancelQueries({ queryKey: repositoryKey });
      const result = await authenticated(client, session, () =>
        githubApi.sync(session.workspace.id, installationId),
      );
      // Every cursor may reference the old snapshot. Refresh only the first page now;
      // other pages must fetch again when visited. Failed syncs never invalidate data.
      await client.cancelQueries({ queryKey: repositoryKey });
      await client.invalidateQueries({ queryKey: repositoryKey, refetchType: 'none' });
      // Disconnect removes this installation. A late sync must not recreate its cache.
      // Check after the awaited cache operations, immediately before publishing/fetching.
      const listKey = githubKeys.installations(session);
      if (
        !client
          .getQueryData<GitHubInstallationDto[]>(listKey)
          ?.some((item) => item.id === installationId)
      )
        return null;
      client.setQueryData<GitHubInstallationDto[]>(listKey, (current) =>
        current?.map((item) =>
          item.id === installationId ? { ...item, lastSyncedAt: result.synchronizedAt } : item,
        ),
      );
      await client.fetchQuery({ ...options, staleTime: 0 });
      return result;
    },
  });
}
