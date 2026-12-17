/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { SOURCE_TYPES } from '@kbn/maps-plugin/common';
import { ML_ANOMALY_LAYERS } from '../../common/maps/anomaly_source_constants';

export const anomalySourceSchema = z.object({
  type: z.literal(SOURCE_TYPES.ES_ML_ANOMALIES),
  job_id: z.string(),
  typical_actual: z.enum([
    ML_ANOMALY_LAYERS.TYPICAL,
    ML_ANOMALY_LAYERS.ACTUAL,
    ML_ANOMALY_LAYERS.TYPICAL_TO_ACTUAL,
  ]),
});

export type AnomalySourceDescriptor = z.infer<typeof anomalySourceSchema>;
