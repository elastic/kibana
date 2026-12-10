/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FIELD_ORIGIN, LAYER_STYLE_TYPE, STYLE_TYPE } from '../constants';
import { transformVectorStyleOut } from './transform_style_out';
import type { MaybeLegacyCamelCased } from './types';
import type { VectorStyleDescriptor } from '../../server';

describe('transformVectorStyleOut', () => {
  // https://github.com/elastic/kibana/issues/304496
  test('should only return name and origin for style property fields', () => {
    const style = transformVectorStyleOut({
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
    } as MaybeLegacyCamelCased<VectorStyleDescriptor>);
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

  // Style from the Scout "MVT geotile grid (style meta from ES)" map. Client throws when is_enabled is undefined.
  test('should default field_meta_options.is_enabled to true when stored style has no fieldMetaOptions', () => {
    const style = transformVectorStyleOut({
      type: LAYER_STYLE_TYPE.VECTOR,
      properties: {
        fillColor: {
          type: STYLE_TYPE.DYNAMIC,
          options: {
            field: { name: 'max_of_bytes', origin: FIELD_ORIGIN.SOURCE },
            color: 'Blues',
          },
        },
      },
    } as MaybeLegacyCamelCased<VectorStyleDescriptor>);
    expect(style).toEqual({
      type: LAYER_STYLE_TYPE.VECTOR,
      properties: {
        fill_color: {
          type: STYLE_TYPE.DYNAMIC,
          options: {
            field: { name: 'max_of_bytes', origin: FIELD_ORIGIN.SOURCE },
            color: 'Blues',
            field_meta_options: { is_enabled: true },
          },
        },
      },
    });
  });

  test('should read snake_case keys before camelCase keys', () => {
    expect(
      transformVectorStyleOut({
        type: LAYER_STYLE_TYPE.VECTOR,
        is_time_aware: false,
        isTimeAware: true,
        properties: {},
      } as MaybeLegacyCamelCased<VectorStyleDescriptor>)
    ).toEqual({
      type: LAYER_STYLE_TYPE.VECTOR,
      is_time_aware: false,
      properties: {},
    });
  });
});
