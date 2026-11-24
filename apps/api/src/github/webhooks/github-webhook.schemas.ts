import { z } from 'zod';
import { githubIdSchema } from '../github.schemas.js';

export const webhookHeadersSchema = z.object({
  'x-github-delivery': z.uuid().transform((id) => id.toLowerCase()),
  'x-github-event': z.string().regex(/^[a-z_]{1,64}$/),
});

export const webhookEnvelopeSchema = z.object({ action: z.string().min(1).max(64).optional() });
export const workflowConclusionSchema = z.object({
  workflow_run: z.object({ conclusion: z.string().max(32).nullable() }),
});
const githubTimestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const positiveInt = z.number().int().min(1).max(2147483647);

export const failedWorkflowSchema = z
  .object({
    action: z.literal('completed'),
    installation: z.object({ id: githubIdSchema }),
    repository: z.object({ id: githubIdSchema }),
    workflow_run: z.object({
      id: githubIdSchema,
      workflow_id: githubIdSchema,
      run_attempt: positiveInt,
      run_number: positiveInt,
      name: z.string().max(512).nullable(),
      event: z.string().min(1).max(64),
      status: z.literal('completed'),
      conclusion: z.enum(['failure', 'timed_out']),
      head_branch: z.string().max(255).nullable(),
      head_sha: z.string().regex(/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/),
      created_at: githubTimestamp,
      updated_at: githubTimestamp,
      run_started_at: githubTimestamp.nullable().optional(),
      repository: z.object({ id: githubIdSchema }),
    }),
  })
  .refine((value) => value.repository.id === value.workflow_run.repository.id);

export type FailedWorkflowPayload = z.output<typeof failedWorkflowSchema>;
export type WebhookHeaders = z.output<typeof webhookHeadersSchema>;
