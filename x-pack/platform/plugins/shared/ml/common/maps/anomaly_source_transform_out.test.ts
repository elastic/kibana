/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '@kbn/maps-plugin/common';
import { anomalySourceSchema } from '../../server/maps/anomaly_source_schema';
import { transformAnomalySourceOut } from './anomaly_source_transform_out';

describe('anomaly source transforms', () => {
  const apiSource = {
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    job_id: 'my-job',
    typical_actual: 'typical to actual',
  } as const;
  const storedSource = {
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    jobId: 'my-job',
    typicalActual: 'typical to actual',
  };

  test('transformAnomalySourceOut should convert legacy source to API source', () => {
    const source = transformAnomalySourceOut(storedSource as any);
    expect(source).toEqual(apiSource);
    expect(anomalySourceSchema.safeParse(source).success).toBe(true);
  });

  test('transformAnomalySourceOut should return API source as provided', () => {
    expect(transformAnomalySourceOut(apiSource as any)).toEqual(apiSource);
  });

  test('transformAnomalySourceOut should drop unknown keys', () => {
    expect(transformAnomalySourceOut({ ...storedSource, extra: 1 } as any)).toEqual(apiSource);
  });
});
