/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FIELD_ORIGIN, LAYER_STYLE_TYPE, LAYER_TYPE, STYLE_TYPE } from '../constants';
import { transformStyleOut } from './transform_style_out';

describe('transformStyleOut', () => {
  test('should return undefined for TILE style since raster layers do not return a style', () => {
    expect(
      transformStyleOut(LAYER_TYPE.RASTER_TILE, { type: LAYER_STYLE_TYPE.TILE })
    ).toBeUndefined();
  });

  // https://github.com/elastic/kibana/issues/304496
  test('should only return name and origin for style property fields', () => {
    const style = transformStyleOut(LAYER_TYPE.GEOJSON_VECTOR, {
      type: LAYER_STYLE_TYPE.VECTOR,
      properties: {
        iconOrientation: {
          type: STYLE_TYPE.DYNAMIC,
          options: {
            field: {
              name: 'bytes',
              origin: FIELD_ORIGIN.SOURCE,
              label: 'bytes',
              type: 'number',
              supportsAutoDomain: true,
            },
            fieldMetaOptions: { isEnabled: true },
          },
        },
      },
    });
    expect(style).toEqual({
      type: LAYER_STYLE_TYPE.VECTOR,
      properties: {
        icon_orientation: {
          type: STYLE_TYPE.DYNAMIC,
          options: {
            field: { name: 'bytes', origin: FIELD_ORIGIN.SOURCE },
            field_meta_options: { is_enabled: true },
          },
        },
      },
    });
  });

  test('should read snake_case keys before camelCase keys', () => {
    expect(
      transformStyleOut(LAYER_TYPE.GEOJSON_VECTOR, {
        type: LAYER_STYLE_TYPE.VECTOR,
        is_time_aware: false,
        isTimeAware: true,
        properties: {},
      })
    ).toEqual({
      type: LAYER_STYLE_TYPE.VECTOR,
      is_time_aware: false,
      properties: {},
    });
  });
});
