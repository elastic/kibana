/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_INSTANCE_ID } from '@kbn/rule-data-utils';
import { wrapSuppressedThresholdALerts } from './wrap_suppressed_threshold_alerts';
import { transformHitToAlert } from '../factories/utils/transform_hit_to_alert';
import { getSharedParamsMock } from '../__mocks__/shared_params';
import { getThresholdRuleParams } from '../../rule_schema/mocks';
import type { ThresholdCompositeBucket } from './types';

jest.mock('../factories/utils/transform_hit_to_alert', () => ({ transformHitToAlert: jest.fn() }));

const transformHitToAlertMock = transformHitToAlert as jest.Mock;

describe('wrapSuppressedThresholdALerts', () => {
  // Captured with object-hash 3.0.0 before removal. Changing them changes stored alert IDs.
  it('keeps the legacy alert and instance IDs', () => {
    transformHitToAlertMock.mockReturnValue({ '@timestamp': '2020-10-28T06:30:00.000Z' });
    const sharedParams = getSharedParamsMock({
      ruleParams: getThresholdRuleParams({
        threshold: { field: ['host.name', 'user.id'], value: 2 },
      }),
      rewrites: { spaceId: 'default', inputIndex: ['test-index-1', 'test-index-2'] },
    });
    const bucket: ThresholdCompositeBucket = {
      key: { 'user.id': 2, 'host.name': 'host-1' },
      doc_count: 3,
      max_timestamp: { value: 1603866600000, value_as_string: '2020-10-28T06:30:00.000Z' },
      min_timestamp: { value: 1603863000000, value_as_string: '2020-10-28T05:30:00.000Z' },
    };

    const [alert] = wrapSuppressedThresholdALerts({
      sharedParams,
      buckets: [bucket],
      buildReasonMessage: () => 'mock',
      startedAt: new Date('2020-10-28T07:00:00.000Z'),
    });

    expect(transformHitToAlertMock).toHaveBeenCalledWith(
      expect.objectContaining({ alertUuid: '785fa43aa8df7735bc45caf281530c14f0ce4584' })
    );
    expect(alert._id).toBe('785fa43aa8df7735bc45caf281530c14f0ce4584');
    expect(alert._source[ALERT_INSTANCE_ID]).toBe('456ea872652d96b8290de154ed2789b7b4a35506');
  });
});
