/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_TYPE, SOURCE_TYPES } from '@kbn/maps-plugin/common';
import { registerMapsSources } from './register_maps_sources';

test('should register anomaly source', () => {
  const maps = { registerSource: jest.fn() };
  registerMapsSources(maps);
  expect(maps.registerSource).toHaveBeenCalledWith(
    expect.objectContaining({
      type: SOURCE_TYPES.ES_ML_ANOMALIES,
      layerTypes: [LAYER_TYPE.GEOJSON_VECTOR],
    })
  );
});
