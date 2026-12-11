/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { MapExtent, VectorSourceRequestMeta } from '../../../../common/descriptor_types';
import {
  getExecutionContextService,
  getHttp,
  getIndexPatternService,
  getSearchService,
} from '../../../kibana_services';
import { ESGeoGridSource } from './es_geo_grid_source';
import { GRID_RESOLUTION } from '@kbn/geo-precision';
import { APP_ID, ES_GEO_FIELD_TYPE, RENDER_AS, SOURCE_TYPES } from '../../../../common/constants';
import type { SearchSource } from '@kbn/data-plugin/public';
import { LICENSED_FEATURES } from '../../../licensed_features';

jest.mock('../../../kibana_services');

export class MockSearchSource {
  getField(fieldName: string) {
    if (fieldName === 'filter') {
      return [];
    }

    throw new Error(`Unsupported search source field: ${fieldName}`);
  }
  setField = jest.fn();
  setParent() {}
  getSearchRequestBody() {
    return {
      aggs: {},
      scripted_fields: 'shouldNotGetAddedToTileUrl',
      fields: this.setField.mock.calls,
    };
  }
}

describe('ESGeoGridSource', () => {
  const geoFieldName = 'bar';

  let esGeoFieldType = ES_GEO_FIELD_TYPE.GEO_POINT;
  const mockIndexPatternService = {
    get() {
      return {
        getIndexPattern: () => 'foo-*',
        getName: () => 'foo-*',
        fields: {
          getByName() {
            return {
              name: geoFieldName,
              type: esGeoFieldType,
            };
          },
        },
      };
    },
  };
  const geogridSource = new ESGeoGridSource({
    id: 'foobar',
    index_pattern_id: 'fooIp',
    geo_field: geoFieldName,
    metrics: [],
    resolution: GRID_RESOLUTION.COARSE,
    type: SOURCE_TYPES.ES_GEO_GRID,
    request_type: RENDER_AS.POINT,
  });
  geogridSource._runEsQuery = async (args: unknown) => {
    return {
      took: 71,
      timed_out: false,
      _shards: {
        total: 1,
        successful: 1,
        skipped: 0,
        failed: 0,
      },
      hits: {
        total: 748 + 683,
        max_score: null,
        hits: [],
      },
      aggregations: {
        gridSplit: {
          buckets: [
            {
              key: '4/4/6',
              doc_count: 748,
              gridCentroid: {
                location: {
                  lat: 35.64189018148127,
                  lon: -82.84314106196105,
                },
                count: 748,
              },
            },
            {
              key: '4/3/6',
              doc_count: 683,
              gridCentroid: {
                location: {
                  lat: 35.24134021274211,
                  lon: -98.45945192042787,
                },
                count: 683,
              },
            },
          ],
        },
      },
    };
  };

  let mockSearchSource: unknown;
  beforeEach(async () => {
    mockSearchSource = new MockSearchSource();
    const mockSearchService = {
      searchSource: {
        async create() {
          return mockSearchSource as SearchSource;
        },
        createEmpty() {
          return mockSearchSource as SearchSource;
        },
      },
    };

    // @ts-expect-error
    getIndexPatternService.mockReturnValue(mockIndexPatternService);
    // @ts-expect-error
    getSearchService.mockReturnValue(mockSearchService);
    // @ts-expect-error
    getHttp.mockReturnValue({
      basePath: {
        prepend(path: string) {
          return `rootdir${path}`;
        },
      },
    });

    const coreStartMock = coreMock.createStart();
    coreStartMock.executionContext.get.mockReturnValue({
      name: 'some-app',
    });
    // @ts-expect-error
    getExecutionContextService.mockReturnValue(coreStartMock.executionContext);
  });

  afterEach(() => {
    esGeoFieldType = ES_GEO_FIELD_TYPE.GEO_POINT;
    jest.resetAllMocks();
  });

  test('loadStylePropsMeta drops empty extended stats and keeps other aggregations', async () => {
    const zeroRange = { count: 2, min: 0, max: 0, avg: 0, std_deviation: 0 };
    const categories = { buckets: [], sum_other_doc_count: 0 };
    const percentiles = { values: { '25.0': null } };
    const search = jest.spyOn(geogridSource, '_runEsQuery').mockResolvedValueOnce({
      aggregations: {
        depth_range: { count: 0, min: null, max: null, avg: null, std_deviation: null },
        zero_range: zeroRange,
        category_terms: categories,
        depth_percentiles: percentiles,
      },
    });

    try {
      const { styleMeta } = await geogridSource.loadStylePropsMeta({
        applyGlobalTime: false,
        dynamicStyleProps: [],
        executionContext: { name: APP_ID },
        inspectorAdapters: {},
        layerName: 'hexagons',
        registerCancelCallback: jest.fn(),
        timeFilters: { from: 'now-15m', to: 'now' },
      });

      expect(styleMeta).toEqual({
        zero_range: zeroRange,
        category_terms: categories,
        depth_percentiles: percentiles,
      });
    } finally {
      search.mockRestore();
    }
  });

  const extent: MapExtent = {
    minLon: -160,
    minLat: -80,
    maxLon: 160,
    maxLat: 80,
  };

  const vectorSourceRequestMeta: VectorSourceRequestMeta = {
    isReadOnly: false,
    filters: [],
    timeFilters: {
      from: 'now',
      to: '15m',
      mode: 'relative',
    },
    extent,
    applyGlobalQuery: true,
    applyGlobalTime: true,
    applyForceRefresh: true,
    fieldNames: [],
    buffer: extent,
    sourceQuery: {
      query: '',
      language: 'KQL',
    },
    sourceMeta: null,
    zoom: 2, // returns 4 precision
    isForceRefresh: false,
    isFeatureEditorOpenForLayer: false,
    executionContext: { name: APP_ID },
  };

  describe('getGeoJsonWithMeta', () => {
    it('Should configure the SearchSource correctly', async () => {
      const { data, meta } = await geogridSource.getGeoJsonWithMeta(
        'foobarLayer',
        vectorSourceRequestMeta,
        () => {},
        () => true,
        {}
      );

      expect(meta && meta.areResultsTrimmed).toEqual(false);
      expect(data).toEqual({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [-82.84314106196105, 35.64189018148127] },
            id: '4/4/6',
            properties: { doc_count: 748 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [-98.45945192042787, 35.24134021274211] },
            id: '4/3/6',
            properties: { doc_count: 683 },
          },
        ],
      });

      function getProperty(property: string) {
        // @ts-expect-error
        const call = mockSearchSource.setField.mock.calls.find((c) => {
          return c[0] === property;
        });
        return call[1];
      }

      expect(getProperty('size')).toEqual(0);
      expect(getProperty('query')).toEqual(undefined);
      expect(getProperty('filter')).toEqual([
        {
          meta: {
            alias: null,
            disabled: false,
            isMultiIndex: true,
            negate: false,
            type: 'spatial_filter',
          },
          query: {
            bool: {
              must: [
                {
                  exists: {
                    field: 'bar',
                  },
                },
                {
                  geo_bounding_box: {
                    bar: {
                      top_left: [-180, 82.67628],
                      bottom_right: [180, -82.67628],
                    },
                  },
                },
              ],
            },
          },
        },
      ]);
      expect(getProperty('aggs')).toEqual({
        gridSplit: {
          aggs: { gridCentroid: { geo_centroid: { field: geoFieldName } } },
          geotile_grid: {
            bounds: { bottom_right: [160, -80], top_left: [-160, 80] },
            field: 'bar',
            precision: 4,
            shard_size: 65535,
            size: 65535,
          },
        },
      });
    });
  });

  describe('getGridResolution', () => {
    it('should echo gridResoltuion', () => {
      expect(geogridSource.getGridResolution()).toBe(GRID_RESOLUTION.COARSE);
    });
  });

  describe('getGeoGridPrecision', () => {
    it('should clamp geo-grid derived zoom to max geotile level supported by ES', () => {
      expect(geogridSource.getGeoGridPrecision(29)).toBe(29);
    });

    it('should use heuristic to derive precision', () => {
      expect(geogridSource.getGeoGridPrecision(10)).toBe(12);
    });

    it('Should not return valid precision for super-fine resolution', () => {
      const superFineSource = new ESGeoGridSource({
        id: 'foobar',
        index_pattern_id: 'fooIp',
        geo_field: geoFieldName,
        metrics: [],
        resolution: GRID_RESOLUTION.SUPER_FINE,
        type: SOURCE_TYPES.ES_GEO_GRID,
        request_type: RENDER_AS.HEATMAP,
      });
      expect(superFineSource.getGeoGridPrecision(10)).toBe(0);
    });

    // Hex is always MVT, so precision is determined server side and the client value is a constant 0.
    it('Should return constant precision for hex', () => {
      const hexSource = new ESGeoGridSource({
        id: 'foobar',
        index_pattern_id: 'fooIp',
        geo_field: geoFieldName,
        metrics: [],
        resolution: GRID_RESOLUTION.COARSE,
        type: SOURCE_TYPES.ES_GEO_GRID,
        request_type: RENDER_AS.HEX,
      });
      expect(hexSource.getGeoGridPrecision(10)).toBe(0);
    });
  });

  describe('IMvtVectorSource', () => {
    const mvtGeogridSource = new ESGeoGridSource({
      id: 'foobar',
      index_pattern_id: 'fooIp',
      geo_field: geoFieldName,
      metrics: [],
      resolution: GRID_RESOLUTION.SUPER_FINE,
      type: SOURCE_TYPES.ES_GEO_GRID,
      request_type: RENDER_AS.HEATMAP,
    });

    it('getTileSourceLayer', () => {
      expect(mvtGeogridSource.getTileSourceLayer()).toBe('aggs');
    });

    it('getTileUrl', async () => {
      const tileUrl = await mvtGeogridSource.getTileUrl(vectorSourceRequestMeta, '1234', false, 5);

      const urlParts = tileUrl.split('?');
      expect(urlParts[0]).toEqual('rootdir/internal/maps/mvt/getGridTile/{z}/{x}/{y}.pbf');

      const params = new URLSearchParams(urlParts[1]);
      expect(Object.fromEntries(params)).toEqual({
        buffer: '5',
        geometryFieldName: 'bar',
        gridPrecision: '8',
        hasLabels: 'false',
        index: 'foo-*',
        renderAs: 'heatmap',
        requestBody: '(aggs:())',
        token: '1234',
      });
    });

    it('getTileUrl should include executionContextId when provided', async () => {
      const tileUrl = await mvtGeogridSource.getTileUrl(
        {
          ...vectorSourceRequestMeta,
          executionContext: { name: APP_ID, id: 'map1234' },
        },
        '1234',
        false,
        5
      );
      const urlParts = tileUrl.split('?');
      const params = new URLSearchParams(urlParts[1]);
      expect(Object.fromEntries(params).executionContextId).toEqual('map1234');
    });
  });

  describe('Gold+ usage', () => {
    it('Should have none for points', async () => {
      expect(await geogridSource.getLicensedFeatures()).toEqual([]);
    });

    it('Should have shape-aggs for geo_shape', async () => {
      esGeoFieldType = ES_GEO_FIELD_TYPE.GEO_SHAPE;
      expect(await geogridSource.getLicensedFeatures()).toEqual([
        LICENSED_FEATURES.GEO_SHAPE_AGGS_GEO_TILE,
      ]);
    });
  });
});
