import { z } from 'zod';
import { credentialSchema } from '../github/github.schemas.js';
import { opaqueTokenPattern } from './token.util.js';

export const oauthCallbackSchema = z.object({
  state: z.string().regex(opaqueTokenPattern),
  code: credentialSchema.optional(),
  error: z.string().max(100).optional(),
});
