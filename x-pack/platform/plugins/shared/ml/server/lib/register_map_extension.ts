/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { LAYER_TYPE, SOURCE_TYPES } from '@kbn/maps-plugin/common';
import type { MapsServerSetup, MaybeLegacyCamelCased } from '@kbn/maps-plugin/server';

// Values must match ML_ANOMALY_LAYERS in public/maps/util.ts
const TYPICAL_ACTUAL_VALUES = ['typical', 'actual', 'typical to actual'] as const;

const anomalySourceSchema = z
  .object({
    type: z.literal(SOURCE_TYPES.ES_ML_ANOMALIES),
    job_id: z.string().meta({ description: 'Anomaly detection job id' }),
    typical_actual: z.enum(TYPICAL_ACTUAL_VALUES).optional().meta({
      description: 'Anomaly value to display. Defaults to actual.',
    }),
  })
  .strict();

type AnomalySourceDescriptor = z.infer<typeof anomalySourceSchema>;

export function registerMapExtension(mapsSetup: MapsServerSetup) {
  mapsSetup.registerSource<AnomalySourceDescriptor>({
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    layerTypes: [LAYER_TYPE.GEOJSON_VECTOR],
    schema: anomalySourceSchema,
    // Stored anomaly sources are camelCase, which is what the public AnomalySource reads.
    transformIn: (source) => ({
      type: source.type,
      jobId: source.job_id,
      ...(source.typical_actual !== undefined && { typicalActual: source.typical_actual }),
    }),
    transformOut: (stored: MaybeLegacyCamelCased<AnomalySourceDescriptor>) => ({
      type: SOURCE_TYPES.ES_ML_ANOMALIES,
      job_id: (stored.job_id ?? stored.jobId)!,
      ...((stored.typical_actual ?? stored.typicalActual) !== undefined && {
        typical_actual: (stored.typical_actual ?? stored.typicalActual)!,
      }),
    }),
  });
}
