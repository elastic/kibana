/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dedent from 'dedent';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  ASSESSMENT_NOTE_ROLE_RULE,
  CONFIDENCE_CONTRACT_RULE,
  NO_RAW_SENSITIVE_VALUES_RULE,
  SEVERITY_CONTRACT_RULE,
  SEVERITY_OPTIONS,
  SUMMARY_ROLE_RULE,
  SYMPTOM_HYPOTHESIS_ROLE_RULE,
} from '@kbn/significant-events-schema';
import type { Severity } from '@kbn/significant-events-schema';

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
  /** Evidence ids are short tokens (`E<n>`); the grounding tools' evidence scope takes the same bound. */
  evidence_id_max_length: 64,
  /** Engine event ids; longer than any id the engine writes. */
  event_id_max_length: 128,
} as const;

export const TRIAGER_VERDICTS = ['confirms', 'refutes', 'off_topic', 'inconclusive'] as const;

/**
 * The severities of a significant event, least severe first so the model reads them as a scale.
 * Taken from `SEVERITY_OPTIONS` (most severe first), so the triager cannot answer a severity an
 * event has no use for.
 */
export const TRIAGER_SEVERITIES: readonly Severity[] = [...SEVERITY_OPTIONS].reverse();

export const IMPACT_ROLES = ['origin', 'affected', 'unknown'] as const;

/** Starts the ref set of one read of a source or a sample: `logs-` and six hex digits of its query hash. */
export const LOGS_REF_SET_PREFIX = 'logs-';

/**
 * A row or pattern the triager cites: `<set>#<index>`, the index 1-based, as a grounding tool
 * returned it, such as `E1-pattern#2` or `logs-1a2b3c#2`. The groups capture the set and
 * the index; neither takes a leading zero, so `E01-pattern#1` cannot stand in for `E1-pattern#1`.
 */
export const ROW_REF_PATTERN =
  /^(E[1-9][0-9]*-(?:pattern|example)|logs-[0-9a-f]{6})#([1-9][0-9]*)$/;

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
const VERDICT_NOTE_RULE = `The observed row signature and its measured size and reach, as observations only: the outcome the rows report, the level or status the lines carry, the reporting service and the component the lines are about (named separately when they differ), how many rows were read and their time span. Infer no cause or impact, do not repeat the verdict label, and do not describe how the rows were obtained. A figure that was not measured is noted in a few words. For \`inconclusive\`, why the rows could not settle it (empty, error or ambiguous).`;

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

  ### confidence

  ${CONFIDENCE_CONTRACT_RULE}

  ### severity

  ${SEVERITY_CONTRACT_RULE}

  ### verdict notes

  ${VERDICT_NOTE_RULE}

  ### Every text field

  ${NO_RAW_SENSITIVE_VALUES_RULE}
`;

const triagerVerdictSchema = lazySchema(() =>
  z
    .object({
      evidence_id: evidenceIdSchema,
      verdict: z.enum(TRIAGER_VERDICTS),
      note: textSchema.describe('Follows the verdict note contract in the instructions.'),
      /** The rows the verdict rests on. A `refutes` must cite at least one. */
      row_refs: rowRefsSchema.optional(),
    })
    .refine(
      ({ verdict, row_refs: rowRefs }) => verdict !== 'refutes' || (rowRefs?.length ?? 0) > 0,
      {
        message: 'a refutes verdict cites at least one row',
        path: ['row_refs'],
      }
    )
);

const triagerImpactSchema = lazySchema(() =>
  z.object({
    affected: z
      .array(
        z.object({
          name: z.string().min(1).max(256),
          kind: z.string().max(64),
          role: z.enum(IMPACT_ROLES),
          /** Copied from the lookup of this name in the case's source; absent without a lookup. */
          in_topology: z.boolean().nullable().optional(),
          evidence_ids: evidenceIdsSchema,
        })
      )
      .max(TRIAGER_ANSWER_LIMITS.max_affected),
    reach: z
      .object({
        // Counts; the numerator is at most the denominator.
        numerator: z.number().int().min(0),
        denominator: z.number().int().min(0),
        unit: z.string().max(64),
        evidence_ids: evidenceIdsSchema,
      })
      .refine(({ numerator, denominator }) => numerator <= denominator, {
        message: 'reach numerator is at most its denominator',
        path: ['numerator'],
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
    /** The rows behind a severity below the floor or `critical`, as the grounding tools returned them. */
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

/**
 * The most cases one batch run takes. Provisional: plan task 4 sets it to the smaller of this and
 * what a real batch fits in the attachment and the run timeout.
 */
export const TRIAGER_BATCH_MAX = 10 as const;

/**
 * What the triager answers for one case of a batch: the single-case answer, keyed by the case it
 * answers. Its `join_event_id` names an earlier case of the batch by its `detection_id`: one of the
 * case's candidates, which are the earlier cases it was scored against, or any other earlier case
 * whose rows the triager read as connected.
 */
export const triagerBatchAnswerSchema = lazySchema(() =>
  triagerAnswerSchema.extend({
    detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
  })
);

/** What the model is asked for on a batch: one answer per case. */
export const triagerBatchOutputSchema = lazySchema(() =>
  z.object({
    answers: z.array(triagerBatchAnswerSchema).min(1).max(TRIAGER_BATCH_MAX),
  })
);

/** The JSON schema handed to Agent Builder as a batch run's `outputSchema`. */
export const getTriagerBatchOutputSchema = (): Record<string, unknown> =>
  z.toJSONSchema(triagerBatchOutputSchema);
