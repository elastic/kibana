/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../common/detection_case';
import type {
  DetectionBatchData,
  DetectionCaseData,
} from '../lib/triager_case/detection_case_builder';
import type { TriagerCase } from '../lib/triager_case/triager_case_types';

/**
 * A join case with one candidate and three planned evidence items; E3 has the query of E1, which
 * another case of its batch planned first. Only what the triager reads is filled in.
 */
export const triagerCase = {
  kind: 'join',
  signal: {},
  candidates: [
    { event: { id: 'event-1', members: [] }, relation: 'same_entity', score: 6, reasons: [] },
  ],
  evidence: [
    { id: 'E1', query: 'FROM logs-* | WHERE log.level == "error"' },
    { id: 'E2', query: 'FROM a' },
    {
      id: 'E3',
      query: 'FROM b',
      same_as: { detection_id: 'detection-0', evidence_id: 'E1' },
    },
  ],
} as unknown as TriagerCase;

/** `triagerCase` as its attachment holds it. */
export const detectionCaseData = (
  overrides: Partial<DetectionCaseData> = {}
): DetectionCaseData => ({
  source_id: 'source-1',
  detection_id: 'detection-1',
  case: triagerCase,
  ...overrides,
});

/** A batch as the attachment holds it: `cases`, or the one case `detectionCaseData` builds. */
export const detectionBatchData = (
  cases: DetectionCaseData[] = [detectionCaseData()]
): DetectionBatchData => ({ cases });

/**
 * A batch a grounding tool can read: E1 selects a window, and the candidate event has a member in
 * `source-2`, which makes that source one the batch names.
 */
export const readableBatchData = (): DetectionBatchData =>
  detectionBatchData([
    detectionCaseData({
      case: {
        ...triagerCase,
        candidates: [{ event: { id: 'event-1', members: [{ source_id: 'source-2' }] } }],
        evidence: [
          {
            id: 'E1',
            query:
              'FROM logs-* | WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"',
          },
        ],
      } as unknown as TriagerCase,
    }),
  ]);

/** A conversation's attachments holding `data` as its detection batch; `null` is no attachment. */
export const attachmentsOf = (data: unknown): AttachmentStateManager => {
  const active =
    data === null ? [] : [{ id: 'case-1', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE }];
  return {
    getActive: () => active,
    get: (id: string) => (id === 'case-1' && data !== null ? { data: { data } } : undefined),
  } as unknown as AttachmentStateManager;
};
