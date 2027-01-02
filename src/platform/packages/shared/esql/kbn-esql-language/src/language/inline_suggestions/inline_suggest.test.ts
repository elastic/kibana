/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLCallbacks } from '@kbn/esql-types';
import { inlineSuggest } from './inline_suggest';
import type { InlineSuggestionItem } from './types';

jest.mock('../../commands/registry/options/recommended_queries', () => ({
  ...jest.requireActual('../../commands/registry/options/recommended_queries'),
  getRecommendedQueriesTemplates: jest.fn(),
  getTimeAndCategorizationFields: jest.fn(),
}));

jest.mock('../shared/columns_retrieval_helpers', () => ({
  getColumnsByTypeRetriever: jest.fn(),
}));

jest.mock('./inline_suggestions_cache', () => ({
  fromCache: jest.fn(),
  setToCache: jest.fn(),
}));

import {
  getRecommendedQueriesTemplates,
  getTimeAndCategorizationFields,
} from '../../commands/registry/options/recommended_queries';
import { getColumnsByTypeRetriever } from '../shared/columns_retrieval_helpers';
import { setToCache } from './inline_suggestions_cache';

const mockGetRecommendedQueriesTemplates = getRecommendedQueriesTemplates as jest.MockedFunction<
  typeof getRecommendedQueriesTemplates
>;
const mockGetTimeAndCategorizationFields = getTimeAndCategorizationFields as jest.MockedFunction<
  typeof getTimeAndCategorizationFields
>;
const mockGetColumnsByTypeRetriever = getColumnsByTypeRetriever as jest.MockedFunction<
  typeof getColumnsByTypeRetriever
>;

const mockSetToCache = setToCache as jest.MockedFunction<typeof setToCache>;

