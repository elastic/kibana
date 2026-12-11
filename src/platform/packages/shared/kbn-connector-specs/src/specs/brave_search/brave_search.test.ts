/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { BraveSearchConnector } from './brave_search';

describe('BraveSearchConnector', () => {
  const mockClient = {
    get: jest.fn(),
  };

  const mockContext = {
    client: mockClient,
    log: {},
  } as unknown as ActionContext;

  // Minimal mock response to prevent NPE - reused across tests
  const createMockResponse = (overrides = {}) => ({
    data: {
      query: { original: 'test query' },
      web: { results: [] },
      type: 'search',
      ...overrides,
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // Default mock implementation
    mockClient.get.mockResolvedValue(createMockResponse());
  });

  it('supports Context Engine alongside workflows and Agent Builder', () => {
    expect(BraveSearchConnector.metadata.supportedFeatureIds).toContain('workflows');
    expect(BraveSearchConnector.metadata.supportedFeatureIds).toContain('agentBuilder');
    expect(BraveSearchConnector.metadata.supportedFeatureIds).toContain('contextEngine');
  });

  describe('webSearch action', () => {
    it('should perform a basic web search with default parameters and return correct structure', async () => {
      const mockResponse = createMockResponse({
        query: { original: 'test query' },
        web: {
          results: [
            {
              title: 'Test Result',
              url: 'https://example.com',
              description: 'A test result',
            },
          ],
        },
      });
      mockClient.get.mockResolvedValue(mockResponse);

      const result = await BraveSearchConnector.actions.webSearch.handler(mockContext, {
        q: 'test query',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://api.search.brave.com/res/v1/web/search',
        {
          params: {
            q: 'test query',
            count: 10,
            offset: 0,
          },
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        }
      );
      expect(result).toEqual({
        query: mockResponse.data.query,
        results: mockResponse.data.web.results,
        type: 'search',
      });
    });

    it('should perform a web search with custom count parameter', async () => {
      await BraveSearchConnector.actions.webSearch.handler(mockContext, {
        q: 'test query',
        count: 3,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://api.search.brave.com/res/v1/web/search',
        {
          params: {
            q: 'test query',
            count: 3,
            offset: 0,
          },
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        }
      );
    });

    it('should perform a web search with custom offset for pagination', async () => {
      await BraveSearchConnector.actions.webSearch.handler(mockContext, {
        q: 'test query',
        count: 10,
        offset: 9,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://api.search.brave.com/res/v1/web/search',
        {
          params: {
            q: 'test query',
            count: 10,
            offset: 9,
          },
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        }
      );
    });

    it('accepts an offset of up to 9 pages and rejects anything above it', () => {
      const { input } = BraveSearchConnector.actions.webSearch;

      expect(input.parse({ q: 'test query', offset: 9 })).toMatchObject({ offset: 9 });
      expect(() => input.parse({ q: 'test query', offset: 10 })).toThrow();
    });

    it('should handle response with no web results', async () => {
      mockClient.get.mockResolvedValue(
        createMockResponse({
          web: undefined, // No web property
        })
      );

      const result = (await BraveSearchConnector.actions.webSearch.handler(mockContext, {
        q: 'obscure query',
      })) as {
        query: string;
        results: [];
        type: string;
      };

      expect(result.results).toEqual([]);
    });

    it('should perform a web search with maximum count', async () => {
      await BraveSearchConnector.actions.webSearch.handler(mockContext, {
        q: 'popular query',
        count: 20,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://api.search.brave.com/res/v1/web/search',
        {
          params: {
            q: 'popular query',
            count: 20,
            offset: 0,
          },
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        }
      );
    });
  });

  describe('webSearch input bounds', () => {
    const isValid = (input: Record<string, unknown>) =>
      BraveSearchConnector.actions.webSearch.input.safeParse(input).success;

    it('accepts up to 50 words, ignoring repeated and surrounding whitespace', () => {
      const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`);
      expect(isValid({ q: `  ${words(50).join(' \t\n ')}  ` })).toBe(true);
      expect(isValid({ q: words(51).join('   ') })).toBe(false);
    });

    it.each([
      [0, true],
      [9, true],
      [10, false],
    ])('offset %d valid=%s', (offset, expected) => {
      expect(isValid({ q: 'kibana', offset })).toBe(expected);
    });
  });

  describe('test handler', () => {
    const testSpec = BraveSearchConnector.test;

    it('should return success when API is accessible', async () => {
      const result = await testSpec.handler(mockContext);

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://api.search.brave.com/res/v1/web/search',
        {
          params: {
            q: 'test',
            count: 1,
          },
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        }
      );
      expect(result).toEqual({});
    });

    it('should throw on error', async () => {
      mockClient.get.mockRejectedValue(new Error('Invalid API key'));

      await expect(testSpec.handler(mockContext)).rejects.toThrow();
    });
  });
});
