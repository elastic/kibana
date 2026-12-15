/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** The most each bounded part of the triager's answer may hold; the schema rejects more. */
export const TRIAGER_ANSWER_LIMITS = {
  title_max_length: 80,
  text_max_length: 1_000,
  max_verdicts: 50,
  max_affected: 20,
  max_gaps: 20,
  max_evidence_ids: 10,
  max_row_refs: 10,
  /** Evidence ids are short tokens (`E<n>`); `read_evidence` takes the same bound. */
  evidence_id_max_length: 64,
  /** Engine event ids; longer than any id the engine writes. */
  event_id_max_length: 128,
} as const;

export const TRIAGER_VERDICTS = ['confirms', 'refutes', 'off_topic', 'inconclusive'] as const;

export const TRIAGER_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

export const IMPACT_ROLES = ['origin', 'affected', 'unknown'] as const;

/**
 * The severity the triager starts from. The triager decides the final severity, up or down, with
 * one limit (invariant 6 of the plan owns the rule): a severity below the floor, or `critical`,
 * must cite a row in `severity_row_refs` that `read_evidence` returned for this case. Without one,
 * validation corrects a lowering to the floor and `critical` to `high`, and returns the correction.
 */
export const TRIAGER_SEVERITY_FLOOR = 'medium' as const;

/** A row the triager cites: `E<n>#<index>`, the index 1-based, as `read_evidence` returned it. */
const ROW_REF_PATTERN = /^E[1-9][0-9]*#[1-9][0-9]*$/;

const rowRefsSchema = lazySchema(() =>
  z.array(z.string().regex(ROW_REF_PATTERN)).max(TRIAGER_ANSWER_LIMITS.max_row_refs)
);

const evidenceIdSchema = lazySchema(() =>
  z.string().min(1).max(TRIAGER_ANSWER_LIMITS.evidence_id_max_length)
);

const evidenceIdsSchema = lazySchema(() =>
  z.array(evidenceIdSchema).max(TRIAGER_ANSWER_LIMITS.max_evidence_ids)
);

const textSchema = lazySchema(() => z.string().max(TRIAGER_ANSWER_LIMITS.text_max_length));

const triagerVerdictSchema = lazySchema(() =>
  z.object({
    evidence_id: evidenceIdSchema,
    verdict: z.enum(TRIAGER_VERDICTS),
    note: textSchema,
    /** The rows the verdict rests on. A `refutes` must cite at least one. */
    row_refs: rowRefsSchema.optional(),
  })
);

const triagerImpactSchema = lazySchema(() =>
  z.object({
    affected: z
      .array(
        z.object({
          name: z.string().min(1).max(256),
          kind: z.string().max(64),
          role: z.enum(IMPACT_ROLES),
          /** Written by code from the dependency map; a value the triager writes is overwritten. */
          in_topology: z.boolean().nullable().optional(),
          evidence_ids: evidenceIdsSchema,
        })
      )
      .max(TRIAGER_ANSWER_LIMITS.max_affected),
    reach: z
      .object({
        // Counts; validation also checks that numerator <= denominator.
        numerator: z.number().int().min(0),
        denominator: z.number().int().min(0),
        unit: z.string().max(64),
        evidence_ids: evidenceIdsSchema,
      })
      .optional(),
    gaps: z
      .array(
        z.object({
          name: z.string().min(1).max(256),
          note: textSchema,
          evidence_ids: evidenceIdsSchema,
        })
      )
      .max(TRIAGER_ANSWER_LIMITS.max_gaps),
  })
);

/** What the triager answers for one case. */
export const triagerAnswerSchema = lazySchema(() =>
  z.object({
    verdicts: z.array(triagerVerdictSchema).max(TRIAGER_ANSWER_LIMITS.max_verdicts),
    join_event_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length).optional(),
    join_reason: textSchema.optional(),
    severity: z.enum(TRIAGER_SEVERITIES),
    severity_reason: textSchema,
    /** The rows behind a severity below the floor or `critical`, as `read_evidence` returned them. */
    severity_row_refs: rowRefsSchema.optional(),
    title: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.title_max_length),
    summary: textSchema,
    symptom_hypothesis: textSchema.optional(),
    assessment_note: textSchema.optional(),
    confidence: z.number().min(0).max(1).optional(),
    impact: triagerImpactSchema.optional(),
  })
);

export type TriagerAnswer = z.infer<typeof triagerAnswerSchema>;
export type TriagerVerdict = z.infer<typeof triagerVerdictSchema>;
export type TriagerSeverity = (typeof TRIAGER_SEVERITIES)[number];
export type TriagerVerdictValue = (typeof TRIAGER_VERDICTS)[number];

/** The JSON schema handed to Agent Builder as the run's `outputSchema`. */
export const getTriagerOutputSchema = (): Record<string, unknown> =>
  z.toJSONSchema(triagerAnswerSchema);

/**
 * Why validation changed an answer; closed so the activity log can list corrections without
 * parsing text. A citation of something the case or the tools never held (an unknown evidence id,
 * candidate or row ref) is not a correction: the answer is `invalid`.
 */
export const VALIDATION_CORRECTION_CODES = [
  'verdict_without_rows',
  'verdict_missing',
  'unsupported_refutation',
  'unsupported_lowering',
  'unsupported_critical',
  'in_topology_overwritten',
] as const;

export type ValidationCorrectionCode = (typeof VALIDATION_CORRECTION_CODES)[number];

/** One change validation made to an answer, returned next to it. */
export interface ValidationCorrection {
  code: ValidationCorrectionCode;
  /** Where in the answer, such as `verdicts[2]` or `severity`. */
  path: string;
  message: string;
}
