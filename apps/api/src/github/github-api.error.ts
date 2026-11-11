export type GitHubErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_RESPONSE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'UNAVAILABLE';

export class GitHubApiError extends Error {
  constructor(
    readonly code: GitHubErrorCode,
    readonly retryAfterSeconds?: number,
  ) {
    super(`GitHub API request failed (${code}).`);
    this.name = 'GitHubApiError';
  }
}
