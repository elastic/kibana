/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import {
  attachmentsOf,
  detectionBatchData,
  detectionCaseData,
} from '../../test_utils/triager_case';
import { createDetectionReadCaseEvidenceTool } from './tool';

const read = async (
  evidenceId: string,
  batch: unknown = detectionBatchData(),
  detectionId?: string
) => {
  const output = await createDetectionReadCaseEvidenceTool().handler(
    { evidence_id: evidenceId, ...(detectionId ? { detection_id: detectionId } : {}) },
    { attachments: attachmentsOf(batch) } as unknown as ToolHandlerContext
  );
  return 'results' in output ? output.results[0].data : undefined;
};

describe('detection_read_case_evidence', () => {
  it('returns the rows the case holds for a found item, with their row refs and its detection_id', async () => {
    expect(await read('E1')).toEqual({
      status: 'found',
      detection_id: 'detection-1',
      evidence_id: 'E1',
      rows: [
        { row_ref: 'E1#1', row: { message: 'boom' } },
        { row_ref: 'E1#2', row: { message: 'bang' } },
      ],
    });
  });

  it.each([
    ['an unknown id', 'E9', { status: 'unknown_evidence', evidence_id: 'E9' }],
    ['an empty item', 'E2', { status: 'empty', evidence_id: 'E2' }],
    ['an errored item', 'E3', { status: 'error', evidence_id: 'E3', reason: 'timeout' }],
    ['a skipped item', 'E4', { status: 'skipped', evidence_id: 'E4', reason: 'case_budget' }],
  ])('returns a typed result, not a throw, for %s', async (_name, id, expected) => {
    expect(await read(id)).toEqual({ ...expected, detection_id: 'detection-1' });
  });

  it('returns empty for a found item whose rows the case does not hold', async () => {
    expect(await read('E1', detectionBatchData([detectionCaseData({ rows: {} })]))).toEqual({
      status: 'empty',
      detection_id: 'detection-1',
      evidence_id: 'E1',
    });
  });

  it.each([
    ['no detection case', null],
    ['a detection case that does not parse', { cases: [{ source_id: 'source-1' }] }],
  ])('returns no_case for a conversation with %s', async (_name, batch) => {
    expect(await read('E1', batch)).toEqual({ status: 'no_case' });
  });

  describe('in a batch of several cases', () => {
    const batch = detectionBatchData([
      detectionCaseData({ detection_id: 'detection-1' }),
      detectionCaseData({ detection_id: 'detection-2', rows: { E1: [{ message: 'other' }] } }),
    ]);

    it.each([
      ['no detection_id', undefined],
      ['a detection_id outside the batch', 'detection-9'],
    ])('returns no_case for %s', async (_name, detectionId) => {
      expect(await read('E1', batch, detectionId)).toEqual({ status: 'no_case' });
    });

    it('reads the rows of the case the detection_id names, though evidence ids repeat', async () => {
      expect(await read('E1', batch, 'detection-2')).toEqual({
        status: 'found',
        detection_id: 'detection-2',
        evidence_id: 'E1',
        rows: [{ row_ref: 'E1#1', row: { message: 'other' } }],
      });
    });
  });
});
