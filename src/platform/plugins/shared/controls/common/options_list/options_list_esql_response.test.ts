/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GetESQLSingleColumnValuesSuccess } from './get_esql_single_column_values';
import {
  clientSideSearch,
  esqlColumnValuesToOptionsListResponse,
} from './options_list_esql_response';

describe('clientSideSearch', () => {
  it.each([
    ['no search string', undefined, 'wildcard'],
    ['an empty search string', '', 'wildcard'],
    ['no search technique', 'dog', undefined],
  ] as const)('matches every value with %s', (_, searchString, searchTechnique) => {
    expect(clientSideSearch('cat', searchString, searchTechnique)).toBe(true);
  });

  it.each([
    ['wildcard', 'ca', 'cat', true],
    ['wildcard', 'at', 'cat', true],
    ['wildcard', 'dog', 'cat', false],
    ['prefix', 'ca', 'cat', true],
    ['prefix', 'at', 'cat', false],
    ['exact', 'cat', 'cat', true],
    ['exact', 'ca', 'cat', false],
  ] as const)('with the %s technique, "%s" matches "%s": %s', (technique, search, value, match) => {
    expect(clientSideSearch(value, search, technique)).toBe(match);
  });

  it('ignores the case of the search string and of the value', () => {
    expect(clientSideSearch('Cat', 'CA', 'prefix')).toBe(true);
    expect(clientSideSearch('cAT', 'cat', 'exact')).toBe(true);
  });

  it('compares a number as text', () => {
    expect(clientSideSearch(404, '40', 'prefix')).toBe(true);
    expect(clientSideSearch(404, '404', 'exact')).toBe(true);
    expect(clientSideSearch(404, '5', 'wildcard')).toBe(false);
  });
});

describe('esqlColumnValuesToOptionsListResponse', () => {
  const column = { name: 'host', type: 'keyword' };
  const toResult = (values: Array<string | number>) =>
    ({ values, column }) as unknown as GetESQLSingleColumnValuesSuccess;
  const toValues = (response: { suggestions: Array<{ value: string | number }> }) =>
    response.suggestions.map(({ value }) => value);

  it('turns the values into suggestions, with their count and without a partial result', () => {
    expect(esqlColumnValuesToOptionsListResponse(toResult(['b', 'a']), {})).toEqual({
      suggestions: [{ value: 'b' }, { value: 'a' }],
      totalCardinality: 2,
      invalidSelections: undefined,
      isPartial: false,
    });
  });

  it('lists a value once', () => {
    const response = esqlColumnValuesToOptionsListResponse(toResult(['a', 'b', 'a']), {});

    expect(toValues(response)).toHaveLength(2);
    expect(response.totalCardinality).toBe(2);
  });

  it('turns a number into a text suggestion', () => {
    expect(toValues(esqlColumnValuesToOptionsListResponse(toResult([200, 404]), {}))).toEqual([
      '404',
      '200',
    ]);
  });

  describe('searching', () => {
    it('only suggests the values that match, and counts only those', () => {
      const response = esqlColumnValuesToOptionsListResponse(toResult(['cat', 'cow', 'dog']), {
        searchString: 'c',
        searchTechnique: 'prefix',
        sort: { by: '_key', direction: 'asc' },
      });

      expect(toValues(response)).toEqual(['cat', 'cow']);
      expect(response.totalCardinality).toBe(2);
    });

    it('does not filter without a search technique', () => {
      const response = esqlColumnValuesToOptionsListResponse(toResult(['cat', 'dog']), {
        searchString: 'c',
      });

      expect(response.suggestions).toHaveLength(2);
    });
  });

  describe('sorting', () => {
    const values = ['b', 'c', 'a'];

    it.each([
      ['by key, ascending', { by: '_key', direction: 'asc' }, ['a', 'b', 'c']],
      ['by key, descending', { by: '_key', direction: 'desc' }, ['c', 'b', 'a']],
      // there are no document counts for the values of a query, so the key is used instead
      ['by count, ascending, by key', { by: '_count', direction: 'asc' }, ['a', 'b', 'c']],
      ['by count, descending, by key', { by: '_count', direction: 'desc' }, ['c', 'b', 'a']],
      ['without a sort, by the default sort', undefined, ['c', 'b', 'a']],
    ] as const)('sorts %s', (_, sort, expected) => {
      expect(toValues(esqlColumnValuesToOptionsListResponse(toResult(values), { sort }))).toEqual(
        expected
      );
    });
  });

  describe('invalid selections', () => {
    const result = toResult(['dog', 'cat', 404]);

    it('reports the selections that are not one of the values', () => {
      expect(
        esqlColumnValuesToOptionsListResponse(result, { selectedOptions: ['dog', 'bird'] })
          .invalidSelections
      ).toEqual(['bird']);
    });

    it('treats a number and its text as the same value', () => {
      expect(
        esqlColumnValuesToOptionsListResponse(result, { selectedOptions: [404, '404', '405'] })
          .invalidSelections
      ).toEqual(['405']);
    });

    it('reports a selection that the search filters out as valid', () => {
      expect(
        esqlColumnValuesToOptionsListResponse(result, {
          selectedOptions: ['dog'],
          searchString: 'cat',
          searchTechnique: 'exact',
        }).invalidSelections
      ).toEqual([]);
    });

    it('reports none when the validations are ignored', () => {
      expect(
        esqlColumnValuesToOptionsListResponse(result, {
          selectedOptions: ['bird'],
          ignoreValidations: true,
        }).invalidSelections
      ).toEqual([]);
    });

    it('reports nothing without selections', () => {
      expect(esqlColumnValuesToOptionsListResponse(result, {}).invalidSelections).toBeUndefined();
    });
  });
});
