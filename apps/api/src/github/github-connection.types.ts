import type {
  GitHubAccountType,
  InstallationStatus,
  RepositorySelection,
} from '../generated/prisma/client.js';
import type { GitHubInstallation } from './github.schemas.js';

export interface DiscoveredGitHubInstallation {
  readonly githubInstallationId: string;
  readonly accountId: string;
  readonly accountLogin: string;
  readonly accountType: GitHubInstallation['account']['type'];
}

export interface GitHubInstallationDiscovery {
  readonly installations: DiscoveredGitHubInstallation[];
}

export interface GitHubInstallationDto {
  readonly id: string;
  readonly githubInstallationId: string;
  readonly accountId: string;
  readonly accountLogin: string;
  readonly accountType: GitHubAccountType;
  readonly status: InstallationStatus;
  readonly repositorySelection: RepositorySelection;
  readonly lastSyncedAt: string | null;
}

export interface GitHubRepositoryDto {
  readonly id: string;
  readonly githubRepositoryId: string;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly defaultBranch: string | null;
  readonly isPrivate: boolean;
}

export interface GitHubRepositorySyncResult {
  readonly synchronizedAt: string;
  readonly repositoryCount: number;
}
