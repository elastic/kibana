/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { investigationEvidenceSchema, MAX_EVIDENCE_TEXT_LENGTH } from '../evidence/evidence';
import { userSchema } from '../user';
import {
  HYPOTHESIS_CHECK_OUTCOMES,
  HYPOTHESIS_STATUSES,
  MAX_HYPOTHESES,
  MAX_HYPOTHESIS_CHECKS,
  MAX_HYPOTHESIS_EVIDENCE,
  MAX_HYPOTHESIS_UNKNOWNS,
} from './constants';

const MAX_ID_LENGTH = 256;
const MAX_TIMESTAMP_LENGTH = 64;

export const hypothesisStatusSchema = z.enum(HYPOTHESIS_STATUSES);
export type HypothesisStatus = z.infer<typeof hypothesisStatusSchema>;

export const hypothesisCheckOutcomeSchema = lazySchema(() => z.enum(HYPOTHESIS_CHECK_OUTCOMES));
export type HypothesisCheckOutcome = z.infer<typeof hypothesisCheckOutcomeSchema>;

/**
 * One check behind a hypothesis: what was expected if it is true, and what was found. The
 * descriptions are also what the agent reads when it calls the `set_hypotheses` tool.
 */
export const hypothesisCheckSchema = lazySchema(() =>
  z.object({
    expected: z
      .string()
      .min(1)
      .max(MAX_EVIDENCE_TEXT_LENGTH)
      .describe(
        'What should be true if the hypothesis holds, even when it is dismissed, in plain words.'
      ),
    found: z
      .string()
      .max(MAX_EVIDENCE_TEXT_LENGTH)
      .describe(
        'What the data showed, with the ids and numbers, or why it was not tested. Markdown.'
      ),
    outcome: hypothesisCheckOutcomeSchema.describe(
      'Compares the data with expected, never with the status: "supports" when the data matched expected, "contradicts" when it did not, "inconclusive" when it was looked at but cannot show either way, "not_tested" only when the data for it was not looked at. Once it was, "supports" or "contradicts" whenever the data shows whether expected held, even when that does not settle the hypothesis; "inconclusive" only when it cannot, such as a search that returned nothing where absence proves nothing. The checks that ruled out a dismissed hypothesis are "contradicts".'
    ),
  })
);
export type HypothesisCheck = z.infer<typeof hypothesisCheckSchema>;

/**
 * One candidate cause and where the investigation stands on it. The descriptions are also what
 * the agent reads when it calls the `set_hypotheses` tool.
 */
export const hypothesisSchema = lazySchema(() =>
  z.object({
    candidate: z
      .string()
      .min(1)
      .max(MAX_EVIDENCE_TEXT_LENGTH)
      .describe('The candidate cause under consideration, stated concretely.'),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .describe(
        'How likely this is the cause, from 0 to 1, whatever the status: readers see "90% likely the cause", so a dismissed hypothesis is near 0.'
      ),
    status: hypothesisStatusSchema.describe(
      '"investigating" while open, "dismissed" once ruled out, "confirmed" for the root cause.'
    ),
    reason: z
      .string()
      .max(MAX_EVIDENCE_TEXT_LENGTH)
      .optional()
      .describe(
        'One sentence: why it was dismissed or confirmed, or why it is still open. Markdown.'
      ),
    checks: z
      .array(hypothesisCheckSchema)
      .max(MAX_HYPOTHESIS_CHECKS)
      .optional()
      .describe('How it was tested: one entry per check, what was expected and what was found.'),
    unknowns: z
      .array(z.string().max(MAX_EVIDENCE_TEXT_LENGTH))
      .max(MAX_HYPOTHESIS_UNKNOWNS)
      .optional()
      .describe(
        'Blind spots: what the agent could not see, one short sentence each. Markdown. Leave out when there are none.'
      ),
    evidence: z
      .array(investigationEvidenceSchema)
      .max(MAX_HYPOTHESIS_EVIDENCE)
      .optional()
      .describe(
        'What the status rests on, ideally a chart of the signal that confirms or rules it out, with the moment the hypothesis points to annotated.'
      ),
  })
);
export type Hypothesis = z.infer<typeof hypothesisSchema>;

export const hypothesesListSchema = z.array(hypothesisSchema).max(MAX_HYPOTHESES);

/** Stored hypotheses document: the full current list, replaced on every write. */
export const investigationHypothesesSchema = z.object({
  id: z.string().max(MAX_ID_LENGTH),
  spaceId: z.string().max(MAX_ID_LENGTH),
  conversationId: z.string().max(MAX_ID_LENGTH),
  hypotheses: hypothesesListSchema,
  createdAt: z.string().max(MAX_TIMESTAMP_LENGTH),
  createdBy: userSchema.optional(),
  updatedAt: z.string().max(MAX_TIMESTAMP_LENGTH).optional(),
});
export type InvestigationHypotheses = z.infer<typeof investigationHypothesesSchema>;
