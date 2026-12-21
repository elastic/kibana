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
import type {
  DetectionBatchData,
  DetectionCaseBuilder,
  DetectionCaseData,
} from '../../lib/judge_case/detection_case_builder';
import { EVIDENCE_MAX_ROWS } from '../../lib/judge_case/evidence_types';
import type { JudgeCase } from '../../lib/judge_case/judge_case_types';

/** One case, its evidence budget included, and the answer schema fit under it. */
const MAX_CASE_CONTENT_LENGTH = 120_000;
/** A batch holds up to `TRIAGER_BATCH_MAX` cases, each within its own budget. */
const MAX_CONTENT_LENGTH = MAX_CASE_CONTENT_LENGTH * TRIAGER_BATCH_MAX;
const MAX_ID_LENGTH = 1_024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A case as the builder writes it: a kind, a signal and evidence items with an id and a result. */
const isJudgeCase = (value: unknown): value is JudgeCase =>
  isRecord(value) &&
  typeof value.kind === 'string' &&
  isRecord(value.signal) &&
  Array.isArray(value.evidence) &&
  value.evidence.every(
    (item) => isRecord(item) && typeof item.id === 'string' && typeof item.result === 'string'
  );

const detectionCaseDataSchema = lazySchema(() =>
  z.object({
    source_id: z.string().min(1).max(MAX_ID_LENGTH),
    detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
    case: z.custom<JudgeCase>(isJudgeCase, { message: 'case is not a judge case' }),
    rows: z.record(
      z.string(),
      z
        .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
        .max(EVIDENCE_MAX_ROWS)
    ),
  })
);

const caseDetectionsSchema = lazySchema(() =>
  z.array(caseDetectionSchema).min(1).max(TRIAGER_BATCH_MAX)
);

const detectionBatchDataSchema = lazySchema(() =>
  z
    .object({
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
export const getDetectionBatches = (attachments: AttachmentStateManager): DetectionBatchData[] =>
  attachments
    .getActive()
    .filter(({ type }) => type === NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE)
    .flatMap(({ id }) => {
      const parsed = detectionBatchDataSchema.safeParse(attachments.get(id)?.data.data);
      return parsed.success ? [parsed.data] : [];
    });

/**
 * One case of the conversation's batches, for a tool call. `detectionId` names it, in whichever
 * batch holds it; with no id, a case is read only when it is the only one across all batches.
 * Undefined otherwise, and for an id that two cases share (it names no single case): the tools
 * answer `no_case` and read nothing.
 */
export const getBatchCase = (
  attachments: AttachmentStateManager,
  detectionId?: string
): DetectionCaseData | undefined => {
  const cases = getDetectionBatches(attachments).flatMap((batch) => batch.cases);
  if (detectionId === undefined) {
    return cases.length === 1 ? cases[0] : undefined;
  }
  const named = cases.filter(({ detection_id: id }) => id === detectionId);
  return named.length === 1 ? named[0] : undefined;
};

/**
 * The triager's input. A caller adds it with its detections as its `origin`: a JSON array of up to
 * `TRIAGER_BATCH_MAX` detections, or one detection, which is a batch of one. The server builds
 * each case and reads the rows of its evidence then, so the tools read rows from the attachment
 * and never run a query. Read-only: nothing in a run may change the cases it is judged on.
 */
export const createDetectionCaseAttachmentType = ({
  getBuilder,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
}): AttachmentTypeDefinition<
  typeof NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
  DetectionBatchData
> => ({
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
  format: ({ data }) => ({
    getRepresentation: () => ({
      type: 'text',
      value: [
        'The detection cases to triage, as JSON, each with its detection_id. Read the rows of a `found` evidence item with `detection_read_case_evidence`, passing the detection_id of its case.',
        JSON.stringify(
          data.cases.map(({ detection_id: detectionId, case: judgeCase }) => ({
            detection_id: detectionId,
            case: judgeCase,
          }))
        ),
        'Answer with one JSON object that matches this schema, and nothing else:',
        JSON.stringify(getTriagerBatchOutputSchema()),
      ].join('\n\n'),
    }),
  }),
});
