/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '@kbn/maps-plugin/common';
import type { MaybeLegacyCamelCased } from '@kbn/maps-plugin/common';
import type { AnySourceDescriptor } from '@kbn/maps-plugin/server';
import type { AnomalySourceDescriptor } from '../../server';

/**
 * Stored, or legacy camelCase, to API.
 */
export function transformAnomalySourceOut(
  maybeLegacySource: AnySourceDescriptor
): AnomalySourceDescriptor {
  const source = maybeLegacySource as MaybeLegacyCamelCased<AnomalySourceDescriptor>;
  return {
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    job_id: (source.job_id ?? source.jobId)!,
    typical_actual: (source.typical_actual ?? source.typicalActual)!,
  };
}
