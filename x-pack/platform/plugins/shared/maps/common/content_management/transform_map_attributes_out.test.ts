/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transformMapAttributesOut } from './transform_map_attributes_out';
import type { TransformRegisteredSourceOut } from './transform_source_out';

const transformRegisteredSourceOut: TransformRegisteredSourceOut = (source) => source;

describe('transformMapOut', () => {
  const findReference = () => undefined;
  test('should only return provided values', () => {
    expect(
      transformMapAttributesOut({ title: 'my map' }, findReference, transformRegisteredSourceOut)
    ).toMatchInlineSnapshot(`
      Object {
        "title": "my map",
      }
    `);
  });

  test('descrption', () => {
    expect(
      transformMapAttributesOut(
        { title: 'my map', description: 'this is a great map' },
        findReference,
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "description": "this is a great map",
        "title": "my map",
      }
    `);
  });

  test('filters are converted from stored filters to as code filters', () => {
    const { filters } = transformMapAttributesOut(
      {
        title: 'my map',
        mapStateJSON: JSON.stringify({
          filters: [
            {
              meta: { key: 'host.name', type: 'phrase', params: { query: 'a' }, disabled: false },
              query: { match_phrase: { 'host.name': 'a' } },
            },
          ],
        }),
      },
      findReference,
      transformRegisteredSourceOut
    );
    expect(filters).toEqual([
      expect.objectContaining({
        type: 'condition',
        condition: { field: 'host.name', operator: 'is', value: 'a' },
      }),
    ]);
  });

  // Legacy maps persisted pinned (global) filters in the map state.
  // The as code format has no notion of pinned filters, so they are kept as regular filters on read.
  test('pinned filters are kept', () => {
    const { filters } = transformMapAttributesOut(
      {
        title: 'my map',
        mapStateJSON: JSON.stringify({
          filters: [
            {
              $state: { store: 'appState' },
              meta: { key: 'host.name', type: 'phrase', params: { query: 'a' }, disabled: false },
              query: { match_phrase: { 'host.name': 'a' } },
            },
            {
              $state: { store: 'globalState' },
              meta: { key: 'host.os', type: 'phrase', params: { query: 'b' }, disabled: false },
              query: { match_phrase: { 'host.os': 'b' } },
            },
          ],
        }),
      },
      findReference,
      transformRegisteredSourceOut
    );
    expect(filters).toEqual([
      expect.objectContaining({
        condition: { field: 'host.name', operator: 'is', value: 'a' },
      }),
      expect.objectContaining({
        condition: { field: 'host.os', operator: 'is', value: 'b' },
      }),
    ]);
  });

  test('layerListJSON', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          layerListJSON:
            '[{"id":"layer1","type":"HEATMAP","sourceDescriptor":{"id":"abc","type":"ES_GEO_GRID","geoField":"geo","requestType":"grid","resolution":"COARSE","indexPatternRefName":"layer_0_source_index_pattern"}}]',
        },
        () => ({
          id: 'c698b940-e149-11e8-a35a-370a8516603a',
          name: 'layer_0_source_index_pattern',
          type: 'index-pattern',
        }),
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "layers": Array [
          Object {
            "id": "layer1",
            "sourceDescriptor": Object {
              "geo_field": "geo",
              "id": "abc",
              "index_pattern_id": "c698b940-e149-11e8-a35a-370a8516603a",
              "request_type": "grid",
              "resolution": "COARSE",
              "type": "ES_GEO_GRID",
            },
            "type": "HEATMAP",
          },
        ],
        "title": "my map",
      }
    `);
  });

  test('mapStateJSON', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          mapStateJSON:
            '{"center":{"lat":60,"lon":120},"refreshConfig":{"isPaused":false,"interval":500}}',
        },
        findReference,
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "center": Object {
          "lat": 60,
          "lon": 120,
        },
        "refreshInterval": Object {
          "pause": false,
          "value": 500,
        },
        "title": "my map",
      }
    `);
  });

  test('should remove mode from timeFilters', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          mapStateJSON: JSON.stringify({
            timeFilters: {
              from: 'now-17m',
              to: 'now',
              mode: 'quick',
            },
          }),
        },
        findReference,
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "timeFilters": Object {
          "from": "now-17m",
          "to": "now",
        },
        "title": "my map",
      }
    `);
  });

  test('uiStateJSON', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          uiStateJSON: '{"isLayerTOCOpen":false,"openTOCDetails":["layer1"]}',
        },
        findReference,
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "isLayerTOCOpen": false,
        "openTOCDetails": Array [
          "layer1",
        ],
        "title": "my map",
      }
    `);
  });

  test('Should ignore legacy keys in mapStateJOSN and uiStateJSON', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          mapStateJSON: '{"idDarkMode":false}',
          uiStateJSON: '{"idDarkMode":false}',
        },
        findReference,
        transformRegisteredSourceOut
      )
    ).toMatchInlineSnapshot(`
      Object {
        "title": "my map",
      }
    `);
  });
});

describe('settings', () => {
  test('should return snake_case settings for stored camelCase settings', () => {
    expect(
      transformMapAttributesOut(
        {
          title: 'my map',
          mapStateJSON: '{"settings":{"autoFitToDataBounds":true,"hideLayerControl":true}}',
        },
        () => undefined,
        transformRegisteredSourceOut
      ).settings
    ).toEqual({ auto_fit_to_data_bounds: true, hide_layer_control: true });
  });
});
