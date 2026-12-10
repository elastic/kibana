/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import rison from '@kbn/rison';
import { getInitialLayersFromUrlParam } from './get_initial_layers_from_url_param';

const mockAddWarning = jest.fn();
jest.mock('../../../kibana_services', () => ({
  getToasts: () => ({ addWarning: mockAddWarning }),
}));

describe('getInitialLayersFromUrlParam', () => {
  const navigateTo = (url: string) => window.history.pushState({}, '', url);
  const toUrl = (layers: unknown[]) =>
    `/app/maps/map#/?_g=()&_a=()&initialLayers=${encodeURIComponent(rison.encodeArray(layers))}`;

  beforeEach(() => {
    mockAddWarning.mockClear();
  });

  test('should return empty array when there is no query string', () => {
    navigateTo('/app/maps/map');
    expect(getInitialLayersFromUrlParam()).toEqual([]);
  });

  test('should return empty array when initialLayers param is absent', () => {
    navigateTo('/app/maps/map#/?_g=()&_a=()');
    expect(getInitialLayersFromUrlParam()).toEqual([]);
  });

  test('should read snake_case layers', () => {
    navigateTo(
      toUrl([
        {
          id: 'layer1',
          type: 'GEOJSON_VECTOR',
          visible: true,
          sourceDescriptor: {
            id: 'source1',
            type: 'ES_SEARCH',
            index_pattern_id: 'data-view-1',
            geo_field: 'location',
            scaling_type: 'LIMIT',
            tooltip_properties: ['a'],
          },
        },
      ])
    );
    expect(getInitialLayersFromUrlParam()).toEqual([
      {
        id: 'layer1',
        type: 'GEOJSON_VECTOR',
        visible: true,
        sourceDescriptor: {
          id: 'source1',
          type: 'ES_SEARCH',
          index_pattern_id: 'data-view-1',
          geo_field: 'location',
          scaling_type: 'LIMIT',
          tooltip_properties: ['a'],
        },
      },
    ]);
  });

  test('should convert legacy camelCase layers to snake_case', () => {
    navigateTo(
      toUrl([
        {
          id: 'layer1',
          type: 'GEOJSON_VECTOR',
          visible: true,
          sourceDescriptor: {
            id: 'source1',
            type: 'ES_SEARCH',
            indexPatternId: 'data-view-1',
            geoField: 'location',
            scalingType: 'LIMIT',
            tooltipProperties: ['a'],
          },
        },
      ])
    );

    expect(getInitialLayersFromUrlParam()).toEqual([
      {
        id: 'layer1',
        type: 'GEOJSON_VECTOR',
        visible: true,
        sourceDescriptor: {
          id: 'source1',
          type: 'ES_SEARCH',
          index_pattern_id: 'data-view-1',
          geo_field: 'location',
          scaling_type: 'LIMIT',
          tooltip_properties: ['a'],
        },
      },
    ]);
  });

  test('should strip trailing # from the param', () => {
    navigateTo(`${toUrl([{ id: 'layer1', type: 'EMS_VECTOR_TILE' }])}#`);
    expect(getInitialLayersFromUrlParam()).toEqual([{ id: 'layer1', type: 'EMS_VECTOR_TILE' }]);
  });

  test('should ignore entries without a string id', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    navigateTo(toUrl([{ type: 'EMS_VECTOR_TILE' }, { id: 'layer2', type: 'EMS_VECTOR_TILE' }]));
    expect(getInitialLayersFromUrlParam()).toEqual([{ id: 'layer2', type: 'EMS_VECTOR_TILE' }]);
    expect(consoleError).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  test('should show a warning toast and return empty array when param cannot be parsed', () => {
    navigateTo('/app/maps/map#/?initialLayers=not(valid');
    expect(getInitialLayersFromUrlParam()).toEqual([]);
    expect(mockAddWarning).toHaveBeenCalledTimes(1);
  });
});
