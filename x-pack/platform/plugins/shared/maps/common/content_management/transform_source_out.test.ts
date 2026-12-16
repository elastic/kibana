/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import { transformSourceOut } from './transform_source_out';
import type { TransformRegisteredSourceOut } from './transform_source_out';

const transformRegisteredSourceOut: TransformRegisteredSourceOut = (source) => source;

describe('transformSourceOut', () => {
  test('should only return keys in the source schema', () => {
    expect(
      transformSourceOut(
        {
          type: SOURCE_TYPES.ESQL,
          id: '1',
          esql: 'from foo',
          columns: [],
          dataViewId: '1234',
          legacyKey: true,
        } as any,
        transformRegisteredSourceOut
      )
    ).toEqual({ type: SOURCE_TYPES.ESQL, id: '1', esql: 'from foo' });
  });

  test('should read snake_case keys before camelCase keys', () => {
    expect(
      transformSourceOut(
        {
          type: SOURCE_TYPES.ES_SEARCH,
          index_pattern_id: 'snake',
          indexPatternId: 'camel',
          scalingType: 'LIMIT',
        } as any,
        transformRegisteredSourceOut
      )
    ).toEqual({
      type: SOURCE_TYPES.ES_SEARCH,
      index_pattern_id: 'snake',
      scaling_type: 'LIMIT',
    });
  });

  test('should return query contents as stored', () => {
    expect(
      transformSourceOut(
        {
          type: SOURCE_TYPES.ES_TERM_SOURCE,
          indexPatternId: 'abc',
          whereQuery: { query: 'myField: *', queryLanguage: 'kuery' },
          query: { bool: {} },
        } as any,
        transformRegisteredSourceOut
      )
    ).toEqual({
      type: SOURCE_TYPES.ES_TERM_SOURCE,
      index_pattern_id: 'abc',
      where_query: { query: 'myField: *', queryLanguage: 'kuery' },
    });
  });

  test('should drop unknown keys from aggregation metrics and metric masks', () => {
    expect(
      transformSourceOut(
        {
          type: SOURCE_TYPES.ES_GEO_GRID,
          metrics: [
            {
              type: 'max',
              field: 'bytes',
              extra: 1,
              mask: { operator: 'ABOVE', value: 1, x: 1 },
            },
          ],
        } as any,
        transformRegisteredSourceOut
      )
    ).toEqual({
      type: SOURCE_TYPES.ES_GEO_GRID,
      metrics: [{ type: 'max', field: 'bytes', mask: { operator: 'ABOVE', value: 1 } }],
    });
  });

  test('should drop client-only keys from MVT source fields', () => {
    expect(
      transformSourceOut(
        {
          type: SOURCE_TYPES.MVT_SINGLE_LAYER,
          layerName: 'a',
          fields: [{ name: 'f', type: 'string', label: 'x' }],
        } as any,
        transformRegisteredSourceOut
      )
    ).toEqual({
      type: SOURCE_TYPES.MVT_SINGLE_LAYER,
      layer_name: 'a',
      fields: [{ name: 'f', type: 'string' }],
    });
  });

  test('should pass sources from source registry through unchanged', () => {
    const source = { type: 'typeFromSourceRegistry', someKey: 'value', nestedKey: { innerKey: 1 } };
    expect(transformSourceOut(source, transformRegisteredSourceOut)).toEqual(source);
  });
});
