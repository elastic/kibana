/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_TYPE, SOURCE_TYPES } from '@kbn/maps-plugin/common';
import type { MapsServerSetup } from '@kbn/maps-plugin/server';
import { transformAnomalySourceOut } from '../../common/maps/anomaly_source_transform_out';
import { anomalySourceSchema } from './anomaly_source_schema';
import { transformAnomalySourceIn } from './anomaly_source_transform_in';

export function registerMapsSources(maps: MapsServerSetup) {
  maps.registerSource({
    type: SOURCE_TYPES.ES_ML_ANOMALIES,
    layerTypes: [LAYER_TYPE.GEOJSON_VECTOR],
    schema: anomalySourceSchema,
    transformIn: transformAnomalySourceIn,
    transformOut: transformAnomalySourceOut,
  });
}
