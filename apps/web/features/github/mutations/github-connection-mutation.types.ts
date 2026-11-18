import type { GitHubInstallationDto } from '@flowpilot/contracts/github';

export type ConnectionOperation =
  | { kind: 'discover' }
  | { kind: 'connect'; githubInstallationId: string }
  | { kind: 'disconnect'; installation: GitHubInstallationDto };
