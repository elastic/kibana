/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type {
  AttachmentResolveContext,
  AttachmentStateManager,
} from '@kbn/agent-builder-server/attachments';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../../common/detection_case';
import { TRIAGER_ANSWER_LIMITS, TRIAGER_BATCH_MAX } from '../../../common/detection_triager_answer';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import {
  attachmentsOf,
  detectionBatchData,
  detectionCaseData,
} from '../../test_utils/triager_case';
import { createDetectionCaseAttachmentType, getBatchCase } from './detection_case_attachment';

const DETECTION = {
  '@timestamp': '2026-11-13T10:05:00.000Z',
  detection_id: 'detection-1',
  rule_uuid: 'rule-1',
  rule_name: 'Checkout errors',
  source_id: 'source-1',
  change_point_type: 'spike',
  p_value: 0.001,
  change_point_at: '2026-11-13T10:00:00.000Z',
};

const setup = () => {
  const buildBatch = jest.fn().mockResolvedValue(detectionBatchData());
  const attachmentType = createDetectionCaseAttachmentType({
    getBuilder: () => ({ buildBatch }) as unknown as DetectionCaseBuilder,
  });
  const request = {} as KibanaRequest;
  const resolve = (origin: string) =>
    attachmentType.resolve?.(origin, { request, spaceId: 'space-1' } as AttachmentResolveContext);
  return { attachmentType, buildBatch, request, resolve };
};

describe('detection case attachment', () => {
  it("builds the batch from the detections in the origin, as the caller, in the caller's space", async () => {
    const { buildBatch, request, resolve } = setup();

    expect(
      await resolve(JSON.stringify([DETECTION, { ...DETECTION, detection_id: 'detection-2' }]))
    ).toEqual(detectionBatchData());
    expect(buildBatch).toHaveBeenCalledWith({
      request,
      spaceId: 'space-1',
      detections: [
        expect.objectContaining({ detection_id: 'detection-1' }),
        expect.objectContaining({ detection_id: 'detection-2' }),
      ],
    });
  });

  it('takes one detection as a batch of one', async () => {
    const { buildBatch, resolve } = setup();

    await resolve(JSON.stringify(DETECTION));

    expect(buildBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        detections: [expect.objectContaining({ detection_id: 'detection-1' })],
      })
    );
  });

  it.each([
    ['an origin that is not JSON', 'detection-1'],
    ['an origin that is not a detection', JSON.stringify({ detection_id: 'detection-1' })],
    ['an origin with no detection', JSON.stringify([])],
    [
      `an origin with more than ${TRIAGER_BATCH_MAX} detections`,
      JSON.stringify(
        Array.from({ length: TRIAGER_BATCH_MAX + 1 }, (_, index) => ({
          ...DETECTION,
          detection_id: `detection-${index}`,
        }))
      ),
    ],
    ['an empty detection_id', JSON.stringify({ ...DETECTION, detection_id: '' })],
    [
      'a detection_id over 128 characters',
      JSON.stringify({ ...DETECTION, detection_id: 'x'.repeat(129) }),
    ],
  ])('refuses %s without building a case', async (_name, origin) => {
    const { buildBatch, resolve } = setup();

    await expect(resolve(origin)).rejects.toThrow(/origin/i);
    expect(buildBatch).not.toHaveBeenCalled();
  });

  it('accepts a built batch and refuses data that is not one, or that repeats a detection_id', async () => {
    const { attachmentType } = setup();

    expect(await attachmentType.validate(detectionBatchData())).toMatchObject({ valid: true });
    expect(
      await attachmentType.validate(
        detectionBatchData([detectionCaseData({ case: { kind: 'new_event' } as never })])
      )
    ).toMatchObject({ valid: false });
    expect(
      await attachmentType.validate(detectionBatchData([detectionCaseData(), detectionCaseData()]))
    ).toMatchObject({ valid: false });
  });

  it.each([
    ['a kind over 64 characters', { kind: 'x'.repeat(65) }],
    [
      'too many evidence items',
      {
        evidence: Array.from({ length: TRIAGER_ANSWER_LIMITS.max_verdicts + 1 }, (_, index) => ({
          id: `E${index + 1}`,
        })),
      },
    ],
    [
      'an evidence id over the limit',
      { evidence: [{ id: 'x'.repeat(TRIAGER_ANSWER_LIMITS.evidence_id_max_length + 1) }] },
    ],
    ['a query over the case limit', { evidence: [{ id: 'E1', query: 'x'.repeat(120_001) }] }],
  ])('refuses a case with %s', async (_name, override) => {
    const { attachmentType } = setup();
    const { case: judgeCase } = detectionCaseData();

    expect(
      await attachmentType.validate(
        detectionBatchData([detectionCaseData({ case: { ...judgeCase, ...override } as never })])
      )
    ).toMatchObject({ valid: false });
  });

  it('accepts an earlier batch whose skipped item has no query', async () => {
    const { attachmentType } = setup();
    const { case: judgeCase } = detectionCaseData();

    expect(
      await attachmentType.validate(
        detectionBatchData([
          detectionCaseData({
            case: {
              ...judgeCase,
              evidence: [...judgeCase.evidence, { id: 'E9', result: 'skipped' } as never],
            },
          }),
        ])
      )
    ).toMatchObject({ valid: true });
  });
});

