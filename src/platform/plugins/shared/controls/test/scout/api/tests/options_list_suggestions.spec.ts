/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApiClientFixture } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest, testData } from '../fixtures';

const {
  ANIMALS_INDEX,
  ANIMALS_READER_ROLE,
  ANIMAL_SOUND_DOC_COUNTS,
  COMMON_HEADERS,
  DASHBOARD_DATA_ES_ARCHIVE,
  OPTIONS_LIST_FETCH_PATH,
  SOUND_FIELD,
  WEIGHT_FIELD,
} = testData;

interface Suggestion {
  value: string | number;
  docCount: number;
}

interface SuggestionsResponse {
  suggestions: Suggestion[];
  totalCardinality: number;
  invalidSelections: Array<string | number>;
}

const allSounds = Object.keys(ANIMAL_SOUND_DOC_COUNTS);
const docCountOf = ({ docCount }: Suggestion) => docCount;

apiTest.describe(
  'Options list suggestions route (internal/controls/optionsList/fetch)',
  { tag: tags.deploymentAgnostic },
  () => {
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, esArchiver }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser(ANIMALS_READER_ROLE));
      await esArchiver.loadIfNeeded(DASHBOARD_DATA_ES_ARCHIVE);
    });

    const fetchSuggestions = async (apiClient: ApiClientFixture, body: Record<string, unknown>) => {
      const response = await apiClient.post(OPTIONS_LIST_FETCH_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
        body: {
          kind: 'dsl',
          index: ANIMALS_INDEX,
          size: 10,
          ignoreValidations: true,
          ...SOUND_FIELD,
          ...body,
        },
      });
      expect(response).toHaveStatusCode(200);
      return response.body as SuggestionsResponse;
    };

    apiTest.describe('sorting', () => {
      apiTest('sorts alphabetically, ascending', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          sort: { by: '_key', direction: 'asc' },
        });
        expect(suggestions.map(({ value }) => value)).toStrictEqual([...allSounds].sort());
      });

      apiTest('sorts alphabetically, descending', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          sort: { by: '_key', direction: 'desc' },
        });
        expect(suggestions.map(({ value }) => value)).toStrictEqual(
          [...allSounds].sort().reverse()
        );
      });

      apiTest('sorts by document count, descending', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          sort: { by: '_count', direction: 'desc' },
        });
        expect(suggestions.map(docCountOf)).toStrictEqual([5, 4, 3, 3, 3, 2, 2, 1]);
        expect(Object.fromEntries(suggestions.map((s) => [s.value, s.docCount]))).toStrictEqual(
          ANIMAL_SOUND_DOC_COUNTS
        );
      });

      apiTest('sorts by document count, ascending', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          sort: { by: '_count', direction: 'asc' },
        });
        expect(suggestions.map(docCountOf)).toStrictEqual([1, 2, 2, 3, 3, 3, 4, 5]);
      });

      apiTest('sorts a numeric field numerically', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          ...WEIGHT_FIELD,
          sort: { by: '_key', direction: 'asc' },
        });
        const values = suggestions.map(({ value }) => Number(value));
        expect(values.length).toBeGreaterThan(1);
        expect(values).toStrictEqual([...values].sort((a, b) => a - b));
      });
    });

    apiTest.describe('searching', () => {
      const search = async (
        apiClient: ApiClientFixture,
        searchString: string,
        searchTechnique: 'wildcard' | 'prefix' | 'exact'
      ) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          searchString,
          searchTechnique,
          sort: { by: '_key', direction: 'asc' },
        });
        return suggestions.map(({ value }) => value);
      };

      apiTest('wildcard search matches anywhere in the value', async ({ apiClient }) => {
        expect(await search(apiClient, 'r', 'wildcard')).toStrictEqual(
          allSounds.filter((sound) => sound.includes('r')).sort()
        );
      });

      apiTest('wildcard search is case insensitive', async ({ apiClient }) => {
        expect(await search(apiClient, 'ROW', 'wildcard')).toStrictEqual(['growl']);
      });

      apiTest('wildcard search treats * and ? as literal characters', async ({ apiClient }) => {
        expect(await search(apiClient, 'g*', 'wildcard')).toStrictEqual([]);
        expect(await search(apiClient, 'gr?l', 'wildcard')).toStrictEqual([]);
      });

      apiTest('prefix search only matches the start of the value', async ({ apiClient }) => {
        expect(await search(apiClient, 'G', 'prefix')).toStrictEqual(['growl', 'grr', 'grrr']);
      });

      apiTest('exact search requires the whole value, ignoring case', async ({ apiClient }) => {
        expect(await search(apiClient, 'R', 'exact')).toStrictEqual([]);
        expect(await search(apiClient, 'RuFf', 'exact')).toStrictEqual(['ruff']);
      });

      apiTest('numeric fields only support an exact search', async ({ apiClient }) => {
        const numericSearch = async (searchString: string) =>
          (
            await fetchSuggestions(apiClient, {
              ...WEIGHT_FIELD,
              searchString,
              searchTechnique: 'exact',
            })
          ).suggestions;

        expect(await numericSearch('4')).toStrictEqual([]);
        expect(await numericSearch('45')).toMatchObject([{ value: 45, docCount: 1 }]);
      });

      apiTest('returns nothing for an invalid numeric search', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          ...WEIGHT_FIELD,
          searchString: '45a',
          searchTechnique: 'exact',
        });
        expect(suggestions).toStrictEqual([]);
      });
    });

    apiTest.describe('combined with filters and validation', () => {
      apiTest('applies dashboard filters to the suggestions', async ({ apiClient }) => {
        const { suggestions, totalCardinality } = await fetchSuggestions(apiClient, {
          filters: [{ terms: { 'sound.keyword': ['meow', 'bark'] } }],
          sort: { by: '_key', direction: 'asc' },
        });
        expect(suggestions).toStrictEqual([
          { value: 'bark', docCount: 3 },
          { value: 'meow', docCount: 3 },
        ]);
        expect(totalCardinality).toBe(2);
      });

      apiTest('applies the search on top of the dashboard filters', async ({ apiClient }) => {
        const { suggestions } = await fetchSuggestions(apiClient, {
          filters: [{ terms: { 'sound.keyword': ['growl', 'meow', 'bark'] } }],
          searchString: 'o',
          searchTechnique: 'wildcard',
          sort: { by: '_key', direction: 'asc' },
        });
        // bark is excluded by the search, and every other sound by the filters
        expect(suggestions).toStrictEqual([
          { value: 'growl', docCount: 2 },
          { value: 'meow', docCount: 3 },
        ]);
      });

      apiTest(
        'marks selections that no longer match the filters as invalid',
        async ({ apiClient }) => {
          const { invalidSelections } = await fetchSuggestions(apiClient, {
            ignoreValidations: false,
            selectedOptions: ['meow', 'hiss'],
            filters: [{ term: { 'sound.keyword': 'meow' } }],
          });
          expect(invalidSelections).toStrictEqual(['hiss']);
        }
      );

      apiTest('does not validate selections when validation is ignored', async ({ apiClient }) => {
        const { invalidSelections } = await fetchSuggestions(apiClient, {
          ignoreValidations: true,
          selectedOptions: ['meow', 'hiss'],
          filters: [{ term: { 'sound.keyword': 'meow' } }],
        });
        expect(invalidSelections).toStrictEqual([]);
      });
    });
  }
);
