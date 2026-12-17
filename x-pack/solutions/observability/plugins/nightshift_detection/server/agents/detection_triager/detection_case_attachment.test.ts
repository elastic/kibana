/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AttachmentResolveContext } from '@kbn/agent-builder-server/attachments';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import { detectionCaseData } from '../../test_utils/triager_case';
import { createDetectionCaseAttachmentType } from './detection_case_attachment';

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
  const build = jest.fn().mockResolvedValue(detectionCaseData());
  const attachmentType = createDetectionCaseAttachmentType({
    getBuilder: () => ({ build }) as unknown as DetectionCaseBuilder,
  });
  const request = {} as KibanaRequest;
  const resolve = (origin: string) =>
    attachmentType.resolve?.(origin, { request, spaceId: 'space-1' } as AttachmentResolveContext);
  return { attachmentType, build, request, resolve };
};

describe('detection case attachment', () => {
  it("builds the case from the detection in the origin, as the caller, in the caller's space", async () => {
    const { build, request, resolve } = setup();

    expect(await resolve(JSON.stringify(DETECTION))).toEqual(detectionCaseData());
    expect(build).toHaveBeenCalledWith({
      request,
      spaceId: 'space-1',
      detection: expect.objectContaining({ detection_id: 'detection-1' }),
    });
  });

  it.each([
    ['an origin that is not JSON', 'detection-1'],
    ['an origin that is not a detection', JSON.stringify({ detection_id: 'detection-1' })],
  ])('refuses %s without building a case', async (_name, origin) => {
    const { build, resolve } = setup();

    await expect(resolve(origin)).rejects.toThrow(/origin/i);
    expect(build).not.toHaveBeenCalled();
  });

  it('accepts a built case and refuses data that is not one', async () => {
    const { attachmentType } = setup();

    expect(await attachmentType.validate(detectionCaseData())).toMatchObject({ valid: true });
    expect(
      await attachmentType.validate(detectionCaseData({ case: { kind: 'new_event' } as never }))
    ).toMatchObject({ valid: false });
  });
});
