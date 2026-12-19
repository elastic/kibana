/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import { transformLayersOut } from './transform_layers_out';
import type { TransformRegisteredSourceOut } from './transform_source_out';

const transformRegisteredSourceOut: TransformRegisteredSourceOut = (source) => source;

describe('transformLayersOut', () => {
  test('should remove columns and dataViewId from ESQLSourceDescriptor', () => {
    expect(
      transformLayersOut(
        [
          {
            id: 'layer1',
            type: 'GEOJSON_VECTOR',
            sourceDescriptor: {
              type: SOURCE_TYPES.ESQL,
              id: '1234',
              columns: [],
              dataViewId: '1234',
              esql: 'from kibana_sample_data_logs | keep geo.coordinates',
            } as any,
          } as any,
        ],
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Array [
        Object {
          "id": "layer1",
          "sourceDescriptor": Object {
            "esql": "from kibana_sample_data_logs | keep geo.coordinates",
            "id": "1234",
            "type": "ESQL",
          },
          "type": "GEOJSON_VECTOR",
        },
      ]
    `);
  });

  test('should convert camelCase style keys to snake_case', () => {
    expect(
      transformLayersOut(
        [
          {
            id: 'layer1',
            type: 'HEATMAP',
            sourceDescriptor: {
              type: SOURCE_TYPES.ES_GEO_GRID,
              indexPatternId: 'abc',
            } as any,
            style: {
              type: 'HEATMAP',
              colorRampName: 'Greens',
            } as any,
          } as any,
        ],
        transformRegisteredSourceOut
      )
    ).toEqual([
      {
        id: 'layer1',
        type: 'HEATMAP',
        sourceDescriptor: {
          type: SOURCE_TYPES.ES_GEO_GRID,
          index_pattern_id: 'abc',
        },
        style: {
          type: 'HEATMAP',
          color_ramp_name: 'Greens',
        },
      },
    ]);
  });

  describe('sourceDescriptor', () => {
    test('should convert maps owned sources to snake_case and drop keys not in schema', () => {
      expect(
        transformLayersOut(
          [
            {
              id: 'layer1',
              type: 'GEOJSON_VECTOR',
              sourceDescriptor: {
                type: SOURCE_TYPES.ES_SEARCH,
                indexPatternId: 'abc',
                scalingType: 'LIMIT',
                legacyKey: { bool: { minimumShouldMatch: 1 } },
              } as any,
            } as any,
          ],
          transformRegisteredSourceOut
        )
      ).toEqual([
        {
          id: 'layer1',
          type: 'GEOJSON_VECTOR',
          sourceDescriptor: {
            type: SOURCE_TYPES.ES_SEARCH,
            index_pattern_id: 'abc',
            scaling_type: 'LIMIT',
          },
        },
      ]);
    });
  });

  describe('joins', () => {
    test('should convert maps owned join right descriptors to snake_case and skip whereQuery contents', () => {
      const [layer] = transformLayersOut(
        [
          {
            id: 'layer1',
            type: 'GEOJSON_VECTOR',
            sourceDescriptor: { type: 'MY_SOURCE' },
            joins: [
              {
                leftField: 'iso2',
                right: {
                  type: SOURCE_TYPES.ES_TERM_SOURCE,
                  indexPatternId: 'abc',
                  whereQuery: { query: 'myField: *', queryLanguage: 'kuery' },
                },
              },
            ],
          } as any,
        ],
        transformRegisteredSourceOut
      );
      expect((layer as any).joins).toEqual([
        {
          left_field: 'iso2',
          right: {
            type: SOURCE_TYPES.ES_TERM_SOURCE,
            index_pattern_id: 'abc',
            where_query: { query: 'myField: *', queryLanguage: 'kuery' },
          },
        },
      ]);
    });

    test('should drop keys not in schema and not throw when right is missing', () => {
      const [layer] = transformLayersOut(
        [
          {
            id: 'layer1',
            type: 'GEOJSON_VECTOR',
            sourceDescriptor: { type: 'MY_SOURCE' },
            joins: [{ leftField: 'iso2', legacyKey: 1 }],
          } as any,
        ],
        transformRegisteredSourceOut
      );
      expect((layer as any).joins).toEqual([{ left_field: 'iso2' }]);
    });

    test('should pass non maps owned join right descriptors through unchanged', () => {
      const joins = [
        {
          leftField: 'iso2',
          right: { type: SOURCE_TYPES.TABLE_SOURCE, someKey: 'value' },
        },
      ];
      expect(
        (
          transformLayersOut(
            [
              {
                id: 'layer1',
                type: 'GEOJSON_VECTOR',
                sourceDescriptor: { type: 'X' },
                joins,
              } as any,
            ],
            transformRegisteredSourceOut
          )[0] as any
        ).joins
      ).toEqual([{ left_field: 'iso2', right: joins[0].right }]);
    });
  });

  describe('layer keys', () => {
    test('should convert legacy camelCase and snake_case layer keys to snake_case', () => {
      const expected = {
        id: 'layer1',
        type: 'EMS_VECTOR_TILE',
        sourceDescriptor: { type: SOURCE_TYPES.EMS_TMS },
        include_in_fit_to_bounds: true,
        max_zoom: 10,
        min_zoom: 2,
        are_labels_on_top: true,
      };
      expect(
        transformLayersOut(
          [
            {
              id: 'layer1',
              type: 'EMS_VECTOR_TILE',
              sourceDescriptor: { type: SOURCE_TYPES.EMS_TMS },
              includeInFitToBounds: true,
              maxZoom: 10,
              minZoom: 2,
              areLabelsOnTop: true,
            } as any,
          ],
          transformRegisteredSourceOut
        )
      ).toEqual([expected]);
      expect(
        transformLayersOut(
          [
            {
              id: 'layer1',
              type: 'EMS_VECTOR_TILE',
              sourceDescriptor: { type: SOURCE_TYPES.EMS_TMS },
              include_in_fit_to_bounds: true,
              max_zoom: 10,
              min_zoom: 2,
              are_labels_on_top: true,
            } as any,
          ],
          transformRegisteredSourceOut
        )
      ).toEqual([expected]);
    });

    test('should drop keys not in schema', () => {
      expect(
        transformLayersOut(
          [
            {
              id: 'g1',
              type: 'LAYER_GROUP',
              label: 'group',
              visible: true,
              legacyKey: 1,
            } as any,
          ],
          transformRegisteredSourceOut
        )
      ).toEqual([{ id: 'g1', type: 'LAYER_GROUP', label: 'group', visible: true }]);
    });

    test('should return layers not owned by maps unchanged', () => {
      const layer = { id: 'x', type: 'CUSTOM', anything: true };
      expect(transformLayersOut([layer as any], transformRegisteredSourceOut)).toEqual([layer]);
    });
  });

  test('should not throw when sourceDescriptor is missing', () => {
    expect(
      transformLayersOut(
        [
          { id: 'layer1', type: 'GEOJSON_VECTOR', legacyKey: 1 } as any,
          { id: 'layer2', type: 'HEATMAP' } as any,
          { id: 'layer3', type: 'EMS_VECTOR_TILE' } as any,
          { id: 'layer4', type: 'RASTER_TILE' } as any,
        ],
        transformRegisteredSourceOut
      )
    ).toEqual([
      { id: 'layer1', type: 'GEOJSON_VECTOR' },
      { id: 'layer2', type: 'HEATMAP' },
      { id: 'layer3', type: 'EMS_VECTOR_TILE' },
      { id: 'layer4', type: 'RASTER_TILE' },
    ]);
  });
});
