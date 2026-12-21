/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { detectionSchema } from '@kbn/significant-events-schema';
import { lazySchema, z } from '@kbn/zod/v4';
import { TRIAGER_ANSWER_LIMITS } from './detection_triager_answer';

/**
 * The conversation attachment the triager reads its cases from. A caller adds it by reference: the
 * attachment's `origin` is a JSON array of up to `TRIAGER_BATCH_MAX` detections, or one detection,
 * and the server builds one case per detection.
 */
export const NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE =
  'platform.nightshift_detection_case' as const;

/**
 * A significant-events detection as stored in `.significant_events-detections` (what Discovery
 * reads), without the fields derived at read time. Its `detection_id` is bounded as the case data
 * and the answer schema bound it, so an id the triager could not echo back fails before any query runs.
 */
export const caseDetectionSchema = lazySchema(() =>
  detectionSchema.omit({ processed: true, skip: true }).extend({
    detection_id: z.string().min(1).max(TRIAGER_ANSWER_LIMITS.event_id_max_length),
  })
);

export type CaseDetection = z.infer<typeof caseDetectionSchema>;

/**
 * Why a detection became no signal:
 * - `rule_not_found`: no rule-backed query of the detection's source has its rule id.
 * - `no_change_point`: the change point names no bucket (`stationary`, `non_stationary`).
 * - `query_not_countable`: the query's lines can't be compiled per bucket, usually because it is
 *   not filter-only; `note` says why.
 * - `invalid_signal`: the mapped signal failed the signal schema; `note` says how.
 */
export interface UnmappedDetection {
  detection_id: string;
  rule_uuid: string;
  reason: 'rule_not_found' | 'no_change_point' | 'query_not_countable' | 'invalid_signal';
  note?: string;
}
