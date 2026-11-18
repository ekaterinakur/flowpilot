'use client';

import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import type { GitHubInstallationDto } from '@flowpilot/contracts/github';
import { errorMessage } from '../api/github-api.error';
import { connectionMutationOptions } from '../mutations/github-connection.mutations';
import type { ConnectionOperation } from '../mutations/github-connection-mutation.types';
import { discoveryOptions, installationOptions } from '../queries/github-queries';

function getPendingOperation(operation: ConnectionOperation | undefined): string | null {
  if (!operation) return null;

  switch (operation.kind) {
    case 'connect':
      return `connect:${operation.githubInstallationId}`;
    case 'disconnect':
      return `disconnect:${operation.installation.id}`;
    case 'discover':
      return 'discover';
  }
}

export function useGitHubConnections(session: AuthSessionDto) {
  const client = useQueryClient();
  const busy = useRef(false);
  const list = useQuery(installationOptions(client, session));
  const discovery = useQuery({ ...discoveryOptions(client, session), enabled: false });
  const mutation = useMutation(connectionMutationOptions(client, session));

  async function run(operation: ConnectionOperation) {
    if (busy.current || list.isFetching) return;
    busy.current = true;
    try {
      await mutation.mutateAsync(operation);
    } catch {
      /* Query/mutation errors are presented below. */
    } finally {
      busy.current = false;
    }
  }

  async function refresh() {
    if (busy.current || list.isFetching) return;
    busy.current = true;
    mutation.reset();
    try {
      await list.refetch();
    } finally {
      busy.current = false;
    }
  }

  function discover() {
    return run({ kind: 'discover' });
  }

  function connect(githubInstallationId: string) {
    return run({ kind: 'connect', githubInstallationId });
  }

  function disconnect(installation: GitHubInstallationDto) {
    return run({ kind: 'disconnect', installation });
  }

  const pending = getPendingOperation(mutation.isPending ? mutation.variables : undefined);
  const failure = mutation.error ?? list.error;
  const error = failure ? errorMessage(failure) : null;

  return {
    installations: list.data ?? [],
    discovered: discovery.data?.installations ?? null,
    loading: list.isFetching,
    loaded: list.data !== undefined,
    pending,
    error,
    notice: mutation.data ?? null,
    refresh,
    discover,
    connect,
    disconnect,
  };
}
