'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { errorMessage } from '../api/github-api.error';
import { repositorySyncMutationOptions } from '../mutations/github-repository.mutations';
import { repositoryOptions } from '../queries/github-queries';

export function useGitHubRepositories(session: AuthSessionDto, installationId: string) {
  const client = useQueryClient();

  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const page = cursors.length - 1;
  const busy = useRef(false);

  const options = repositoryOptions(client, session, installationId, cursors[page]);
  const query = useQuery(options);
  const mutation = useMutation(repositorySyncMutationOptions(client, session, installationId));

  async function synchronize() {
    if (busy.current) return;
    busy.current = true;
    try {
      const result = await mutation.mutateAsync();
      if (result) setCursors([null]);
    } catch {
      /* The previous snapshot stays visible; expose the error below. */
    } finally {
      busy.current = false;
    }
  }

  async function retry() {
    if (busy.current) return;
    mutation.reset();
    await query.refetch();
  }

  function nextPage() {
    const nextCursor = query.data?.nextCursor;
    if (busy.current || query.isFetching || !nextCursor) return;
    setCursors((current) => (current.at(-1) === nextCursor ? current : [...current, nextCursor]));
  }

  function previousPage() {
    if (busy.current || query.isFetching) return;
    setCursors((current) => (current.length > 1 ? current.slice(0, -1) : current));
  }

  const failure = mutation.error ?? query.error;
  const error = failure ? errorMessage(failure) : null;
  const notice = mutation.data
    ? `Synchronized ${mutation.data.repositoryCount} repositories.`
    : null;

  return {
    repositories: query.data?.items ?? [],
    loading: query.isFetching && !mutation.isPending,
    syncing: mutation.isPending,
    error,
    notice,
    page,
    hasNextPage: Boolean(query.data?.nextCursor),
    nextPage,
    previousPage,
    synchronize,
    retry,
  };
}
