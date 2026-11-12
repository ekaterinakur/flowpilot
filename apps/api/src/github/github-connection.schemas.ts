import { z } from 'zod';
import { githubIdSchema } from './github.schemas.js';

export const workspaceSchema = z.object({ workspaceId: z.uuid() });
export const installationParamsSchema = workspaceSchema.extend({ installationId: z.uuid() });
export const connectSchema = z.object({ githubInstallationId: githubIdSchema }).strict();
