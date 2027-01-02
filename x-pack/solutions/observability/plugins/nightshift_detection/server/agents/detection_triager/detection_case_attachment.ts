/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type {
  AttachmentStateManager,
  AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import {
  NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
  caseDetectionSchema,
} from '../../../common/detection_case';
import { MAX_TEXT_LENGTH } from '../../../common/detection_signal';
import {
  TRIAGER_ANSWER_LIMITS,
  TRIAGER_BATCH_MAX,
  getTriagerBatchOutputSchema,
} from '../../../common/detection_triager_answer';
import {
  DETECTION_GROUNDING_FAILURE,
  DETECTION_PLAN_MISMATCH,
  getInvalidCaseOriginMessage,
} from '../../lib/error_messages';
import type { HistoryRead } from '../../lib/grounding/types';
import { EvidencePlanMismatchError } from '../../lib/errors/evidence_plan_mismatch_error';
import { UNMAPPED_REASON_MAX_LENGTH } from '../../lib/judge_case/detection_case_builder';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import type { CaseEvidence, JudgeCase } from '../../lib/judge_case/judge_case_types';
import { GROUNDING_BOUNDS } from '../../lib/grounding/grounding_limits';

/** One case, with its planned evidence queries, and the answer schema fit under it. */
const MAX_CASE_CONTENT_LENGTH = 120_000;
/** A batch holds up to `TRIAGER_BATCH_MAX` cases, each within its own limit. */
const MAX_CONTENT_LENGTH = MAX_CASE_CONTENT_LENGTH * TRIAGER_BATCH_MAX;
const MAX_ID_LENGTH = 1_024;

const getHistoryStatus = (
  plan: CaseEvidence['history'],
  read: HistoryRead['history']
): 'no_plan' | 'available' | 'unknown' | 'measured' | 'timed_out' | 'unavailable' => {
  if (!plan) return 'no_plan';
  if (plan.on_demand) return 'available';
  if (!read) return 'unknown';
  if ('digest' in read) return 'measured';
  return read.reason === 'timed_out' ? 'timed_out' : 'unavailable';
};

/**
 * A case as the builder writes it: a kind, a signal and evidence items with an id and a query.
 * `query` is optional because an item skipped for the budget in an earlier attachment has none.
 */
const judgeCaseShape = lazySchema(() =>
  z.looseObject({
    kind: z.string().max(64),
    signal: z.looseObject({}),
    assigned_event: z
      .object({
        event_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
        relationship: z.enum(['joined', 'reopened']),
      })
      .optional(),
    candidates: z
      .array(
        z.looseObject({
          event: z.looseObject({
            members: z
              .array(
                z.looseObject({
                  evidence_id: z
                    .string()
                    .max(TRIAGER_ANSWER_LIMITS.evidence_id_max_length)
                    .optional(),
                })
              )
              .max(TRIAGER_ANSWER_LIMITS.max_verdicts),
          }),
        })
      )
      .max(TRIAGER_ANSWER_LIMITS.max_verdicts)
      .optional(),
    evidence: z
      .array(
        z.looseObject({
          id: z.string().max(TRIAGER_ANSWER_LIMITS.evidence_id_max_length),
          same_as: z
            .object({
              detection_id: z.string().max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
              evidence_id: z.string().max(TRIAGER_ANSWER_LIMITS.evidence_id_max_length),
            })
            .optional(),
          query: z.string().max(MAX_CASE_CONTENT_LENGTH).optional(),
          series: z
            .object({
              query: z.string().max(MAX_CASE_CONTENT_LENGTH),
              split_at: z.iso.datetime(),
            })
            .optional(),
          history: z
            .object({
              query: z.string().max(MAX_CASE_CONTENT_LENGTH),
              data_start_query: z.string().max(MAX_CASE_CONTENT_LENGTH),
              on_demand: z.literal(true).optional(),
            })
            .optional(),
        })
      )
      .max(TRIAGER_ANSWER_LIMITS.max_verdicts),
  })
);

type AttachedJudgeCase = Omit<JudgeCase, 'evidence'> & {
  evidence: Array<{
    same_as?: CaseEvidence['same_as'];
    id: string;
    query?: string;
    series?: CaseEvidence['series'];
    history?: CaseEvidence['history'];
  }>;
};

const detectionCaseDataSchema = lazySchema(() =>
  z.object({
    source_id: z.string().min(1).max(MAX_ID_LENGTH).optional(),
    detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
    case: z.custom<AttachedJudgeCase>((value) => judgeCaseShape.safeParse(value).success, {
      message: 'case is not a judge case',
    }),
  })
);

const caseDetectionsSchema = lazySchema(() =>
  z.array(caseDetectionSchema).min(1).max(TRIAGER_BATCH_MAX)
);

const signalEvidenceRefSchema = lazySchema(() =>
  z.object({
    caseId: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
    strategy: z.string().min(1).max(MAX_TEXT_LENGTH),
    strategyVersion: z.number().int().min(1),
    fingerprint: z.string().min(1).max(MAX_TEXT_LENGTH),
    source_id: z.string().min(1).max(MAX_ID_LENGTH).optional(),
    bucketStart: z.number().int(),
    fromQueue: z
      .literal(true)
      .optional()
      .describe('Read a pending engine signal from its space’s triage queue.'),
  })
);

const detectionBatchDataSchema = lazySchema(() =>
  z
    .object({
      plan: z
        .union([
          z.object({ detections: caseDetectionsSchema, asOf: z.number().int().nonnegative() }),
          z.object({
            signals: z.array(signalEvidenceRefSchema).min(1).max(TRIAGER_BATCH_MAX),
            memberSignals: z.array(signalEvidenceRefSchema).max(TRIAGER_BATCH_MAX).optional(),
          }),
        ])
        .optional(),
      cases: z.array(detectionCaseDataSchema).min(1).max(TRIAGER_BATCH_MAX),
      unmapped: z
        .array(
          z.object({
            detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
            reason: z.string().max(UNMAPPED_REASON_MAX_LENGTH),
          })
        )
        .max(TRIAGER_BATCH_MAX)
        .optional(),
    })
    .refine(({ cases }) => new Set(cases.map(({ detection_id: id }) => id)).size === cases.length, {
      message: 'two cases share a detection_id',
    })
);

type AttachedBatch = z.infer<typeof detectionBatchDataSchema>;

const parseOrigin = (origin: string): unknown => {
  try {
    return JSON.parse(origin);
  } catch (error) {
    throw new Error(
      getInvalidCaseOriginMessage({ reason: error instanceof Error ? error.message : 'not JSON' })
    );
  }
};

/**
 * The batches of the conversation's active detection-case attachments, each with its cases and
 * their own `detection_id`. An attachment whose data is not a valid batch (too many cases, or two
 * cases that share an id) is left out.
 */
export const getDetectionBatches = (attachments: AttachmentStateManager): AttachedBatch[] =>
  attachments
    .getActive()
    .filter(({ type }) => type === NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE)
    .flatMap(({ id }) => {
      const parsed = detectionBatchDataSchema.safeParse(attachments.get(id)?.data.data);
      return parsed.success ? [parsed.data] : [];
    });

/**
 * One case of the conversation's batches, for a tool call. `detectionId` names it, in whichever
 * batch holds it; when several batches hold the id (a caller sent the same detection again), the
 * newest one wins. With no id, a case is read only when it is the only one across all batches.
 * Undefined otherwise: the tools answer `no_case` and read nothing.
 */
export const getBatchCase = (
  attachments: AttachmentStateManager,
  detectionId?: string
): AttachedBatch['cases'][number] | undefined => {
  const cases = getDetectionBatches(attachments).flatMap((batch) => batch.cases);
  if (detectionId === undefined) {
    return cases.length === 1 ? cases[0] : undefined;
  }
  return cases.findLast(({ detection_id: id }) => id === detectionId);
};

/**
 * The triager's input. Callers can attach built cases or supply detections as JSON in `origin`.
 * Evidence is read as the viewer when rendering the batch.
 */
export const createDetectionCaseAttachmentType = ({
  getBuilder,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
}): AttachmentTypeDefinition<typeof NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE, AttachedBatch> => ({
  id: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
  isReadonly: true,
  maxContentLength: MAX_CONTENT_LENGTH,
  validate: (input) => {
    const parsed = detectionBatchDataSchema.safeParse(input);
    return parsed.success
      ? { valid: true, data: parsed.data }
      : { valid: false, error: parsed.error.message };
  },
  resolve: async (origin, { request, spaceId }) => {
    const parsedOrigin = parseOrigin(origin);
    const detections = caseDetectionsSchema.safeParse(
      Array.isArray(parsedOrigin) ? parsedOrigin : [parsedOrigin]
    );
    if (!detections.success) {
      throw new Error(getInvalidCaseOriginMessage({ reason: detections.error.message }));
    }
    return getBuilder().buildBatch({ request, spaceId, detections: detections.data });
  },
  format: ({ data }, { request, spaceId }) => ({
    getRepresentation: async () => {
      const parsed = detectionBatchDataSchema.safeParse(data);
      if (!parsed.success) return { type: 'text', value: 'Invalid detection batch.' };
      const summaries = await getBuilder()
        .groundBatch({ request, spaceId, ...parsed.data })
        .catch((error: unknown) =>
          error instanceof EvidencePlanMismatchError
            ? DETECTION_PLAN_MISMATCH
            : DETECTION_GROUNDING_FAILURE
        );
      if (typeof summaries === 'string') {
        return { type: 'text', value: summaries };
      }
      return {
        type: 'text',
        value: JSON.stringify({
          task: `Triage ${data.cases.length} cases. Use attached summaries and follow same_as to shared evidence. Use the native log tools with the case's detection_id for gaps.`,
          version: 1,
          history_window_days: { default: GROUNDING_BOUNDS.default_history_days, retry: 1 },
          cases: parsed.data.cases.map(
            ({ detection_id: detectionId, source_id: sourceId, case: judgeCase }) => ({
              detection_id: detectionId,
              source_id: sourceId,
              case: {
                ...judgeCase,
                evidence: judgeCase.evidence.map((item) => {
                  const { series: _series, history, query, ...metadata } = item;
                  const summary = summaries.get(item);
                  const historyRead = summary && 'history' in summary ? summary.history : undefined;
                  const historyState = {
                    ...metadata,
                    ...(!item.same_as && {
                      history_status: getHistoryStatus(history, historyRead),
                    }),
                  };
                  if (summary?.status === 'found') {
                    const { columns: _columns, columns_omitted: _omitted, ...compact } = summary;
                    return { ...historyState, summary: compact };
                  }
                  return { ...historyState, summary, query: item.same_as ? undefined : query };
                }),
              },
            })
          ),
          response:
            'Return one JSON object with an answers array in detection order, including joined cases.',
          detection_ids: parsed.data.cases.map(({ detection_id: id }) => id),
          schema: getTriagerBatchOutputSchema(),
        }),
      };
    },
  }),
});
