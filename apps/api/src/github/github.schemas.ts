import { z } from 'zod';

export const credentialSchema = z.string().min(1).max(4096).regex(/^\S+$/);
export const organizationNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9-]+$/)
  .max(100);
export const userCodeInputSchema = z.object({
  code: credentialSchema,
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  redirectUri: z.url().refine((value) => {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    );
  }),
});

// Octokit preserves large JSON integers as bigint. Never round them through Number.
export const githubIdSchema = z
  .union([
    z.bigint(),
    z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(BigInt),
    z.number().refine(Number.isSafeInteger).transform(BigInt),
  ])
  .refine((id) => id > 0n && id <= 9223372036854775807n)
  .transform(String);

const loginSchema = z.string().min(1);
export const userSchema = z.object({ id: githubIdSchema, login: loginSchema });
export const appSchema = z.object({ id: githubIdSchema, slug: z.string().min(1) });
export const installationSchema = z
  .object({
    id: githubIdSchema,
    app_id: githubIdSchema,
    account: z.object({
      id: githubIdSchema,
      login: loginSchema,
      type: z.enum(['User', 'Organization']),
    }),
    repository_selection: z.enum(['all', 'selected']),
    suspended_at: z.iso.datetime({ offset: true }).nullable(),
    permissions: z.record(z.string(), z.string()),
  })
  .transform((value) => ({
    id: value.id,
    appId: value.app_id,
    account: value.account,
    repositorySelection: value.repository_selection,
    suspendedAt: value.suspended_at,
    permissions: value.permissions,
  }));

export const repositorySchema = z
  .object({
    id: githubIdSchema,
    owner: z.object({ login: loginSchema }),
    name: z.string().min(1),
    full_name: z.string().min(1),
    default_branch: z.string().nullable().optional(),
    private: z.boolean(),
  })
  .transform((value) => ({
    id: value.id,
    owner: value.owner.login,
    name: value.name,
    fullName: value.full_name,
    defaultBranch: value.default_branch ?? null,
    isPrivate: value.private,
  }));

export const membershipSchema = z.object({
  state: z.enum(['active', 'pending']),
  role: z.enum(['admin', 'member']),
  organization: z.object({ id: githubIdSchema, login: loginSchema }),
  user: userSchema,
});

export const installationTokenSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.iso.datetime({ offset: true }),
});

export const userTokenSchema = z
  .object({
    access_token: z.string().min(1),
    token_type: z.literal('bearer'),
    expires_in: z.number().int().positive().optional(),
  })
  .transform((value) => ({
    accessToken: value.access_token,
    expiresAt: value.expires_in ? new Date(Date.now() + value.expires_in * 1000) : null,
  }));

export type GitHubUser = z.output<typeof userSchema>;
export type GitHubInstallation = z.output<typeof installationSchema>;
export type GitHubRepository = z.output<typeof repositorySchema>;
export type GitHubMembership = z.output<typeof membershipSchema>;
export type GitHubInstallationToken = z.output<typeof installationTokenSchema>;
