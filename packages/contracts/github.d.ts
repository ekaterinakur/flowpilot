export interface DiscoveredGitHubInstallation {
  readonly githubInstallationId: string;
  readonly accountId: string;
  readonly accountLogin: string;
  readonly accountType: 'User' | 'Organization';
}

export interface GitHubInstallationDiscovery {
  readonly installations: DiscoveredGitHubInstallation[];
}

export interface GitHubInstallationDto {
  readonly id: string;
  readonly githubInstallationId: string;
  readonly accountId: string;
  readonly accountLogin: string;
  readonly accountType: 'USER' | 'ORGANIZATION';
  readonly status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  readonly repositorySelection: 'ALL' | 'SELECTED';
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

export interface GitHubRepositoryPage {
  readonly items: GitHubRepositoryDto[];
  readonly nextCursor: string | null;
}

export interface GitHubRepositorySyncResult {
  readonly synchronizedAt: string;
  readonly repositoryCount: number;
}
