import { mutationOptions, type QueryClient } from '@tanstack/react-query';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import type { GitHubInstallationDto } from '@flowpilot/contracts/github';
import { githubApi } from '../api/github-api';
import { authenticated, discoveryOptions, githubKeys } from '../queries/github-queries';
import type { ConnectionOperation } from './github-connection-mutation.types';

export function connectionMutationOptions(client: QueryClient, session: AuthSessionDto) {
  const listKey = githubKeys.installations(session);

  return mutationOptions({
    mutationKey: githubKeys.scope(session),
    mutationFn: async (operation: ConnectionOperation): Promise<string | null> => {
      await client.cancelQueries({ queryKey: listKey });
      if (operation.kind === 'discover') {
        await client.fetchQuery({ ...discoveryOptions(client, session), staleTime: 0 });
        return null;
      }
      if (operation.kind === 'connect') {
        const value = await authenticated(client, session, () =>
          githubApi.connect(session.workspace.id, operation.githubInstallationId),
        );
        client.setQueryData<GitHubInstallationDto[]>(listKey, (current) => [
          ...(current ?? []).filter((item) => item.id !== value.id),
          value,
        ]);
        return `Connected ${value.accountLogin}. Synchronize to discover its repositories.`;
      }
      const { installation } = operation;
      await authenticated(client, session, () =>
        githubApi.disconnect(session.workspace.id, installation.id),
      );
      const repositoryKey = githubKeys.repositories(session, installation.id);
      await client.cancelQueries({ queryKey: repositoryKey });
      client.removeQueries({ queryKey: repositoryKey });
      client.setQueryData<GitHubInstallationDto[]>(listKey, (current) =>
        current?.filter((item) => item.id !== installation.id),
      );
      return `Disconnected ${installation.accountLogin} from FlowPilot.`;
    },
  });
}
