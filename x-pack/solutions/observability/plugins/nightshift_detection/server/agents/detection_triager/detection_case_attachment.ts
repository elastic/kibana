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
import { getTriagerOutputSchema } from '../../../common/detection_triager_answer';
import { getInvalidCaseOriginMessage } from '../../lib/error_messages';
import type {
  DetectionCaseBuilder,
  DetectionCaseData,
} from '../../lib/judge_case/detection_case_builder';
import { EVIDENCE_MAX_ROWS } from '../../lib/judge_case/evidence_types';
import type { JudgeCase } from '../../lib/judge_case/judge_case_types';

/** The case, its evidence budget included, and the answer schema fit under it. */
const MAX_CONTENT_LENGTH = 120_000;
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
    detection_id: z.string().min(1).max(MAX_ID_LENGTH),
    case: z.custom<JudgeCase>(isJudgeCase, { message: 'case is not a judge case' }),
    rows: z.record(
      z.string(),
      z
        .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
        .max(EVIDENCE_MAX_ROWS)
    ),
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
 * The case of the conversation's detection-case attachment, the one the triager reads. Undefined
 * when the conversation has none.
 */
export const getDetectionCase = (
  attachments: AttachmentStateManager
): DetectionCaseData | undefined => {
  const attachment = attachments
    .getActive()
    .find(({ type }) => type === NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE);
  if (!attachment) return undefined;
  const parsed = detectionCaseDataSchema.safeParse(attachments.get(attachment.id)?.data.data);
  return parsed.success ? parsed.data : undefined;
};

/**
 * The triager's input. A caller adds it with a detection as its `origin`; the server builds the
 * case and reads the rows of its evidence then, so the tools read rows from the attachment and
 * never run a query. Read-only: nothing in a run may change the case it is judged on.
 */
export const createDetectionCaseAttachmentType = ({
  getBuilder,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
}): AttachmentTypeDefinition<
  typeof NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
  DetectionCaseData
> => ({
  id: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
  isReadonly: true,
  maxContentLength: MAX_CONTENT_LENGTH,
  validate: (input) => {
    const parsed = detectionCaseDataSchema.safeParse(input);
    return parsed.success
      ? { valid: true, data: parsed.data }
      : { valid: false, error: parsed.error.message };
  },
  resolve: async (origin, { request, spaceId }) => {
    const detection = caseDetectionSchema.safeParse(parseOrigin(origin));
    if (!detection.success) {
      throw new Error(getInvalidCaseOriginMessage({ reason: detection.error.message }));
    }
    return getBuilder().build({ request, spaceId, detection: detection.data });
  },
  format: ({ data }) => ({
    getRepresentation: () => ({
      type: 'text',
      value: [
        'The detection case to triage, as JSON. Read the rows of a `found` evidence item with `detection_read_case_evidence`.',
        JSON.stringify(data.case),
        'Answer with one JSON object that matches this schema, and nothing else:',
        JSON.stringify(getTriagerOutputSchema()),
      ].join('\n\n'),
    }),
  }),
});