describe('inlineSuggest', () => {
  const mockRange: InlineSuggestionItem['range'] = {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 10,
  };

  const mockCallbacks: ESQLCallbacks = {
    getSources: jest.fn(),
    getColumnsFor: jest.fn(),
    getEditorExtensions: jest.fn(),
    getHistoryStarredItems: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockGetTimeAndCategorizationFields.mockResolvedValue({
      timeField: '@timestamp',
      categorizationField: 'message',
    });
    mockGetRecommendedQueriesTemplates.mockReturnValue([
      {
        label: 'Search all fields',
        description: 'Use WHERE to filter/search data',
        queryString: 'FROM logs* | WHERE KQL("term")',
      },
    ]);
    mockGetColumnsByTypeRetriever.mockReturnValue({
      getColumnsByType: jest.fn(),
      getColumnMap: jest.fn(),
    });

    // Callbacks
    (mockCallbacks.getEditorExtensions as jest.Mock).mockResolvedValue({
      recommendedQueries: [
        { query: 'FROM logs* | STATS count = COUNT(*)', name: 'Count aggregation' },
      ],
    });
    (mockCallbacks.getHistoryStarredItems as jest.Mock).mockResolvedValue([
      'FROM logs* | WHERE host.name: "server1"',
      // break the query suggestion at same command
      `FROM test_logs | WHERE response: "error"\nAND status_code >= 500`,
    ]);
  });

  it.each([
    ['platinum', 'FROM logs*', true],
    ['enterprise', 'FROM logs*', false],
    ['enterprise', 'SET unmapped_fields = "LOAD"; FROM logs*', false],
    ['enterprise', 'SET approximation=false; FROM logs*', true],
    ['enterprise', 'SET approximation = {"rows":1000}; FROM logs*', true],
  ] as const)('offers a pattern continuation on %s for %s: %s', async (tier, query, available) => {
    mockGetRecommendedQueriesTemplates.mockImplementationOnce(
      jest.requireActual('../../commands/registry/options/recommended_queries')
        .getRecommendedQueriesTemplates
    );
    const result = await inlineSuggest(query, query, mockRange, {
      ...mockCallbacks,
      getLicense: async () => ({
        hasAtLeast: (minimum) => tier === 'enterprise' || tier === minimum,
      }),
    });
    const suffix = result.items.find(({ insertText }) => insertText.includes('CATEGORIZE'));
    expect(Boolean(suffix)).toBe(available);
    if (available) expect(suffix?.insertText.trimStart()).toMatch(/^\| STATS/);
  });

  it('should return empty items when cursor is not at the end of the query', async () => {
    const result = await inlineSuggest(
      'FROM logs* | WHERE field = "value"',
      'FROM logs*',
      mockRange,
      mockCallbacks
    );

    expect(result).toEqual({ items: [] });
  });

  it('should return empty items when the editor is empty', async () => {
    const result = await inlineSuggest('', '', mockRange, mockCallbacks);

    expect(result).toEqual({ items: [] });
    expect(mockCallbacks.getEditorExtensions).not.toHaveBeenCalled();
  });

  it('should return empty items when the cursor is on a blank trailing line', async () => {
    const result = await inlineSuggest('FROM logs*\n', 'FROM logs*\n', mockRange, mockCallbacks);

    expect(result).toEqual({ items: [] });
    expect(mockCallbacks.getEditorExtensions).not.toHaveBeenCalled();
  });

  it('should return empty items when the cursor is on a // comment line', async () => {
    const result = await inlineSuggest(
      'FROM logs*\n// summarise per host',
      'FROM logs*\n// summarise per host',
      mockRange,
      mockCallbacks
    );

    expect(result).toEqual({ items: [] });
    expect(mockCallbacks.getEditorExtensions).not.toHaveBeenCalled();
  });

  it('should return suggestions when cursor is at the end of the query', async () => {
    const result = await inlineSuggest('FROM logs*', 'FROM logs*', mockRange, mockCallbacks);

    expect(result.items.length).toBeGreaterThan(0);
    const suggestions = result.items.map((item) => item.insertText);
    expect(suggestions.some((text) => text.includes('STATS'))).toBe(true);
  });

  it('should cache field information after fetching', async () => {
    await inlineSuggest('FROM logs*', 'FROM logs*', mockRange, mockCallbacks);

    expect(mockSetToCache).toHaveBeenCalled();
    // Verify cache was called with field information
    const calls = mockSetToCache.mock.calls;
    const fieldCacheCall = calls.find(
      (call) =>
        typeof call[1] === 'object' &&
        call[1] &&
        'timeField' in call[1] &&
        'categorizationField' in call[1]
    );
    expect(fieldCacheCall).toBeDefined();
  });

  it('should cache template suggestions after generating', async () => {
    await inlineSuggest('FROM logs*', 'FROM logs*', mockRange, mockCallbacks);

    expect(mockSetToCache).toHaveBeenCalled();
    // Verify cache was called with template information
    const calls = mockSetToCache.mock.calls;
    const templateCacheCall = calls.find((call) => Array.isArray(call[1]));
    expect(templateCacheCall).toBeDefined();
  });

  it('should suggest correct multiline queries with a break different than a pipe', async () => {
    const result = await inlineSuggest(
      'FROM test_logs',
      'FROM test_logs',
      mockRange,
      mockCallbacks
    );
    expect(result.items.length).toBeGreaterThan(0);
    expect(
      result.items.some((item) =>
        item.insertText.includes('WHERE response: "error" AND status_code')
      )
    ).toBe(true);
  });

  it('should remove duplicate suggestions', async () => {
    mockGetRecommendedQueriesTemplates.mockReturnValue([
      {
        label: 'Search all fields',
        description: 'Use WHERE to filter/search data',
        queryString: 'FROM logs* | WHERE KQL("term")',
      },
      {
        label: 'Search ...',
        description: '',
        queryString: 'FROM logs* | WHERE KQL("term")',
      },
      {
        label: 'Search all',
        description: '',
        queryString: 'FROM logs* | /* comment */ WHERE KQL("term")',
      },
      {
        label: 'Search all again',
        description: '',
        queryString: 'FROM logs* | WHERE KQL("term") // comment',
      },
    ]);
    const result = await inlineSuggest('FROM logs*', 'FROM logs*', mockRange, mockCallbacks);

    const suggestions = result.items.map((item) => item.insertText);
    expect(suggestions.filter((text) => text.includes('WHERE KQL("term")')).length).toBe(1);
  });

  it('should not suggest recommended query templates when no source can be resolved', async () => {
    (mockCallbacks.getSources as jest.Mock).mockResolvedValue([]);
    const result = await inlineSuggest('FROM', 'FROM', mockRange, mockCallbacks);

    expect(mockGetRecommendedQueriesTemplates).not.toHaveBeenCalled();
    const suggestions = result.items.map((item) => item.insertText);
    expect(suggestions.some((text) => text.includes('FROM *'))).toBe(false);
  });

  it('should still suggest history items when no source can be resolved', async () => {
    (mockCallbacks.getSources as jest.Mock).mockResolvedValue([]);
    const result = await inlineSuggest('FROM', 'FROM', mockRange, mockCallbacks);

    expect(result.items.length).toBeGreaterThan(0);
  });

  it('should not suggest same text as the query', async () => {
    mockGetRecommendedQueriesTemplates.mockReturnValue([
      {
        label: 'Search all fields',
        description: 'Use WHERE to filter/search data',
        queryString: 'FROM logs* | WHERE KQL("term")',
      },
      {
        label: 'Aggregate with STATS',
        description: '',
        queryString: 'FROM logs* | STATS count = COUNT(*)',
      },
    ]);
    const result = await inlineSuggest(
      'FROM logs* | WHERE KQL("term")',
      'FROM logs* | WHERE KQL("term")',
      mockRange,
      mockCallbacks
    );

    const suggestions = result.items.map((item) => item.insertText);
    expect(suggestions.filter((text) => text.includes('WHERE KQL("term")')).length).toBe(0);
  });
});
