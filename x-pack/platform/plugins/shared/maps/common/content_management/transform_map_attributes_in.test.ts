/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import { transformMapAttributesIn } from './transform_map_attributes_in';

const transformRegisteredSourceIn = jest.fn((source) => source);

describe('transformMapIn', () => {
  beforeEach(() => {
    transformRegisteredSourceIn.mockReset();
    transformRegisteredSourceIn.mockImplementation((source) => source);
  });

  test('should only return provided values', () => {
    expect(transformMapAttributesIn({ title: 'my map' }, transformRegisteredSourceIn))
      .toMatchInlineSnapshot(`
      Object {
        "attributes": Object {
          "title": "my map",
        },
        "references": Array [],
      }
    `);
  });

  test('filters are converted from as code filters to stored filters', () => {
    const { attributes } = transformMapAttributesIn(
      {
        title: 'my map',
        filters: [
          {
            type: 'condition',
            condition: { field: 'host.name', operator: 'is', value: 'a' },
          } as any,
        ],
      },
      transformRegisteredSourceIn
    );
    const { filters } = JSON.parse(attributes.mapStateJSON as string);
    expect(filters).toHaveLength(1);
    expect(filters[0].meta.key).toBe('host.name');
    expect(filters[0].query.match_phrase).toEqual({ 'host.name': 'a' });
  });

  test('layerListJSON', () => {
    expect(
      transformMapAttributesIn(
        {
          title: 'my map',
          layers: [
            {
              sourceDescriptor: {
                type: SOURCE_TYPES.ES_GEO_GRID,
                indexPatternId: 'c698b940-e149-11e8-a35a-370a8516603a',
              },
            } as any,
          ],
        },
        transformRegisteredSourceIn
      )
    ).toMatchInlineSnapshot(`
      Object {
        "attributes": Object {
          "layerListJSON": "[{\\"sourceDescriptor\\":{\\"type\\":\\"ES_GEO_GRID\\",\\"indexPatternRefName\\":\\"layer_0_source_index_pattern\\"}}]",
          "title": "my map",
        },
        "references": Array [
          Object {
            "id": "c698b940-e149-11e8-a35a-370a8516603a",
            "name": "layer_0_source_index_pattern",
            "type": "index-pattern",
          },
        ],
      }
    `);
  });

  describe('layer sources and joins', () => {
    function getStoredLayers(layers: unknown[]) {
      const { attributes } = transformMapAttributesIn(
        { title: 'my map', layers } as any,
        transformRegisteredSourceIn
      );
      return JSON.parse(attributes.layerListJSON!);
    }

    test.each([SOURCE_TYPES.ES_ML_ANOMALIES, SOURCE_TYPES.TABLE_SOURCE, SOURCE_TYPES.GEOJSON_FILE])(
      'should store %s source as provided',
      (type) => {
        const sourceDescriptor = { type, some_key: 'value', nested_key: { inner_key: 1 } };
        expect(getStoredLayers([{ sourceDescriptor }])[0].sourceDescriptor).toEqual(
          sourceDescriptor
        );
      }
    );

    test('should convert maps owned source keys and skip query contents', () => {
      const [layer] = getStoredLayers([
        {
          sourceDescriptor: {
            type: SOURCE_TYPES.ES_SEARCH,
            scaling_type: 'LIMIT',
            query: { bool: { minimum_should_match: 1 } },
          },
        },
      ]);
      expect(layer.sourceDescriptor).toEqual({
        type: SOURCE_TYPES.ES_SEARCH,
        scalingType: 'LIMIT',
        query: { bool: { minimum_should_match: 1 } },
      });
    });

    test('should convert maps owned join right descriptors and skip where_query contents', () => {
      const [layer] = getStoredLayers([
        {
          joins: [
            {
              left_field: 'iso2',
              right: {
                type: SOURCE_TYPES.ES_TERM_SOURCE,
                where_query: { query: 'my_field: *', query_language: 'kuery' },
              },
            },
          ],
        },
      ]);
      expect(layer.joins).toEqual([
        {
          leftField: 'iso2',
          right: {
            type: SOURCE_TYPES.ES_TERM_SOURCE,
            whereQuery: { query: 'my_field: *', query_language: 'kuery' },
          },
        },
      ]);
    });

    test('should store registered sources as returned by transformRegisteredSourceIn', () => {
      transformRegisteredSourceIn.mockImplementation((source) => ({
        ...source,
        stored_key: 'stored',
      }));
      const sourceDescriptor = { type: 'my_registered_source', some_key: 'value' };
      const right = { type: 'my_registered_join', some_key: 'value' };
      const [layer] = getStoredLayers([
        { sourceDescriptor, joins: [{ left_field: 'iso2', right }] },
      ]);
      expect(layer.sourceDescriptor).toEqual({ ...sourceDescriptor, stored_key: 'stored' });
      expect(layer.joins[0].right).toEqual({ ...right, stored_key: 'stored' });
      expect(transformRegisteredSourceIn).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: SOURCE_TYPES.ES_SEARCH })
      );
    });

    test('should store non maps owned join right descriptors as provided', () => {
      const right = { type: SOURCE_TYPES.TABLE_SOURCE, some_key: 'value' };
      const [layer] = getStoredLayers([{ joins: [{ left_field: 'iso2', right }] }]);
      expect(layer.joins).toEqual([{ leftField: 'iso2', right }]);
    });
  });

  test('should convert as code ad hoc data views and retain id', () => {
    const { attributes } = transformMapAttributesIn(
      {
        title: 'my map',
        adHocDataViews: [
          {
            id: 'adhoc-1',
            type: 'data_view_spec',
            index_pattern: 'logs-*',
            time_field: '@timestamp',
          },
        ],
      },
      transformRegisteredSourceIn
    );
    expect(JSON.parse(attributes.mapStateJSON!).adHocDataViews).toEqual([
      { id: 'adhoc-1', title: 'logs-*', timeFieldName: '@timestamp' },
    ]);
  });

  test('mapStateJSON', () => {
    expect(
      transformMapAttributesIn(
        {
          title: 'my map',
          adHocDataViews: [],
          center: {
            lat: 60,
            lon: 120,
          },
          filters: [],
          query: {
            query: 'find me',
            language: 'kql',
          },
          refreshInterval: {
            pause: false,
            value: 500,
          },
          settings: {},
          timeFilters: {
            from: 'now',
            to: 'now-15m',
          },
          zoom: 1,
        },
        transformRegisteredSourceIn
      )
    ).toMatchInlineSnapshot(`
      Object {
        "attributes": Object {
          "mapStateJSON": "{\\"adHocDataViews\\":[],\\"center\\":{\\"lat\\":60,\\"lon\\":120},\\"filters\\":[],\\"query\\":{\\"query\\":\\"find me\\",\\"language\\":\\"kql\\"},\\"refreshConfig\\":{\\"isPaused\\":false,\\"interval\\":500},\\"settings\\":{},\\"timeFilters\\":{\\"from\\":\\"now\\",\\"to\\":\\"now-15m\\"},\\"zoom\\":1}",
          "title": "my map",
        },
        "references": Array [],
      }
    `);
  });

  test('uiStateJSON', () => {
    expect(
      transformMapAttributesIn(
        {
          title: 'my map',
          isLayerTOCOpen: false,
          openTOCDetails: ['layer1'],
        },
        transformRegisteredSourceIn
      )
    ).toMatchInlineSnapshot(`
      Object {
        "attributes": Object {
          "title": "my map",
          "uiStateJSON": "{\\"isLayerTOCOpen\\":false,\\"openTOCDetails\\":[\\"layer1\\"]}",
        },
        "references": Array [],
      }
    `);
  });

  test('settings are stored with camelCase keys', () => {
    const { attributes } = transformMapAttributesIn(
      {
        title: 'my map',
        settings: {
          auto_fit_to_data_bounds: true,
          custom_icons: [
            { symbol_id: 'icon1', svg: '<svg/>', label: 'icon', cutoff: 0.25, radius: 0.25 },
          ],
          fixed_location: { lat: 1, lon: 2, zoom: 3 },
        },
      },
      transformRegisteredSourceIn
    );
    expect(JSON.parse(attributes.mapStateJSON!).settings).toEqual({
      autoFitToDataBounds: true,
      customIcons: [
        { symbolId: 'icon1', svg: '<svg/>', label: 'icon', cutoff: 0.25, radius: 0.25 },
      ],
      fixedLocation: { lat: 1, lon: 2, zoom: 3 },
    });
  });
});