describe('getBatchCase', () => {
  const batch = detectionBatchData([
    detectionCaseData({ detection_id: 'detection-1' }),
    detectionCaseData({ detection_id: 'detection-2' }),
  ]);

  it('finds the case the detection_id names', () => {
    expect(getBatchCase(attachmentsOf(batch), 'detection-2')?.detection_id).toBe('detection-2');
  });

  it('needs no detection_id for a batch of one', () => {
    expect(getBatchCase(attachmentsOf(detectionBatchData()))?.detection_id).toBe('detection-1');
  });

  it('finds a case in a later batch, and needs no id only for one case across batches', () => {
    const later = detectionBatchData([detectionCaseData({ detection_id: 'detection-3' })]);
    const attachments = {
      getActive: () => [
        { id: 'case-1', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
        { id: 'case-2', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
      ],
      get: (id: string) => ({ data: { data: id === 'case-1' ? batch : later } }),
    } as unknown as AttachmentStateManager;

    expect(getBatchCase(attachments, 'detection-3')?.detection_id).toBe('detection-3');
    expect(getBatchCase(attachments, 'detection-1')?.detection_id).toBe('detection-1');
    expect(getBatchCase(attachments)).toBeUndefined();
  });

  it('skips an attachment that is not a valid batch and reads the others', () => {
    const attachments = {
      getActive: () => [
        { id: 'case-1', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
        { id: 'case-2', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
      ],
      get: (id: string) => ({ data: { data: id === 'case-1' ? { cases: [] } : batch } }),
    } as unknown as AttachmentStateManager;

    expect(getBatchCase(attachments, 'detection-2')?.detection_id).toBe('detection-2');
  });

  it('finds the newest case for a detection_id that two batches share', () => {
    const older = detectionBatchData([
      detectionCaseData({ detection_id: 'detection-1', source_id: 'older' }),
    ]);
    const newer = detectionBatchData([
      detectionCaseData({ detection_id: 'detection-1', source_id: 'newer' }),
    ]);
    const attachments = {
      getActive: () => [
        { id: 'case-1', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
        { id: 'case-2', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE },
      ],
      get: (id: string) => ({ data: { data: id === 'case-1' ? older : newer } }),
    } as unknown as AttachmentStateManager;

    expect(getBatchCase(attachments, 'detection-1')?.source_id).toBe('newer');
    expect(getBatchCase(attachments)).toBeUndefined();
  });

  it.each([
    ['no detection_id in a batch of several', undefined],
    ['a detection_id outside the batch', 'detection-9'],
  ])('finds nothing for %s', (_name, detectionId) => {
    expect(getBatchCase(attachmentsOf(batch), detectionId)).toBeUndefined();
  });
});
