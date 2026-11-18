import { z } from 'zod';
import { githubIdSchema } from './github.schemas.js';

export const workspaceSchema = z.object({ workspaceId: z.uuid() });
export const installationParamsSchema = workspaceSchema.extend({ installationId: z.uuid() });
export const connectSchema = z.object({ githubInstallationId: githubIdSchema }).strict();

const repositoryCursorSchema = z
  .string()
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/)
  .transform((value): unknown => {
    try {
      return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
  })
  .pipe(z.object({ installationId: z.uuid(), id: z.uuid() }).strict());

export const repositoryPageQuerySchema = z
  .object({
    limit: z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .transform(Number)
      .pipe(z.number().max(100))
      .default(20),
    cursor: repositoryCursorSchema.optional(),
  })
  .strict();

export type RepositoryPageQuery = z.output<typeof repositoryPageQuerySchema>;
