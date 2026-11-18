'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type Query } from '@tanstack/react-query';
import { githubApi } from '../api/github-api';
import { ApiError, errorMessage } from '../api/github-api.error';
import { endSession, githubKeys, protectedKey, sessionOptions } from '../queries/github-queries';

export function useGitHubSession() {
  const client = useQueryClient();
  const [expired, setExpired] = useState(false);
  const logoutBusy = useRef(false);
  const logoutMutation = useMutation({
    mutationFn: async () => {
      await client.cancelQueries();
      client.removeQueries({ queryKey: protectedKey });
      try {
        await githubApi.logout();
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }
      endSession(client);
    },
  });
  const query = useQuery({ ...sessionOptions(), enabled: !logoutMutation.isPending });
  const session = query.data ?? null;
  const invalidate = useCallback(() => {
    endSession(client);
    setExpired(true);
  }, [client]);

  useEffect(() => {
    // Retire caches from expired sessions or another identity, including session rotation.
    const scope = session ? githubKeys.scope(session) : null;
    const filters = {
      queryKey: protectedKey,
      predicate: (value: Query) =>
        !scope || !scope.every((part, index) => value.queryKey[index] === part),
    };
    void client.cancelQueries(filters);
    client.removeQueries(filters);
  }, [client, session]);

  useEffect(() => {
    if (!session) return;
    const remaining = new Date(session.expiresAt).getTime() - Date.now();
    const timer = window.setTimeout(invalidate, Math.max(0, Math.min(remaining, 2_147_483_647)));
    return () => window.clearTimeout(timer);
  }, [session, invalidate]);

  async function logout() {
    if (logoutBusy.current) return;
    logoutBusy.current = true;
    setExpired(false);
    try {
      await logoutMutation.mutateAsync();
    } catch {
      /* The mutation exposes a sanitized error below. */
    } finally {
      logoutBusy.current = false;
    }
  }

  function refresh() {
    if (logoutBusy.current) return;
    setExpired(false);
    logoutMutation.reset();
    return query.refetch();
  }

  const requestError = logoutMutation.error ?? query.error;
  const expiryMessage = expired ? 'Your session has expired. Sign in with GitHub again.' : null;
  const error = requestError ? errorMessage(requestError) : expiryMessage;

  return {
    session,
    loading: query.isPending,
    error,
    loggingOut: logoutMutation.isPending,
    refresh,
    logout,
  };
}
