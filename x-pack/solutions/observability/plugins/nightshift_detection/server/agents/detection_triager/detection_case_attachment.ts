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
import {
  TRIAGER_ANSWER_LIMITS,
  TRIAGER_BATCH_MAX,
  getTriagerBatchOutputSchema,
} from '../../../common/detection_triager_answer';
import { getInvalidCaseOriginMessage } from '../../lib/error_messages';
import { UNMAPPED_REASON_MAX_LENGTH } from '../../lib/judge_case/detection_case_builder';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import type { CaseEvidence, JudgeCase } from '../../lib/judge_case/judge_case_types';

/** One case, with its planned evidence queries, and the answer schema fit under it. */
const MAX_CASE_CONTENT_LENGTH = 120_000;
/** A batch holds up to `TRIAGER_BATCH_MAX` cases, each within its own limit. */
const MAX_CONTENT_LENGTH = MAX_CASE_CONTENT_LENGTH * TRIAGER_BATCH_MAX;
const MAX_ID_LENGTH = 1_024;

/**
 * A case as the builder writes it: a kind, a signal and evidence items with an id and a query.
 * `query` is optional because an item skipped for the budget in an earlier attachment has none.
 */
const judgeCaseShape = lazySchema(() =>
  z.looseObject({
    kind: z.string().max(64),
    signal: z.looseObject({}),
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
    source_id: z.string().min(1).max(MAX_ID_LENGTH),
    detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
    case: z.custom<AttachedJudgeCase>((value) => judgeCaseShape.safeParse(value).success, {
      message: 'case is not a judge case',
    }),
  })
);

const caseDetectionsSchema = lazySchema(() =>
  z.array(caseDetectionSchema).min(1).max(TRIAGER_BATCH_MAX)
);

const detectionBatchDataSchema = lazySchema(() =>
  z
    .object({
      plan: z
        .object({ detections: caseDetectionsSchema, asOf: z.number().int().nonnegative() })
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
 * The triager's input. A caller adds it with its detections as its `origin`: a JSON array of up to
 * `TRIAGER_BATCH_MAX` detections, or one detection, which is a batch of one. The server builds
 * the plans at resolution and reads their evidence as the viewer when rendering the batch.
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
        .catch(() => undefined);
      if (!summaries) {
        return { type: 'text', value: 'Detection case access or plan verification failed.' };
      }
      return {
        type: 'text',
        value: JSON.stringify({
          task: `Triage ${data.cases.length} cases. Use attached summaries and follow same_as to shared evidence. Use the native log tools with the case's detection_id for gaps.`,
          version: 1,
          cases: parsed.data.cases.map(
            ({ detection_id: detectionId, source_id: sourceId, case: judgeCase }) => ({
              detection_id: detectionId,
              source_id: sourceId,
              case: {
                ...judgeCase,
                evidence: judgeCase.evidence.map((item) => {
                  const { series: _series, history: _history, query, ...metadata } = item;
                  const summary = summaries.get(item);
                  if (summary?.status === 'found') {
                    const { columns: _columns, columns_omitted: _omitted, ...compact } = summary;
                    return { ...metadata, summary: compact };
                  }
                  return { ...metadata, summary, query: item.same_as ? undefined : query };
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
