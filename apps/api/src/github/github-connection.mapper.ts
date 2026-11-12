import type {
  GitHubInstallation as StoredInstallation,
  Repository,
} from '../generated/prisma/client.js';
import type {
  DiscoveredGitHubInstallation,
  GitHubInstallationDto,
  GitHubRepositoryDto,
} from './github-connection.types.js';
import type { GitHubInstallation } from './github.schemas.js';

export function toInstallationDto(value: StoredInstallation): GitHubInstallationDto {
  return {
    id: value.id,
    githubInstallationId: String(value.githubInstallationId),
    accountId: String(value.accountId),
    accountLogin: value.accountLogin,
    accountType: value.accountType,
    status: value.status,
    repositorySelection: value.repositorySelection,
    lastSyncedAt: value.lastSyncedAt?.toISOString() ?? null,
  };
}

export function toDiscoveredInstallationDto(
  value: GitHubInstallation,
): DiscoveredGitHubInstallation {
  return {
    githubInstallationId: value.id,
    accountId: value.account.id,
    accountLogin: value.account.login,
    accountType: value.account.type,
  };
}

export function toInstallationMetadata(remote: GitHubInstallation) {
  return {
    accountId: BigInt(remote.account.id),
    accountLogin: remote.account.login,
    accountType: remote.account.type === 'User' ? ('USER' as const) : ('ORGANIZATION' as const),
    repositorySelection:
      remote.repositorySelection === 'all' ? ('ALL' as const) : ('SELECTED' as const),
    status: 'ACTIVE' as const,
  };
}

export function toRepositoryDto(value: Repository): GitHubRepositoryDto {
  return {
    id: value.id,
    githubRepositoryId: String(value.githubRepositoryId),
    owner: value.owner,
    name: value.name,
    fullName: value.fullName,
    defaultBranch: value.defaultBranch,
    isPrivate: value.isPrivate,
  };
}
