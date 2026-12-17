/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '@kbn/maps-plugin/common';
import { transformAnomalySourceIn } from './anomaly_source_transform_in';

test('transformAnomalySourceIn should convert API source to stored source', () => {
  expect(
    transformAnomalySourceIn({
      type: SOURCE_TYPES.ES_ML_ANOMALIES,
      job_id: 'my-job',
      typical_actual: 'typical to actual',
    })
  ).toEqual({
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    jobId: 'my-job',
    typicalActual: 'typical to actual',
  });
});
