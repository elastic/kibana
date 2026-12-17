/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '@kbn/maps-plugin/common';
import type { AnomalySourceDescriptor } from './anomaly_source_schema';

/**
 * API to stored. The stored source keeps the camelCase keys it has always had.
 */
export function transformAnomalySourceIn(source: AnomalySourceDescriptor) {
  return {
    type: SOURCE_TYPES.ES_ML_ANOMALIES as const,
    jobId: source.job_id,
    typicalActual: source.typical_actual,
  };
}
