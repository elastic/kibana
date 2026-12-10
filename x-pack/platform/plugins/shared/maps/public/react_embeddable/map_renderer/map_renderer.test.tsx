/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { LayerDescriptor } from '../../../common/descriptor_types';
import { LAYER_TYPE, SOURCE_TYPES } from '../../../common/constants';
import { MapRenderer } from './map_renderer';

let mockGetParentApi: () => any;

jest.mock('@kbn/embeddable-plugin/public', () => ({
  EmbeddableRenderer: ({ getParentApi }: { getParentApi: () => any }) => {
    mockGetParentApi = getParentApi;
    return null;
  },
}));

jest.mock('../../classes/layers/create_basemap_layer_descriptor', () => ({
  createBasemapLayerDescriptor: () => null,
}));

test('should convert source with camelCase indexPatternId to snake_case', () => {
  const layerList = [
    {
      id: 'layer1',
      type: LAYER_TYPE.GEOJSON_VECTOR,
      sourceDescriptor: {
        type: SOURCE_TYPES.ES_SEARCH,
        index_pattern_id: 'abc',
        geo_field: 'location',
      },
    },
  ] as unknown as LayerDescriptor[];

  render(<MapRenderer layerList={layerList} />);

  const { attributes } = mockGetParentApi().getSerializedStateForChild();
  expect(attributes.layers[0].sourceDescriptor).toEqual({
    type: SOURCE_TYPES.ES_SEARCH,
    index_pattern_id: 'abc',
    geo_field: 'location',
  });
});
