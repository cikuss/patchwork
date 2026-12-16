import { z } from 'zod';

export const SUPERVISOR = 'supervisor';

export const agentErrorPayloadSchema = z.object({
  error: z.string().min(1),
});

export const kickoffPayloadSchema = z.object({
  spec: z.string().min(1),
  maxRounds: z.number().int().min(0).max(3),
});

/** What agents post to each other: free text plus messages forwarded by reference. */
export const agentMessagePayloadSchema = z.object({
  body: z.string().min(1),
  attachments: z.array(z.string().uuid()).default([]),
});

export const checkResultSchema = z.object({
  command: z.string().min(1),
  passed: z.boolean(),
  output: z.string(),
});

export const checkReportSchema = z.object({
  passed: z.boolean(),
  checks: z.array(checkResultSchema),
});

/**
 * The integrator writes the summary; the check report is produced by code at submit time, so
 * the final message cannot claim a green build that did not happen.
 */
export const finalPayloadSchema = z.object({
  summary: z.string().min(1),
  notes: z.array(z.string()),
  workspace: z.string().min(1),
  checks: checkReportSchema,
});

export type KickoffPayload = z.infer<typeof kickoffPayloadSchema>;
export type CheckResult = z.infer<typeof checkResultSchema>;
export type CheckReport = z.infer<typeof checkReportSchema>;
export type FinalPayload = z.infer<typeof finalPayloadSchema>;
