export interface SessionPrincipal {
  readonly sessionId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly githubUserId: string;
  readonly login: string;
  readonly expiresAt: Date;
}

export interface PreviousSession {
  readonly id: string;
  readonly token: string;
}
