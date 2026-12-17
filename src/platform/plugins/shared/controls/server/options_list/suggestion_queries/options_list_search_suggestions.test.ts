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
import * as ExactMatch from './options_list_exact_match';
import { getSearchSuggestionsAggregationBuilder } from './options_list_search_suggestions';

describe('options list type-specific search queries', () => {
  let rawSearchResponseMock: SearchResponse = {} as SearchResponse;

  beforeEach(() => {
    rawSearchResponseMock = {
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
      aggregations: {},
    };
  });

  describe('suggestion aggregation', () => {
    test('for unsupported field types, return exact match search instead', () => {
      const exactMatchSpy = jest.spyOn(ExactMatch, 'getExactMatchAggregationBuilder');
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        fieldName: 'success',

        sort: { by: '_key', direction: 'desc' },
        fieldSpec: { type: 'boolean' } as unknown as FieldSpec,
      };
      getSearchSuggestionsAggregationBuilder(optionsListRequestBodyMock);
      expect(exactMatchSpy).toHaveBeenCalled();
    });

    describe('string (keyword, text+keyword, or nested) field', () => {
      test('test keyword field, with a search string', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          searchString: 'cooool',

          fieldName: 'coolTestField.keyword',
          sort: { by: '_key', direction: 'desc' },
          fieldSpec: { type: 'string' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "terms": Object {
                "field": "coolTestField.keyword",
                "order": Object {
                  "_key": "desc",
                },
                "shard_size": 10,
                "size": 10,
              },
            },
            "unique_terms": Object {
              "cardinality": Object {
                "field": "coolTestField.keyword",
              },
            },
          }
        `);
        expect(suggestionAggBuilder.buildSearchFilter!(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "prefix": Object {
              "coolTestField.keyword": Object {
                "case_insensitive": true,
                "value": "cooool",
              },
            },
          }
        `);
      });

      test('test keyword field, with wildcard search and basic search string', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          searchString: 'c',
          searchTechnique: 'wildcard',

          fieldName: 'coolTestField.keyword',
          sort: { by: '_key', direction: 'desc' },
          fieldSpec: { type: 'string' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "terms": Object {
                "field": "coolTestField.keyword",
                "order": Object {
                  "_key": "desc",
                },
                "shard_size": 10,
                "size": 10,
              },
            },
            "unique_terms": Object {
              "cardinality": Object {
                "field": "coolTestField.keyword",
              },
            },
          }
        `);
        expect(suggestionAggBuilder.buildSearchFilter!(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "wildcard": Object {
              "coolTestField.keyword": Object {
                "case_insensitive": true,
                "value": "*c*",
              },
            },
          }
        `);
      });

      test('test keyword field, with wildcard search and search string that needs to be escaped', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          searchString: '.c?o&o[l*',
          searchTechnique: 'wildcard',

          fieldName: 'coolTestField.keyword',
          sort: { by: '_key', direction: 'desc' },
          fieldSpec: { type: 'string' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "terms": Object {
                "field": "coolTestField.keyword",
                "order": Object {
                  "_key": "desc",
                },
                "shard_size": 10,
                "size": 10,
              },
            },
            "unique_terms": Object {
              "cardinality": Object {
                "field": "coolTestField.keyword",
              },
            },
          }
        `);
        expect(suggestionAggBuilder.buildSearchFilter!(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "wildcard": Object {
              "coolTestField.keyword": Object {
                "case_insensitive": true,
                "value": "*.c\\\\?o&o[l\\\\**",
              },
            },
          }
        `);
      });

      test('test nested field, with a search string', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          searchString: 'cooool',

          fieldName: 'coolNestedField',
          sort: { by: '_count', direction: 'asc' },
          fieldSpec: {
            type: 'string',
            subType: { nested: { path: 'path.to.nested' } },
          } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "nestedSuggestions": Object {
              "aggs": Object {
                "suggestions": Object {
                  "terms": Object {
                    "field": "coolNestedField",
                    "order": Object {
                      "_count": "asc",
                    },
                    "shard_size": 10,
                    "size": 10,
                  },
                },
                "unique_terms": Object {
                  "cardinality": Object {
                    "field": "coolNestedField",
                  },
                },
              },
              "nested": Object {
                "path": "path.to.nested",
              },
            },
          }
          `);
        expect(suggestionAggBuilder.buildSearchFilter!(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "prefix": Object {
              "coolNestedField": Object {
                "case_insensitive": true,
                "value": "cooool",
              },
            },
          }
        `);
      });
    });

    describe('IP field', () => {
      test('handles an invalid search', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'clientip',

          sort: { by: '_key', direction: 'asc' },
          searchString: '1.a.2.b.3.z',
          fieldSpec: { type: 'ip' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock)).toEqual({});
      });

      test('full IPv4 in the search string, creates IP range aggregation with CIDR mask', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'clientip',

          searchString: '41.77.243.255',
          sort: { by: '_count', direction: 'asc' },
          fieldSpec: { type: 'ip' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "aggs": Object {
                "filteredSuggestions": Object {
                  "terms": Object {
                    "field": "clientip",
                    "order": Object {
                      "_count": "asc",
                    },
                    "shard_size": 10,
                    "size": 10,
                  },
                },
                "unique_terms": Object {
                  "cardinality": Object {
                    "field": "clientip",
                  },
                },
              },
              "ip_range": Object {
                "field": "clientip",
                "keyed": true,
                "ranges": Array [
                  Object {
                    "key": "ipv4",
                    "mask": "41.77.243.255/32",
                  },
                ],
              },
            },
          }
        `);
      });

      test('full IPv6 in the search string, creates IP range aggregation with CIDR mask', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'clientip',

          sort: { by: '_key', direction: 'asc' },
          fieldSpec: { type: 'ip' } as unknown as FieldSpec,
          searchString: 'f688:fb50:6433:bba2:604:f2c:194a:d3c5',
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "aggs": Object {
                "filteredSuggestions": Object {
                  "terms": Object {
                    "field": "clientip",
                    "order": Object {
                      "_key": "asc",
                    },
                    "shard_size": 10,
                    "size": 10,
                  },
                },
                "unique_terms": Object {
                  "cardinality": Object {
                    "field": "clientip",
                  },
                },
              },
              "ip_range": Object {
                "field": "clientip",
                "keyed": true,
                "ranges": Array [
                  Object {
                    "key": "ipv6",
                    "mask": "f688:fb50:6433:bba2:604:f2c:194a:d3c5/128",
                  },
                ],
              },
            },
          }
        `);
      });

      test('partial IPv4 in the search string, creates IP range aggregation with min and max', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'clientip',
          searchString: '41.77',

          fieldSpec: { type: 'ip' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "aggs": Object {
                "filteredSuggestions": Object {
                  "terms": Object {
                    "field": "clientip",
                    "order": Object {
                      "_count": "desc",
                    },
                    "shard_size": 10,
                    "size": 10,
                  },
                },
                "unique_terms": Object {
                  "cardinality": Object {
                    "field": "clientip",
                  },
                },
              },
              "ip_range": Object {
                "field": "clientip",
                "keyed": true,
                "ranges": Array [
                  Object {
                    "from": "41.77.0.0",
                    "key": "ipv4",
                    "to": "41.77.255.255",
                  },
                ],
              },
            },
          }
        `);
      });

      test('partial IPv46 in the search string, creates IP range aggregation with min and max', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'clientip',
          searchString: 'cdb6:',

          sort: { by: '_count', direction: 'desc' },
          fieldSpec: { type: 'ip' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock))
          .toMatchInlineSnapshot(`
          Object {
            "suggestions": Object {
              "aggs": Object {
                "filteredSuggestions": Object {
                  "terms": Object {
                    "field": "clientip",
                    "order": Object {
                      "_count": "desc",
                    },
                    "shard_size": 10,
                    "size": 10,
                  },
                },
                "unique_terms": Object {
                  "cardinality": Object {
                    "field": "clientip",
                  },
                },
              },
              "ip_range": Object {
                "field": "clientip",
                "keyed": true,
                "ranges": Array [
                  Object {
                    "from": "cdb6::",
                    "key": "ipv6",
                    "to": "cdb6:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
                  },
                ],
              },
            },
          }
        `);
      });
    });

    describe('numeric field', () => {
      test('handles an invalid search', () => {
        const optionsListRequestBodyMock: OptionsListRequestBody = {
          size: 10,
          fieldName: 'bytes',

          sort: { by: '_key', direction: 'asc' },
          searchString: '123a',
          fieldSpec: { type: 'number' } as unknown as FieldSpec,
        };
        const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
          optionsListRequestBodyMock
        );
        expect(suggestionAggBuilder.buildAggregation(optionsListRequestBodyMock)).toEqual({});
      });

      // for tests related to searching numeric fields, refer to './options_list_exact_match.test.ts`
    });
  });

  describe('search filter', () => {
    const buildFilter = (request: Partial<OptionsListRequestBody>) => {
      const fullRequest = {
        size: 10,
        fieldName: 'sound.keyword',
        searchString: 'gr?*',
        fieldSpec: { type: 'string' } as unknown as FieldSpec,
        ...request,
      } as OptionsListRequestBody;
      return getSearchSuggestionsAggregationBuilder(fullRequest).buildSearchFilter!(fullRequest);
    };

    test('uses the default search technique for the field type when none is provided', () => {
      expect(buildFilter({ searchTechnique: undefined })).toEqual({
        prefix: { 'sound.keyword': { value: 'gr?*', case_insensitive: true } },
      });
    });

    test('wildcard search escapes both `?` and `*` in the search string', () => {
      expect(buildFilter({ searchTechnique: 'wildcard' })).toEqual({
        wildcard: { 'sound.keyword': { value: '*gr\\?\\**', case_insensitive: true } },
      });
    });

    test('does not build a filter without a search string', () => {
      expect(buildFilter({ searchString: '' })).toBeUndefined();
    });
  });

  describe('suggestion parsing', () => {
    test('parses string (keyword, text+keyword) result', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        searchString: 'cool',

        fieldName: 'coolTestField.keyword',
        fieldSpec: { type: 'string' } as unknown as FieldSpec,
      };
      const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
        optionsListRequestBodyMock
      );
      rawSearchResponseMock.aggregations = {
        suggestions: {
          buckets: [
            { doc_count: 5, key: 'cool1' },
            { doc_count: 15, key: 'cool2' },
            { doc_count: 10, key: 'cool3' },
          ],
        },
        unique_terms: {
          value: 3,
        },
      };
      expect(suggestionAggBuilder.parse(rawSearchResponseMock, optionsListRequestBodyMock))
        .toMatchInlineSnapshot(`
        Object {
          "suggestions": Array [
            Object {
              "docCount": 5,
              "value": "cool1",
            },
            Object {
              "docCount": 15,
              "value": "cool2",
            },
            Object {
              "docCount": 10,
              "value": "cool3",
            },
          ],
          "totalCardinality": 3,
        }
      `);
    });

    test('parses string nested result', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        searchString: 'co',
        fieldName: 'coolNestedField',

        fieldSpec: {
          type: 'string',
          subType: { type: 'string', nested: { path: 'path.to.nested' } },
        } as unknown as FieldSpec,
      };
      const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
        optionsListRequestBodyMock
      );
      rawSearchResponseMock.aggregations = {
        nestedSuggestions: {
          suggestions: {
            buckets: [
              { doc_count: 5, key: 'cool1' },
              { doc_count: 15, key: 'cool2' },
              { doc_count: 10, key: 'cool3' },
            ],
          },
          unique_terms: {
            value: 3,
          },
        },
      };
      expect(suggestionAggBuilder.parse(rawSearchResponseMock, optionsListRequestBodyMock))
        .toMatchInlineSnapshot(`
        Object {
          "suggestions": Array [
            Object {
              "docCount": 5,
              "value": "cool1",
            },
            Object {
              "docCount": 15,
              "value": "cool2",
            },
            Object {
              "docCount": 10,
              "value": "cool3",
            },
          ],
          "totalCardinality": 3,
        }
      `);
    });

    test('parses mixed IPv4 and IPv6 result', () => {
      const optionsListRequestBodyMock: OptionsListRequestBody = {
        size: 10,
        searchString: '21',
        fieldName: 'clientip',

        fieldSpec: { type: 'ip' } as unknown as FieldSpec,
      };
      const suggestionAggBuilder = getSearchSuggestionsAggregationBuilder(
        optionsListRequestBodyMock
      );
      rawSearchResponseMock.aggregations = {
        suggestions: {
          buckets: {
            ipv4: {
              from: '0.0.0.0',
              to: '255.255.255.255',
              filteredSuggestions: {
                buckets: [
                  { doc_count: 8, key: '21.35.91.62' },
                  { doc_count: 8, key: '21.35.91.61' },
                  { doc_count: 11, key: '111.52.174.2' },
                  { doc_count: 1, key: '56.73.58.63' },
                  { doc_count: 9, key: '23.216.241.120' },
                  { doc_count: 10, key: '196.162.13.39' },
                  { doc_count: 7, key: '203.88.33.151' },
                ],
              },
            },
            ipv6: {
              from: '::',
              to: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
              filteredSuggestions: {
                buckets: [
                  { doc_count: 12, key: '52:ae76:5947:5e2a:551:fe6a:712a:c72' },
                  { doc_count: 1, key: 'fd:4aa0:c27c:b04:997f:2de1:51b4:8418' },
                  { doc_count: 9, key: '28c7:c9a4:42fd:16b0:4de5:e41e:28d9:9172' },
                  { doc_count: 6, key: '1ec:aa98:b0a6:d07c:590:18a0:8a33:2eb8' },
                  { doc_count: 10, key: 'f7a9:640b:b5a0:1219:8d75:ed94:3c3e:2e63' },
                ],
              },
            },
          },
        },
        unique_terms: {
          buckets: {
            ipv4: {
              value: 7,
            },
            ipv6: {
              value: 5,
            },
          },
        },
      };

      const parsed = suggestionAggBuilder.parse(
        rawSearchResponseMock,
        optionsListRequestBodyMock
      ).suggestions;

      expect(parsed).toMatchInlineSnapshot(`
        Array [
          Object {
            "docCount": 12,
            "value": "52:ae76:5947:5e2a:551:fe6a:712a:c72",
          },
          Object {
            "docCount": 11,
            "value": "111.52.174.2",
          },
          Object {
            "docCount": 10,
            "value": "196.162.13.39",
          },
          Object {
            "docCount": 10,
            "value": "f7a9:640b:b5a0:1219:8d75:ed94:3c3e:2e63",
          },
          Object {
            "docCount": 9,
            "value": "23.216.241.120",
          },
          Object {
            "docCount": 9,
            "value": "28c7:c9a4:42fd:16b0:4de5:e41e:28d9:9172",
          },
          Object {
            "docCount": 8,
            "value": "21.35.91.62",
          },
          Object {
            "docCount": 8,
            "value": "21.35.91.61",
          },
          Object {
            "docCount": 7,
            "value": "203.88.33.151",
          },
          Object {
            "docCount": 6,
            "value": "1ec:aa98:b0a6:d07c:590:18a0:8a33:2eb8",
          },
        ]
      `);
    });

    // for tests related to parsing numeric suggestions, refer to './options_list_exact_match.test.ts`
  });

  describe('IP suggestion sorting', () => {
    const ipRequest = (direction: 'asc' | 'desc'): OptionsListRequestBody => ({
      size: 10,
      searchString: '21',
      fieldName: 'clientip',
      sort: { by: '_count', direction },
      fieldSpec: { type: 'ip' } as unknown as FieldSpec,
    });
    const ipResponse = {
      aggregations: {
        suggestions: {
          buckets: {
            ipv4: {
              filteredSuggestions: {
                buckets: [
                  { doc_count: 8, key: '21.35.91.62' },
                  { doc_count: 11, key: '21.52.174.2' },
                ],
              },
            },
            ipv6: {
              filteredSuggestions: { buckets: [{ doc_count: 1, key: '21:ae76::c72' }] },
            },
          },
        },
      },
    } as unknown as SearchResponse;

    test('sorts IPv4 and IPv6 results by document count descending', () => {
      const request = ipRequest('desc');
      const { suggestions } = getSearchSuggestionsAggregationBuilder(request).parse(
        ipResponse,
        request
      );
      expect(suggestions.map(({ docCount }) => docCount)).toEqual([11, 8, 1]);
    });

    test('sorts IPv4 and IPv6 results by document count ascending', () => {
      const request = ipRequest('asc');
      const { suggestions } = getSearchSuggestionsAggregationBuilder(request).parse(
        ipResponse,
        request
      );
      expect(suggestions.map(({ docCount }) => docCount)).toEqual([1, 8, 11]);
    });
  });
});
