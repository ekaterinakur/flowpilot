export type GitHubErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_RESPONSE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'UNAVAILABLE';

export type GitHubCredentialType = 'user' | 'app' | 'installation' | 'oauth';

export class GitHubApiError extends Error {
  constructor(
    readonly code: GitHubErrorCode,
    readonly retryAfterSeconds?: number,
    readonly credentialType?: GitHubCredentialType,
  ) {
    super(`GitHub API request failed (${code}).`);
    this.name = 'GitHubApiError';
  }
}
