import type {
  GitHubInstallationDiscovery,
  GitHubInstallationDto,
  GitHubRepositoryPage,
  GitHubRepositorySyncResult,
} from '@flowpilot/contracts/github';
import type { AuthSessionDto } from '@flowpilot/contracts/identity';
import { ApiError } from './github-api.error';
import { readApiResponse } from './github-api.response';

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(90_000)])
        : AbortSignal.timeout(90_000),
      headers: {
        Accept: 'application/json',
        ...(method !== 'GET' ? { 'X-FlowPilot-CSRF': '1' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new ApiError(0);
  }
  return readApiResponse<T>(response);
}

function installationsPath(workspaceId: string): string {
  return `/workspaces/${encodeURIComponent(workspaceId)}/github/installations`;
}

export const githubApi = {
  session: (signal?: AbortSignal) =>
    request<AuthSessionDto>('/auth/session', 'GET', undefined, signal),
  logout: () => request<void>('/auth/logout', 'POST'),
  installations: (workspaceId: string, signal?: AbortSignal) =>
    request<GitHubInstallationDto[]>(installationsPath(workspaceId), 'GET', undefined, signal),
  discover: (workspaceId: string, signal?: AbortSignal) =>
    request<GitHubInstallationDiscovery>(
      `${installationsPath(workspaceId)}/discovery`,
      'GET',
      undefined,
      signal,
    ),
  connect: (workspaceId: string, githubInstallationId: string) =>
    request<GitHubInstallationDto>(installationsPath(workspaceId), 'POST', {
      githubInstallationId,
    }),
  repositories: (
    workspaceId: string,
    installationId: string,
    cursor: string | null = null,
    signal?: AbortSignal,
  ) => {
    const query = new URLSearchParams({ limit: '20' });
    if (cursor) query.set('cursor', cursor);
    return request<GitHubRepositoryPage>(
      `${installationsPath(workspaceId)}/${encodeURIComponent(installationId)}/repositories?${query}`,
      'GET',
      undefined,
      signal,
    );
  },
  sync: (workspaceId: string, installationId: string) =>
    request<GitHubRepositorySyncResult>(
      `${installationsPath(workspaceId)}/${encodeURIComponent(installationId)}/sync`,
      'POST',
    ),
  disconnect: (workspaceId: string, installationId: string) =>
    request<void>(
      `${installationsPath(workspaceId)}/${encodeURIComponent(installationId)}`,
      'DELETE',
    ),
};
