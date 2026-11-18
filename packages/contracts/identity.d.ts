export interface AuthSessionDto {
  readonly user: {
    readonly id: string;
    readonly githubUserId: string;
    readonly login: string;
  };
  readonly workspace: { readonly id: string };
  readonly expiresAt: string;
}
