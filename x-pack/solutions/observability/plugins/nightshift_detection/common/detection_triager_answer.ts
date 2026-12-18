/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dedent from 'dedent';
import type { RoundModelUsageStats } from '@kbn/agent-builder-common';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  ASSESSMENT_NOTE_ROLE_RULE,
  NO_RAW_SENSITIVE_VALUES_RULE,
  SUMMARY_ROLE_RULE,
  SYMPTOM_HYPOTHESIS_ROLE_RULE,
} from '@kbn/significant-events-schema';

/** The most each bounded part of the triager's answer may hold; the schema rejects more. */
export const TRIAGER_ANSWER_LIMITS = {
  title_max_length: 80,
  text_max_length: 1_000,
  /** The narrative fields follow Discovery's contracts, whose summary runs to three short paragraphs. */
  narrative_max_length: 2_000,
  summary_max_length: 4_000,
  max_verdicts: 50,
  max_affected: 20,
  max_gaps: 20,
  max_evidence_ids: 10,
  max_row_refs: 10,
  /** Evidence ids are short tokens (`E<n>`); `detection_read_case_evidence` takes the same bound. */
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
 * must cite a row in `severity_row_refs` that `detection_read_case_evidence` returned for this case. Without one,
 * validation corrects a lowering to the floor and `critical` to `high`, and returns the correction.
 */
export const TRIAGER_SEVERITY_FLOOR = 'medium' as const;

/**
 * A row the triager cites: `E<n>#<index>`, the index 1-based, as `detection_read_case_evidence` returned it. The
 * groups capture the evidence id and the index; neither takes a leading zero, so `E01#1` cannot
 * stand in for `E1#1`.
 */
export const ROW_REF_PATTERN = /^(E[1-9][0-9]*)#([1-9][0-9]*)$/;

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

const narrativeSchema = lazySchema(() =>
  z.string().max(TRIAGER_ANSWER_LIMITS.narrative_max_length)
);

/** How a verdict note reads, after Discovery's signal description contract, so both agents are graded alike. */
const VERDICT_NOTE_RULE = `The observed row signature and its measured size and reach, as observations only: the outcome the rows report, the level or status the lines carry, the reporting service and the component the lines are about (named separately when they differ), how many rows were read and their time span. Infer no cause or impact, do not repeat the verdict label, and do not describe how the rows were obtained. A figure that was not measured is said in a few words. For \`inconclusive\`, why the rows could not settle it (empty, error or ambiguous).`;

/**
 * The narrative field contracts, appended once to the triager's instructions. They are Discovery's
 * own (its write tool carries the same text), so the evals grade both agents against one contract.
 */
export const TRIAGER_FIELD_CONTRACTS = dedent`
  ## Field contracts

  ### summary

  ${SUMMARY_ROLE_RULE}

  ### symptom_hypothesis

  ${SYMPTOM_HYPOTHESIS_ROLE_RULE}

  ### assessment_note

  ${ASSESSMENT_NOTE_ROLE_RULE}

  ### verdict notes

  ${VERDICT_NOTE_RULE}

  ### Every text field

  ${NO_RAW_SENSITIVE_VALUES_RULE}
`;

const triagerVerdictSchema = lazySchema(() =>
  z.object({
    evidence_id: evidenceIdSchema,
    verdict: z.enum(TRIAGER_VERDICTS),
    note: textSchema.describe('Follows the verdict note contract in the instructions.'),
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
    /** The rows behind a severity below the floor or `critical`, as `detection_read_case_evidence` returned them. */
    severity_row_refs: rowRefsSchema.optional(),
    title: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.title_max_length),
    // The contracts live once in the instructions (FIELD_CONTRACTS), not here: the schema is sent on every turn.
    summary: z
      .string()
      .max(TRIAGER_ANSWER_LIMITS.summary_max_length)
      .describe('Follows the summary contract in the instructions.'),
    symptom_hypothesis: narrativeSchema
      .describe('Follows the symptom_hypothesis contract in the instructions.')
      .optional(),
    assessment_note: narrativeSchema
      .describe('Follows the assessment_note contract in the instructions.')
      .optional(),
    confidence: z.number().min(0).max(1).optional(),
    impact: triagerImpactSchema.optional(),
  })
);

export type TriagerAnswer = z.infer<typeof triagerAnswerSchema>;
export type TriagerVerdict = z.infer<typeof triagerVerdictSchema>;
export type TriagerSeverity = (typeof TRIAGER_SEVERITIES)[number];
export type TriagerVerdictValue = (typeof TRIAGER_VERDICTS)[number];

/** What the model calls of triager runs cost, summed from Agent Builder's round usage. */
export type TriagerModelUsage = Required<
  Pick<RoundModelUsageStats, 'llm_calls' | 'input_tokens' | 'output_tokens' | 'cached_input_tokens'>
>;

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
  'join_on_refuted_signal',
] as const;

export type ValidationCorrectionCode = (typeof VALIDATION_CORRECTION_CODES)[number];

/** One change validation made to an answer, returned next to it. */
export interface ValidationCorrection {
  code: ValidationCorrectionCode;
  /** Where in the answer, such as `verdicts[2]` or `severity`. */
  path: string;
  message: string;
}
