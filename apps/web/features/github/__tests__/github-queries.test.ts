import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { createQueryClient } from '../../../lib/query/query-client';
import { ApiError } from '../api/github-api.error';
import {
  authenticated,
  endSession,
  githubKeys,
  installationOptions,
  repositoryOptions,
  sessionKey,
  sessionOptions,
} from '../queries/github-queries';
import { repositorySyncMutationOptions } from '../mutations/github-repository.mutations';

const session: AuthSessionDto = {
  user: { id: 'user-one', githubUserId: '1', login: 'one' },
  workspace: { id: 'workspace-one' },
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const clients: ReturnType<typeof createQueryClient>[] = [];
function client() {
  const value = createQueryClient();
  clients.push(value);
  value.setQueryData(sessionKey, session);
  return value;
}
afterEach(() => {
  clients.forEach((value) => value.clear());
  clients.length = 0;
  vi.unstubAllGlobals();
});

describe('authenticated query lifecycle', () => {
  it.each(['disconnect', 'logout'])(
    'does not recreate repository pages after %s during sync cache updates',
    async (operation) => {
      const value = client();
      const installationKey = githubKeys.installations(session);
      value.setQueryData(installationKey, [{ id: 'one' }]);
      const fetch = vi
        .fn()
        .mockResolvedValue(Response.json({ repositoryCount: 25, synchronizedAt: 'now' }));
      vi.stubGlobal('fetch', fetch);
      const invalidate = value.invalidateQueries.bind(value);
      vi.spyOn(value, 'invalidateQueries').mockImplementationOnce(async (filters) => {
        await invalidate(filters);
        if (operation === 'logout') endSession(value);
        else value.removeQueries({ queryKey: installationKey });
      });
      const result = await value
        .getMutationCache()
        .build(value, repositorySyncMutationOptions(value, session, 'one'))
        .execute(undefined);
      expect(result).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(value.getQueryData(repositoryOptions(value, session, 'one').queryKey)).toBeUndefined();
      expect(value.getQueryData(installationKey)).toBeUndefined();
    },
  );
  it('keys repository pages by cursor and installation beneath the session-scoped prefix', () => {
    const value = client();
    const first = repositoryOptions(value, session, 'one');
    const next = repositoryOptions(value, session, 'one', 'next');
    expect(first.queryKey).not.toEqual(next.queryKey);
    expect(first.queryKey.slice(0, -1)).toEqual(githubKeys.repositories(session, 'one'));
    expect(first.queryKey).not.toEqual(repositoryOptions(value, session, 'two').queryKey);
    value.setQueryData(first.queryKey, { items: [], nextCursor: 'next' });
    value.setQueryData(next.queryKey, { items: [], nextCursor: null });
    endSession(value);
    expect(value.getQueryData(first.queryKey)).toBeUndefined();
    expect(value.getQueryData(next.queryKey)).toBeUndefined();
  });

  it('invalidates every page after sync and refreshes only the first page', async () => {
    const value = client();
    value.setQueryData(githubKeys.installations(session), [{ id: 'one' }]);
    const first = repositoryOptions(value, session, 'one');
    const next = repositoryOptions(value, session, 'one', 'next');
    value.setQueryData(first.queryKey, { items: [], nextCursor: 'old' });
    value.setQueryData(next.queryKey, { items: [], nextCursor: null });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ repositoryCount: 25, synchronizedAt: 'now' }))
      .mockResolvedValueOnce(Response.json({ items: [], nextCursor: 'new' }));
    vi.stubGlobal('fetch', fetch);
    await value
      .getMutationCache()
      .build(value, repositorySyncMutationOptions(value, session, 'one'))
      .execute(undefined);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/workspaces/workspace-one/github/installations/one/sync',
      '/api/workspaces/workspace-one/github/installations/one/repositories?limit=20',
    ]);
    expect(value.getQueryData(first.queryKey)).toEqual({ items: [], nextCursor: 'new' });
    expect(value.getQueryState(next.queryKey)?.isInvalidated).toBe(true);
  });

  it('preserves all cached pages and their freshness when synchronization fails', async () => {
    const value = client();
    const options = repositoryOptions(value, session, 'one', 'next');
    const snapshot = { items: [], nextCursor: null };
    value.setQueryData(options.queryKey, snapshot);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 502 })));
    await expect(
      value
        .getMutationCache()
        .build(value, repositorySyncMutationOptions(value, session, 'one'))
        .execute(undefined),
    ).rejects.toHaveProperty('status', 502);
    expect(value.getQueryData(options.queryKey)).toEqual(snapshot);
    expect(value.getQueryState(options.queryKey)?.isInvalidated).toBe(false);
  });
  it('isolates caches by user, workspace, and session rotation', () => {
    const original = githubKeys.installations(session);
    expect(
      githubKeys.installations({ ...session, user: { ...session.user, id: 'other' } }),
    ).not.toEqual(original);
    expect(githubKeys.installations({ ...session, workspace: { id: 'other' } })).not.toEqual(
      original,
    );
    expect(
      githubKeys.installations({
        ...session,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      }),
    ).not.toEqual(original);
    const first = client();
    const second = createQueryClient();
    clients.push(second);
    first.setQueryData(original, [{ id: 'private' }]);
    expect(second.getQueryData(original)).toBeUndefined();
  });

  it('invalidates the current session only for a confirmed 401', async () => {
    const value = client();
    value.setQueryData(githubKeys.installations(session), []);
    await expect(
      authenticated(value, session, async () => {
        throw new ApiError(401);
      }),
    ).rejects.toHaveProperty('status', 401);
    expect(value.getQueryData(sessionKey)).toBeNull();
    expect(value.getQueryData(githubKeys.installations(session))).toBeUndefined();
  });

  it.each([403, 404, 409, 429, 502, 503, 0])(
    'preserves the session and prior snapshot on error %s',
    async (status) => {
      const value = client();
      const options = installationOptions(value, session);
      value.setQueryData(options.queryKey, []);
      vi.stubGlobal(
        'fetch',
        status
          ? vi.fn().mockResolvedValue(new Response(null, { status }))
          : vi.fn().mockRejectedValue(new Error('network failure')),
      );
      await expect(value.fetchQuery({ ...options, staleTime: 0 })).rejects.toBeInstanceOf(ApiError);
      expect(value.getQueryData(sessionKey)).toEqual(session);
      expect(value.getQueryData(options.queryKey)).toEqual([]);
    },
  );

  it('rejects late mutation results and does not invalidate a newer identity on late 401', async () => {
    const value = client();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const success = authenticated(value, session, async () => {
      await pending;
      return 'old result';
    });
    const failure = authenticated(value, session, async () => {
      await pending;
      throw new ApiError(401);
    });
    const next = { ...session, user: { ...session.user, id: 'other' } };
    endSession(value);
    value.setQueryData(sessionKey, next);
    finish();
    await expect(success).rejects.toHaveProperty('status', 401);
    await expect(failure).rejects.toHaveProperty('status', 401);
    expect(value.getQueryData(sessionKey)).toEqual(next);
  });

  it('cancels pending session and protected reads without restoring cached authentication', async () => {
    const value = client();
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url, options) => {
        signal = options.signal;
        return new Promise((_resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(options.signal.reason)),
        );
      }),
    );
    const pending = value.fetchQuery({ ...sessionOptions(), staleTime: 0 });
    const sessionSignal = signal;
    const protectedRead = value.fetchQuery(installationOptions(value, session));
    const protectedSignal = signal;
    const protectedRejection = expect(protectedRead).rejects.toBeDefined();
    endSession(value);
    // TanStack resolves a cancelled refetch with its current restored data.
    await expect(pending).resolves.toBeNull();
    await protectedRejection;
    expect(sessionSignal?.aborted).toBe(true);
    expect(protectedSignal?.aborted).toBe(true);
    expect(value.getQueryData(sessionKey)).toBeNull();
    expect(value.getQueryData(githubKeys.installations(session))).toBeUndefined();
  });

  it('deduplicates simultaneous reads and does not retry failures automatically', async () => {
    const value = client();
    const fetch = vi.fn().mockResolvedValue(Response.json([]));
    vi.stubGlobal('fetch', fetch);
    const options = installationOptions(value, session);
    await Promise.all([value.fetchQuery(options), value.fetchQuery(options)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockResolvedValue(new Response(null, { status: 429 }));
    await expect(value.fetchQuery({ ...options, staleTime: 0 })).rejects.toHaveProperty(
      'status',
      429,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
