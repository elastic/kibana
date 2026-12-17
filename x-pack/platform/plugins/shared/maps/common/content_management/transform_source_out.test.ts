/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import { transformSourceOut } from './transform_source_out';

describe('transformSourceOut', () => {
  test('should only return keys in the source schema', () => {
    expect(
      transformSourceOut({
        type: SOURCE_TYPES.ESQL,
        id: '1',
        esql: 'from foo',
        columns: [],
        dataViewId: '1234',
        legacyKey: true,
      } as any)
    ).toEqual({ type: SOURCE_TYPES.ESQL, id: '1', esql: 'from foo' });
  });

  test('should read snake_case keys before camelCase keys', () => {
    expect(
      transformSourceOut({
        type: SOURCE_TYPES.ES_SEARCH,
        index_pattern_id: 'snake',
        indexPatternId: 'camel',
        scalingType: 'LIMIT',
      } as any)
    ).toEqual({
      type: SOURCE_TYPES.ES_SEARCH,
      index_pattern_id: 'snake',
      scaling_type: 'LIMIT',
    });
  });

  test('should return query contents as stored', () => {
    expect(
      transformSourceOut({
        type: SOURCE_TYPES.ES_TERM_SOURCE,
        indexPatternId: 'abc',
        whereQuery: { query: 'myField: *', queryLanguage: 'kuery' },
        query: { bool: {} },
      } as any)
    ).toEqual({
      type: SOURCE_TYPES.ES_TERM_SOURCE,
      index_pattern_id: 'abc',
      where_query: { query: 'myField: *', queryLanguage: 'kuery' },
    });
  });

  test('should drop unknown keys from aggregation metrics and metric masks', () => {
    expect(
      transformSourceOut({
        type: SOURCE_TYPES.ES_GEO_GRID,
        metrics: [
          {
            type: 'max',
            field: 'bytes',
            extra: 1,
            mask: { operator: 'ABOVE', value: 1, x: 1 },
          },
        ],
      } as any)
    ).toEqual({
      type: SOURCE_TYPES.ES_GEO_GRID,
      metrics: [{ type: 'max', field: 'bytes', mask: { operator: 'ABOVE', value: 1 } }],
    });
  });

  test('should drop client-only keys from MVT source fields', () => {
    expect(
      transformSourceOut({
        type: SOURCE_TYPES.MVT_SINGLE_LAYER,
        layerName: 'a',
        fields: [{ name: 'f', type: 'string', label: 'x' }],
      } as any)
    ).toEqual({
      type: SOURCE_TYPES.MVT_SINGLE_LAYER,
      layer_name: 'a',
      fields: [{ name: 'f', type: 'string' }],
    });
  });

  describe('sources from source registry', () => {
    test('should return source unchanged when no transform is registered', () => {
      const source = {
        type: 'typeFromSourceRegistry',
        someKey: 'value',
        nestedKey: { innerKey: 1 },
      };
      expect(transformSourceOut(source)).toEqual(source);
    });

    test('should call transformRegisteredSourceOut for sources from source registry', () => {
      const source = { type: 'typeFromSourceRegistry', someKey: 'value' };
      const transformed = { type: 'typeFromSourceRegistry', some_key: 'value' };
      const transformRegisteredSourceOut = jest.fn().mockReturnValue(transformed);
      expect(transformSourceOut(source, transformRegisteredSourceOut)).toEqual(transformed);
      expect(transformRegisteredSourceOut).toHaveBeenCalledTimes(1);
      expect(transformRegisteredSourceOut).toHaveBeenCalledWith(source);
    });

    test('should not call transformRegisteredSourceOut for sources owned by maps', () => {
      const transformRegisteredSourceOut = jest.fn();
      transformSourceOut(
        { type: SOURCE_TYPES.ESQL, id: '1', esql: 'from foo' },
        transformRegisteredSourceOut
      );
      expect(transformRegisteredSourceOut).not.toHaveBeenCalled();
    });
  });
});
