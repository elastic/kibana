/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import type { FieldSpec } from '@kbn/data-views-plugin/common';
import type { OptionsListRequestBody } from '../../../common/options_list/types';
import { getAllSuggestionsAggregationBuilder } from './options_list_all_suggestions';

describe('options list fetch all suggestions query', () => {
  describe('suggestion aggregation', () => {
    test('number field', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: 'bytes',

        fieldSpec: {
          type: 'number',
        } as unknown as FieldSpec,
        sort: {
          by: '_key',
          direction: 'asc',
        },
      };
      const aggregationBuilder = getAllSuggestionsAggregationBuilder();
      const aggregation = aggregationBuilder.buildAggregation(optionsListRequestBodyMock);

      expect(aggregation).toMatchObject({
        suggestions: {
          terms: {
            size: 10,
            shard_size: 10,
            field: 'bytes',
            order: {
              _key: 'asc',
            },
          },
        },
        unique_terms: {
          cardinality: {
            field: 'bytes',
          },
        },
      });
    });

    describe('sorting', () => {
      const buildAggregation = (sort?: OptionsListRequestBody['sort']) => {
        const request: OptionsListRequestBody = {
          size: 10,
          fieldName: 'sound.keyword',
          fieldSpec: { type: 'string' } as unknown as FieldSpec,
          sort,
        };
        return getAllSuggestionsAggregationBuilder().buildAggregation(request);
      };

      test('defaults to document count descending when no sort is provided', () => {
        expect(buildAggregation()).toMatchObject({
          suggestions: { terms: { order: { _count: 'desc' } } },
        });
      });

      test.each([
        { by: '_key', direction: 'asc' },
        { by: '_key', direction: 'desc' },
        { by: '_count', direction: 'asc' },
        { by: '_count', direction: 'desc' },
      ] as const)('string field sorted by $by $direction', ({ by, direction }) => {
        expect(buildAggregation({ by, direction })).toMatchObject({
          suggestions: { terms: { order: { [by]: direction } } },
        });
      });
    });

    test('nested string (keyword, text+keyword) field', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: 'testField',

        fieldSpec: {
          type: 'string',
          subType: { nested: { path: 'path.to.nested' } },
        } as unknown as FieldSpec,
      };
      const aggregationBuilder = getAllSuggestionsAggregationBuilder();
      const aggregation = aggregationBuilder.buildAggregation(optionsListRequestBodyMock);

      expect(aggregation).toMatchObject({
        nestedSuggestions: {
          nested: {
            path: 'path.to.nested',
          },
          aggs: {
            suggestions: {
              terms: {
                size: 10,
                shard_size: 10,
                field: 'testField',
                order: {
                  _count: 'desc',
                },
              },
            },
            unique_terms: {
              cardinality: {
                field: 'testField',
              },
            },
          },
        },
      });
    });
  });

  describe('suggestion parsing', () => {
    test('test parsing for string field', () => {
      const request: OptionsListRequestBody = {
        size: 10,
        fieldName: 'sound.keyword',
        fieldSpec: { type: 'string' } as unknown as FieldSpec,
        sort: { by: '_count', direction: 'desc' },
      };
      const parsed = getAllSuggestionsAggregationBuilder().parse(
        {
          aggregations: {
            suggestions: {
              buckets: [
                { doc_count: 7, key: 'growl' },
                { doc_count: 2, key: 'meow' },
              ],
            },
            unique_terms: { value: 2 },
          },
        } as unknown as SearchResponse,
        request
      );
      // the order of the buckets returned by Elasticsearch is preserved
      expect(parsed).toEqual({
        suggestions: [
          { value: 'growl', docCount: 7 },
          { value: 'meow', docCount: 2 },
        ],
        totalCardinality: 2,
      });
    });

    test('test parsing for nested string field', () => {
      const request: OptionsListRequestBody = {
        size: 10,
        fieldName: 'testField',
        fieldSpec: {
          type: 'string',
          subType: { nested: { path: 'path.to.nested' } },
        } as unknown as FieldSpec,
      };
      const parsed = getAllSuggestionsAggregationBuilder().parse(
        {
          aggregations: {
            nestedSuggestions: {
              suggestions: { buckets: [{ doc_count: 3, key: 'cool' }] },
              unique_terms: { value: 1 },
            },
          },
        } as unknown as SearchResponse,
        request
      );
      expect(parsed).toEqual({
        suggestions: [{ value: 'cool', docCount: 3 }],
        totalCardinality: 1,
      });
    });

    test('test parsing for number field', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: 'bytes',

        fieldSpec: {
          type: 'number',
        } as unknown as FieldSpec,
        sort: {
          by: '_key',
          direction: 'asc',
        },
      };
      const aggregationBuilder = getAllSuggestionsAggregationBuilder();
      const searchResponseMock = {
        hits: {
          total: 10,
          max_score: 10,
          hits: [],
        },
        took: 10,
        timed_out: false,
        _shards: {
          failed: 0,
          successful: 1,
          total: 1,
          skipped: 0,
        },
        aggregations: {
          suggestions: {
            buckets: [
              { doc_count: 5, key: 1 },
              { doc_count: 4, key: 2 },
              { doc_count: 3, key: 3 },
            ],
          },
          unique_terms: {
            value: 3,
          },
        },
      };

      const parsed = aggregationBuilder.parse(searchResponseMock, optionsListRequestBodyMock);
      expect(parsed).toMatchObject({
        suggestions: [
          { value: 1, docCount: 5 },
          { value: 2, docCount: 4 },
          { value: 3, docCount: 3 },
        ],
        totalCardinality: 3,
      });
    });

    test('test parsing for boolean field', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: 'cancelled',

        fieldSpec: {
          type: 'boolean',
        } as unknown as FieldSpec,
        sort: {
          by: '_key',
          direction: 'desc',
        },
      };
      const aggregationBuilder = getAllSuggestionsAggregationBuilder();
      const searchResponseMock = {
        hits: {
          total: 10,
          max_score: 10,
          hits: [],
        },
        took: 10,
        timed_out: false,
        _shards: {
          failed: 0,
          successful: 1,
          total: 1,
          skipped: 0,
        },
        aggregations: {
          suggestions: {
            buckets: [
              { doc_count: 54, key: 0, key_as_string: 'false' },
              { doc_count: 46, key: 1, key_as_string: 'true' },
            ],
          },
          unique_terms: {
            value: 2,
          },
        },
      };

      const parsed = aggregationBuilder.parse(searchResponseMock, optionsListRequestBodyMock);
      expect(parsed).toMatchObject({
        suggestions: [
          { value: 'false', docCount: 54 },
          { value: 'true', docCount: 46 },
        ],
        totalCardinality: 2,
      });
    });

    test('test parsing for date field', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: '@timestamp',

        fieldSpec: {
          type: 'date',
        } as unknown as FieldSpec,
        sort: {
          by: '_key',
          direction: 'desc',
        },
      };
      const aggregationBuilder = getAllSuggestionsAggregationBuilder();
      const searchResponseMock = {
        hits: {
          total: 10,
          max_score: 10,
          hits: [],
        },
        took: 10,
        timed_out: false,
        _shards: {
          failed: 0,
          successful: 1,
          total: 1,
          skipped: 0,
        },
        aggregations: {
          suggestions: {
            buckets: [
              { doc_count: 5, key: 1707810859000, key_as_string: 'Feb 13, 2024 @ 00:54:19.000' },
              { doc_count: 4, key: 1707728532000, key_as_string: 'Feb 12, 2024 @ 02:02:12.000' },
              { doc_count: 2, key: 1707216874000, key_as_string: 'Feb 6, 2024 @ 03:54:34.000' },
            ],
          },
          unique_terms: {
            value: 3,
          },
        },
      };

      const parsed = aggregationBuilder.parse(searchResponseMock, optionsListRequestBodyMock);
      expect(parsed).toMatchObject({
        suggestions: [
          { value: 1707810859000, docCount: 5 },
          { value: 1707728532000, docCount: 4 },
          { value: 1707216874000, docCount: 2 },
        ],
        totalCardinality: 3,
      });
    });
  });
});
