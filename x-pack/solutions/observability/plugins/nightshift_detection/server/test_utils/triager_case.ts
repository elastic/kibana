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
} from '../lib/judge_case/detection_case_builder';
import type { EvidenceReader } from '../lib/judge_case/evidence_reader';
import type { ReadEvidenceResult } from '../lib/judge_case/evidence_types';
import type { JudgeCase } from '../lib/judge_case/judge_case_types';

const FOUND_QUERY = 'FROM logs-* | WHERE log.level == "error" | LIMIT 5';

/**
 * A join case with one evidence item of each status and one candidate: E1 found, E2 empty, E3
 * errored, E4 skipped. Only what the triager reads is filled in.
 */
export const triagerCase = {
  kind: 'join',
  signal: {},
  candidates: [{ event: { id: 'event-1' }, relation: 'same_entity', score: 6, reasons: [] }],
  evidence: [
    { id: 'E1', query: FOUND_QUERY, result: 'found' },
    { id: 'E2', query: 'FROM a', result: 'empty' },
    { id: 'E3', query: 'FROM b', result: 'error', reason: 'timeout', message: 'timed out' },
    { id: 'E4', result: 'skipped', reason: 'case_budget' },
  ],
} as unknown as JudgeCase;

/** A reader that answers every query with `result`, and counts how often it was asked. */
export const fakeReader = (result: ReadEvidenceResult): EvidenceReader & { reads: number } => {
  const reader = {
    reads: 0,
    read: async () => {
      reader.reads += 1;
      return result;
    },
    stats: () => ({ max_queries: 40, started: reader.reads, skipped: 0 }),
  };
  return reader;
};

/** `triagerCase` as its attachment holds it, with the rows of E1 read at build time. */
export const detectionCaseData = (
  overrides: Partial<DetectionCaseData> = {}
): DetectionCaseData => ({
  source_id: 'source-1',
  detection_id: 'detection-1',
  case: triagerCase,
  rows: { E1: [{ message: 'boom' }, { message: 'bang' }] },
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
            result: 'found',
          },
        ],
      } as unknown as JudgeCase,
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
